import { FileError } from '../errors';

export type Rotation = 0 | 90 | 180 | 270;

/** One page of the output: page `page` (0-based) of input `file`, turned by `rotate` more degrees. */
export interface PageRef {
  file: number;
  page: number;
  rotate: Rotation;
}

/**
 * Parses "1-3, 5, 8-" style ranges (1-based, as people count pages) into 0-based indices.
 * Order and duplicates are kept: "3,1,1" means page 3, then page 1 twice. Spaces around a dash
 * belong to the range ("1 - 3" is pages 1 to 3); elsewhere they separate parts like commas.
 */
export function parsePageRanges(text: string, pageCount: number): number[] {
  const out: number[] = [];
  const parts = text
    .replace(/\s*([-–])\s*/g, '$1')
    .split(/[,;\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length === 0) throw new FileError('pageRange', { value: text });
  for (const part of parts) {
    const m = /^(\d*)\s*[-–]\s*(\d*)$/.exec(part);
    let from: number;
    let to: number;
    if (m) {
      from = m[1] ? Number(m[1]) : 1;
      to = m[2] ? Number(m[2]) : pageCount;
    } else if (/^\d+$/.test(part)) {
      from = to = Number(part);
    } else {
      throw new FileError('pageRange', { value: part });
    }
    if (from < 1 || to < 1 || from > pageCount || to > pageCount)
      throw new FileError('pageRange', { value: part });
    const step = from <= to ? 1 : -1;
    for (let p = from; p !== to + step; p += step) out.push(p - 1);
  }
  return out;
}

/** Compact 1-based description of 0-based indices: [0,1,2,4] -> "1-3,5". */
export function formatPageList(pages: number[]): string {
  const parts: string[] = [];
  for (let i = 0; i < pages.length;) {
    let j = i;
    while (j + 1 < pages.length && pages[j + 1] === pages[j]! + 1) j++;
    parts.push(i === j ? `${pages[i]! + 1}` : `${pages[i]! + 1}-${pages[j]! + 1}`);
    i = j + 1;
  }
  return parts.join(',');
}
