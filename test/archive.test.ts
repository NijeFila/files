import { readFileSync } from 'node:fs';
import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { safeArchivePath } from '../src/core/archive/paths';
import { gunzip, gzipHeader, listTar } from '../src/core/archive/tar';
import { createZip, extractZipEntry, listZip } from '../src/core/archive/zip';

const fx = (p: string) =>
  new Blob([readFileSync(new URL(`../fixtures/archives/${p}`, import.meta.url))]);

describe('safe paths', () => {
  it('refuses paths that leave the extraction folder', () => {
    expect(safeArchivePath('../evil.txt')).toMatchObject({ path: null, reason: 'traversal' });
    expect(safeArchivePath('a/../../evil.txt')).toMatchObject({ path: null, reason: 'traversal' });
    expect(safeArchivePath('/etc/passwd')).toMatchObject({ path: null, reason: 'absolute' });
    expect(safeArchivePath('C:/Windows/win.ini')).toMatchObject({ path: null, reason: 'drive' });
    expect(safeArchivePath('a\u0000b')).toMatchObject({ path: null, reason: 'control' });
  });
  it('normalises harmless forms and Windows-invalid names', () => {
    expect(safeArchivePath('ok/../fine.txt').path).toBe('fine.txt');
    expect(safeArchivePath('dir\\back\\slash.txt').path).toBe('dir/back/slash.txt');
    expect(safeArchivePath('CON.txt')).toMatchObject({ path: '_CON.txt', renamed: true });
    expect(safeArchivePath('trailing. ')).toMatchObject({ path: 'trailing', renamed: true });
    expect(safeArchivePath('ab:c?.txt').path).toBe('ab_c_.txt');
  });
});

describe('ZIP reading', () => {
  it('lists UTF-8 names, folders, executables and extracts with CRC check', async () => {
    const blob = fx('normal.zip');
    const { entries } = await listZip(blob);
    const names = entries.map((e) => e.name);
    expect(names).toContain('dokumenti/ugovor-čćžšđ.txt');
    expect(names).toContain('документи/извештај.txt');
    expect(entries.find((e) => e.name === 'dokumenti/')?.dir).toBe(true);
    expect(entries.find((e) => e.name === 'install.exe')?.executable).toBe(true);
    const txt = entries.find((e) => e.name === 'документи/извештај.txt')!;
    expect(new TextDecoder().decode(await extractZipEntry(blob, txt))).toMatch(/^Извештај\n/);
  });
  it('flags unsafe entries and symlinks instead of extracting them', async () => {
    const unsafe = (await listZip(fx('unsafe-paths.zip'))).entries;
    expect(unsafe.filter((e) => e.path === null).map((e) => e.unsafe)).toEqual([
      'traversal',
      'traversal',
      'absolute',
      'drive',
    ]);
    const links = (await listZip(fx('symlink.zip'))).entries;
    const link = links.find((e) => e.name === 'link-to-etc')!;
    expect(link.symlink).toBe(true);
    await expect(extractZipEntry(fx('symlink.zip'), link)).rejects.toMatchObject({
      code: 'unsupported',
    });
  });
  it('stops an expansion bomb while decompressing', async () => {
    const blob = fx('bomb.zip');
    const [entry] = (await listZip(blob)).entries;
    expect(entry!.suspicious).toBe(true);
    await expect(extractZipEntry(blob, entry!)).rejects.toMatchObject({ code: 'zipBomb' });
  });
  it('does not trust declared sizes', async () => {
    const blob = fx('lying-size.zip');
    const [entry] = (await listZip(blob)).entries;
    expect(entry!.size).toBe(10);
    await expect(extractZipEntry(blob, entry!)).rejects.toMatchObject({ code: 'zipBomb' });
  });
  it('reports encrypted entries and damaged archives', async () => {
    const [enc] = (await listZip(fx('encrypted-flag.zip'))).entries;
    expect(enc!.encrypted).toBe(true);
    await expect(extractZipEntry(fx('encrypted-flag.zip'), enc!)).rejects.toMatchObject({
      code: 'zipEncrypted',
    });
    await expect(listZip(fx('truncated.zip'))).rejects.toMatchObject({ code: 'zipDamaged' });
  });
});

