import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import { jsonErrorOffset } from './json-locate';
import { FileError } from '../errors';
import { LIMITS } from '../limits';
import {
  cellText,
  decodeText,
  guardFormula,
  typedValue,
  uniqueColumns,
  type Cell,
  type Encoding,
  type Table,
} from './table';

export type DataFormat = 'csv' | 'tsv' | 'json' | 'xlsx';

export interface ReadOptions {
  encoding?: Encoding;
  /** CSV: '' means detect. */
  delimiter?: string;
  headerRow: boolean;
  /** XLSX: sheet name; the first sheet when missing. */
  sheet?: string;
  /** XLSX: text exactly as Excel displays it instead of underlying values. */
  displayed?: boolean;
}

export interface WriteOptions {
  /** Turn text that reads back identically into numbers and true/false (CSV input). */
  typed: boolean;
  /** CSV/TSV: prefix text that would run as a formula with an apostrophe. */
  formulaGuard: boolean;
  /** CSV: ',' or ';' (Excel in Serbian and most of Europe expects ';'). */
  delimiter: string;
  /** CSV: UTF-8 byte order mark, so Excel reads č, ć, ž and Cyrillic correctly. */
  bom: boolean;
  /** JSON: array of objects keyed by column, or array of arrays with the header first. */
  jsonShape: 'objects' | 'arrays';
  sheetName: string;
}

export interface ReadResult {
  table: Table;
  encoding?: Encoding;
  delimiter?: string;
  sheets?: string[];
  sheet?: string;
}

function excelColumn(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26))
    s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

function toTable(
  matrix: Cell[][],
  headerRow: boolean,
  name: (i: number) => string,
  notes: string[] = [],
): Table {
  const width = matrix.reduce((w, r) => Math.max(w, r.length), 0);
  if (width === 0) throw new FileError('dataEmpty');
  const header = headerRow ? (matrix[0] ?? []).map((c) => cellText(c)) : [];
  const columns = uniqueColumns(
    Array.from({ length: width }, (_, i) => (headerRow ? (header[i] ?? '') : name(i))),
  );
  const rows = (headerRow ? matrix.slice(1) : matrix).map((r) =>
    Array.from({ length: width }, (_, i) => r[i] ?? null),
  );
  if (rows.length * width > LIMITS.dataCells)
    throw new FileError('tooLarge', { size: rows.length * width, limit: LIMITS.dataCells });
  return { columns, rows, notes };
}

export function readDelimited(bytes: Uint8Array, o: ReadOptions): ReadResult {
  const { text, encoding } = decodeText(bytes, o.encoding);
  const parsed = Papa.parse<string[]>(text, {
    delimiter: o.delimiter || '',
    skipEmptyLines: 'greedy',
    dynamicTyping: false,
  });
  const fatal = parsed.errors.find((e) => e.type === 'Quotes' || e.type === 'Delimiter');
  if (fatal && parsed.data.length === 0)
    throw new FileError('dataParse', { line: (fatal.row ?? 0) + 1, detail: fatal.message });
  const table = toTable(parsed.data, o.headerRow, (i) => `column_${i + 1}`);
  if (parsed.errors.length) table.notes.push(`csvRows:${parsed.errors.length}`);
  return { table, encoding, delimiter: parsed.meta.delimiter };
}

const SIG_DIGITS = /[1-9]\d*/;

