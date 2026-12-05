import { describe, expect, it } from 'vitest';
import { FORMATS } from '../src/core/formats';
import { readIcoSizes, writeIco } from '../src/core/image/ico';
import {
  faviconHtml,
  manifestJson,
  MANIFEST_ICONS,
  pictureHtml,
  slug,
} from '../src/core/web/snippets';
import { en, type Message } from '../src/i18n/en';
import { sr } from '../src/i18n/sr';
import { LIMITATIONS } from '../src/registry/limitations';
import { suggestTools } from '../src/registry/suggest';
import { CATEGORIES, TOOLS } from '../src/registry/tools';
import { VIEWS } from '../src/ui/views';

describe('tool registry', () => {
  it('ids are unique, categories known, formats real, and every tool has a view', () => {
    expect(new Set(TOOLS.map((t) => t.id)).size).toBe(TOOLS.length);
    for (const t of TOOLS) {
      expect(CATEGORIES).toContain(t.category);
      for (const f of [...t.inputs, ...t.outputs])
        expect(FORMATS[f], `${t.id}: ${f}`).toBeDefined();
      expect(VIEWS[t.id], `${t.id} has a view`).toBeTypeOf('function');
    }
    expect(Object.keys(VIEWS).sort()).toEqual(TOOLS.map((t) => t.id).sort());
  });

  it('every tool states its limitations, and only registered tools do', () => {
    for (const t of TOOLS) expect(LIMITATIONS[t.id]?.length, t.id).toBeGreaterThan(0);
    expect(Object.keys(LIMITATIONS).sort()).toEqual(TOOLS.map((t) => t.id).sort());
  });

  it('every tool has a name and a description in both languages', () => {
    for (const t of TOOLS) {
      for (const table of [en, sr] as Record<string, Message>[]) {
        expect(table[`tool.${t.id}.name`], t.id).toBeTruthy();
        expect(table[`tool.${t.id}.desc`], t.id).toBeTruthy();
      }
    }
  });

  it('never lists office documents, RAR or 7z as something a tool reads or writes', () => {
    for (const t of TOOLS) {
      const touched = t.id === 'zip-create' ? t.outputs : [...t.inputs, ...t.outputs];
      for (const f of ['docx', 'pptx', 'odf', 'ole', 'rar', '7z'] as const)
        expect(touched, t.id).not.toContain(f);
    }
  });
});

describe('translations', () => {
  const placeholders = (m: Message) =>
    [
      ...new Set((typeof m === 'string' ? m : Object.values(m).join(' ')).match(/\{\w+\}/g) ?? []),
    ].sort();

  it('Serbian has every English key with the same placeholders', () => {
    const table = sr as Record<string, Message>;
    for (const [key, msg] of Object.entries(en) as [string, Message][]) {
      expect(table[key], key).toBeDefined();
      expect(placeholders(table[key]!), key).toEqual(placeholders(msg));
    }
    expect(Object.keys(sr).sort()).toEqual(Object.keys(en).sort());
  });

  it('plural messages have the forms each language needs', () => {
    for (const [key, msg] of Object.entries(en) as [string, Message][]) {
      if (typeof msg === 'string') continue;
      expect(msg.one && msg.other, key).toBeTruthy();
      const s = (sr as Record<string, Message>)[key]!;
      expect(typeof s, key).toBe('object');
      // Serbian: 1, 21, 31 → one; 2-4, 22-24 → few; the rest → other.
      expect(Object.keys(s).sort(), key).toEqual(['few', 'one', 'other']);
    }
  });

  it('Serbian copy is Latin script', () => {
    for (const [key, msg] of Object.entries(sr) as [string, Message][]) {
      // The Cyrillic language name and OCR sample strings are the only Cyrillic allowed.
      if (key.startsWith('ocr.lang')) continue;
      const text = typeof msg === 'string' ? msg : Object.values(msg).join(' ');
      expect(/[Ѐ-ӿ]/.test(text), key).toBe(false);
    }
  });
});

