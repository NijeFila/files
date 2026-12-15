import { useEffect, useMemo, useState } from 'preact/hooks';
import { baseName, uniqueName } from '../../core/bytes';
import type { ArchiveListing } from '../../core/archive/zip';
import { toFileError, type FileError } from '../../core/errors';
import { LIMITS } from '../../core/limits';
import { locale, t } from '../../i18n';
import { canPickDirectory } from '../../runtime/capabilities';
import { downloadBlob, pickDirectory, writeToDirectory } from '../../runtime/download';
import { call, kill } from '../../runtime/pool';
import type { ToolDef } from '../../registry/tools';
import {
  acceptFor,
  blobOf,
  Choice,
  ClearAll,
  ErrorNote,
  FileFacts,
  FilePicker,
  FileRows,
  JobStatus,
  Notice,
  Outputs,
  Rejected,
  RunButton,
  size,
  TextInput,
  uid,
  useFiles,
  useJob,
  Workspace,
  type Output,
} from '../components';
import { Icon } from '../icons';

type Props = { tool: ToolDef; initial: File[] };

// ---------- Create ----------

export function ZipCreate({ initial }: Props) {
  const files = useFiles('any', initial);
  const [paths, setPaths] = useState<Record<string, string>>({});
  const [name, setName] = useState('');
  const [level, setLevel] = useState<0 | 6 | 9>(6);
  const job = useJob<{ outputs: Output[]; renamed: number }>();
  const pathOf = (id: string, fallback: string) => paths[id] ?? fallback;
  const total = files.items.reduce((n, i) => n + i.file.size, 0);
  const archiveName =
    (
      name.trim() || (files.items[0] ? baseName(files.items[0].path.split('/')[0]!) : 'files')
    ).replace(/\.zip$/i, '') + '.zip';
  const run = () =>
    job.run(async ({ signal, progress }) => {
      const taken = new Set<string>();
      let renamed = 0;
      const list = files.items.map((it) => {
        const raw =
          pathOf(it.id, it.path)
            .replace(/\\/g, '/')
            .replace(/^\/+/, '')
            .replace(/(^|\/)\.\.(?=\/|$)/g, '$1_') || it.file.name;
        const path = uniqueName(raw, taken);
        if (path !== raw) renamed++;
        return { path, data: it.file, modified: it.file.lastModified };
      });
      const zip = await call<Blob>(
        'archive',
        'create',
        { files: list, level },
        { signal, onProgress: progress },
      );
      return {
        outputs: [
          {
            name: archiveName,
            blob: zip,
            before: total,
            detail: t('arc.entries', { n: list.length }),
          },
        ],
        renamed,
      };
    });
  return (
    <>
      <Workspace
        main={
          <>
            <FilePicker
              multiple
              folder
              onFiles={(f, p) => files.add(f, p)}
              compact={files.items.length > 0}
              label={files.items.length ? t('zip.add') : undefined}
            />
            {files.items.length > 0 && (
              <p class="hint num">
                {t('file.count', { n: files.items.length, size: size(total) })}
              </p>
            )}
            {files.items.length > 1 && <ClearAll onClear={files.clear} />}
            <ul class="rows">
              {files.items.map((it) => (
                <li key={it.id} class="row">
                  <div class="row-main">
                    <input
                      type="text"
                      class="path-input"
                      aria-label={t('zip.rename', { name: it.file.name })}
                      value={pathOf(it.id, it.path)}
                      onInput={(e) => setPaths({ ...paths, [it.id]: e.currentTarget.value })}
                    />
                    <FileFacts item={it} />
                  </div>
                  <div class="row-actions">
                    <button
                      type="button"
                      class="icon-btn"
                      onClick={() => files.remove(it.id)}
                      aria-label={t('file.remove', { name: it.file.name })}
                    >
                      <Icon name="x" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </>
        }
        side={
          <>
            <TextInput
              label={t('zip.name')}
              value={name}
              onChange={setName}
              placeholder={archiveName}
            />
            <Choice<0 | 6 | 9>
              label={t('zip.level')}
              value={level}
              onChange={setLevel}
              options={[
                { value: 6, label: t('zip.levelNormal') },
                { value: 9, label: t('zip.levelMax') },
                { value: 0, label: t('zip.levelNone') },
              ]}
            />
            <p class="hint">{t('zip.levelNote')}</p>
            <RunButton
              label={t('zip.run')}
              disabled={files.items.length === 0}
              busy={job.busy}
              onClick={run}
            />
            <JobStatus job={job} />
          </>
        }
      />
      {job.state.status === 'done' && (
        <>
          <Outputs outputs={job.state.result.outputs} />
          {job.state.result.renamed > 0 && (
            <Notice>{t('zip.duplicate', { n: job.state.result.renamed })}</Notice>
          )}
        </>
      )}
    </>
  );
}

// ---------- Open ----------

type Kind = 'zip' | 'tar' | 'gzip';

export function ArchiveOpen({ initial }: Props) {
  const files = useFiles(['zip', 'tar', 'gzip'], initial);
  const item = files.items[0];
  const [key] = useState(uid);
  const [listing, setListing] = useState<ArchiveListing | null>(null);
  const [error, setError] = useState<FileError | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const job = useJob<{ outputs: Output[]; saved?: number }>();
  const kind = item?.info.format as Kind | undefined;
  useEffect(() => {
    setListing(null);
    setError(null);
    setSelected(new Set());
    if (!item || !kind) return;
    call<ArchiveListing>('archive', 'list', {
      key: `${key}-${item.id}`,
      file: item.file,
      kind,
      name: item.file.name,
    }).then(setListing, (e) => setError(toFileError(e)));
    // The worker keeps the open archive in memory; closing the tool frees it.
    return () => kill('archive');
  }, [item?.id]);
  const extractable = useMemo(
    () =>
      listing?.entries.filter(
        (e) =>
          !e.dir &&
          !e.symlink &&
          !e.special &&
          e.path &&
          !e.encrypted &&
          (e.method === 0 || e.method === 8),
      ) ?? [],
    [listing],
  );
  // Looked up once per row; an archive can list tens of thousands of entries.
  const canExtract = useMemo(() => new Set(extractable.map((e) => e.index)), [extractable]);
  const extract = async (signal: AbortSignal) => {
    const out = await call<{ path: string; bytes: Uint8Array; modified: number | null }[]>(
      'archive',
      'extract',
      {
        key: `${key}-${item!.id}`,
        file: item!.file,
        kind,
        name: item!.file.name,
        indices: [...selected],
      },
      { signal },
    );
    return out.map((o) => ({ path: o.path, data: blobOf(o.bytes, 'application/octet-stream') }));
  };
  const download = () =>
    job.run(async ({ signal }) => {
      const list = await extract(signal);
      const taken = new Set<string>();
      return {
        outputs: list.map((f) => ({
          name: uniqueName(f.path.split('/').pop()!, taken),
          blob: f.data,
          detail: f.path,
        })),
      };
    });
  const toFolder = async () => {
    // The folder is chosen first: after a long extraction the click no longer counts as the
    // user gesture the picker requires.
    let root: FileSystemDirectoryHandle;
    try {
      root = await pickDirectory();
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') void job.run(() => Promise.reject(e));
      return;
    }
    void job.run(async ({ signal }) => ({
      outputs: [],
      saved: await writeToDirectory(root, await extract(signal)),
    }));
  };
  const toZip = () =>
    job.run(async ({ signal }) => {
      const list = await extract(signal);
      const zip = await call<Blob>('archive', 'create', { files: list, level: 6 }, { signal });
      downloadBlob(zip, `${baseName(item!.file.name)}-selection.zip`);
      return { outputs: [] };
    });
  const flag = (e: ArchiveListing['entries'][number]) =>
    e.unsafe
      ? t('arc.unsafe')
      : e.symlink
        ? t('arc.link')
        : e.special
          ? t('arc.special')
          : e.encrypted
            ? t('arc.encrypted')
            : e.method !== 0 && e.method !== 8
              ? t('arc.method', { method: e.method })
              : e.suspicious
                ? t('arc.suspicious')
                : e.executable
                  ? t('arc.program')
                  : e.renamed
                    ? t('arc.renamed')
                    : '';
  return (
    <>
      <Workspace
        main={
          <>
            {!item ? (
              <FilePicker
                accept={acceptFor(['zip', 'tar', 'gzip'])}
                multiple={false}
                onFiles={(f) => files.add(f, undefined, true)}
              />
            ) : (
              <FileRows items={files.items} onRemove={files.remove} />
            )}
            <Rejected list={files.rejected} />
            {error && <ErrorNote error={error} />}
            {listing && (
              <>
                {listing.totalSize > LIMITS.zipTotalBytes && (
                  <Notice kind="warn">{t('arc.big', { size: size(listing.totalSize) })}</Notice>
                )}
                {listing.comment && <p class="hint">{`${t('arc.comment')}: ${listing.comment}`}</p>}
                <div class="table-wrap" tabIndex={0} role="region" aria-label={item?.file.name}>
                  <table class="entries">
                    <caption class="num">{`${t('arc.entries', { n: listing.entries.length })}, ${size(listing.totalSize)}`}</caption>
                    <thead>
                      <tr>
                        <th scope="col">
                          <input
                            type="checkbox"
                            aria-label={t('arc.selectAll')}
                            checked={extractable.length > 0 && selected.size === extractable.length}
                            onChange={(e) =>
                              setSelected(
                                e.currentTarget.checked
                                  ? new Set(extractable.map((x) => x.index))
                                  : new Set(),
                              )
                            }
                          />
                        </th>
                        <th scope="col">{t('arc.name')}</th>
                        <th scope="col" class="r">
                          {t('arc.size')}
                        </th>
                        <th scope="col" class="r">
                          {t('arc.packed')}
                        </th>
                        <th scope="col">{t('arc.modified')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {listing.entries.map((e) => {
                        const can = canExtract.has(e.index);
                        const note = flag(e);
                        return (
                          <tr
                            key={e.index}
                            class={e.dir ? 'dir' : !can ? 'blocked' : e.executable ? 'caution' : ''}
                          >
                            <td>
                              {can && (
                                <input
                                  type="checkbox"
                                  aria-label={e.name}
                                  checked={selected.has(e.index)}
                                  onChange={(ev) => {
                                    const next = new Set(selected);
                                    if (ev.currentTarget.checked) next.add(e.index);
                                    else next.delete(e.index);
                                    setSelected(next);
                                  }}
                                />
                              )}
                            </td>
                            <td>
                              <span class="name">{e.dir ? `${e.name}` : e.name}</span>
                              {note && (
                                <span
                                  class={`tag${e.unsafe || e.symlink || e.suspicious || e.executable ? ' warn' : ''}`}
                                >
                                  {note}
                                </span>
                              )}
                            </td>
                            <td class="r num">{e.dir ? t('arc.folder') : size(e.size)}</td>
                            <td class="r num">{e.dir ? '' : size(e.compressedSize)}</td>
                            <td class="num">
                              {e.modified ? new Date(e.modified).toLocaleString(locale()) : ''}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <Notice>{t('arc.note')}</Notice>
              </>
            )}
          </>
        }
        side={
          <>
            <p class="num">{t('arc.selected', { n: selected.size })}</p>
            <RunButton
              label={t('arc.downloadSelected')}
              disabled={selected.size === 0}
              busy={job.busy}
              onClick={download}
            />
            <button
              type="button"
              class="btn"
              disabled={selected.size === 0 || job.busy}
              onClick={toZip}
            >
              {t('arc.zipSelected')}
            </button>
            {canPickDirectory() && (
              <button
                type="button"
                class="btn"
                disabled={selected.size === 0 || job.busy}
                onClick={toFolder}
              >
                <Icon name="folder" />
                {t('result.saveFolder')}
              </button>
            )}
            <JobStatus job={job} />
          </>
        }
      />
      {job.state.status === 'done' && job.state.result.outputs.length > 0 && (
        <Outputs outputs={job.state.result.outputs} />
      )}
      {job.state.status === 'done' && job.state.result.saved !== undefined && (
        <p class="ok" role="status">
          {t('arc.savedFolder', { n: job.state.result.saved })}
        </p>
      )}
    </>
  );
}
