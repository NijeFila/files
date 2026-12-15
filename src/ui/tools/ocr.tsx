import { useRef, useState } from 'preact/hooks';
import { baseName } from '../../core/bytes';
import { FileError } from '../../core/errors';
import type { FormatId } from '../../core/formats';
import { LIMITS } from '../../core/limits';
import { parsePageRanges } from '../../core/pdf/ranges';
import {
  OCR_LANGS,
  OCR_MODEL_BYTES,
  startOcr,
  type OcrLang,
  type OcrSession,
} from '../../engines/ocr';
import { t } from '../../i18n';
import { downloadBlob } from '../../runtime/download';
import { call } from '../../runtime/pool';
import type { ToolDef } from '../../registry/tools';
import {
  acceptFor,
  blobOf,
  Check,
  FilePicker,
  FileRows,
  JobStatus,
  Notice,
  Rejected,
  RunButton,
  size,
  TextInput,
  useFiles,
  useJob,
  Workspace,
} from '../components';
import { Icon } from '../icons';
import { RASTER, source } from './image-tools';
import type { PdfCheck } from './pdf-common';

type Props = { tool: ToolDef; initial: File[] };

interface OcrResult {
  text: string;
  confidence: number;
}

/** Bounded rendering for recognition: about 300 dpi, never more than ~4500 px on the long side. */
const OCR_DPI = 300;
const OCR_PIXELS = 4500 * 4500;

