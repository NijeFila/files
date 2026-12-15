import { FileError } from '../core/errors';
import type { FormatId } from '../core/formats';
import { rotateOrientation, targetSize, type ResizeSpec } from '../core/image/geometry';
import { writeIco } from '../core/image/ico';
import { summarizeMetadata } from '../core/image/metadata';
import {
  readOrientation,
  stripMetadata,
  type StripOptions,
  type StrippableFormat,
} from '../core/image/strip';
import {
  decodeImage,
  EXT,
  encodeImage,
  flatten,
  MIME,
  resize,
  transform,
  type EncodeOptions,
  type OutputFormat,
  type Transform,
} from '../engines/image';
import { serve, transfer } from './serve';

interface Source {
  file: Blob;
  format: FormatId;
  width?: number;
  height?: number;
}

export interface ImageOutput {
  bytes: Uint8Array;
  format: OutputFormat;
  mime: string;
  ext: string;
  width: number;
  height: number;
}

function hexRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  const n = m ? Number.parseInt(m[1]!, 16) : 0xffffff;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const ALPHA_FORMATS = new Set<OutputFormat>(['png', 'webp', 'avif']);

async function render(
  data: ImageData,
  hasAlpha: boolean,
  enc: EncodeOptions,
  background: string,
): Promise<ImageOutput> {
  const pixels =
    hasAlpha && !ALPHA_FORMATS.has(enc.format) ? flatten(data, hexRgb(background)) : data;
  const bytes = await encodeImage(pixels, enc);
  return {
    bytes,
    format: enc.format,
    mime: MIME[enc.format],
    ext: EXT[enc.format],
    width: data.width,
    height: data.height,
  };
}

async function exifOrientation(file: Blob): Promise<number> {
  const head = new Uint8Array(await file.slice(0, 128 * 1024).arrayBuffer());
  for (let i = 2; i + 10 < head.length;) {
    if (head[i] !== 0xff) break;
    const m = head[i + 1]!;
    const len = (head[i + 2]! << 8) | head[i + 3]!;
    if (
      m === 0xe1 &&
      head[i + 4] === 0x45 &&
      head[i + 5] === 0x78 &&
      head[i + 6] === 0x69 &&
      head[i + 7] === 0x66
    )
      return readOrientation(head.subarray(i + 10, i + 2 + len));
    if (m === 0xda) break;
    i += 2 + len;
  }
  return 1;
}

