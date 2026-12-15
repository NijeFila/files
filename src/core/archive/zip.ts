import { Inflate, Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import { crc32 } from '../crc32';
import { FileError } from '../errors';
import { isExecutableName } from '../formats';
import { LIMITS } from '../limits';
import { decodeZipName, safeArchivePath, type UnsafeReason } from './paths';

export interface ArchiveEntry {
  index: number;
  name: string;
  /** Safe relative path, or null when the entry is refused (see `unsafe`). */
  path: string | null;
  unsafe?: UnsafeReason;
  renamed: boolean;
  dir: boolean;
  symlink: boolean;
  /** Device, pipe, socket or other non-regular entry: listed, never extracted. */
  special: boolean;
  encrypted: boolean;
  /** 0 stored, 8 deflate; anything else cannot be extracted here. */
  method: number;
  compressedSize: number;
  size: number;
  crc: number;
  offset: number;
  modified: number | null;
  executable: boolean;
  /** Declared expansion is beyond the ratio limit. */
  suspicious: boolean;
}

export interface ArchiveListing {
  entries: ArchiveEntry[];
  totalSize: number;
  comment: string;
  warnings: string[];
}

const u16 = (dv: DataView, o: number) => dv.getUint16(o, true);
const u32 = (dv: DataView, o: number) => dv.getUint32(o, true);
const u64 = (dv: DataView, o: number) => Number(dv.getBigUint64(o, true));

async function bytesAt(blob: Blob, start: number, len: number): Promise<Uint8Array> {
  return new Uint8Array(await blob.slice(start, start + len).arrayBuffer());
}

function dosTime(date: number, time: number): number | null {
  if (date === 0) return null;
  const d = new Date(
    (date >> 9) + 1980,
    ((date >> 5) & 15) - 1,
    date & 31,
    time >> 11,
    (time >> 5) & 63,
    (time & 31) * 2,
  );
  return Number.isNaN(d.getTime()) ? null : d.getTime();
}

/** Reads the central directory: names, sizes and flags, without decompressing anything. */
export async function listZip(blob: Blob): Promise<ArchiveListing> {
  const tailLen = Math.min(blob.size, 65_557);
  const tail = await bytesAt(blob, blob.size - tailLen, tailLen);
  const tdv = new DataView(tail.buffer);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (u32(tdv, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new FileError('zipDamaged');
  let count = u16(tdv, eocd + 10);
  let cdSize = u32(tdv, eocd + 12);
  let cdOffset = u32(tdv, eocd + 16);
  const comment = decodeZipName(tail.subarray(eocd + 22, eocd + 22 + u16(tdv, eocd + 20)), true);
  const warnings: string[] = [];
  // ZIP64: the classic record holds 0xFFFF/0xFFFFFFFF and a locator points to the real one.
  if (
    (count === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) &&
    eocd >= 20 &&
    u32(tdv, eocd - 20) === 0x07064b50
  ) {
    const recOffset = u64(tdv, eocd - 12);
    const rec = await bytesAt(blob, recOffset, 56);
    const rdv = new DataView(rec.buffer);
    if (u32(rdv, 0) !== 0x06064b50) throw new FileError('zipDamaged');
    count = u64(rdv, 32);
    cdSize = u64(rdv, 40);
    cdOffset = u64(rdv, 48);
  }
  if (count > LIMITS.zipEntries)
    throw new FileError('tooManyFiles', { count, limit: LIMITS.zipEntries });
  if (cdOffset + cdSize > blob.size) throw new FileError('zipDamaged');
  const cd = await bytesAt(blob, cdOffset, cdSize);
  const dv = new DataView(cd.buffer);
  const entries: ArchiveEntry[] = [];
  let totalSize = 0;
  for (let p = 0, i = 0; i < count; i++) {
    if (p + 46 > cd.length || u32(dv, p) !== 0x02014b50) throw new FileError('zipDamaged');
    const madeBy = u16(dv, p + 4) >> 8;
    const flags = u16(dv, p + 8);
    const method = u16(dv, p + 10);
    const modified = dosTime(u16(dv, p + 14), u16(dv, p + 12));
    const crc = u32(dv, p + 16);
    let compressedSize = u32(dv, p + 20);
    let size = u32(dv, p + 24);
    const nameLen = u16(dv, p + 28);
    const extraLen = u16(dv, p + 30);
    const commentLen = u16(dv, p + 32);
    const external = u32(dv, p + 38);
    let offset = u32(dv, p + 42);
    const name = decodeZipName(cd.subarray(p + 46, p + 46 + nameLen), (flags & 0x0800) !== 0);
    // ZIP64 extra field: only the fields that overflowed are present, in this order.
    for (let e = p + 46 + nameLen; e + 4 <= p + 46 + nameLen + extraLen;) {
      const id = u16(dv, e);
      const len = u16(dv, e + 2);
      if (id === 0x0001) {
        let q = e + 4;
        if (size === 0xffffffff) {
          size = u64(dv, q);
          q += 8;
        }
        if (compressedSize === 0xffffffff) {
          compressedSize = u64(dv, q);
          q += 8;
        }
        if (offset === 0xffffffff) offset = u64(dv, q);
      }
      e += 4 + len;
    }
    const unixMode = madeBy === 3 ? external >>> 16 : 0;
    const type = unixMode & 0o170000;
    const symlink = type === 0o120000;
    // Pipes, sockets and device nodes (from a Unix zip of /dev, say) are not files to write.
    const special =
      type === 0o010000 || type === 0o020000 || type === 0o060000 || type === 0o140000;
    const dir = name.endsWith('/') || name.endsWith('\\') || (external & 0x10) !== 0;
    const safe = safeArchivePath(name);
    totalSize += dir ? 0 : size;
    entries.push({
      index: i,
      name,
      path: safe.path,
      unsafe: safe.reason,
      renamed: safe.renamed,
      dir,
      symlink,
      special,
      encrypted: (flags & 1) !== 0,
      method,
      compressedSize,
      size,
      crc,
      offset,
      modified,
      executable: !dir && isExecutableName(name),
      suspicious: size > 1024 * 1024 && size / Math.max(1, compressedSize) > LIMITS.zipRatio,
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  if (totalSize > LIMITS.zipTotalBytes) warnings.push('totalSize');
  return { entries, totalSize, comment, warnings };
}

/**
 * Decompresses one member with the limits enforced on the actual output, not on the sizes the
 * archive claims: output stops at the declared size, at the ratio limit and at the byte budget.
 */
export async function extractZipEntry(
  blob: Blob,
  entry: ArchiveEntry,
  budget = LIMITS.zipTotalBytes,
): Promise<Uint8Array> {
  if (entry.encrypted) throw new FileError('zipEncrypted');
  if (entry.symlink || entry.special)
    throw new FileError('unsupported', { detail: entry.symlink ? 'symlink' : 'special file' });
  if (entry.method !== 0 && entry.method !== 8)
    throw new FileError('zipMethod', { method: entry.method });
  if (entry.size > budget) throw new FileError('zipBomb');
  const head = await bytesAt(blob, entry.offset, 30);
  const hdv = new DataView(head.buffer);
  if (head.length < 30 || u32(hdv, 0) !== 0x04034b50) throw new FileError('zipDamaged');
  const start = entry.offset + 30 + u16(hdv, 26) + u16(hdv, 28);
  const raw = blob.slice(start, start + entry.compressedSize);
  let out: Uint8Array;
  if (entry.method === 0) {
    out = new Uint8Array(await raw.arrayBuffer());
  } else {
    const chunks: Uint8Array[] = [];
    let produced = 0;
    let failure: FileError | null = null;
    const inflate = new Inflate((chunk) => {
      produced += chunk.length;
      if (produced > entry.size || produced > budget) failure = new FileError('zipBomb');
      else if (
        produced > 1024 * 1024 &&
        produced / Math.max(1, entry.compressedSize) > LIMITS.zipRatio
      )
        failure = new FileError('zipBomb');
      else chunks.push(chunk);
    });
    const reader = raw.stream().getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (failure) break;
      try {
        if (done) {
          inflate.push(new Uint8Array(0), true);
          break;
        }
        inflate.push(value);
      } catch {
        throw new FileError('zipDamaged');
      }
    }
    if (failure) {
      await reader.cancel();
      throw failure;
    }
    out = new Uint8Array(produced);
    let o = 0;
    for (const c of chunks) {
      out.set(c, o);
      o += c.length;
    }
  }
  if (out.length !== entry.size || crc32(out) !== entry.crc) throw new FileError('zipDamaged');
  return out;
}

/** Already-compressed formats are stored rather than deflated again: same size, much faster. */
const STORE =
  /\.(jpe?g|png|gif|webp|avif|heic|heif|mp[34]|m4[av]|mov|webm|mkv|ogg|opus|flac|aac|zip|gz|tgz|bz2|xz|7z|rar|zst|docx|xlsx|pptx|odt|ods|odp|epub|jar|apk|woff2?)$/i;

export interface ZipInput {
  path: string;
  data: Blob;
  modified?: number;
}

/** Streams members into a ZIP; names are UTF-8 with the language-encoding flag set by fflate. */
export async function createZip(
  files: ZipInput[],
  level: 0 | 6 | 9 = 6,
  onProgress?: (done: number, total: number) => void,
): Promise<Blob> {
  const total = files.reduce((n, f) => n + f.data.size, 0);
  if (total > LIMITS.zipCreateBytes)
    throw new FileError('tooLarge', { size: total, limit: LIMITS.zipCreateBytes });
  const parts: Uint8Array[] = [];
  let error: unknown = null;
  const zip = new Zip((err, chunk) => {
    if (err) error = err;
    else parts.push(chunk);
  });
  let done = 0;
  for (const f of files) {
    const mtime =
      f.modified && f.modified > Date.UTC(1980, 0, 2) ? new Date(f.modified) : new Date();
    const member =
      level === 0 || STORE.test(f.path)
        ? new ZipPassThrough(f.path)
        : new ZipDeflate(f.path, { level });
    member.mtime = mtime;
    zip.add(member);
    const reader = f.data.stream().getReader();
    for (;;) {
      const { value, done: end } = await reader.read();
      if (end) {
        member.push(new Uint8Array(0), true);
        break;
      }
      member.push(value);
      done += value.length;
      onProgress?.(done, total);
    }
    if (error) throw error;
  }
  zip.end();
  if (error) throw error;
  return new Blob(parts as BlobPart[], { type: 'application/zip' });
}
