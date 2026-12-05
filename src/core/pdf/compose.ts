import fontkit from '@pdf-lib/fontkit';
import {
  concatTransformationMatrix,
  degrees,
  drawObject,
  PDFDocument,
  type PDFFont,
  type PDFImage,
  type PDFPage,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  StandardFonts,
} from 'pdf-lib';
import { FileError } from '../errors';

const MM = 72 / 25.4;
export const PAGE_SIZES = {
  a4: [595.28, 841.89],
  letter: [612, 792],
  a5: [419.53, 595.28],
} as const;
export type PageSizeName = keyof typeof PAGE_SIZES | 'fit';

export interface PdfImageInput {
  bytes: Uint8Array;
  type: 'jpeg' | 'png';
  /** Stored pixel size, before any EXIF orientation. */
  width: number;
  height: number;
  /** EXIF orientation 1-8 of a JPEG embedded as is; the PDF applies it without re-encoding. */
  orientation?: number;
}

export interface ImagePageLayout {
  size: PageSizeName;
  orientation: 'auto' | 'portrait' | 'landscape';
  marginMm: number;
}

/**
 * Matrix that maps the image's unit square onto the box (x, y, w, h) on the page while applying
 * an EXIF orientation. Derived per case: orientation 6 means the stored image must turn 90°
 * clockwise to look right, so its left edge ends up on top, and so on.
 */
export function orientationMatrix(
  o: number,
  x: number,
  y: number,
  w: number,
  h: number,
): [number, number, number, number, number, number] {
  switch (o) {
    case 2:
      return [-w, 0, 0, h, x + w, y];
    case 3:
      return [-w, 0, 0, -h, x + w, y + h];
    case 4:
      return [w, 0, 0, -h, x, y + h];
    case 5:
      return [0, -h, -w, 0, x + w, y + h];
    case 6:
      return [0, -h, w, 0, x, y + h];
    case 7:
      return [0, h, w, 0, x, y];
    case 8:
      return [0, h, -w, 0, x + w, y];
    default:
      return [w, 0, 0, h, x, y];
  }
}

function drawOriented(
  page: PDFPage,
  image: PDFImage,
  o: number,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  const name = page.node.newXObject('Image', image.ref);
  page.pushOperators(
    pushGraphicsState(),
    concatTransformationMatrix(...orientationMatrix(o, x, y, w, h)),
    drawObject(name),
    popGraphicsState(),
  );
}

export async function imagesToPdf(
  images: PdfImageInput[],
  layout: ImagePageLayout,
  title?: string,
): Promise<Uint8Array> {
  if (images.length === 0) throw new FileError('pdfNoPages');
  const doc = await PDFDocument.create();
  if (title) doc.setTitle(title);
  doc.setProducer('Files');
  doc.setCreator('Files');
  const margin = layout.marginMm * MM;
  for (const img of images) {
    const embedded =
      img.type === 'jpeg' ? await doc.embedJpg(img.bytes) : await doc.embedPng(img.bytes);
    const o = img.orientation ?? 1;
    const swap = o >= 5 && o <= 8;
    const iw = swap ? img.height : img.width;
    const ih = swap ? img.width : img.height;
    let pw: number;
    let ph: number;
    if (layout.size === 'fit') {
      // Same physical scale for every photo: the long side becomes the long side of A4.
      const scale = PAGE_SIZES.a4[1] / Math.max(iw, ih);
      pw = iw * scale + 2 * margin;
      ph = ih * scale + 2 * margin;
    } else {
      const [a, b] = PAGE_SIZES[layout.size];
      const landscape =
        layout.orientation === 'landscape' || (layout.orientation === 'auto' && iw > ih);
      [pw, ph] = landscape ? [b, a] : [a, b];
    }
    const page = doc.addPage([pw, ph]);
    const boxW = pw - 2 * margin;
    const boxH = ph - 2 * margin;
    const scale = Math.min(boxW / iw, boxH / ih);
    const w = iw * scale;
    const h = ih * scale;
    const x = margin + (boxW - w) / 2;
    const y = margin + (boxH - h) / 2;
    drawOriented(page, embedded, o, x, y, w, h);
  }
  return doc.save();
}

/** Characters Helvetica can draw without embedding a font (WinAnsi). */
function isWinAnsi(text: string): boolean {
  return /^[\x20-\x7e\u00a0-ÿ€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]*$/.test(text);
}

async function fontFor(
  doc: PDFDocument,
  sample: string,
  unicodeFont: Uint8Array | undefined,
): Promise<PDFFont> {
  if (isWinAnsi(sample)) return doc.embedFont(StandardFonts.Helvetica);
  if (!unicodeFont) throw new FileError('unsupported', { detail: 'font' });
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(unicodeFont, { subset: true });
  const fk = (
    font as unknown as { embedder: { font: { hasGlyphForCodePoint(cp: number): boolean } } }
  ).embedder.font;
  const missing = [...new Set(sample)].filter(
    (ch) => !/\s/.test(ch) && !fk.hasGlyphForCodePoint(ch.codePointAt(0)!),
  );
  if (missing.length) throw new FileError('unsupported', { detail: missing.join(' ') });
  return font;
}

