import * as XLSX from 'xlsx';
import { addFiles, expect, fx, openTool, runAndDownload, test } from './helpers';

const text = (b: Uint8Array) => new TextDecoder().decode(b);

test('XLSX to CSV keeps leading zeros and neutralizes formula-like text', async ({ page }) => {
  await openTool(page, 'data-convert');
  await addFiles(page, [fx('data/customers.xlsx')]);
  await expect(page.locator('table.data')).toContainText('Đorđe Petrović');
  await expect(page.getByText('Some formulas had no saved value')).toBeVisible();
  await expect(page.getByText('Numbers with leading zeros in their format')).toBeVisible();
  await page.getByText('CSV', { exact: true }).click();
  const out = await runAndDownload(page, page.getByRole('button', { name: 'Convert' }));
  const csv = text(out.bytes);
  expect(out.bytes.subarray(0, 3)).toEqual(new Uint8Array([0xef, 0xbb, 0xbf]));
  expect(csv).toContain('000123;Đorđe Petrović;Čačak');
  expect(csv).toContain("'=1+1 nije formula");
  expect(csv).toContain("'@SUM(A1)");
  expect(csv).toContain('000042');
  expect(csv).toContain('123456789012345678');
  expect(csv).toContain('2024-03-01');
});

test('second sheet can be chosen', async ({ page }) => {
  await openTool(page, 'data-convert');
  await addFiles(page, [fx('data/customers.xlsx')]);
  await page.getByRole('combobox', { name: 'Sheet' }).selectOption('Drugi list');
  await expect(page.locator('table.data')).not.toContainText('Đorđe Petrović');
});

test('Windows-1250 CSV is detected and converts to JSON intact', async ({ page }) => {
  await openTool(page, 'data-convert');
  await addFiles(page, [fx('data/semicolon-cp1250.csv')]);
  await expect(page.getByText(/Detected: windows-1250, separator “;”/)).toBeVisible();
  await page.getByText('JSON', { exact: true }).click();
  const out = await runAndDownload(page, page.getByRole('button', { name: 'Convert' }));
  const rows = JSON.parse(text(out.bytes)) as Record<string, unknown>[];
  expect(JSON.stringify(rows)).toContain('Đorđe');
});

test('CSV to XLSX: identifiers stay text, long numbers are not rounded', async ({ page }) => {
  await openTool(page, 'data-convert');
  await addFiles(page, [fx('data/semicolon-utf8-bom.csv')]);
  await page.getByText('XLSX', { exact: true }).click();
  const out = await runAndDownload(page, page.getByRole('button', { name: 'Convert' }));
  const wb = XLSX.read(out.bytes, { type: 'array' });
  const ws = wb.Sheets[wb.SheetNames[0]!]!;
  expect(ws.A2).toMatchObject({ t: 's', v: '000123' });
  expect(ws.C4).toMatchObject({ t: 's', v: '12345678901234567890' });
  // Text that starts with "=" is stored as text, never as a formula.
  expect(ws.D2?.f).toBeUndefined();
  expect(ws.D2).toMatchObject({ t: 's' });
  expect(ws.B3?.v).toBe('Ана Јовић');
});

test('JSON to XLSX: text that looks like a number stays text', async ({ page }) => {
  await openTool(page, 'data-convert');
  await page
    .locator('.work input[type=file]')
    .first()
    .setInputFiles({
      name: 'postcodes.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify([{ city: 'Beograd', zip: '11000', people: 1197714 }])),
    });
  await expect(page.locator('table.data')).toContainText('Beograd');
  const out = await runAndDownload(page, page.getByRole('button', { name: 'Convert' }));
  const ws = XLSX.read(out.bytes, { type: 'array' }).Sheets.Sheet1!;
  expect(ws.B2).toMatchObject({ t: 's', v: '11000' });
  expect(ws.C2).toMatchObject({ t: 'n', v: 1197714 });
});

test('broken JSON reports the line', async ({ page }) => {
  await openTool(page, 'data-convert');
  await addFiles(page, [fx('data/broken.json')]);
  await expect(page.getByText(/The data could not be read \(line 2/)).toBeVisible();
});
