import {
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  canEncodeAudio,
  Conversion,
  FlacOutputFormat,
  getEncodableAudioCodecs,
  getEncodableVideoCodecs,
  Input,
  Mp3OutputFormat,
  Mp4OutputFormat,
  OggOutputFormat,
  Output,
  QUALITY_HIGH,
  QUALITY_LOW,
  QUALITY_MEDIUM,
  WavOutputFormat,
  WebMOutputFormat,
  type AudioCodec,
  type OutputFormat,
  type VideoCodec,
} from 'mediabunny';
import { FileError } from '../core/errors';
import { LIMITS } from '../core/limits';
import { serve, transfer } from './serve';

// WebCodecs has no MP3 or FLAC encoder in any browser, and AAC only in some: these WASM encoders
// (LAME, libFLAC, FFmpeg's native AAC) fill the gaps and are used only when the browser lacks one.
// Each is loaded as its own file when first needed, which also keeps the LGPL ones (LAME, FFmpeg)
// separate and replaceable, as their license asks.
let registering: Promise<void> | null = null;
function register(): Promise<void> {
  registering ??= (async () => {
    const [mp3, flac] = await Promise.all([
      import('@mediabunny/mp3-encoder'),
      import('@mediabunny/flac-encoder'),
    ]);
    mp3.registerMp3Encoder();
    flac.registerFlacEncoder();
    if (!(await canEncodeAudio('aac')))
      (await import('@mediabunny/aac-encoder')).registerAacEncoder();
  })();
  return registering;
}

export type MediaTarget = 'mp3' | 'wav' | 'flac' | 'ogg' | 'm4a' | 'mp4' | 'webm';

const AUDIO_CODEC: Record<MediaTarget, AudioCodec> = {
  mp3: 'mp3',
  wav: 'pcm-s16',
  flac: 'flac',
  ogg: 'opus',
  m4a: 'aac',
  mp4: 'aac',
  webm: 'opus',
};
const VIDEO_CODEC: Partial<Record<MediaTarget, VideoCodec>> = { mp4: 'avc', webm: 'vp9' };

function outputFormat(t: MediaTarget): OutputFormat {
  switch (t) {
    case 'mp3':
      return new Mp3OutputFormat();
    case 'wav':
      return new WavOutputFormat();
    case 'flac':
      return new FlacOutputFormat();
    case 'ogg':
      return new OggOutputFormat();
    case 'webm':
      return new WebMOutputFormat();
    case 'm4a':
    case 'mp4':
      return new Mp4OutputFormat({ fastStart: 'in-memory' });
  }
}

export interface MediaOptions {
  target: MediaTarget;
  /** Audio bitrate in kbit/s for lossy targets. */
  bitrate: number;
  /** Keep when undefined. */
  sampleRate?: number;
  mono?: boolean;
  /** Video: largest output height; the width follows the aspect ratio. */
  maxHeight?: number;
  videoQuality?: 'high' | 'medium' | 'low';
  removeAudio?: boolean;
}

serve({
  async capabilities() {
    await register();
    await new Promise((r) => setTimeout(r, 0));
    const hasWebCodecs = typeof AudioEncoder !== 'undefined' || typeof VideoEncoder !== 'undefined';
    const audio = await getEncodableAudioCodecs(['mp3', 'aac', 'opus', 'flac', 'pcm-s16']);
    const video =
      typeof VideoEncoder === 'undefined'
        ? []
        : await getEncodableVideoCodecs(['avc', 'vp9'], { width: 1280, height: 720 });
    return {
      hasWebCodecs,
      audio,
      video,
      decoders: typeof AudioDecoder !== 'undefined' && typeof VideoDecoder !== 'undefined',
    };
  },

  async probe({ file }: { file: Blob }) {
    const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    try {
      if (!(await input.canRead())) throw new FileError('unsupported', { detail: 'container' });
      const [video, audio, duration, mime] = await Promise.all([
        input.getPrimaryVideoTrack(),
        input.getPrimaryAudioTrack(),
        input.computeDuration(),
        input.getMimeType(),
      ]);
      return {
        mime,
        duration,
        video: video
          ? {
              codec: video.codec,
              width: video.squarePixelWidth,
              height: video.squarePixelHeight,
              rotation: video.rotation,
              decodable: await video.canDecode(),
            }
          : null,
        audio: audio
          ? {
              codec: audio.codec,
              channels: audio.numberOfChannels,
              sampleRate: audio.sampleRate,
              decodable: await audio.canDecode(),
            }
          : null,
      };
    } finally {
      input.dispose();
    }
  },

  async convert({ file, options }: { file: Blob; options: MediaOptions }, ctx) {
    await register();
    if (file.size > LIMITS.mediaFileBytes)
      throw new FileError('tooLarge', { size: file.size, limit: LIMITS.mediaFileBytes });
    const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    const target = new BufferTarget();
    const output = new Output({ format: outputFormat(options.target), target });
    const videoCodec = VIDEO_CODEC[options.target];
    const quality =
      options.videoQuality === 'low'
        ? QUALITY_LOW
        : options.videoQuality === 'high'
          ? QUALITY_HIGH
          : QUALITY_MEDIUM;
    try {
      const conversion = await Conversion.init({
        input,
        output,
        video: videoCodec
          ? (track) => {
              const h = track.squarePixelHeight;
              const scale = options.maxHeight && h > options.maxHeight ? options.maxHeight / h : 1;
              // Encoders want even dimensions.
              const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
              return {
                codec: videoCodec,
                bitrate: quality,
                width: even(track.squarePixelWidth * scale),
                height: even(h * scale),
                fit: 'contain',
              };
            }
          : { discard: true },
        audio: options.removeAudio
          ? { discard: true }
          : {
              codec: AUDIO_CODEC[options.target],
              bitrate:
                options.target === 'wav' || options.target === 'flac'
                  ? undefined
                  : options.bitrate * 1000,
              sampleRate: options.sampleRate,
              numberOfChannels: options.mono ? 1 : undefined,
            },
      });
      if (!conversion.isValid) {
        const reasons = conversion.discardedTracks.map((d) => d.reason).join(', ');
        throw new FileError(conversion.utilizedTracks.length ? 'mediaCodec' : 'mediaNoTracks', {
          detail: reasons,
        });
      }
      conversion.onProgress = (p) => ctx.progress({ done: Math.round(p * 1000), total: 1000 });
      await conversion.execute();
      const bytes = new Uint8Array(target.buffer!);
      return transfer(
        {
          bytes,
          mime: output.format.mimeType,
          ext: output.format.fileExtension.replace(/^\./, ''),
        },
        [bytes.buffer],
      );
    } finally {
      input.dispose();
    }
  },
});
