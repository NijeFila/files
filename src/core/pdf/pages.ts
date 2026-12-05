import { FileError } from '../errors';
import { qpdf, qpdfFailure, qpdfToPdf, type QpdfInput } from './qpdf';

export { formatPageList, parsePageRanges, type PageRef, type Rotation } from './ranges';
import { formatPageList, type PageRef, type Rotation } from './ranges';

/**
 * qpdf arguments for writing `pages` into one PDF. The first referenced input is the primary
 * document, so its document-level data (metadata, page labels, outlines that still resolve)
 * carries over; consecutive pages from one file are grouped to keep the command short.
 */
export function assembleArgs(
  inputNames: string[],
  pages: PageRef[],
  extra: string[] = [],
): string[] {
  if (pages.length === 0) throw new FileError('pdfNoPages');
  const primary = inputNames[pages[0]!.file]!;
  const args = [`/in/${primary}`, '--pages'];
  for (let i = 0; i < pages.length;) {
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
  for (const [angle, outPages] of byAngle)
    args.push(`--rotate=+${angle}:${formatPageList(outPages)}`);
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
