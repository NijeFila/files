import type { PDFDocumentProxy } from 'pdfjs-dist';
import { useEffect, useRef, useState } from 'preact/hooks';
import { baseName, withinMegabytes } from '../../core/bytes';
import { FileError, toFileError } from '../../core/errors';
import type { FormatId } from '../../core/formats';
import type { ImagePageLayout, PageSizeName, PdfImageInput } from '../../core/pdf/compose';
import { COMPRESS_PRESETS, type CompressMode } from '../../core/pdf/presets';
import type { PageRef, Rotation } from '../../core/pdf/ranges';
import type { Transform } from '../../engines/image';
import { t } from '../../i18n';
import { call } from '../../runtime/pool';
import type { ToolDef } from '../../registry/tools';
import {
  acceptFor,
  blobOf,
  Check,
  Choice,
  ErrorNote,
  FilePicker,
  JobStatus,
  Notice,
  Outputs,
  Rejected,
  RunButton,
  Select,
  size,
  useFiles,
  useJob,
  Workspace,
  type Item,
  type Output,
} from '../components';
import { PageGrid, type GridPage, type ThumbLoader } from '../page-grid';
import { AnimatedAck, RASTER, source } from './image-tools';
import type { PdfCheck } from './pdf-common';

type Props = { tool: ToolDef; initial: File[] };

interface Source {
  item: Item;
  kind: 'pdf' | 'image';
  doc?: PDFDocumentProxy;
  pages: number;
  error?: FileError;
  /** Normalised crop for images (photos workflow). */
  crop?: { x: number; y: number; w: number; h: number };
  dims?: { width: number; height: number };
}

/** Opens PDFs and inspects images as they are added; pages appear in the grid in file order. */
function useSources(items: Item[]) {
  const [sources, setSources] = useState<Source[]>([]);
  const [pages, setPages] = useState<GridPage[]>([]);
  const docs = useRef(new Map<string, PDFDocumentProxy>());
  useEffect(() => () => docs.current.forEach((d) => void d.loadingTask.destroy()), []);
  useEffect(() => {
    let alive = true;
    (async () => {
      const next: Source[] = [];
      for (const item of items) {
        const known = sources.find((s) => s.item.id === item.id);
        if (known) {
          next.push(known);
          continue;
        }
        if (item.info.format === 'pdf') {
          try {
            const c = await call<PdfCheck>('pdf', 'check', { file: item.file });
            if (c.encrypted) {
              next.push({ item, kind: 'pdf', pages: 0, error: new FileError('pdfEncrypted') });
              continue;
            }
            const { openPdf } = await import('../../engines/pdfjs');
            const doc = await openPdf(item.file);
            docs.current.set(item.id, doc);
            next.push({ item, kind: 'pdf', doc, pages: c.pages });
          } catch (e) {
            next.push({ item, kind: 'pdf', pages: 0, error: toFileError(e) });
          }
        } else next.push({ item, kind: 'image', pages: 1 });
      }
      for (const [id, d] of docs.current) {
        if (!items.some((i) => i.id === id)) {
          void d.loadingTask.destroy();
          docs.current.delete(id);
        }
      }
      if (!alive) return;
      setSources(next);
      // Keep the user's arrangement for pages that still exist; append new sources' pages.
      setPages((prev) => {
        const ids = new Set(next.map((s) => s.item.id));
        const kept = prev.filter((p) => ids.has(p.key.split(':')[0]!));
        const have = new Set(kept.map((p) => p.key.split(':')[0]));
        const added: GridPage[] = [];
        for (const s of next) {
          if (have.has(s.item.id) || s.error) continue;
          for (let i = 0; i < s.pages; i++)
            added.push({
              key: `${s.item.id}:${i}`,
              source: -1,
              page: i,
              rotate: 0,
              label:
                s.kind === 'pdf'
                  ? t('pages.from', { file: s.item.file.name, n: i + 1 })
                  : s.item.file.name,
            });
        }
        return [...kept, ...added];
      });
    })();
    return () => {
      alive = false;
    };
  }, [items]);
  const sourceOf = (p: GridPage) => sources.find((s) => s.item.id === p.key.split(':')[0]);
  const urls = useRef<string[]>([]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);
  const load: ThumbLoader = async (p) => {
    const s = sourceOf(p);
    if (!s) throw new Error('gone');
    if (s.kind === 'pdf') {
      const { thumbnail } = await import('../../engines/pdfjs');
      const r = await thumbnail(s.doc!, p.page);
      urls.current.push(r.url);
      return r;
    }
    const r = await call<{ bytes: Uint8Array; mime: string; width: number; height: number }>(
      'image',
      'preview',
      { src: source(s.item), maxSide: 360 },
    );
    s.dims = { width: r.width, height: r.height };
    const url = URL.createObjectURL(blobOf(r.bytes, r.mime));
    urls.current.push(url);
    return { url, aspect: r.height / r.width };
  };
  return { sources, setSources, pages, setPages, sourceOf, load };
}

