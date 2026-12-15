import type { PDFDocumentProxy } from 'pdfjs-dist';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { baseName } from '../../core/bytes';
import { FileError, toFileError } from '../../core/errors';
import type { RecompressStats } from '../../core/pdf/compress';
import { COMPRESS_PRESETS, type CompressMode, type CompressOptions } from '../../core/pdf/presets';
import type { ImageWatermark, StampPosition, TextWatermark } from '../../core/pdf/compose';
import { parsePageRanges, type PageRef } from '../../core/pdf/ranges';
import type { EncryptionReport } from '../../core/pdf/qpdf';
import type { EncodeOptions, OutputFormat } from '../../engines/image';
import { locale, t } from '../../i18n';
import { call } from '../../runtime/pool';
import type { ToolDef } from '../../registry/tools';
import {
  acceptFor,
  blobOf,
  Check,
  Choice,
  ErrorNote,
  Field,
  FilePicker,
  FileRows,
  JobStatus,
  Notice,
  NumberInput,
  Outputs,
  Rejected,
  RunButton,
  Select,
  size,
  Slider,
  TextInput,
  useFiles,
  useJob,
  Workspace,
  type Output,
} from '../components';
import { named, pdfOutput, PdfNotices, usePdf, type PdfCheck } from './pdf-common';

type Props = { tool: ToolDef; initial: File[] };

/** First page of a produced PDF, so page numbers and watermarks can be checked at a glance. */
export function PdfPreview({ blob }: { blob: Blob }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    let alive = true;
    let made: string | undefined;
    let doc: PDFDocumentProxy | undefined;
    (async () => {
      const { openPdf, thumbnail } = await import('../../engines/pdfjs');
      doc = await openPdf(blob);
      const r = await thumbnail(doc, 0, 420);
      made = r.url;
      if (alive) setUrl(r.url);
    })().catch(() => undefined);
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
      void doc?.loadingTask.destroy();
    };
  }, [blob]);
  return url ? <img class="pdf-preview" src={url} alt={t('result.preview')} /> : null;
}

function SinglePdf({
  files,
  check,
  error,
  allowEncrypted,
}: {
  files: ReturnType<typeof useFiles>;
  check: PdfCheck | null;
  error: FileError | null;
  allowEncrypted?: boolean;
}) {
  const item = files.items[0];
  return (
    <>
      {!item ? (
        <FilePicker
          accept={acceptFor(['pdf'])}
          multiple={false}
          onFiles={(f) => files.add(f, undefined, true)}
        />
      ) : (
        <FileRows
          items={files.items}
          onRemove={files.remove}
          extra={() =>
            check && !check.needsPassword ? (
              <span class="facts num">{t('file.pages', { n: check.pages })}</span>
            ) : null
          }
        />
      )}
      <Rejected list={files.rejected} />
      <PdfNotices item={item} check={check} error={error} allowEncrypted={allowEncrypted} />
    </>
  );
}

// ---------- Merge ----------

