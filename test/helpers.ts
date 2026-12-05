import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { setQpdfWasm } from '../src/core/pdf/qpdf';

const require = createRequire(import.meta.url);
setQpdfWasm(require.resolve('@neslinesli93/qpdf-wasm/dist/qpdf.wasm'));

export const fontBytes = new Uint8Array(
  readFileSync(new URL('../src/assets/fonts/NotoSans-Files.ttf', import.meta.url)),
);

/** A PDF whose page i carries the text "<label> page <i>", so order can be read back. */
export async function makePdf(pages: number, label: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= pages; i++) {
    const p = doc.addPage([595, 842]);
    p.drawText(`${label} page ${i}`, { x: 50, y: 700, size: 24, font });
  }
  return doc.save();
}

export const blobOf = (b: Uint8Array) => new Blob([b as BlobPart]);

/** Text of each page, as a PDF reader extracts it. */
export async function pageTexts(pdf: Uint8Array, password?: string): Promise<string[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: pdf.slice(), password, verbosity: 0 });
  const doc = await task.promise;
  const out: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const tc = await (await doc.getPage(i)).getTextContent();
    out.push(
      tc.items
        .map((it) => ('str' in it ? it.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim(),
    );
  }
  await task.destroy();
  return out;
}

export async function rotations(pdf: Uint8Array): Promise<number[]> {
  const doc = await PDFDocument.load(pdf, { ignoreEncryption: true });
  return doc.getPages().map((p) => p.getRotation().angle);
}