interface LayoutState {
  size: PageSizeName;
  orientation: ImagePageLayout['orientation'];
  marginMm: number;
  reduce: boolean;
}

function LayoutFields({ v, set }: { v: LayoutState; set: (v: LayoutState) => void }) {
  return (
    <>
      <Select<PageSizeName>
        label={t('img2pdf.size')}
        value={v.size}
        onChange={(size) => set({ ...v, size })}
        options={[
          { value: 'a4', label: 'A4' },
          { value: 'letter', label: 'Letter' },
          { value: 'a5', label: 'A5' },
          { value: 'fit', label: t('img2pdf.fit') },
        ]}
      />
      {v.size !== 'fit' && (
        <Select<ImagePageLayout['orientation']>
          label={t('img2pdf.orientation')}
          value={v.orientation}
          onChange={(orientation) => set({ ...v, orientation })}
          options={[
            { value: 'auto', label: t('img2pdf.auto') },
            { value: 'portrait', label: t('img2pdf.portrait') },
            { value: 'landscape', label: t('img2pdf.landscape') },
          ]}
        />
      )}
      <Select<string>
        label={t('img2pdf.margin')}
        value={String(v.marginMm)}
        onChange={(m) => set({ ...v, marginMm: Number(m) })}
        options={[
          { value: '0', label: t('img2pdf.marginNone') },
          { value: '10', label: t('img2pdf.marginSmall') },
          { value: '20', label: t('img2pdf.marginLarge') },
        ]}
      />
      <Check
        label={t('img2pdf.reduce')}
        hint={t('img2pdf.reduceHint')}
        checked={v.reduce}
        onChange={(reduce) => set({ ...v, reduce })}
      />
    </>
  );
}

/** Long side of A4 at ~200 dpi; enough for print-quality documents, far smaller than phone photos. */
const REDUCED_SIDE = 2339;

async function imagesPdf(
  list: { s: Source; rotate: Rotation }[],
  layout: LayoutState,
  signal: AbortSignal,
  progress: (d: number, total: number) => void,
): Promise<Uint8Array> {
  const images: PdfImageInput[] = [];
  for (const [i, { s, rotate }] of list.entries()) {
    progress(i, list.length);
    const dims = s.dims ?? {
      width: s.item.info.facts.width ?? 0,
      height: s.item.info.facts.height ?? 0,
    };
    const edit: Transform | undefined =
      s.crop || rotate
        ? {
            rotate,
            crop:
              s.crop && dims.width
                ? {
                    x: s.crop.x * dims.width,
                    y: s.crop.y * dims.height,
                    width: s.crop.w * dims.width,
                    height: s.crop.h * dims.height,
                  }
                : undefined,
          }
        : undefined;
    images.push(
      await call<PdfImageInput>(
        'image',
        'forPdf',
        {
          src: source(s.item),
          edit,
          quality: 85,
          maxSide: layout.reduce ? REDUCED_SIDE : undefined,
        },
        { signal },
      ),
    );
  }
  progress(list.length, list.length);
  return call<Uint8Array>(
    'pdf',
    'imagesToPdf',
    {
      images,
      layout: { size: layout.size, orientation: layout.orientation, marginMm: layout.marginMm },
    },
    { signal, transfer: images.map((i) => i.bytes.buffer as ArrayBuffer) },
  );
}

// ---------- Images to PDF / Photos to document ----------

