import type { Worker as TesseractWorker } from 'tesseract.js';
import { FileError } from '../core/errors';
import { vendor } from './pdfjs';

export type OcrLang = 'srp_latn' | 'srp' | 'eng';
export const OCR_LANGS: OcrLang[] = ['srp_latn', 'srp', 'eng'];
/** Sizes of the gzipped models in public/vendor/tessdata, for the "data to load" note. */
export const OCR_MODEL_BYTES: Record<OcrLang, number> = {
  srp_latn: 1_774_421,
  srp: 1_537_929,
  eng: 2_952_873,
};

export interface OcrSession {
  recognize(image: Blob | HTMLCanvasElement): Promise<{ text: string; confidence: number }>;
  terminate(): Promise<void>;
}

/**
 * Starts a Tesseract worker for the chosen languages. Everything is served by this app: worker
 * script, WASM core and language models; nothing is cached in IndexedDB (cacheMethod 'none').
 * The legacy engine is never loaded (OEM 1, LSTM only), which is why only the LSTM cores ship.
 */
export async function startOcr(
  langs: OcrLang[],
  onProgress: (label: string, p: number) => void,
): Promise<OcrSession> {
  const { createWorker, OEM } = await import('tesseract.js');
  let worker: TesseractWorker;
  try {
    worker = await createWorker(langs.join('+'), OEM.LSTM_ONLY, {
      workerPath: vendor('tesseract/worker.min.js'),
      corePath: vendor('tesseract/core/'),
      langPath: vendor('tessdata/'),
      gzip: true,
      cacheMethod: 'none',
      workerBlobURL: false,
      logger: (m: { status: string; progress: number }) => onProgress(m.status, m.progress),
    });
  } catch (e) {
    throw new FileError('ocrFailed', {}, String((e as Error)?.message ?? e));
  }
  return {
    async recognize(image) {
      const { data } = await worker.recognize(image);
      return { text: data.text, confidence: data.confidence };
    },
    terminate: () => worker.terminate().then(() => undefined),
  };
}
