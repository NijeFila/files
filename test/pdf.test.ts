import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  addPageNumbers,
  addWatermark,
  imagesToPdf,
  orientationMatrix,
} from '../src/core/pdf/compose';
import { rotateOrientation } from '../src/core/image/geometry';
import { compressPdf, recompressJpegs } from '../src/core/pdf/compress';
import { assemble, assembleArgs, pageCount, parsePageRanges } from '../src/core/pdf/pages';
import { assertNotEncrypted, protectPdf, unlockPdf } from '../src/core/pdf/protect';
import { encryptionReport } from '../src/core/pdf/qpdf';
import { splitByGroups, splitEvery } from '../src/core/pdf/split';
import { blobOf, fontBytes, makePdf, pageTexts, rotations } from './helpers';

describe('page ranges', () => {
  it('parses lists, ranges, open ranges and reversed ranges', () => {
    expect(parsePageRanges('1-3, 5; 8-', 9)).toEqual([0, 1, 2, 4, 7, 8]);
    expect(parsePageRanges('-2', 5)).toEqual([0, 1]);
    expect(parsePageRanges('3-1', 5)).toEqual([2, 1, 0]);
  });
  it('reads spaces around a dash as part of the range', () => {
    expect(parsePageRanges('8 - 10', 12)).toEqual([7, 8, 9]);
    expect(parsePageRanges('1 – 2, 4 -', 5)).toEqual([0, 1, 3, 4]);
    expect(parsePageRanges('1 3  5', 5)).toEqual([0, 2, 4]);
  });
  it('rejects pages outside the document and junk', () => {
    expect(() => parsePageRanges('0', 5)).toThrow();
    expect(() => parsePageRanges('6', 5)).toThrow();
    expect(() => parsePageRanges('a-b', 5)).toThrow();
    expect(() => parsePageRanges('  ', 5)).toThrow();
  });
  it('groups consecutive pages and rotations into short qpdf arguments', () => {
    const args = assembleArgs(
      ['a.pdf', 'b.pdf'],
      [
        { file: 0, page: 0, rotate: 0 },
        { file: 0, page: 1, rotate: 90 },
        { file: 1, page: 4, rotate: 90 },
        { file: 0, page: 2, rotate: 180 },
      ],
    );
    expect(args).toEqual([
      '/in/a.pdf',
      '--pages',
      '/in/a.pdf',
      '1-2',
      '/in/b.pdf',
      '5',
      '/in/a.pdf',
      '3',
      '--',
      '--rotate=+90:2-3',
      '--rotate=+180:4',
      '/out/out.pdf',
    ]);
  });
});

describe('assemble with qpdf', () => {
  it('merges, reorders and rotates pages across files', async () => {
    const a = { name: 'a.pdf', data: blobOf(await makePdf(3, 'A')) };
    const b = { name: 'b.pdf', data: blobOf(await makePdf(2, 'B')) };
    const out = await assemble(
      [a, b],
      [
        { file: 1, page: 1, rotate: 0 },
        { file: 0, page: 2, rotate: 90 },
        { file: 0, page: 0, rotate: 270 },
      ],
    );
    expect(await pageTexts(out)).toEqual(['B page 2', 'A page 3', 'A page 1']);
    expect(await rotations(out)).toEqual([0, 90, 270]);
  });
  it('counts pages and reports damaged input', async () => {
    expect(await pageCount({ name: 'a.pdf', data: blobOf(await makePdf(4, 'A')) })).toBe(4);
    await expect(
      pageCount({ name: 'x.pdf', data: new Blob(['%PDF-1.7\nnot really']) }),
    ).rejects.toMatchObject({ code: 'pdfDamaged' });
  });
});

describe('split', () => {
  it('splits by groups and by fixed size', async () => {
    const input = { name: 's.pdf', data: blobOf(await makePdf(5, 'S')) };
    const groups = await splitByGroups(input, [[0, 1], [4]]);
    expect(await Promise.all(groups.map((g) => pageTexts(g.pdf)))).toEqual([
      ['S page 1', 'S page 2'],
      ['S page 5'],
    ]);
    const every = await splitEvery(input, 2);
    expect(every.map((p) => p.pages)).toEqual([[0, 1], [2, 3], [4]]);
    expect(await pageTexts(every[2]!.pdf)).toEqual(['S page 5']);
    expect((await splitEvery(input, 1)).map((p) => p.pages)).toEqual([[0], [1], [2], [3], [4]]);
  });
});