export function ImagesToPdf({ tool, initial }: Props) {
  const withCrop = tool.id === 'photos-to-pdf';
  const files = useFiles(RASTER, initial);
  const { sources, setSources, pages, setPages, sourceOf, load } = useSources(files.items);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [layout, setLayout] = useState<LayoutState>({
    size: 'a4',
    orientation: 'auto',
    marginMm: withCrop ? 10 : 0,
    reduce: true,
  });
  const [cropping, setCropping] = useState<string | null>(null);
  const [ack, setAck] = useState(false);
  const job = useJob<Output[]>();
  const kept = pages.filter((p) => !p.removed);
  const needsAck = files.items.some((i) => i.info.facts.animated) && !ack;
  const run = () =>
    job.run(async ({ signal, progress }) => {
      const list = kept.map((p) => ({ s: sourceOf(p)!, rotate: p.rotate }));
      const pdf = await imagesPdf(list, layout, signal, (done, total) =>
        progress({ done, total, label: 'progress.file' }),
      );
      const before = list.reduce((n, l) => n + l.s.item.file.size, 0);
      return [
        {
          name: `${baseName(list[0]!.s.item.file.name)}${list.length > 1 ? '-and-more' : ''}.pdf`,
          blob: blobOf(pdf, 'application/pdf'),
          before,
          detail: t('result.pages', { n: list.length }),
        },
      ];
    });
  const cropSource = cropping ? sources.find((s) => s.item.id === cropping) : undefined;
  return (
    <>
      <Workspace
        main={
          <>
            <FilePicker
              accept={acceptFor(RASTER)}
              multiple
              onFiles={(f) => files.add(f)}
              compact={files.items.length > 0}
              label={files.items.length ? t('picker.add') : undefined}
            />
            <Rejected list={files.rejected} />
            <AnimatedAck items={files.items} target="PDF" ack={ack} setAck={setAck} />
            {pages.length > 0 && (
              <PageGrid
                pages={pages}
                onChange={setPages}
                selected={selected}
                onSelect={(s) => {
                  setSelected(s);
                  if (withCrop) setCropping(s.size === 1 ? [...s][0]!.split(':')[0]! : null);
                }}
                load={load}
                selectable={withCrop}
                allowRotate
                allowRemove
                allowReorder
              />
            )}
            {withCrop && cropSource && (
              <CropPanel
                key={cropSource.item.id}
                source={cropSource}
                onChange={(crop) =>
                  setSources(sources.map((s) => (s === cropSource ? { ...s, crop } : s)))
                }
              />
            )}
          </>
        }
        side={
          <>
            <LayoutFields v={layout} set={setLayout} />
            <RunButton
              label={t('img2pdf.run')}
              disabled={kept.length === 0 || needsAck}
              busy={job.busy}
              onClick={run}
            />
            <JobStatus job={job} />
          </>
        }
      />
      {job.state.status === 'done' && <Outputs outputs={job.state.result} />}
    </>
  );
}