describe('ZIP writing', () => {
  it('creates archives other tools read back, with UTF-8 names and stored JPEGs', async () => {
    const zip = await createZip([
      { path: 'fotografije/leto-čćž.jpg', data: new Blob([new Uint8Array(5000).fill(7)]) },
      { path: 'документ.txt', data: new Blob(['zdravo '.repeat(1000)]) },
    ]);
    const bytes = new Uint8Array(await zip.arrayBuffer());
    const files = unzipSync(bytes);
    expect(Object.keys(files).sort()).toEqual(['fotografije/leto-čćž.jpg', 'документ.txt'].sort());
    const listing = await listZip(zip);
    const jpg = listing.entries.find((e) => e.name.endsWith('.jpg'))!;
    const txt = listing.entries.find((e) => e.name.endsWith('.txt'))!;
    expect(jpg.method).toBe(0);
    expect(txt.method).toBe(8);
    expect(txt.compressedSize).toBeLessThan(txt.size / 10);
    // General-purpose bit 11: names are flagged as UTF-8 for other unzip tools.
    const cd = bytes.findIndex(
      (b, i) => b === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 1 && bytes[i + 3] === 2,
    );
    expect(new DataView(bytes.buffer).getUint16(cd + 8, true) & 0x0800).toBe(0x0800);
  });
});

describe('TAR and GZIP', () => {
  it('reads pax long names and refuses escaping paths', async () => {
    const tar = listTar(new Uint8Array(await fx('sample.tar').arrayBuffer()));
    const long = tar.entries.find((e) => e.name.endsWith('kraj.txt'))!;
    expect(long.name.length).toBeGreaterThan(100);
    expect(new TextDecoder().decode(tar.data(long))).toBe('long name\n');
    expect(tar.entries.find((e) => e.name === 'folder/link')?.symlink).toBe(true);
    expect(tar.entries.find((e) => e.name === '../escape.txt')?.path).toBeNull();
  });
  it('lists GNU long links and special files without offering them as files', () => {
    const enc = new TextEncoder();
    const header = (name: string, type: string, size: number, link = '') => {
      const h = new Uint8Array(512);
      const put = (s: string, at: number) => h.set(enc.encode(s), at);
      put(name, 0);
      put('0000644\0', 100);
      put(`${size.toString(8).padStart(11, '0')}\0`, 124);
      put('00000000000\0', 136);
      put('        ', 148);
      put(type, 156);
      put(link, 157);
      put('ustar\x0000', 257);
      const sum = h.reduce((n, b) => n + b, 0);
      put(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
      return h;
    };
    const block = (text: string) => {
      const b = new Uint8Array(Math.ceil(text.length / 512) * 512);
      b.set(enc.encode(text));
      return b;
    };
    const target = `${'deep/'.repeat(30)}target.txt`;
    const parts = [
      header('././@LongLink', 'K', target.length + 1),
      block(`${target}\0`),
      header('shortcut', '2', 0, target.slice(0, 100)),
      header('pipe', '6', 0),
      header('a.txt', '0', 3),
      block('hi\n'),
      new Uint8Array(1024),
    ];
    const tar = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    parts.reduce((at, p) => (tar.set(p, at), at + p.length), 0);
    const list = listTar(tar);
    expect(list.entries.map((e) => e.name)).toEqual(['shortcut', 'pipe', 'a.txt']);
    expect(list.entries[0]).toMatchObject({ symlink: true, special: false });
    expect(list.entries[1]).toMatchObject({ symlink: false, special: true, size: 0 });
    expect(list.entries[2]).toMatchObject({ special: false, size: 3 });
    expect(new TextDecoder().decode(list.data(list.entries[2]!))).toBe('hi\n');
    expect(list.totalSize).toBe(3);
  });
  it('gunzips tar.gz and plain gzip, keeping the stored name', async () => {
    const tar = listTar(await gunzip(fx('sample.tar.gz')));
    expect(tar.entries.length).toBe(5);
    const gz = fx('notes.txt.gz');
    expect(gzipHeader(new Uint8Array(await gz.slice(0, 512).arrayBuffer())).name).toBe('notes.txt');
    expect(new TextDecoder().decode(await gunzip(gz))).toMatch(/^Beleške — čćžšđ/);
  });
  it('stops a gzip bomb', async () => {
    await expect(gunzip(fx('gzip-bomb.gz'))).rejects.toMatchObject({ code: 'zipBomb' });
  });
});