export function PdfMerge({ initial }: Props) {
  const files = useFiles(['pdf'], initial);
  const [checks, setChecks] = useState<Record<string, PdfCheck | FileError>>({});
  const [ranges, setRanges] = useState<Record<string, string>>({});
  const job = useJob<Output[]>();
  useEffect(() => {
    for (const it of files.items) {
      if (checks[it.id]) continue;
      call<PdfCheck>('pdf', 'check', { file: it.file }).then(
        (c) => setChecks((m) => ({ ...m, [it.id]: c })),
        (e) => setChecks((m) => ({ ...m, [it.id]: toFileError(e) })),
      );
    }
  }, [files.items]);
  const ready =
    files.items.length >= 2 &&
    files.items.every(
      (it) =>
        checks[it.id] &&
        !(checks[it.id] instanceof FileError) &&
        !(checks[it.id] as PdfCheck).encrypted,
    );
  const run = () =>
    job.run(async ({ signal }) => {
      const refs: PageRef[] = [];
      files.items.forEach((it, file) => {
        const c = checks[it.id] as PdfCheck;
        const r = ranges[it.id]?.trim();
        const pages = r
          ? parsePageRanges(r, c.pages)
          : Array.from({ length: c.pages }, (_, i) => i);
        for (const page of pages) refs.push({ file, page, rotate: 0 });
      });
      const pdf = await call<Uint8Array>(
        'pdf',
        'assemble',
        { files: files.items.map((i) => i.file), pages: refs },
        { signal },
      );
      return [
        pdfOutput(pdf, `${baseName(files.items[0]!.file.name)}-merged.pdf`, undefined, refs.length),
      ];
    });
  return (
    <>
      <Workspace
        main={
          <>
            <FilePicker
              accept={acceptFor(['pdf'])}
              multiple
              onFiles={(f) => files.add(f)}
              compact={files.items.length > 0}
              label={files.items.length ? t('picker.add') : undefined}
            />
            <Rejected list={files.rejected} />
            {files.items.length > 0 && <h2 class="sub">{t('merge.order')}</h2>}
            <FileRows
              items={files.items}
              onRemove={files.remove}
              onMove={files.move}
              onClear={files.clear}
              extra={(it) => {
                const c = checks[it.id];
                if (!c) return <span class="hint">{t('job.working')}</span>;
                if (c instanceof FileError) return <ErrorNote error={c} />;
                if (c.encrypted)
                  return (
                    <Notice kind="warn">{t('pdf.encryptedNotice', { name: it.file.name })}</Notice>
                  );
                return (
                  <span class="inline-field">
                    <span class="facts num">{t('file.pages', { n: c.pages })}</span>
                    <input
                      type="text"
                      class="small"
                      aria-label={`${t('merge.ranges')}: ${it.file.name}`}
                      placeholder={t('merge.rangesHint')}
                      value={ranges[it.id] ?? ''}
                      onInput={(e) => setRanges({ ...ranges, [it.id]: e.currentTarget.value })}
                    />
                  </span>
                );
              }}
            />
            {files.items.some((it) => it.info.facts.signed) && (
              <Notice kind="warn">{t('pdf.signedWarning')}</Notice>
            )}
          </>
        }
        side={
          <>
            {files.items.length < 2 && <p class="hint">{t('merge.needTwo')}</p>}
            <RunButton
              label={
                files.items.length > 1
                  ? t('merge.run', { n: files.items.length })
                  : t('merge.runEmpty')
              }
              disabled={!ready}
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

// ---------- Compress ----------

export function PdfCompress({ initial }: Props) {
  const files = useFiles(['pdf'], initial);
  const item = files.items[0];
  const { check, error } = usePdf(item, false);
  const [mode, setMode] = useState<CompressMode>('balanced');
  const [custom, setCustom] = useState<CompressOptions>({ mode: 'custom', dpi: 150, quality: 70 });
  const job = useJob<{ outputs: Output[]; stats?: RecompressStats }>();
  const options = mode === 'custom' ? custom : COMPRESS_PRESETS[mode];
  const run = () =>
    job.run(async ({ signal, progress }) => {
      if (!item) return { outputs: [] };
      const r = await call<{ pdf: Uint8Array; stats?: RecompressStats }>(
        'pdf',
        'compress',
        { file: item.file, options },
        { signal, onProgress: progress },
      );
      const smaller = r.pdf.length < item.file.size;
      const out: Output = smaller
        ? pdfOutput(r.pdf, named(item, 'compressed'), item.file.size, check?.pages)
        : {
            name: item.file.name,
            blob: item.file,
            before: item.file.size,
            note: t('result.keptOriginal'),
          };
      return { outputs: [out], stats: r.stats };
    });
  const desc: Record<CompressMode, string> = {
    lossless: t('compress.losslessDesc'),
    balanced: t('compress.balancedDesc'),
    strong: t('compress.strongDesc'),
    custom: '',
  };
  const result = job.state.status === 'done' ? job.state.result : null;
  return (
    <>
      <Workspace
        main={
          <>
            <SinglePdf files={files} check={check} error={error} />
            <Notice>{t('compress.never')}</Notice>
          </>
        }
        side={
          <>
            <Choice<CompressMode>
              label={t('compress.mode')}
              value={mode}
              onChange={setMode}
              options={(['lossless', 'balanced', 'strong', 'custom'] as const).map((m) => ({
                value: m,
                label: t(`compress.${m}`),
                desc: desc[m] || undefined,
              }))}
            />
            {mode === 'custom' && (
              <>
                <Slider
                  label={t('compress.dpi')}
                  value={custom.dpi}
                  min={50}
                  max={300}
                  step={10}
                  onChange={(dpi) => setCustom({ ...custom, dpi })}
                />
                <Slider
                  label={t('opt.quality')}
                  value={custom.quality}
                  min={20}
                  max={95}
                  onChange={(quality) => setCustom({ ...custom, quality })}
                  hint={t('opt.qualityHint')}
                />
              </>
            )}
            <RunButton
              label={t('compress.run')}
              disabled={!item || !check || check.encrypted}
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
          {result.stats && (
            <p class="hint">
              {result.stats.recompressed > 0
                ? t('compress.stats', { n: result.stats.recompressed, total: result.stats.images })
                : t('compress.noImages')}
            </p>
          )}
        </>
      )}
    </>
  );
}

// ---------- PDF to images ----------

export function PdfToImages({ initial }: Props) {
  const files = useFiles(['pdf'], initial);
  const item = files.items[0];
  const { check, doc, error } = usePdf(item, true);
  const [range, setRange] = useState('');
  const [dpi, setDpi] = useState(150);
  const [format, setFormat] = useState<OutputFormat>('png');
  const [quality, setQuality] = useState(85);
  const job = useJob<Output[]>();
  let count = check?.pages ?? 0;
  let rangeError = false;
  try {
    if (check && range.trim()) count = parsePageRanges(range, check.pages).length;
  } catch {
    rangeError = true;
  }
  const run = () =>
    job.run(async ({ signal, progress }) => {
      if (!item || !doc || !check) return [];
      const { renderPage } = await import('../../engines/pdfjs');
      const pages = range.trim()
        ? parsePageRanges(range, check.pages)
        : Array.from({ length: check.pages }, (_, i) => i);
      const enc: EncodeOptions = { format, quality, optimize: false };
      const outputs: Output[] = [];
      for (const [i, page] of pages.entries()) {
        progress({ done: i, total: pages.length, label: 'progress.page' });
        const r = await renderPage(doc, page, dpi, signal);
        const bitmap = await createImageBitmap(r.canvas);
        r.canvas.width = r.canvas.height = 0;
        const out = await call<{
          bytes: Uint8Array;
          mime: string;
          ext: string;
          width: number;
          height: number;
        }>(
          'image',
          'encodeBitmap',
          { bitmap, enc, background: '#ffffff' },
          { signal, transfer: [bitmap] },
        );
        outputs.push({
          name: `${baseName(item.file.name)}-${String(page + 1).padStart(String(check.pages).length, '0')}.${out.ext}`,
          blob: blobOf(out.bytes, out.mime),
          detail: `${out.width} × ${out.height}`,
        });
      }
      return outputs;
    });
  return (
    <>
      <Workspace
        main={<SinglePdf files={files} check={check} error={error} />}
        side={
          <>
            <TextInput
              label={t('opt.pages')}
              value={range}
              onChange={setRange}
              hint={`${t('opt.allPages')}. ${t('opt.rangeHint')}`}
              invalid={rangeError}
            />
            <Choice<number>
              label={t('pdf2img.dpi')}
              value={dpi}
              onChange={setDpi}
              options={[
                { value: 72, label: t('pdf2img.dpiScreen') },
                { value: 150, label: t('pdf2img.dpiNormal') },
                { value: 300, label: t('pdf2img.dpiPrint') },
              ]}
            />
            <Select<OutputFormat>
              label={t('opt.format')}
              value={format}
              onChange={setFormat}
              options={[
                { value: 'png', label: 'PNG' },
                { value: 'jpeg', label: 'JPEG' },
                { value: 'webp', label: 'WebP' },
              ]}
            />
            {format !== 'png' && (
              <Slider
                label={t('opt.quality')}
                value={quality}
                min={40}
                max={100}
                onChange={setQuality}
              />
            )}
            <RunButton
              label={t('pdf2img.run', { n: count })}
              disabled={!doc || !check || rangeError || count === 0}
              busy={job.busy}
              onClick={run}
            />
            <JobStatus job={job} />
          </>
        }
      />
      {job.state.status === 'done' && (
        <Outputs
          outputs={job.state.result}
          zipName={item ? `${baseName(item.file.name)}-images.zip` : undefined}
        />
      )}
    </>
  );
}

// ---------- Page numbers ----------

export function PdfPageNumbers({ initial }: Props) {
  const files = useFiles(['pdf'], initial);
  const item = files.items[0];
  const { check, error } = usePdf(item, false);
  const [position, setPosition] = useState<StampPosition>('bottom-center');
  const [preset, setPreset] = useState('slash');
  const [custom, setCustom] = useState('{n}');
  const [start, setStart] = useState(1);
  const [fontSize, setFontSize] = useState(11);
  const [skipFirst, setSkipFirst] = useState(false);
  const job = useJob<Output[]>();
  const templates: Record<string, string> = {
    plain: '{n}',
    slash: '{n} / {total}',
    words: t('numbers.pageOf'),
    custom,
  };
  const run = () =>
    job.run(async ({ signal }) => {
      if (!item || !check) return [];
      const pages = Array.from({ length: check.pages }, (_, i) => i).filter(
        (i) => !(skipFirst && i === 0),
      );
      const pdf = await call<Uint8Array>(
        'pdf',
        'pageNumbers',
        {
          file: item.file,
          options: { template: templates[preset], position, start, fontSize, marginMm: 10, pages },
        },
        { signal },
      );
      return [pdfOutput(pdf, named(item, 'numbered'), undefined, check.pages)];
    });
  const out = job.state.status === 'done' ? job.state.result : null;
  return (
    <>
      <Workspace
        main={<SinglePdf files={files} check={check} error={error} />}
        side={
          <>
            <Select<StampPosition>
              label={t('numbers.position')}
              value={position}
              onChange={setPosition}
              options={(
                [
                  'bottom-center',
                  'bottom-right',
                  'bottom-left',
                  'top-center',
                  'top-right',
                  'top-left',
                ] as const
              ).map((p) => ({ value: p, label: t(`pos.${p}`) }))}
            />
            <Choice<string>
              label={t('numbers.template')}
              value={preset}
              onChange={setPreset}
              options={[
                { value: 'plain', label: '1, 2, 3' },
                { value: 'slash', label: '1 / 10' },
                { value: 'words', label: t('numbers.pageOf', { n: 1, total: 10 }) },
                { value: 'custom', label: t('numbers.custom') },
              ]}
            />
            {preset === 'custom' && (
              <TextInput
                label={t('numbers.custom')}
                value={custom}
                onChange={setCustom}
                hint={t('numbers.customHint')}
              />
            )}
            <NumberInput
              label={t('numbers.start')}
              value={start}
              min={0}
              onChange={(v) => setStart(Math.floor(v))}
            />
            <Slider
              label={t('numbers.size')}
              value={fontSize}
              min={7}
              max={24}
              onChange={setFontSize}
              format={(v) => `${v} pt`}
            />
            <Check label={t('numbers.skipFirst')} checked={skipFirst} onChange={setSkipFirst} />
            <RunButton
              label={t('numbers.run')}
              disabled={!item || !check || check.encrypted}
              busy={job.busy}
              onClick={run}
            />
            <JobStatus job={job} />
          </>
        }
      />
      {out && <Outputs outputs={out} />}
      {/* Below the result: the preview renders later and must not push Download away. */}
      {out?.[0] && <PdfPreview blob={out[0].blob} />}
    </>
  );
}

// ---------- Watermark ----------

const COLORS: Record<string, [number, number, number]> = {
  gray: [0.45, 0.45, 0.45],
  red: [0.75, 0.1, 0.1],
  blue: [0.1, 0.25, 0.65],
};

export function PdfWatermark({ initial }: Props) {
  const files = useFiles(['pdf'], initial);
  const item = files.items[0];
  const { check, error } = usePdf(item, false);
  const [kind, setKind] = useState<'text' | 'image'>('text');
  const [text, setText] = useState(t('wm.textDefault'));
  const [fontSize, setFontSize] = useState(60);
  const [opacity, setOpacity] = useState(0.2);
  const [angle, setAngle] = useState(45);
  const [color, setColor] = useState('gray');
  const [logo, setLogo] = useState<File | null>(null);
  const [scale, setScale] = useState(30);
  const [position, setPosition] = useState<ImageWatermark['position']>('center');
  const job = useJob<Output[]>();
  const run = () =>
    job.run(async ({ signal }) => {
      if (!item || !check) return [];
      let mark: TextWatermark | ImageWatermark;
      if (kind === 'text')
        mark = { kind: 'text', text, fontSize, opacity, angle, color: COLORS[color]! };
      else {
        const bytes = new Uint8Array(await logo!.arrayBuffer());
        const type = bytes[0] === 0x89 ? 'png' : bytes[0] === 0xff ? 'jpeg' : null;
        if (!type) throw new FileError('decodeFailed');
        mark = { kind: 'image', bytes, type, scale: scale / 100, opacity, position };
      }
      const pages = Array.from({ length: check.pages }, (_, i) => i);
      const pdf = await call<Uint8Array>(
        'pdf',
        'watermark',
        { file: item.file, mark, pages },
        { signal },
      );
      return [pdfOutput(pdf, named(item, 'watermarked'), undefined, check.pages)];
    });
  const out = job.state.status === 'done' ? job.state.result : null;
  return (
    <>
      <Workspace
        main={<SinglePdf files={files} check={check} error={error} />}
        side={
          <>
            <Choice<'text' | 'image'>
              label={t('wm.kind')}
              value={kind}
              onChange={setKind}
              options={[
                { value: 'text', label: t('wm.text') },
                { value: 'image', label: t('wm.image') },
              ]}
            />
            {kind === 'text' ? (
              <>
                <TextInput label={t('wm.textValue')} value={text} onChange={setText} />
                <Slider
                  label={t('wm.size')}
                  value={fontSize}
                  min={16}
                  max={140}
                  onChange={setFontSize}
                  format={(v) => `${v} pt`}
                />
                <Choice<number>
                  label={t('wm.angle')}
                  value={angle}
                  onChange={setAngle}
                  options={[
                    { value: 45, label: t('wm.diagonal') },
                    { value: 0, label: t('wm.horizontal') },
                  ]}
                />
                <Select<string>
                  label={t('wm.color')}
                  value={color}
                  onChange={setColor}
                  options={(['gray', 'red', 'blue'] as const).map((c) => ({
                    value: c,
                    label: t(`wm.${c}`),
                  }))}
                />
              </>
            ) : (
              <>
                <Field label={t('wm.chooseImage')} id="wm-img">
                  <input
                    id="wm-img"
                    type="file"
                    accept="image/png,image/jpeg"
                    onChange={(e) => setLogo(e.currentTarget.files?.[0] ?? null)}
                  />
                </Field>
                <Slider
                  label={t('wm.size')}
                  value={scale}
                  min={5}
                  max={100}
                  onChange={setScale}
                  format={(v) => `${v}%`}
                />
                <Select<ImageWatermark['position']>
                  label={t('numbers.position')}
                  value={position}
                  onChange={setPosition}
                  options={(
                    ['center', 'bottom-right', 'bottom-left', 'top-right', 'top-left'] as const
                  ).map((p) => ({ value: p, label: t(`pos.${p}`) }))}
                />
              </>
            )}
            <Slider
              label={t('wm.opacity')}
              value={Math.round(opacity * 100)}
              min={5}
              max={100}
              onChange={(v) => setOpacity(v / 100)}
              format={(v) => `${v}%`}
            />
            <p class="hint">{t('wm.note')}</p>
            <RunButton
              label={t('wm.run')}
              disabled={
                !item || !check || check.encrypted || (kind === 'text' ? !text.trim() : !logo)
              }
              busy={job.busy}
              onClick={run}
            />
            <JobStatus job={job} />
          </>
        }
      />
      {out && <Outputs outputs={out} />}
      {/* Below the result: the preview renders later and must not push Download away. */}
      {out?.[0] && <PdfPreview blob={out[0].blob} />}
    </>
  );
}

// ---------- Protect / unlock ----------

export function PdfProtect({ initial }: Props) {
  const files = useFiles(['pdf'], initial);
  const item = files.items[0];
  const { check, error } = usePdf(item, false);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [show, setShow] = useState(false);
  const [restrict, setRestrict] = useState(false);
  const [owner, setOwner] = useState('');
  const [print, setPrint] = useState<'full' | 'low' | 'none'>('full');
  const [modify, setModify] = useState(false);
  const [copy, setCopy] = useState(false);
  const job = useJob<Output[]>();
  const mismatch = pw2.length > 0 && pw !== pw2;
  const ownerBad = restrict && (owner.length === 0 || owner === pw);
  const run = () =>
    job.run(async ({ signal }) => {
      if (!item) return [];
      const options = restrict
        ? { userPassword: pw, ownerPassword: owner, print, modify, copy }
        : { userPassword: pw, ownerPassword: '', print: 'full', modify: true, copy: true };
      const pdf = await call<Uint8Array>(
        'pdf',
        'protect',
        { file: item.file, options },
        { signal },
      );
      return [pdfOutput(pdf, named(item, 'protected'), undefined, check?.pages)];
    });
  const type = show ? 'text' : 'password';
  return (
    <>
      <Workspace
        main={<SinglePdf files={files} check={check} error={error} />}
        side={
          <>
            <TextInput
              label={t('protect.password')}
              type={type}
              value={pw}
              onChange={setPw}
              autocomplete="new-password"
            />
            <TextInput
              label={t('protect.repeat')}
              type={type}
              value={pw2}
              onChange={setPw2}
              autocomplete="new-password"
              invalid={mismatch}
              hint={mismatch ? t('protect.mismatch') : undefined}
            />
            <Check label={t('protect.show')} checked={show} onChange={setShow} />
            <Check label={t('protect.restrict')} checked={restrict} onChange={setRestrict} />
            {restrict && (
              <>
                <TextInput
                  label={t('protect.owner')}
                  type={type}
                  value={owner}
                  onChange={setOwner}
                  autocomplete="new-password"
                  hint={owner && owner === pw ? t('protect.ownerSame') : t('protect.ownerHint')}
                  invalid={owner.length > 0 && owner === pw}
                />
                <Select<'full' | 'low' | 'none'>
                  label={t('protect.print')}
                  value={print}
                  onChange={setPrint}
                  options={[
                    { value: 'full', label: t('protect.printFull') },
                    { value: 'low', label: t('protect.printLow') },
                    { value: 'none', label: t('protect.printNone') },
                  ]}
                />
                <Check label={t('protect.modify')} checked={modify} onChange={setModify} />
                <Check label={t('protect.copy')} checked={copy} onChange={setCopy} />
                <p class="hint">{t('protect.restrictNote')}</p>
              </>
            )}
            <p class="hint">{t('protect.note')}</p>
            <RunButton
              label={t('protect.run')}
              disabled={!item || !check || check.encrypted || !pw || pw !== pw2 || ownerBad}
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

export function PdfUnlock({ initial }: Props) {
  const files = useFiles(['pdf'], initial);
  const item = files.items[0];
  const { check, error } = usePdf(item, false);
  const [pw, setPw] = useState('');
  const job = useJob<Output[]>();
  const run = () =>
    job.run(async ({ signal }) => {
      if (!item) return [];
      const pdf = await call<Uint8Array>(
        'pdf',
        'unlock',
        { file: item.file, password: pw },
        { signal },
      );
      return [pdfOutput(pdf, named(item, 'unlocked'))];
    });
  return (
    <>
      <Workspace
        main={
          <>
            <SinglePdf files={files} check={check} error={error} allowEncrypted />
            {check && !check.encrypted && <Notice>{t('error.pdfNotEncrypted')}</Notice>}
          </>
        }
        side={
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (item && pw) void run();
            }}
          >
            <TextInput
              label={t('unlock.password')}
              type="password"
              value={pw}
              onChange={setPw}
              autocomplete="current-password"
            />
            <p class="hint">{t('unlock.note')}</p>
            <RunButton
              label={t('unlock.run')}
              disabled={!item || !pw || (check !== null && !check.encrypted)}
              busy={job.busy}
              onClick={run}
            />
            <JobStatus job={job} />
          </form>
        }
      />
      {job.state.status === 'done' && <Outputs outputs={job.state.result} />}
    </>
  );
}

// ---------- Information ----------

interface Info {
  rows: [string, string][];
}

const NAMED_SIZES: [string, number, number][] = [
  ['A4', 210, 297],
  ['A3', 297, 420],
  ['A5', 148, 210],
  ['Letter', 215.9, 279.4],
  ['Legal', 215.9, 355.6],
];

function sizeName(wPt: number, hPt: number): string {
  const w = (wPt * 25.4) / 72;
  const h = (hPt * 25.4) / 72;
  const [a, b] = [Math.min(w, h), Math.max(w, h)];
  const named = NAMED_SIZES.find(([, x, y]) => Math.abs(a - x) < 2 && Math.abs(b - y) < 2);
  const mm = `${Math.round(w)} × ${Math.round(h)} mm`;
  return named ? `${named[0]} ${w > h ? '↔' : '↕'} (${mm})` : mm;
}

async function readInfo(file: File, password: string, check: PdfCheck | null): Promise<Info> {
  const { openPdf } = await import('../../engines/pdfjs');
  const pdfjs = await import('pdfjs-dist');
  const doc = await openPdf(file, password || undefined);
  try {
    const meta = await doc.getMetadata();
    const info = meta.info as Record<string, string | undefined>;
    const date = (s?: string) => {
      const d = s ? pdfjs.PDFDateString.toDateObject(s) : null;
      return d ? d.toLocaleString(locale()) : '';
    };
    const sizes = new Map<string, number>();
    let hasText = false;
    for (let i = 1; i <= Math.min(doc.numPages, 300); i++) {
      const page = await doc.getPage(i);
      const vp = page.getViewport({ scale: 1 });
      const key = sizeName(vp.width, vp.height);
      sizes.set(key, (sizes.get(key) ?? 0) + 1);
      if (i <= 3 && !hasText)
        hasText = (await page.getTextContent()).items.some(
          (it) => 'str' in it && it.str.trim() !== '',
        );
      page.cleanup();
    }
    const fields = await doc.getFieldObjects().catch(() => null);
    const all = fields ? ([...fields.values()].flat() as { type?: string }[]) : [];
    const signatures = all.filter((f) => f.type === 'signature').length;
    const attachments = await doc.getAttachments().catch(() => null);
    const js = await doc.getJSActions().catch(() => null);
    const outline = await doc.getOutline().catch(() => null);
    let protection = t('info.none');
    if (check?.encrypted) {
      const r = await call<EncryptionReport>('pdf', 'encryption', {
        file,
        password: password || undefined,
      }).catch(() => null);
      if (r) {
        const perm = (k: keyof EncryptionReport['capabilities'], label: string) =>
          `${label}: ${r.capabilities[k] ? t('info.allowed') : t('info.denied')}`;
        protection = `${r.method === 'AESv3' ? 'AES-256' : r.method} (${r.bits} bit) · ${[perm('printhigh', t('info.perm.print')), perm('modify', t('info.perm.modify')), perm('extract', t('info.perm.extract'))].join(', ')}`;
      }
    }
    const rows: [string, string][] = [
      [t('info.pages'), String(doc.numPages)],
      [t('info.size'), size(file.size)],
      [t('info.version'), String(info.PDFFormatVersion ?? '')],
      [t('info.title'), info.Title ?? ''],
      [t('info.author'), info.Author ?? ''],
      [t('info.subject'), info.Subject ?? ''],
      [t('info.keywords'), info.Keywords ?? ''],
      [t('info.creator'), info.Creator ?? ''],
      [t('info.producer'), info.Producer ?? ''],
      [t('info.created'), date(info.CreationDate)],
      [t('info.modified'), date(info.ModDate)],
      [
        t('info.pageSizes'),
        [...sizes].map(([k, n]) => (sizes.size > 1 ? `${k}: ${n}` : k)).join('; '),
      ],
      [t('info.encryption'), protection],
      [t('info.text'), hasText ? t('info.textYes') : t('info.textNo')],
      [t('info.forms'), String(all.length - signatures)],
      [t('info.signatures'), String(signatures)],
      [
        t('info.attachments'),
        attachments
          ? [...attachments.values()]
              .map((a) => (a as { filename?: string }).filename ?? '?')
              .join(', ')
          : '0',
      ],
      [t('info.javascript'), js && js.size > 0 ? t('info.javascriptYes') : t('info.no')],
      [t('info.outline'), outline && outline.length ? t('info.yes') : t('info.no')],
    ];
    return { rows: rows.filter(([, v]) => v !== '') };
  } finally {
    await doc.loadingTask.destroy();
  }
}

export function PdfInfo({ initial }: Props) {
  const files = useFiles(['pdf'], initial);
  const item = files.items[0];
  const { check, error } = usePdf(item, false);
  const [pw, setPw] = useState('');
  const job = useJob<Info>();
  useEffect(() => {
    if (item && check && !check.needsPassword) void job.run(() => readInfo(item.file, '', check));
  }, [check]);
  const rows = job.state.status === 'done' ? job.state.result.rows : null;
  const table = useMemo(
    () =>
      rows && (
        <dl class="info">
          {rows.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      ),
    [rows],
  );
  return (
    <Workspace
      main={
        <>
          <SinglePdf files={files} check={check} error={error} allowEncrypted />
          {table}
        </>
      }
      side={
        <>
          {check?.needsPassword && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (item) void job.run(() => readInfo(item.file, pw, check));
              }}
            >
              <p class="hint">{t('info.password')}</p>
              <TextInput
                label={t('unlock.password')}
                type="password"
                value={pw}
                onChange={setPw}
                autocomplete="current-password"
              />
              <RunButton
                label={t('info.show')}
                disabled={!pw}
                busy={job.busy}
                onClick={() => item && job.run(() => readInfo(item.file, pw, check))}
              />
            </form>
          )}
          <JobStatus job={job} />
        </>
      }
    />
  );
}