function CropPanel({
  source: s,
  onChange,
}: {
  source: Source;
  onChange: (c: Source['crop']) => void;
}) {
  const [crop, setCrop] = useState(s.crop ?? { x: 0, y: 0, w: 1, h: 1 });
  const [url, setUrl] = useState<string>();
  const [error, setError] = useState<FileError | null>(null);
  useEffect(() => {
    let u: string | undefined;
    let alive = true;
    call<{ bytes: Uint8Array; mime: string; width: number; height: number }>('image', 'preview', {
      src: source(s.item),
      maxSide: 1200,
    }).then(
      (r) => {
        s.dims = { width: r.width, height: r.height };
        u = URL.createObjectURL(blobOf(r.bytes, r.mime));
        if (alive) setUrl(u);
        else URL.revokeObjectURL(u);
      },
      (e) => alive && setError(toFileError(e)),
    );
    return () => {
      alive = false;
      if (u) URL.revokeObjectURL(u);
    };
  }, [s.item.id]);
  useEffect(() => onChange(crop), [crop]);
  const drag = useRef<{ sx: number; sy: number; c: typeof crop; kind: string } | null>(null);
  const move = (e: PointerEvent) => {
    const d = drag.current;
    const el = (e.currentTarget as HTMLElement).closest('.editor-stage');
    if (!d || !el) return;
    const b = el.getBoundingClientRect();
    const dx = (e.clientX - d.sx) / b.width;
    const dy = (e.clientY - d.sy) / b.height;
    let c = { ...d.c };
    if (d.kind === 'move') c = { ...c, x: c.x + dx, y: c.y + dy };
    else {
      if (d.kind.includes('e')) c.w += dx;
      if (d.kind.includes('s')) c.h += dy;
      if (d.kind.includes('w')) {
        c.x += dx;
        c.w -= dx;
      }
      if (d.kind.includes('n')) {
        c.y += dy;
        c.h -= dy;
      }
    }
    const w = Math.min(1, Math.max(0.05, c.w));
    const h = Math.min(1, Math.max(0.05, c.h));
    setCrop({ w, h, x: Math.min(1 - w, Math.max(0, c.x)), y: Math.min(1 - h, Math.max(0, c.y)) });
  };
  const start = (kind: string) => (e: PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    drag.current = { sx: e.clientX, sy: e.clientY, c: crop, kind };
  };
  if (error)
    return (
      <div class="editor">
        <p class="hint">{s.item.file.name}</p>
        <ErrorNote error={error} />
      </div>
    );
  if (!url) return null;
  return (
    <div class="editor">
      <p class="hint">{s.item.file.name}</p>
      <div
        class="editor-stage"
        style={{ aspectRatio: s.dims ? `${s.dims.width} / ${s.dims.height}` : undefined }}
      >
        <img src={url} alt="" draggable={false} />
        <div
          class="crop"
          tabIndex={0}
          aria-label={t('edit.cropArea')}
          style={{
            left: `${crop.x * 100}%`,
            top: `${crop.y * 100}%`,
            width: `${crop.w * 100}%`,
            height: `${crop.h * 100}%`,
          }}
          onPointerDown={start('move')}
          onPointerMove={move}
          onPointerUp={() => (drag.current = null)}
          onKeyDown={(e) => {
            const k: Record<string, [number, number]> = {
              ArrowLeft: [-0.01, 0],
              ArrowRight: [0.01, 0],
              ArrowUp: [0, -0.01],
              ArrowDown: [0, 0.01],
            };
            const m = k[e.key];
            if (!m) return;
            e.preventDefault();
            const c = e.shiftKey
              ? { ...crop, w: crop.w + m[0], h: crop.h + m[1] }
              : { ...crop, x: crop.x + m[0], y: crop.y + m[1] };
            const w = Math.min(1, Math.max(0.05, c.w));
            const h = Math.min(1, Math.max(0.05, c.h));
            setCrop({
              w,
              h,
              x: Math.min(1 - w, Math.max(0, c.x)),
              y: Math.min(1 - h, Math.max(0, c.y)),
            });
          }}
        >
          {['nw', 'ne', 'sw', 'se'].map((k) => (
            <span
              key={k}
              class={`handle ${k}`}
              onPointerDown={start(k)}
              onPointerMove={move}
              onPointerUp={() => (drag.current = null)}
            />
          ))}
        </div>
      </div>
      <button type="button" class="btn small" onClick={() => setCrop({ x: 0, y: 0, w: 1, h: 1 })}>
        {t('edit.reset')}
      </button>
    </div>
  );
}

// ---------- Prepare documents for email ----------

const TARGETS = [10, 20, 25, 0] as const;

