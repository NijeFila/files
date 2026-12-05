import createModule from '@neslinesli93/qpdf-wasm';
import { FileError } from '../errors';

export interface QpdfInput {
  /** Plain file name without slashes; it becomes /in/<name> inside qpdf. */
  name: string;
  data: Blob;
}

export interface QpdfResult {
  code: number;
  stdout: string;
  stderr: string;
  /** Files qpdf wrote into /out, by name. */
  outputs: Record<string, Uint8Array>;
}

let wasmLocation = '';

/** Browser: the hashed asset URL. Node tests: the path of qpdf.wasm in node_modules. */
export function setQpdfWasm(location: string): void {
  wasmLocation = location;
}

declare const FileReaderSync: unknown;

/**
 * Runs the qpdf command line once in a fresh module instance. A new instance per call keeps
 * qpdf's global state and the in-memory file system from leaking between operations, and lets
 * the garbage collector take the whole heap afterwards.
 *
 * In a worker the inputs are mounted with WORKERFS, which reads the Blobs lazily instead of
 * copying them into the WASM heap. Node has no FileReaderSync, so tests copy into MEMFS.
 */
export async function qpdf(
  args: string[],
  inputs: QpdfInput[] = [],
  wantOutput = false,
): Promise<QpdfResult> {
  if (!wasmLocation) throw new Error('qpdf wasm location not set');
  const out: string[] = [];
  const err: string[] = [];
  // Emscripten binds console.log/console.error when the module is created, so they are swapped
  // before creation and restored afterwards. callMain is synchronous; nothing else interleaves.
  const saved = { log: console.log, error: console.error, warn: console.warn };
  console.log = (...a: unknown[]) => void out.push(a.join(' '));
  console.error = (...a: unknown[]) => void err.push(a.join(' '));
  console.warn = console.error;
  try {
    const mod = await createModule({ locateFile: () => wasmLocation, noInitialRun: true } as never);
    const fs = mod.FS as unknown as {
      mkdir(p: string): void;
      writeFile(p: string, d: Uint8Array): void;
      readFile(p: string): Uint8Array;
      readdir(p: string): string[];
      mount(type: unknown, opts: unknown, mountPoint: string): void;
    };
    fs.mkdir('/in');
    fs.mkdir('/out');
    if (typeof FileReaderSync !== 'undefined') {
      fs.mount(mod.WORKERFS, { blobs: inputs.map((i) => ({ name: i.name, data: i.data })) }, '/in');
    } else {
      for (const i of inputs)
        fs.writeFile(`/in/${i.name}`, new Uint8Array(await i.data.arrayBuffer()));
    }
    let code: number;
    try {
      code = mod.callMain(args);
    } catch (e) {
      const status = (e as { status?: number }).status;
      if (typeof status !== 'number') throw e;
      code = status;
    }
    const outputs: Record<string, Uint8Array> = {};
    if (wantOutput && (code === 0 || code === 3)) {
      for (const name of fs.readdir('/out')) {
        if (name !== '.' && name !== '..') outputs[name] = fs.readFile(`/out/${name}`);
      }
    }
    return { code, stdout: out.join('\n'), stderr: err.join('\n'), outputs };
  } finally {
    console.log = saved.log;
    console.error = saved.error;
    console.warn = saved.warn;
  }
}

/** Maps qpdf's messages to errors the user can act on. */
export function qpdfFailure(r: QpdfResult): FileError {
  const msg = r.stderr || r.stdout;
  if (/invalid password/i.test(msg)) return new FileError('pdfWrongPassword');
  if (
    /not a PDF file|can't find PDF header|can't find startxref|unable to find trailer|file is damaged|xref not found|unable to find/i.test(
      msg,
    )
  )
    return new FileError('pdfDamaged', {}, msg);
  return new FileError('unexpected', { detail: msg.split('\n')[0]?.slice(0, 300) ?? '' }, msg);
}

/** Runs qpdf and returns the written /out/out.pdf, treating "succeeded with warnings" as success. */
export async function qpdfToPdf(
  args: string[],
  inputs: QpdfInput[],
): Promise<{ pdf: Uint8Array; warnings: string }> {
  const r = await qpdf(args, inputs, true);
  const pdf = r.outputs['out.pdf'];
  if ((r.code === 0 || r.code === 3) && pdf) return { pdf, warnings: r.code === 3 ? r.stderr : '' };
  throw qpdfFailure(r);
}

export interface EncryptionReport {
  encrypted: boolean;
  userPasswordMatched: boolean;
  ownerPasswordMatched: boolean;
  bits: number;
  method: string;
  capabilities: {
    modify: boolean;
    modifyassembly: boolean;
    extract: boolean;
    printhigh: boolean;
    printlow: boolean;
    modifyforms: boolean;
    modifyannotations: boolean;
  };
}

/** Reads the encryption dictionary as qpdf sees it with the supplied password (or none). */
export async function encryptionReport(input: QpdfInput, password = ''): Promise<EncryptionReport> {
  const args = ['--json=2', '--json-key=encrypt'];
  if (password) args.push(`--password=${password}`);
  args.push(`/in/${input.name}`);
  const r = await qpdf(args, [input]);
  if (r.code !== 0 && r.code !== 3) throw qpdfFailure(r);
  const json = JSON.parse(r.stdout) as {
    encrypt: {
      encrypted: boolean;
      userpasswordmatched: boolean;
      ownerpasswordmatched: boolean;
      capabilities: EncryptionReport['capabilities'];
      parameters: { bits: number; method: string };
    };
  };
  const e = json.encrypt;
  return {
    encrypted: e.encrypted,
    userPasswordMatched: e.userpasswordmatched,
    ownerPasswordMatched: e.ownerpasswordmatched,
    bits: e.parameters.bits,
    method: e.parameters.method,
    capabilities: e.capabilities,
  };
}
