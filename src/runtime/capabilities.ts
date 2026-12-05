import type { Capability } from '../registry/tools';

let cached: Record<Capability, boolean> | null = null;

function moduleWorkers(): boolean {
  // Feature test from the HTML spec discussion: reading `type` means module workers are known.
  let supported = false;
  try {
    const opts = {
      get type() {
        supported = true;
        return 'module' as const;
      },
    };
    const url = URL.createObjectURL(new Blob([''], { type: 'text/javascript' }));
    new Worker(url, opts).terminate();
    URL.revokeObjectURL(url);
  } catch {
    // the getter ran or it did not; either way no worker is left behind
  }
  return supported;
}

export function capabilities(): Record<Capability, boolean> {
  if (cached) return cached;
  cached = {
    wasm: typeof WebAssembly === 'object' && typeof WebAssembly.instantiate === 'function',
    offscreenCanvas:
      typeof OffscreenCanvas === 'function' && typeof createImageBitmap === 'function',
    moduleWorkers: typeof Worker === 'function' && moduleWorkers(),
    webCodecsAudio: typeof AudioEncoder === 'function' && typeof AudioDecoder === 'function',
    webCodecsVideo: typeof VideoEncoder === 'function' && typeof VideoDecoder === 'function',
  };
  return cached;
}

export function missing(requires: Capability[]): Capability[] {
  const caps = capabilities();
  return requires.filter((c) => !caps[c]);
}

export const canPickDirectory = () =>
  typeof (window as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function';
