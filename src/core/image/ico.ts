/**
 * Writes an ICO container with PNG-compressed entries (supported by every browser and by
 * Windows since Vista). Each entry must already be a square PNG of the given size.
 */
export function writeIco(entries: { size: number; png: Uint8Array }[]): Uint8Array {
  const header = 6 + entries.length * 16;
  const total = header + entries.reduce((n, e) => n + e.png.length, 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint16(0, 0, true);
  dv.setUint16(2, 1, true);
  dv.setUint16(4, entries.length, true);
  let offset = header;
  entries.forEach((e, i) => {
    const d = 6 + i * 16;
    out[d] = e.size >= 256 ? 0 : e.size;
    out[d + 1] = e.size >= 256 ? 0 : e.size;
    out[d + 2] = 0;
    out[d + 3] = 0;
    dv.setUint16(d + 4, 1, true);
    dv.setUint16(d + 6, 32, true);
    dv.setUint32(d + 8, e.png.length, true);
    dv.setUint32(d + 12, offset, true);
    out.set(e.png, offset);
    offset += e.png.length;
  });
  return out;
}

/** Reads back the directory, for tests and for showing what a generated .ico contains. */
export function readIcoSizes(ico: Uint8Array): number[] {
  const dv = new DataView(ico.buffer, ico.byteOffset, ico.byteLength);
  if (dv.getUint16(0, true) !== 0 || dv.getUint16(2, true) !== 1) return [];
  const n = dv.getUint16(4, true);
  return Array.from({ length: n }, (_, i) => ico[6 + i * 16] || 256);
}
