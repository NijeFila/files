export type CompressMode = 'lossless' | 'balanced' | 'strong' | 'custom';

export interface CompressOptions {
  mode: CompressMode;
  /** Target resolution for photos, relative to the largest page. Used by lossy modes. */
  dpi: number;
  /** JPEG quality 1-100 for re-encoded photos. */
  quality: number;
}

export const COMPRESS_PRESETS: Record<Exclude<CompressMode, 'custom'>, CompressOptions> = {
  lossless: { mode: 'lossless', dpi: 0, quality: 0 },
  balanced: { mode: 'balanced', dpi: 150, quality: 75 },
  strong: { mode: 'strong', dpi: 100, quality: 60 },
};