describe('encryption', () => {
  it('encrypts with AES-256 and opens only with the password', async () => {
    const input = { name: 'p.pdf', data: blobOf(await makePdf(2, 'P')) };
    const enc = await protectPdf(input, {
      userPassword: 'šifra-1',
      ownerPassword: '',
      print: 'full',
      modify: true,
      copy: true,
    });
    const report = await encryptionReport({ name: 'e.pdf', data: blobOf(enc) }, 'šifra-1');
    expect(report).toMatchObject({ encrypted: true, bits: 256, method: 'AESv3' });
    await expect(pageTexts(enc)).rejects.toThrow();
    expect(await pageTexts(enc, 'šifra-1')).toEqual(['P page 1', 'P page 2']);
  });
  it('unlocks with the open password only when nothing is restricted', async () => {
    const plain = { name: 'p.pdf', data: blobOf(await makePdf(1, 'P')) };
    const open = await protectPdf(plain, {
      userPassword: 'u',
      ownerPassword: '',
      print: 'full',
      modify: true,
      copy: true,
    });
    const unlocked = await unlockPdf({ name: 'o.pdf', data: blobOf(open) }, 'u');
    expect(await pageTexts(unlocked)).toEqual(['P page 1']);
    await assertNotEncrypted({ name: 'u.pdf', data: blobOf(unlocked) });

    const restricted = await protectPdf(plain, {
      userPassword: 'u',
      ownerPassword: 'owner',
      print: 'low',
      modify: false,
      copy: false,
    });
    const r = { name: 'r.pdf', data: blobOf(restricted) };
    await expect(unlockPdf(r, 'u')).rejects.toMatchObject({ code: 'pdfOwnerPasswordNeeded' });
    await expect(unlockPdf(r, 'wrong')).rejects.toMatchObject({ code: 'pdfWrongPassword' });
    expect(await pageTexts(await unlockPdf(r, 'owner'))).toEqual(['P page 1']);
  });
  it('refuses restrictions without a separate owner password', async () => {
    const plain = { name: 'p.pdf', data: blobOf(await makePdf(1, 'P')) };
    await expect(
      protectPdf(plain, {
        userPassword: 'u',
        ownerPassword: 'u',
        print: 'none',
        modify: true,
        copy: true,
      }),
    ).rejects.toMatchObject({ code: 'unsupported' });
  });
  it('treats an owner-restricted file that opens freely as encrypted', async () => {
    const plain = { name: 'p.pdf', data: blobOf(await makePdf(1, 'P')) };
    // User password set but known; then check the guard used by every editing tool.
    const enc = await protectPdf(plain, {
      userPassword: 'x',
      ownerPassword: 'y',
      print: 'none',
      modify: false,
      copy: false,
    });
    await expect(assertNotEncrypted({ name: 'e.pdf', data: blobOf(enc) })).rejects.toMatchObject({
      code: 'pdfEncrypted',
    });
  });
});

describe('page numbers and watermarks', () => {
  it('numbers selected pages, upright on rotated pages', async () => {
    const base = await assemble(
      [{ name: 'a.pdf', data: blobOf(await makePdf(3, 'A')) }],
      [
        { file: 0, page: 0, rotate: 0 },
        { file: 0, page: 1, rotate: 90 },
        { file: 0, page: 2, rotate: 0 },
      ],
    );
    const out = await addPageNumbers(base, {
      template: '{n} / {total}',
      position: 'bottom-center',
      start: 1,
      fontSize: 11,
      marginMm: 10,
      pages: [0, 1, 2],
    });
    const texts = await pageTexts(out);
    expect(texts[0]).toContain('1 / 3');
    expect(texts[1]).toContain('2 / 3');
    expect(texts[2]).toContain('3 / 3');
  });
  it('embeds a Unicode font for Serbian Latin and Cyrillic', async () => {
    const out = await addPageNumbers(
      await makePdf(1, 'A'),
      {
        template: 'Strana {n} — Страна {n}',
        position: 'top-right',
        start: 7,
        fontSize: 10,
        marginMm: 12,
        pages: [0],
      },
      fontBytes,
    );
    expect((await pageTexts(out))[0]).toContain('Strana 7 — Страна 7');
    const wm = await addWatermark(
      await makePdf(1, 'A'),
      {
        kind: 'text',
        text: 'Poverljivo — čćžšđ',
        fontSize: 48,
        opacity: 0.2,
        angle: 45,
        color: [0.6, 0.1, 0.1],
      },
      [0],
      fontBytes,
    );
    expect((await pageTexts(wm))[0]).toContain('Poverljivo — čćžšđ');
  });
  it('refuses characters the bundled font cannot draw instead of drawing boxes', async () => {
    await expect(
      addWatermark(
        await makePdf(1, 'A'),
        { kind: 'text', text: '機密', fontSize: 40, opacity: 0.3, angle: 0, color: [0, 0, 0] },
        [0],
        fontBytes,
      ),
    ).rejects.toMatchObject({ code: 'unsupported' });
  });
});