/** JSON numbers that cannot survive a double (long IDs, >15 significant digits) stay as their source text. */
function parseJsonKeepingPrecision(text: string): { value: unknown; lostPrecision: boolean } {
  let sourceSeen = false;
  let lostPrecision = false;
  const value = JSON.parse(text, function (
    this: unknown,
    _key: string,
    v: unknown,
    context?: { source?: string },
  ) {
    if (typeof v !== 'number') return v;
    if (context?.source !== undefined) {
      sourceSeen = true;
      const digits = context.source
        .replace(/^-/, '')
        .replace(/[eE].*$/, '')
        .replace('.', '')
        .replace(/^0+/, '');
      if ((SIG_DIGITS.exec(digits)?.[0].replace(/0+$/, '').length ?? 0) > 15) return context.source;
    }
    return v;
  } as never);
  if (!sourceSeen && /(^|[^\d."])\d{16,}/.test(text)) lostPrecision = true;
  return { value, lostPrecision };
}

function jsonError(e: unknown, text: string): FileError {
  const msg = String((e as Error)?.message ?? e);
  let line: number | undefined;
  let column: number | undefined;
  const at = jsonErrorOffset(text);
  if (at >= 0) {
    const before = text.slice(0, at);
    line = before.split('\n').length;
    column = before.length - before.lastIndexOf('\n');
  }
  return new FileError('dataParse', {
    line: line ?? 0,
    column: column ?? 0,
    detail: msg.slice(0, 200),
  });
}

function flatten(
  obj: Record<string, unknown>,
  prefix = '',
  out: Record<string, Cell> = {},
): Record<string, Cell> {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v !== null && typeof v === 'object' && !Array.isArray(v))
      flatten(v as Record<string, unknown>, key, out);
    else if (Array.isArray(v)) out[key] = JSON.stringify(v);
    else out[key] = v as Cell;
  }
  return out;
}

export function readJson(bytes: Uint8Array, o: ReadOptions): ReadResult {
  const { text, encoding } = decodeText(bytes, o.encoding);
  let parsed: { value: unknown; lostPrecision: boolean };
  try {
    parsed = parseJsonKeepingPrecision(text);
  } catch (e) {
    // Newline-delimited JSON: one value per line.
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    try {
      if (lines.length < 2) throw e;
      parsed = {
        value: lines.map((l) => parseJsonKeepingPrecision(l).value),
        lostPrecision: false,
      };
    } catch {
      throw jsonError(e, text);
    }
  }
  const notes: string[] = parsed.lostPrecision ? ['jsonPrecision'] : [];
  let v = parsed.value;
  if (!Array.isArray(v)) v = [v];
  const arr = v as unknown[];
  if (arr.length === 0) throw new FileError('dataEmpty');
  if (arr.every((r) => Array.isArray(r))) {
    const matrix = (arr as unknown[][]).map((r) =>
      r.map((c) => (c !== null && typeof c === 'object' ? JSON.stringify(c) : (c as Cell))),
    );
    return { table: toTable(matrix, o.headerRow, (i) => `column_${i + 1}`, notes), encoding };
  }
  const records = arr.map((r) =>
    r !== null && typeof r === 'object' && !Array.isArray(r)
      ? flatten(r as Record<string, unknown>)
      : { value: r as Cell },
  );
  const columns: string[] = [];
  const seen = new Set<string>();
  for (const r of records) {
    for (const k of Object.keys(r)) {
      if (seen.has(k)) continue;
      seen.add(k);
      columns.push(k);
    }
  }
  if (records.some((r) => Object.values(r).some((c) => typeof c === 'string' && c.startsWith('['))))
    notes.push('jsonArrays');
  const rows = records.map((r) => columns.map((c) => (c in r ? r[c]! : null)));
  if (rows.length * columns.length > LIMITS.dataCells)
    throw new FileError('tooLarge', {
      size: rows.length * columns.length,
      limit: LIMITS.dataCells,
    });
  return { table: { columns, rows, notes }, encoding };
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

/**
 * ISO text for a date-formatted serial number: a date, a date and time, or only a time when the
 * format shows no date ("h:mm"). Elapsed times ("[h]:mm") are durations, not clock times, so they
 * keep the text Excel shows. `date1904` is the workbook's date system (older Mac files).
 */
function isoFromSerial(v: number, format: string, date1904: boolean, shown?: string): Cell {
  const f = format.replace(/"[^"]*"|\\./g, '');
  if (/\[(h+|m+|s+)\]/i.test(f)) return shown || v;
  const bare = f.replace(/\[[^\]]*\]/g, '');
  const d = XLSX.SSF.parse_date_code(v, { date1904 });
  // Out of Excel's date range (negative or past 9999): Excel shows no date, so keep the number.
  if (!d) return v;
  const time = `${pad(d.H)}:${pad(d.M)}:${pad(Math.floor(d.S))}`;
  const hasTime = /[hs]/i.test(bare);
  if (hasTime && !/[yd]/i.test(bare)) return time;
  const date = `${pad(d.y, 4)}-${pad(d.m)}-${pad(d.d)}`;
  return hasTime && (d.H || d.M || d.S) ? `${date}T${time}` : date;
}

const has = (b: Uint8Array, sig: number[]) => sig.every((v, i) => b[i] === v);

export function readXlsx(bytes: Uint8Array, o: ReadOptions): ReadResult {
  // SheetJS will read almost anything as a sheet (plain text included), so check the container.
  if (has(bytes, [0xd0, 0xcf, 0x11, 0xe0])) {
    // Password-protected OOXML is stored inside an OLE container with an EncryptionInfo stream.
    const probe = new TextDecoder('utf-16le').decode(
      bytes.subarray(0, Math.min(bytes.length, 64 * 1024)),
    );
    throw probe.includes('EncryptionInfo')
      ? new FileError('xlsxEncrypted')
      : new FileError('unsupported', { detail: 'xls' });
  }
  if (!has(bytes, [0x50, 0x4b, 0x03, 0x04]))
    throw new FileError('dataParse', { line: 0, column: 0, detail: 'not an XLSX file' });
  let wb: XLSX.WorkBook;
  try {
    // Formulas are not evaluated and VBA is not even read: cached values only.
    wb = XLSX.read(bytes, {
      type: 'array',
      dense: true,
      cellDates: false,
      cellNF: true,
      cellFormula: true,
      sheetStubs: true,
      cellHTML: false,
      cellStyles: false,
      bookVBA: false,
      WTF: false,
    });
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    if (/password|encrypt/i.test(msg)) throw new FileError('xlsxEncrypted');
    throw new FileError('dataParse', { line: 0, column: 0, detail: msg.slice(0, 200) });
  }
  const sheets = wb.SheetNames;
  const date1904 = Boolean(wb.Workbook?.WBProps?.date1904);
  const sheet = o.sheet && sheets.includes(o.sheet) ? o.sheet : sheets[0];
  if (!sheet) throw new FileError('dataEmpty');
  const ws = wb.Sheets[sheet]!;
  if (!ws['!ref']) throw new FileError('dataEmpty');
  const range = XLSX.utils.decode_range(ws['!ref']);
  const dense = (ws as unknown as { '!data'?: (XLSX.CellObject | undefined)[][] })['!data'] ?? [];
  const notes = new Set<string>();
  const matrix: Cell[][] = [];
  if ((range.e.r - range.s.r + 1) * (range.e.c - range.s.c + 1) > LIMITS.dataCells)
    throw new FileError('tooLarge', { size: 0, limit: LIMITS.dataCells });
  for (let r = range.s.r; r <= range.e.r; r++) {
    const row: Cell[] = [];
    for (let c = range.s.c; c <= range.e.c; c++) {
      const cell = dense[r]?.[c];
      let v: Cell = null;
      if (cell) {
        if (cell.f && (cell.v === undefined || cell.v === '' || cell.t === 'z'))
          notes.add('xlsxFormulaNoValue');
        else if (cell.f) notes.add('xlsxFormulaValue');
        const fmt = String(cell.z ?? '');
        if (o.displayed) v = cell.w ?? (cell.v === undefined ? null : String(cell.v));
        else if (cell.t === 'n' && typeof cell.v === 'number') {
          if (fmt && XLSX.SSF.is_date(fmt)) v = isoFromSerial(cell.v, fmt, date1904, cell.w);
          else if (/^0{2,}$/.test(fmt)) {
            // A zero-padded number format ("000000") means the zeros are part of the value.
            v = cell.w ?? String(cell.v);
            notes.add('xlsxPadded');
          } else v = cell.v;
        } else if (cell.t === 'b') v = Boolean(cell.v);
        else if (cell.t === 'e') v = cell.w ?? '#ERROR';
        else if (cell.t === 'd') v = cell.v instanceof Date ? cell.v.toISOString() : String(cell.v);
        else if (cell.v !== undefined && cell.t !== 'z') v = String(cell.v);
      }
      row.push(v);
    }
    matrix.push(row);
  }
  while (matrix.length && matrix[matrix.length - 1]!.every((c) => c === null)) matrix.pop();
  return { table: toTable(matrix, o.headerRow, excelColumn, [...notes]), sheets, sheet };
}

export function readData(format: DataFormat, bytes: Uint8Array, o: ReadOptions): ReadResult {
  if (bytes.length > LIMITS.dataFileBytes)
    throw new FileError('tooLarge', { size: bytes.length, limit: LIMITS.dataFileBytes });
  if (format === 'xlsx') return readXlsx(bytes, o);
  if (format === 'json') return readJson(bytes, o);
  return readDelimited(bytes, { ...o, delimiter: o.delimiter || (format === 'tsv' ? '\t' : '') });
}

function typedRows(t: Table, typed: boolean): Cell[][] {
  return typed
    ? t.rows.map((r) => r.map((c) => (typeof c === 'string' ? typedValue(c) : c)))
    : t.rows;
}

export function writeData(
  format: DataFormat,
  t: Table,
  o: WriteOptions,
): { bytes: Uint8Array; mime: string; ext: string } {
  if (format === 'csv' || format === 'tsv') {
    const delimiter = format === 'tsv' ? '\t' : o.delimiter;
    const cell = (c: Cell) => (o.formulaGuard ? guardFormula(c) : cellText(c));
    const text = Papa.unparse([t.columns.map((c) => cell(c)), ...t.rows.map((r) => r.map(cell))], {
      delimiter,
      newline: '\r\n',
      escapeFormulae: false,
    });
    const body = new TextEncoder().encode(text + '\r\n');
    let bytes = body;
    if (o.bom && format === 'csv') {
      // Copied with set(): spreading a large file into an array literal costs gigabytes.
      bytes = new Uint8Array(body.length + 3);
      bytes.set([0xef, 0xbb, 0xbf]);
      bytes.set(body, 3);
    }
    return {
      bytes,
      mime: format === 'csv' ? 'text/csv' : 'text/tab-separated-values',
      ext: format,
    };
  }
  if (format === 'json') {
    const rows = typedRows(t, o.typed);
    const value =
      o.jsonShape === 'arrays'
        ? [t.columns, ...rows]
        : rows.map((r) => Object.fromEntries(t.columns.map((c, i) => [c, r[i] ?? null])));
    return {
      bytes: new TextEncoder().encode(JSON.stringify(value, null, 2) + '\n'),
      mime: 'application/json',
      ext: 'json',
    };
  }
  // Cells are typed by their JS value: strings are always text cells, never formulas, so a
  // value such as "=1+1" stays visible text in Excel.
  const rows = typedRows(t, o.typed);
  const ws = XLSX.utils.aoa_to_sheet([t.columns, ...rows]);
  ws['!cols'] = t.columns.map((c, i) => ({
    wch: Math.min(
      60,
      Math.max(
        cellText(c).length,
        ...rows.slice(0, 200).map((r) => cellText(r[i] ?? null).length),
      ) + 2,
    ),
  }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    ws,
    (o.sheetName || 'Sheet1').replace(/[\\/?*[\]:]/g, '_').slice(0, 31),
  );
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx', compression: true }) as ArrayBuffer;
  return {
    bytes: new Uint8Array(out),
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ext: 'xlsx',
  };
}
