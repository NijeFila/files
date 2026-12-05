import type * as PdfJsModule from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { FileError } from '../core/errors';
import { LIMITS } from '../core/limits';

type PdfJs = typeof PdfJsModule;
let lib: Promise<PdfJs> | null = null;

/** Runtime data PDF.js fetches by URL is served by this app (see scripts/vendor-assets.mjs). */
export const vendor = (path: string) => new URL(`vendor/${path}`, document.baseURI).href;

function load(): Promise<PdfJs> {
  lib ??= import('pdfjs-dist').then((m) => {
    m.GlobalWorkerOptions.workerSrc = workerUrl;
    return m;
  });
  return lib;
}

/**
 * Opens a PDF for preview and rendering only. Scripting is never loaded (the sandbox is not even
 * shipped), XFA is off, no annotation layer is built, so links and form actions do nothing, and
 * fonts, maps and decoders come from this app rather than from the network or the system.
 */
export async function openPdf(file: Blob, password?: string): Promise<PDFDocumentProxy> {
  const pdfjs = await load();
  const data = new Uint8Array(await file.arrayBuffer());
  const task = pdfjs.getDocument({
    data,
    password,
    cMapUrl: vendor('pdfjs/cmaps/'),
    cMapPacked: true,
    standardFontDataUrl: vendor('pdfjs/standard_fonts/'),
    wasmUrl: vendor('pdfjs/wasm/'),
    iccUrl: vendor('pdfjs/iccs/'),
    useSystemFonts: false,
    enableXfa: false,
    stopAtErrors: false,
    verbosity: 0,
  });
  try {
    return await task.promise;
  } catch (e) {
    const name = (e as { name?: string }).name;
    if (name === 'PasswordException')
      throw new FileError(password ? 'pdfWrongPassword' : 'pdfEncrypted');
    throw new FileError('pdfDamaged', {}, String((e as Error)?.message ?? e));
  }
}

export interface Rendered {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
}

/** Renders one page (0-based) at `dpi`, capped at LIMITS.renderPixels. */
export async function renderPage(
  doc: PDFDocumentProxy,
  index: number,
  dpi: number,
  signal?: AbortSignal,
  maxPixels: number = LIMITS.renderPixels,
): Promise<Rendered> {
  const page = await doc.getPage(index + 1);
  try {
    const base = page.getViewport({ scale: 1 });
    let scale = dpi / 72;
    const area = base.width * base.height * scale * scale;
    if (area > maxPixels) scale *= Math.sqrt(maxPixels / area);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const task = page.render({ canvas, viewport, background: '#ffffff' });
    const abort = () => task.cancel();
    signal?.addEventListener('abort', abort, { once: true });
    try {
      await task.promise;
    } catch (e) {
      if (signal?.aborted) throw new FileError('cancelled');
      throw e;
    } finally {
      signal?.removeEventListener('abort', abort);
    }
    return { canvas, width: canvas.width, height: canvas.height };
  } finally {
    page.cleanup();
  }
}

/** A small JPEG preview as an object URL; the caller revokes it. */
export async function thumbnail(
  doc: PDFDocumentProxy,
  index: number,
  width = 180,
): Promise<{ url: string; aspect: number }> {
  const page = await doc.getPage(index + 1);
  const base = page.getViewport({ scale: 1 });
  const dpi = (72 * width * Math.min(2, devicePixelRatio || 1)) / base.width;
  const r = await renderPage(doc, index, dpi, undefined, 1_000_000);
  const blob = await new Promise<Blob | null>((res) => r.canvas.toBlob(res, 'image/jpeg', 0.75));
  r.canvas.width = r.canvas.height = 0;
  if (!blob) throw new FileError('decodeFailed');
  return { url: URL.createObjectURL(blob), aspect: base.height / base.width };
}

/** Releases a document and its PDF.js worker resources (pdf.js 6 moved destroy to the task). */
export function closePdf(doc: PDFDocumentProxy | null | undefined): Promise<void> {
  return doc ? doc.loadingTask.destroy() : Promise.resolve();
}
