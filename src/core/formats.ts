export type FormatKind =
  | 'pdf'
  | 'image'
  | 'archive'
  | 'data'
  | 'text'
  | 'audio'
  | 'video'
  | 'office'
  | 'program'
  | 'unknown';

export interface FormatInfo {
  label: string;
  kind: FormatKind;
  mime: string;
  ext: string[];
}

export const FORMATS = {
  pdf: { label: 'PDF', kind: 'pdf', mime: 'application/pdf', ext: ['pdf'] },
  jpeg: { label: 'JPEG', kind: 'image', mime: 'image/jpeg', ext: ['jpg', 'jpeg', 'jfif'] },
  png: { label: 'PNG', kind: 'image', mime: 'image/png', ext: ['png', 'apng'] },
  webp: { label: 'WebP', kind: 'image', mime: 'image/webp', ext: ['webp'] },
  avif: { label: 'AVIF', kind: 'image', mime: 'image/avif', ext: ['avif'] },
  heic: { label: 'HEIC', kind: 'image', mime: 'image/heic', ext: ['heic', 'heif', 'hif'] },
  gif: { label: 'GIF', kind: 'image', mime: 'image/gif', ext: ['gif'] },
  bmp: { label: 'BMP', kind: 'image', mime: 'image/bmp', ext: ['bmp', 'dib'] },
  ico: { label: 'ICO', kind: 'image', mime: 'image/x-icon', ext: ['ico'] },
  svg: { label: 'SVG', kind: 'image', mime: 'image/svg+xml', ext: ['svg'] },
  tiff: { label: 'TIFF', kind: 'image', mime: 'image/tiff', ext: ['tif', 'tiff'] },
  zip: { label: 'ZIP', kind: 'archive', mime: 'application/zip', ext: ['zip'] },
  gzip: { label: 'GZIP', kind: 'archive', mime: 'application/gzip', ext: ['gz', 'tgz'] },
  tar: { label: 'TAR', kind: 'archive', mime: 'application/x-tar', ext: ['tar'] },
  rar: { label: 'RAR', kind: 'archive', mime: 'application/vnd.rar', ext: ['rar'] },
  '7z': { label: '7z', kind: 'archive', mime: 'application/x-7z-compressed', ext: ['7z'] },
  csv: { label: 'CSV', kind: 'data', mime: 'text/csv', ext: ['csv'] },
  tsv: { label: 'TSV', kind: 'data', mime: 'text/tab-separated-values', ext: ['tsv', 'tab'] },
  json: { label: 'JSON', kind: 'data', mime: 'application/json', ext: ['json', 'geojson'] },
  xlsx: {
    label: 'XLSX',
    kind: 'data',
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ext: ['xlsx', 'xlsm'],
  },
  txt: { label: 'Text', kind: 'text', mime: 'text/plain', ext: ['txt', 'text', 'md', 'log'] },
  docx: {
    label: 'DOCX',
    kind: 'office',
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ext: ['docx'],
  },
  pptx: {
    label: 'PPTX',
    kind: 'office',
    mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    ext: ['pptx'],
  },
  odf: {
    label: 'OpenDocument',
    kind: 'office',
    mime: 'application/vnd.oasis.opendocument',
    ext: ['odt', 'ods', 'odp'],
  },
  ole: {
    label: 'Office 97–2003',
    kind: 'office',
    mime: 'application/x-ole-storage',
    ext: ['doc', 'xls', 'ppt', 'msg'],
  },
  mp3: { label: 'MP3', kind: 'audio', mime: 'audio/mpeg', ext: ['mp3'] },
  wav: { label: 'WAV', kind: 'audio', mime: 'audio/wav', ext: ['wav', 'wave'] },
  flac: { label: 'FLAC', kind: 'audio', mime: 'audio/flac', ext: ['flac'] },
  ogg: { label: 'Ogg', kind: 'audio', mime: 'audio/ogg', ext: ['ogg', 'oga', 'opus'] },
  m4a: { label: 'M4A', kind: 'audio', mime: 'audio/mp4', ext: ['m4a', 'aac', 'm4b'] },
  mp4: { label: 'MP4', kind: 'video', mime: 'video/mp4', ext: ['mp4', 'm4v', '3gp'] },
  mov: { label: 'MOV', kind: 'video', mime: 'video/quicktime', ext: ['mov', 'qt'] },
  webm: { label: 'WebM', kind: 'video', mime: 'video/webm', ext: ['webm'] },
  mkv: { label: 'MKV', kind: 'video', mime: 'video/x-matroska', ext: ['mkv'] },
  exe: {
    label: 'Program',
    kind: 'program',
    mime: 'application/octet-stream',
    ext: ['exe', 'dll', 'msi', 'scr', 'com'],
  },
  elf: { label: 'Program', kind: 'program', mime: 'application/octet-stream', ext: ['so', 'bin'] },
} as const satisfies Record<string, FormatInfo>;

export type FormatId = keyof typeof FORMATS;

export function formatInfo(id: FormatId): FormatInfo {
  return FORMATS[id];
}

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

export function formatsForExtension(ext: string): FormatId[] {
  return (Object.keys(FORMATS) as FormatId[]).filter((id) =>
    (FORMATS[id].ext as readonly string[]).includes(ext),
  );
}

/** File names that run code when opened on common systems. Shown with a caution, never opened. */
const EXECUTABLE_EXT = new Set([
  'exe',
  'dll',
  'msi',
  'msix',
  'scr',
  'com',
  'bat',
  'cmd',
  'ps1',
  'psm1',
  'vbs',
  'vbe',
  'js',
  'jse',
  'wsf',
  'wsh',
  'hta',
  'jar',
  'apk',
  'app',
  'sh',
  'bash',
  'command',
  'lnk',
  'reg',
  'cpl',
  'pif',
  'gadget',
  'inf',
  'docm',
  'xlsm',
  'pptm',
  'dotm',
  'iso',
  'img',
  'dmg',
  'pkg',
]);

export function isExecutableName(name: string): boolean {
  return EXECUTABLE_EXT.has(extensionOf(name));
}
