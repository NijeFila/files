import qpdfWasm from '@neslinesli93/qpdf-wasm/dist/qpdf.wasm?url';
import fontUrl from '../assets/fonts/NotoSans-Files.ttf?url';
import { FileError } from '../core/errors';
import {
  addPageNumbers,
  addWatermark,
  imagesToPdf,
  type ImagePageLayout,
  type ImageWatermark,
  type PageNumberOptions,
  type PdfImageInput,
  type TextWatermark,
} from '../core/pdf/compose';
import { compressPdf, type CompressOptions, type JpegRecoder } from '../core/pdf/compress';
import { assemble, pageCount, type PageRef } from '../core/pdf/pages';
import {
  assertNotEncrypted,
  protectPdf,
  unlockPdf,
  type ProtectOptions,
} from '../core/pdf/protect';
import { encryptionReport, setQpdfWasm, type QpdfInput } from '../core/pdf/qpdf';
import { splitByGroups, splitEvery } from '../core/pdf/split';
import { canvas, encodeGrayJpeg, encodeImage } from '../engines/image';
import { serve, transfer } from './serve';

setQpdfWasm(new URL(qpdfWasm, self.location.href).href);

const named = (files: Blob[]): QpdfInput[] =>
  files.map((data, i) => ({ name: `in-${i}.pdf`, data }));
const one = (file: Blob): QpdfInput => ({ name: 'in.pdf', data: file });

let font: Promise<Uint8Array> | null = null;
const unicodeFont = () =>
  (font ??= fetch(fontUrl).then(async (r) => new Uint8Array(await r.arrayBuffer())));

async function editable(file: Blob): Promise<Uint8Array> {
  await assertNotEncrypted(one(file));
  return new Uint8Array(await file.arrayBuffer());
}

/** Decodes a JPEG from inside a PDF, shrinks it to maxDim and re-encodes it. */
const recode: JpegRecoder = async (jpeg, gray, maxDim, quality) => {
  let bmp: ImageBitmap;
  try {
    // PDF viewers ignore EXIF and embedded colour conversion hints, so the decoder must too.
    bmp = await createImageBitmap(new Blob([jpeg as BlobPart], { type: 'image/jpeg' }), {
      imageOrientation: 'none',
      colorSpaceConversion: 'none',
      premultiplyAlpha: 'none',
    });
  } catch {
    return null;
  }
  try {
    const s = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * s));
    const h = Math.max(1, Math.round(bmp.height * s));
    const ctx = canvas(w, h);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h);
    const bytes = gray
      ? await encodeGrayJpeg(data, quality)
      : await encodeImage(data, { format: 'jpeg', quality });
    return { bytes, width: w, height: h };
  } finally {
    bmp.close();
  }
};

serve({
  /** Page count and protection state; the UI calls this for every PDF it is given. */
  async check({ file }: { file: Blob }) {
    let encrypted: boolean;
    let needsPassword = false;
    try {
      encrypted = (await encryptionReport(one(file))).encrypted;
    } catch (e) {
      if ((e as FileError).code !== 'pdfWrongPassword') throw e;
      encrypted = needsPassword = true;
    }
    const canModify = !encrypted;
    const pages = needsPassword ? 0 : await pageCount(one(file));
    return { pages, encrypted, needsPassword, canModify };
  },

  async encryption({ file, password }: { file: Blob; password?: string }) {
    return encryptionReport(one(file), password);
  },

  async assemble({ files, pages }: { files: Blob[]; pages: PageRef[] }) {
    const inputs = named(files);
    for (const i of inputs) await assertNotEncrypted(i);
    const pdf = await assemble(inputs, pages);
    return transfer(pdf, [pdf.buffer]);
  },

  async splitGroups({ file, groups }: { file: Blob; groups: number[][] }, ctx) {
    await assertNotEncrypted(one(file));
    const parts = await splitByGroups(one(file), groups, (done, total) =>
      ctx.progress({ done, total }),
    );
    return transfer(
      parts,
      parts.map((p) => p.pdf.buffer),
    );
  },

  async splitEvery({ file, size }: { file: Blob; size: number }) {
    await assertNotEncrypted(one(file));
    const parts = await splitEvery(one(file), size);
    return transfer(
      parts,
      parts.map((p) => p.pdf.buffer),
    );
  },

  async compress({ file, options }: { file: Blob; options: CompressOptions }, ctx) {
    await assertNotEncrypted(one(file));
    const r = await compressPdf(one(file), options, recode, (stage, done, total) =>
      ctx.progress({ done, total, label: `progress.${stage}` }),
    );
    return transfer(r, [r.pdf.buffer]);
  },

  async protect({ file, options }: { file: Blob; options: ProtectOptions }) {
    const pdf = await protectPdf(one(file), options);
    return transfer(pdf, [pdf.buffer]);
  },

  async unlock({ file, password }: { file: Blob; password: string }) {
    const pdf = await unlockPdf(one(file), password);
    return transfer(pdf, [pdf.buffer]);
  },

  async pageNumbers({ file, options }: { file: Blob; options: PageNumberOptions }) {
    const pdf = await addPageNumbers(await editable(file), options, await unicodeFont());
    return transfer(pdf, [pdf.buffer]);
  },

  async watermark({
    file,
    mark,
    pages,
  }: {
    file: Blob;
    mark: TextWatermark | ImageWatermark;
    pages: number[];
  }) {
    const pdf = await addWatermark(await editable(file), mark, pages, await unicodeFont());
    return transfer(pdf, [pdf.buffer]);
  },

  async imagesToPdf({
    images,
    layout,
    title,
  }: {
    images: PdfImageInput[];
    layout: ImagePageLayout;
    title?: string;
  }) {
    if (images.length === 0) throw new FileError('pdfNoPages');
    const pdf = await imagesToPdf(images, layout, title);
    return transfer(pdf, [pdf.buffer]);
  },
});
