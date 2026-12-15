import { FileError, toFileError } from '../core/errors';
import type { Progress } from '../workers/serve';

export type WorkerKind = 'pdf' | 'image' | 'archive' | 'data' | 'media';

// Each worker is its own bundle, loaded only when a tool first needs it.
const factories: Record<WorkerKind, () => Worker> = {
  pdf: () =>
    new Worker(new URL('../workers/pdf.worker.ts', import.meta.url), {
      type: 'module',
      name: 'files-pdf',
    }),
  image: () =>
    new Worker(new URL('../workers/image.worker.ts', import.meta.url), {
      type: 'module',
      name: 'files-image',
    }),
  archive: () =>
    new Worker(new URL('../workers/archive.worker.ts', import.meta.url), {
      type: 'module',
      name: 'files-archive',
    }),
  data: () =>
    new Worker(new URL('../workers/data.worker.ts', import.meta.url), {
      type: 'module',
      name: 'files-data',
    }),
  media: () =>
    new Worker(new URL('../workers/media.worker.ts', import.meta.url), {
      type: 'module',
      name: 'files-media',
    }),
};

interface Pending {
  resolve(v: unknown): void;
  reject(e: unknown): void;
  onProgress?: (p: Progress) => void;
}

interface Slot {
  worker: Worker;
  pending: Map<number, Pending>;
  idleTimer?: ReturnType<typeof setTimeout>;
}

/** Workers are terminated after this long without work, which releases their WASM memory. */
let idleMs = 20_000;
const slots = new Map<WorkerKind, Slot>();
let nextId = 1;

export function setIdleTimeout(ms: number): void {
  idleMs = ms;
}

export function liveWorkers(): WorkerKind[] {
  return [...slots.keys()];
}

function slotFor(kind: WorkerKind): Slot {
  const existing = slots.get(kind);
  if (existing) {
    clearTimeout(existing.idleTimer);
    return existing;
  }
  const worker = factories[kind]();
  const s: Slot = { worker, pending: new Map() };
  worker.addEventListener('message', (ev: MessageEvent) => {
    const msg = ev.data as { id: number; progress?: Progress; result?: unknown; error?: unknown };
    const p = s.pending.get(msg.id);
    if (!p) return;
    if (msg.progress) {
      p.onProgress?.(msg.progress);
      return;
    }
    s.pending.delete(msg.id);
    if (msg.error) p.reject(toFileError(msg.error));
    else p.resolve(msg.result);
    scheduleIdle(kind, s);
  });
  worker.addEventListener('error', (ev) => {
    ev.preventDefault();
    kill(kind, new FileError('unexpected', { detail: ev.message || 'worker failed to start' }));
  });
  slots.set(kind, s);
  return s;
}

function scheduleIdle(kind: WorkerKind, s: Slot): void {
  if (s.pending.size > 0) return;
  clearTimeout(s.idleTimer);
  s.idleTimer = setTimeout(() => {
    if (s.pending.size === 0 && slots.get(kind) === s) kill(kind);
  }, idleMs);
}

/** Terminating is the only reliable way to stop WASM mid-computation and free its memory. */
export function kill(kind: WorkerKind, reason: unknown = new FileError('cancelled')): void {
  const s = slots.get(kind);
  if (!s) return;
  slots.delete(kind);
  clearTimeout(s.idleTimer);
  s.worker.terminate();
  for (const p of s.pending.values()) p.reject(reason);
  s.pending.clear();
}

export interface CallOptions {
  signal?: AbortSignal;
  onProgress?: (p: Progress) => void;
  transfer?: Transferable[];
}

export function call<T>(
  kind: WorkerKind,
  method: string,
  args: unknown,
  opts: CallOptions = {},
): Promise<T> {
  if (opts.signal?.aborted) return Promise.reject(new FileError('cancelled'));
  const s = slotFor(kind);
  const id = nextId++;
  // The listener goes when the call settles: aborting a job that has already finished (which
  // happens when it is run again, or its view closes) must not stop other calls in that worker.
  const abort = () => kill(kind);
  const detach = () => opts.signal?.removeEventListener('abort', abort);
  return new Promise<T>((resolve, reject) => {
    s.pending.set(id, {
      resolve: (v) => (detach(), resolve(v as T)),
      reject: (e) => (detach(), reject(e)),
      onProgress: opts.onProgress,
    });
    opts.signal?.addEventListener('abort', abort, { once: true });
    s.worker.postMessage({ id, method, args }, { transfer: opts.transfer ?? [] });
  });
}
