import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef } from 'pdf-lib';
import { qpdfToPdf, type QpdfInput } from './qpdf';

export type CompressMode = 'lossless' | 'balanced' | 'strong' | 'custom';

export interface CompressOptions {
  mode: CompressMode;
  /** Target resolution for photos, relative to the largest page. Used by lossy modes. */
  dpi: number;
  /** JPEG quality 1-100 for re-encoded photos. */
  quality: number;
}

export const COMPRESS_PRESETS: Record<Exclude<CompressMode, 'custom'>, CompressOptions> = {
  lossless: { mode: 'lossless', dpi: 0, quality: 0 },
  balanced: { mode: 'balanced', dpi: 150, quality: 75 },
  strong: { mode: 'strong', dpi: 100, quality: 60 },
};

/** Rewrites structure only: object streams, maximum Flate, unused resources dropped. */
export const LOSSLESS_ARGS = [
  '--object-streams=generate',
  '--compress-streams=y',
  '--recompress-flate',
  '--compression-level=9',
  '--remove-unreferenced-resources=yes',
];

/**
 * Re-encodes one JPEG image. Returns null to keep the original (decode failed, or not smaller).
 * Injected so this module stays free of browser image APIs and can be tested in Node.
 */
export type JpegRecoder = (jpeg: Uint8Array, gray: boolean, maxDim: number, quality: number) => Promise<{ bytes: Uint8Array; width: number; height: number } | null>;

export interface RecompressStats {
  images: number;
  recompressed: number;
  skipped: number;
}

function resolve<T>(doc: PDFDocument, v: unknown): T | undefined {
  return (v instanceof PDFRef ? doc.context.lookup(v) : v) as T | undefined;
}

/** Number of colour components when the image is a plain RGB or grey JPEG we can safely redo. */
function simpleComponents(doc: PDFDocument, cs: unknown): 1 | 3 | null {
  const v = resolve<PDFName | PDFArray>(doc, cs);
  if (v === PDFName.of('DeviceRGB')) return 3;
  if (v === PDFName.of('DeviceGray')) return 1;
  if (v instanceof PDFArray && v.size() === 2 && v.get(0) === PDFName.of('ICCBased')) {
    const icc = resolve<PDFRawStream>(doc, v.get(1));
    const n = icc?.dict.get(PDFName.of('N'));
    if (n instanceof PDFNumber && (n.asNumber() === 3 || n.asNumber() === 1)) return n.asNumber() as 1 | 3;
  }
  return null;
}

/**
 * Re-encodes JPEG photos that are larger than needed. Text, vector drawings, fonts and every
 * non-JPEG object are left alone; CMYK, masked-matte, inverted-decode and tiny images too.
 * The longest page side times `dpi` bounds the pixel size, a deliberately generous rule: an
 * image cannot usefully be sharper than that on any page of the document.
 */
export async function recompressJpegs(pdf: Uint8Array, opts: CompressOptions, recode: JpegRecoder, onProgress?: (done: number, total: number) => void): Promise<{ pdf: Uint8Array; stats: RecompressStats }> {
  const doc = await PDFDocument.load(pdf, { updateMetadata: false });
  const longestPt = Math.max(...doc.getPages().map((p) => Math.max(p.getWidth(), p.getHeight())));
  const maxDim = Math.round((longestPt / 72) * opts.dpi);
  const candidates: [PDFRef, PDFRawStream][] = [];
  const stats: RecompressStats = { images: 0, recompressed: 0, skipped: 0 };
  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream) || obj.dict.get(PDFName.of('Subtype')) !== PDFName.of('Image')) continue;
    stats.images++;
    const d = obj.dict;
    const filter = resolve<PDFName | PDFArray>(doc, d.get(PDFName.of('Filter')));
    const isDct = filter === PDFName.of('DCTDecode') || (filter instanceof PDFArray && filter.size() === 1 && filter.get(0) === PDFName.of('DCTDecode'));
    const bpc = resolve<PDFNumber>(doc, d.get(PDFName.of('BitsPerComponent')))?.asNumber();
    const smask = resolve<PDFRawStream>(doc, d.get(PDFName.of('SMask')));
    const ok =
      isDct &&
      bpc === 8 &&
      simpleComponents(doc, d.get(PDFName.of('ColorSpace'))) !== null &&
      !d.has(PDFName.of('Decode')) &&
      d.get(PDFName.of('ImageMask')) === undefined &&
      !smask?.dict.has(PDFName.of('Matte')) &&
      obj.contents.length > 16 * 1024;
    if (ok) candidates.push([ref, obj]);
    else stats.skipped++;
  }
  let done = 0;
  for (const [ref, obj] of candidates) {
    onProgress?.(done++, candidates.length);
    const gray = simpleComponents(doc, obj.dict.get(PDFName.of('ColorSpace'))) === 1;
    const out = await recode(obj.contents, gray, maxDim, opts.quality);
    if (!out || out.bytes.length >= obj.contents.length * 0.9) {
      stats.skipped++;
      continue;
    }
    const dict = PDFDict.withContext(doc.context);
    for (const [k, v] of obj.dict.entries()) dict.set(k, v);
    dict.set(PDFName.of('Width'), PDFNumber.of(out.width));
    dict.set(PDFName.of('Height'), PDFNumber.of(out.height));
    dict.set(PDFName.of('Filter'), PDFName.of('DCTDecode'));
    dict.set(PDFName.of('Length'), PDFNumber.of(out.bytes.length));
    dict.delete(PDFName.of('DecodeParms'));
    doc.context.assign(ref, PDFRawStream.of(dict, out.bytes));
    stats.recompressed++;
  }
  onProgress?.(candidates.length, candidates.length);
  return { pdf: await doc.save({ useObjectStreams: true }), stats };
}

/**
 * Full pipeline. Lossy modes first let qpdf turn large uncompressed or Flate photos into JPEG
 * (only where that is smaller), then re-encode and downsample JPEGs, and always finish with the
 * lossless structural pass.
 */
export async function compressPdf(input: QpdfInput, opts: CompressOptions, recode: JpegRecoder, onProgress?: (stage: string, done: number, total: number) => void): Promise<{ pdf: Uint8Array; stats?: RecompressStats }> {
  if (opts.mode === 'lossless') {
    onProgress?.('structure', 0, 1);
    const { pdf } = await qpdfToPdf([`/in/${input.name}`, ...LOSSLESS_ARGS, '/out/out.pdf'], [input]);
    return { pdf };
  }
  onProgress?.('images', 0, 1);
  const first = await qpdfToPdf(
    [`/in/${input.name}`, '--optimize-images', `--jpeg-quality=${opts.quality}`, '--oi-min-area=40000', '/out/out.pdf'],
    [input],
  );
  const { pdf: recoded, stats } = await recompressJpegs(first.pdf, opts, recode, (d, t) => onProgress?.('images', d, t));
  onProgress?.('structure', 0, 1);
  const { pdf } = await qpdfToPdf(['/in/step.pdf', ...LOSSLESS_ARGS, '/out/out.pdf'], [{ name: 'step.pdf', data: new Blob([recoded as BlobPart]) }]);
  return { pdf, stats };
}
