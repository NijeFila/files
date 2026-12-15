import type { ComponentChildren } from 'preact';
import { useEffect, useId, useMemo, useRef, useState } from 'preact/hooks';
import { formatBytes, percentChange, uniqueName } from '../core/bytes';
import { toFileError, type FileError } from '../core/errors';
import { FORMATS, formatInfo, type FormatId } from '../core/formats';
import { inspectFile, type Inspection } from '../core/inspect/sniff';
import { locale, t, type MessageKey } from '../i18n';
import { downloadBlob } from '../runtime/download';
import { call } from '../runtime/pool';
import type { Progress } from '../workers/serve';
import { Icon } from './icons';

let seq = 0;
export const uid = () => `f${++seq}`;

export const size = (n: number) => formatBytes(n, locale());

// ---------- Files ----------

export interface Item {
  id: string;
  file: File;
  /** Path inside a chosen folder, when the file came from one. */
  path: string;
  info: Inspection;
}

export async function inspectAll(files: File[], paths?: Map<File, string>): Promise<Item[]> {
  return Promise.all(
    files.map(async (file) => ({
      id: uid(),
      file,
      path: paths?.get(file) ?? file.name,
      info: await inspectFile(file, file.name),
    })),
  );
}

export function acceptFor(formats: FormatId[]): string {
  return formats.flatMap((f) => [...FORMATS[f].ext.map((e) => `.${e}`), FORMATS[f].mime]).join(',');
}

/** Reads dropped folders recursively (Chromium, Firefox and Safari all support entries). */
async function filesFromDrop(
  dt: DataTransfer,
): Promise<{ files: File[]; paths: Map<File, string> }> {
  const files: File[] = [];
  const paths = new Map<File, string>();
  const entries = [...dt.items]
    .map((i) => i.webkitGetAsEntry?.())
    .filter(Boolean) as FileSystemEntry[];
  if (entries.length === 0) return { files: [...dt.files], paths };
  const walk = async (entry: FileSystemEntry, prefix: string): Promise<void> => {
    if (entry.isFile) {
      const file = await new Promise<File>((res, rej) =>
        (entry as FileSystemFileEntry).file(res, rej),
      );
      files.push(file);
      paths.set(file, prefix + file.name);
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((res, rej) =>
          reader.readEntries(res, rej),
        );
        if (batch.length === 0) break;
        for (const e of batch) await walk(e, `${prefix}${entry.name}/`);
      }
    }
  };
  for (const e of entries) await walk(e, '');
  return { files, paths };
}

