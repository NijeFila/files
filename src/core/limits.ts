/**
 * Hard limits that keep a browser tab from being exhausted by one file. They are deliberately
 * conservative for phones; docs/limitations.md lists them, generated from this file.
 */
const MiB = 1024 * 1024;

export const LIMITS = {
  /** Sum of input sizes for one PDF operation (qpdf reads inputs lazily; the output is in memory). */
  pdfTotalBytes: 1024 * MiB,
  pdfFiles: 100,
  /** Rendering a page to pixels (previews, PDF to image, OCR). */
  renderPixels: 40_000_000,
  imageFileBytes: 256 * MiB,
  /** Decoded pixels per image; 100 MP is ~400 MB of RGBA. */
  imagePixels: 100_000_000,
  imageBatch: 500,
  zipEntries: 20_000,
  zipTotalBytes: 2048 * MiB,
  /** Entries larger than 1 MiB may expand at most this much; text compresses ~10:1, bombs ~1000:1. */
  zipRatio: 200,
  zipCreateBytes: 2048 * MiB,
  dataFileBytes: 200 * MiB,
  dataCells: 20_000_000,
  ocrPages: 200,
  mediaFileBytes: 4096 * MiB,
} as const;

export const MIB = MiB;
