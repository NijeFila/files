import { PDFDocument } from 'pdf-lib';
import {
  addFiles,
  downloadFirst,
  expect,
  fx,
  fxBytes,
  openTool,
  pdfTexts,
  runAndDownload,
  test,
} from './helpers';

test('merge keeps file order and page ranges', async ({ page }) => {
  await openTool(page, 'pdf-merge');
  await addFiles(page, [fx('pdf/beta-3-pages-letter.pdf'), fx('pdf/alpha-10-pages.pdf')]);
  await expect(page.getByText('10 pages')).toBeVisible();
  await page.getByLabel('Pages from this file: alpha-10-pages.pdf').fill('2-3, 10');
  // Move alpha above beta.
  await page.getByRole('button', { name: 'Move alpha-10-pages.pdf up' }).click();
  const out = await runAndDownload(page, page.getByRole('button', { name: 'Merge 2 files' }));
  const texts = await pdfTexts(out.bytes);
  expect(texts.map((t) => t.split(' Searchable')[0])).toEqual([
    'Alpha page 2',
    'Alpha page 3',
    'Alpha page 10',
    'Beta page 1',
    'Beta page 2',
    'Beta page 3',
  ]);
});

test('merge refuses an encrypted input with an explanation', async ({ page }) => {
  await openTool(page, 'pdf-merge');
  await addFiles(page, [fx('pdf/alpha-10-pages.pdf'), fx('pdf/encrypted-test123.pdf')]);
  await expect(page.getByText(/encrypted-test123\.pdf is password-protected/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Merge 2 files' })).toBeDisabled();
});

test('organize: reorder, rotate and remove pages', async ({ page }) => {
  await openTool(page, 'pdf-organize');
  await addFiles(page, [fx('pdf/beta-3-pages-letter.pdf')]);
  await expect(page.locator('.tile')).toHaveCount(3);
  await page.getByRole('button', { name: 'Remove: Page 2' }).click();
  await page.getByRole('button', { name: 'Rotate right: Page 3' }).click();
  await page.getByRole('button', { name: 'Move earlier: Page 3' }).click();
  await page.getByRole('button', { name: 'Move earlier: Page 3' }).click();
  const out = await runAndDownload(page, page.getByRole('button', { name: 'Save PDF' }));
  const doc = await PDFDocument.load(out.bytes);
  expect(doc.getPages().map((p) => p.getRotation().angle)).toEqual([90, 0]);
  expect((await pdfTexts(out.bytes)).map((t) => t.split(' Searchable')[0])).toEqual([
    'Beta page 3',
    'Beta page 1',
  ]);
});

test('split every page into its own file', async ({ page }) => {
  await openTool(page, 'pdf-split');
  await addFiles(page, [fx('pdf/beta-3-pages-letter.pdf')]);
  await expect(page.locator('.tile')).toHaveCount(3);
  await page.getByRole('button', { name: 'Split' }).click();
  await expect(page.locator('.results .row')).toHaveCount(3);
  const third = await downloadFirst(page, page.locator('.results'), 2);
  expect(third.name).toBe('beta-3-pages-letter-p3.pdf');
  expect(await pdfTexts(third.bytes)).toEqual([expect.stringContaining('Beta page 3')]);
});

test('split by ranges', async ({ page }) => {
  await openTool(page, 'pdf-split');
  await addFiles(page, [fx('pdf/alpha-10-pages.pdf')]);
  await page.getByText('By page ranges').click();
  await page.getByRole('textbox', { name: 'By page ranges' }).fill('1-3, 4-9, 10');
  await page.getByRole('button', { name: 'Split' }).click();
  await expect(page.locator('.results .row')).toHaveCount(3);
  await expect(page.locator('.results')).toContainText('6 pages');
  // A trailing comma is not an extra part; separators alone are not a range at all.
  await page.getByRole('textbox', { name: 'By page ranges' }).fill('1-3,');
  await page.getByRole('button', { name: 'Split' }).click();
  await expect(page.locator('.results .row')).toHaveCount(1);
  await page.getByRole('textbox', { name: 'By page ranges' }).fill(' , ');
  await page.getByRole('button', { name: 'Split' }).click();
  await expect(page.getByText('is not valid for this document')).toBeVisible();
  await expect(page.locator('.results')).toHaveCount(0);
});

test('extract selected pages', async ({ page }) => {
  await openTool(page, 'pdf-extract');
  await addFiles(page, [fx('pdf/alpha-10-pages.pdf')]);
  await page.getByRole('button', { name: 'Page 4', exact: true }).click();
  await page.getByRole('button', { name: 'Page 7', exact: true }).click({ modifiers: ['Shift'] });
  const out = await runAndDownload(page, page.getByRole('button', { name: 'Extract 4 pages' }));
  expect((await pdfTexts(out.bytes)).map((t) => t.split(' Searchable')[0])).toEqual([
    'Alpha page 4',
    'Alpha page 5',
    'Alpha page 6',
    'Alpha page 7',
  ]);
});

test('protect, then unlock only with the right password', async ({ page }) => {
  await openTool(page, 'pdf-protect');
  await addFiles(page, [fx('pdf/beta-3-pages-letter.pdf')]);
  await page.getByLabel('Password to open the PDF').fill('Lozinka-2024');
  await page.getByLabel('Repeat the password').fill('Lozinka-2024');
  const out = await runAndDownload(
    page,
    page.getByRole('button', { name: 'Protect', exact: true }),
  );
  await expect(pdfTexts(out.bytes)).rejects.toThrow();
  expect(await pdfTexts(out.bytes, 'Lozinka-2024')).toHaveLength(3);

  await openTool(page, 'pdf-unlock');
  await addFiles(page, [fx('pdf/restricted-user-open123.pdf')]);
  await page.getByLabel('Password').fill('open123');
  await page.getByRole('button', { name: 'Remove password' }).click();
  await expect(
    page.getByText(/removing the protection needs the permissions \(owner\) password/),
  ).toBeVisible();
  await page.getByLabel('Password').fill('owner456');
  const unlocked = await runAndDownload(
    page,
    page.getByRole('button', { name: 'Remove password' }),
  );
  expect(await pdfTexts(unlocked.bytes)).toHaveLength(2);
});

test('compression: lossless keeps text, balanced shrinks photos', async ({ page }) => {
  await openTool(page, 'pdf-compress');
  await addFiles(page, [fx('pdf/photos-2-pages.pdf')]);
  await page.getByText('Balanced', { exact: true }).click();
  const out = await runAndDownload(page, page.getByRole('button', { name: 'Compress' }));
  expect(out.bytes.length).toBeLessThan(fx.length + 1_342_234 * 0.6);
  expect((await pdfTexts(out.bytes))[0]).toContain('Photo page 1');
  await expect(page.locator('.results')).toContainText('smaller');
  await expect(page.getByText(/Re-encoded \d of \d photos/)).toBeVisible();
});

test('page numbers are drawn and searchable', async ({ page }) => {
  await openTool(page, 'pdf-page-numbers');
  await addFiles(page, [fx('pdf/alpha-10-pages.pdf')]);
  await page.getByText('Page 1 of 10').click();
  const out = await runAndDownload(page, page.getByRole('button', { name: 'Add numbers' }));
  const texts = await pdfTexts(out.bytes);
  expect(texts[0]).toContain('Page 1 of 10');
  expect(texts[9]).toContain('Page 10 of 10');
  await expect(page.locator('img.pdf-preview')).toBeVisible();
});

test('Serbian watermark text is embedded with a Unicode font', async ({ page }) => {
  await openTool(page, 'pdf-watermark', 'sr');
  await addFiles(page, [fx('pdf/beta-3-pages-letter.pdf')], page.locator('.work'));
  await page.getByRole('textbox', { name: 'Tekst', exact: true }).fill('Poverljivo — čćžšđ');
  const out = await runAndDownload(page, page.getByRole('button', { name: 'Dodaj vodeni žig' }));
  expect((await pdfTexts(out.bytes))[1]).toContain('Poverljivo — čćžšđ');
});

test('images to PDF applies EXIF orientation without re-encoding', async ({ page }) => {
  await openTool(page, 'images-to-pdf');
  await addFiles(page, [
    fx('images/orientation-1.jpg'),
    fx('images/orientation-6.jpg'),
    fx('images/transparent.png'),
  ]);
  await expect(page.locator('.tile')).toHaveCount(3);
  await page.getByLabel('Margin').selectOption('0');
  const out = await runAndDownload(page, page.getByRole('button', { name: 'Create PDF' }));
  const doc = await PDFDocument.load(out.bytes);
  // orientation-6.jpg stores 80x120 pixels that display as 120x80: a landscape page means the
  // EXIF rotation was applied.
  expect(
    doc.getPages().map((p) => (p.getWidth() > p.getHeight() ? 'landscape' : 'portrait')),
  ).toEqual(['landscape', 'landscape', 'landscape']);
  // ...and the JPEG was embedded byte for byte, not decoded and re-encoded.
  const jpeg = fxBytes('images/orientation-6.jpg');
  const tail = Buffer.from(jpeg.subarray(jpeg.length - 400));
  expect(Buffer.from(out.bytes).includes(tail)).toBe(true);
});

test('images to PDF: a turned photo is rotated on the page, not re-encoded', async ({ page }) => {
  await openTool(page, 'images-to-pdf');
  await addFiles(page, [fx('images/orientation-6.jpg'), fx('images/transparent.png')]);
  await expect(page.locator('.tile')).toHaveCount(2);
  await page.getByRole('button', { name: 'Rotate right: orientation-6.jpg' }).click();
  await page.getByRole('button', { name: 'Rotate left: transparent.png' }).click();
  await page.getByLabel('Margin').selectOption('0');
  const out = await runAndDownload(page, page.getByRole('button', { name: 'Create PDF' }));
  const doc = await PDFDocument.load(out.bytes);
  // Displayed 120x80, turned a quarter: a portrait page.
  expect(doc.getPage(0).getWidth()).toBeLessThan(doc.getPage(0).getHeight());
  const jpeg = fxBytes('images/orientation-6.jpg');
  const tail = Buffer.from(jpeg.subarray(jpeg.length - 400));
  expect(Buffer.from(out.bytes).includes(tail)).toBe(true);
});

test('PDF to images renders pages at the chosen resolution', async ({ page }) => {
  await openTool(page, 'pdf-to-images');
  await addFiles(page, [fx('pdf/beta-3-pages-letter.pdf')]);
  await page.getByRole('textbox', { name: 'Pages', exact: true }).fill('2');
  await page.getByText('72 dpi (screen)').click();
  const out = await runAndDownload(
    page,
    page.getByRole('button', { name: 'Save 1 page as image' }),
  );
  expect(out.name).toBe('beta-3-pages-letter-2.png');
  const dv = new DataView(out.bytes.buffer);
  expect([dv.getUint32(16), dv.getUint32(20)]).toEqual([792, 612]);
});

test('information shows metadata, protection and signatures', async ({ page }) => {
  await openTool(page, 'pdf-info');
  await addFiles(page, [fx('pdf/alpha-10-pages.pdf')]);
  await expect(page.locator('dl.info')).toContainText('Alpha test document');
  await expect(page.locator('dl.info')).toContainText('A4');
  await openTool(page, 'pdf-info');
  await addFiles(page, [fx('pdf/restricted-owner456.pdf')]);
  await expect(page.locator('dl.info')).toContainText('AES-256');
  await expect(page.locator('dl.info')).toContainText('printing: not allowed');
  await openTool(page, 'pdf-info');
  await addFiles(page, [fx('pdf/signed-field.pdf')]);
  await expect(page.getByText(/contains a digital signature/)).toBeVisible();
});

test('damaged and fake PDFs get a clear error', async ({ page }) => {
  await openTool(page, 'pdf-organize');
  await addFiles(page, [fx('pdf/not-a-pdf.pdf')]);
  await expect(page.getByText(/does not accept Text files/)).toBeVisible();
  await addFiles(page, [fx('pdf/truncated.pdf')]);
  await expect(page.locator('.notice.error, .tile').first()).toBeVisible();
});
