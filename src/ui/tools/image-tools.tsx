import { useEffect, useRef, useState } from 'preact/hooks';
import { baseName, uniqueName } from '../../core/bytes';
import { toFileError, type FileError } from '../../core/errors';
import { formatInfo, type FormatId } from '../../core/formats';
import { ASPECTS, type ResizeSpec } from '../../core/image/geometry';
import type { MetaSummary } from '../../core/image/metadata';
import type { StripMode, StripReport } from '../../core/image/strip';
import type { EncodeOptions, OutputFormat, Transform } from '../../engines/image';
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
  useFiles,
  useJob,
  useObjectUrl,
  Workspace,
  type Item,
  type Output,
} from '../components';
import { Icon } from '../icons';

type Props = { tool: ToolDef; initial: File[] };
export const RASTER: FormatId[] = ['jpeg', 'png', 'webp', 'avif', 'heic', 'gif', 'bmp'];
const ALPHA_CAPABLE: FormatId[] = ['png', 'webp', 'avif', 'heic', 'gif'];
const LABEL: Record<OutputFormat, string> = {
  jpeg: 'JPEG',
  png: 'PNG',
  webp: 'WebP',
  avif: 'AVIF',
};

interface Processed {
  bytes: Uint8Array;
  mime: string;
  ext: string;
  width: number;
  height: number;
  hadAlpha: boolean;
  downscaled: boolean;
}

export function keepFormat(f: FormatId | null): OutputFormat {
  return f === 'jpeg' || f === 'png' || f === 'webp' || f === 'avif'
    ? f
    : f === 'gif'
      ? 'png'
      : 'jpeg';
}

export function source(it: Item) {
  return {
    file: it.file,
    format: it.info.format!,
    width: it.info.facts.width,
    height: it.info.facts.height,
  };
}