/** Visible box of a page after /Rotate, and a mapper from visual coordinates to user space. */
function visualFrame(page: PDFPage) {
  const box = page.getCropBox();
  const r = (((page.getRotation().angle % 360) + 360) % 360) as 0 | 90 | 180 | 270;
  const vw = r === 90 || r === 270 ? box.height : box.width;
  const vh = r === 90 || r === 270 ? box.width : box.height;
  const toUser = (vx: number, vy: number): { x: number; y: number } => {
    switch (r) {
      case 90:
        return { x: box.x + box.width - vy, y: box.y + vx };
      case 180:
        return { x: box.x + box.width - vx, y: box.y + box.height - vy };
      case 270:
        return { x: box.x + vy, y: box.y + box.height - vx };
      default:
        return { x: box.x + vx, y: box.y + vy };
    }
  };
  return { vw, vh, r, toUser };
}

export type StampPosition =
  'bottom-center' | 'bottom-right' | 'bottom-left' | 'top-center' | 'top-right' | 'top-left';

export interface PageNumberOptions {
  /** Text with {n} and {total}, e.g. "{n} / {total}". */
  template: string;
  position: StampPosition;
  start: number;
  fontSize: number;
  marginMm: number;
  /** 0-based page indices to number; others stay untouched. */
  pages: number[];
}

export async function addPageNumbers(
  pdf: Uint8Array,
  opts: PageNumberOptions,
  unicodeFont?: Uint8Array,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdf, { updateMetadata: false });
  const pages = doc.getPages();
  const total = opts.pages.length;
  const texts = opts.pages.map((_, i) =>
    opts.template
      .replaceAll('{n}', String(opts.start + i))
      .replaceAll('{total}', String(opts.start + total - 1)),
  );
  const font = await fontFor(doc, texts.join(''), unicodeFont);
  const margin = opts.marginMm * MM;
  opts.pages.forEach((index, i) => {
    const page = pages[index];
    if (!page) return;
    const text = texts[i]!;
    const { vw, vh, r, toUser } = visualFrame(page);
    const tw = font.widthOfTextAtSize(text, opts.fontSize);
    const [vert, horiz] = opts.position.split('-') as [
      'top' | 'bottom',
      'left' | 'center' | 'right',
    ];
    const vx = horiz === 'left' ? margin : horiz === 'right' ? vw - margin - tw : (vw - tw) / 2;
    const vy = vert === 'bottom' ? margin : vh - margin - opts.fontSize;
    const { x, y } = toUser(vx, vy);
    page.drawText(text, {
      x,
      y,
      size: opts.fontSize,
      font,
      color: rgb(0.1, 0.1, 0.1),
      rotate: degrees(r),
    });
  });
  return doc.save();
}

export interface TextWatermark {
  kind: 'text';
  text: string;
  fontSize: number;
  opacity: number;
  angle: number;
  color: [number, number, number];
}

export interface ImageWatermark {
  kind: 'image';
  bytes: Uint8Array;
  type: 'jpeg' | 'png';
  /** Width as a fraction of the visible page width. */
  scale: number;
  opacity: number;
  position: 'center' | 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left';
}

export async function addWatermark(
  pdf: Uint8Array,
  mark: TextWatermark | ImageWatermark,
  pageIndices: number[],
  unicodeFont?: Uint8Array,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdf, { updateMetadata: false });
  const pages = doc.getPages();
  if (mark.kind === 'text') {
    const font = await fontFor(doc, mark.text, unicodeFont);
    const tw = font.widthOfTextAtSize(mark.text, mark.fontSize);
    const rad = (mark.angle * Math.PI) / 180;
    for (const index of pageIndices) {
      const page = pages[index];
      if (!page) continue;
      const { vw, vh, r, toUser } = visualFrame(page);
      // Start the baseline so that the middle of the rotated text sits on the page centre.
      const cx = vw / 2 - (Math.cos(rad) * tw) / 2 + Math.sin(rad) * mark.fontSize * 0.35;
      const cy = vh / 2 - (Math.sin(rad) * tw) / 2 - Math.cos(rad) * mark.fontSize * 0.35;
      const { x, y } = toUser(cx, cy);
      page.drawText(mark.text, {
        x,
        y,
        size: mark.fontSize,
        font,
        color: rgb(...mark.color),
        opacity: mark.opacity,
        rotate: degrees(r + mark.angle),
      });
    }
  } else {
    const image =
      mark.type === 'jpeg' ? await doc.embedJpg(mark.bytes) : await doc.embedPng(mark.bytes);
    for (const index of pageIndices) {
      const page = pages[index];
      if (!page) continue;
      const { vw, vh, r, toUser } = visualFrame(page);
      const w = vw * mark.scale;
      const h = (w * image.height) / image.width;
      const pad = Math.min(vw, vh) * 0.05;
      const vx =
        mark.position === 'center'
          ? (vw - w) / 2
          : mark.position.endsWith('left')
            ? pad
            : vw - pad - w;
      const vy =
        mark.position === 'center'
          ? (vh - h) / 2
          : mark.position.startsWith('bottom')
            ? pad
            : vh - pad - h;
      const { x, y } = toUser(vx, vy);
      page.drawImage(image, {
        x,
        y,
        width: w,
        height: h,
        opacity: mark.opacity,
        rotate: degrees(r),
      });
    }
  }
  return doc.save();
}
