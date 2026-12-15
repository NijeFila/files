import { readFileSync } from 'node:fs';
import ExifReader from 'exifreader';
import { describe, expect, it } from 'vitest';
import { summarizeMetadata } from '../src/core/image/metadata';
import { readOrientation, stripMetadata, type StripOptions } from '../src/core/image/strip';
import { inspectFile, sniffBytes } from '../src/core/inspect/sniff';

const fx = (p: string) =>
  new Uint8Array(readFileSync(new URL(`../fixtures/images/${p}`, import.meta.url)));
const all: StripOptions = { mode: 'all', keepColorProfile: false, keepOrientation: true };
const location: StripOptions = { mode: 'location', keepColorProfile: true, keepOrientation: true };

function tags(bytes: Uint8Array) {
  return ExifReader.load(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    { expanded: true },
  );
}

describe('JPEG metadata', () => {
  const src = fx('photo-metadata.jpg');
  it('fixture really carries EXIF, GPS, XMP, IPTC and ICC', () => {
    const t = tags(src);
    expect(t.gps?.Latitude).toBeCloseTo(44.817, 2);
    expect(t.exif?.Make).toBeDefined();
    expect(t.xmp).toBeDefined();
    expect(t.iptc).toBeDefined();
    expect(t.icc).toBeDefined();
  });
  it('removes everything and keeps the image data byte for byte', () => {
    const { bytes, report } = stripMetadata('jpeg', src, all);
    const t = tags(bytes);
    expect(t.gps).toBeUndefined();
    expect(t.exif).toBeUndefined();
    expect(t.xmp).toBeUndefined();
    expect(t.iptc).toBeUndefined();
    expect(t.icc).toBeUndefined();
    expect(report.removed).toEqual(
      expect.arrayContaining(['exif', 'xmp', 'iptc', 'icc', 'comment', 'trailing']),
    );
    // The entropy-coded scan is untouched: the tail of the output equals the source scan.
    const sos = (b: Uint8Array) => b.findIndex((v, i) => v === 0xff && b[i + 1] === 0xda);
    const end = (b: Uint8Array) =>
      b.findLastIndex((v, i) => v === 0xff && b[i + 1] === 0xd9 && i < b.length - 1);
    const srcScan = src.subarray(sos(src));
    const outScan = bytes.subarray(sos(bytes));
    expect(Buffer.from(outScan).equals(Buffer.from(srcScan.subarray(0, outScan.length)))).toBe(
      true,
    );
    expect(end(bytes)).toBe(bytes.length - 2);
  });
  it('location mode blanks GPS and drops XMP and IPTC, keeps camera data', () => {
    const { bytes, report } = stripMetadata('jpeg', src, location);
    const t = tags(bytes);
    expect(t.gps).toBeUndefined();
    expect(t.exif?.Make?.description).toBe('Fixture Camera Co.');
    expect(t.xmp).toBeUndefined();
    expect(t.iptc).toBeUndefined();
    expect(t.icc).toBeDefined();
    expect(report.removed).toEqual(expect.arrayContaining(['gps', 'xmp', 'iptc']));
  });
  it('keeps only the orientation when asked, so photos stay upright', () => {
    for (let o = 2; o <= 8; o++) {
      const { bytes } = stripMetadata('jpeg', fx(`orientation-${o}.jpg`), all);
      const exif = bytes.subarray(
        bytes.findIndex(
          (v, i) =>
            v === 0x45 && bytes[i + 1] === 0x78 && bytes[i + 2] === 0x69 && bytes[i + 3] === 0x66,
        ) + 6,
      );
      expect(readOrientation(exif)).toBe(o);
      expect(tags(bytes).exif?.Orientation?.value).toBe(o);
    }
    const noOrient = stripMetadata('jpeg', fx('orientation-6.jpg'), {
      ...all,
      keepOrientation: false,
    });
    expect(tags(noOrient.bytes).exif).toBeUndefined();
  });
});

