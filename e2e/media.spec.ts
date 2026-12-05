import { addFiles, expect, fx, openTool, runAndDownload, test } from './helpers';

// Runs in Google Chrome (project "chrome"): Chromium builds without proprietary codecs cannot
// decode or encode H.264 and AAC.
test.describe.configure({ timeout: 180_000 });

const ascii = (b: Uint8Array, start: number, end: number) =>
  String.fromCharCode(...b.subarray(start, end));

test('WAV to MP3 and FLAC to Ogg Opus', async ({ page }) => {
  await openTool(page, 'audio-convert');
  await addFiles(page, [fx('media/tone.wav')]);
  await expect(page.getByText('Length 0:03')).toBeVisible();
  await page.getByText('MP3', { exact: true }).click();
  const mp3 = await runAndDownload(page, page.getByRole('button', { name: 'Convert' }));
  expect(mp3.name).toBe('tone.mp3');
  // An ID3 tag or an MPEG frame sync at the start.
  expect(
    ascii(mp3.bytes, 0, 3) === 'ID3' || (mp3.bytes[0] === 0xff && (mp3.bytes[1]! & 0xe0) === 0xe0),
  ).toBe(true);
  expect(mp3.bytes.length).toBeLessThan(529_278 / 4);

  await openTool(page, 'audio-convert');
  await addFiles(page, [fx('media/tone.flac')]);
  await page.getByText('Ogg Opus', { exact: true }).click();
  const ogg = await runAndDownload(page, page.getByRole('button', { name: 'Convert' }));
  expect(ascii(ogg.bytes, 0, 4)).toBe('OggS');
  expect(Buffer.from(ogg.bytes).includes(Buffer.from('OpusHead'))).toBe(true);
});

test('audio from a video file, lossless FLAC', async ({ page }) => {
  await openTool(page, 'audio-convert');
  await addFiles(page, [fx('media/clip.mp4')]);
  await page.getByText(/^FLAC/).click();
  const flac = await runAndDownload(page, page.getByRole('button', { name: 'Convert' }));
  expect(ascii(flac.bytes, 0, 4)).toBe('fLaC');
});

test('convert a video to MP4 without enlarging it', async ({ page }) => {
  await openTool(page, 'video-convert');
  await addFiles(page, [fx('media/clip.webm')]);
  await expect(page.getByText(/640 × 360/)).toBeVisible();
  await page.getByLabel('Largest height').selectOption('480');
  const mp4 = await runAndDownload(page, page.getByRole('button', { name: 'Convert' }), 150_000);
  expect(ascii(mp4.bytes, 4, 8)).toBe('ftyp');
  // 480 is the limit; the 360p source is not enlarged, and the name says what it is.
  expect(mp4.name).toBe('clip-360p.mp4');
});
