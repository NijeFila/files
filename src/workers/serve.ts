import { toFileError } from '../core/errors';

export interface Progress {
  done: number;
  total: number;
  /** i18n key with optional params, e.g. `progress.page` {n}. */
  label?: string;
  params?: Record<string, string | number>;
}

export interface Ctx {
  progress(p: Progress): void;
}

type Handler = (args: never, ctx: Ctx) => Promise<unknown>;

/** Marks buffers to move to the main thread instead of copying them. */
export class Transfer<T> {
  constructor(
    readonly value: T,
    readonly list: Transferable[],
  ) {}
}

export function transfer<T>(value: T, list: Transferable[]): Transfer<T> {
  return new Transfer(value, list);
}

/**
 * Worker side of the RPC. Calls run one after another: engines hold large buffers, and running
 * two at once in the same worker only doubles peak memory.
 */
export function serve(handlers: Record<string, Handler>): void {
  let chain: Promise<void> = Promise.resolve();
  self.addEventListener('message', (ev: MessageEvent) => {
    const { id, method, args } = ev.data as { id: number; method: string; args: unknown };
    chain = chain.then(async () => {
      const handler = handlers[method];
      try {
        if (!handler) throw new Error(`unknown method ${method}`);
        const ctx: Ctx = { progress: (p) => self.postMessage({ id, progress: p }) };
        const out = await handler(args as never, ctx);
        if (out instanceof Transfer)
          self.postMessage({ id, result: out.value }, { transfer: out.list });
        else self.postMessage({ id, result: out });
      } catch (e) {
        const err = toFileError(e);
        if (err.code === 'unexpected') console.error(e);
        self.postMessage({
          id,
          error: { name: 'FileError', code: err.code, params: err.params, message: err.message },
        });
      }
    });
  });
}