describe('PNG and WebP metadata', () => {
  it('PNG: removes text, EXIF; keeps transparency', () => {
    const src = fx('transparent.png');
    expect(tags(src).gps).toBeDefined();
    const { bytes, report } = stripMetadata('png', src, all);
    const t = tags(bytes);
    expect(t.gps).toBeUndefined();
    expect(t.exif).toBeUndefined();
    expect(Buffer.from(bytes).includes('Test Author')).toBe(false);
    expect(Buffer.from(bytes).includes('IDAT')).toBe(true);
    expect(report.removed).toEqual(expect.arrayContaining(['exif', 'text']));
  });
  it('PNG location mode keeps EXIF with a valid CRC but no GPS', () => {
    const { bytes } = stripMetadata('png', fx('transparent.png'), location);
    const t = tags(bytes);
    expect(t.gps).toBeUndefined();
    expect(t.exif?.Model?.description).toBe('FC-100');
  });
  it('WebP: removes EXIF, XMP and ICC and fixes the feature flags', () => {
    const src = fx('photo-metadata.webp');
    expect(tags(src).gps).toBeDefined();
    const { bytes } = stripMetadata('webp', src, all);
    const t = tags(bytes);
    expect(t.gps).toBeUndefined();
    expect(t.xmp).toBeUndefined();
    expect(t.icc).toBeUndefined();
    const dv = new DataView(bytes.buffer, bytes.byteOffset);
    expect(dv.getUint32(4, true)).toBe(bytes.length - 8);
    expect(bytes[20]! & 0x2c).toBe(0);
  });
  it('WebP location mode keeps camera data', () => {
    const t = tags(stripMetadata('webp', fx('photo-metadata.webp'), location).bytes);
    expect(t.gps).toBeUndefined();
    expect(t.exif?.Make).toBeDefined();
  });
});

describe('format sniffing', () => {
  const sniff = (p: string) => inspectFile(new Blob([fx(p) as BlobPart]), p);
  it('recognises formats by content, not name', async () => {
    expect((await sniff('photo.heic')).format).toBe('heic');
    expect((await sniff('photo.avif')).format).toBe('avif');
    expect((await sniff('photo-metadata.webp')).format).toBe('webp');
    expect((await sniff('small.bmp')).format).toBe('bmp');
    const fake = await sniff('not-really.png');
    expect(fake.format).toBe('txt');
    expect(fake.extensionMismatch).toBe(true);
  });
  it('recognises an icon by its whole image count', () => {
    const ico = (count: number) => {
      const b = new Uint8Array(64);
      b.set([0, 0, 1, 0, count & 0xff, count >> 8]);
      return b;
    };
    expect(sniffBytes(ico(1))).toBe('ico');
    expect(sniffBytes(ico(256))).toBe('ico');
    expect(sniffBytes(ico(0))).toBeNull();
  });
  it('detects animation and reads dimensions from headers', async () => {
    for (const p of ['animated.gif', 'animated.png', 'animated.webp'])
      expect((await sniff(p)).facts.animated, p).toBe(true);
    expect((await sniff('still.gif')).facts.animated).toBe(false);
    expect((await sniff('transparent.png')).facts.animated).toBe(false);
    expect((await sniff('photo-metadata.jpg')).facts).toMatchObject({ width: 640, height: 480 });
    expect((await sniff('photo.heic')).facts).toMatchObject({ width: 400, height: 300 });
    // Stored size, as decoders and PDF embedding need it, plus the turn that displays it upright.
    expect((await sniff('orientation-6.jpg')).facts).toMatchObject({
      width: 80,
      height: 120,
      orientation: 6,
    });
    expect((await sniff('huge-dimensions.png')).facts).toMatchObject({
      width: 60000,
      height: 60000,
    });
  });
});

describe('the after-check that the UI shows', () => {
  const summary = (b: Uint8Array) =>
    summarizeMetadata(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
  for (const [file, format] of [
    ['photo-metadata.jpg', 'jpeg'],
    ['photo-metadata.webp', 'webp'],
  ] as const) {
    it(`${file}: a kept color profile does not count as dates or authorship`, () => {
      const { bytes } = stripMetadata(format, fx(file), {
        mode: 'all',
        keepColorProfile: true,
        keepOrientation: true,
      });
      const f = summary(bytes).flags;
      expect(f.colorProfile).toBe(true);
      expect([f.location, f.camera, f.people, f.dates, f.serial]).toEqual([
        false,
        false,
        false,
        false,
        false,
      ]);
    });
    it(`${file}: location-only leaves no location, keeps the camera`, () => {
      const before = summary(fx(file)).flags;
      expect(before.location).toBe(true);
      const { bytes } = stripMetadata(format, fx(file), location);
      const after = summary(bytes);
      expect(after.flags.location).toBe(false);
      expect(after.location).toBeUndefined();
      expect(after.flags.camera).toBe(true);
    });
  }
});
