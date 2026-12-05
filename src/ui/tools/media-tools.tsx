import { useEffect, useState } from 'preact/hooks';
import { baseName, uniqueName } from '../../core/bytes';
import { toFileError, type FileError } from '../../core/errors';
import type { FormatId } from '../../core/formats';
import { t } from '../../i18n';
import { call } from '../../runtime/pool';
import type { ToolDef } from '../../registry/tools';
import type { MediaOptions, MediaTarget } from '../../workers/media.worker';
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
  useFiles,
  useJob,
  Workspace,
  type Output,
} from '../components';

type Props = { tool: ToolDef; initial: File[] };

interface Probe {
  mime: string;
  duration: number;
  video: { codec: string | null; width: number; height: number; decodable: boolean } | null;
  audio: { codec: string | null; channels: number; sampleRate: number; decodable: boolean } | null;
}

interface Caps {
  audio: string[];
  video: string[];
}

const AUDIO_IN: FormatId[] = ['mp3', 'wav', 'flac', 'ogg', 'm4a', 'mp4', 'mov', 'webm', 'mkv'];
const VIDEO_IN: FormatId[] = ['mp4', 'mov', 'webm', 'mkv'];
const NEEDS: Record<MediaTarget, string> = {
  mp3: 'mp3',
  wav: 'pcm-s16',
  flac: 'flac',
  ogg: 'opus',
  m4a: 'aac',
  mp4: 'avc',
  webm: 'vp9',
};
const LABEL: Record<MediaTarget, string> = {
  mp3: 'MP3',
  wav: 'WAV',
  flac: 'FLAC',
  ogg: 'Ogg Opus',
  m4a: 'M4A (AAC)',
  mp4: 'MP4 (H.264 + AAC)',
  webm: 'WebM (VP9 + Opus)',
};

function duration(s: number): string {
  const m = Math.floor(s / 60);
  const sec = Math.round(s % 60);
  return `${m}:${String(sec).padStart(2, '0')}`;
}

function useMedia(items: ReturnType<typeof useFiles>['items']) {
  const [caps, setCaps] = useState<Caps | null>(null);
  const [probes, setProbes] = useState<Record<string, Probe | FileError>>({});
  useEffect(() => {
    void call<Caps>('media', 'capabilities', {}).then(setCaps, () =>
      setCaps({ audio: [], video: [] }),
    );
  }, []);
  useEffect(() => {
    for (const it of items) {
      if (probes[it.id]) continue;
      call<Probe>('media', 'probe', { file: it.file }).then(
        (p) => setProbes((x) => ({ ...x, [it.id]: p })),
        (e) => setProbes((x) => ({ ...x, [it.id]: toFileError(e) })),
      );
    }
  }, [items]);
  return { caps, probes };
}

function ProbeFacts({ p, name }: { p?: Probe | FileError; name: string }) {
  if (!p) return <span class="hint">{t('job.working')}</span>;
  if ('code' in p) return <ErrorNote error={p} />;
  const bad =
    (p.audio && !p.audio.decodable && p.audio) || (p.video && !p.video.decodable && p.video);
  return (
    <span class="facts num">
      <span>{t('media.duration', { time: duration(p.duration) })}</span>
      {p.video && <span>{`${p.video.codec ?? '?'} ${p.video.width} × ${p.video.height}`}</span>}
      {p.audio && <span>{`${p.audio.codec ?? '?'} ${p.audio.sampleRate / 1000} kHz`}</span>}
      {bad && (
        <span class="tag warn">{t('media.decodeFail', { codec: bad.codec ?? '?', name })}</span>
      )}
    </span>
  );
}

async function convert(
  file: File,
  options: MediaOptions,
  signal: AbortSignal,
  progress: (p: { done: number; total: number }) => void,
) {
  return call<{ bytes: Uint8Array; mime: string; ext: string }>(
    'media',
    'convert',
    { file, options },
    { signal, onProgress: progress },
  );
}

