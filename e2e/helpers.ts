import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { test as base, expect, type Locator, type Page } from '@playwright/test';

export const ORIGIN = 'http://localhost:5191';
export const fx = (p: string) => join(import.meta.dirname, '..', 'fixtures', p);
export const fxBytes = (p: string) => new Uint8Array(readFileSync(fx(p)));

/**
 * Every test fails if the page requests anything outside its own origin (no CDN, no analytics,
 * no remote fonts, nothing an imported document points to), if the Content Security Policy
 * blocks something, or if the page throws an uncaught error.
 */
export const test = base.extend<{ external: string[] }>({
  external: [
    async ({ page }, use) => {
      const external: string[] = [];
      const problems: string[] = [];
      page.on('request', (r) => {
        const url = r.url();
        if (
          !url.startsWith(ORIGIN) &&
          !url.startsWith('blob:') &&
          !url.startsWith('data:') &&
          url !== 'about:blank'
        )
          external.push(url);
      });
      page.on('console', (m) => {
        if (/Content Security Policy/i.test(m.text())) problems.push(`CSP: ${m.text()}`);
      });
      page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
      await use(external);
      expect(external, 'requests outside the app origin').toEqual([]);
      expect(problems, 'CSP violations and uncaught errors').toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

export async function openTool(page: Page, id: string, lang = 'en'): Promise<void> {
  // Leave first, so opening the same tool twice starts from an empty workspace.
  if (page.url().startsWith(ORIGIN)) await page.goto('about:blank');
  await page.goto(`/#/t/${id}?lang=${lang}`);
  // A browser without a feature the tool needs gets a notice instead of the tool. That is the
  // intended behaviour, so the test is skipped with the reason rather than failed.
  const needs = page.locator('.notice', { hasText: /This tool needs|Ovaj alat zahteva/ });
  await expect(page.locator('.workspace').or(needs).first()).toBeVisible();
  if (await needs.isVisible()) test.skip(true, (await needs.innerText()).trim());
}

export async function addFiles(page: Page, paths: string[], scope?: Locator): Promise<void> {
  await (scope ?? page.locator('.work')).locator('input[type=file]').first().setInputFiles(paths);
}

export async function runAndDownload(
  page: Page,
  button: Locator,
  timeout = 90_000,
): Promise<{ name: string; bytes: Uint8Array }> {
  await button.click();
  const result = page.locator('.results').first();
  await expect(result).toBeVisible({ timeout });
  return downloadFirst(page, result);
}

export async function downloadFirst(
  page: Page,
  scope: Locator,
  index = 0,
): Promise<{ name: string; bytes: Uint8Array }> {
  const button = scope.getByRole('button', { name: /^Download$|^Preuzmi$/ }).nth(index);
  // Firefox opens WebP results in a tab (its default action for that type) instead of saving
  // them; read the bytes from that tab so the same checks apply.
  const opened = page
    .context()
    .waitForEvent('page')
    .then(async (tab) => {
      const bytes = await tab.evaluate(async () => [
        ...new Uint8Array(await (await fetch(location.href)).arrayBuffer()),
      ]);
      const name = (
        await button.locator('xpath=ancestor::li[1]').locator('.name').first().innerText()
      ).trim();
      await tab.close();
      return { name, bytes: new Uint8Array(bytes) };
    });
  const saved = page.waitForEvent('download').then(async (dl) => ({
    name: dl.suggestedFilename(),
    bytes: new Uint8Array(readFileSync((await dl.path())!)),
  }));
  // Whichever does not happen is abandoned when the test ends.
  opened.catch(() => undefined);
  saved.catch(() => undefined);
  // A tab opening counts as a navigation that never settles, so do not wait for one.
  await button.click({ noWaitAfter: true });
  return Promise.race([saved, opened]);
}

export async function pdfTexts(bytes: Uint8Array, password?: string): Promise<string[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: bytes.slice(), password, verbosity: 0 });
  const doc = await task.promise;
  const out: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const tc = await (await doc.getPage(i)).getTextContent();
    out.push(
      tc.items
        .map((it) => ('str' in it ? it.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim(),
    );
  }
  await task.destroy();
  return out;
}

export function magic(bytes: Uint8Array): string {
  const s = (a: number, b: number) => String.fromCharCode(...bytes.subarray(a, b));
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'jpeg';
  if (s(1, 4) === 'PNG') return 'png';
  if (s(0, 4) === 'RIFF' && s(8, 12) === 'WEBP') return 'webp';
  if (s(4, 8) === 'ftyp' && s(8, 12) === 'avif') return 'avif';
  if (s(0, 5) === '%PDF-') return 'pdf';
  if (s(0, 2) === 'PK') return 'zip';
  return 'unknown';
}

/** Minimal PNG reader (8-bit RGB/RGBA, not interlaced): enough to check sizes and pixels. */
export function readPng(bytes: Uint8Array): {
  width: number;
  height: number;
  pixel: (x: number, y: number) => number[];
} {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = dv.getUint32(16);
  const height = dv.getUint32(20);
  const channels = bytes[25] === 6 ? 4 : bytes[25] === 2 ? 3 : bytes[25] === 4 ? 2 : 1;
  const idat: Uint8Array[] = [];
  for (let p = 8; p < bytes.length;) {
    const len = dv.getUint32(p);
    const type = String.fromCharCode(...bytes.subarray(p + 4, p + 8));
    if (type === 'IDAT') idat.push(bytes.subarray(p + 8, p + 8 + len));
    p += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)]!;
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x]!;
      const a = x >= channels ? out[y * stride + x - channels]! : 0;
      const b = y > 0 ? out[(y - 1) * stride + x]! : 0;
      const c = x >= channels && y > 0 ? out[(y - 1) * stride + x - channels]! : 0;
      const pr = a + b - c;
      const pa = Math.abs(pr - a);
      const pb = Math.abs(pr - b);
      const pc = Math.abs(pr - c);
      const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      out[y * stride + x] = (v + [0, a, b, (a + b) >> 1, paeth][f]!) & 255;
    }
  }
  return {
    width,
    height,
    pixel: (x, y) => [
      ...out.subarray(y * stride + x * channels, y * stride + x * channels + channels),
    ],
  };
}

/** Width and height from a JPEG's frame header. */
export function jpegSize(b: Uint8Array): { width: number; height: number } {
  for (let i = 2; i < b.length;) {
    const m = b[i + 1]!;
    const len = (b[i + 2]! << 8) | b[i + 3]!;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc)
      return { height: (b[i + 5]! << 8) | b[i + 6]!, width: (b[i + 7]! << 8) | b[i + 8]! };
    i += 2 + len;
  }
  throw new Error('no SOF');
}

/** Pixel size of a JPEG, PNG or WebP file. */
export function imageSize(b: Uint8Array): { width: number; height: number } {
  const kind = magic(b);
  if (kind === 'jpeg') return jpegSize(b);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (kind === 'png') return { width: dv.getUint32(16), height: dv.getUint32(20) };
  if (kind === 'webp') {
    const chunk = String.fromCharCode(...b.subarray(12, 16));
    if (chunk === 'VP8X')
      return {
        width: 1 + (b[24]! | (b[25]! << 8) | (b[26]! << 16)),
        height: 1 + (b[27]! | (b[28]! << 8) | (b[29]! << 16)),
      };
    if (chunk === 'VP8L') {
      const bits = dv.getUint32(21, true);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    return { width: dv.getUint16(26, true) & 0x3fff, height: dv.getUint16(28, true) & 0x3fff };
  }
  throw new Error(`no size for ${kind}`);
}
