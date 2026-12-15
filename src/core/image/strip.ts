import { crc32 } from '../crc32';
import { FileError } from '../errors';

/**
 * Lossless metadata removal: the compressed image data is copied byte for byte and only
 * metadata containers are dropped or blanked. Supported for JPEG, PNG and WebP; other formats
 * need re-encoding (the converter drops metadata) and the UI says so.
 */
export type StripMode = 'all' | 'location';

export interface StripOptions {
  mode: StripMode;
  /** Keep the ICC colour profile; without it wide-gamut photos can look washed out. */
  keepColorProfile: boolean;
  /** JPEG only: keep the EXIF orientation flag so the photo is not shown sideways. */
  keepOrientation: boolean;
}

export interface StripReport {
  removed: string[];
  kept: string[];
}

const XMP_SIG = 'http://ns.adobe.com/xap/1.0/\0';
const XMP_EXT_SIG = 'http://ns.adobe.com/xmp/extension/\0';

function ascii(b: Uint8Array, start: number, len: number): string {
  let s = '';
  for (let i = start; i < start + len && i < b.length; i++) s += String.fromCharCode(b[i]!);
  return s;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

// ---------- EXIF (TIFF structure) helpers ----------

interface Tiff {
  le: boolean;
  dv: DataView;
  /** Offset of the TIFF header inside the buffer. */
  base: number;
}

function tiffAt(b: Uint8Array, base: number): Tiff | null {
  if (b.length < base + 8) return null;
  const order = ascii(b, base, 2);
  if (order !== 'II' && order !== 'MM') return null;
  const le = order === 'II';
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (dv.getUint16(base + 2, le) !== 42) return null;
  return { le, dv, base };
}

const TYPE_SIZE: Record<number, number> = {
  1: 1,
  2: 1,
  3: 2,
  4: 4,
  5: 8,
  6: 1,
  7: 1,
  8: 2,
  9: 4,
  10: 8,
  11: 4,
  12: 8,
};

function findEntry(t: Tiff, ifd: number, tag: number): number | null {
  const n = t.dv.getUint16(t.base + ifd, t.le);
  for (let i = 0; i < n; i++) {
    const e = t.base + ifd + 2 + i * 12;
    if (e + 12 > t.dv.byteLength) return null;
    if (t.dv.getUint16(e, t.le) === tag) return e;
  }
  return null;
}

export function readOrientation(exifTiff: Uint8Array, base = 0): number {
  const t = tiffAt(exifTiff, base);
  if (!t) return 1;
  const ifd0 = t.dv.getUint32(base + 4, t.le);
  if (base + ifd0 + 2 > exifTiff.length) return 1;
  const e = findEntry(t, ifd0, 0x0112);
  if (e === null) return 1;
  const v = t.dv.getUint16(e + 8, t.le);
  return v >= 1 && v <= 8 ? v : 1;
}

/** EXIF orientation of a JPEG from its first bytes (the Exif segment comes right after SOI). */
export function jpegOrientation(head: Uint8Array): number {
  for (let i = 2; i + 10 < head.length;) {
    if (head[i] !== 0xff) break;
    const m = head[i + 1]!;
    const len = (head[i + 2]! << 8) | head[i + 3]!;
    if (m === 0xe1 && ascii(head, i + 4, 6) === 'Exif\0\0')
      return readOrientation(head.subarray(i + 10, i + 2 + len));
    if (m === 0xda) break;
    i += 2 + len;
  }
  return 1;
}

/**
 * Empties the GPS IFD in place: entry count set to zero, entries and their out-of-line values
 * overwritten with zeros. Sizes and offsets elsewhere stay valid, so nothing else moves.
 * Returns whether any GPS data was present.
 */
export function blankGps(b: Uint8Array, base: number): boolean {
  const t = tiffAt(b, base);
  if (!t) return false;
  const ifd0 = t.dv.getUint32(base + 4, t.le);
  if (base + ifd0 + 2 > b.length) return false;
  const ptr = findEntry(t, ifd0, 0x8825);
  if (ptr === null) return false;
  const gps = t.dv.getUint32(ptr + 8, t.le);
  const start = base + gps;
  if (start + 2 > b.length) return false;
  const n = t.dv.getUint16(start, t.le);
  for (let i = 0; i < n; i++) {
    const e = start + 2 + i * 12;
    if (e + 12 > b.length) break;
    const type = t.dv.getUint16(e + 2, t.le);
    const count = t.dv.getUint32(e + 4, t.le);
    const size = (TYPE_SIZE[type] ?? 1) * count;
    if (size > 4) {
      const off = base + t.dv.getUint32(e + 8, t.le);
      if (off + size <= b.length) b.fill(0, off, off + size);
    }
    b.fill(0, e, e + 12);
  }
  t.dv.setUint16(start, 0, t.le);
  return n > 0;
}

/** A minimal APP1 Exif segment that only carries an orientation value. */
export function orientationOnlyExif(orientation: number): Uint8Array {
  const tiff = new Uint8Array(8 + 2 + 12 + 4);
  const dv = new DataView(tiff.buffer);
  tiff.set([0x4d, 0x4d, 0x00, 0x2a]);
  dv.setUint32(4, 8);
  dv.setUint16(8, 1);
  dv.setUint16(10, 0x0112);
  dv.setUint16(12, 3);
  dv.setUint32(14, 1);
  dv.setUint16(18, orientation);
  dv.setUint32(22, 0);
  const payload = concat([new TextEncoder().encode('Exif\0\0'), tiff]);
  const seg = new Uint8Array(4 + payload.length);
  seg.set([0xff, 0xe1, (payload.length + 2) >> 8, (payload.length + 2) & 0xff]);
  seg.set(payload, 4);
  return seg;
}

// ---------- JPEG ----------

/** Offset just past the EOI of the first (main) image, scanning entropy-coded data correctly. */
function jpegEnd(b: Uint8Array, from: number): number {
  let i = from;
  while (i < b.length - 1) {
    if (b[i] !== 0xff) {
      i++;
      continue;
    }
    const m = b[i + 1]!;
    if (m === 0x00 || (m >= 0xd0 && m <= 0xd7) || m === 0xff) {
      i += m === 0xff ? 1 : 2;
      continue;
    }
    if (m === 0xd9) return i + 2;
    // Another marker segment between scans (progressive JPEG): skip its payload.
    const len = (b[i + 2]! << 8) | b[i + 3]!;
    i += 2 + len;
  }
  return b.length;
}

export function stripJpeg(
  input: Uint8Array,
  o: StripOptions,
): { bytes: Uint8Array; report: StripReport } {
  if (input[0] !== 0xff || input[1] !== 0xd8) throw new FileError('decodeFailed');
  const removed = new Set<string>();
  const kept = new Set<string>();
  const parts: Uint8Array[] = [input.subarray(0, 2)];
  let orientation = 1;
  let i = 2;
  while (i + 4 <= input.length) {
    if (input[i] !== 0xff) throw new FileError('decodeFailed');
    const m = input[i + 1]!;
    if (m === 0xff) {
      i++;
      continue;
    }
    const len = (input[i + 2]! << 8) | input[i + 3]!;
    const seg = input.subarray(i, i + 2 + len);
    const body = input.subarray(i + 4, i + 2 + len);
    if (m === 0xda) {
      // Start of scan: everything up to the main image's EOI is image data. Anything after it
      // (secondary images from MPF, depth or gain maps, trailing junk) is dropped.
      const end = jpegEnd(input, i + 2 + len);
      parts.push(input.subarray(i, end));
      if (end < input.length) removed.add('trailing');
      break;
    }
    let keep = true;
    if (m === 0xe1 && ascii(body, 0, 6) === 'Exif\0\0') {
      orientation = readOrientation(body, 6);
      if (o.mode === 'location') {
        const copy = seg.slice();
        if (blankGps(copy, 10)) removed.add('gps');
        parts.push(copy);
        kept.add('exif');
        keep = false;
      } else {
        removed.add('exif');
        keep = false;
      }
    } else if (
      m === 0xe1 &&
      (ascii(body, 0, XMP_SIG.length) === XMP_SIG ||
        ascii(body, 0, XMP_EXT_SIG.length) === XMP_EXT_SIG)
    ) {
      removed.add('xmp');
      keep = false;
    } else if (m === 0xed) {
      removed.add('iptc');
      keep = false;
    } else if (m === 0xe2 && ascii(body, 0, 12) === 'ICC_PROFILE\0') {
      if (o.mode === 'all' && !o.keepColorProfile) {
        removed.add('icc');
        keep = false;
      } else kept.add('icc');
    } else if (m === 0xe2 && ascii(body, 0, 4) === 'MPF\0') {
      removed.add('mpf');
      keep = false;
    } else if (m === 0xfe) {
      if (o.mode === 'all') {
        removed.add('comment');
        keep = false;
      } else kept.add('comment');
    } else if (m >= 0xe1 && m <= 0xef && m !== 0xee) {
      // Other application segments (camera vendors, editors). APP0 (JFIF) and APP14 (Adobe
      // colour transform) are needed to decode correctly and stay.
      if (o.mode === 'all') {
        removed.add('app');
        keep = false;
      }
    }
    if (keep) parts.push(seg);
    i += 2 + len;
  }
  if (o.mode === 'all' && o.keepOrientation && orientation !== 1) {
    // Right after SOI (and JFIF, when present), as viewers expect.
    const jfif = parts[1] && parts[1][1] === 0xe0 ? 2 : 1;
    parts.splice(jfif, 0, orientationOnlyExif(orientation));
    kept.add('orientation');
  }
  return { bytes: concat(parts), report: { removed: [...removed], kept: [...kept] } };
}

// ---------- PNG ----------

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** Ancillary chunks that affect how the pixels look, or animation; kept in every mode. */
const PNG_RENDERING = new Set([
  'tRNS',
  'gAMA',
  'cHRM',
  'sRGB',
  'sBIT',
  'bKGD',
  'pHYs',
  'acTL',
  'fcTL',
  'fdAT',
  'cICP',
  'mDCV',
  'cLLI',
]);

export function stripPng(
  input: Uint8Array,
  o: StripOptions,
): { bytes: Uint8Array; report: StripReport } {
  if (!PNG_SIG.every((v, k) => input[k] === v)) throw new FileError('decodeFailed');
  const dv = new DataView(input.buffer, input.byteOffset, input.byteLength);
  const removed = new Set<string>();
  const kept = new Set<string>();
  const parts: Uint8Array[] = [input.subarray(0, 8)];
  for (let i = 8; i + 12 <= input.length;) {
    const len = dv.getUint32(i);
    const type = ascii(input, i + 4, 4);
    const chunk = input.subarray(i, i + 12 + len);
    const critical = type.charCodeAt(0) < 97;
    let keep = critical || PNG_RENDERING.has(type);
    if (type === 'iCCP') {
      keep = o.mode === 'location' || o.keepColorProfile;
      (keep ? kept : removed).add('icc');
    } else if (type === 'eXIf') {
      if (o.mode === 'location') {
        // Blank the GPS block inside the raw TIFF data and recompute the chunk CRC.
        const copy = chunk.slice();
        if (blankGps(copy, 8)) removed.add('gps');
        new DataView(copy.buffer).setUint32(8 + len, crc32(copy.subarray(4, 8 + len)));
        parts.push(copy);
        kept.add('exif');
      } else removed.add('exif');
      keep = false;
    } else if (type === 'iTXt' && ascii(input, i + 8, 17) === 'XML:com.adobe.xmp') {
      removed.add('xmp');
      keep = false;
    } else if (type === 'tEXt' || type === 'zTXt' || type === 'iTXt' || type === 'tIME') {
      keep = o.mode === 'location';
      (keep ? kept : removed).add('text');
    } else if (!keep) {
      keep = o.mode === 'location';
      if (!keep) removed.add('app');
    }
    if (keep) parts.push(chunk);
    i += 12 + len;
    if (type === 'IEND') {
      if (i < input.length) removed.add('trailing');
      break;
    }
  }
  return { bytes: concat(parts), report: { removed: [...removed], kept: [...kept] } };
}

// ---------- WebP ----------

export function stripWebp(
  input: Uint8Array,
  o: StripOptions,
): { bytes: Uint8Array; report: StripReport } {
  if (ascii(input, 0, 4) !== 'RIFF' || ascii(input, 8, 4) !== 'WEBP')
    throw new FileError('decodeFailed');
  const dv = new DataView(input.buffer, input.byteOffset, input.byteLength);
  const removed = new Set<string>();
  const kept = new Set<string>();
  const chunks: Uint8Array[] = [];
  let vp8x: Uint8Array | null = null;
  const riffEnd = Math.min(input.length, 8 + dv.getUint32(4, true));
  for (let i = 12; i + 8 <= riffEnd;) {
    const type = ascii(input, i, 4);
    const size = dv.getUint32(i + 4, true);
    const total = 8 + size + (size & 1);
    const chunk = input.subarray(i, i + total);
    if (type === 'VP8X') {
      vp8x = chunk.slice();
      chunks.push(vp8x);
    } else if (type === 'EXIF') {
      if (o.mode === 'location') {
        const copy = chunk.slice();
        const base = ascii(copy, 8, 6) === 'Exif\0\0' ? 14 : 8;
        if (blankGps(copy, base)) removed.add('gps');
        chunks.push(copy);
        kept.add('exif');
      } else removed.add('exif');
    } else if (type === 'XMP ') {
      removed.add('xmp');
    } else if (type === 'ICCP') {
      if (o.mode === 'all' && !o.keepColorProfile) removed.add('icc');
      else {
        kept.add('icc');
        chunks.push(chunk);
      }
    } else {
      chunks.push(chunk);
    }
    i += total;
  }
  if (vp8x) {
    // Feature flags must match the chunks that remain.
    let flags = vp8x[8]!;
    if (removed.has('exif') && !kept.has('exif')) flags &= ~0x08;
    if (removed.has('xmp')) flags &= ~0x04;
    if (removed.has('icc')) flags &= ~0x20;
    vp8x[8] = flags;
  }
  const body = concat(chunks);
  const header = new Uint8Array(12);
  header.set(input.subarray(0, 12));
  new DataView(header.buffer).setUint32(4, 4 + body.length, true);
  return { bytes: concat([header, body]), report: { removed: [...removed], kept: [...kept] } };
}

export type StrippableFormat = 'jpeg' | 'png' | 'webp';

export function stripMetadata(
  format: StrippableFormat,
  input: Uint8Array,
  o: StripOptions,
): { bytes: Uint8Array; report: StripReport } {
  if (format === 'jpeg') return stripJpeg(input, o);
  if (format === 'png') return stripPng(input, o);
  return stripWebp(input, o);
}
