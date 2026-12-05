// PDF fixtures, written with pdf-lib and protected with the same qpdf build the app ships.
// Run: node scripts/fixtures/generate.mjs (after the Python fixtures, which provide the images).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { PDFDocument, PDFName, PDFString, rgb, StandardFonts } from 'pdf-lib';

const require = createRequire(import.meta.url);
const createQpdf = require('@neslinesli93/qpdf-wasm');
const wasm = require.resolve('@neslinesli93/qpdf-wasm/dist/qpdf.wasm');
const root = new URL('../../fixtures/', import.meta.url);
const out = new URL('pdf/', root);
mkdirSync(out, { recursive: true });
const write = (name, bytes) => writeFileSync(new URL(name, out), bytes);
const read = (p) => readFileSync(new URL(p, root));

// Fixed dates and qpdf's testing-only static ID/IV keep the fixtures byte-identical across runs,
// except the AES-256 files: their password entries use fresh random salts by design.
const FIXED = new Date('2024-05-17T10:30:00Z');
const STATIC = ['--static-id', '--static-aes-iv'];

async function qpdf(args, input) {
  const q = await createQpdf({ locateFile: () => wasm, noInitialRun: true, print: () => {}, printErr: () => {} });
  q.FS.writeFile('/in.pdf', input);
  const code = q.callMain([...STATIC, ...args]);
  if (code !== 0 && code !== 3) throw new Error(`qpdf ${args.join(' ')} -> ${code}`);
  return q.FS.readFile('/out.pdf');
}

async function textPdf(pages, label, size = [595.28, 841.89]) {
  const doc = await PDFDocument.create();
  doc.setTitle(`${label} test document`);
  doc.setAuthor('Fixture generator');
  doc.setCreator('scripts/fixtures/generate.mjs');
  doc.setProducer('pdf-lib');
  doc.setCreationDate(FIXED);
  doc.setModificationDate(FIXED);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= pages; i++) {
    const p = doc.addPage(size);
    p.drawText(`${label} page ${i}`, { x: 56, y: size[1] - 90, size: 28, font });
    p.drawText('Searchable text: The quick brown fox jumps over the lazy dog.', { x: 56, y: size[1] - 130, size: 12, font });
    p.drawRectangle({ x: 56, y: 120, width: size[0] - 112, height: 200, borderColor: rgb(0.1, 0.35, 0.27), borderWidth: 2 });
    p.drawCircle({ x: size[0] / 2, y: 220, size: 60, color: rgb(0.85, 0.9, 0.88) });
  }
  return doc;
}

// 1. Ten searchable pages with a text annotation and a link: the main merge/split fixture.
{
  const doc = await textPdf(10, 'Alpha');
  const page = doc.getPage(0);
  const note = doc.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [400, 700, 420, 720], Contents: PDFString.of('A sticky note'), Name: 'Comment' });
  const link = doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [56, 690, 300, 720], Border: [0, 0, 0], A: { S: 'URI', URI: PDFString.of('https://example.com/') } });
  page.node.set(PDFName.of('Annots'), doc.context.obj([doc.context.register(note), doc.context.register(link)]));
  write('alpha-10-pages.pdf', await doc.save());
}

// 2. A short landscape Letter document to merge with the first.
write('beta-3-pages-letter.pdf', await (await textPdf(3, 'Beta', [792, 612])).save());

// 3. Password-protected copies (AES-256): open password "test123"; restrictions-only with an
//    empty open password and permissions password "owner456".
const plain = await (await textPdf(2, 'Secret')).save();
write('encrypted-test123.pdf', await qpdf(['/in.pdf', '--encrypt', '--user-password=test123', '--owner-password=test123', '--bits=256', '--', '/out.pdf'], plain));
write('restricted-owner456.pdf', await qpdf(['/in.pdf', '--encrypt', '--user-password=', '--owner-password=owner456', '--bits=256', '--print=none', '--modify=none', '--extract=n', '--', '/out.pdf'], plain));
write('restricted-user-open123.pdf', await qpdf(['/in.pdf', '--encrypt', '--user-password=open123', '--owner-password=owner456', '--bits=256', '--modify=none', '--', '/out.pdf'], plain));

// 4. Photos inside a PDF, for lossy compression: a large JPEG on each of two pages plus text.
{
  const doc = await textPdf(2, 'Photo');
  const jpg = await doc.embedJpg(read('images/big-photo.jpg'));
  for (const p of doc.getPages()) p.drawImage(jpg, { x: 56, y: 340, width: 483, height: 322 });
  write('photos-2-pages.pdf', await doc.save());
}

// 5. A scanned-style page: only an image of text (for OCR on PDF pages, and "no text" detection).
{
  const doc = await PDFDocument.create();
  doc.setCreationDate(FIXED);
  doc.setModificationDate(FIXED);
  const png = await doc.embedPng(read('ocr/ocr-latin.png'));
  const p = doc.addPage([595.28, 841.89]);
  p.drawImage(png, { x: 30, y: 600, width: 535, height: (535 * png.height) / png.width });
  write('scanned-latin.pdf', await doc.save());
}

// 6. A signature field with /ByteRange, as signed PDFs have; content is not a real signature.
{
  const doc = await textPdf(1, 'Signed');
  const sigV = doc.context.obj({ Type: 'Sig', Filter: 'Adobe.PPKLite', SubFilter: 'adbe.pkcs7.detached', ByteRange: [0, 0, 0, 0], Contents: PDFString.of('0') });
  const field = doc.context.obj({ FT: 'Sig', T: PDFString.of('Signature1'), V: doc.context.register(sigV), Type: 'Annot', Subtype: 'Widget', Rect: [0, 0, 0, 0], P: doc.getPage(0).ref });
  const ref = doc.context.register(field);
  doc.getPage(0).node.set(PDFName.of('Annots'), doc.context.obj([ref]));
  doc.catalog.set(PDFName.of('AcroForm'), doc.context.obj({ Fields: [ref], SigFlags: 3 }));
  write('signed-field.pdf', await doc.save({ useObjectStreams: false }));
}

// 7. Damaged: the first half of a valid file, and a non-PDF with a .pdf name.
const alpha = readFileSync(new URL('alpha-10-pages.pdf', out));
write('truncated.pdf', alpha.subarray(0, Math.floor(alpha.length / 2)));
write('not-a-pdf.pdf', Buffer.from('This is a text file with a .pdf name.\n'));
console.log('pdf fixtures written');
