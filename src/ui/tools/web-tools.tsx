import { useRef, useState } from 'preact/hooks';
import { baseName } from '../../core/bytes';
import { FileError } from '../../core/errors';
import { coverCrop } from '../../core/image/geometry';
import {
  faviconHtml,
  manifestJson,
  ogHtml,
  pictureHtml,
  slug,
  type Variant,
} from '../../core/web/snippets';
import type { EncodeOptions, OutputFormat } from '../../engines/image';
import { t } from '../../i18n';
import { call } from '../../runtime/pool';
import type { ToolDef } from '../../registry/tools';
import {
  acceptFor,
  blobOf,
  Check,
  Choice,
  FilePicker,
  FileRows,
  JobStatus,
  Notice,
  Outputs,
  Rejected,
  RunButton,
  Slider,
  TextInput,
  useFiles,
  useJob,
  Workspace,
  type Item,
  type Output,
} from '../components';
import { Icon } from '../icons';
import { AnimatedAck, RASTER, source, usePreview } from './image-tools';

type Props = { tool: ToolDef; initial: File[] };

interface VariantOut {
  id: string;
  bytes: Uint8Array;
  mime: string;
  ext: string;
  width: number;
  height: number;
}

function Snippet({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  const pre = useRef<HTMLPreElement>(null);
  return (
    <div class="snippet">
      <div class="snippet-head">
        <span>{t('web.snippet')}</span>
        <button
          type="button"
          class="btn small"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(code);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            } catch {
              // The clipboard can be refused (permissions, an embedding page): select the text
              // so it can be copied by hand instead.
              if (pre.current) getSelection()?.selectAllChildren(pre.current);
            }
          }}
        >
          <Icon name={copied ? 'check' : 'copy'} size={16} />
          {copied ? t('ocr.copied') : t('web.copy')}
        </button>
      </div>
      <pre ref={pre}>
        <code>{code}</code>
      </pre>
    </div>
  );
}

// ---------- Responsive images (website workflow) ----------

const WIDTHS = [320, 480, 640, 768, 1024, 1280, 1536, 1920, 2560];