export function AudioConvert({ initial }: Props) {
  const files = useFiles(AUDIO_IN, initial);
  const { caps, probes } = useMedia(files.items);
  const [target, setTarget] = useState<MediaTarget>('mp3');
  const [bitrate, setBitrate] = useState(192);
  const [rate, setRate] = useState('keep');
  const [mono, setMono] = useState(false);
  const job = useJob<Output[]>();
  const can = (tgt: MediaTarget) => !!caps?.audio.includes(NEEDS[tgt]);
  const run = () =>
    job.run(async ({ signal, progress }) => {
      const outputs: Output[] = [];
      const taken = new Set<string>();
      for (const [i, it] of files.items.entries()) {
        const r = await convert(
          it.file,
          { target, bitrate, sampleRate: rate === 'keep' ? undefined : Number(rate), mono },
          signal,
          (p) => progress({ done: i * 1000 + p.done, total: files.items.length * 1000 }),
        );
        outputs.push({
          name: uniqueName(`${baseName(it.file.name)}.${r.ext}`, taken),
          blob: blobOf(r.bytes, r.mime),
          before: it.file.size,
        });
      }
      return outputs;
    });
  const lossless = target === 'wav' || target === 'flac';
  return (
    <>
      <Workspace
        main={
          <>
            <FilePicker
              accept={acceptFor(AUDIO_IN)}
              multiple
              onFiles={(f) => files.add(f)}
              compact={files.items.length > 0}
              label={files.items.length ? t('picker.add') : undefined}
            />
            <Rejected list={files.rejected} />
            <FileRows
              items={files.items}
              onRemove={files.remove}
              extra={(it) => <ProbeFacts p={probes[it.id]} name={it.file.name} />}
            />
          </>
        }
        side={
          <>
            <Choice<MediaTarget>
              label={t('media.target')}
              value={target}
              onChange={setTarget}
              options={(['mp3', 'm4a', 'ogg', 'flac', 'wav'] as const).map((f) => ({
                value: f,
                label: `${LABEL[f]}${f === 'flac' || f === 'wav' ? ` (${t('media.lossless')})` : ''}`,
                disabled: caps !== null && !can(f),
                desc: caps && !can(f) ? t('media.unsupported', { format: LABEL[f] }) : undefined,
              }))}
            />
            {!lossless && (
              <Select<string>
                label={t('media.bitrate')}
                value={String(bitrate)}
                onChange={(v) => setBitrate(Number(v))}
                options={[96, 128, 160, 192, 256, 320].map((b) => ({
                  value: String(b),
                  label: `${b} kbit/s`,
                }))}
              />
            )}
            <Select<string>
              label={t('media.sampleRate')}
              value={rate}
              onChange={setRate}
              options={[
                { value: 'keep', label: t('media.keep') },
                { value: '44100', label: '44.1 kHz' },
                { value: '48000', label: '48 kHz' },
              ]}
            />
            <Check label={t('media.mono')} checked={mono} onChange={setMono} />
            <RunButton
              label={t('media.run', { n: Math.max(1, files.items.length) })}
              disabled={files.items.length === 0 || !can(target)}
              busy={job.busy}
              onClick={run}
            />
            <JobStatus job={job} />
          </>
        }
      />
      {job.state.status === 'done' && <Outputs outputs={job.state.result} zipName="audio.zip" />}
    </>
  );
}

export function VideoConvert({ initial }: Props) {
  const files = useFiles(VIDEO_IN, initial);
  const item = files.items[0];
  const { caps, probes } = useMedia(files.items);
  const [target, setTarget] = useState<MediaTarget>('mp4');
  const [height, setHeight] = useState('720');
  const [quality, setQuality] = useState<'high' | 'medium' | 'low'>('medium');
  const [removeAudio, setRemoveAudio] = useState(false);
  const job = useJob<Output[]>();
  const can = (tgt: MediaTarget) =>
    !!caps?.video.includes(NEEDS[tgt]) &&
    (removeAudio || !!caps?.audio.includes(tgt === 'mp4' ? 'aac' : 'opus'));
  const run = () =>
    job.run(async ({ signal, progress }) => {
      if (!item) return [];
      const r = await convert(
        item.file,
        {
          target,
          bitrate: 128,
          maxHeight: height === 'keep' ? undefined : Number(height),
          videoQuality: quality,
          removeAudio,
        },
        signal,
        (p) => progress({ ...p }),
      );
      // Name the file after the height it really has: a 360p source asked for "720p" stays 360p.
      const p = probes[item.id];
      const srcHeight = p && !('code' in p) ? p.video?.height : undefined;
      const outHeight =
        height === 'keep' ? srcHeight : Math.min(Number(height), srcHeight ?? Number(height));
      return [
        {
          name: `${baseName(item.file.name)}${outHeight ? `-${outHeight}p` : ''}.${r.ext}`,
          blob: blobOf(r.bytes, r.mime),
          before: item.file.size,
        },
      ];
    });
  return (
    <>
      <Workspace
        main={
          <>
            {!item ? (
              <FilePicker
                accept={acceptFor(VIDEO_IN)}
                multiple={false}
                onFiles={(f) => files.add(f, undefined, true)}
              />
            ) : (
              <FileRows
                items={files.items}
                onRemove={files.remove}
                extra={(it) => <ProbeFacts p={probes[it.id]} name={it.file.name} />}
              />
            )}
            <Rejected list={files.rejected} />
            <Notice>{t('media.videoNote')}</Notice>
          </>
        }
        side={
          <>
            <Choice<MediaTarget>
              label={t('media.target')}
              value={target}
              onChange={setTarget}
              options={(['mp4', 'webm'] as const).map((f) => ({
                value: f,
                label: LABEL[f],
                disabled: caps !== null && !can(f),
                desc: caps && !can(f) ? t('media.unsupported', { format: LABEL[f] }) : undefined,
              }))}
            />
            <Select<string>
              label={t('media.resolution')}
              value={height}
              onChange={setHeight}
              options={[
                { value: 'keep', label: t('media.keep') },
                { value: '1080', label: '1080p' },
                { value: '720', label: '720p' },
                { value: '480', label: '480p' },
              ]}
            />
            <Choice<'high' | 'medium' | 'low'>
              label={t('media.qualityLabel')}
              value={quality}
              onChange={setQuality}
              options={[
                { value: 'high', label: t('media.high') },
                { value: 'medium', label: t('media.medium') },
                { value: 'low', label: t('media.low') },
              ]}
            />
            <Check label={t('media.removeAudio')} checked={removeAudio} onChange={setRemoveAudio} />
            <RunButton
              label={t('media.run', { n: 1 })}
              disabled={!item || !can(target)}
              busy={job.busy}
              onClick={run}
            />
            <JobStatus job={job} />
          </>
        }
      />
      {job.state.status === 'done' && <Outputs outputs={job.state.result} />}
    </>
  );
}
