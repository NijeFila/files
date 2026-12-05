# Limitations

Files does a set of common jobs well inside a browser tab. This page lists what it does not do, and the limits it works within. Per-tool limitations are in [tools.md](tools.md); the formats each tool reads and writes are in [formats.md](formats.md).

## Not supported

| Request                                                     | Why not                                                                                                                                                                                                                                               |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Word, PowerPoint, OpenDocument or other office files to PDF | Faithful conversion needs the office suite's layout engine. A partial converter would produce documents that look right and are wrong.                                                                                                                |
| PDF to Word or Excel                                        | Same problem in reverse: a PDF stores positioned glyphs, not paragraphs and tables.                                                                                                                                                                   |
| RAR and 7z archives                                         | No reliable, permissively licensed WebAssembly decoder that could be shipped with confidence. ZIP, TAR, GZIP and TAR.GZ are supported.                                                                                                                |
| TIFF, RAW camera files, HEIC output                         | No decoder or encoder that is both reliable in the browser and suitably licensed. HEIC is read, not written.                                                                                                                                          |
| Redacting PDFs                                              | Real redaction removes the text and image data under a box, not just covers it. Doing that correctly for every kind of PDF content is beyond what Files can promise, and a redaction tool that sometimes leaves the text in place is worse than none. |
| Removing every trace of metadata from a PDF                 | Document properties can be seen in "PDF information", but PDFs carry data in many places (XMP, page pieces, form data, embedded files, incremental saves). Files does not claim to sanitize them.                                                     |
| Password recovery                                           | Files removes a PDF password only when you provide it, and removes restrictions only with the permissions password. There is no cracking or bypass.                                                                                                   |
| Signing PDFs or validating signatures                       | Signatures are detected and reported, not validated. Editing a signed PDF invalidates the signature, and the tools say so.                                                                                                                            |
| Searchable PDF from scans                                   | Text recognition returns text you can copy or save. It does not lay that text back into the PDF.                                                                                                                                                      |
| Handwriting recognition                                     | The Tesseract models used are for printed text.                                                                                                                                                                                                       |
| Encrypted ZIP files, password-protected XLSX, legacy XLS    | Not supported for reading or writing.                                                                                                                                                                                                                 |
| Video editing (trimming, joining, subtitles)                | The video tool converts and shrinks one file; anything more needs a video editor.                                                                                                                                                                     |
| Processing on a server                                      | Files has no server by design: keeping files on the device is the reason it exists.                                                                                                                                                                   |

## Size and memory limits

A browser tab has far less memory than a desktop program, and running out of it crashes the tab. Files refuses work above these limits instead of freezing:

| What                                         | Limit                                                               |
| -------------------------------------------- | ------------------------------------------------------------------- |
| PDFs in one job                              | 100 files, 1 GiB in total                                           |
| Rendered page (previews, PDF to images, OCR) | 40 megapixels                                                       |
| One image                                    | 256 MiB file, 100 megapixels                                        |
| Images in one batch                          | 500                                                                 |
| ZIP to extract                               | 20,000 entries, 2 GiB expanded, at most 200 : 1 expansion per entry |
| ZIP to create                                | 2 GiB of input                                                      |
| Spreadsheet or data file                     | 200 MiB, 20 million cells                                           |
| Text recognition                             | 200 pages per job                                                   |
| Audio or video file                          | 4 GiB                                                               |

The limits are in `src/core/limits.ts`. Within them, very large jobs can still fail on devices with little memory (older phones in particular); the error message suggests using fewer or smaller files.

## Browsers

Files needs WebAssembly, module workers and `OffscreenCanvas`. It checks for each one when a tool opens and turns the tool off with an explanation if one is missing, rather than failing halfway.

| Browser                                                 | Status                                                                                                                                                                                                                |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chrome and Edge (desktop and Android), current versions | All tools. The full test suite runs in Chromium and Google Chrome.                                                                                                                                                    |
| Firefox, current version                                | The tool tests pass. Audio and video depend on its WebCodecs encoders and are not covered by the tests.                                                                                                               |
| Safari 16.4 and later                                   | Expected to work for everything except where its WebCodecs lacks a codec. Not covered by automated tests: Playwright's WebKit build for Windows and Linux has no `OffscreenCanvas`, so it cannot stand in for Safari. |
| Older browsers                                          | Tools whose requirements are missing show a notice and stay off.                                                                                                                                                      |

Firefox opens WebP results in a new tab instead of saving them, because its default action for WebP images is "Open in Firefox" (Settings → General → Applications). Save the image from that tab, change the action to "Save File", or download several results together as a ZIP.

Audio and video conversion depends on the browser's WebCodecs encoders. MP3 and FLAC encoders are bundled, so those outputs work everywhere WebCodecs can decode the input; Opus, AAC (a bundled fallback exists), H.264 and VP9 depend on the browser and, for video, often on the graphics hardware. The tool lists only the targets this browser can produce.

## Quality and fidelity

- **PDF compression** never rasterizes pages. Lossy modes re-encode embedded JPEG photos only; text, vector drawings and other image types are left alone. Savings vary: a scanned document can shrink a lot, a text-only PDF may not shrink at all, and the tool offers the original when the result is not smaller.
- **Image conversion** produces 8-bit sRGB. Wide-gamut and HDR images are converted; 16-bit depth is reduced. Color profiles and metadata are not carried over (the metadata tool exists to remove them, not to keep them). EXIF orientation is applied to the pixels.
- **Animated images** (GIF, APNG, animated WebP) keep only their first frame, and only after the user confirms it.
- **Text recognition** accuracy depends on the scan. Clean, straight, 300 dpi printed pages come out nearly perfect; phone photos at an angle, low resolution, unusual fonts and complex layouts produce errors. Always check the text.
- **Spreadsheets.** Formulas come through as their last saved values. Converting XLSX to CSV or JSON loses formatting, formulas, charts and other sheets. Numbers are written only when they read back identically, so `007`, `1.50` and long identifiers stay text, but a round trip through CSV is not guaranteed to reproduce the original file.
- **PDF rendering** uses PDF.js. Rare fonts, blend modes and transparency groups can look slightly different than in other viewers.

## Offline

After "Make all tools available offline" (on the Privacy and limits page), every tool works without a connection. Without that step, tools that were already used work offline and others need the connection once to fetch their engine. Offline use needs HTTPS or `localhost`; a copy opened from a `file://` path does not work at all, because browsers do not run module workers or fetch WebAssembly from local files.
