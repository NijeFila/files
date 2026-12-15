import { useEffect, useState } from 'preact/hooks';
import { baseName } from '../../core/bytes';
import type { DataFormat, ReadOptions, WriteOptions } from '../../core/data/convert';
import { ENCODINGS, type Cell, type Encoding } from '../../core/data/table';
import { toFileError, type FileError } from '../../core/errors';
import { t, type MessageKey } from '../../i18n';
import { call } from '../../runtime/pool';
import type { ToolDef } from '../../registry/tools';
import {
  acceptFor,
  blobOf,
  Check,
  Choice,
  ErrorNote,
  FilePicker,
  FileRows,
  JobStatus,
  Notice,
  Outputs,
  Rejected,
  RunButton,
  Select,
  uid,
  useFiles,
  useJob,
  Workspace,
  type Output,
} from '../components';

type Props = { tool: ToolDef; initial: File[] };

interface Preview {
  columns: string[];
  preview: Cell[][];
  rowCount: number;
  notes: string[];
  encoding?: Encoding;
  delimiter?: string;
  sheets?: string[];
  sheet?: string;
}

const PREVIEW_ROWS = 50;
const DELIMS: Record<string, string> = {
  '': 'data.auto',
  ',': 'data.comma',
  ';': 'data.semicolon',
  '\t': 'data.tab',
  '|': 'data.pipe',
};

