import type { PDFDocumentProxy } from 'pdfjs-dist';
import { useEffect, useState } from 'preact/hooks';
import { baseName } from '../../core/bytes';
import type { FileError } from '../../core/errors';
import { toFileError } from '../../core/errors';
import { t } from '../../i18n';
import { call } from '../../runtime/pool';
import { toolRoute } from '../../registry/tools';
import { blobOf, ErrorNote, Notice, type Item, type Output } from '../components';

export interface PdfCheck {
  pages: number;
  encrypted: boolean;
  needsPassword: boolean;
  canModify: boolean;
}

/**
 * Checks a PDF in the worker (page count, protection) and, when asked, opens it with PDF.js for
 * previews. The PDF.js document is destroyed when the file changes or the tool closes.
 */
export function usePdf(item: Item | undefined, withPreview: boolean) {
  const [check, setCheck] = useState<PdfCheck | null>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState<FileError | null>(null);
  useEffect(() => {
    setCheck(null);
    setDoc(null);
    setError(null);
    if (!item) return;
    let alive = true;
    let opened: PDFDocumentProxy | null = null;
    (async () => {
      try {
        const c = await call<PdfCheck>('pdf', 'check', { file: item.file });
        if (!alive) return;
        setCheck(c);
        if (withPreview && !c.needsPassword) {
          const { openPdf } = await import('../../engines/pdfjs');
          opened = await openPdf(item.file);
          if (alive) setDoc(opened);
          else void opened.loadingTask.destroy();
        }
      } catch (e) {
        if (alive) setError(toFileError(e));
      }
    })();
    return () => {
      alive = false;
      void opened?.loadingTask.destroy();
    };
  }, [item?.id]);
  return { check, doc, error };
}

export function PdfNotices({
  item,
  check,
  error,
  allowEncrypted = false,
}: {
  item?: Item;
  check: PdfCheck | null;
  error: FileError | null;
  allowEncrypted?: boolean;
}) {
  if (!item) return null;
  return (
    <>
      {error && <ErrorNote error={error} />}
      {check?.encrypted && !allowEncrypted && (
        <Notice kind="warn">
          {t('pdf.encryptedNotice', { name: item.file.name })}{' '}
          <a href={toolRoute('pdf-unlock')}>{t('tool.pdf-unlock.name')}</a>
        </Notice>
      )}
      {item.info.facts.signed && <Notice kind="warn">{t('pdf.signedWarning')}</Notice>}
    </>
  );
}

export function pdfOutput(
  bytes: Uint8Array,
  name: string,
  before?: number,
  pages?: number,
): Output {
  return {
    name,
    blob: blobOf(bytes, 'application/pdf'),
    before,
    detail: pages ? t('result.pages', { n: pages }) : undefined,
  };
}

export const named = (item: Item, suffix: string) => `${baseName(item.file.name)}-${suffix}.pdf`;