serve({
  /** Small preview plus the facts the UI shows before processing. */
  async preview({ src, maxSide }: { src: Source; maxSide: number }) {
    const d = await decodeImage(src.file, src.format, src);
    const t = targetSize(d.data.width, d.data.height, {
      mode: 'fit',
      width: maxSide,
      height: maxSide,
    });
    const small = await resize(d.data, t.width, t.height);
    const out = await encodeImage(
      small,
      d.hasAlpha ? { format: 'png', quality: 100 } : { format: 'jpeg', quality: 82 },
    );
    return transfer(
      {
        bytes: out,
        mime: d.hasAlpha ? 'image/png' : 'image/jpeg',
        width: d.data.width,
        height: d.data.height,
        hasAlpha: d.hasAlpha,
        downscaled: d.downscaled,
      },
      [out.buffer],
    );
  },

  async metadata({ file }: { file: Blob }) {
    return summarizeMetadata(await file.arrayBuffer());
  },

  async process({
    src,
    edit,
    size,
    enc,
    background,
  }: {
    src: Source;
    edit: Transform;
    size: ResizeSpec;
    enc: EncodeOptions;
    background: string;
  }) {
    const d = await decodeImage(src.file, src.format, src);
    let data = transform(d.data, edit);
    const t = targetSize(data.width, data.height, size);
    data = await resize(data, t.width, t.height);
    const out = await render(data, d.hasAlpha, enc, background);
    return transfer({ ...out, hadAlpha: d.hasAlpha, downscaled: d.downscaled }, [out.bytes.buffer]);
  },

  /**
   * One decode, many outputs: responsive variants, icon sets, social images. With `unique`, an
   * item that comes out the same size and format as an earlier one (a width the picture does not
   * reach, say) is left out instead of being encoded again.
   */
  async variants(
    {
      src,
      edit,
      items,
      background,
      unique,
    }: {
      src: Source;
      edit?: Transform;
      items: {
        id: string;
        size: ResizeSpec;
        enc: EncodeOptions;
        /** Used instead of `enc` when the picture has transparency (PNG in place of JPEG). */
        alphaEnc?: EncodeOptions;
        crop?: Transform['crop'];
        pad?: number;
        bg?: string;
      }[];
      background: string;
      unique?: boolean;
    },
    ctx,
  ) {
    const d = await decodeImage(src.file, src.format, src);
    const base = edit ? transform(d.data, edit) : d.data;
    const outs: (ImageOutput & { id: string })[] = [];
    const made = new Set<string>();
    for (const [i, item] of items.entries()) {
      ctx.progress({ done: i, total: items.length });
      let data = item.crop ? transform(base, { crop: item.crop }) : base;
      const t = targetSize(data.width, data.height, item.size);
      const enc = d.hasAlpha && item.alphaEnc ? item.alphaEnc : item.enc;
      const key = `${t.width}x${t.height}:${enc.format}`;
      if (unique && made.has(key)) continue;
      made.add(key);
      if (item.pad) {
        // Icons with a safe zone: scale into the inner box, centre on a square canvas.
        const inner = Math.round(Math.max(t.width, t.height) * (1 - 2 * item.pad));
        const s = targetSize(data.width, data.height, {
          mode: 'fit',
          width: inner,
          height: inner,
          noUpscale: false,
        });
        const scaled = await resize(data, s.width, s.height);
        const side = Math.max(t.width, t.height);
        const c = new OffscreenCanvas(side, side).getContext('2d')!;
        if (item.bg) {
          c.fillStyle = item.bg;
          c.fillRect(0, 0, side, side);
        }
        const tmp = new OffscreenCanvas(scaled.width, scaled.height).getContext('2d')!;
        tmp.putImageData(scaled, 0, 0);
        c.drawImage(
          tmp.canvas,
          Math.round((side - s.width) / 2),
          Math.round((side - s.height) / 2),
        );
        data = c.getImageData(0, 0, side, side);
      } else {
        data = await resize(data, t.width, t.height);
      }
      const opaque = item.bg !== undefined && item.pad !== undefined;
      outs.push({
        id: item.id,
        ...(await render(data, d.hasAlpha && !opaque, enc, item.bg ?? background)),
      });
    }
    ctx.progress({ done: items.length, total: items.length });
    return transfer(
      { outputs: outs, width: base.width, height: base.height, hasAlpha: d.hasAlpha },
      outs.map((o) => o.bytes.buffer),
    );
  },

  async ico({ pngs }: { pngs: { size: number; png: Uint8Array }[] }) {
    const ico = writeIco(pngs);
    return transfer(ico, [ico.buffer]);
  },

  async strip({
    file,
    format,
    options,
  }: {
    file: Blob;
    format: StrippableFormat;
    options: StripOptions;
  }) {
    const input = new Uint8Array(await file.arrayBuffer());
    const { bytes, report } = stripMetadata(format, input, options);
    // Verify by reading the result back, rather than trusting what was removed.
    const after = summarizeMetadata(bytes.slice().buffer);
    return transfer({ bytes, report, after }, [bytes.buffer]);
  },

  /**
   * An image ready for a PDF page. JPEG and PNG that are not cropped or flipped are embedded as
   * they are (a JPEG keeps its quality); its EXIF orientation and any quarter turns are applied by
   * the page matrix. Anything else is decoded, edited and encoded: JPEG for photos, PNG when there
   * is transparency.
   */
  async forPdf({
    src,
    edit,
    quality,
    maxSide,
  }: {
    src: Source;
    edit?: Transform;
    quality: number;
    maxSide?: number;
  }) {
    const untouched = !edit || (!edit.crop && !edit.flipH && !edit.flipV);
    const small =
      !maxSide || ((src.width ?? Infinity) <= maxSide && (src.height ?? Infinity) <= maxSide);
    if (untouched && small && (src.format === 'jpeg' || src.format === 'png')) {
      const bytes = new Uint8Array(await src.file.arrayBuffer());
      const stored = src.format === 'jpeg' ? await exifOrientation(src.file) : 1;
      const orientation = rotateOrientation(stored, edit?.rotate ?? 0);
      if (!src.width || !src.height) throw new FileError('decodeFailed');
      return transfer(
        { bytes, type: src.format, width: src.width, height: src.height, orientation },
        [bytes.buffer],
      );
    }
    const d = await decodeImage(src.file, src.format, src);
    let data = transform(d.data, edit ?? {});
    if (maxSide) {
      const t = targetSize(data.width, data.height, {
        mode: 'fit',
        width: maxSide,
        height: maxSide,
      });
      data = await resize(data, t.width, t.height);
    }
    const out = await encodeImage(
      data,
      d.hasAlpha ? { format: 'png', quality: 100 } : { format: 'jpeg', quality },
    );
    return transfer(
      {
        bytes: out,
        type: d.hasAlpha ? 'png' : 'jpeg',
        width: data.width,
        height: data.height,
        orientation: 1,
      },
      [out.buffer],
    );
  },

  /** Encodes a rendered PDF page or canvas frame handed over as an ImageBitmap. */
  async encodeBitmap({
    bitmap,
    enc,
    background,
  }: {
    bitmap: ImageBitmap;
    enc: EncodeOptions;
    background: string;
  }) {
    const c = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d', {
      willReadFrequently: true,
    })!;
    c.drawImage(bitmap, 0, 0);
    bitmap.close();
    const data = c.getImageData(0, 0, c.canvas.width, c.canvas.height);
    const out = await render(data, enc.format !== 'jpeg', enc, background);
    return transfer(out, [out.bytes.buffer]);
  },
});
