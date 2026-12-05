import type { FormatId } from '../core/formats';

export type Category = 'workflow' | 'pdf' | 'image' | 'ocr' | 'archive' | 'data' | 'web' | 'media';

export const CATEGORIES: Category[] = [
  'workflow',
  'pdf',
  'image',
  'ocr',
  'archive',
  'data',
  'web',
  'media',
];

/** Browser features a tool cannot work without. Checked at run time; see runtime/capabilities. */
export type Capability =
  'wasm' | 'offscreenCanvas' | 'moduleWorkers' | 'webCodecsAudio' | 'webCodecsVideo';

/** Libraries doing the work, for the docs and the integration registry. */
export type Engine =
  | 'qpdf'
  | 'pdf-lib'
  | 'pdf.js'
  | 'mozjpeg'
  | 'libwebp'
  | 'libavif'
  | 'oxipng'
  | 'squoosh-resize'
  | 'libheif'
  | 'exifreader'
  | 'tesseract'
  | 'fflate'
  | 'papaparse'
  | 'sheetjs'
  | 'mediabunny'
  | 'webcodecs'
  | 'lame'
  | 'libflac'
  | 'ffmpeg-aac'
  | 'browser';

export interface ToolDef {
  id: string;
  category: Category;
  /** Also listed under Workflows: goal-oriented tools that combine several steps. */
  workflow?: boolean;
  inputs: FormatId[];
  outputs: FormatId[];
  engines: Engine[];
  requires: Capability[];
  /** Accepts several files at once. */
  multiple: boolean;
  /** Extra search terms in both languages (names and descriptions are searched too). */
  keywords: string;
}

const RASTER: FormatId[] = ['jpeg', 'png', 'webp', 'avif', 'heic', 'gif', 'bmp'];
const IMG_ENC: Engine[] = [
  'browser',
  'libheif',
  'mozjpeg',
  'libwebp',
  'libavif',
  'oxipng',
  'squoosh-resize',
];
const AUDIO: FormatId[] = ['mp3', 'wav', 'flac', 'ogg', 'm4a', 'mp4', 'mov', 'webm', 'mkv'];
const BASE: Capability[] = ['wasm', 'moduleWorkers'];

