import { strFromU8, unzipSync } from 'fflate';
import { addFiles, downloadFirst, expect, fx, openTool, runAndDownload, test } from './helpers';

test('create a ZIP with folders, renamed paths and deduplicated names', async ({ page }) => {
  await openTool(page, 'zip-create');
  await addFiles(page, [fx('data/records.json'), fx('images/orientation-1.jpg')]);
  await page.getByLabel('Rename records.json').fill('podaci/zapisi-čćž.json');
  await addFiles(page, [fx('images/orientation-1.jpg')]);
  await page.getByLabel('Archive name').fill('paket');
  const out = await runAndDownload(page, page.getByRole('button', { name: 'Create ZIP' }));
  expect(out.name).toBe('paket.zip');
  await expect(
    page.getByText('1 entry got a new name because another entry already had its name.'),
  ).toBeVisible();
  const entries = unzipSync(out.bytes);
  expect(Object.keys(entries).sort()).toEqual([
    'orientation-1 (2).jpg',
    'orientation-1.jpg',
    'podaci/zapisi-čćž.json',
  ]);
  expect(JSON.parse(strFromU8(entries['podaci/zapisi-čćž.json']!))).toBeTruthy();
});

test('open a ZIP: Unicode names, program files flagged, chosen entries extracted', async ({
  page,
}) => {
  await openTool(page, 'archive-open');
  await addFiles(page, [fx('archives/normal.zip')]);
  const table = page.locator('table.entries');
  await expect(table).toContainText('dokumenti/ugovor-čćžšđ.txt');
  await expect(table).toContainText('документи/извештај.txt');
  await expect(table.locator('tr', { hasText: 'install.exe' })).toContainText(
    'Program file: open only if you trust the source',
  );
  await page.getByLabel('документи/извештај.txt').check();
  await page.getByRole('button', { name: 'Download selected', exact: true }).click();
  const out = await downloadFirst(page, page.locator('.results'));
  expect(out.name).toBe('извештај.txt');
  expect(Buffer.from(out.bytes).toString('utf8')).toContain('Извештај');
});

test('hostile paths and links are listed but never extracted', async ({ page }) => {
  await openTool(page, 'archive-open');
  await addFiles(page, [fx('archives/unsafe-paths.zip')]);
  const table = page.locator('table.entries');
  for (const name of ['../evil.txt', '/etc/passwd', 'a/../../evil2.txt']) {
    await expect(table.locator('tr', { hasText: name }).first()).toContainText(
      'Unsafe path, will not be extracted',
    );
    await expect(page.getByRole('checkbox', { name, exact: true })).toHaveCount(0);
  }
  await openTool(page, 'archive-open');
  await addFiles(page, [fx('archives/symlink.zip')]);
  await expect(page.locator('tr', { hasText: 'link-to-etc' })).toContainText(
    'Link, will not be extracted',
  );
});

test('an expansion bomb is stopped', async ({ page }) => {
  await openTool(page, 'archive-open');
  await addFiles(page, [fx('archives/bomb.zip')]);
  await expect(page.locator('tr', { hasText: 'zeros.bin' })).toContainText(
    'Expands unusually much',
  );
  await page.getByLabel('zeros.bin').check();
  await page.getByRole('button', { name: 'Download selected', exact: true }).click();
  await expect(page.getByText(/Extraction stopped: the content expands far more/)).toBeVisible();
});

test('a lying size header and a truncated archive give clear errors', async ({ page }) => {
  await openTool(page, 'archive-open');
  await addFiles(page, [fx('archives/lying-size.zip')]);
  await page.getByLabel('liar.bin').check();
  await page.getByRole('button', { name: 'Download selected', exact: true }).click();
  await expect(page.locator('.notice.error')).toBeVisible();
  await openTool(page, 'archive-open');
  await addFiles(page, [fx('archives/truncated.zip')]);
  await expect(page.getByText('The archive is damaged or incomplete.')).toBeVisible();
});

test('TAR.GZ listing with long names', async ({ page }) => {
  await openTool(page, 'archive-open');
  await addFiles(page, [fx('archives/sample.tar.gz')]);
  await expect(page.locator('table.entries')).toContainText('folder');
  await expect(page.locator('tr', { hasText: '../escape.txt' })).toContainText('Unsafe path');
});
