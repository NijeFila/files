import { useEffect, useMemo, useState } from 'preact/hooks';
import { FileError } from '../../core/errors';
import { parsePageRanges, type PageRef } from '../../core/pdf/ranges';
import { t } from '../../i18n';
import { call } from '../../runtime/pool';
import type { ToolDef } from '../../registry/tools';
import {
  Check,
  Choice,
  FilePicker,
  FileRows,
  JobStatus,
  NumberInput,
  Notice,
  Outputs,
  Rejected,
  RunButton,
  TextInput,
  useFiles,
  useJob,
  Workspace,
  acceptFor,
  type Output,
} from '../components';
import { PageGrid, pagesForDoc, usePdfThumbs, type GridPage } from '../page-grid';
import { named, pdfOutput, PdfNotices, usePdf } from './pdf-common';

type Mode = 'organize' | 'extract' | 'delete' | 'rotate' | 'split';
type SplitMode = 'every' | 'chunks' | 'ranges' | 'selected';

const MODE: Record<string, Mode> = {
  'pdf-organize': 'organize',
  'pdf-extract': 'extract',
  'pdf-delete': 'delete',
  'pdf-rotate': 'rotate',
  'pdf-split': 'split',
};

/** One PDF, shown as pages: the shared view behind organize, extract, delete, rotate and split. */
export default function PdfPagesTool({ tool, initial }: { tool: ToolDef; initial: File[] }) {
  const mode = MODE[tool.id]!;
  const files = useFiles(['pdf'], initial);
  const item = files.items[0];
  const { check, doc, error } = usePdf(item, true);
  const [pages, setPages] = useState<GridPage[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [separate, setSeparate] = useState(false);
  const [splitMode, setSplitMode] = useState<SplitMode>('every');
  const [chunk, setChunk] = useState(2);
  const [ranges, setRanges] = useState('');
  const job = useJob<Output[]>();
  const load = usePdfThumbs([doc]);

  useEffect(() => {
    setSelected(new Set());
    job.reset();
    setPages(
      check && !check.encrypted ? pagesForDoc(0, check.pages, (n) => t('pages.page', { n })) : [],
    );
  }, [check]);

  const order = useMemo(() => pages.map((p) => p.key), [pages]);
  const chosen = pages.filter((p) => selected.has(p.key));
  const kept = pages.filter((p) => !p.removed);
  const refs = (list: GridPage[]): PageRef[] =>
    list.map((p) => ({ file: 0, page: p.page, rotate: p.rotate }));

  const plan = (): { label: string; ok: boolean; hint?: string } => {
    switch (mode) {
      case 'organize':
        return {
          label: t('organize.run'),
          ok: kept.length > 0,
          hint: t('organize.summary', { n: kept.length }),
        };
      case 'rotate':
        return {
          label: t('rotate.run'),
          ok: pages.some((p) => p.rotate !== 0),
          hint: pages.some((p) => p.rotate) ? undefined : t('rotate.none'),
        };
      case 'extract':
        return {
          label: t('extract.run', { n: chosen.length }),
          ok: chosen.length > 0,
          hint: chosen.length ? undefined : t('extract.none'),
        };
      case 'delete':
        return {
          label: t('delete.run', { n: chosen.length }),
          ok: chosen.length > 0 && chosen.length < pages.length,
          hint:
            chosen.length === 0
              ? t('delete.none')
              : chosen.length === pages.length
                ? t('delete.all')
                : undefined,
        };
      case 'split':
        return {
          label: t('split.run'),
          ok:
            pages.length > 1 &&
            (splitMode !== 'selected' || chosen.length > 0) &&
            (splitMode !== 'ranges' || ranges.trim() !== ''),
        };
    }
  };
  const p = plan();

  const run = () =>
    job.run(async ({ signal, progress }) => {
      if (!item || !check) return [];
      const before = item.file.size;
      if (mode === 'split') {
        let groups: number[][];
        if (splitMode === 'every' || splitMode === 'chunks') {
          const parts = await call<{ pages: number[]; pdf: Uint8Array }[]>(
            'pdf',
            'splitEvery',
            { file: item.file, size: splitMode === 'every' ? 1 : chunk },
            { signal },
          );
          return parts.map((part) =>
            pdfOutput(
              part.pdf,
              named(
                item,
                `p${part.pages[0]! + 1}${part.pages.length > 1 ? `-${part.pages.at(-1)! + 1}` : ''}`,
              ),
              undefined,
              part.pages.length,
            ),
          );
        }
        if (splitMode === 'ranges') {
          // One part per comma-separated range; a trailing comma is not an empty part.
          groups = ranges
            .split(/[,;]/)
            .filter((r) => r.trim())
            .map((r) => parsePageRanges(r, check.pages));
          // Separators alone name no pages at all.
          if (groups.length === 0) throw new FileError('pageRange', { value: ranges.trim() });
        } else {
          // A new part starts at each selected page (in document order).
          const starts = new Set(
            pages.map((pg, i) => (selected.has(pg.key) ? i : -1)).filter((i) => i > 0),
          );
          groups = [[]];
          pages.forEach((pg, i) => {
            if (starts.has(i)) groups.push([]);
            groups.at(-1)!.push(pg.page);
          });
        }
        const parts = await call<{ pages: number[]; pdf: Uint8Array }[]>(
          'pdf',
          'splitGroups',
          { file: item.file, groups },
          { signal, onProgress: (pr) => progress({ ...pr, label: 'progress.file' }) },
        );
        return parts.map((part, i) =>
          pdfOutput(part.pdf, named(item, `part-${i + 1}`), undefined, part.pages.length),
        );
      }
      if (mode === 'extract' && separate) {
        const parts = await call<{ pages: number[]; pdf: Uint8Array }[]>(
          'pdf',
          'splitGroups',
          { file: item.file, groups: chosen.map((c) => [c.page]) },
          { signal },
        );
        return parts.map((part) =>
          pdfOutput(part.pdf, named(item, `p${part.pages[0]! + 1}`), undefined, 1),
        );
      }
      const list =
        mode === 'extract'
          ? chosen
          : mode === 'delete'
            ? pages.filter((pg) => !selected.has(pg.key))
            : mode === 'organize'
              ? kept
              : pages;
      const pdf = await call<Uint8Array>(
        'pdf',
        'assemble',
        { files: [item.file], pages: refs(list) },
        { signal },
      );
      const suffix = {
        organize: 'organized',
        extract: 'extract',
        delete: 'edited',
        rotate: 'rotated',
      }[mode];
      return [
        pdfOutput(pdf, named(item, suffix), mode === 'extract' ? undefined : before, list.length),
      ];
    });

  const rotateAll = (d: number) =>
    setPages(
      pages.map((pg) => ({
        ...pg,
        rotate: ((((pg.rotate + d) % 360) + 360) % 360) as GridPage['rotate'],
      })),
    );

  const side = (
    <>
      {mode === 'split' && (
        <>
          <Choice<SplitMode>
            label={t('split.mode')}
            value={splitMode}
            onChange={setSplitMode}
            options={[
              { value: 'every', label: t('split.every') },
              { value: 'chunks', label: t('split.chunks', { n: chunk }) },
              { value: 'ranges', label: t('split.ranges') },
              { value: 'selected', label: t('split.selected') },
            ]}
          />
          {splitMode === 'chunks' && (
            <NumberInput
              label={t('split.chunkSize')}
              value={chunk}
              min={1}
              max={Math.max(1, (check?.pages ?? 2) - 1)}
              onChange={(v) => setChunk(Math.max(1, Math.floor(v)))}
            />
          )}
          {splitMode === 'ranges' && (
            <TextInput
              label={t('split.ranges')}
              value={ranges}
              onChange={setRanges}
              hint={t('split.rangesHint')}
              placeholder="1-3, 4-8, 9-"
            />
          )}
        </>
      )}
      {mode === 'extract' && (
        <Check label={t('extract.separate')} checked={separate} onChange={setSeparate} />
      )}
      {mode === 'rotate' && (
        <div class="btn-row">
          <button type="button" class="btn" onClick={() => rotateAll(-90)}>
            {t('pages.rotateLeft')}
          </button>
          <button type="button" class="btn" onClick={() => rotateAll(90)}>
            {t('pages.rotateRight')}
          </button>
        </div>
      )}
      {p.hint && <p class="hint">{p.hint}</p>}
      <RunButton
        label={p.label}
        disabled={!item || !check || check.encrypted || !p.ok}
        busy={job.busy}
        onClick={run}
      />
      <JobStatus job={job} />
    </>
  );

  return (
    <>
      <Workspace
        main={
          <>
            {!item ? (
              <FilePicker
                accept={acceptFor(['pdf'])}
                multiple={false}
                onFiles={(f) => files.add(f, undefined, true)}
              />
            ) : (
              <FileRows items={files.items} onRemove={files.remove} />
            )}
            <Rejected list={files.rejected} />
            <PdfNotices item={item} check={check} error={error} />
            {item && check && !check.encrypted && !doc && !error && (
              <p class="muted">{t('pages.loading')}</p>
            )}
            {doc && pages.length > 0 && (
              <PageGrid
                pages={pages}
                onChange={setPages}
                selected={selected}
                onSelect={setSelected}
                load={load}
                selectable={
                  mode === 'extract' ||
                  mode === 'delete' ||
                  (mode === 'split' && splitMode === 'selected')
                }
                allowRotate={mode === 'organize' || mode === 'rotate'}
                allowRemove={mode === 'organize'}
                allowReorder={mode === 'organize'}
              />
            )}
            {order.length === 0 && item && check?.pages === 0 && (
              <Notice kind="warn">{t('error.pdfNoPages')}</Notice>
            )}
          </>
        }
        side={side}
      />
      {job.state.status === 'done' && (
        <Outputs
          outputs={job.state.result}
          zipName={item ? `${item.file.name.replace(/\.pdf$/i, '')}-parts.zip` : undefined}
        />
      )}
    </>
  );
}
