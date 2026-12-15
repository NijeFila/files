import { extensionOf, FORMATS, formatsForExtension, type FormatId } from '../formats';
import { jpegOrientation } from '../image/strip';

const HEAD = 64 * 1024;

function ascii(b: Uint8Array, start: number, len: number): string {
  let s = '';
  for (let i = start; i < start + len && i < b.length; i++) s += String.fromCharCode(b[i]!);
  return s;
}

function startsWith(b: Uint8Array, sig: number[], offset = 0): boolean {
  if (b.length < offset + sig.length) return false;
  return sig.every((v, i) => b[offset + i] === v);
}

function indexOfAscii(b: Uint8Array, needle: string, from = 0, to = b.length): number {
  const first = needle.charCodeAt(0);
  outer: for (let i = from; i <= Math.min(to, b.length) - needle.length; i++) {
    if (b[i] !== first) continue;
    for (let j = 1; j < needle.length; j++) {
      if (b[i + j] !== needle.charCodeAt(j)) continue outer;
    }
    return i;
  }
  return -1;
}

/** ISO base media (HEIF, AVIF, MP4, MOV, M4A): decide by the major and compatible brands. */
function sniffIsoBmff(b: Uint8Array): FormatId | null {
  if (ascii(b, 4, 4) !== 'ftyp') return null;
  const size = (b[0]! << 24) | (b[1]! << 16) | (b[2]! << 8) | b[3]!;
  const brands = [ascii(b, 8, 4)];
  for (let i = 16; i + 4 <= Math.min(size, b.length); i += 4) brands.push(ascii(b, i, 4));
  const has = (...xs: string[]) => brands.some((br) => xs.includes(br));
  if (has('avif', 'avis')) return 'avif';
  if (has('heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'hevm', 'hevs', 'mif1', 'msf1'))
    return 'heic';
  if (has('M4A ', 'M4B ', 'M4P ')) return 'm4a';
  if (brands[0] === 'qt  ') return 'mov';
  if (
    has(
      'isom',
      'iso2',
      'iso4',
      'iso5',
      'iso6',
      'mp41',
      'mp42',
      'avc1',
      'dash',
      'M4V ',
      'MSNV',
      '3gp4',
      '3gp5',
      '3gp6',
      '3g2a',
      'mmp4',
      'f4v ',
    )
  )
    return 'mp4';
  return null;
}

function looksLikeMp3Frame(b: Uint8Array, i = 0): boolean {
  if (b.length < i + 4 || b[i] !== 0xff || (b[i + 1]! & 0xe0) !== 0xe0) return false;
  const version = (b[i + 1]! >> 3) & 3;
  const layer = (b[i + 1]! >> 1) & 3;
  const bitrate = b[i + 2]! >> 4;
  const rate = (b[i + 2]! >> 2) & 3;
  return version !== 1 && layer === 1 && bitrate !== 0 && bitrate !== 15 && rate !== 3;
}

function isProbablyText(b: Uint8Array): boolean {
  if (startsWith(b, [0xff, 0xfe]) || startsWith(b, [0xfe, 0xff])) return true;
  const n = Math.min(b.length, 8192);
  let control = 0;
  for (let i = 0; i < n; i++) {
    const c = b[i]!;
    if (c === 0) return false;
    if (c < 9 || (c > 13 && c < 32)) control++;
  }
  return control <= n * 0.01;
}

function sniffText(b: Uint8Array, ext: string): FormatId {
  let i = 0;
  if (startsWith(b, [0xef, 0xbb, 0xbf])) i = 3;
  while (i < b.length && (b[i] === 0x20 || b[i] === 0x09 || b[i] === 0x0a || b[i] === 0x0d)) i++;
  const lead = ascii(b, i, 256).toLowerCase();
  if (
    (lead.startsWith('<?xml') || lead.startsWith('<svg') || lead.startsWith('<!--')) &&
    indexOfAscii(b, '<svg', 0, 4096) >= 0
  )
    return 'svg';
  if (ext === 'json' || ext === 'geojson' || lead.startsWith('{') || lead.startsWith('['))
    return 'json';
  if (ext === 'tsv' || ext === 'tab') return 'tsv';
  if (ext === 'csv') return 'csv';
  // Without a telling extension, a regular delimiter count on the first lines means a table.
  const text = ascii(b, i, 4096);
  const lines = text
    .split(/\r?\n/)
    .slice(0, 5)
    .filter((l) => l.length > 0);
  if (lines.length >= 2) {
    for (const [delim, id] of [
      ['\t', 'tsv'],
      [';', 'csv'],
      [',', 'csv'],
    ] as const) {
      const counts = lines.map((l) => l.split(delim).length - 1);
      if (counts[0]! > 0 && counts.every((c) => c === counts[0])) return id;
    }
  }
  return 'txt';
}

export function sniffBytes(b: Uint8Array, name = ''): FormatId | null {
  const ext = extensionOf(name);
  if (indexOfAscii(b, '%PDF-', 0, 1024) >= 0) return 'pdf';
  if (startsWith(b, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (ascii(b, 0, 6) === 'GIF87a' || ascii(b, 0, 6) === 'GIF89a') return 'gif';
  if (ascii(b, 0, 4) === 'RIFF') {
    const kind = ascii(b, 8, 4);
    if (kind === 'WEBP') return 'webp';
    if (kind === 'WAVE') return 'wav';
    return null;
  }
  const iso = sniffIsoBmff(b);
  if (iso) return iso;
  if (startsWith(b, [0x50, 0x4b, 0x03, 0x04]) || startsWith(b, [0x50, 0x4b, 0x05, 0x06]))
    return 'zip';
  if (startsWith(b, [0x1f, 0x8b])) return 'gzip';
  if (ascii(b, 257, 5) === 'ustar') return 'tar';
  if (startsWith(b, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) return '7z';
  if (ascii(b, 0, 6) === 'Rar!\x1a\x07') return 'rar';
  if (startsWith(b, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return 'ole';
  if (ascii(b, 0, 4) === 'OggS') return 'ogg';
  if (ascii(b, 0, 4) === 'fLaC') return 'flac';
  if (ascii(b, 0, 3) === 'ID3' || looksLikeMp3Frame(b)) return 'mp3';
  if (startsWith(b, [0x1a, 0x45, 0xdf, 0xa3])) {
    return indexOfAscii(b, 'webm', 0, 64) >= 0 ? 'webm' : 'mkv';
  }
  if (ascii(b, 0, 2) === 'BM' && b.length > 26 && b[14]! >= 12) return 'bmp';
  if (startsWith(b, [0x49, 0x49, 0x2a, 0x00]) || startsWith(b, [0x4d, 0x4d, 0x00, 0x2a]))
    return 'tiff';
  if (startsWith(b, [0x00, 0x00, 0x01, 0x00]) && b.length > 6 && (b[4]! | (b[5]! << 8)) > 0)
    return 'ico';
  if (ascii(b, 0, 2) === 'MZ') return 'exe';
  if (startsWith(b, [0x7f, 0x45, 0x4c, 0x46])) return 'elf';
  if (isProbablyText(b)) return sniffText(b, ext);
  return null;
}

export interface Inspection {
  format: FormatId | null;
  /** The extension claims a different format than the content. */
  extensionMismatch: boolean;
  size: number;
  /** Format-specific facts found while sniffing. */
  facts: {
    encrypted?: boolean;
    signed?: boolean;
    /** Stored pixel size, before any EXIF orientation. */
    width?: number;
    height?: number;
    /** JPEG EXIF orientation 1-8; 5-8 display the picture with width and height swapped. */
    orientation?: number;
    animated?: boolean;
  };
}

/** Lists ZIP member names from the central directory to tell Office files from plain archives. */
async function zipFlavour(blob: Blob): Promise<FormatId> {
  const tailLen = Math.min(blob.size, 66 * 1024);
  const tail = new Uint8Array(await blob.slice(blob.size - tailLen).arrayBuffer());
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 0x05 && tail[i + 3] === 0x06) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return 'zip';
  const dv = new DataView(tail.buffer, tail.byteOffset);
  const cdSize = dv.getUint32(eocd + 12, true);
  const cdOffset = dv.getUint32(eocd + 16, true);
  if (cdOffset === 0xffffffff || cdSize > 8 * 1024 * 1024) return 'zip';
  const cd = new Uint8Array(await blob.slice(cdOffset, cdOffset + cdSize).arrayBuffer());
  const names: string[] = [];
  const cdv = new DataView(cd.buffer);
  for (let p = 0; p + 46 <= cd.length && names.length < 2000;) {
    if (cdv.getUint32(p, true) !== 0x02014b50) break;
    const nameLen = cdv.getUint16(p + 28, true);
    const extraLen = cdv.getUint16(p + 30, true);
    const commentLen = cdv.getUint16(p + 32, true);
    names.push(ascii(cd, p + 46, nameLen));
    p += 46 + nameLen + extraLen + commentLen;
  }
  const has = (prefix: string) => names.some((n) => n.startsWith(prefix));
  if (names.includes('[Content_Types].xml')) {
    if (has('xl/')) return 'xlsx';
    if (has('word/')) return 'docx';
    if (has('ppt/')) return 'pptx';
  }
  if (names.includes('mimetype') && has('content.xml')) return 'odf';
  return 'zip';
}

function imageSize(b: Uint8Array, format: FormatId): { width: number; height: number } | null {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  try {
    if (format === 'png' && b.length >= 24)
      return { width: dv.getUint32(16), height: dv.getUint32(20) };
    if (format === 'gif' && b.length >= 10)
      return { width: dv.getUint16(6, true), height: dv.getUint16(8, true) };
    if (format === 'bmp' && b.length >= 26)
      return { width: dv.getInt32(18, true), height: Math.abs(dv.getInt32(22, true)) };
    if (format === 'webp' && b.length >= 30) {
      const chunk = ascii(b, 12, 4);
      if (chunk === 'VP8X')
        return {
          width: 1 + (b[24]! | (b[25]! << 8) | (b[26]! << 16)),
          height: 1 + (b[27]! | (b[28]! << 8) | (b[29]! << 16)),
        };
      if (chunk === 'VP8L') {
        const bits = dv.getUint32(21, true);
        return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
      }
      if (chunk === 'VP8 ')
        return { width: dv.getUint16(26, true) & 0x3fff, height: dv.getUint16(28, true) & 0x3fff };
    }
    if (format === 'jpeg') {
      for (let i = 2; i + 9 < b.length;) {
        if (b[i] !== 0xff) return null;
        const marker = b[i + 1]!;
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
          i += 2;
          continue;
        }
        const len = dv.getUint16(i + 2);
        if (
          marker >= 0xc0 &&
          marker <= 0xcf &&
          marker !== 0xc4 &&
          marker !== 0xc8 &&
          marker !== 0xcc
        )
          return { height: dv.getUint16(i + 5), width: dv.getUint16(i + 7) };
        i += 2 + len;
      }
    }
    if (format === 'heic' || format === 'avif') {
      // 'ispe' property boxes carry the image extents; the largest one is the primary image.
      let best: { width: number; height: number } | null = null;
      for (let i = indexOfAscii(b, 'ispe'); i >= 0; i = indexOfAscii(b, 'ispe', i + 4)) {
        if (i + 16 > b.length) break;
        const width = dv.getUint32(i + 8);
        const height = dv.getUint32(i + 12);
        if (!best || width * height > best.width * best.height) best = { width, height };
      }
      return best;
    }
  } catch {
    return null;
  }
  return null;
}

function isAnimated(b: Uint8Array, format: FormatId): boolean {
  if (format === 'png')
    return (
      indexOfAscii(b, 'acTL', 8, Math.min(b.length, 4096)) >= 0 &&
      indexOfAscii(b, 'acTL', 8) < indexOfAscii(b, 'IDAT', 8)
    );
  if (format === 'webp') return ascii(b, 12, 4) === 'VP8X' && (b[20]! & 0x02) !== 0;
  if (format === 'avif') return indexOfAscii(b, 'avis', 0, 64) >= 0;
  if (format === 'gif') {
    // Count image descriptors that follow a graphic control extension; two or more means frames.
    let frames = 0;
    for (
      let i = indexOfAscii(b, '\x21\xf9\x04');
      i >= 0 && frames < 2;
      i = indexOfAscii(b, '\x21\xf9\x04', i + 3)
    ) {
      if (b[i + 8] === 0x2c) frames++;
    }
    return frames >= 2;
  }
  return false;
}

/** PDF facts from the first and last 64 KiB: enough for an encryption dictionary or signature field. */
function pdfFacts(head: Uint8Array, tail: Uint8Array): Inspection['facts'] {
  const has = (s: string) => indexOfAscii(tail, s) >= 0 || indexOfAscii(head, s) >= 0;
  return { encrypted: has('/Encrypt'), signed: has('/ByteRange') && has('/Sig') };
}

export async function inspectFile(file: Blob, name: string): Promise<Inspection> {
  const head = new Uint8Array(await file.slice(0, HEAD).arrayBuffer());
  let format = sniffBytes(head, name);
  const facts: Inspection['facts'] = {};
  if (format === 'zip') format = await zipFlavour(file);
  if (format === 'pdf') {
    const tail =
      file.size > HEAD ? new Uint8Array(await file.slice(file.size - HEAD).arrayBuffer()) : head;
    Object.assign(facts, pdfFacts(head, tail));
  }
  if (format && FORMATS[format].kind === 'image') {
    const size = imageSize(head, format);
    if (size) Object.assign(facts, size);
    if (format === 'jpeg') facts.orientation = jpegOrientation(head);
    // GIF frames can start far into the file, so animated GIFs up to 32 MiB are read whole.
    const scan =
      format === 'gif' && file.size > HEAD && file.size <= 32 * 1024 * 1024
        ? new Uint8Array(await file.arrayBuffer())
        : head;
    facts.animated = isAnimated(scan, format);
  }
  const ext = extensionOf(name);
  const claimed = formatsForExtension(ext);
  const textual = format === 'txt' || format === 'csv' || format === 'tsv' || format === 'json';
  const extensionMismatch =
    format !== null &&
    claimed.length > 0 &&
    !claimed.includes(format) &&
    !(textual && claimed.some((c) => FORMATS[c].kind === 'data' || c === 'txt'));
  return { format, extensionMismatch, size: file.size, facts };
}
