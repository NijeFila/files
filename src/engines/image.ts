import { FileError } from '../core/errors';
import type { FormatId } from '../core/formats';
import { LIMITS } from '../core/limits';

/**
 * Browser image engine for workers: decode to RGBA, crop/rotate/flip/resize, encode.
 * Decoding uses the browser where it can (it applies EXIF orientation and colour management)
 * and WASM where it cannot (HEIC everywhere, AVIF on older browsers). Encoding always uses the
 * Squoosh codecs, so output is the same in every browser and AVIF works at all.
 */

export type OutputFormat = 'jpeg' | 'png' | 'webp' | 'avif';

export interface Decoded {
  data: ImageData;
  /** Some pixel is not fully opaque. */
  hasAlpha: boolean;
  /** The browser could not hold the full image and it was decoded at a smaller size. */
  downscaled: boolean;
}

export interface Transform {
  /** In displayed (orientation-corrected) pixels. */
  crop?: { x: number; y: number; width: number; height: number };
  rotate?: 0 | 90 | 180 | 270;
  flipH?: boolean;
  flipV?: boolean;
}

export interface EncodeOptions {
  format: OutputFormat;
  /** 1-100. */
  quality: number;
  /** WebP/AVIF: lossless mode. PNG is always lossless. */
  lossless?: boolean;
  /** PNG: run oxipng over the encoder output. */
  optimize?: boolean;
}

export function canvas(width: number, height: number): OffscreenCanvasRenderingContext2D {
  if (width < 1 || height < 1 || width * height > LIMITS.imagePixels)
    throw new FileError('tooManyPixels', { pixels: width * height });
  const c = new OffscreenCanvas(width, height);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new FileError('tooManyPixels', { pixels: width * height });
  return ctx;
}

function readPixels(ctx: OffscreenCanvasRenderingContext2D): ImageData {
  const { width, height } = ctx.canvas;
  const data = ctx.getImageData(0, 0, width, height);
  // Safari returns an all-zero buffer instead of failing when the canvas exceeds its memory cap.
  if (width * height > 4_000_000) {
    const d = data.data;
    let nonZero = false;
    for (let i = 3; i < d.length; i += 4096)
      if (d[i] !== 0) {
        nonZero = true;
        break;
      }
    if (!nonZero) throw new FileError('tooManyPixels', { pixels: width * height });
  }
  return data;
}

export function hasTransparency(d: ImageData): boolean {
  const px = d.data;
  for (let i = 3; i < px.length; i += 4) if (px[i]! < 255) return true;
  return false;
}

let heif: Promise<{
  HeifDecoder: new () => { decode(b: Uint8Array): HeifImage[]; decoder: number };
  heif_context_free(p: number): void;
}> | null = null;
interface HeifImage {
  is_primary(): boolean;
  get_width(): number;
  get_height(): number;
  display(
    img: { data: Uint8ClampedArray; width: number; height: number },
    cb: (r: unknown) => void,
  ): void;
  free(): void;
}

async function decodeHeic(bytes: Uint8Array): Promise<ImageData> {
  heif ??= (async () => {
    const [{ default: factory }, { default: wasmUrl }] = await Promise.all([
      import('libheif-js/libheif-wasm/libheif.js' as string) as Promise<{
        default: (o: object) => Promise<never>;
      }>,
      import('libheif-js/libheif-wasm/libheif.wasm?url'),
    ]);
    return factory({ locateFile: () => wasmUrl });
  })();
  const lib = await heif;
  const decoder = new lib.HeifDecoder();
  try {
    const images = decoder.decode(bytes);
    const img = images.find((i) => i.is_primary()) ?? images[0];
    if (!img) throw new FileError('decodeFailed');
    const width = img.get_width();
    const height = img.get_height();
    if (width * height > LIMITS.imagePixels)
      throw new FileError('tooManyPixels', { pixels: width * height });
    const out = new ImageData(width, height);
    await new Promise<void>((resolve, reject) =>
      img.display({ data: out.data, width, height }, (r) =>
        r ? resolve() : reject(new FileError('decodeFailed')),
      ),
    );
    for (const i of images) i.free();
    return out;
  } finally {
    if (decoder.decoder) lib.heif_context_free(decoder.decoder);
  }
}

async function decodeWithBrowser(
  blob: Blob,
  maxPixels: number,
  width?: number,
  height?: number,
): Promise<{ data: ImageData; downscaled: boolean }> {
  const opts: ImageBitmapOptions = {
    imageOrientation: 'from-image',
    premultiplyAlpha: 'none',
    colorSpaceConversion: 'default',
  };
  let downscaled = false;
  if (width && height && width * height > maxPixels) {
    const s = Math.sqrt(maxPixels / (width * height));
    opts.resizeWidth = Math.floor(width * s);
    opts.resizeHeight = Math.floor(height * s);
    opts.resizeQuality = 'high';
    downscaled = true;
  }
  const bmp = await createImageBitmap(blob, opts);
  try {
    const ctx = canvas(bmp.width, bmp.height);
    ctx.drawImage(bmp, 0, 0);
    return { data: readPixels(ctx), downscaled };
  } finally {
    bmp.close();
  }
}

/**
 * Decodes to RGBA in displayed orientation. `dims` from the header lets huge images be refused
 * before any pixel memory is allocated.
 */
