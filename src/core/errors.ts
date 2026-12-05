/**
 * Errors the user can act on. `code` selects a localized message (i18n key `error.<code>`);
 * params fill its placeholders. Anything else that escapes a worker is reported as `unexpected`.
 */
export type ErrorCode =
  | 'unexpected'
  | 'cancelled'
  | 'unsupported'
  | 'tooLarge'
  | 'tooManyFiles'
  | 'tooManyPixels'
  | 'decodeFailed'
  | 'encodeFailed'
  | 'browserMissing'
  | 'pdfEncrypted'
  | 'pdfWrongPassword'
  | 'pdfOwnerPasswordNeeded'
  | 'pdfNotEncrypted'
  | 'pdfDamaged'
  | 'pdfNoPages'
  | 'pageRange'
  | 'zipBomb'
  | 'zipDamaged'
  | 'zipEncrypted'
  | 'zipMethod'
  | 'dataParse'
  | 'dataEmpty'
  | 'xlsxEncrypted'
  | 'ocrFailed'
  | 'mediaNoTracks'
  | 'mediaCodec'
  | 'outOfMemory';

export type ErrorParams = Record<string, string | number>;

export class FileError extends Error {
  readonly code: ErrorCode;
  readonly params: ErrorParams;
  constructor(code: ErrorCode, params: ErrorParams = {}, detail?: string) {
    super(detail ?? code);
    this.name = 'FileError';
    this.code = code;
    this.params = params;
  }
}

export function isFileError(e: unknown): e is FileError {
  return (
    e instanceof FileError ||
    (typeof e === 'object' && e !== null && (e as { name?: string }).name === 'FileError')
  );
}

/** Normalizes anything thrown inside an engine; memory failures get their own message. */
export function toFileError(e: unknown): FileError {
  if (e instanceof FileError) return e;
  const err = e as { name?: string; message?: string; code?: ErrorCode; params?: ErrorParams };
  if (err?.name === 'FileError' && err.code)
    return new FileError(err.code, err.params ?? {}, err.message);
  if (err?.name === 'AbortError') return new FileError('cancelled');
  const msg = String(err?.message ?? e);
  if (
    /out of memory|Array buffer allocation failed|Cannot enlarge memory|RangeError: Invalid typed array length|Aborted\(OOM\)/i.test(
      msg,
    )
  )
    return new FileError('outOfMemory', {}, msg);
  return new FileError('unexpected', { detail: msg.slice(0, 300) }, msg);
}
