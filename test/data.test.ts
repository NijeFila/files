import { readFileSync } from 'node:fs';
import * as XLSX from 'xlsx';
import { describe, expect, it } from 'vitest';
import { readData, writeData, type WriteOptions } from '../src/core/data/convert';
import { detectEncoding, guardFormula, typedValue } from '../src/core/data/table';

const fx = (p: string) =>
  new Uint8Array(readFileSync(new URL(`../fixtures/data/${p}`, import.meta.url)));
const out: WriteOptions = {
  typed: true,
  formulaGuard: true,
  delimiter: ';',
  bom: true,
  jsonShape: 'objects',
  sheetName: 'Podaci',
};
const text = (b: Uint8Array) => new TextDecoder().decode(b);

describe('values', () => {
  it('turns text into numbers only when nothing is lost', () => {
    expect(typedValue('42')).toBe(42);
    expect(typedValue('-3.25')).toBe(-3.25);
    expect(typedValue('007')).toBe('007');
    expect(typedValue('1.50')).toBe('1.50');
    expect(typedValue('12345678901234567890')).toBe('12345678901234567890');
    expect(typedValue('+381601234567')).toBe('+381601234567');
    expect(typedValue('1250,50')).toBe('1250,50');
    expect(typedValue('true')).toBe(true);
  });
  it('guards formulas but not plain numbers', () => {
    expect(guardFormula('=HYPERLINK("x")')).toBe(`'=HYPERLINK("x")`);
    expect(guardFormula('@SUM(A1)')).toBe(`'@SUM(A1)`);
    expect(guardFormula('-2+3')).toBe(`'-2+3`);
    expect(guardFormula('-5')).toBe('-5');
    expect(guardFormula('+381601234567')).toBe('+381601234567');
    expect(guardFormula(-5)).toBe('-5');
  });
});

describe('encodings', () => {
  it('detects Windows-1250, UTF-8 with BOM, UTF-16 and Windows-1251', () => {
    expect(detectEncoding(fx('semicolon-cp1250.csv')).encoding).toBe('windows-1250');
    expect(detectEncoding(fx('semicolon-utf8-bom.csv'))).toEqual({ encoding: 'utf-8', bom: 3 });
    expect(detectEncoding(fx('utf16.tsv')).encoding).toBe('utf-16le');
    expect(detectEncoding(new TextEncoder().encode('Ђорђе')).encoding).toBe('utf-8');
    expect(
      detectEncoding(new Uint8Array([0xc0, 0xed, 0xe0, 0x20, 0xc6, 0xee, 0xe2, 0xe8, 0xf9]))
        .encoding,
    ).toBe('windows-1251');
  });
});

