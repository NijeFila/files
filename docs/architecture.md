# Architecture

Files is a static single-page app: an `index.html`, hashed JavaScript and CSS, WebAssembly modules and runtime data. There is no server code. A web server only has to hand out files.

## Layers

```
src/
  core/        pure logic: sniffing, PDF operations, metadata removal, archives, data conversion
  engines/     browser-only engines: image codecs, PDF.js rendering, Tesseract
  workers/     pdf, image, archive, data and media workers, and the RPC they share
  runtime/     worker pool, capability checks, downloads
  registry/    the tool list, limitations, suggestions
  i18n/        English and Serbian
  ui/          shell, shared components, one view per tool
```

`core` has no DOM and no UI imports (an ESLint rule enforces it), so the same code runs in a worker and in the Node unit tests. That is how the unit tests can check, for example, that metadata removal really removed GPS coordinates: they run the production code on the fixtures and read the result back with an independent parser.

## How a job runs

1. **Choosing files.** The picker (button, drag and drop, or a folder) produces `File` objects. Nothing is read yet beyond what identification needs.
2. **Identification.** `core/inspect/sniff.ts` reads the first bytes and, for some formats, a little more: magic numbers, ISO-BMFF brands for HEIC and AVIF, the ZIP central directory to tell XLSX and DOCX from plain ZIP, image dimensions from headers, the PDF trailer for encryption and signatures. The file name extension is only a hint, and a mismatch is reported. A tool accepts a file only if the content matches.
3. **Suggestions.** On the home page, `registry/suggest.ts` ranks the tools that accept every chosen file, and adds notes for files nothing can convert (office documents, RAR, programs, unknown data). Choosing a suggestion hands the `File` objects to the tool in memory.
4. **Processing.** The tool view calls a worker through `runtime/pool.ts`: `call(kind, method, args, { signal, onProgress })`. There is one lazily created worker per kind. `File` and `Blob` objects are passed as they are (structured clone shares the underlying data), and results come back as transferable `ArrayBuffer`s, so large outputs are not copied.
5. **Progress and cancellation.** Workers report progress through the same channel. Cancelling aborts the signal; the pool terminates the worker, which frees its memory at once, including WebAssembly heaps, and the next call starts a fresh one. Idle workers are terminated after 20 seconds.
6. **Output.** Results become `Blob`s shown with their measured size, the change from the original, page count or dimensions, and a download button. Several results can be downloaded as one ZIP, built in the archive worker.

## Engines

| Work                                                            | Engine                                                                                         | Where it runs                                                              |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Page assembly, split, rotate, compression structure, encryption | qpdf (WebAssembly)                                                                             | pdf worker; a fresh module per call, files mounted read-only with WORKERFS |
| Page numbers, watermarks, images to PDF                         | pdf-lib with fontkit and a bundled Noto Sans subset                                            | pdf worker                                                                 |
| Photo re-encoding inside PDFs                                   | qpdf `--optimize-images`, then our own JPEG pass (MozJPEG) for images qpdf leaves              | pdf worker                                                                 |
| Page previews, rendering, PDF information                       | PDF.js                                                                                         | its own worker (PDF.js manages it)                                         |
| Image decoding                                                  | the browser (`createImageBitmap`), libheif for HEIC, jSquash for AVIF where the browser cannot | image worker                                                               |
| Image encoding and resizing                                     | MozJPEG, libwebp, libavif, oxipng, Lanczos3 from jSquash                                       | image worker                                                               |
| Metadata reading and removal                                    | ExifReader to read; our own JPEG, PNG and WebP segment editors to remove                       | image worker                                                               |
| Text recognition                                                | Tesseract (LSTM), language models served by the app                                            | Tesseract's own worker                                                     |
| ZIP, GZIP, TAR                                                  | fflate plus our own ZIP and TAR readers with path and size checks                              | archive worker                                                             |
| CSV, TSV, JSON, XLSX                                            | Papa Parse, SheetJS, our own type and encoding handling                                        | data worker                                                                |
| Audio and video                                                 | Mediabunny over WebCodecs, LAME, libFLAC and FFmpeg AAC encoders                               | media worker                                                               |

WebAssembly modules and large libraries load only when a tool needs them. The first page view loads about 120 KB of JavaScript (both languages included) and 17 KB of CSS before compression.

## Why these choices

- **qpdf for PDF structure.** It is the reference tool for lossless PDF transformation: it keeps links, form fields, annotations and object streams intact when pages move between files, and it implements AES-256 encryption correctly. pdf-lib alone loses or breaks structure in some files.
- **No rasterizing.** PDF compression never turns pages into images. Re-encoding embedded photos is where the savings are; rasterizing would make text unsearchable and blurry.
- **Removing metadata by editing segments.** JPEG, PNG and WebP metadata is removed by rewriting the container, not by decoding and re-encoding the image, so quality does not change and the result can be checked byte for byte.
- **One worker per kind, terminated on cancel.** WebAssembly heaps only grow. Terminating the worker is the one reliable way to give memory back.
- **Hash routing and relative paths.** The build works from any folder on any static host, including GitHub Pages and a subdirectory, with no server rewrites.

## Build

`pnpm build` runs:

1. `scripts/vendor-assets.mjs`: copies PDF.js data, Tesseract's worker and cores, language models and the font license into `public/vendor`.
2. `scripts/gen-docs.ts --json`: writes `tools.json` from the registry.
3. `vite build`: bundles the app and workers, adds the Content Security Policy to `index.html`, and writes `THIRD_PARTY_LICENSES.txt` from the packages actually bundled (`scripts/vite-licenses.ts`).
4. `scripts/postbuild.mjs`: writes the service worker with the exact file list of this build, and `offline.json`.

The output in `dist/` is the whole app.
