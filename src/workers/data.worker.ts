import {
  readData,
  writeData,
  type DataFormat,
  type ReadOptions,
  type WriteOptions,
} from '../core/data/convert';
import type { Table } from '../core/data/table';
import { serve, transfer } from './serve';

/** The parsed table stays in the worker between preview and export, so it is parsed once. */
let cached: { key: string; options: string; table: Table } | null = null;

serve({
  async read({
    key,
    file,
    format,
    options,
    previewRows,
  }: {
    key: string;
    file: Blob;
    format: DataFormat;
    options: ReadOptions;
    previewRows: number;
  }) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const r = readData(format, bytes, options);
    cached = { key, options: JSON.stringify(options), table: r.table };
    return {
      columns: r.table.columns,
      preview: r.table.rows.slice(0, previewRows),
      rowCount: r.table.rows.length,
      notes: r.table.notes,
      encoding: r.encoding,
      delimiter: r.delimiter,
      sheets: r.sheets,
      sheet: r.sheet,
    };
  },

  async write({
    key,
    file,
    format,
    read,
    target,
    options,
  }: {
    key: string;
    file: Blob;
    format: DataFormat;
    read: ReadOptions;
    target: DataFormat;
    options: WriteOptions;
  }) {
    let table =
      cached?.key === key && cached.options === JSON.stringify(read) ? cached.table : null;
    if (!table) table = readData(format, new Uint8Array(await file.arrayBuffer()), read).table;
    const out = writeData(target, table, options);
    return transfer(out, [out.bytes.buffer]);
  },
});
