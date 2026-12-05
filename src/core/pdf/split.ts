import { FileError } from '../errors';
import { assembleArgs } from './pages';
import { qpdf, qpdfFailure, qpdfToPdf, type QpdfInput } from './qpdf';

export interface SplitPart {
  /** 0-based pages of the source that went into this part. */
  pages: number[];
  pdf: Uint8Array;
}

/** One output file per group of pages, in the order given. */
export async function splitByGroups(
  input: QpdfInput,
  groups: number[][],
  onProgress?: (done: number, total: number) => void,
): Promise<SplitPart[]> {
  const parts: SplitPart[] = [];
  for (const [i, group] of groups.entries()) {
    onProgress?.(i, groups.length);
    if (group.length === 0) continue;
    const args = assembleArgs(
      [input.name],
      group.map((page) => ({ file: 0, page, rotate: 0 })),
    );
    parts.push({ pages: group, pdf: (await qpdfToPdf(args, [input])).pdf });
  }
  onProgress?.(groups.length, groups.length);
  return parts;
}

/** Fixed-size chunks in one qpdf run, which is much faster than one run per part. */
export async function splitEvery(input: QpdfInput, size: number): Promise<SplitPart[]> {
  if (!Number.isInteger(size) || size < 1)
    throw new FileError('pageRange', { value: String(size) });
  const r = await qpdf(
    [`/in/${input.name}`, `--split-pages=${size}`, '/out/part-%d.pdf'],
    [input],
    true,
  );
  if (r.code !== 0 && r.code !== 3) throw qpdfFailure(r);
  // qpdf names parts by page range ("part-3-4.pdf", sometimes zero-padded); order by first page.
  const parts: SplitPart[] = [];
  for (const [name, pdf] of Object.entries(r.outputs)) {
    const m = /^part-0*(\d+)(?:-0*(\d+))?\.pdf$/.exec(name);
    if (!m) continue;
    const first = Number(m[1]);
    const last = m[2] ? Number(m[2]) : first;
    parts.push({ pages: Array.from({ length: last - first + 1 }, (_, k) => first - 1 + k), pdf });
  }
  if (parts.length === 0) throw new FileError('pdfNoPages');
  return parts.sort((a, b) => a.pages[0]! - b.pages[0]!);
}
