import ExifReader from 'exifreader';
import {
  addFiles,
  expect,
  fx,
  fxBytes,
  imageSize,
  magic,
  openTool,
  readPng,
  runAndDownload,
  test,
} from './helpers';

const tags = (bytes: Uint8Array) =>
  ExifReader.load(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    { expanded: true },
  );

test('convert keeps transparency in WebP', async ({ page }) => {
  await openTool(page, 'image-convert');
  await addFiles(page, [fx('images/transparent.png')]);
  await page.getByLabel('Convert to').selectOption('webp');
  const out = await runAndDownload(page, page.getByRole('button', { name: 'Convert' }));
  expect(out.name).toBe('transparent.webp');
  expect(magic(out.bytes)).toBe('webp');
  // Lossy WebP with alpha carries an ALPH chunk; lossless uses VP8L, which always has alpha.
  const text = Buffer.from(out.bytes).toString('latin1');
  expect(text.includes('ALPH') || text.includes('VP8L')).toBe(true);
});

test('JPEG target warns about transparency and fills it with the background', async ({ page }) => {
  await openTool(page, 'image-convert');
  await addFiles(page, [fx('images/transparent.png')]);
  await page.getByLabel('Convert to').selectOption('jpeg');
  await expect(page.getByText('JPEG has no transparency.')).toBeVisible();
  const out = await runAndDownload(page, page.getByRole('button', { name: 'Convert' }));
  expect(magic(out.bytes)).toBe('jpeg');
});

test('HEIC photos convert to JPEG with orientation applied', async ({ page }) => {
  await openTool(page, 'image-convert');
  await addFiles(page, [fx('images/photo.heic'), fx('images/rotated-90.heic')]);
  await page.getByLabel('Convert to').selectOption('jpeg');
  await page.getByRole('button', { name: 'Convert 2 images' }).click();
  await expect(page.locator('.results .row')).toHaveCount(2, { timeout: 60_000 });
  await expect(page.locator('.results')).toContainText('photo.jpg');
});

test('animated images are not flattened without consent', async ({ page }) => {
  await openTool(page, 'image-convert');
  await addFiles(page, [fx('images/animated.gif')]);
  await page.getByLabel('Convert to').selectOption('jpeg');
  await expect(
    page.getByText('animated.gif is animated. JPEG keeps only the first frame.'),
  ).toBeVisible();
  const run = page.getByRole('button', { name: 'Convert' });
  await expect(run).toBeDisabled();
  await page.getByLabel('Keep only the first frame').check();
  await expect(run).toBeEnabled();
});

test('PDF and website tools also ask before using one frame of an animation', async ({ page }) => {
  for (const [tool, run, format] of [
    ['images-to-pdf', 'Create PDF', 'PDF'],
    ['photos-to-pdf', 'Create PDF', 'PDF'],
    ['email-documents', 'Create PDF for email', 'PDF'],
    ['web-images', 'Prepare image', 'AVIF, WebP, JPEG'],
    ['web-favicon', 'Create icons', 'PNG'],
    ['web-og-image', 'Create preview image', 'JPEG'],
  ] as const) {
    await openTool(page, tool);
    await addFiles(page, [fx('images/animated.webp')]);
    await expect(
      page.getByText(`animated.webp is animated. ${format} keeps only the first frame.`),
    ).toBeVisible();
    const button = page.getByRole('button', { name: run, exact: true });
    await expect(button).toBeDisabled();
    await page.getByLabel('Keep only the first frame').check();
    await expect(button).toBeEnabled();
  }
});