/** Preview image for any supported input: the browser shows most formats; HEIC goes through the worker. */
export function usePreview(it: Item | undefined, maxSide = 1200) {
  const [state, setState] = useState<{
    url: string;
    width: number;
    height: number;
    hasAlpha: boolean;
  } | null>(null);
  const [error, setError] = useState<FileError | null>(null);
  useEffect(() => {
    setState(null);
    setError(null);
    if (!it) return;
    let url: string | undefined;
    let alive = true;
    call<{ bytes: Uint8Array; mime: string; width: number; height: number; hasAlpha: boolean }>(
      'image',
      'preview',
      { src: source(it), maxSide },
    ).then(
      (p) => {
        url = URL.createObjectURL(blobOf(p.bytes, p.mime));
        if (alive) setState({ url, width: p.width, height: p.height, hasAlpha: p.hasAlpha });
      },
      (e) => alive && setError(toFileError(e)),
    );
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [it?.id]);
  return { preview: state, error };
}

function Compare({ before, after }: { before: Item; after: Output }) {
  const { preview } = usePreview(before, 900);
  const afterUrl = useObjectUrl(after.blob);
  if (!preview || !afterUrl) return null;
  return (
    <div class="compare">
      <figure>
        <img src={preview.url} alt="" />
        <figcaption>
          {t('result.before')} · <span class="num">{size(before.file.size)}</span>
        </figcaption>
      </figure>
      <figure>
        <img src={afterUrl} alt="" />
        <figcaption>
          {t('result.after')} · <span class="num">{size(after.blob.size)}</span>
        </figcaption>
      </figure>
    </div>
  );
}

/** Warns about animated inputs and asks before only their first frame is used. */
export function AnimatedAck({
  items,
  target,
  ack,
  setAck,
}: {
  items: Item[];
  target: string;
  ack: boolean;
  setAck: (v: boolean) => void;
}) {
  const animated = items.filter((i) => i.info.facts.animated);
  if (animated.length === 0) return null;
  return (
    <Notice kind="warn">
      {animated.map((i) => (
        <div key={i.id}>{t('img.animatedWarn', { name: i.file.name, format: target })}</div>
      ))}
      <Check label={t('img.animatedAck')} checked={ack} onChange={setAck} />
    </Notice>
  );
}

type BatchMode = 'convert' | 'compress' | 'resize';
const BATCH: Record<string, BatchMode> = {
  'image-convert': 'convert',
  'image-compress': 'compress',
  'image-resize': 'resize',
};

export function ImageBatch({ tool, initial }: Props) {
  const mode = BATCH[tool.id]!;
  const files = useFiles(RASTER, initial);
  const [target, setTarget] = useState<OutputFormat | 'keep'>(mode === 'convert' ? 'jpeg' : 'keep');
  const [quality, setQuality] = useState(mode === 'compress' ? 72 : 85);
  const [lossless, setLossless] = useState(false);
  const [background, setBackground] = useState('#ffffff');
  const [limit, setLimit] = useState(mode === 'compress');
  const [maxSide, setMaxSide] = useState(2560);
  const [resize, setResize] = useState<ResizeSpec>({
    mode: 'fit',
    width: 1920,
    height: 1920,
    percent: 50,
    noUpscale: true,
  });
  const [ack, setAck] = useState(false);
  const job = useJob<Output[]>();
  const items = files.items;
  const outFormat = (it: Item): OutputFormat =>
    target === 'keep' ? keepFormat(it.info.format) : target;
  const anyJpegFromAlpha = items.some(
    (it) => outFormat(it) === 'jpeg' && ALPHA_CAPABLE.includes(it.info.format!),
  );
  const needsAck = items.some((i) => i.info.facts.animated) && !ack;
  const lossy = (f: OutputFormat) => f !== 'png' && !(lossless && (f === 'webp' || f === 'avif'));
  const formats = new Set(items.map(outFormat));
  const run = () =>
    job.run(async ({ signal, progress }) => {
      const outputs: Output[] = [];
      const taken = new Set<string>();
      for (const [i, it] of items.entries()) {
        progress({ done: i, total: items.length, label: 'progress.file' });
        const fmt = outFormat(it);
        const enc: EncodeOptions = { format: fmt, quality, lossless, optimize: fmt === 'png' };
        const size: ResizeSpec =
          mode === 'resize'
            ? resize
            : limit
              ? { mode: 'fit', width: maxSide, height: maxSide, noUpscale: true }
              : { mode: 'none' };
        const r = await call<Processed>(
          'image',
          'process',
          { src: source(it), edit: {}, size, enc, background },
          { signal },
        );
        const { width, height } = it.info.facts;
        const samePicture =
          fmt === it.info.format &&
          !r.downscaled &&
          width &&
          r.width * r.height === width * height!;
        if (mode === 'compress' && samePicture && r.bytes.length >= it.file.size) {
          // Compressing is meant to make the file smaller; a larger result is no use to anyone.
          outputs.push({
            name: uniqueName(it.file.name, taken),
            blob: it.file,
            before: it.file.size,
            detail: `${r.width} × ${r.height}`,
            note: t('result.keptOriginal'),
          });
          continue;
        }
        outputs.push({
          name: uniqueName(`${baseName(it.file.name)}.${r.ext}`, taken),
          blob: blobOf(r.bytes, r.mime),
          before: it.file.size,
          detail: `${r.width} × ${r.height}${fmt !== it.info.format ? ` · ${LABEL[fmt]}` : ''}`,
          note: r.downscaled ? t('img.downscaled') : undefined,
        });
      }
      return outputs;
    });
  const runLabel =
    mode === 'convert'
      ? t('img.run', { n: Math.max(1, items.length) })
      : mode === 'compress'
        ? t('img.compressRun', { n: Math.max(1, items.length) })
        : t('img.resizeRun', { n: Math.max(1, items.length) });
  const done = job.state.status === 'done' ? job.state.result : null;
  return (
    <>
      <Workspace
        main={
          <>
            <FilePicker
              accept={acceptFor(RASTER)}
              multiple
              onFiles={(f) => files.add(f)}
              compact={items.length > 0}
              label={items.length ? t('picker.add') : undefined}
            />
            <Rejected list={files.rejected} />
            <FileRows items={items} onRemove={files.remove} onClear={files.clear} />
            <AnimatedAck
              items={items}
              target={[...formats].map((f) => LABEL[f]).join(', ')}
              ack={ack}
              setAck={setAck}
            />
          </>
        }
        side={
          <>
            {mode === 'resize' && (
              <>
                <Choice<ResizeSpec['mode']>
                  label={t('img.resizeMode')}
                  value={resize.mode}
                  onChange={(m) => setResize({ ...resize, mode: m })}
                  options={[
                    { value: 'fit', label: t('img.resizeFit') },
                    { value: 'exact', label: t('img.resizeWidth') },
                    { value: 'percent', label: t('img.resizePercent') },
                  ]}
                />
                {resize.mode === 'percent' ? (
                  <NumberInput
                    label={t('img.percent')}
                    value={resize.percent ?? 50}
                    min={1}
                    max={100}
                    suffix="%"
                    onChange={(v) => setResize({ ...resize, percent: v })}
                  />
                ) : (
                  <div class="pair">
                    <NumberInput
                      label={t('opt.width')}
                      value={resize.width ?? 0}
                      min={1}
                      suffix={t('opt.px')}
                      onChange={(v) => setResize({ ...resize, width: v })}
                    />
                    {resize.mode === 'fit' && (
                      <NumberInput
                        label={t('opt.height')}
                        value={resize.height ?? 0}
                        min={1}
                        suffix={t('opt.px')}
                        onChange={(v) => setResize({ ...resize, height: v })}
                      />
                    )}
                  </div>
                )}
                <Check
                  label={t('opt.noUpscale')}
                  checked={resize.noUpscale !== false}
                  onChange={(v) => setResize({ ...resize, noUpscale: v })}
                />
              </>
            )}
            <Select<OutputFormat | 'keep'>
              label={mode === 'convert' ? t('img.target') : t('opt.format')}
              value={target}
              onChange={setTarget}
              options={[
                ...(mode === 'convert'
                  ? []
                  : [{ value: 'keep' as const, label: t('opt.keepFormat') }]),
                ...(['jpeg', 'png', 'webp', 'avif'] as const).map((f) => ({
                  value: f,
                  label: LABEL[f],
                })),
              ]}
            />
            {(formats.has('webp') ||
              formats.has('avif') ||
              target === 'webp' ||
              target === 'avif') && (
              <Check label={t('img.lossless')} checked={lossless} onChange={setLossless} />
            )}
            {[...formats].some(lossy) || (items.length === 0 && target !== 'png') ? (
              <Slider
                label={t('opt.quality')}
                value={quality}
                min={10}
                max={100}
                onChange={setQuality}
                hint={t('opt.qualityHint')}
              />
            ) : null}
            {mode === 'compress' && (
              <>
                <Check label={t('img.maxSide')} checked={limit} onChange={setLimit} />
                {limit && (
                  <NumberInput
                    label={t('img.maxSide')}
                    value={maxSide}
                    min={64}
                    max={16000}
                    suffix={t('opt.px')}
                    onChange={setMaxSide}
                  />
                )}
              </>
            )}
            {anyJpegFromAlpha && (
              <>
                <p class="hint">{t('img.alphaWarn')}</p>
                <label class="color">
                  <input
                    type="color"
                    value={background}
                    onInput={(e) => setBackground(e.currentTarget.value)}
                  />
                  {t('opt.background')}
                </label>
              </>
            )}
            {formats.has('png') && <p class="hint">{t('img.pngNote')}</p>}
            {formats.has('avif') && <p class="hint">{t('img.avifNote')}</p>}
            <p class="hint">{t('img.colorNote')}</p>
            <RunButton
              label={runLabel}
              disabled={items.length === 0 || needsAck}
              busy={job.busy}
              onClick={run}
            />
            <JobStatus job={job} />
          </>
        }
      />
      {done && <Outputs outputs={done} zipName="images.zip" />}
      {/* Below the result: the previews load later and must not push Download away. */}
      {done && items.length === 1 && done[0] && <Compare before={items[0]!} after={done[0]} />}
    </>
  );
}

// ---------- Crop and rotate ----------

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** How the editor stage is turned on screen: CSS rotate(rotate) scale(flip * scale). */
interface StageTurn {
  rotate: 0 | 90 | 180 | 270;
  flipH: boolean;
  flipV: boolean;
  scale: number;
}

/**
 * Converts a movement on screen into the stage's own (unrotated, unflipped) pixels, so the box
 * follows the pointer and the arrow keys whichever way the picture is turned.
 */
function toStage(dx: number, dy: number, t: StageTurn): [number, number] {
  const cos = Math.round(Math.cos((t.rotate * Math.PI) / 180));
  const sin = Math.round(Math.sin((t.rotate * Math.PI) / 180));
  const x = (dx * cos + dy * sin) / t.scale;
  const y = (dy * cos - dx * sin) / t.scale;
  return [t.flipH ? -x : x, t.flipV ? -y : y];
}

/** Crop overlay in normalised (0-1) coordinates of the unrotated image. */
function CropBox({
  rect,
  setRect,
  aspect,
  imgAspect,
  turn,
}: {
  rect: Rect;
  setRect: (r: Rect) => void;
  aspect: number | null;
  imgAspect: number;
  turn: StageTurn;
}) {
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ kind: string; sx: number; sy: number; r: Rect } | null>(null);
  const clamp = (r: Rect): Rect => {
    const w = Math.min(1, Math.max(0.02, r.w));
    const h = Math.min(1, Math.max(0.02, r.h));
    return { w, h, x: Math.min(1 - w, Math.max(0, r.x)), y: Math.min(1 - h, Math.max(0, r.y)) };
  };
  const withAspect = (r: Rect, keepWidth: boolean): Rect => {
    if (!aspect) return r;
    // Aspect is in pixels; in normalised units height = width * imgAspect / aspect.
    return keepWidth
      ? { ...r, h: (r.w * imgAspect) / aspect }
      : { ...r, w: (r.h * aspect) / imgAspect };
  };
  const onMove = (e: PointerEvent) => {
    const d = drag.current;
    const el = box.current?.parentElement;
    if (!d || !el) return;
    // offsetWidth/Height are the stage's own size; transforms do not change them.
    const [sx, sy] = toStage(e.clientX - d.sx, e.clientY - d.sy, turn);
    const dx = sx / el.offsetWidth;
    const dy = sy / el.offsetHeight;
    let r = { ...d.r };
    if (d.kind === 'move') r = { ...r, x: r.x + dx, y: r.y + dy };
    else {
      if (d.kind.includes('e')) r.w += dx;
      if (d.kind.includes('s')) r.h += dy;
      if (d.kind.includes('w')) {
        r.x += dx;
        r.w -= dx;
      }
      if (d.kind.includes('n')) {
        r.y += dy;
        r.h -= dy;
      }
      r = withAspect(r, Math.abs(dx) >= Math.abs(dy));
    }
    setRect(clamp(r));
  };
  const start = (kind: string) => (e: PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    drag.current = { kind, sx: e.clientX, sy: e.clientY, r: rect };
  };
  const end = () => (drag.current = null);
  const onKey = (e: KeyboardEvent) => {
    const step = e.altKey ? 0.002 : 0.01;
    const map: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const m = map[e.key];
    if (!m) return;
    e.preventDefault();
    // Shift resizes: right and down grow what is the width and height on screen.
    const [gw, gh] = turn.rotate % 180 ? [m[1], m[0]] : m;
    const [mx, my] = toStage(m[0], m[1], { ...turn, scale: 1 });
    setRect(
      clamp(
        e.shiftKey
          ? withAspect({ ...rect, w: rect.w + gw, h: rect.h + gh }, gw !== 0)
          : { ...rect, x: rect.x + mx, y: rect.y + my },
      ),
    );
  };
  return (
    <div
      ref={box}
      class="crop"
      tabIndex={0}
      role="group"
      aria-label={t('edit.cropArea')}
      style={{
        left: `${rect.x * 100}%`,
        top: `${rect.y * 100}%`,
        width: `${rect.w * 100}%`,
        height: `${rect.h * 100}%`,
      }}
      onPointerDown={start('move')}
      onPointerMove={onMove}
      onPointerUp={end}
      onKeyDown={onKey}
    >
      {['nw', 'ne', 'sw', 'se'].map((k) => (
        <span
          key={k}
          class={`handle ${k}`}
          onPointerDown={start(k)}
          onPointerMove={onMove}
          onPointerUp={end}
        />
      ))}
    </div>
  );
}

