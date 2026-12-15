export interface ResizeSpec {
  mode: 'none' | 'fit' | 'exact' | 'percent';
  width?: number;
  height?: number;
  percent?: number;
  /** Never make the image larger than it is. On by default everywhere in the UI. */
  noUpscale?: boolean;
}

/** Target size for a resize request. A missing side keeps the aspect ratio. */
export function targetSize(w: number, h: number, r: ResizeSpec): { width: number; height: number } {
  let tw = w;
  let th = h;
  if (r.mode === 'percent' && r.percent) {
    tw = (w * r.percent) / 100;
    th = (h * r.percent) / 100;
  } else if (r.mode === 'fit' && (r.width || r.height)) {
    const s = Math.min(r.width ? r.width / w : Infinity, r.height ? r.height / h : Infinity);
    tw = w * s;
    th = h * s;
  } else if (r.mode === 'exact' && (r.width || r.height)) {
    tw = r.width ?? (w * r.height!) / h;
    th = r.height ?? (h * r.width!) / w;
  }
  if (r.noUpscale !== false && (tw > w || th > h)) {
    const s = Math.min(w / tw, h / th);
    tw *= s;
    th *= s;
  }
  return { width: Math.max(1, Math.round(tw)), height: Math.max(1, Math.round(th)) };
}

/** Rectangle that covers `tw`x`th` from a `w`x`h` image, centred on a focal point (0-1). */
export function coverCrop(
  w: number,
  h: number,
  tw: number,
  th: number,
  fx = 0.5,
  fy = 0.5,
): { x: number; y: number; width: number; height: number } {
  const scale = Math.max(tw / w, th / h);
  const cw = Math.min(w, tw / scale);
  const ch = Math.min(h, th / scale);
  const x = Math.min(Math.max(0, fx * w - cw / 2), w - cw);
  const y = Math.min(Math.max(0, fy * h - ch / 2), h - ch);
  return { x: Math.round(x), y: Math.round(y), width: Math.round(cw), height: Math.round(ch) };
}

export const ASPECTS: Record<string, number | null> = {
  free: null,
  '1:1': 1,
  '4:3': 4 / 3,
  '3:2': 3 / 2,
  '16:9': 16 / 9,
  '3:4': 3 / 4,
  '2:3': 2 / 3,
  '9:16': 9 / 16,
};

/** EXIF orientations 1-8 as (mirrored, then turned clockwise by) pairs. */
const ORIENTATIONS: [boolean, number][] = [
  [false, 0],
  [true, 0],
  [false, 180],
  [true, 180],
  [true, 270],
  [false, 90],
  [true, 90],
  [false, 270],
];

/**
 * The orientation that shows a picture turned clockwise by `degrees` more than `o` does. With it
 * a page can be rotated by the PDF's matrix while the JPEG is embedded unchanged.
 */
export function rotateOrientation(o: number, degrees: 0 | 90 | 180 | 270): number {
  const [mirrored, turn] = ORIENTATIONS[(o >= 1 && o <= 8 ? o : 1) - 1]!;
  const next = (turn + degrees) % 360;
  return ORIENTATIONS.findIndex(([m, t]) => m === mirrored && t === next) + 1;
}
