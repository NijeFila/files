import { Gunzip } from 'fflate';
import { FileError } from '../errors';
import { isExecutableName } from '../formats';
import { LIMITS } from '../limits';
import { safeArchivePath } from './paths';
import type { ArchiveEntry, ArchiveListing } from './zip';

/** Gunzips with an output budget enforced while decompressing. Handles multi-member files. */
export async function gunzip(blob: Blob, budget = LIMITS.zipTotalBytes): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let produced = 0;
  let failure: FileError | null = null;
  const g = new Gunzip((chunk) => {
    produced += chunk.length;
    if (
      produced > budget ||
      (produced > 1024 * 1024 && produced / Math.max(1, blob.size) > LIMITS.zipRatio)
    )
      failure = new FileError('zipBomb');
    else chunks.push(chunk);
  });
  const reader = blob.stream().getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (failure) {
      await reader.cancel();
      throw failure;
    }
    try {
      if (done) {
        g.push(new Uint8Array(0), true);
        break;
      }
      g.push(value);
    } catch {
      throw new FileError('zipDamaged');
    }
  }
  if (failure) throw failure;
  const out = new Uint8Array(produced);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

/** Original file name and time from the gzip header, when the writer stored them. */
export function gzipHeader(head: Uint8Array): { name?: string; modified?: number } {
  if (head[0] !== 0x1f || head[1] !== 0x8b) return {};
  const flags = head[3]!;
  const mtime = (head[4]! | (head[5]! << 8) | (head[6]! << 16) | (head[7]! << 24)) >>> 0;
  let p = 10;
  if (flags & 4) p += 2 + (head[10]! | (head[11]! << 8));
  let name: string | undefined;
  if (flags & 8) {
    const end = head.indexOf(0, p);
    if (end > p) name = new TextDecoder('latin1').decode(head.subarray(p, end));
  }
  return { name, modified: mtime ? mtime * 1000 : undefined };
}

function str(b: Uint8Array, start: number, len: number): string {
  const s = b.subarray(start, start + len);
  const end = s.indexOf(0);
  return new TextDecoder('utf-8').decode(end >= 0 ? s.subarray(0, end) : s);
}

function octal(b: Uint8Array, start: number, len: number): number {
  // GNU base-256 for large sizes: high bit of the first byte set.
  if (b[start]! & 0x80) {
    let n = 0;
    for (let i = start + 1; i < start + len; i++) n = n * 256 + b[i]!;
    return n;
  }
  const s = str(b, start, len).trim();
  return s ? Number.parseInt(s, 8) : 0;
}

function paxRecords(data: Uint8Array): Record<string, string> {
  const text = new TextDecoder('utf-8').decode(data);
  const out: Record<string, string> = {};
  for (let p = 0; p < text.length;) {
    const space = text.indexOf(' ', p);
    if (space < 0) break;
    const len = Number.parseInt(text.slice(p, space), 10);
    if (!len) break;
    const rec = text.slice(space + 1, p + len - 1);
    const eq = rec.indexOf('=');
    if (eq > 0) out[rec.slice(0, eq)] = rec.slice(eq + 1);
    p += len;
  }
  return out;
}

/** Parses a tar stream held in memory (ustar, pax and GNU long names). */
export function listTar(
  tar: Uint8Array,
): ArchiveListing & { data: (e: ArchiveEntry) => Uint8Array } {
  const entries: ArchiveEntry[] = [];
  let totalSize = 0;
  let longName: string | null = null;
  let pax: Record<string, string> = {};
  for (let p = 0; p + 512 <= tar.length;) {
    const h = tar.subarray(p, p + 512);
    if (h.every((b) => b === 0)) break;
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : h[i]!;
    if (sum !== octal(h, 148, 8)) throw new FileError('zipDamaged');
    const type = String.fromCharCode(h[156] || 48);
    const size = octal(h, 124, 12);
    const dataStart = p + 512;
    const next = dataStart + Math.ceil(size / 512) * 512;
    if (dataStart + size > tar.length) throw new FileError('zipDamaged');
    if (type === 'L') {
      longName = str(tar, dataStart, size);
    } else if (type === 'K') {
      // GNU long link target, for the link entry that follows; links are never extracted.
    } else if (type === 'x') {
      pax = paxRecords(tar.subarray(dataStart, dataStart + size));
    } else if (type === 'g' || type === 'V') {
      // Global pax header or volume label: nothing per-entry to keep.
    } else {
      const prefix = str(h, 345, 155);
      const base = str(h, 0, 100);
      const name = pax.path ?? longName ?? (prefix ? `${prefix}/${base}` : base);
      const realSize = pax.size ? Number(pax.size) : size;
      const safe = safeArchivePath(name);
      // 'D' is a GNU directory with a listing as its data.
      const dir = type === '5' || type === 'D';
      const link = type === '1' || type === '2';
      // Anything but a regular file ('0', '7'): devices, pipes, sparse and multi-volume parts.
      const special = !dir && !link && type !== '0' && type !== '7';
      if (entries.length >= LIMITS.zipEntries)
        throw new FileError('tooManyFiles', { count: entries.length, limit: LIMITS.zipEntries });
      entries.push({
        index: entries.length,
        name,
        path: safe.path,
        unsafe: safe.reason,
        renamed: safe.renamed,
        dir,
        symlink: link,
        special,
        encrypted: false,
        method: 0,
        compressedSize: realSize,
        size: dir || link || special ? 0 : realSize,
        crc: 0,
        offset: dataStart,
        modified: octal(h, 136, 12) * 1000 || null,
        executable: !dir && isExecutableName(name),
        suspicious: false,
      });
      if (!dir && !link && !special) totalSize += realSize;
      longName = null;
      pax = {};
    }
    p = next;
  }
  return {
    entries,
    totalSize,
    comment: '',
    warnings: [],
    data: (e) => tar.subarray(e.offset, e.offset + e.size),
  };
}
