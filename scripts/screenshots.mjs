// README screenshots, taken from the production build with the test fixtures.
// Run `pnpm build`, start `npx vite preview --port 5191`, then: node scripts/screenshots.mjs
import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';

const BASE = 'http://localhost:5191/';
const OUT = new URL('../docs/images/', import.meta.url);
const fx = (p) =>
  new URL(`../fixtures/${p}`, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();

async function shot(
  name,
  { url, scheme = 'light', width = 1440, height = 900, mobile = false, files, act, full = false },
) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: mobile ? 3 : 1,
    colorScheme: scheme,
    isMobile: mobile,
    hasTouch: mobile,
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  await page.goto(BASE + url);
  if (files)
    await page
      .locator(files.scope ?? '.work')
      .locator('input[type=file]')
      .first()
      .setInputFiles(files.paths.map(fx));
  if (act) await act(page);
  await page.waitForTimeout(600);
  await page.screenshot({
    path: new URL(`${name}.png`, OUT).pathname.replace(/^\/([A-Za-z]:)/, '$1'),
    fullPage: full,
  });
  await context.close();
  console.log('wrote', name);
}

await shot('home', { url: '#/?lang=en' });
await shot('organize', {
  url: '#/t/pdf-organize?lang=en',
  files: { paths: ['pdf/alpha-10-pages.pdf'] },
  act: async (p) => {
    await p.locator('.tile img').nth(5).waitFor();
    await p.getByRole('button', { name: 'Rotate right: Page 3' }).click();
    await p.getByRole('button', { name: 'Remove: Page 5' }).click();
  },
});
await shot('compress', {
  url: '#/t/pdf-compress?lang=en',
  files: { paths: ['pdf/photos-2-pages.pdf'] },
  act: async (p) => {
    await p.getByText('Balanced', { exact: true }).click();
    await p.getByRole('button', { name: 'Compress' }).click();
    await p.locator('.results').waitFor({ timeout: 60_000 });
  },
  full: true,
});
await shot('metadata', {
  url: '#/t/image-metadata?lang=en',
  files: { paths: ['images/photo-metadata.jpg'] },
  act: async (p) => {
    await p.getByText('Location where the photo was taken').waitFor();
    await p.getByRole('button', { name: 'Remove metadata' }).click();
    await p.locator('.checks').waitFor();
  },
  full: true,
});
await shot('email-sr', {
  url: '#/t/email-documents?lang=sr',
  files: {
    paths: ['pdf/beta-3-pages-letter.pdf', 'images/big-photo.jpg', 'images/orientation-6.jpg'],
  },
  act: async (p) => p.locator('.tile img').nth(4).waitFor(),
});
await shot('data-dark', {
  url: '#/t/data-convert?lang=en',
  scheme: 'dark',
  files: { paths: ['data/customers.xlsx'] },
  act: (p) => p.locator('table.data').waitFor(),
});
await shot('archive-dark', {
  url: '#/t/archive-open?lang=sr',
  scheme: 'dark',
  files: { paths: ['archives/normal.zip'] },
  act: (p) => p.locator('table.entries').waitFor(),
});
await shot('mobile-home', { url: '#/?lang=sr', width: 390, height: 844, mobile: true });
await shot('mobile-ocr', {
  url: '#/t/ocr?lang=sr',
  width: 390,
  height: 844,
  mobile: true,
  files: { paths: ['ocr/ocr-latin.png'] },
  act: async (p) => {
    await p.getByRole('checkbox', { name: 'Engleski' }).uncheck();
    await p.getByRole('checkbox', { name: 'Srpski, latinica' }).check();
    await p.getByRole('button', { name: 'Prepoznaj tekst' }).click();
    await p.waitForFunction(
      () => (document.querySelector('textarea.ocr-text')?.value ?? '').length > 20,
      null,
      { timeout: 120_000 },
    );
    await p.locator('textarea.ocr-text').scrollIntoViewIfNeeded();
  },
});
await browser.close();
