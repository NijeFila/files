import type { ComponentType } from 'preact';
import type { ToolDef } from '../registry/tools';
import type * as PdfTools from './tools/pdf-tools';

type View = ComponentType<{ tool: ToolDef; initial: File[] }>;
type Loader = () => Promise<View>;

// Each tool's code is its own chunk, fetched when the tool is opened.
const pdfPages: Loader = () => import('./tools/pdf-pages').then((m) => m.default);
const pdf =
  (name: keyof typeof PdfTools): Loader =>
  () =>
    import('./tools/pdf-tools').then((m) => m[name] as View);
const img =
  (name: 'ImageBatch' | 'ImageEdit' | 'ImageMetadata'): Loader =>
  () =>
    import('./tools/image-tools').then((m) => m[name]);
const compose =
  (name: 'ImagesToPdf' | 'EmailDocuments'): Loader =>
  () =>
    import('./tools/compose-tools').then((m) => m[name]);
const web =
  (name: 'WebImages' | 'WebFavicon' | 'WebOgImage'): Loader =>
  () =>
    import('./tools/web-tools').then((m) => m[name]);
const media =
  (name: 'AudioConvert' | 'VideoConvert'): Loader =>
  () =>
    import('./tools/media-tools').then((m) => m[name]);
const archive =
  (name: 'ZipCreate' | 'ArchiveOpen'): Loader =>
  () =>
    import('./tools/archive-tools').then((m) => m[name]);

export const VIEWS: Record<string, Loader> = {
  'email-documents': compose('EmailDocuments'),
  'photos-to-pdf': compose('ImagesToPdf'),
  'pdf-merge': pdf('PdfMerge'),
  'pdf-organize': pdfPages,
  'pdf-split': pdfPages,
  'pdf-extract': pdfPages,
  'pdf-delete': pdfPages,
  'pdf-rotate': pdfPages,
  'pdf-compress': pdf('PdfCompress'),
  'images-to-pdf': compose('ImagesToPdf'),
  'pdf-to-images': pdf('PdfToImages'),
  'pdf-page-numbers': pdf('PdfPageNumbers'),
  'pdf-watermark': pdf('PdfWatermark'),
  'pdf-protect': pdf('PdfProtect'),
  'pdf-unlock': pdf('PdfUnlock'),
  'pdf-info': pdf('PdfInfo'),
  'image-convert': img('ImageBatch'),
  'image-compress': img('ImageBatch'),
  'image-resize': img('ImageBatch'),
  'image-edit': img('ImageEdit'),
  'image-metadata': img('ImageMetadata'),
  ocr: () => import('./tools/ocr').then((m) => m.default),
  'zip-create': archive('ZipCreate'),
  'archive-open': archive('ArchiveOpen'),
  'data-convert': () => import('./tools/data-tool').then((m) => m.default),
  'web-images': web('WebImages'),
  'web-favicon': web('WebFavicon'),
  'web-og-image': web('WebOgImage'),
  'audio-convert': media('AudioConvert'),
  'video-convert': media('VideoConvert'),
};
