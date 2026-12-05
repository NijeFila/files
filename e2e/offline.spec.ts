import { PDFDocument } from 'pdf-lib';
import { addFiles, expect, fx, openTool, runAndDownload, test } from './helpers';

test.describe.configure({ timeout: 240_000 });

test('after "make available offline", tools work with the network off', async ({
  page,
  context,
}) => {
  await page.goto('/#/about?lang=en');
  // First visit: no service worker controls the page yet. The button still works.
  await page.getByRole('button', { name: 'Make all tools available offline' }).click();
  await expect(page.getByText('All tools are available offline.')).toBeVisible({
    timeout: 180_000,
  });

  await context.setOffline(true);
  await page.reload();
  await openTool(page, 'pdf-merge');
  await addFiles(page, [fx('pdf/alpha-10-pages.pdf'), fx('pdf/beta-3-pages-letter.pdf')]);
  const out = await runAndDownload(page, page.getByRole('button', { name: 'Merge 2 files' }));
  expect((await PDFDocument.load(out.bytes)).getPageCount()).toBe(13);

  await openTool(page, 'ocr');
  await addFiles(page, [fx('ocr/ocr-english.png')]);
  await page.getByRole('button', { name: 'Recognize text' }).click();
  await expect(
    page.getByRole('textbox', { name: 'Recognized text (you can edit it)' }),
  ).toHaveValue(/quick brown fox/i, { timeout: 120_000 });
  await context.setOffline(false);
});
