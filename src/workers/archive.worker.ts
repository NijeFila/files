import { safeArchivePath } from '../core/archive/paths';
import { gunzip, gzipHeader, listTar } from '../core/archive/tar';
import {
  createZip,
  extractZipEntry,
  listZip,
  type ArchiveEntry,
  type ArchiveListing,
  type ZipInput,
} from '../core/archive/zip';
import { FileError } from '../core/errors';
import { LIMITS } from '../core/limits';
import { serve, transfer } from './serve';

type Kind = 'zip' | 'tar' | 'gzip';

interface Opened {
  key: string;
  kind: Kind;
  listing: ArchiveListing;
  /** TAR contents (also after gunzip) stay in memory while the archive is open. */
  tar?: Uint8Array;
  /** Plain .gz: the single decompressed file. */
  single?: Uint8Array;
}

let current: Opened | null = null;

async function open(key: string, file: Blob, kind: Kind, name: string): Promise<Opened> {
  if (current?.key === key) return current;
  current = null;
  if (kind === 'zip') {
    current = { key, kind, listing: await listZip(file) };
  } else if (kind === 'tar') {
    if (file.size > LIMITS.zipTotalBytes)
      throw new FileError('tooLarge', { size: file.size, limit: LIMITS.zipTotalBytes });
    const tar = new Uint8Array(await file.arrayBuffer());
    const { data: _data, ...listing } = listTar(tar);
    current = { key, kind, listing, tar };
  } else {
    const data = await gunzip(file);
    const isTar =
      data.length >= 512 && new TextDecoder().decode(data.subarray(257, 262)) === 'ustar';
    if (isTar) {
      const { data: _data, ...listing } = listTar(data);
      current = { key, kind, listing, tar: data };
    } else {
      const head = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
      const stored = gzipHeader(head);
      const inner = stored.name || name.replace(/\.gz$/i, '') || 'file';
      // The stored name is whatever the writer put there; it gets the same checks as archive paths.
      const safe = safeArchivePath(inner.split(/[\\/]/).pop() ?? '');
      const entry: ArchiveEntry = {
        index: 0,
        name: inner,
        path: safe.path ?? 'file',
        renamed: safe.renamed || safe.path === null,
        dir: false,
        symlink: false,
        special: false,
        encrypted: false,
        method: 8,
        compressedSize: file.size,
        size: data.length,
        crc: 0,
        offset: 0,
        modified: stored.modified ?? null,
        executable: false,
        suspicious: false,
      };
      current = {
        key,
        kind,
        listing: { entries: [entry], totalSize: data.length, comment: '', warnings: [] },
        single: data,
      };
    }
  }
  return current;
}

serve({
  async list({ key, file, kind, name }: { key: string; file: Blob; kind: Kind; name: string }) {
    return (await open(key, file, kind, name)).listing;
  },

  /** Extracts the chosen entries; unsafe, linked, encrypted and folder entries are skipped. */
  async extract(
    {
      key,
      file,
      kind,
      name,
      indices,
    }: { key: string; file: Blob; kind: Kind; name: string; indices: number[] },
    ctx,
  ) {
    const a = await open(key, file, kind, name);
    const out: { path: string; bytes: Uint8Array; modified: number | null }[] = [];
    let budget = LIMITS.zipTotalBytes;
    for (const [i, index] of indices.entries()) {
      ctx.progress({ done: i, total: indices.length });
      const e = a.listing.entries[index];
      if (!e || e.dir || e.symlink || e.special || !e.path || e.encrypted) continue;
      let bytes: Uint8Array;
      if (a.single) bytes = a.single.slice();
      else if (a.tar) bytes = a.tar.slice(e.offset, e.offset + e.size);
      else bytes = await extractZipEntry(file, e, budget);
      budget -= bytes.length;
      if (budget < 0) throw new FileError('zipBomb');
      out.push({ path: e.path, bytes, modified: e.modified });
    }
    ctx.progress({ done: indices.length, total: indices.length });
    return transfer(
      out,
      out.map((o) => o.bytes.buffer),
    );
  },

  async create({ files, level }: { files: ZipInput[]; level: 0 | 6 | 9 }, ctx) {
    return createZip(files, level, (done, total) => ctx.progress({ done, total }));
  },

  close() {
    current = null;
    return Promise.resolve(true);
  },
});