export async function decodeImage(
  blob: Blob,
  format: FormatId,
  dims?: { width?: number; height?: number },
): Promise<Decoded> {
  if (dims?.width && dims.height && dims.width * dims.height > LIMITS.imagePixels)
    throw new FileError('tooManyPixels', { pixels: dims.width * dims.height });
  let data: ImageData;
  let downscaled = false;
  try {
    if (format === 'heic') {
      data = await decodeHeic(new Uint8Array(await blob.arrayBuffer()));
    } else {
      try {
        ({ data, downscaled } = await decodeWithBrowser(
          blob,
          LIMITS.imagePixels,
          dims?.width,
          dims?.height,
        ));
      } catch (e) {
        if (format !== 'avif' || e instanceof FileError) throw e;
        const { decode } = await import('@jsquash/avif');
        const d = await decode(await blob.arrayBuffer());
        if (!d) throw new FileError('decodeFailed');
        data = d;
      }
    }
  } catch (e) {
    if (e instanceof FileError) throw e;
    throw new FileError('decodeFailed', {}, String((e as Error)?.message ?? e));
  }
  return { data, hasAlpha: hasTransparency(data), downscaled };
}

/** Crop, then rotate/flip, in one draw. */
export function transform(src: ImageData, t: Transform): ImageData {
  const crop = t.crop ?? { x: 0, y: 0, width: src.width, height: src.height };
  const rot = t.rotate ?? 0;
  if (!t.crop && rot === 0 && !t.flipH && !t.flipV) return src;
  const cx = Math.max(0, Math.round(crop.x));
  const cy = Math.max(0, Math.round(crop.y));
  const cw = Math.min(src.width - cx, Math.round(crop.width));
  const ch = Math.min(src.height - cy, Math.round(crop.height));
  if (cw < 1 || ch < 1) throw new FileError('unsupported', { detail: 'empty crop' });
  const srcCtx = canvas(src.width, src.height);
  srcCtx.putImageData(src, 0, 0);
  const swap = rot === 90 || rot === 270;
  const ctx = canvas(swap ? ch : cw, swap ? cw : ch);
  ctx.translate(ctx.canvas.width / 2, ctx.canvas.height / 2);
  ctx.rotate((rot * Math.PI) / 180);
  ctx.scale(t.flipH ? -1 : 1, t.flipV ? -1 : 1);
  ctx.drawImage(srcCtx.canvas, cx, cy, cw, ch, -cw / 2, -ch / 2, cw, ch);
  return readPixels(ctx);
}

/** Lanczos3 with premultiplied alpha from the Squoosh resize codec; never upscales by accident. */
export async function resize(src: ImageData, width: number, height: number): Promise<ImageData> {
  width = Math.max(1, Math.round(width));
  height = Math.max(1, Math.round(height));
  if (width === src.width && height === src.height) return src;
  if (width * height > LIMITS.imagePixels)
    throw new FileError('tooManyPixels', { pixels: width * height });
  const { default: resizeCodec } = await import('@jsquash/resize');
  return resizeCodec(src, {
    width,
    height,
    method: 'lanczos3',
    premultiply: true,
    linearRGB: true,
  });
}

/** Paints transparent pixels onto a solid colour, for formats without alpha. */
export function flatten(src: ImageData, rgb: [number, number, number]): ImageData {
  const out = new ImageData(new Uint8ClampedArray(src.data), src.width, src.height);
  const d = out.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3]! / 255;
    if (a === 1) continue;
    d[i] = d[i]! * a + rgb[0] * (1 - a);
    d[i + 1] = d[i + 1]! * a + rgb[1] * (1 - a);
    d[i + 2] = d[i + 2]! * a + rgb[2] * (1 - a);
    d[i + 3] = 255;
  }
  return out;
}

export async function encodeImage(data: ImageData, o: EncodeOptions): Promise<Uint8Array> {
  const q = Math.max(1, Math.min(100, Math.round(o.quality)));
  try {
    switch (o.format) {
      case 'jpeg': {
        const { encode } = await import('@jsquash/jpeg');
        return new Uint8Array(
          await encode(data, { quality: q, progressive: true, optimize_coding: true }),
        );
      }
      case 'png': {
        const { encode } = await import('@jsquash/png');
        const png = await encode(data);
        if (!o.optimize) return new Uint8Array(png);
        const { optimise } = await import('@jsquash/oxipng');
        return new Uint8Array(
          await optimise(png, { level: 2, interlace: false, optimiseAlpha: true }),
        );
      }
      case 'webp': {
        const { encode } = await import('@jsquash/webp');
        return new Uint8Array(
          await encode(
            data,
            o.lossless ? { lossless: 1, quality: 100, exact: 1 } : { quality: q, method: 4 },
          ),
        );
      }
      case 'avif': {
        const { encode } = await import('@jsquash/avif');
        return new Uint8Array(
          await encode(data, o.lossless ? { lossless: true } : { quality: q, speed: 6 }),
        );
      }
    }
  } catch (e) {
    if (e instanceof FileError) throw e;
    throw new FileError('encodeFailed', { format: o.format }, String((e as Error)?.message ?? e));
  }
}

/** Grayscale JPEG for single-channel PDF images (the PDF colour space must match). */
export async function encodeGrayJpeg(data: ImageData, quality: number): Promise<Uint8Array> {
  const { encode } = await import('@jsquash/jpeg');
  return new Uint8Array(
    await encode(data, { quality, progressive: true, optimize_coding: true, color_space: 1 }),
  );
}

export const MIME: Record<OutputFormat, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  avif: 'image/avif',
};

export const EXT: Record<OutputFormat, string> = {
  jpeg: 'jpg',
  png: 'png',
  webp: 'webp',
  avif: 'avif',
};