export function ImageEdit({ initial }: Props) {
  const files = useFiles(RASTER, initial);
  const item = files.items[0];
  const { preview, error } = usePreview(item, 1600);
  const [rect, setRect] = useState<Rect>({ x: 0, y: 0, w: 1, h: 1 });
  const [aspectKey, setAspectKey] = useState('free');
  const [rotate, setRotate] = useState<0 | 90 | 180 | 270>(0);
  const [flipH, setFlipH] = useState(false);
  const [flipV, setFlipV] = useState(false);
  const [target, setTarget] = useState<OutputFormat | 'keep'>('keep');
  const [quality, setQuality] = useState(90);
  const [ack, setAck] = useState(false);
  const job = useJob<Output[]>();
  const aspect = ASPECTS[aspectKey] ?? null;
  const imgAspect = preview ? preview.width / preview.height : 1;
  useEffect(() => {
    setRect({ x: 0, y: 0, w: 1, h: 1 });
    setRotate(0);
    setFlipH(false);
    setFlipV(false);
  }, [item?.id]);
  useEffect(() => {
    if (!aspect) return;
    // Largest centred rectangle with the chosen shape.
    const h = Math.min(1, imgAspect / aspect);
    const w = Math.min(1, (h * aspect) / imgAspect);
    setRect({ x: (1 - w) / 2, y: (1 - h) / 2, w, h });
  }, [aspectKey, imgAspect]);
  const px = preview
    ? { w: Math.round(rect.w * preview.width), h: Math.round(rect.h * preview.height) }
    : null;
  const outSize = px ? (rotate % 180 ? { w: px.h, h: px.w } : px) : null;
  const run = () =>
    job.run(async ({ signal }) => {
      if (!item || !preview) return [];
      const fmt = target === 'keep' ? keepFormat(item.info.format) : target;
      const edit: Transform = {
        crop: {
          x: rect.x * preview.width,
          y: rect.y * preview.height,
          width: rect.w * preview.width,
          height: rect.h * preview.height,
        },
        rotate,
        flipH,
        flipV,
      };
      const r = await call<Processed>(
        'image',
        'process',
        {
          src: source(item),
          edit,
          size: { mode: 'none' },
          enc: { format: fmt, quality, optimize: fmt === 'png' },
          background: '#ffffff',
        },
        { signal },
      );
      return [
        {
          name: `${baseName(item.file.name)}-edited.${r.ext}`,
          blob: blobOf(r.bytes, r.mime),
          before: item.file.size,
          detail: `${r.width} × ${r.height}`,
        },
      ];
    });
  // Turned a quarter, the picture is shrunk to stay inside the space it takes when upright.
  const scale = rotate % 180 ? Math.min(imgAspect, 1 / imgAspect) : 1;
  const turn: StageTurn = { rotate, flipH, flipV, scale };
  const transform = `rotate(${rotate}deg) scale(${(flipH ? -1 : 1) * scale}, ${(flipV ? -1 : 1) * scale})`;
  return (
    <>
      <Workspace
        main={
          <>
            {!item ? (
              <FilePicker
                accept={acceptFor(RASTER)}
                multiple={false}
                onFiles={(f) => files.add(f, undefined, true)}
              />
            ) : (
              <FileRows items={files.items} onRemove={files.remove} />
            )}
            <Rejected list={files.rejected} />
            {error && <ErrorNote error={error} />}
            {item && (
              <AnimatedAck
                items={files.items}
                target={LABEL[target === 'keep' ? keepFormat(item.info.format) : target]}
                ack={ack}
                setAck={setAck}
              />
            )}
            {preview && (
              <div class="editor">
                <div
                  class="editor-stage"
                  style={{ transform, aspectRatio: `${preview.width} / ${preview.height}` }}
                >
                  <img src={preview.url} alt="" draggable={false} />
                  <CropBox
                    rect={rect}
                    setRect={setRect}
                    aspect={aspect}
                    imgAspect={imgAspect}
                    turn={turn}
                  />
                </div>
              </div>
            )}
          </>
        }
        side={
          <>
            <Select
              label={t('edit.aspect')}
              value={aspectKey}
              onChange={setAspectKey}
              options={Object.keys(ASPECTS).map((k) => ({
                value: k,
                label: k === 'free' ? t('edit.free') : k,
              }))}
            />
            <div class="btn-row">
              <button
                type="button"
                class="btn"
                onClick={() => setRotate(((rotate + 270) % 360) as 0 | 90 | 180 | 270)}
              >
                <Icon name="rotateLeft" />
                {t('pages.rotateLeft')}
              </button>
              <button
                type="button"
                class="btn"
                onClick={() => setRotate(((rotate + 90) % 360) as 0 | 90 | 180 | 270)}
              >
                <Icon name="rotateRight" />
                {t('pages.rotateRight')}
              </button>
              <button
                type="button"
                class="btn"
                aria-pressed={flipH}
                onClick={() => setFlipH(!flipH)}
              >
                <Icon name="flipH" />
                {t('edit.flipH')}
              </button>
              <button
                type="button"
                class="btn"
                aria-pressed={flipV}
                onClick={() => setFlipV(!flipV)}
              >
                <Icon name="flipV" />
                {t('edit.flipV')}
              </button>
              <button
                type="button"
                class="btn"
                onClick={() => {
                  setRect({ x: 0, y: 0, w: 1, h: 1 });
                  setAspectKey('free');
                  setRotate(0);
                  setFlipH(false);
                  setFlipV(false);
                }}
              >
                <Icon name="undo" />
                {t('edit.reset')}
              </button>
            </div>
            {outSize && <p class="num">{t('edit.size', { w: outSize.w, h: outSize.h })}</p>}
            <Select<OutputFormat | 'keep'>
              label={t('opt.format')}
              value={target}
              onChange={setTarget}
              options={[
                { value: 'keep', label: t('opt.keepFormat') },
                ...(['jpeg', 'png', 'webp', 'avif'] as const).map((f) => ({
                  value: f,
                  label: LABEL[f],
                })),
              ]}
            />
            {(target === 'keep' ? keepFormat(item?.info.format ?? null) : target) !== 'png' && (
              <Slider
                label={t('opt.quality')}
                value={quality}
                min={10}
                max={100}
                onChange={setQuality}
              />
            )}
            <p class="hint">{t('img.colorNote')}</p>
            <RunButton
              label={t('edit.run')}
              disabled={!preview || (item?.info.facts.animated && !ack)}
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

// ---------- Metadata ----------

const STRIPPABLE: FormatId[] = ['jpeg', 'png', 'webp'];

function MetaFlags({ m }: { m: MetaSummary }) {
  const f = m.flags;
  const list: string[] = [];
  if (f.location) list.push(t('meta.flagLocation'));
  if (f.camera) list.push(t('meta.flagCamera'));
  if (f.serial) list.push(t('meta.flagSerial'));
  if (f.people) list.push(t('meta.flagPeople'));
  if (f.dates) list.push(t('meta.flagDates'));
  if (f.software) list.push(t('meta.flagSoftware'));
  if (f.thumbnail) list.push(t('meta.flagThumbnail'));
  if (list.length === 0 && m.sections.length === 0) return <p class="hint">{t('meta.nothing')}</p>;
  return (
    <div class="meta">
      <ul class="flags">
        {list.map((l) => (
          <li key={l} class={l === t('meta.flagLocation') ? 'warn' : ''}>
            {l}
          </li>
        ))}
      </ul>
      {m.location && (
        <p class="num">
          {t('meta.coordinates', {
            lat: m.location.lat.toFixed(5),
            lon: m.location.lon.toFixed(5),
          })}
        </p>
      )}
      <details>
        <summary>{t('meta.details')}</summary>
        {m.sections.map((s) => (
          <div key={s.source} class="meta-section">
            <h4>{t(`meta.source.${s.source}`)}</h4>
            <dl class="info compact">
              {s.fields.map((f) => (
                <div key={f.key}>
                  <dt>{f.key}</dt>
                  <dd>{f.value}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </details>
    </div>
  );
}

export function ImageMetadata({ initial }: Props) {
  const files = useFiles(['jpeg', 'png', 'webp', 'heic', 'avif'], initial);
  const [meta, setMeta] = useState<Record<string, MetaSummary | FileError>>({});
  const [mode, setMode] = useState<StripMode>('all');
  const [keepIcc, setKeepIcc] = useState(true);
  const [keepOrientation, setKeepOrientation] = useState(true);
  const job = useJob<{
    outputs: Output[];
    checks: { name: string; after: MetaSummary; report: StripReport }[];
    mode: StripMode;
  }>();
  useEffect(() => {
    for (const it of files.items) {
      if (meta[it.id]) continue;
      call<MetaSummary>('image', 'metadata', { file: it.file }).then(
        (m) => setMeta((x) => ({ ...x, [it.id]: m })),
        (e) => setMeta((x) => ({ ...x, [it.id]: toFileError(e) })),
      );
    }
  }, [files.items]);
  const strippable = files.items.filter((i) => STRIPPABLE.includes(i.info.format!));
  const run = () =>
    job.run(async ({ signal, progress }) => {
      const outputs: Output[] = [];
      const checks: { name: string; after: MetaSummary; report: StripReport }[] = [];
      const taken = new Set<string>();
      for (const [i, it] of strippable.entries()) {
        progress({ done: i, total: strippable.length, label: 'progress.file' });
        const r = await call<{ bytes: Uint8Array; report: StripReport; after: MetaSummary }>(
          'image',
          'strip',
          {
            file: it.file,
            format: it.info.format,
            options: { mode, keepColorProfile: keepIcc, keepOrientation },
          },
          { signal },
        );
        const name = uniqueName(
          `${baseName(it.file.name)}-clean.${it.info.format === 'jpeg' ? 'jpg' : it.info.format}`,
          taken,
        );
        outputs.push({
          name,
          blob: blobOf(r.bytes, formatInfo(it.info.format!).mime),
          before: it.file.size,
        });
        checks.push({ name, after: r.after, report: r.report });
      }
      return { outputs, checks, mode };
    });
  const parts = (list: string[]) => list.map((p) => t(`meta.part.${p}` as never)).join(', ');
  const result = job.state.status === 'done' ? job.state.result : null;
  return (
    <>
      <Workspace
        main={
          <>
            <FilePicker
              accept={acceptFor(['jpeg', 'png', 'webp', 'heic', 'avif'])}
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
              extra={(it) => {
                const m = meta[it.id];
                return (
                  <div class="meta-wrap">
                    {!m ? (
                      <span class="hint">{t('job.working')}</span>
                    ) : 'code' in m ? (
                      <ErrorNote error={m} />
                    ) : (
                      <MetaFlags m={m} />
                    )}
                    {!STRIPPABLE.includes(it.info.format!) && (
                      <Notice kind="warn">
                        {t('meta.reencode', { format: formatInfo(it.info.format!).label })}
                      </Notice>
                    )}
                  </div>
                );
              }}
            />
          </>
        }
        side={
          <>
            <Choice<StripMode>
              label={t('meta.mode')}
              value={mode}
              onChange={setMode}
              options={[
                { value: 'all', label: t('meta.all'), desc: t('meta.allDesc') },
                { value: 'location', label: t('meta.location'), desc: t('meta.locationDesc') },
              ]}
            />
            {mode === 'all' && (
              <>
                <Check
                  label={t('meta.keepIcc')}
                  hint={t('meta.keepIccHint')}
                  checked={keepIcc}
                  onChange={setKeepIcc}
                />
                <Check
                  label={t('meta.keepOrientation')}
                  checked={keepOrientation}
                  onChange={setKeepOrientation}
                />
              </>
            )}
            <p class="hint">{t('meta.lossless')}</p>
            <RunButton
              label={t('meta.run', { n: Math.max(1, strippable.length) })}
              disabled={strippable.length === 0}
              busy={job.busy}
              onClick={run}
            />
            <JobStatus job={job} />
          </>
        }
      />
      {result && (
        <>
          <Outputs outputs={result.outputs} zipName="clean-images.zip" />
          <section class="checks" aria-labelledby="checks-h">
            <h2 id="checks-h">{t('meta.after')}</h2>
            <ul class="rows">
              {result.checks.map((c) => {
                const f = c.after.flags;
                // Judged by the mode the files were made with, not the one chosen since.
                const clean =
                  result.mode === 'all'
                    ? !f.location && !f.camera && !f.people && !f.dates && !f.serial
                    : !f.location;
                return (
                  <li key={c.name} class="row">
                    <div class="row-main">
                      <span class="name">{c.name}</span>
                      <span class={clean ? 'ok' : 'warn'}>
                        {clean
                          ? result.mode === 'all'
                            ? t('meta.afterClean')
                            : t('meta.afterLocation')
                          : ''}
                      </span>
                      {!clean && <MetaFlags m={c.after} />}
                      {c.report.removed.length > 0 && (
                        <span class="hint">
                          {t('meta.removed', { list: parts(c.report.removed) })}
                        </span>
                      )}
                      {c.report.kept.length > 0 && (
                        <span class="hint">{t('meta.kept', { list: parts(c.report.kept) })}</span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        </>
      )}
    </>
  );
}