export function WebImages({ initial }: Props) {
  const files = useFiles(RASTER, initial);
  const [widths, setWidths] = useState<Set<number>>(new Set([480, 768, 1280, 1920]));
  const [formats, setFormats] = useState<Set<OutputFormat>>(new Set(['avif', 'webp', 'jpeg']));
  const [quality, setQuality] = useState(70);
  const [sizes, setSizes] = useState('100vw');
  const [alt, setAlt] = useState('');
  const [ack, setAck] = useState(false);
  const job = useJob<{ outputs: Output[]; html: string }>();
  const needsAck = files.items.some((i) => i.info.facts.animated) && !ack;
  const toggle = <T,>(set: Set<T>, v: T, on: boolean) => {
    const n = new Set(set);
    if (on) n.add(v);
    else n.delete(v);
    return n;
  };
  const run = () =>
    job.run(async ({ signal, progress }) => {
      const zipFiles: { path: string; data: Blob }[] = [];
      const htmlParts: string[] = [];
      for (const [i, it] of files.items.entries()) {
        progress({ done: i, total: files.items.length, label: 'progress.file' });
        const name = slug(baseName(it.file.name));
        const ws = [...widths].sort((a, b) => a - b);
        const fmts = [...formats];
        // JPEG is the fallback for browsers without AVIF/WebP; images with transparency get PNG.
        const items = ws.flatMap((w) =>
          fmts.map((f) => ({
            id: `${w}-${f}`,
            size: { mode: 'fit' as const, width: w, noUpscale: true },
            enc: {
              format: f,
              quality: f === 'avif' ? Math.max(20, quality - 15) : quality,
              optimize: f === 'png',
            } as EncodeOptions,
          })),
        );
        const r = await call<{
          outputs: VariantOut[];
          width: number;
          height: number;
          hasAlpha: boolean;
        }>('image', 'variants', { src: source(it), items, background: '#ffffff' }, { signal });
        // Widths above the original collapse to the original size; keep one file per real width.
        const seen = new Set<string>();
        const variants: Variant[] = [];
        for (const o of r.outputs) {
          const fmt = o.id.split('-')[1] as OutputFormat;
          const realFmt = fmt === 'jpeg' && r.hasAlpha ? 'png' : fmt;
          const k = `${o.width}-${realFmt}`;
          if (seen.has(k)) continue;
          seen.add(k);
          let bytes = o.bytes;
          let ext = o.ext;
          if (fmt === 'jpeg' && r.hasAlpha) {
            const png = await call<{ outputs: VariantOut[] }>(
              'image',
              'variants',
              {
                src: source(it),
                items: [
                  {
                    id: 'p',
                    size: { mode: 'fit', width: o.width, noUpscale: true },
                    enc: { format: 'png', quality: 100, optimize: true },
                  },
                ],
                background: '#ffffff',
              },
              { signal },
            );
            bytes = png.outputs[0]!.bytes;
            ext = 'png';
          }
          const path = `images/${name}/${name}-${o.width}.${ext}`;
          zipFiles.push({ path, data: blobOf(bytes, `image/${realFmt}`) });
          variants.push({ path, width: o.width, height: o.height, format: realFmt });
        }
        htmlParts.push(pictureHtml(variants, sizes, alt || baseName(it.file.name)));
      }
      const html = htmlParts.join('\n\n');
      zipFiles.push({
        path: 'images/snippet.html',
        data: new Blob([html + '\n'], { type: 'text/html' }),
      });
      const zip = await call<Blob>('archive', 'create', { files: zipFiles, level: 0 }, { signal });
      const before = files.items.reduce((n, i) => n + i.file.size, 0);
      return {
        outputs: [
          {
            name: 'website-images.zip',
            blob: zip,
            before,
            detail: `${zipFiles.length - 1} · ${t('web.formats')}: ${[...formats].join(', ').toUpperCase()}`,
          },
        ],
        html,
      };
    });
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
              compact={files.items.length > 0}
              label={files.items.length ? t('picker.add') : undefined}
            />
            <Rejected list={files.rejected} />
            <FileRows items={files.items} onRemove={files.remove} onClear={files.clear} />
            <AnimatedAck
              items={files.items}
              target={(['avif', 'webp', 'jpeg'] as const)
                .filter((f) => formats.has(f))
                .map((f) => (f === 'jpeg' ? 'JPEG' : f === 'webp' ? 'WebP' : 'AVIF'))
                .join(', ')}
              ack={ack}
              setAck={setAck}
            />
          </>
        }
        side={
          <>
            <fieldset class="choice cols">
              <legend>{t('web.widths')}</legend>
              {WIDTHS.map((w) => (
                <Check
                  key={w}
                  label={`${w} px`}
                  checked={widths.has(w)}
                  onChange={(on) => setWidths(toggle(widths, w, on))}
                />
              ))}
              <p class="hint">{t('web.skipped')}</p>
            </fieldset>
            <fieldset class="choice">
              <legend>{t('web.formats')}</legend>
              {(['avif', 'webp', 'jpeg'] as const).map((f) => (
                <Check
                  key={f}
                  label={f === 'jpeg' ? 'JPEG (PNG)' : f.toUpperCase()}
                  checked={formats.has(f)}
                  onChange={(on) => setFormats(toggle(formats, f, on))}
                />
              ))}
            </fieldset>
            <Slider
              label={t('opt.quality')}
              value={quality}
              min={30}
              max={95}
              onChange={setQuality}
              hint={t('opt.qualityHint')}
            />
            <TextInput
              label={t('web.sizes')}
              value={sizes}
              onChange={setSizes}
              hint={t('web.sizesHint')}
            />
            <TextInput label={t('web.alt')} value={alt} onChange={setAlt} />
            {formats.has('avif') && <p class="hint">{t('img.avifNote')}</p>}
            <RunButton
              label={t('web.run', { n: Math.max(1, files.items.length) })}
              disabled={
                files.items.length === 0 || widths.size === 0 || formats.size === 0 || needsAck
              }
              busy={job.busy}
              onClick={run}
            />
            <JobStatus job={job} />
          </>
        }
      />
      {done && (
        <>
          <Outputs outputs={done.outputs} />
          <Snippet code={done.html} />
        </>
      )}
    </>
  );
}