export default function DataConvert({ initial }: Props) {
  const files = useFiles(['csv', 'tsv', 'json', 'xlsx', 'txt'], initial);
  const item = files.items[0];
  const source = (item?.info.format === 'txt' ? 'csv' : item?.info.format) as
    DataFormat | undefined;
  const [key] = useState(uid);
  const [read, setRead] = useState<ReadOptions>({ headerRow: true });
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<FileError | null>(null);
  const [target, setTarget] = useState<DataFormat>('xlsx');
  const [write, setWrite] = useState<WriteOptions>({
    typed: true,
    formulaGuard: true,
    delimiter: ';',
    bom: true,
    jsonShape: 'objects',
    sheetName: 'Sheet1',
  });
  const job = useJob<Output[]>();
  useEffect(() => {
    setRead({ headerRow: true });
    if (source) setTarget(source === 'xlsx' ? 'csv' : 'xlsx');
  }, [item?.id]);
  useEffect(() => {
    setPreview(null);
    setError(null);
    if (!item || !source) return;
    let alive = true;
    call<Preview>('data', 'read', {
      key: `${key}-${item.id}`,
      file: item.file,
      format: source,
      options: read,
      previewRows: PREVIEW_ROWS,
    }).then(
      (p) => alive && setPreview(p),
      (e) => alive && setError(toFileError(e)),
    );
    return () => {
      alive = false;
    };
  }, [item?.id, JSON.stringify(read)]);
  const run = () =>
    job.run(async ({ signal }) => {
      if (!item || !source) return [];
      const r = await call<{ bytes: Uint8Array; mime: string; ext: string }>(
        'data',
        'write',
        {
          key: `${key}-${item.id}`,
          file: item.file,
          format: source,
          read,
          target,
          options: {
            ...write,
            // Only CSV and TSV cells are untyped text. JSON and XLSX cells already say what they
            // are, and text such as "11000" there must stay text.
            typed: write.typed && (source === 'csv' || source === 'tsv'),
            sheetName: preview?.sheet ?? write.sheetName,
          },
        },
        { signal },
      );
      return [
        {
          name: `${baseName(item.file.name)}${preview?.sheet && source === 'xlsx' && (preview.sheets?.length ?? 0) > 1 ? `-${preview.sheet}` : ''}.${r.ext}`,
          blob: blobOf(r.bytes, r.mime),
          detail: t('data.rows', { n: preview?.rowCount ?? 0 }),
        },
      ];
    });
  const textual = source === 'csv' || source === 'tsv' || source === 'json';
  return (
    <>
      <Workspace
        main={
          <>
            {!item ? (
              <FilePicker
                accept={acceptFor(['csv', 'tsv', 'json', 'xlsx'])}
                multiple={false}
                onFiles={(f) => files.add(f, undefined, true)}
              />
            ) : (
              <FileRows items={files.items} onRemove={files.remove} />
            )}
            <Rejected list={files.rejected} />
            {error && <ErrorNote error={error} />}
            {preview && (
              <>
                {textual && preview.encoding && (
                  <p class="hint">
                    {t('data.detected', {
                      encoding: preview.encoding,
                      delimiter: preview.delimiter === '\t' ? 'Tab' : (preview.delimiter ?? ''),
                    })}
                  </p>
                )}
                <div class="table-wrap" tabIndex={0} role="region" aria-label={t('data.preview')}>
                  <table class="data">
                    <caption class="num">
                      {preview.rowCount > PREVIEW_ROWS
                        ? `${t('data.rows', { n: preview.rowCount })} · ${t('data.previewOf', { n: PREVIEW_ROWS })}`
                        : t('data.rows', { n: preview.rowCount })}
                    </caption>
                    <thead>
                      <tr>
                        {preview.columns.map((c) => (
                          <th scope="col" key={c}>
                            {c}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {preview.preview.map((r, i) => (
                        <tr key={i}>
                          {r.map((c, j) => (
                            <td
                              key={j}
                              class={
                                typeof c === 'number'
                                  ? 'r num'
                                  : typeof c === 'boolean'
                                    ? 'bool'
                                    : ''
                              }
                            >
                              {c === null ? '' : String(c)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {preview.notes.map((n) => (
                  <Notice key={n}>{t(`data.note.${n.split(':')[0]}` as MessageKey)}</Notice>
                ))}
              </>
            )}
          </>
        }
        side={
          <>
            {source === 'xlsx' && preview?.sheets && preview.sheets.length > 1 && (
              <Select<string>
                label={t('data.sheet')}
                value={read.sheet ?? preview.sheet ?? ''}
                onChange={(sheet) => setRead({ ...read, sheet })}
                options={preview.sheets.map((s) => ({ value: s, label: s }))}
              />
            )}
            {textual && (
              <Select<string>
                label={t('data.encoding')}
                value={read.encoding ?? ''}
                onChange={(v) =>
                  setRead({ ...read, encoding: (v || undefined) as Encoding | undefined })
                }
                options={[
                  { value: '', label: t('data.auto') },
                  ...ENCODINGS.map((e) => ({ value: e, label: e })),
                ]}
              />
            )}
            {(source === 'csv' || source === 'tsv') && (
              <Select<string>
                label={t('data.delimiter')}
                value={read.delimiter ?? ''}
                onChange={(delimiter) => setRead({ ...read, delimiter })}
                options={Object.entries(DELIMS).map(([value, k]) => ({
                  value,
                  label: t(k as MessageKey),
                }))}
              />
            )}
            <Check
              label={t('data.header')}
              checked={read.headerRow}
              onChange={(headerRow) => setRead({ ...read, headerRow })}
            />
            {source === 'xlsx' && (
              <Check
                label={t('data.displayed')}
                hint={t('data.displayedHint')}
                checked={!!read.displayed}
                onChange={(displayed) => setRead({ ...read, displayed })}
              />
            )}
            <Choice<DataFormat>
              label={t('data.target')}
              value={target}
              onChange={setTarget}
              // Same format in and out only makes sense for CSV (another separator or encoding).
              options={(['xlsx', 'csv', 'tsv', 'json'] as const)
                .filter((f) => f !== source || f === 'csv')
                .map((f) => ({ value: f, label: f.toUpperCase() }))}
            />
            {target === 'csv' && (
              <>
                <Choice<string>
                  label={t('data.csvDelimiter')}
                  value={write.delimiter}
                  onChange={(delimiter) => setWrite({ ...write, delimiter })}
                  options={[
                    { value: ';', label: t('data.csvSemicolon') },
                    { value: ',', label: t('data.csvComma') },
                  ]}
                />
                <Check
                  label={t('data.bom')}
                  checked={write.bom}
                  onChange={(bom) => setWrite({ ...write, bom })}
                />
              </>
            )}
            {(target === 'csv' || target === 'tsv') && (
              <Check
                label={t('data.guard')}
                hint={t('data.guardHint')}
                checked={write.formulaGuard}
                onChange={(formulaGuard) => setWrite({ ...write, formulaGuard })}
              />
            )}
            {(target === 'json' || target === 'xlsx') && source !== 'xlsx' && source !== 'json' && (
              <Check
                label={t('data.typed')}
                hint={t('data.typedHint')}
                checked={write.typed}
                onChange={(typed) => setWrite({ ...write, typed })}
              />
            )}
            {target === 'json' && (
              <Choice<WriteOptions['jsonShape']>
                label={t('data.shape')}
                value={write.jsonShape}
                onChange={(jsonShape) => setWrite({ ...write, jsonShape })}
                options={[
                  { value: 'objects', label: t('data.shapeObjects') },
                  { value: 'arrays', label: t('data.shapeArrays') },
                ]}
              />
            )}
            {source === 'xlsx' && <p class="hint">{t('data.lossy')}</p>}
            <RunButton label={t('data.run')} disabled={!preview} busy={job.busy} onClick={run} />
            <JobStatus job={job} />
          </>
        }
      />
      {job.state.status === 'done' && <Outputs outputs={job.state.result} />}
    </>
  );
}
