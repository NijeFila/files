import { FileError } from '../errors';
import { encryptionReport, qpdfToPdf, type QpdfInput } from './qpdf';

export interface ProtectOptions {
  /** Needed to open the document. */
  userPassword: string;
  /** Needed to change permissions. Required, and different, when anything is restricted. */
  ownerPassword: string;
  print: 'full' | 'low' | 'none';
  modify: boolean;
  copy: boolean;
}

export function protectArgs(inputName: string, o: ProtectOptions): string[] {
  if (!o.userPassword) throw new FileError('unsupported', { detail: 'empty password' });
  const restricted = o.print !== 'full' || !o.modify || !o.copy;
  if (restricted && (!o.ownerPassword || o.ownerPassword === o.userPassword))
    throw new FileError('unsupported', { detail: 'owner password' });
  // Without restrictions the owner password only matters to whoever can change permissions,
  // so it defaults to the open password rather than to a random one nobody knows.
  const owner = o.ownerPassword || o.userPassword;
  return [
    `/in/${inputName}`,
    '--encrypt',
    `--user-password=${o.userPassword}`,
    `--owner-password=${owner}`,
    '--bits=256',
    `--print=${o.print}`,
    `--modify=${o.modify ? 'all' : 'none'}`,
    `--extract=${o.copy ? 'y' : 'n'}`,
    '--',
    '/out/out.pdf',
  ];
}

export async function protectPdf(input: QpdfInput, o: ProtectOptions): Promise<Uint8Array> {
  const report = await encryptionReport(input).catch((e) => {
    if ((e as FileError).code === 'pdfWrongPassword') throw new FileError('pdfEncrypted');
    throw e;
  });
  if (report.encrypted) throw new FileError('pdfEncrypted');
  return (await qpdfToPdf(protectArgs(input.name, o), [input])).pdf;
}

/**
 * Removes encryption when the password allows it. The owner password always does. The open
 * (user) password only does when the author did not restrict changes or copying: otherwise
 * removing the protection would also remove restrictions the user has no right to lift, which
 * qpdf would happily do, so the rule is enforced here.
 */
export async function unlockPdf(input: QpdfInput, password: string): Promise<Uint8Array> {
  const report = await encryptionReport(input, password);
  if (!report.encrypted) throw new FileError('pdfNotEncrypted');
  if (!report.ownerPasswordMatched) {
    const c = report.capabilities;
    if (!report.userPasswordMatched) throw new FileError('pdfWrongPassword');
    if (!(c.modify && c.modifyassembly && c.extract && c.printhigh))
      throw new FileError('pdfOwnerPasswordNeeded');
  }
  return (
    await qpdfToPdf(
      [`--password=${password}`, '--decrypt', `/in/${input.name}`, '/out/out.pdf'],
      [input],
    )
  ).pdf;
}

/** Fails with pdfEncrypted for any encrypted input, including "open freely, but restricted". */
export async function assertNotEncrypted(input: QpdfInput): Promise<void> {
  let encrypted: boolean;
  try {
    encrypted = (await encryptionReport(input)).encrypted;
  } catch (e) {
    if ((e as FileError).code === 'pdfWrongPassword') encrypted = true;
    else throw e;
  }
  if (encrypted) throw new FileError('pdfEncrypted');
}