export function EmailDocuments({ initial }: Props) {
  const accepts: FormatId[] = ['pdf', ...RASTER];
  const files = useFiles(accepts, initial);
  const { sources, pages, setPages, sourceOf, load } = useSources(files.items);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [layout, setLayout] = useState<LayoutState>({
    size: 'a4',
    orientation: 'auto',
    marginMm: 10,
    reduce: true,
  });
  const [mode, setMode] = useState<CompressMode | 'none'>('balanced');
  const [target, setTarget] = useState<number>(10);
  const [ack, setAck] = useState(false);
  const job = useJob<{ outputs: Output[]; over: boolean }>();
  const kept = pages.filter((p) => !p.removed);
  const needsAck = files.items.some((i) => i.info.facts.animated) && !ack;
  const hasImages = sources.some((s) => s.kind === 'image');
  const run = () =>
    job.run(async ({ signal, progress }) => {
      // 1. All images become pages of one temporary PDF, in their arranged order.
      const imagePages = kept.filter((p) => sourceOf(p)?.kind === 'image');
      const pdfSources = sources.filter((s) => s.kind === 'pdf' && !s.error);
      const blobs: Blob[] = pdfSources.map((s) => s.item.file);
      let imageIndex = new Map<string, number>();
      if (imagePages.length) {
        const pdf = await imagesPdf(
          imagePages.map((p) => ({ s: sourceOf(p)!, rotate: 0 as Rotation })),
          layout,
          signal,
          (done, total) => progress({ done, total, label: 'progress.file' }),
        );
        blobs.push(blobOf(pdf, 'application/pdf'));
        imageIndex = new Map(imagePages.map((p, i) => [p.key, i]));
      }
      // 2. One qpdf run assembles every page in order, with rotations.
      const imagesFile = blobs.length - 1;
      const refs: PageRef[] = kept.map((p) => {
        const s = sourceOf(p)!;
        if (s.kind === 'image')
          return { file: imagesFile, page: imageIndex.get(p.key)!, rotate: p.rotate };
        return { file: pdfSources.indexOf(s), page: p.page, rotate: p.rotate };
      });
      let pdf = await call<Uint8Array>(
        'pdf',
        'assemble',
        { files: blobs, pages: refs },
        { signal },
      );
      // 3. Compression, keeping the uncompressed result if compression does not help.
      if (mode !== 'none') {
        const r = await call<{ pdf: Uint8Array }>(
          'pdf',
          'compress',
          {
            file: blobOf(pdf, 'application/pdf'),
            options: COMPRESS_PRESETS[mode as Exclude<CompressMode, 'custom'>],
          },
          { signal, onProgress: progress },
        );
        if (r.pdf.length < pdf.length) pdf = r.pdf;
      }
      const before = files.items.reduce((n, i) => n + i.file.size, 0);
      const over = target > 0 && !withinMegabytes(pdf.length, target);
      return {
        outputs: [
          {
            name: `${baseName(files.items[0]!.file.name)}-email.pdf`,
            blob: blobOf(pdf, 'application/pdf'),
            before,
            detail: t('result.pages', { n: kept.length }),
          },
        ],
        over,
      };
    });
  const errors = sources.filter((s) => s.error);
  const result = job.state.status === 'done' ? job.state.result : null;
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
            <AnimatedAck items={files.items} target="PDF" ack={ack} setAck={setAck} />
            {errors.map((s) => (
              <div key={s.item.id}>
                <strong>{s.item.file.name}</strong>
                <ErrorNote error={s.error!} />
              </div>
            ))}
            {files.items.some((i) => i.info.facts.signed) && (
              <Notice kind="warn">{t('pdf.signedWarning')}</Notice>
            )}
            {pages.length > 0 && (
              <PageGrid
                pages={pages}
                onChange={setPages}
                selected={selected}
                onSelect={setSelected}
                load={load}
                allowRotate
                allowRemove
                allowReorder
              />
            )}
            {files.items.length > 0 && (
              <p class="hint num">
                {t('file.count', {
                  n: files.items.length,
                  size: size(files.items.reduce((n, i) => n + i.file.size, 0)),
                })}
              </p>
            )}
          </>
        }
        side={
          <>
            <Select<string>
              label={t('email.target')}
              value={String(target)}
              onChange={(v) => setTarget(Number(v))}
              options={TARGETS.map((n) => ({
                value: String(n),
                label: n ? t('email.under', { n }) : t('email.noLimit'),
              }))}
            />
            <Choice<CompressMode | 'none'>
              label={t('compress.mode')}
              value={mode}
              onChange={setMode}
              options={[
                {
                  value: 'lossless',
                  label: t('compress.lossless'),
                  desc: t('compress.losslessDesc'),
                },
                {
                  value: 'balanced',
                  label: t('compress.balanced'),
                  desc: t('compress.balancedDesc'),
                },
                { value: 'strong', label: t('compress.strong'), desc: t('compress.strongDesc') },
              ]}
            />
            {hasImages && (
              <details class="more">
                <summary>{t('email.layout')}</summary>
                <LayoutFields v={layout} set={setLayout} />
              </details>
            )}
            <RunButton
              label={t('email.run')}
              disabled={kept.length === 0 || needsAck}
              busy={job.busy}
              onClick={run}
            />
            <JobStatus job={job} />
          </>
        }
      />
      {result && (
        <>
          <Outputs outputs={result.outputs} />
          {result.over ? (
            <Notice kind="warn">{t('email.over', { n: target })}</Notice>
          ) : (
            target > 0 && <Notice>{t('email.fits', { n: target })}</Notice>
          )}
        </>
      )}
    </>
  );
}
