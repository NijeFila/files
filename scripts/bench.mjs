// Wall-clock timings through the real UI (click to finished result), in Google Chrome.
// Inputs are generated into .scratch/bench. Run `pnpm build`, start `npx vite preview --port 5191`,
// then: node scripts/bench.mjs
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import * as XLSX from 'xlsx';

const BASE = 'http://localhost:5191/';
const dir = new URL('../.scratch/bench/', import.meta.url);
mkdirSync(dir, { recursive: true });
const p = (name) => new URL(name, dir).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const fx = (name) =>
  new URL(`../fixtures/${name}`, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const mib = (path) => (readFileSync(path).length / 1048576).toFixed(1);

async function textPdf(pages, label) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= pages; i++) {
    const page = doc.addPage([595.28, 841.89]);
    for (let l = 0; l < 40; l++)
      page.drawText(
        `${label} page ${i}, line ${l + 1}: the quick brown fox jumps over the lazy dog.`,
        { x: 50, y: 790 - l * 18, size: 10, font },
      );
  }
  return doc.save();
}

console.log('generating inputs…');
writeFileSync(p('text-200-a.pdf'), await textPdf(200, 'A'));
writeFileSync(p('text-200-b.pdf'), await textPdf(200, 'B'));
{
  // Each page gets its own copy of the photo, as a scanner or phone would produce.
  const out = await PDFDocument.create();
  for (let i = 0; i < 20; i++) {
    const img = await out.embedJpg(readFileSync(fx('images/big-photo.jpg')));
    out.addPage([595.28, 841.89]).drawImage(img, { x: 40, y: 300, width: 515, height: 343 });
  }
  writeFileSync(p('photos-20.pdf'), await out.save());
}
{
  const rows = [['ID', 'Ime', 'Grad', 'Iznos', 'Datum']];
  for (let i = 0; i < 50_000; i++)
    rows.push([
      String(i).padStart(6, '0'),
      `Kupac ${i} Đorđević`,
      i % 2 ? 'Čačak' : 'Niš',
      Math.round(i * 37.5) / 10,
      new Date(Date.UTC(2024, i % 12, 1 + (i % 28))),
    ]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows, { cellDates: true }), 'Kupci');
  writeFileSync(p('rows-50k.xlsx'), XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
}
{
  // 40 files of 2.5 MiB that compress poorly, plus 40 text files that compress well.
  mkdirSync(new URL('zip-in/', dir), { recursive: true });
  let seed = 1;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) >>> 24) & 255;
  for (let i = 0; i < 40; i++) {
    const b = Buffer.alloc(2.5 * 1048576);
    for (let j = 0; j < b.length; j++) b[j] = rnd();
    writeFileSync(p(`zip-in/blob-${i}.bin`), b);
    writeFileSync(
      p(`zip-in/log-${i}.txt`),
      'INFO 2024-05-17 request served in 12 ms\n'.repeat(60_000),
    );
  }
}
// A 12-megapixel HEIC like a phone writes, if the fixture Python environment is present
// (scripts/fixtures/requirements.txt).
const py = ['.scratch/venv/Scripts/python.exe', '.scratch/venv/bin/python'].find((f) =>
  existsSync(f),
);
const heic12 =
  py &&
  spawnSync(py, [
    '-c',
    `
from pillow_heif import register_heif_opener
register_heif_opener()
from PIL import Image
Image.open(r'${fx('images/big-photo.jpg')}').resize((4032, 3024)).save(r'${p('phone-12mp.heic')}', quality=85)
`,
  ]).status === 0;
const photos = Array.from({ length: 10 }, () => fx('images/big-photo.jpg'));
const zipInputs = Array.from({ length: 40 }, (_, i) => [
  p(`zip-in/blob-${i}.bin`),
  p(`zip-in/log-${i}.txt`),
]).flat();

const browser = await chromium.launch({ channel: 'chrome' });
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  serviceWorkers: 'block',
});
const page = await context.newPage();
const rows = [];

async function time(
  label,
  input,
  tool,
  files,
  setup,
  run,
  done = (pg) => pg.locator('.results').first().waitFor({ timeout: 600_000 }),
) {
  await page.goto('about:blank');
  await page.goto(`${BASE}#/t/${tool}?lang=en`);
  await page.locator('.work input[type=file]').first().setInputFiles(files);
  if (setup) await setup(page);
  const t0 = Date.now();
  await run(page);
  await done(page);
  const s = ((Date.now() - t0) / 1000).toFixed(1);
  rows.push([label, input, s]);
  console.log(`${label}: ${s} s`);
}

const click = (name) => (pg) => pg.getByRole('button', { name, exact: true }).click();