export const TOOLS: ToolDef[] = [
  {
    id: 'email-documents',
    category: 'workflow',
    inputs: ['pdf', ...RASTER],
    outputs: ['pdf'],
    engines: ['qpdf', 'pdf-lib', 'pdf.js', ...IMG_ENC],
    requires: [...BASE, 'offscreenCanvas'],
    multiple: true,
    keywords: 'email mail attachment send prilog pošalji imejl spoji smanji',
  },
  {
    id: 'photos-to-pdf',
    category: 'workflow',
    inputs: RASTER,
    outputs: ['pdf'],
    engines: ['pdf-lib', ...IMG_ENC],
    requires: [...BASE, 'offscreenCanvas'],
    multiple: true,
    keywords: 'scan photos document fotografije dokument sken slike stranice',
  },

  {
    id: 'pdf-merge',
    category: 'pdf',
    inputs: ['pdf'],
    outputs: ['pdf'],
    engines: ['qpdf', 'pdf.js'],
    requires: BASE,
    multiple: true,
    keywords: 'combine join spoji spajanje kombinuj',
  },
  {
    id: 'pdf-organize',
    category: 'pdf',
    inputs: ['pdf'],
    outputs: ['pdf'],
    engines: ['qpdf', 'pdf.js'],
    requires: BASE,
    multiple: false,
    keywords: 'reorder sort move rearrange raspored redosled premesti',
  },
  {
    id: 'pdf-split',
    category: 'pdf',
    inputs: ['pdf'],
    outputs: ['pdf', 'zip'],
    engines: ['qpdf', 'pdf.js'],
    requires: BASE,
    multiple: false,
    keywords: 'separate divide podeli razdvoji',
  },
  {
    id: 'pdf-extract',
    category: 'pdf',
    inputs: ['pdf'],
    outputs: ['pdf'],
    engines: ['qpdf', 'pdf.js'],
    requires: BASE,
    multiple: false,
    keywords: 'select pages izdvoji izaberi stranice',
  },
  {
    id: 'pdf-delete',
    category: 'pdf',
    inputs: ['pdf'],
    outputs: ['pdf'],
    engines: ['qpdf', 'pdf.js'],
    requires: BASE,
    multiple: false,
    keywords: 'remove pages obriši ukloni stranice',
  },
  {
    id: 'pdf-rotate',
    category: 'pdf',
    inputs: ['pdf'],
    outputs: ['pdf'],
    engines: ['qpdf', 'pdf.js'],
    requires: BASE,
    multiple: false,
    keywords: 'turn orientation okreni rotiraj',
  },
  {
    id: 'pdf-compress',
    category: 'pdf',
    inputs: ['pdf'],
    outputs: ['pdf'],
    engines: ['qpdf', 'pdf-lib', 'mozjpeg'],
    requires: [...BASE, 'offscreenCanvas'],
    multiple: false,
    keywords: 'smaller reduce size optimize smanji kompresuj veličina',
  },
  {
    id: 'images-to-pdf',
    category: 'pdf',
    inputs: RASTER,
    outputs: ['pdf'],
    engines: ['pdf-lib', ...IMG_ENC],
    requires: [...BASE, 'offscreenCanvas'],
    multiple: true,
    keywords: 'jpg to pdf picture slike u pdf',
  },
  {
    id: 'pdf-to-images',
    category: 'pdf',
    inputs: ['pdf'],
    outputs: ['png', 'jpeg', 'webp', 'zip'],
    engines: ['pdf.js', 'mozjpeg', 'libwebp', 'oxipng'],
    requires: [...BASE, 'offscreenCanvas'],
    multiple: false,
    keywords: 'pdf to jpg png export pages pdf u sliku',
  },
  {
    id: 'pdf-page-numbers',
    category: 'pdf',
    inputs: ['pdf'],
    outputs: ['pdf'],
    engines: ['pdf-lib', 'qpdf'],
    requires: BASE,
    multiple: false,
    keywords: 'numbering pagination numeracija brojevi strana',
  },
  {
    id: 'pdf-watermark',
    category: 'pdf',
    inputs: ['pdf'],
    outputs: ['pdf'],
    engines: ['pdf-lib', 'qpdf'],
    requires: BASE,
    multiple: false,
    keywords: 'stamp draft confidential vodeni žig pečat',
  },
  {
    id: 'pdf-protect',
    category: 'pdf',
    inputs: ['pdf'],
    outputs: ['pdf'],
    engines: ['qpdf'],
    requires: BASE,
    multiple: false,
    keywords: 'password encrypt lock šifra lozinka zaključaj',
  },
  {
    id: 'pdf-unlock',
    category: 'pdf',
    inputs: ['pdf'],
    outputs: ['pdf'],
    engines: ['qpdf'],
    requires: BASE,
    multiple: false,
    keywords: 'remove password decrypt otključaj ukloni lozinku',
  },
  {
    id: 'pdf-info',
    category: 'pdf',
    inputs: ['pdf'],
    outputs: [],
    engines: ['pdf.js', 'qpdf'],
    requires: BASE,
    multiple: false,
    keywords: 'properties metadata details svojstva podaci',
  },

  {
    id: 'image-convert',
    category: 'image',
    inputs: RASTER,
    outputs: ['jpeg', 'png', 'webp', 'avif'],
    engines: IMG_ENC,
    requires: [...BASE, 'offscreenCanvas'],
    multiple: true,
    keywords: 'heic to jpg webp avif png format konvertuj pretvori',
  },
  {
    id: 'image-compress',
    category: 'image',
    inputs: RASTER,
    outputs: ['jpeg', 'png', 'webp', 'avif'],
    engines: IMG_ENC,
    requires: [...BASE, 'offscreenCanvas'],
    multiple: true,
    keywords: 'smaller optimize quality smanji kompresuj',
  },
  {
    id: 'image-resize',
    category: 'image',
    inputs: RASTER,
    outputs: ['jpeg', 'png', 'webp', 'avif'],
    engines: IMG_ENC,
    requires: [...BASE, 'offscreenCanvas'],
    multiple: true,
    keywords: 'scale dimensions pixels promeni veličinu dimenzije',
  },
  {
    id: 'image-edit',
    category: 'image',
    inputs: RASTER,
    outputs: ['jpeg', 'png', 'webp', 'avif'],
    engines: IMG_ENC,
    requires: [...BASE, 'offscreenCanvas'],
    multiple: false,
    keywords: 'crop rotate flip mirror iseci okreni preslikaj',
  },
  {
    id: 'image-metadata',
    category: 'image',
    workflow: true,
    inputs: ['jpeg', 'png', 'webp', 'heic', 'avif'],
    outputs: ['jpeg', 'png', 'webp'],
    engines: ['exifreader', 'browser'],
    requires: BASE,
    multiple: true,
    keywords: 'exif gps location privacy lokacija privatnost metapodaci',
  },

  {
    id: 'ocr',
    category: 'ocr',
    inputs: ['pdf', ...RASTER],
    outputs: ['txt'],
    engines: ['tesseract', 'pdf.js', ...IMG_ENC],
    requires: [...BASE, 'offscreenCanvas'],
    multiple: true,
    keywords: 'text recognition scan copy tekst prepoznavanje skeniran ćirilica latinica',
  },

  {
    id: 'zip-create',
    category: 'archive',
    workflow: true,
    inputs: [],
    outputs: ['zip'],
    engines: ['fflate'],
    requires: BASE,
    multiple: true,
    keywords: 'compress pack share arhiva spakuj podeli',
  },
  {
    id: 'archive-open',
    category: 'archive',
    inputs: ['zip', 'tar', 'gzip'],
    outputs: [],
    engines: ['fflate'],
    requires: BASE,
    multiple: false,
    keywords: 'unzip extract open raspakuj otvori',
  },

  {
    id: 'data-convert',
    category: 'data',
    inputs: ['csv', 'tsv', 'json', 'xlsx'],
    outputs: ['csv', 'tsv', 'json', 'xlsx'],
    engines: ['papaparse', 'sheetjs'],
    requires: BASE,
    multiple: false,
    keywords: 'excel spreadsheet table tabela konverzija',
  },

  {
    id: 'web-images',
    category: 'web',
    workflow: true,
    inputs: RASTER,
    outputs: ['avif', 'webp', 'jpeg', 'png', 'zip'],
    engines: [...IMG_ENC, 'fflate'],
    requires: [...BASE, 'offscreenCanvas'],
    multiple: true,
    keywords: 'responsive srcset website optimize sajt',
  },
  {
    id: 'web-favicon',
    category: 'web',
    inputs: [...RASTER, 'svg'],
    outputs: ['ico', 'png', 'zip'],
    engines: ['browser', 'oxipng', 'fflate'],
    requires: [...BASE, 'offscreenCanvas'],
    multiple: false,
    keywords: 'icon pwa manifest apple touch ikonica',
  },
  {
    id: 'web-og-image',
    category: 'web',
    inputs: RASTER,
    outputs: ['jpeg', 'png'],
    engines: IMG_ENC,
    requires: [...BASE, 'offscreenCanvas'],
    multiple: false,
    keywords: 'open graph facebook share social preview',
  },

  {
    id: 'audio-convert',
    category: 'media',
    inputs: AUDIO,
    outputs: ['mp3', 'wav', 'flac', 'ogg', 'm4a'],
    engines: ['mediabunny', 'webcodecs', 'lame', 'libflac', 'ffmpeg-aac'],
    requires: [...BASE, 'webCodecsAudio'],
    multiple: true,
    keywords: 'mp3 wav flac sound zvuk muzika',
  },
  {
    id: 'video-convert',
    category: 'media',
    inputs: ['mp4', 'mov', 'webm', 'mkv'],
    outputs: ['mp4', 'webm'],
    engines: ['mediabunny', 'webcodecs', 'ffmpeg-aac'],
    requires: [...BASE, 'webCodecsVideo', 'webCodecsAudio'],
    multiple: false,
    keywords: 'compress smaller mp4 movie snimak video smanji',
  },
];

export const toolById = new Map(TOOLS.map((t) => [t.id, t]));

export function toolRoute(id: string): string {
  return `#/t/${id}`;
}
