import { strFromU8, unzipSync } from 'fflate';
import {
  addFiles,
  downloadFirst,
  expect,
  fx,
  imageSize,
  magic,
  openTool,
  readPng,
  test,
} from './helpers';

/** Every local file an HTML snippet points to must be in the ZIP (root paths map to its top). */
function referenced(html: string): string[] {
  return [...html.matchAll(/(?:src|href|srcset)="([^"]+)"/g)]
    .flatMap((m) => m[1]!.split(',').map((s) => s.trim().split(' ')[0]!))
    .filter((u) => !/^https?:/.test(u))
    .map((u) => u.replace(/^\//, ''));
}

test('website images: responsive widths in modern formats with a matching snippet', async ({
  page,
}) => {
  await openTool(page, 'web-images');
  await addFiles(page, [fx('images/big-photo.jpg'), fx('images/transparent.png')]);
  await page.getByLabel('Alternative text').fill('Primer "slike" & opis');
  await page.getByLabel('2560 px').check();
  await page.getByRole('button', { name: 'Prepare 2 images' }).click();
  await expect(page.locator('.results')).toBeVisible({ timeout: 120_000 });
  const out = await downloadFirst(page, page.locator('.results'));
  expect(out.name).toBe('website-images.zip');
  const zip = unzipSync(out.bytes);
  const html = strFromU8(zip['images/snippet.html']!);
  for (const path of referenced(html))
    expect(Object.keys(zip), `${path} is referenced`).toContain(path);
  // Transparent sources get PNG as the fallback instead of JPEG.
  expect(
    Object.keys(zip).some((p) => p.startsWith('images/transparent/') && p.endsWith('.png')),
  ).toBe(true);
  expect(
    Object.keys(zip).some((p) => p.startsWith('images/transparent/') && p.endsWith('.jpg')),
  ).toBe(false);
  // Widths are real, and nothing is upscaled beyond the 2400 px original.
  const w480 = zip['images/big-photo/big-photo-480.webp']!;
  expect(magic(w480)).toBe('webp');
  expect(imageSize(w480).width).toBe(480);
  expect(magic(zip['images/big-photo/big-photo-480.avif']!)).toBe('avif');
  // 2560 was asked for; the 2400 px original is used instead of being enlarged.
  expect(imageSize(zip['images/big-photo/big-photo-2400.webp']!).width).toBe(2400);
  expect(Object.keys(zip).every((p) => !p.includes('-2560.'))).toBe(true);
  expect(html).toContain('alt="Primer &quot;slike&quot; &amp; opis"');
});

test('favicon set: valid manifest whose icons all exist', async ({ page }) => {
  await openTool(page, 'web-favicon');
  await addFiles(page, [fx('images/transparent.png')]);
  await page.getByLabel('App name').fill('Moja aplikacija');
  await page.getByRole('button', { name: 'Create icons' }).click();
  const out = await downloadFirst(page, page.locator('.results').first());
  expect(out.name).toBe('icons.zip');
  const zip = unzipSync(out.bytes);
  expect(Object.keys(zip).sort()).toEqual([
    'apple-touch-icon.png',
    'favicon.ico',
    'icon-192.png',
    'icon-512.png',
    'icon-maskable-512.png',
    'manifest.webmanifest',
    'snippet.html',
  ]);
  const manifest = JSON.parse(strFromU8(zip['manifest.webmanifest']!)) as {
    name: string;
    icons: { src: string; sizes: string }[];
  };
  expect(manifest.name).toBe('Moja aplikacija');
  for (const icon of manifest.icons) {
    expect(Object.keys(zip)).toContain(icon.src);
    const side = Number(icon.sizes.split('x')[0]);
    expect(imageSize(zip[icon.src]!)).toEqual({ width: side, height: side });
  }
  for (const path of referenced(strFromU8(zip['snippet.html']!)))
    expect(Object.keys(zip)).toContain(path);
  // Apple touch icon is always opaque.
  const apple = readPng(zip['apple-touch-icon.png']!);
  expect(apple.width).toBe(180);
  expect(apple.pixel(0, 0).length === 3 || apple.pixel(0, 0)[3] === 255).toBe(true);
  // favicon.ico holds 16, 32 and 48.
  const ico = zip['favicon.ico']!;
  expect(ico[4]).toBe(3);
});

test('an SVG icon never loads what it references or runs scripts', async ({ page }) => {
  await openTool(page, 'web-favicon');
  await addFiles(page, [fx('images/remote-refs.svg')]);
  await page.getByRole('button', { name: 'Create icons' }).click();
  await expect(page.locator('.results').first()).toBeVisible();
  // The auto fixture in helpers.ts fails the test if any request left the origin.
});

test('social preview image is exactly 1200 x 630', async ({ page }) => {
  await openTool(page, 'web-og-image');
  await addFiles(page, [fx('images/big-photo.jpg')]);
  await page.getByRole('button', { name: 'Create preview image' }).click();
  const out = await downloadFirst(page, page.locator('.results'));
  expect(magic(out.bytes)).toBe('jpeg');
  expect(imageSize(out.bytes)).toEqual({ width: 1200, height: 630 });
});

test('the social preview snippet names the format that was made', async ({ page }) => {
  await openTool(page, 'web-og-image');
  await addFiles(page, [fx('images/orientation-1.jpg')]);
  await page.getByText('PNG', { exact: true }).click();
  await page.getByRole('button', { name: 'Create preview image' }).click();
  await expect(page.locator('.snippet')).toContainText(
    '<meta property="og:image" content="https://example.com/og-image.png">',
  );
});

test('when the clipboard is refused, the snippet is selected for copying by hand', async ({
  page,
}) => {
  await page.addInitScript(() => {
    navigator.clipboard.writeText = () =>
      Promise.reject(new DOMException('denied', 'NotAllowedError'));
  });
  await openTool(page, 'web-og-image');
  await addFiles(page, [fx('images/orientation-1.jpg')]);
  await page.getByRole('button', { name: 'Create preview image' }).click();
  await page.getByRole('button', { name: 'Copy HTML' }).click();
  await expect
    .poll(() => page.evaluate(() => String(getSelection())))
    .toContain('<meta property="og:image"');
});