export function FilePicker(props: {
  accept?: string;
  multiple: boolean;
  onFiles: (files: File[], paths: Map<File, string>) => void;
  folder?: boolean;
  label?: string;
  hint?: string;
  compact?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const dir = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const take = (list: FileList | null) => {
    if (!list || list.length === 0) return;
    const files = [...list];
    const paths = new Map(files.map((f) => [f, f.webkitRelativePath || f.name]));
    props.onFiles(props.multiple ? files : files.slice(0, 1), paths);
  };
  return (
    <div
      class={`drop${over ? ' over' : ''}${props.compact ? ' compact' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={async (e) => {
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        if (!e.dataTransfer) return;
        const { files, paths } = await filesFromDrop(e.dataTransfer);
        if (files.length) props.onFiles(props.multiple ? files : files.slice(0, 1), paths);
      }}
    >
      <div class="drop-actions">
        <button
          type="button"
          class={props.compact ? 'btn' : 'btn primary'}
          onClick={() => input.current?.click()}
        >
          <Icon name={props.compact ? 'plus' : 'upload'} />
          {props.label ?? t('picker.choose', { n: props.multiple ? 2 : 1 })}
        </button>
        {props.folder && (
          <button type="button" class="btn" onClick={() => dir.current?.click()}>
            <Icon name="folder" />
            {t('picker.folder')}
          </button>
        )}
        <span class="muted">{over ? t('picker.dropping') : (props.hint ?? t('picker.drop'))}</span>
      </div>
      <input
        ref={input}
        type="file"
        hidden
        multiple={props.multiple}
        accept={props.accept}
        onChange={(e) => {
          take(e.currentTarget.files);
          e.currentTarget.value = '';
        }}
      />
      {props.folder && (
        <input
          ref={dir}
          type="file"
          hidden
          {...{ webkitdirectory: true }}
          onChange={(e) => {
            take(e.currentTarget.files);
            e.currentTarget.value = '';
          }}
        />
      )}
    </div>
  );
}

/** Selected inputs with inspection; rejects formats the tool does not take, with a message. */
export function useFiles(accepts: FormatId[] | 'any', initial: File[] = []) {
  const [items, setItems] = useState<Item[]>([]);
  const [rejected, setRejected] = useState<string[]>([]);
  const add = async (files: File[], paths?: Map<File, string>, replace = false) => {
    const inspected = await inspectAll(files, paths);
    const ok: Item[] = [];
    const bad: string[] = [];
    for (const it of inspected) {
      if (accepts === 'any' || (it.info.format && accepts.includes(it.info.format))) ok.push(it);
      else
        bad.push(
          it.info.format
            ? t('file.wrongType', { name: it.file.name, format: formatInfo(it.info.format).label })
            : t('file.unknownType', { name: it.file.name }),
        );
    }
    setRejected(bad);
    setItems((prev) => (replace ? ok : [...prev, ...ok]));
    return ok;
  };
  useEffect(() => {
    if (initial.length) void add(initial);
  }, []);
  const remove = (id: string) => setItems((prev) => prev.filter((i) => i.id !== id));
  const move = (id: string, delta: number) =>
    setItems((prev) => {
      const i = prev.findIndex((x) => x.id === id);
      const j = i + delta;
      if (i < 0 || j < 0 || j >= prev.length) return prev;
      const next = [...prev];
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });
  return { items, setItems, add, remove, move, rejected, clear: () => setItems([]) };
}

export function FileFacts({ item }: { item: Item }) {
  const f = item.info;
  const fmt = f.format ? formatInfo(f.format).label : '?';
  const ext = item.file.name.includes('.') ? item.file.name.split('.').pop() : '';
  // Shown the way the picture is displayed: a phone's portrait photo is stored on its side.
  const turned = (f.facts.orientation ?? 1) >= 5;
  const [w, h] = turned ? [f.facts.height, f.facts.width] : [f.facts.width, f.facts.height];
  return (
    <span class="facts">
      <span>{fmt}</span>
      <span class="num">{size(item.file.size)}</span>
      {w && h ? <span class="num">{`${w} × ${h}`}</span> : null}
      {f.facts.encrypted && <span class="tag warn">{t('file.encrypted')}</span>}
      {f.facts.animated && <span class="tag">{t('file.animated')}</span>}
      {f.extensionMismatch && f.format && (
        <span class="tag">{t('file.mismatch', { ext: ext ?? '', format: fmt })}</span>
      )}
    </span>
  );
}

export function FileRows(props: {
  items: Item[];
  onRemove: (id: string) => void;
  onMove?: (id: string, d: number) => void;
  /** Offers "Remove all" once there are several files. */
  onClear?: () => void;
  extra?: (it: Item) => ComponentChildren;
}) {
  if (props.items.length === 0) return null;
  return (
    <>
      {props.onClear && props.items.length > 1 && <ClearAll onClear={props.onClear} />}
      <ul class="rows" aria-live="polite">
        {props.items.map((it, i) => (
          <li key={it.id} class="row">
            <div class="row-main">
              <span class="name" title={it.path}>
                {it.path}
              </span>
              <FileFacts item={it} />
              {props.extra?.(it)}
            </div>
            <div class="row-actions">
              {props.onMove && (
                <>
                  <button
                    type="button"
                    class="icon-btn"
                    disabled={i === 0}
                    onClick={() => props.onMove!(it.id, -1)}
                    aria-label={t('file.up', { name: it.file.name })}
                  >
                    <Icon name="up" />
                  </button>
                  <button
                    type="button"
                    class="icon-btn"
                    disabled={i === props.items.length - 1}
                    onClick={() => props.onMove!(it.id, 1)}
                    aria-label={t('file.down', { name: it.file.name })}
                  >
                    <Icon name="down" />
                  </button>
                </>
              )}
              <button
                type="button"
                class="icon-btn"
                onClick={() => props.onRemove(it.id)}
                aria-label={t('file.remove', { name: it.file.name })}
              >
                <Icon name="x" />
              </button>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

export function ClearAll({ onClear }: { onClear: () => void }) {
  return (
    <div class="rows-head">
      <button type="button" class="btn small" onClick={onClear}>
        <Icon name="trash" size={16} />
        {t('file.clear')}
      </button>
    </div>
  );
}

export function Rejected({ list }: { list: string[] }) {
  if (list.length === 0) return null;
  return (
    <Notice kind="warn">
      {list.map((m) => (
        <div key={m}>{m}</div>
      ))}
    </Notice>
  );
}

// ---------- Jobs ----------

export type JobState<T> =
  | { status: 'idle' }
  | { status: 'running'; progress?: Progress }
  | { status: 'done'; result: T }
  | { status: 'error'; error: FileError }
  | { status: 'cancelled' };

export interface JobCtx {
  signal: AbortSignal;
  progress: (p: Progress) => void;
}

export function useJob<T>() {
  const [state, setState] = useState<JobState<T>>({ status: 'idle' });
  const ctrl = useRef<AbortController | null>(null);
  useEffect(() => () => ctrl.current?.abort(), []);
  const run = async (fn: (ctx: JobCtx) => Promise<T>) => {
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    setState({ status: 'running' });
    try {
      const result = await fn({
        signal: c.signal,
        progress: (progress) => !c.signal.aborted && setState({ status: 'running', progress }),
      });
      if (!c.signal.aborted) setState({ status: 'done', result });
    } catch (e) {
      const err = toFileError(e);
      if (c.signal.aborted || err.code === 'cancelled') setState({ status: 'cancelled' });
      else {
        if (err.code === 'unexpected') console.error(e);
        setState({ status: 'error', error: err });
      }
    }
  };
  return {
    state,
    run,
    cancel: () => ctrl.current?.abort(),
    reset: () => setState({ status: 'idle' }),
    busy: state.status === 'running',
  };
}

export function JobStatus<T>({ job }: { job: ReturnType<typeof useJob<T>> }) {
  const s = job.state;
  if (s.status === 'running') {
    const p = s.progress;
    const pct = p && p.total > 0 ? Math.round((p.done / p.total) * 100) : undefined;
    return (
      <div class="status" role="status" aria-live="polite">
        <div class="status-line">
          <span>
            {p?.label
              ? t(p.label as MessageKey, { ...p.params, n: p.done + 1, total: p.total })
              : t('job.working')}
          </span>
          {pct !== undefined && <span class="num">{pct}%</span>}
        </div>
        <progress max={100} value={pct} aria-label={t('job.working')} />
        <button type="button" class="btn small" onClick={job.cancel}>
          {t('job.cancel')}
        </button>
      </div>
    );
  }
  if (s.status === 'error') return <ErrorNote error={s.error} />;
  if (s.status === 'cancelled')
    return (
      <p class="muted" role="status">
        {t('job.cancelled')}
      </p>
    );
  return null;
}

export function ErrorNote({ error }: { error: FileError }) {
  const params = { detail: '', line: '?', column: '?', ...error.params } as Record<
    string,
    string | number
  >;
  if (typeof params.limit === 'number' && params.limit > 1e5) params.limit = size(params.limit);
  return (
    <Notice kind="error">
      <span>{t(`error.${error.code}` as MessageKey, params).trim()}</span>
    </Notice>
  );
}

export function Notice({
  kind = 'info',
  children,
}: {
  kind?: 'info' | 'warn' | 'error';
  children: ComponentChildren;
}) {
  return (
    <div class={`notice ${kind}`} role={kind === 'error' ? 'alert' : undefined}>
      <Icon name={kind === 'info' ? 'info' : 'alert'} />
      <div>{children}</div>
    </div>
  );
}

// ---------- Results ----------

export interface Output {
  name: string;
  blob: Blob;
  /** Size of the input this output replaces, for the measured change. */
  before?: number;
  detail?: string;
  note?: string;
}

export function useObjectUrl(blob: Blob | null | undefined): string | undefined {
  const url = useMemo(() => (blob ? URL.createObjectURL(blob) : undefined), [blob]);
  useEffect(() => () => url && URL.revokeObjectURL(url), [url]);
  return url;
}

function Change({ before, after }: { before?: number; after: number }) {
  if (!before) return null;
  const pct = percentChange(before, after);
  if (Math.abs(pct) < 0.5) return <span class="change">{t('result.same')}</span>;
  const v = Math.abs(pct).toLocaleString(locale(), {
    maximumFractionDigits: Math.abs(pct) < 10 ? 1 : 0,
  });
  return (
    <span class={`change ${pct < 0 ? 'good' : 'bad'}`}>
      {pct < 0 ? t('result.smaller', { pct: v }) : t('result.larger', { pct: v })}
    </span>
  );
}

function Thumb({ blob }: { blob: Blob }) {
  const url = useObjectUrl(blob);
  return url ? <img class="thumb" src={url} alt="" loading="lazy" decoding="async" /> : null;
}

const PREVIEWABLE = /^image\/(jpeg|png|webp|avif|gif|x-icon)$/;

export async function zipOutputs(outputs: Output[], name: string): Promise<void> {
  const taken = new Set<string>();
  const files = outputs.map((o) => ({ path: uniqueName(o.name, taken), data: o.blob }));
  const zip = await call<Blob>('archive', 'create', { files, level: 6 });
  downloadBlob(zip, name);
}

export function Outputs({
  outputs,
  zipName = 'files.zip',
  title,
}: {
  outputs: Output[];
  zipName?: string;
  title?: string;
}) {
  const [zipping, setZipping] = useState(false);
  const headingId = useId();
  if (outputs.length === 0) return null;
  const totalBefore = outputs.reduce((n, o) => n + (o.before ?? 0), 0);
  const totalAfter = outputs.reduce((n, o) => n + o.blob.size, 0);
  return (
    <section class="results" aria-labelledby={headingId}>
      <div class="results-head">
        <h2 id={headingId}>{title ?? t('result.title', { n: outputs.length })}</h2>
        {outputs.length > 1 && (
          <button
            type="button"
            class="btn"
            disabled={zipping}
            onClick={async () => {
              setZipping(true);
              try {
                await zipOutputs(outputs, zipName);
              } finally {
                setZipping(false);
              }
            }}
          >
            <Icon name="download" />
            {t('result.downloadAll')}
          </button>
        )}
      </div>
      <ul class="rows">
        {outputs.map((o, i) => (
          <li class="row" key={`${o.name}-${i}`}>
            {PREVIEWABLE.test(o.blob.type) && <Thumb blob={o.blob} />}
            <div class="row-main">
              <span class="name">{o.name}</span>
              <span class="facts">
                <span class="num" title={`${o.blob.size} B`}>
                  {o.before ? `${size(o.before)} → ${size(o.blob.size)}` : size(o.blob.size)}
                </span>
                <Change before={o.before} after={o.blob.size} />
                {o.detail && <span class="num">{o.detail}</span>}
              </span>
              {o.note && <span class="hint">{o.note}</span>}
            </div>
            <div class="row-actions">
              <button
                type="button"
                class="btn primary small"
                onClick={() => downloadBlob(o.blob, o.name)}
              >
                <Icon name="download" />
                {t('result.download')}
              </button>
            </div>
          </li>
        ))}
      </ul>
      {outputs.length > 1 && totalBefore > 0 && (
        <p class="total num">
          {t('result.total', { before: size(totalBefore), after: size(totalAfter) })}{' '}
          <Change before={totalBefore} after={totalAfter} />
        </p>
      )}
      <p class="hint">{t('result.local')}</p>
    </section>
  );
}

// ---------- Form controls ----------

export function Field(props: {
  label: string;
  hint?: string;
  children: ComponentChildren;
  id?: string;
}) {
  return (
    <div class="field">
      <label for={props.id}>{props.label}</label>
      {props.children}
      {props.hint && <p class="hint">{props.hint}</p>}
    </div>
  );
}

export function Choice<V extends string | number>(props: {
  label: string;
  value: V;
  options: { value: V; label: string; desc?: string; disabled?: boolean }[];
  onChange: (v: V) => void;
  columns?: boolean;
}) {
  const name = useMemo(uid, []);
  return (
    <fieldset class={`choice${props.columns ? ' cols' : ''}`}>
      <legend>{props.label}</legend>
      {props.options.map((o) => (
        <label
          key={String(o.value)}
          class={`opt${o.value === props.value ? ' on' : ''}${o.disabled ? ' off' : ''}`}
        >
          <input
            type="radio"
            name={name}
            checked={o.value === props.value}
            disabled={o.disabled}
            onChange={() => props.onChange(o.value)}
          />
          <span>
            <span class="opt-label">{o.label}</span>
            {o.desc && <span class="hint">{o.desc}</span>}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

export function Check(props: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  hint?: string;
  disabled?: boolean;
}) {
  return (
    <label class="check">
      <input
        type="checkbox"
        checked={props.checked}
        disabled={props.disabled}
        onChange={(e) => props.onChange(e.currentTarget.checked)}
      />
      <span>
        {props.label}
        {props.hint && <span class="hint">{props.hint}</span>}
      </span>
    </label>
  );
}

export function NumberInput(props: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (v: number) => void;
  suffix?: string;
  hint?: string;
}) {
  const id = useMemo(uid, []);
  return (
    <Field label={props.label} id={id} hint={props.hint}>
      <span class="with-suffix">
        <input
          id={id}
          type="number"
          inputMode="numeric"
          value={Number.isFinite(props.value) ? props.value : ''}
          min={props.min}
          max={props.max}
          step={props.step ?? 1}
          onInput={(e) => {
            // An emptied field is someone about to type a new number, not a zero.
            const raw = e.currentTarget.value;
            const v = Number(raw);
            if (raw.trim() !== '' && Number.isFinite(v)) props.onChange(v);
          }}
          onBlur={(e) => {
            if (e.currentTarget.value.trim() === '') e.currentTarget.value = String(props.value);
          }}
        />
        {props.suffix && <span class="suffix">{props.suffix}</span>}
      </span>
    </Field>
  );
}

export function Slider(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
  hint?: string;
}) {
  const id = useMemo(uid, []);
  return (
    <div class="field">
      <label for={id} class="split-label">
        <span>{props.label}</span>
        <output class="num" for={id}>
          {props.format ? props.format(props.value) : props.value}
        </output>
      </label>
      <input
        id={id}
        type="range"
        min={props.min}
        max={props.max}
        step={props.step ?? 1}
        value={props.value}
        onInput={(e) => props.onChange(Number(e.currentTarget.value))}
      />
      {props.hint && <p class="hint">{props.hint}</p>}
    </div>
  );
}

export function Select<V extends string>(props: {
  label: string;
  value: V;
  options: { value: V; label: string }[];
  onChange: (v: V) => void;
  hint?: string;
}) {
  const id = useMemo(uid, []);
  return (
    <Field label={props.label} id={id} hint={props.hint}>
      <select
        id={id}
        value={props.value}
        onChange={(e) => props.onChange(e.currentTarget.value as V)}
      >
        {props.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </Field>
  );
}

export function TextInput(props: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  hint?: string;
  type?: string;
  placeholder?: string;
  autocomplete?: string;
  invalid?: boolean;
}) {
  const id = useMemo(uid, []);
  return (
    <Field label={props.label} id={id} hint={props.hint}>
      <input
        id={id}
        type={(props.type ?? 'text') as 'text'}
        value={props.value}
        placeholder={props.placeholder}
        autoComplete={props.autocomplete ?? 'off'}
        aria-invalid={props.invalid || undefined}
        spellcheck={false}
        onInput={(e) => props.onChange(e.currentTarget.value)}
      />
    </Field>
  );
}

export function RunButton(props: {
  label: string;
  disabled?: boolean;
  busy?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      class="btn primary run"
      disabled={props.disabled || props.busy}
      onClick={props.onClick}
    >
      {props.busy ? t('job.working') : props.label}
    </button>
  );
}

/** Two-pane tool layout: work area left, settings and action right (stacked on phones). */
export function Workspace({ main, side }: { main: ComponentChildren; side: ComponentChildren }) {
  return (
    <div class="workspace">
      <div class="work">{main}</div>
      <aside class="panel">{side}</aside>
    </div>
  );
}

export function blobOf(bytes: Uint8Array, type: string): Blob {
  return new Blob([bytes as BlobPart], { type });
}