describe('images to PDF', () => {
  it('turns an orientation by quarter turns, so a JPEG can be rotated without re-encoding', () => {
    // Which corner of the page box a corner of the stored picture lands in.
    const where = (o: number, u: number, v: number) => {
      const [a, b, c, d, e, f] = orientationMatrix(o, 0, 0, 1, 1);
      const x = a * u + c * v + e;
      const y = b * u + d * v + f;
      return `${y > 0.5 ? 'top' : 'bottom'}-${x < 0.5 ? 'left' : 'right'}`;
    };
    const clockwise: Record<string, string> = {
      'top-left': 'top-right',
      'top-right': 'bottom-right',
      'bottom-right': 'bottom-left',
      'bottom-left': 'top-left',
    };
    for (let o = 1; o <= 8; o++) {
      const turned = rotateOrientation(o, 90);
      // The stored picture's top corners (u 0 and 1, v 1) each move one corner clockwise.
      expect(where(turned, 0, 1)).toBe(clockwise[where(o, 0, 1)]);
      expect(where(turned, 1, 1)).toBe(clockwise[where(o, 1, 1)]);
      expect(rotateOrientation(o, 180)).toBe(rotateOrientation(turned, 90));
      expect(rotateOrientation(o, 0)).toBe(o);
    }
    expect([rotateOrientation(1, 90), rotateOrientation(1, 270), rotateOrientation(6, 90)]).toEqual(
      [6, 8, 3],
    );
  });
  it('maps every EXIF orientation to a matrix that lands inside the box', () => {
    for (let o = 1; o <= 8; o++) {
      const [a, b, c, d, e, f] = orientationMatrix(o, 10, 20, 100, 50);
      const corners = [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ].map(([u, v]) => [a * u! + c * v! + e, b * u! + d * v! + f]);
      const xs = corners.map((p) => p[0]!);
      const ys = corners.map((p) => p[1]!);
      expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]).toEqual([
        10, 110, 20, 70,
      ]);
    }
  });
  it('builds pages in A4 with auto orientation', async () => {
    const png = Uint8Array.from(
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP4z8Dwn4GBgQEAJfQD/+3N/K8AAAAASUVORK5CYII=',
        'base64',
      ),
    );
    const pdf = await imagesToPdf(
      [
        { bytes: png, type: 'png', width: 2, height: 1 },
        { bytes: png, type: 'png', width: 2, height: 1, orientation: 6 },
      ],
      { size: 'a4', orientation: 'auto', marginMm: 10 },
    );
    const doc = await PDFDocument.load(pdf);
    const sizes = doc.getPages().map((p) => [Math.round(p.getWidth()), Math.round(p.getHeight())]);
    expect(sizes).toEqual([
      [842, 595],
      [595, 842],
    ]);
  });
});

describe('compression', () => {
  it('lossless mode keeps text and page count', async () => {
    const input = { name: 'c.pdf', data: blobOf(await makePdf(3, 'C')) };
    const { pdf } = await compressPdf(
      input,
      { mode: 'lossless', dpi: 0, quality: 0 },
      async () => null,
    );
    expect(await pageTexts(pdf)).toEqual(['C page 1', 'C page 2', 'C page 3']);
  });
  it('leaves colour-keyed JPEGs alone: re-encoding moves colours out of the key', async () => {
    const doc = await PDFDocument.create();
    const jpeg = new Uint8Array(40_000);
    jpeg.set([0xff, 0xd8, 0xff, 0xe0]);
    const img = doc.context.stream(jpeg, {
      Type: 'XObject',
      Subtype: 'Image',
      Width: 3000,
      Height: 2000,
      ColorSpace: 'DeviceRGB',
      BitsPerComponent: 8,
      Filter: 'DCTDecode',
      Mask: [250, 255, 250, 255, 250, 255],
    });
    doc.addPage([595, 842]).node.newXObject('Im', doc.context.register(img));
    let calls = 0;
    const { stats } = await recompressJpegs(
      await doc.save(),
      { mode: 'balanced', dpi: 150, quality: 70 },
      async () => (calls++, null),
    );
    expect(calls).toBe(0);
    expect(stats).toMatchObject({ images: 1, recompressed: 0, skipped: 1 });
  });
  it('replaces a JPEG only when the recoder returns something smaller', async () => {
    const doc = await PDFDocument.create();
    const jpeg = new Uint8Array(40_000);
    jpeg.set([0xff, 0xd8, 0xff, 0xe0]);
    const ref = doc.context.register(doc.context.flateStream(new Uint8Array(1)));
    void ref;
    const img = doc.context.stream(jpeg, {
      Type: 'XObject',
      Subtype: 'Image',
      Width: 3000,
      Height: 2000,
      ColorSpace: 'DeviceRGB',
      BitsPerComponent: 8,
      Filter: 'DCTDecode',
    });
    const imgRef = doc.context.register(img);
    const page = doc.addPage([595, 842]);
    page.node.newXObject('Im', imgRef);
    const pdf = await doc.save();
    const calls: number[] = [];
    const { stats } = await recompressJpegs(
      pdf,
      { mode: 'balanced', dpi: 150, quality: 70 },
      async (_b, gray, maxDim) => {
        calls.push(maxDim);
        expect(gray).toBe(false);
        return { bytes: new Uint8Array(1000), width: 1754, height: 1169 };
      },
    );
    expect(calls).toEqual([1754]);
    expect(stats).toMatchObject({ images: 1, recompressed: 1 });
  });
});
