import { addFiles, expect, fx, openTool, test } from './helpers';

// Recognition output is checked loosely: a word or two may differ between Tesseract builds, but
// the distinctive words (with their diacritics or Cyrillic letters) must come through.
const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);

test.describe.configure({ timeout: 240_000 });

test('Serbian Latin with diacritics', async ({ page }) => {
  await openTool(page, 'ocr');
  await addFiles(page, [fx('ocr/ocr-latin.png')]);
  await page.getByRole('checkbox', { name: 'English' }).uncheck();
  await page.getByRole('checkbox', { name: 'Serbian, Latin' }).check();
  await page.getByRole('button', { name: 'Recognize text' }).click();
  const text = page.getByRole('textbox', { name: 'Recognized text (you can edit it)' });
  await expect(text).not.toHaveValue('', { timeout: 180_000 });
  const got = words(await text.inputValue());
  for (const w of ['čačak', 'šabac', 'žabalj', 'prepoznavanje', 'dinara']) expect(got).toContain(w);
});

test('Serbian Cyrillic', async ({ page }) => {
  await openTool(page, 'ocr', 'sr');
  await addFiles(page, [fx('ocr/ocr-cyrillic.png')]);
  await page.getByRole('checkbox', { name: 'Engleski' }).uncheck();
  await page.getByRole('checkbox', { name: 'Srpski, ćirilica' }).check();
  await page.getByRole('button', { name: 'Prepoznaj tekst' }).click();
  const text = page.getByRole('textbox', { name: 'Prepoznat tekst (možete da ga menjate)' });
  await expect(text).not.toHaveValue('', { timeout: 180_000 });
  const got = words(await text.inputValue());
  for (const w of ['чачак', 'шабац', 'жабаљ', 'динара']) expect(got).toContain(w);
});

test('scanned PDF page, then TXT export', async ({ page }) => {
  await openTool(page, 'ocr');
  await addFiles(page, [fx('pdf/scanned-latin.pdf')]);
  await page.getByRole('checkbox', { name: 'English' }).uncheck();
  await page.getByRole('checkbox', { name: 'Serbian, Latin' }).check();
  await page.getByRole('button', { name: 'Recognize text' }).click();
  const text = page.getByRole('textbox', { name: 'Recognized text (you can edit it)' });
  await expect(text).not.toHaveValue('', { timeout: 180_000 });
  expect(words(await text.inputValue())).toContain('čačak');
  await text.fill('Ispravljen tekst');
  const [dl] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download as .txt' }).click(),
  ]);
  expect(dl.suggestedFilename()).toMatch(/\.txt$/);
  expect(
    (await (await import('node:fs/promises')).readFile((await dl.path())!, 'utf8')).trim(),
  ).toBe('Ispravljen tekst');
});

test('cancelling stops recognition', async ({ page }) => {
  await openTool(page, 'ocr');
  await addFiles(page, [
    fx('ocr/ocr-english.png'),
    fx('ocr/ocr-latin.png'),
    fx('ocr/ocr-cyrillic.png'),
  ]);
  await page.getByRole('checkbox', { name: 'Serbian, Cyrillic' }).check();
  await page.getByRole('button', { name: 'Recognize text' }).click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByText('Cancelled. Nothing was saved.')).toBeVisible();
});