test('compression offers the original when the result would be larger', async ({ page }) => {
  // First a heavily compressed photo...
  await openTool(page, 'image-compress');
  await addFiles(page, [fx('images/photo-metadata.jpg')]);
  await page.getByRole('slider', { name: 'Quality' }).fill('10');
  const small = await runAndDownload(page, page.getByRole('button', { name: 'Compress' }));
  // ...which at a higher quality would only grow.
  await openTool(page, 'image-compress');
  await page
    .locator('.work input[type=file]')
    .first()
    .setInputFiles({ name: 'small.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(small.bytes) });
  await page.getByRole('slider', { name: 'Quality' }).fill('95');
  const out = await runAndDownload(page, page.getByRole('button', { name: 'Compress' }));
  await expect(
    page.getByText('The result was not smaller, so the original is offered unchanged.'),
  ).toBeVisible();
  expect(Buffer.from(out.bytes).equals(Buffer.from(small.bytes))).toBe(true);
});

test('file lists show a turned photo at the size it is displayed', async ({ page }) => {
  await openTool(page, 'image-convert');
  // Stored as 80 x 120 pixels, shown upright as 120 x 80.
  await addFiles(page, [fx('images/orientation-6.jpg')]);
  await expect(page.locator('.work .row')).toContainText('120 × 80');
});

test('a list of several files can be emptied at once', async ({ page }) => {
  await openTool(page, 'image-convert');
  await addFiles(page, [fx('images/orientation-1.jpg'), fx('images/transparent.png')]);
  await expect(page.locator('.work .row')).toHaveCount(2);
  await page.getByRole('button', { name: 'Remove all' }).click();
  await expect(page.locator('.work .row')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Choose files' })).toBeVisible();
});

test('compression reports the measured change and keeps dimensions', async ({ page }) => {
  await openTool(page, 'image-compress');
  await addFiles(page, [fx('images/big-photo.jpg')]);
  const out = await runAndDownload(page, page.getByRole('button', { name: 'Compress' }));
  expect(magic(out.bytes)).toBe('jpeg');
  expect(imageSize(out.bytes)).toEqual({ width: 2400, height: 1600 });
  const before = fxBytes('images/big-photo.jpg').length;
  expect(out.bytes.length).toBeLessThan(before);
  const pct = Math.round((1 - out.bytes.length / before) * 100);
  await expect(page.locator('.results')).toContainText(`${pct}% smaller`);
});

test('resize by percentage', async ({ page }) => {
  await openTool(page, 'image-resize');
  await addFiles(page, [fx('images/big-photo.jpg')]);
  await page.getByText('Percentage', { exact: true }).click();
  await page.getByRole('spinbutton', { name: 'Percent' }).fill('25');
  const out = await runAndDownload(page, page.getByRole('button', { name: 'Resize' }));
  expect(imageSize(out.bytes)).toEqual({ width: 600, height: 400 });
});

test('a number field can be cleared and typed into', async ({ page }) => {
  await openTool(page, 'image-resize');
  await page.getByText('Percentage', { exact: true }).click();
  const percent = page.getByRole('spinbutton', { name: 'Percent' });
  await percent.press('ControlOrMeta+a');
  await percent.press('Backspace');
  await expect(percent).toHaveValue('');
  await percent.pressSequentially('25');
  await expect(percent).toHaveValue('25');
});

test('crop and rotate: rotating a 120x80 image gives 80x120', async ({ page }) => {
  await openTool(page, 'image-edit');
  await addFiles(page, [fx('images/orientation-1.jpg')]);
  await expect(page.locator('.editor img')).toBeVisible();
  await page.getByRole('button', { name: 'Rotate right' }).click();
  await expect(page.getByText('Result: 80 × 120 px')).toBeVisible();
  await page.getByLabel('Format').selectOption('png');
  const out = await runAndDownload(page, page.getByRole('button', { name: 'Save image' }));
  const png = readPng(out.bytes);
  expect([png.width, png.height]).toEqual([80, 120]);
  // The red marker sits top-left in the upright image; after a right turn it is top-right.
  const [r, g] = png.pixel(png.width - 6, 6);
  expect(r).toBeGreaterThan(180);
  expect(g).toBeLessThan(90);
});

test('crop box follows the pointer and arrow keys on a turned picture', async ({ page }) => {
  await openTool(page, 'image-edit');
  await addFiles(page, [fx('images/orientation-1.jpg')]);
  await expect(page.locator('.editor img')).toBeVisible();
  // A square on the 120x80 picture: full height, free to move sideways only.
  await page.getByLabel('Crop shape').selectOption('1:1');
  await page.getByRole('button', { name: 'Rotate right' }).click();
  const crop = page.getByRole('group', { name: /^Crop area/ });
  const left = () => crop.evaluate((el) => parseFloat((el as HTMLElement).style.left));
  const start = await left();
  // Turned right, the picture's left edge is at the top, so down on screen is right in the
  // picture: the box moves along it.
  await crop.press('ArrowDown');
  await expect.poll(left).toBeGreaterThan(start);
  const afterKey = await left();
  const box = (await crop.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 30, { steps: 5 });
  await page.mouse.up();
  await expect.poll(left).toBeLessThan(afterKey);
});

test('metadata: shows location and camera, removes everything, verifies the result', async ({
  page,
}) => {
  await openTool(page, 'image-metadata');
  await addFiles(page, [fx('images/photo-metadata.jpg')]);
  await expect(page.getByText('Location where the photo was taken')).toBeVisible();
  await expect(page.getByText('Camera or phone model')).toBeVisible();
  await expect(page.getByText(/Coordinates: 44\.81/)).toBeVisible();
  const out = await runAndDownload(page, page.getByRole('button', { name: 'Remove metadata' }));
  await expect(page.getByText('No location, camera, author or date data remain.')).toBeVisible();
  const t = tags(out.bytes);
  expect(t.gps).toBeUndefined();
  expect(t.exif?.Make).toBeUndefined();
  expect(t.xmp).toBeUndefined();
  expect(t.iptc).toBeUndefined();
  // The pixels are copied, not re-encoded: the scan data is identical.
  const src = fxBytes('images/photo-metadata.jpg');
  const sos = (b: Uint8Array) => Buffer.from(b).indexOf(Buffer.from([0xff, 0xda]));
  const tail = Buffer.from(src.subarray(sos(src), sos(src) + 2000));
  expect(Buffer.from(out.bytes).includes(tail)).toBe(true);
});

test('metadata: location-only keeps the camera model', async ({ page }) => {
  await openTool(page, 'image-metadata');
  await addFiles(page, [fx('images/photo-metadata.jpg'), fx('images/photo-metadata.webp')]);
  await page.getByText('Only the location', { exact: true }).click();
  await page.getByRole('button', { name: 'Remove metadata from 2 images' }).click();
  await expect(page.locator('.results .row')).toHaveCount(2);
  await expect(page.getByText('No location remains.').first()).toBeVisible();
  // The check describes the files that were made, whatever is chosen afterwards.
  await page.getByText('Everything', { exact: true }).click();
  await expect(page.getByText('No location remains.').first()).toBeVisible();
  await expect(page.locator('.checks .warn')).toHaveCount(0);
});

test('broken and disguised images are refused clearly', async ({ page }) => {
  await openTool(page, 'image-convert');
  await addFiles(page, [fx('images/not-really.png')]);
  await expect(
    page.getByText('not-really.png: this tool does not accept Text files.'),
  ).toBeVisible();
  await addFiles(page, [fx('images/huge-dimensions.png')]);
  await page.getByRole('button', { name: 'Convert' }).click();
  await expect(
    page.getByText('The image is too large for this browser to hold in memory.'),
  ).toBeVisible();
  await openTool(page, 'image-convert');
  await addFiles(page, [fx('images/truncated.jpg')]);
  await page.getByRole('button', { name: 'Convert' }).click();
  await expect(page.locator('.notice.error, .results').first()).toBeVisible();
});