describe('CSV', () => {
  it('reads semicolon CP1250 with quoted newlines and keeps IDs as text', () => {
    const { table, encoding, delimiter } = readData('csv', fx('semicolon-cp1250.csv'), {
      headerRow: true,
    });
    expect(encoding).toBe('windows-1250');
    expect(delimiter).toBe(';');
    expect(table.columns).toEqual(['ID', 'Ime', 'Iznos', 'Napomena']);
    expect(table.rows[0]).toEqual([
      '000123',
      'Đorđe Petrović',
      '1250,50',
      '=HYPERLINK("http://example.com")',
    ]);
    expect(table.rows[2]![3]).toBe('red 1\nred 2');
    const json = JSON.parse(text(writeData('json', table, out).bytes));
    expect(json[0].ID).toBe('000123');
    expect(json[2].Iznos).toBe('12345678901234567890');
  });
  it('writes CSV for Excel with BOM and guarded formulas', () => {
    const { table } = readData('csv', fx('semicolon-utf8-bom.csv'), { headerRow: true });
    const csv = writeData('csv', table, out).bytes;
    expect([...csv.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const body = text(csv.subarray(3));
    expect(body).toContain(`'=HYPERLINK(""http://example.com"")`);
    expect(body).toContain(`'-2+3`);
    expect(body).toContain('Ана Јовић');
    expect(body.split('\r\n')[0]).toBe('ID;Ime;Iznos;Napomena');
  });
  it('reads UTF-16 TSV', () => {
    const { table } = readData('tsv', fx('utf16.tsv'), { headerRow: true });
    expect(table.rows[1]![1]).toBe('Ана Јовић');
  });
});

describe('JSON', () => {
  it('reports the line and column of a syntax error', () => {
    try {
      readData('json', fx('broken.json'), { headerRow: true });
      expect.unreachable();
    } catch (e) {
      expect(e).toMatchObject({ code: 'dataParse', params: { line: 2 } });
    }
  });
  it('flattens nested objects and keeps long numbers exact when the runtime allows', () => {
    const { table } = readData('json', fx('records.json'), { headerRow: true });
    expect(table.columns).toEqual(['id', 'name', 'amount', 'big', 'tags', 'meta.city', 'active']);
    expect(table.rows[0]![0]).toBe('007');
    expect(table.rows[0]![5]).toBe('Novi Sad');
    expect(['12345678901234567890', 12345678901234567000]).toContain(table.rows[0]![3]);
    expect(table.rows[1]).toEqual(['008', 'Јован', null, null, null, null, true]);
  });
});

describe('XLSX', () => {
  it('reads values, dates, padded numbers and formula caches without evaluating anything', () => {
    const { table, sheets, sheet } = readData('xlsx', fx('customers.xlsx'), { headerRow: true });
    expect(sheets).toEqual(['Kupci', 'Drugi list']);
    expect(sheet).toBe('Kupci');
    const [r1, r2, r3, r4] = table.rows;
    expect(r1!.slice(0, 7)).toEqual([
      '000123',
      'Đorđe Petrović',
      'Čačak',
      '100200300',
      1250.5,
      '2024-03-01',
      true,
    ]);
    expect(r1![7]).toBe('=1+1 nije formula');
    expect(r2![5]).toBe('2024-12-31');
    expect(r3![3]).toBe('123456789012345678');
    expect(r3![5]).toBe('2024-01-02T13:45:00');
    expect(r4![0]).toBe('000042');
    expect(r4![4]).toBeNull();
    expect(table.notes).toEqual(expect.arrayContaining(['xlsxPadded', 'xlsxFormulaNoValue']));
    expect(
      readData('xlsx', fx('customers.xlsx'), { headerRow: true, sheet: 'Drugi list' }).table.rows,
    ).toEqual([[1, 2]]);
  });
  it('reads times, durations and 1904-based dates as Excel shows them', () => {
    const cell = (v: number, z: string) => ({ t: 'n' as const, v, z });
    const book = (date1904: boolean) => {
      const ws: XLSX.WorkSheet = {
        '!ref': 'A1:E1',
        A1: cell(0.5, 'h:mm'),
        B1: cell(1.5, '[h]:mm:ss'),
        C1: cell(45000, 'yyyy-mm-dd'),
        D1: cell(45000.75, 'dd.mm.yyyy hh:mm'),
        E1: cell(-3, 'yyyy-mm-dd'),
      };
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'T');
      wb.Workbook = { ...wb.Workbook, WBProps: { date1904 } };
      return new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);
    };
    const row = (date1904: boolean) =>
      readData('xlsx', book(date1904), { headerRow: false }).table.rows[0];
    expect(row(false)).toEqual(['12:00:00', '36:00:00', '2023-03-15', '2023-03-15T18:00:00', -3]);
    expect(row(true)!.slice(2, 4)).toEqual(['2027-03-16', '2027-03-16T18:00:00']);
  });
  it('writes typed cells; formula-looking text stays text', () => {
    const { table } = readData('csv', fx('semicolon-utf8-bom.csv'), { headerRow: true });
    const x = writeData('xlsx', table, out).bytes;
    const wb = XLSX.read(x, { type: 'array', cellFormula: true });
    const ws = wb.Sheets.Podaci!;
    expect(ws.A2).toMatchObject({ t: 's', v: '000123' });
    expect(ws.D2!.t).toBe('s');
    expect(ws.D2!.f).toBeUndefined();
    expect(ws.C4).toMatchObject({ t: 's', v: '12345678901234567890' });
  });
  it('refuses empty and unreadable input with a clear error', () => {
    expect(() => readData('csv', new Uint8Array(), { headerRow: true })).toThrow();
    expect(() =>
      readData('xlsx', new TextEncoder().encode('not a workbook at all, really'), {
        headerRow: true,
      }),
    ).toThrow();
  });
});

describe('JSON error location', () => {
  it('finds the same place in every engine', async () => {
    const { jsonErrorOffset } = await import('../src/core/data/json-locate');
    expect(jsonErrorOffset('[1, 2]')).toBe(-1);
    expect(jsonErrorOffset('{"a": [true, false, null, -1.5e3, "x\\u00e9"]}')).toBe(-1);
    expect(jsonErrorOffset('[1,]')).toBe(3);
    expect(jsonErrorOffset('{"a" 1}')).toBe(5);
    expect(jsonErrorOffset('{"a": tru}')).toBe(9);
    expect(jsonErrorOffset('"line\nbreak"')).toBe(5);
    expect(jsonErrorOffset('[1] 2')).toBe(4);
    expect(jsonErrorOffset('{"n": 01}')).toBe(7);
  });
});
