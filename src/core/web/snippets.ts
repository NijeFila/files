/** HTML and manifest text for the website tools. Every referenced file is one the tool writes. */

export interface Variant {
  path: string;
  width: number;
  height: number;
  format: 'avif' | 'webp' | 'jpeg' | 'png';
}

const MIME = {
  avif: 'image/avif',
  webp: 'image/webp',
  jpeg: 'image/jpeg',
  png: 'image/png',
} as const;

export function escapeAttr(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** File-name-safe ASCII slug; Serbian letters are transliterated rather than dropped. */
export function slug(s: string): string {
  const map: Record<string, string> = {
    đ: 'dj',
    Đ: 'dj',
    ž: 'z',
    Ž: 'z',
    č: 'c',
    Č: 'c',
    ć: 'c',
    Ć: 'c',
    š: 's',
    Š: 's',
  };
  const cyr = 'абвгдђежзијклљмнњопрстћуфхцчџш';
  const lat = [
    'a',
    'b',
    'v',
    'g',
    'd',
    'dj',
    'e',
    'z',
    'z',
    'i',
    'j',
    'k',
    'l',
    'lj',
    'm',
    'n',
    'nj',
    'o',
    'p',
    'r',
    's',
    't',
    'c',
    'u',
    'f',
    'h',
    'c',
    'c',
    'dz',
    's',
  ];
  const out = [...s]
    .map((ch) => {
      const lower = ch.toLowerCase();
      const i = cyr.indexOf(lower);
      return i >= 0 ? lat[i] : (map[ch] ?? ch);
    })
    .join('')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return out || 'image';
}

/**
 * A <picture> with one <source> per modern format and an <img> fallback. width/height are the
 * largest variant's, so the browser reserves the right space before the image loads.
 */
export function pictureHtml(variants: Variant[], sizes: string, alt: string): string {
  const order: Variant['format'][] = ['avif', 'webp', 'jpeg', 'png'];
  const byFormat = order
    .map((f) => variants.filter((v) => v.format === f).sort((a, b) => a.width - b.width))
    .filter((l) => l.length);
  const srcset = (list: Variant[]) => list.map((v) => `${v.path} ${v.width}w`).join(', ');
  const fallback = byFormat.at(-1)!;
  const largest = fallback.at(-1)!;
  const sources = byFormat
    .slice(0, -1)
    .map(
      (list) =>
        `  <source type="${MIME[list[0]!.format]}" srcset="${srcset(list)}" sizes="${escapeAttr(sizes)}">`,
    );
  const img = `  <img src="${largest.path}" srcset="${srcset(fallback)}" sizes="${escapeAttr(sizes)}" width="${largest.width}" height="${largest.height}" alt="${escapeAttr(alt)}" loading="lazy" decoding="async">`;
  return ['<picture>', ...sources, img, '</picture>'].join('\n');
}

export interface ManifestInput {
  name: string;
  shortName: string;
  theme: string;
  background: string;
}

export const MANIFEST_ICONS = [
  { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
  { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
  { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
];

export function manifestJson(m: ManifestInput): string {
  return (
    JSON.stringify(
      {
        name: m.name,
        short_name: m.shortName,
        icons: MANIFEST_ICONS,
        theme_color: m.theme,
        background_color: m.background,
        display: 'standalone',
        start_url: '/',
      },
      null,
      2,
    ) + '\n'
  );
}

export function faviconHtml(o: { svg: boolean; theme: string }): string {
  return [
    '<link rel="icon" href="/favicon.ico" sizes="48x48">',
    o.svg ? '<link rel="icon" href="/icon.svg" type="image/svg+xml">' : '',
    '<link rel="apple-touch-icon" href="/apple-touch-icon.png">',
    '<link rel="manifest" href="/manifest.webmanifest">',
    `<meta name="theme-color" content="${escapeAttr(o.theme)}">`,
  ]
    .filter(Boolean)
    .join('\n');
}

export function ogHtml(url: string, width: number, height: number): string {
  return [
    `<meta property="og:image" content="${escapeAttr(url)}">`,
    `<meta property="og:image:width" content="${width}">`,
    `<meta property="og:image:height" content="${height}">`,
    '<meta name="twitter:card" content="summary_large_image">',
  ].join('\n');
}
