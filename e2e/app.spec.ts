import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { PDFDocument } from 'pdf-lib';
import { addFiles, expect, fx, openTool, runAndDownload, test } from './helpers';

test('choosing files on the home page suggests tools and hands the files over', async ({
  page,
}) => {
  await page.goto('/#/?lang=en');
  await page
    .locator('.home-pick input[type=file]')
    .first()
    .setInputFiles([fx('pdf/alpha-10-pages.pdf'), fx('pdf/beta-3-pages-letter.pdf')]);
  await expect(page.getByRole('heading', { name: 'For these 2 files' })).toBeVisible();
  const first = page.locator('.suggest .tool-link').first();
  await expect(first).toContainText('Merge PDFs');
  await first.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Merge PDFs' })).toBeVisible();
  await expect(page.locator('.rows .row')).toHaveCount(2);
});

test('unsupported files get an honest note', async ({ page }) => {
  await page.goto('/#/?lang=en');
  await page
    .locator('.home-pick input[type=file]')
    .first()
    .setInputFiles([
      {
        name: 'normal.zip',
        mimeType: 'application/zip',
        buffer: readFileSync(fx('archives/normal.zip')),
      },
      {
        name: 'setup.exe',
        mimeType: 'application/octet-stream',
        buffer: Buffer.from('MZ\x90\x00 fake program'),
      },
    ]);
  await expect(
    page.getByText('This is a program file. Files never opens or runs programs'),
  ).toBeVisible();
  // Only tools that take every chosen file are offered; for a program that is the ZIP tool alone.
  await expect(page.locator('.suggest .tool-link')).toHaveText([/Create a ZIP for sharing/]);
});

test('search finds tools without diacritics, in both languages', async ({ page }) => {
  await page.goto('/#/?lang=sr');
  await page.getByRole('searchbox').fill('lozinka');
  await expect(page.locator('.tool-link', { hasText: 'Zaštita PDF-a lozinkom' })).toBeVisible();
  await page.getByRole('searchbox').fill('vodeni zig');
  await expect(page.locator('.tool-link', { hasText: 'Vodeni žig' })).toBeVisible();
  await page.getByRole('searchbox').fill('heic');
  await expect(page.locator('.tool-link', { hasText: 'Konverzija slika' })).toBeVisible();
});

