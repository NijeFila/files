import { FileError } from '../errors';
import { qpdf, qpdfFailure, qpdfToPdf, type QpdfInput } from './qpdf';

export type Rotation = 0 | 90 | 180 | 270;

/** One page of the output: page `page` (0-based) of input `file`, turned by `rotate` more degrees. */
export interface PageRef {
  file: number;
  page: number;
  rotate: Rotation;
}

/**
 * Parses "1-3, 5, 8-" style ranges (1-based, as people count pages) into 0-based indices.
 * Order and duplicates are kept: "3,1,1" means page 3, then page 1 twice.
 */
export function parsePageRanges(text: string, pageCount: number): number[] {
  const out: number[] = [];
  const parts = text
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
    if (from < 1 || to < 1 || from > pageCount || to > pageCount) throw new FileError('pageRange', { value: part });
    const step = from <= to ? 1 : -1;
    for (let p = from; p !== to + step; p += step) out.push(p - 1);
  }
  return out;
}

/** Compact 1-based description of 0-based indices: [0,1,2,4] -> "1-3,5". */
export function formatPageList(pages: number[]): string {
  const parts: string[] = [];
  for (let i = 0; i < pages.length; ) {
    let j = i;
    while (j + 1 < pages.length && pages[j + 1] === pages[j]! + 1) j++;
    parts.push(i === j ? `${pages[i]! + 1}` : `${pages[i]! + 1}-${pages[j]! + 1}`);
    i = j + 1;
  }
  return parts.join(',');
}

/**
 * qpdf arguments for writing `pages` into one PDF. The first referenced input is the primary
 * document, so its document-level data (metadata, page labels, outlines that still resolve)
 * carries over; consecutive pages from one file are grouped to keep the command short.
 */
export function assembleArgs(inputNames: string[], pages: PageRef[], extra: string[] = []): string[] {
  if (pages.length === 0) throw new FileError('pdfNoPages');
  const primary = inputNames[pages[0]!.file]!;
  const args = [`/in/${primary}`, '--pages'];
  for (let i = 0; i < pages.length; ) {
    const file = pages[i]!.file;
    const run: number[] = [];
    while (i < pages.length && pages[i]!.file === file) run.push(pages[i++]!.page);
    args.push(`/in/${inputNames[file]}`, formatPageList(run));
  }
  args.push('--');
  const byAngle = new Map<Rotation, number[]>();
  pages.forEach((p, i) => {
    if (p.rotate) byAngle.set(p.rotate, [...(byAngle.get(p.rotate) ?? []), i]);
  });
  for (const [angle, outPages] of byAngle) args.push(`--rotate=+${angle}:${formatPageList(outPages)}`);
  args.push(...extra, '/out/out.pdf');
  return args;
}

export async function assemble(inputs: QpdfInput[], pages: PageRef[]): Promise<Uint8Array> {
  const { pdf } = await qpdfToPdf(
    assembleArgs(
      inputs.map((i) => i.name),
      pages,
    ),
    inputs,
  );
  return pdf;
}

/** Page count as qpdf sees it; also validates that the file opens. */
export async function pageCount(input: QpdfInput, password = ''): Promise<number> {
  const args = ['--show-npages'];
  if (password) args.push(`--password=${password}`);
  args.push(`/in/${input.name}`);
  const r = await qpdf(args, [input]);
  if (r.code !== 0 && r.code !== 3) throw qpdfFailure(r);
  const n = Number.parseInt(r.stdout.trim(), 10);
  if (!Number.isFinite(n)) throw new FileError('pdfDamaged');
  return n;
}
