# Privacy and security model

Files reads the files you choose with the browser's File API, processes them in Web Workers running JavaScript and WebAssembly, and hands the results back as downloads. The bytes never leave the device. This page says how that is enforced, and what it does not protect against.

## What the page loads

Only its own files, from the address it is served from:

- the app (HTML, JavaScript, CSS, icons),
- WebAssembly engines (qpdf, image codecs, libheif, Tesseract),
- runtime data that libraries fetch by URL: PDF.js character maps, fonts and decoders, and the OCR language models. These are copied from the pinned npm packages into `vendor/` at build time (`scripts/vendor-assets.mjs`).

There are no analytics, no session recording, no error reporting service, no web fonts from a CDN and no third-party scripts. Language models for text recognition are downloaded from the same site the first time OCR runs, about 1.5 to 3 MB per language.

## Content Security Policy

Every production build carries this policy in a `<meta>` tag, so it applies even on hosts that cannot set headers:

```
default-src 'none';
script-src 'self' 'wasm-unsafe-eval';
worker-src 'self' blob:;
connect-src 'self' blob: data:;
img-src 'self' blob: data:;
media-src 'self' blob:;
style-src 'self';
font-src 'self';
manifest-src 'self';
object-src 'none';
base-uri 'none';
form-action 'none'
```

`connect-src 'self'` is what makes "no uploads" a property of the page rather than a promise: even a bug, or a hostile file that found a way to run script, could not send data to another origin. `'wasm-unsafe-eval'` allows compiling WebAssembly and nothing else; `eval` stays blocked. `blob:` workers are needed by two libraries that start their own workers (Tesseract's and the MP3 encoder's).

A `<meta>` policy cannot set `frame-ancestors`. Hosts that can send headers should send the policy as a header and add `frame-ancestors` (see [self-hosting](self-hosting.md)).

The browser tests fail if any request leaves the app's origin or if the policy blocks anything, so a regression shows up in CI.

## Untrusted files

Every file is treated as hostile.

- **PDF.** Previews use PDF.js with scripting disabled (the QuickJS sandbox is not even shipped), XFA disabled, system fonts off and all font and character data served locally. Links in a PDF are never followed. qpdf runs in its own WebAssembly memory inside a worker.
- **SVG.** Used only by the favicon tool. It is drawn as an image (`<img>`), which browsers render without running scripts or loading anything the SVG references. It is never inserted into the page as markup.
- **Images.** Decoded by the browser or by WebAssembly codecs into pixel buffers. Header dimensions are checked against a pixel limit before decoding, so a small file that claims to be 60000 × 60000 pixels is refused instead of exhausting memory.
- **Archives.** Entries are listed, not opened. Paths are normalized; absolute paths, `..` segments, drive letters and control characters make an entry unextractable, and symbolic links are never extracted. Expanded size, entry count and compression ratio are limited and enforced on the bytes actually produced, not on what the archive header claims. Program files are labelled and never run.
- **Spreadsheets.** Formulas are never evaluated and macros are never read (`bookVBA: false`); values are taken as last saved. When writing CSV or TSV, text that a spreadsheet would treat as a formula (starting with `=`, `+`, `-`, `@`, tab or carriage return) gets a leading apostrophe, unless the cell is a plain number. This follows the OWASP guidance on CSV injection.
- **File names** are shown as text and sanitized before they are used in downloads or archive paths.

## What is stored

- The language choice, in `localStorage` (`files.lang`).
- The app's own files in the browser cache, through the service worker, so later visits load faster and work offline.

Nothing else: no file contents, names, thumbnails or extracted text in `localStorage`, IndexedDB, the Cache API or cookies. Tesseract's own model cache is turned off. Object URLs created for previews and downloads are revoked when they are no longer shown. Closing the tab releases everything; workers are terminated when a tool is left or after 20 seconds without work.

## What this does not protect against

- Software already on the device. Browser extensions with access to the page, malware and screen recorders can see what the page sees.
- A modified copy. The guarantees hold for the code in this repository. If you use a copy hosted by someone else, you are trusting them to serve it unchanged; [self-hosting](self-hosting.md) is the way to remove that trust.
- Content inside your files. Removing metadata does not change what a photo shows. A PDF password protects against casual opening, not against someone who has the password. A watermark can be removed by a PDF editor.
- Your own downloads. Results are saved wherever the browser saves downloads.

## Reporting a problem

See [SECURITY.md](../SECURITY.md).