describe('suggestions', () => {
  const ids = (files: Parameters<typeof suggestTools>[0]) =>
    suggestTools(files).tools.map((t) => t.id);

  it('several PDFs: merge first, ZIP last', () => {
    const list = ids([{ format: 'pdf' }, { format: 'pdf' }]);
    expect(list[0]).toBe('pdf-merge');
    expect(list.at(-1)).toBe('zip-create');
  });

  it('PDFs and photos together: the email workflow first', () => {
    expect(ids([{ format: 'pdf' }, { format: 'jpeg' }])[0]).toBe('email-documents');
  });

  it('HEIC: conversion first', () => {
    expect(ids([{ format: 'heic' }])[0]).toBe('image-convert');
  });

  it('a protected PDF: unlocking first, editing tools last', () => {
    const list = ids([{ format: 'pdf', encrypted: true }]);
    expect(list[0]).toBe('pdf-unlock');
    expect(list.indexOf('pdf-merge')).toBeGreaterThan(list.indexOf('pdf-info'));
  });

  it('office documents, programs, RAR and unknown files get notes and only ZIP', () => {
    for (const [format, note] of [
      ['docx', 'office'],
      ['exe', 'program'],
      ['rar', 'rarOr7z'],
      [null, 'unknown'],
    ] as const) {
      const r = suggestTools([{ format }]);
      expect(r.notes).toContain(note);
      expect(r.tools.map((t) => t.id)).toEqual(['zip-create']);
    }
  });
});

describe('website snippets', () => {
  it('the manifest points only at icons the tool writes', () => {
    const m = JSON.parse(
      manifestJson({
        name: 'Moja "app"',
        shortName: 'Moja',
        theme: '#123456',
        background: '#ffffff',
      }),
    ) as { name: string; icons: { src: string }[] };
    expect(m.name).toBe('Moja "app"');
    expect(m.icons.map((i) => i.src).sort()).toEqual(MANIFEST_ICONS.map((i) => i.src).sort());
  });

  it('favicon HTML references the SVG only when there is one', () => {
    expect(faviconHtml({ svg: false, theme: '#000' })).not.toContain('icon.svg');
    expect(faviconHtml({ svg: true, theme: '#000' })).toContain('icon.svg');
  });

  it('picture HTML escapes alt text and orders sources by format', () => {
    const html = pictureHtml(
      [
        { path: 'a-480.avif', width: 480, height: 320, format: 'avif' },
        { path: 'a-960.avif', width: 960, height: 640, format: 'avif' },
        { path: 'a-480.webp', width: 480, height: 320, format: 'webp' },
        { path: 'a-480.jpg', width: 480, height: 320, format: 'jpeg' },
        { path: 'a-960.jpg', width: 960, height: 640, format: 'jpeg' },
      ],
      '100vw',
      'Kuća <"lepa"> & mala',
    );
    expect(html).toContain('alt="Kuća &lt;&quot;lepa&quot;&gt; &amp; mala"');
    expect(html.indexOf('image/avif')).toBeLessThan(html.indexOf('image/webp'));
    expect(html).toContain('a-480.avif 480w, a-960.avif 960w');
    expect(html).toMatch(/<img [^>]*src="a-960\.jpg"/);
    expect(html).toContain('width="960" height="640"');
  });

  it('slugs transliterate Serbian Latin and Cyrillic', () => {
    expect(slug('Đurđevdan Čačak')).toBe('djurdjevdan-cacak');
    expect(slug('Жабаљ слика')).toMatch(/^zabalj-slika$/);
  });
});

describe('ICO', () => {
  it('writes PNG entries that read back with their sizes', () => {
    const png = (n: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, n]);
    const ico = writeIco([16, 32, 48, 256].map((size) => ({ size, png: png(size) })));
    expect(readIcoSizes(ico)).toEqual([16, 32, 48, 256]);
  });
});