await time(
  'Merge two PDFs',
  `2 × 200 pages (${mib(p('text-200-a.pdf'))} + ${mib(p('text-200-b.pdf'))} MiB)`,
  'pdf-merge',
  [p('text-200-a.pdf'), p('text-200-b.pdf')],
  (pg) => pg.getByText('200 pages').first().waitFor(),
  click('Merge 2 files'),
);
await time(
  'Compress PDF, lossless',
  `20 photo pages (${mib(p('photos-20.pdf'))} MiB)`,
  'pdf-compress',
  [p('photos-20.pdf')],
  (pg) => pg.getByText('Lossless', { exact: true }).click(),
  click('Compress'),
);
await time(
  'Compress PDF, balanced',
  `20 photo pages (${mib(p('photos-20.pdf'))} MiB)`,
  'pdf-compress',
  [p('photos-20.pdf')],
  (pg) => pg.getByText('Balanced', { exact: true }).click(),
  click('Compress'),
);
await time(
  'Split into single pages',
  '200 pages',
  'pdf-split',
  [p('text-200-a.pdf')],
  (pg) => pg.locator('.tile').first().waitFor(),
  click('Split'),
);
await time(
  'Compress JPEG photos',
  '10 × 2400×1600 JPEG',
  'image-compress',
  photos,
  null,
  click('Compress 10 images'),
);
await time(
  'Convert to WebP',
  '10 × 2400×1600 JPEG',
  'image-convert',
  photos,
  (pg) => pg.getByLabel('Convert to').selectOption('webp'),
  click('Convert 10 images'),
);
await time(
  'Convert to AVIF',
  '1 × 2400×1600 JPEG',
  'image-convert',
  [fx('images/big-photo.jpg')],
  (pg) => pg.getByLabel('Convert to').selectOption('avif'),
  click('Convert'),
);
if (heic12)
  await time(
    'HEIC to JPEG',
    '1 HEIC photo, 4032×3024',
    'image-convert',
    [p('phone-12mp.heic')],
    (pg) => pg.getByLabel('Convert to').selectOption('jpeg'),
    click('Convert'),
  );
await time(
  'Remove photo metadata',
  '10 × 1.3 MiB JPEG',
  'image-metadata',
  photos,
  null,
  click('Remove metadata from 10 images'),
);
const ocr = (pg) =>
  pg.waitForFunction(
    () => (document.querySelector('textarea.ocr-text')?.value ?? '').length > 20,
    null,
    { timeout: 600_000 },
  );
const latin = async (pg) => {
  await pg.getByRole('checkbox', { name: 'English' }).uncheck();
  await pg.getByRole('checkbox', { name: 'Serbian, Latin' }).check();
};
await time(
  'Text recognition, first run',
  '1 page, Serbian Latin (model load included)',
  'ocr',
  [fx('ocr/ocr-latin.png')],
  latin,
  click('Recognize text'),
  ocr,
);
await time(
  'Text recognition, PDF',
  '1 scanned PDF page at 300 dpi',
  'ocr',
  [fx('pdf/scanned-latin.pdf')],
  latin,
  click('Recognize text'),
  ocr,
);
{
  // Reading happens when the file is chosen (the preview); saving reuses the parsed table.
  await page.goto('about:blank');
  await page.goto(`${BASE}#/t/data-convert?lang=en`);
  const t0 = Date.now();
  await page
    .locator('.work input[type=file]')
    .first()
    .setInputFiles([p('rows-50k.xlsx')]);
  await page.locator('table.data').waitFor({ timeout: 120_000 });
  const s = ((Date.now() - t0) / 1000).toFixed(1);
  rows.push(['Open XLSX with preview', `50,000 rows (${mib(p('rows-50k.xlsx'))} MiB)`, s]);
  console.log(`Open XLSX: ${s} s`);
}
await time(
  'Then save as CSV',
  '50,000 rows',
  'data-convert',
  [p('rows-50k.xlsx')],
  (pg) => pg.locator('table.data').waitFor({ timeout: 120_000 }),
  click('Convert'),
);
await time('Create ZIP', '80 files, 120 MiB', 'zip-create', zipInputs, null, click('Create ZIP'));
await time(
  'Website images',
  '1 photo → 4 widths × AVIF, WebP, JPEG',
  'web-images',
  [fx('images/big-photo.jpg')],
  null,
  click('Prepare image'),
);
await time(
  'Video to MP4',
  '3 s 640×360 WebM',
  'video-convert',
  [fx('media/clip.webm')],
  (pg) => pg.getByText(/640 × 360/).waitFor(),
  click('Convert'),
);

await browser.close();
console.log('\n| Task | Input | Seconds |\n| --- | --- | ---: |');
for (const r of rows) console.log(`| ${r.join(' | ')} |`);