export default function Ocr({ initial }: Props) {
  const accepts: FormatId[] = ['pdf', ...RASTER];
  const files = useFiles(accepts, initial);
  const [langs, setLangs] = useState<Set<OcrLang>>(new Set(['srp_latn']));
  const [range, setRange] = useState('');
  const [text, setText] = useState('');
  const [copied, setCopied] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const job = useJob<OcrResult>();
  const hasPdf = files.items.some((i) => i.info.format === 'pdf');
  const modelBytes = [...langs].reduce((n, l) => n + OCR_MODEL_BYTES[l], 0);
  const run = () =>
    job.run(async ({ signal, progress }) => {
      // Terminating the Tesseract worker is the only way to stop a recognition in progress.
      let session: OcrSession | null = null;
      const stop = () => void session?.terminate();
      signal.addEventListener('abort', stop, { once: true });
      const docs: { loadingTask: { destroy(): Promise<void> } }[] = [];
      try {
        // Work list: every image, and the chosen pages of every PDF.
        const work: {
          name: string;
          page?: number;
          run: () => Promise<Blob | HTMLCanvasElement>;
        }[] = [];
        for (const it of files.items) {
          if (it.info.format === 'pdf') {
            const c = await call<PdfCheck>('pdf', 'check', { file: it.file }, { signal });
            if (c.needsPassword) throw new FileError('pdfEncrypted');
            const { openPdf, renderPage } = await import('../../engines/pdfjs');
            const doc = await openPdf(it.file);
            docs.push(doc);
            const pages = range.trim()
              ? parsePageRanges(range, c.pages)
              : Array.from({ length: c.pages }, (_, i) => i);
            for (const page of pages)
              work.push({
                name: it.file.name,
                page,
                run: async () => (await renderPage(doc, page, OCR_DPI, signal, OCR_PIXELS)).canvas,
              });
          } else {
            // Through the image worker: applies EXIF orientation and decodes HEIC/AVIF to PNG.
            work.push({
              name: it.file.name,
              run: async () => {
                const r = await call<{ bytes: Uint8Array; mime: string }>(
                  'image',
                  'process',
                  {
                    src: source(it),
                    edit: {},
                    size: { mode: 'fit', width: 4500, height: 4500 },
                    enc: { format: 'png', quality: 100 },
                    background: '#ffffff',
                  },
                  { signal },
                );
                return blobOf(r.bytes, r.mime);
              },
            });
          }
        }
        if (work.length > LIMITS.ocrPages)
          throw new FileError('tooManyFiles', { count: work.length, limit: LIMITS.ocrPages });
        // The language data is loaded only once the page ranges and files have checked out.
        progress({ done: 0, total: 1, label: 'progress.ocrLoad' });
        session = await startOcr([...langs], () => undefined);
        if (signal.aborted) throw new FileError('cancelled');
        const parts: string[] = [];
        let confSum = 0;
        for (const [i, w] of work.entries()) {
          progress({ done: i, total: work.length, label: 'progress.page' });
          const image = await w.run();
          const r = await session.recognize(image);
          if (image instanceof HTMLCanvasElement) image.width = image.height = 0;
          confSum += r.confidence;
          const header =
            work.length > 1
              ? w.page !== undefined
                ? t('ocr.pageHeader', { name: w.name, n: w.page + 1 })
                : t('ocr.fileHeader', { name: w.name })
              : '';
          parts.push(header ? `${header}\n\n${r.text.trim()}` : r.text.trim());
        }
        const out = {
          text: parts.join('\n\n'),
          confidence: work.length ? confSum / work.length : 0,
        };
        setText(out.text);
        return out;
      } finally {
        signal.removeEventListener('abort', stop);
        await session?.terminate().catch(() => undefined);
        await Promise.all(docs.map((d) => d.loadingTask.destroy()));
      }
    });
  const done = job.state.status === 'done' ? job.state.result : null;
  return (
    <>
      <Workspace
        main={
          <>
            <FilePicker
              accept={acceptFor(accepts)}
              multiple
              onFiles={(f) => files.add(f)}
              compact={files.items.length > 0}
              label={files.items.length ? t('picker.add') : undefined}
            />
            <Rejected list={files.rejected} />
            <FileRows
              items={files.items}
              onRemove={files.remove}
              onClear={files.clear}
              onMove={files.move}
            />
            <Notice>{t('ocr.note')}</Notice>
          </>
        }
        side={
          <>
            <fieldset class="choice">
              <legend>{t('ocr.languages')}</legend>
              {OCR_LANGS.map((l) => (
                <Check
                  key={l}
                  label={t(`ocr.lang.${l}`)}
                  checked={langs.has(l)}
                  onChange={(v) => {
                    const next = new Set(langs);
                    if (v) next.add(l);
                    else next.delete(l);
                    setLangs(next);
                  }}
                />
              ))}
              <p class="hint">{t('ocr.langHint')}</p>
              <p class="hint num">{t('ocr.download', { size: size(modelBytes) })}</p>
            </fieldset>
            {hasPdf && (
              <TextInput
                label={t('opt.pages')}
                value={range}
                onChange={setRange}
                hint={`${t('opt.allPages')}. ${t('opt.rangeHint')}`}
              />
            )}
            <RunButton
              label={t('ocr.run')}
              disabled={files.items.length === 0 || langs.size === 0}
              busy={job.busy}
              onClick={run}
            />
            <JobStatus job={job} />
          </>
        }
      />
      {done && (
        <section class="results" aria-labelledby="ocr-h">
          <div class="results-head">
            <h2 id="ocr-h">{t('ocr.text')}</h2>
            <div class="btn-row">
              <button
                type="button"
                class="btn"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(text);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2000);
                  } catch {
                    // Refused clipboard: select the text so it can be copied by hand.
                    area.current?.select();
                  }
                }}
              >
                <Icon name={copied ? 'check' : 'copy'} />
                {copied ? t('ocr.copied') : t('ocr.copy')}
              </button>
              <button
                type="button"
                class="btn primary"
                onClick={() =>
                  downloadBlob(
                    new Blob([text], { type: 'text/plain;charset=utf-8' }),
                    `${baseName(files.items[0]?.file.name ?? 'text')}.txt`,
                  )
                }
              >
                <Icon name="download" />
                {t('ocr.downloadTxt')}
              </button>
            </div>
          </div>
          {text.trim() ? (
            <textarea
              ref={area}
              class="ocr-text"
              aria-labelledby="ocr-h"
              value={text}
              spellcheck={false}
              onInput={(e) => setText(e.currentTarget.value)}
            />
          ) : (
            <p>{t('ocr.noText')}</p>
          )}
          <p class="hint num">{t('ocr.confidence', { pct: Math.round(done.confidence) })}</p>
        </section>
      )}
    </>
  );
}