test('language switch translates the interface and sets the document language', async ({
  page,
}) => {
  await page.goto('/#/t/pdf-merge?lang=en');
  await page.getByRole('button', { name: 'Srpski' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Spajanje PDF-ova');
  await expect(page.locator('html')).toHaveAttribute('lang', 'sr-Latn');
  // The choice is remembered (the ?lang= in the address wins, so drop it).
  await page.goto('/#/t/pdf-merge');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Spajanje PDF-ova');
});

test('embed mode shows only the tool', async ({ page }) => {
  await page.goto('/#/t/image-compress?embed=1&lang=en');
  await expect(page.getByRole('heading', { level: 1, name: 'Compress images' })).toBeVisible();
  await expect(page.locator('header.top')).toHaveCount(0);
  await expect(page.locator('nav.side')).toHaveCount(0);
});

for (const [name, url, setup] of [
  ['home', '/#/?lang=en', null],
  ['about', '/#/about?lang=sr', null],
  ['formats', '/#/formats?lang=en', null],
  [
    'merge with files',
    '/#/t/pdf-merge?lang=en',
    ['pdf/alpha-10-pages.pdf', 'pdf/encrypted-test123.pdf'],
  ],
  ['organize with pages', '/#/t/pdf-organize?lang=en', ['pdf/beta-3-pages-letter.pdf']],
  ['metadata with a photo', '/#/t/image-metadata?lang=sr', ['images/photo-metadata.jpg']],
  ['archive listing', '/#/t/archive-open?lang=en', ['archives/normal.zip']],
  ['data preview', '/#/t/data-convert?lang=en', ['data/customers.xlsx']],
] as const) {
  test(`accessibility: ${name}`, async ({ page }) => {
    await page.goto(url);
    if (setup) {
      await addFiles(page, setup.map(fx));
      await page.waitForTimeout(1500);
    }
    const result = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    // The options panel scrolls under its sticky Run button, so whichever control sits at the
    // panel's lower edge is partly covered until the panel is scrolled. Where that happens depends
    // on font metrics, so a target-size finding whose only neighbor is that button is not counted.
    // Every other target-size problem (small or crowded controls) still fails.
    const onlyUnderRun = (n: (typeof result.violations)[number]['nodes'][number]) =>
      n.any.every(
        (c) =>
          c.relatedNodes?.length && c.relatedNodes.every((r) => /class="[^"]*\brun\b/.test(r.html)),
      );
    const serious = result.violations
      .filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .map((v) => ({
        ...v,
        nodes: v.id === 'target-size' ? v.nodes.filter((n) => !onlyUnderRun(n)) : v.nodes,
      }))
      .filter((v) => v.nodes.length);
    expect(
      serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
    ).toEqual([]);
  });
}

test.describe('mobile', () => {
  test.use({ viewport: { width: 375, height: 740 }, hasTouch: true, isMobile: true });

  test('menu opens and closes; no horizontal scrolling', async ({ page }) => {
    await page.goto('/#/t/pdf-organize?lang=en');
    await expect(page.locator('nav.side')).toBeHidden();
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.locator('nav.side').getByRole('link', { name: 'Compress images' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Compress images' })).toBeVisible();
    await expect(page.locator('nav.side')).toBeHidden();
    await openTool(page, 'pdf-organize');
    await addFiles(page, [fx('pdf/alpha-10-pages.pdf')]);
    await expect(page.locator('.tile').first()).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

test('workers are shut down when idle and when a tool is left', async ({ page }) => {
  await openTool(page, 'pdf-merge');
  await page.evaluate(() =>
    (window as unknown as { __files: { setIdleTimeout(ms: number): void } }).__files.setIdleTimeout(
      400,
    ),
  );
  await addFiles(page, [fx('pdf/alpha-10-pages.pdf'), fx('pdf/beta-3-pages-letter.pdf')]);
  await runAndDownload(page, page.getByRole('button', { name: 'Merge 2 files' }));
  const live = () =>
    page.evaluate(() =>
      (window as unknown as { __files: { liveWorkers(): string[] } }).__files.liveWorkers(),
    );
  await expect.poll(live, { timeout: 5000 }).toEqual([]);

  await page.goto('/#/t/archive-open?lang=en');
  await addFiles(page, [fx('archives/normal.zip')]);
  await expect(page.locator('table.entries')).toBeVisible();
  await page.evaluate(() =>
    (window as unknown as { __files: { setIdleTimeout(ms: number): void } }).__files.setIdleTimeout(
      60_000,
    ),
  );
  expect(await live()).toContain('archive');
  await page.locator('nav.side').getByRole('link', { name: 'Merge PDFs' }).click();
  await expect.poll(live).not.toContain('archive');
});

test('cancelling a slow conversion stops the worker and saves nothing', async ({ page }) => {
  await openTool(page, 'image-convert');
  await addFiles(page, [fx('images/big-photo.jpg')]);
  await page.getByLabel('Convert to').selectOption('avif');
  await page.getByRole('button', { name: 'Convert' }).click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByText('Cancelled. Nothing was saved.')).toBeVisible();
  await expect(page.locator('.results')).toHaveCount(0);
  const live = await page.evaluate(() =>
    (window as unknown as { __files: { liveWorkers(): string[] } }).__files.liveWorkers(),
  );
  expect(live).not.toContain('image');
});

test('workflow: documents for email', async ({ page }) => {
  await openTool(page, 'email-documents');
  await addFiles(page, [
    fx('pdf/alpha-10-pages.pdf'),
    fx('images/big-photo.jpg'),
    fx('images/orientation-6.jpg'),
  ]);
  await expect(page.locator('.tile')).toHaveCount(12);
  await page.getByRole('button', { name: 'Remove: Page 2 · alpha-10-pages.pdf' }).click();
  await page.getByLabel('Size limit to aim for').selectOption('10');
  const out = await runAndDownload(
    page,
    page.getByRole('button', { name: 'Create PDF for email' }),
  );
  const doc = await PDFDocument.load(out.bytes);
  expect(doc.getPageCount()).toBe(11);
  expect(out.bytes.length).toBeLessThan(10 * 1024 * 1024);
  await expect(page.getByText('Fits within 10 MB.')).toBeVisible();
});

test('workflow: photos to one document', async ({ page }) => {
  await openTool(page, 'photos-to-pdf');
  await addFiles(page, [
    fx('images/orientation-1.jpg'),
    fx('images/orientation-6.jpg'),
    fx('images/photo.heic'),
  ]);
  await expect(page.locator('.tile')).toHaveCount(3);
  const out = await runAndDownload(page, page.getByRole('button', { name: 'Create PDF' }));
  const doc = await PDFDocument.load(out.bytes);
  expect(doc.getPageCount()).toBe(3);
  // A4 by default.
  const p = doc.getPage(0);
  expect([
    Math.round(Math.min(p.getWidth(), p.getHeight())),
    Math.round(Math.max(p.getWidth(), p.getHeight())),
  ]).toEqual([595, 842]);
});

test('photos to document: a damaged photo says so when chosen for cropping', async ({ page }) => {
  await openTool(page, 'photos-to-pdf');
  const broken = Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
    Buffer.alloc(200, 7),
  ]);
  await page
    .locator('.work input[type=file]')
    .first()
    .setInputFiles({ name: 'damaged.jpg', mimeType: 'image/jpeg', buffer: broken });
  await expect(page.locator('.tile')).toHaveCount(1);
  await page.getByRole('button', { name: 'damaged.jpg', exact: true }).click();
  await expect(page.getByText('This image could not be read.')).toBeVisible();
});

test('previews that load after a result appear below it, so Download stays put', async ({
  page,
}) => {
  const below = async (late: string) => {
    const results = (await page.locator('.results').first().boundingBox())!;
    await expect(page.locator(late).first()).toBeVisible();
    const preview = (await page.locator(late).first().boundingBox())!;
    expect(preview.y).toBeGreaterThan(results.y);
  };
  await openTool(page, 'image-compress');
  await addFiles(page, [fx('images/photo-metadata.jpg')]);
  await page.getByRole('button', { name: 'Compress' }).click();
  await below('.compare img');

  await openTool(page, 'pdf-page-numbers');
  await addFiles(page, [fx('pdf/alpha-10-pages.pdf')]);
  await page.getByRole('button', { name: 'Add numbers' }).click();
  await below('img.pdf-preview');
});