// ---------- Favicon ----------

/** SVG is rasterised by the browser as an image: no scripts, no external loads, no DOM access. */
async function rasterizeSvg(file: File, side = 1024): Promise<Blob> {
  const url = URL.createObjectURL(file.slice(0, file.size, 'image/svg+xml'));
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    const w = img.naturalWidth || side;
    const h = img.naturalHeight || side;
    const s = side / Math.max(w, h);
    const c = document.createElement('canvas');
    c.width = Math.round(w * s);
    c.height = Math.round(h * s);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
    if (!blob) throw new FileError('decodeFailed');
    return blob;
  } catch (e) {
    if (e instanceof FileError) throw e;
    throw new FileError('decodeFailed');
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function iconSource(it: Item) {
  if (it.info.format !== 'svg') return source(it);
  const png = await rasterizeSvg(it.file);
  return { file: png, format: 'png' as const };
}

export function WebFavicon({ initial }: Props) {
  const files = useFiles([...RASTER, 'svg'], initial);
  const item = files.items[0];
  const [name, setName] = useState('');
  const [short, setShort] = useState('');
  const [theme, setTheme] = useState('#1d5b45');
  const [bg, setBg] = useState('#ffffff');
  const [transparent, setTransparent] = useState(true);
  const [padding, setPadding] = useState(0);
  const [ack, setAck] = useState(false);
  const job = useJob<{ outputs: Output[]; html: string; zip: Output }>();
  const run = () =>
    job.run(async ({ signal }) => {
      if (!item) return { outputs: [], html: '', zip: { name: '', blob: new Blob() } };
      const src = await iconSource(item);
      const pad = padding / 100;
      const png: EncodeOptions = { format: 'png', quality: 100, optimize: true };
      const opaque = (id: string, side: number, p: number) => ({
        id,
        size: { mode: 'fit' as const, width: side, height: side, noUpscale: false },
        enc: png,
        pad: p,
        bg,
      });
      const maybe = (id: string, side: number) => ({
        id,
        size: { mode: 'fit' as const, width: side, height: side, noUpscale: false },
        enc: png,
        pad: Math.max(pad, 0.0001),
        bg: transparent ? undefined : bg,
      });
      const items = [
        maybe('16', 16),
        maybe('32', 32),
        maybe('48', 48),
        maybe('192', 192),
        maybe('512', 512),
        opaque('apple', 180, Math.max(pad, 0.06)),
        opaque('maskable', 512, Math.max(pad, 0.12)),
      ];
      const r = await call<{ outputs: VariantOut[] }>(
        'image',
        'variants',
        { src, items, background: bg },
        { signal },
      );
      const get = (id: string) => r.outputs.find((o) => o.id === id)!;
      const ico = await call<Uint8Array>(
        'image',
        'ico',
        { pngs: ['16', '32', '48'].map((id) => ({ size: Number(id), png: get(id).bytes })) },
        { signal },
      );
      const files: { path: string; data: Blob }[] = [
        { path: 'favicon.ico', data: blobOf(ico, 'image/x-icon') },
        { path: 'apple-touch-icon.png', data: blobOf(get('apple').bytes, 'image/png') },
        { path: 'icon-192.png', data: blobOf(get('192').bytes, 'image/png') },
        { path: 'icon-512.png', data: blobOf(get('512').bytes, 'image/png') },
        { path: 'icon-maskable-512.png', data: blobOf(get('maskable').bytes, 'image/png') },
      ];
      const hasSvg = item.info.format === 'svg';
      if (hasSvg) files.push({ path: 'icon.svg', data: item.file });
      const appName = name.trim() || baseName(item.file.name);
      const manifest = manifestJson({
        name: appName,
        shortName: short.trim() || appName.slice(0, 12),
        theme,
        background: bg,
      });
      files.push({
        path: 'manifest.webmanifest',
        data: new Blob([manifest], { type: 'application/manifest+json' }),
      });
      const html = faviconHtml({ svg: hasSvg, theme });
      files.push({ path: 'snippet.html', data: new Blob([html + '\n'], { type: 'text/html' }) });
      const zip = await call<Blob>('archive', 'create', { files, level: 6 }, { signal });
      return {
        outputs: files.map((f) => ({ name: f.path, blob: f.data })),
        html,
        zip: { name: 'icons.zip', blob: zip },
      };
    });
  const done = job.state.status === 'done' ? job.state.result : null;
  return (
    <>
      <Workspace
        main={
          <>
            {!item ? (
              <FilePicker
                accept={acceptFor([...RASTER, 'svg'])}
                multiple={false}
                onFiles={(f) => files.add(f, undefined, true)}
              />
            ) : (
              <FileRows items={files.items} onRemove={files.remove} />
            )}
            <Rejected list={files.rejected} />
            {item?.info.format === 'svg' && <Notice>{t('fav.svgNote')}</Notice>}
            <AnimatedAck items={files.items} target="PNG" ack={ack} setAck={setAck} />
          </>
        }
        side={
          <>
            <TextInput
              label={t('fav.appName')}
              value={name}
              onChange={setName}
              placeholder={item ? baseName(item.file.name) : ''}
            />
            <TextInput label={t('fav.shortName')} value={short} onChange={setShort} />
            <label class="color">
              <input type="color" value={theme} onInput={(e) => setTheme(e.currentTarget.value)} />
              {t('fav.theme')}
            </label>
            <label class="color">
              <input type="color" value={bg} onInput={(e) => setBg(e.currentTarget.value)} />
              {t('fav.bg')}
            </label>
            <Check label={t('fav.transparent')} checked={transparent} onChange={setTransparent} />
            <Slider
              label={t('fav.padding')}
              value={padding}
              min={0}
              max={25}
              onChange={setPadding}
              format={(v) => `${v}%`}
            />
            <p class="hint">{t('fav.appleNote')}</p>
            <RunButton
              label={t('fav.run')}
              disabled={!item || (item.info.facts.animated && !ack)}
              busy={job.busy}
              onClick={run}
            />
            <JobStatus job={job} />
          </>
        }
      />
      {done && (
        <>
          <Outputs outputs={[done.zip]} />
          <details class="file-set">
            <summary>{t('fav.list')}</summary>
            <Outputs outputs={done.outputs} zipName="icons.zip" title={t('fav.list')} />
          </details>
          <p class="prose hint">{t('fav.root')}</p>
          <Snippet code={done.html} />
        </>
      )}
    </>
  );
}

// ---------- Social preview image ----------

export function WebOgImage({ initial }: Props) {
  const files = useFiles(RASTER, initial);
  const item = files.items[0];
  const { preview } = usePreview(item, 600);
  const [fit, setFit] = useState<'cover' | 'contain'>('cover');
  const [focus, setFocus] = useState(0.5);
  const [bg, setBg] = useState('#ffffff');
  const [format, setFormat] = useState<'jpeg' | 'png'>('jpeg');
  const [url, setUrl] = useState('https://example.com/og-image.jpg');
  const [ack, setAck] = useState(false);
  const job = useJob<{ outputs: Output[]; html: string }>();
  const run = () =>
    job.run(async ({ signal }) => {
      if (!item || !preview) return { outputs: [], html: '' };
      const W = 1200;
      const H = 630;
      const enc: EncodeOptions = { format, quality: 85, optimize: true };
      const items =
        fit === 'cover'
          ? [
              {
                id: 'og',
                crop: coverCrop(preview.width, preview.height, W, H, 0.5, focus),
                size: { mode: 'exact' as const, width: W, height: H, noUpscale: false },
                enc,
              },
            ]
          : [
              {
                id: 'og',
                size: { mode: 'fit' as const, width: W, height: H, noUpscale: false },
                enc: { format: 'png' as const, quality: 100 },
              },
            ];
      const r = await call<{ outputs: VariantOut[] }>(
        'image',
        'variants',
        { src: source(item), items, background: bg },
        { signal },
      );
      let out = r.outputs[0]!;
      if (fit === 'contain') {
        // Letterbox on a 1200x630 canvas in the page, then encode in the worker.
        const img = await createImageBitmap(blobOf(out.bytes, out.mime));
        const c = new OffscreenCanvas(W, H);
        const ctx = c.getContext('2d')!;
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, W, H);
        ctx.drawImage(img, Math.round((W - img.width) / 2), Math.round((H - img.height) / 2));
        img.close();
        const bitmap = c.transferToImageBitmap();
        out = {
          ...(await call<VariantOut>(
            'image',
            'encodeBitmap',
            { bitmap, enc, background: bg },
            { signal, transfer: [bitmap] },
          )),
          id: 'og',
        };
      }
      const name = `og-image.${out.ext}`;
      return {
        outputs: [
          {
            name,
            blob: blobOf(out.bytes, out.mime),
            before: item.file.size,
            detail: `${W} × ${H}`,
          },
        ],
        html: ogHtml(url.trim() || name, W, H),
      };
    });
  const done = job.state.status === 'done' ? job.state.result : null;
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
            <AnimatedAck
              items={files.items}
              target={format === 'png' ? 'PNG' : 'JPEG'}
              ack={ack}
              setAck={setAck}
            />
            {preview && fit === 'cover' && (
              <div
                class="og-frame"
                style={{
                  backgroundImage: `url(${preview.url})`,
                  backgroundPosition: `50% ${focus * 100}%`,
                }}
                role="img"
                aria-label={t('result.preview')}
              />
            )}
          </>
        }
        side={
          <>
            <Choice<'cover' | 'contain'>
              label={t('og.fit')}
              value={fit}
              onChange={setFit}
              options={[
                { value: 'cover', label: t('og.fitCover') },
                { value: 'contain', label: t('og.fitContain') },
              ]}
            />
            {fit === 'cover' ? (
              <Choice<number>
                label={t('og.focus')}
                value={focus}
                onChange={setFocus}
                options={[
                  { value: 0, label: t('og.focusTop') },
                  { value: 0.5, label: t('og.focusCenter') },
                  { value: 1, label: t('og.focusBottom') },
                ]}
              />
            ) : (
              <label class="color">
                <input type="color" value={bg} onInput={(e) => setBg(e.currentTarget.value)} />
                {t('fav.bg')}
              </label>
            )}
            <Choice<'jpeg' | 'png'>
              label={t('opt.format')}
              value={format}
              onChange={setFormat}
              options={[
                { value: 'jpeg', label: 'JPEG' },
                { value: 'png', label: 'PNG' },
              ]}
            />
            <TextInput label={t('og.url')} value={url} onChange={setUrl} />
            <RunButton
              label={t('og.run')}
              disabled={!preview || (item?.info.facts.animated && !ack)}
              busy={job.busy}
              onClick={run}
            />
            <JobStatus job={job} />
          </>
        }
      />
      {done && (
        <>
          <Outputs outputs={done.outputs} />
          <Snippet code={done.html} />
        </>
      )}
    </>
  );
}
