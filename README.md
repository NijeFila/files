# Files

Everyday file tools that run in your browser: PDF, images, text recognition, archives, spreadsheets, website assets, audio and video. The files you choose are processed on your device and never uploaded, so there is no account to make and no server that could keep a copy.

English and Serbian interface. Apache-2.0.

![Organizing pages of a PDF: thumbnails with one page turned and one marked for removal](docs/images/organize.png)

## What it does

| Area             | Tools                                                                                                                                                                                              | Reads                                         | Writes                                   |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- | ---------------------------------------- |
| Tasks            | Prepare documents for email · Photos to document · Remove photo metadata · ZIP for sharing · Images for a website                                                                                  | PDF, photos                                   | PDF, images, ZIP                         |
| PDF              | Merge · Organize · Split · Extract pages · Delete pages · Rotate · Compress · Images to PDF · PDF to images · Page numbers · Watermark · Protect with a password · Remove a password · Information | PDF, JPEG, PNG, WebP, AVIF, HEIC, GIF, BMP    | PDF, JPEG, PNG, WebP                     |
| Images           | Convert · Compress · Resize · Crop and rotate · Remove metadata                                                                                                                                    | JPEG, PNG, WebP, AVIF, HEIC, GIF, BMP         | JPEG, PNG, WebP, AVIF                    |
| Text recognition | Text from images and scanned PDFs, in Serbian (Latin and Cyrillic) and English                                                                                                                     | images, PDF                                   | TXT                                      |
| Archives         | Create ZIP · Open ZIP, TAR, GZ and TAR.GZ                                                                                                                                                          | ZIP, TAR, GZIP                                | ZIP                                      |
| Data             | Convert with preview                                                                                                                                                                               | CSV, TSV, JSON, XLSX                          | CSV, TSV, JSON, XLSX                     |
| Website assets   | Responsive images with `<picture>` HTML · Favicon and app icons with manifest · Social preview image                                                                                               | images, SVG                                   | AVIF, WebP, JPEG, PNG, ICO, ZIP          |
| Audio and video  | Convert audio · Convert or shrink video                                                                                                                                                            | MP3, WAV, FLAC, Ogg, M4A, MP4, MOV, WebM, MKV | MP3, WAV, FLAC, Ogg Opus, M4A, MP4, WebM |

The full list, generated from the code: [tools](docs/tools.md) and [formats](docs/formats.md).

Some things it does on purpose:

- PDF compression never turns pages into images. Lossless and lossy modes are separate, the lossy ones say what they change, and when the result is not smaller you get the original back.
- A PDF password is removed only with the password. If the author restricted editing, the permissions password is needed too.
- Photo metadata is removed without re-encoding the picture, and the result is read back to show what is left.
- Archives are listed before anything is extracted. Paths that would escape the folder, links, and entries that expand suspiciously are refused.
- Spreadsheet text that a program would run as a formula is neutralized when written to CSV, and leading zeros and long numbers are never lost.
- Animated images are never flattened to one frame without asking.

![The metadata tool after cleaning a photo: what was found, what was removed, and a check of the result](docs/images/metadata.png)

|                                                                                               |                                                                                             |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| ![Preparing documents for email, in Serbian](docs/images/email-sr.png)                        | ![Archive contents in dark mode, with a program file flagged](docs/images/archive-dark.png) |
| ![Spreadsheet preview with notes about formulas and leading zeros](docs/images/data-dark.png) | ![Text recognition of a Serbian Latin page on a phone](docs/images/mobile-ocr.png)          |

## Privacy

Everything happens in the browser tab, in Web Workers running JavaScript and WebAssembly. The page loads only its own files. It has no analytics or third-party scripts and fetches nothing from a CDN. Its Content Security Policy allows network connections to its own origin only, so file data cannot be sent elsewhere even by mistake. Nothing about your files is stored after the tab closes.

That protects your files from the network. It does not protect them from browser extensions or other software already on your device. Details: [privacy](docs/privacy.md).

## Use it

Open **https://nijefila.github.io/files/**, a build of this repository served by GitHub Pages. Nothing you open there is uploaded; the page can only talk to its own origin.

To run your own copy, download the [latest release](https://github.com/NijeFila/files/releases/latest), unzip it, and serve the folder with any web server. Opening `index.html` directly from disk does not work: browsers will not run its workers from `file://`.

```sh
unzip files-1.0.0.zip && cd files-1.0.0
python3 -m http.server 8080        # then open http://localhost:8080
```

For a real deployment (headers, caching, Caddy, nginx and Apache examples) see [self-hosting](docs/self-hosting.md).

### Offline

On the "Privacy and limits" page, "Make all tools available offline" downloads every engine and language model (about 38 MB) into the browser cache. After that, all tools work without a connection. It needs HTTPS or `localhost`.

## Browsers

Chrome and Edge run every tool; the full test suite runs in Chromium and Google Chrome. The tool tests also pass in Firefox, which opens WebP results in a tab instead of saving them because of its own default setting for that type. Safari 16.4 and later provides every API the tools use, but is not covered by the automated tests. Audio and video conversion uses the browser's WebCodecs, so which formats you can produce depends on the browser; the tool offers only those that work. A tool whose requirements are missing says so instead of failing. More in [limitations](docs/limitations.md#browsers).

## Limitations

Files does not convert Word or PowerPoint documents, open RAR or 7z archives, read TIFF or RAW photos, redact PDFs, recover passwords, or make scanned PDFs searchable. Each tool's own limits are listed in [tools](docs/tools.md), and size limits and the reasoning behind the exclusions are in [limitations](docs/limitations.md).

## For integrators

Every build includes `tools.json`, a machine-readable list of the tools with their formats, requirements, limitations and routes. Single tools can be embedded in an iframe (`#/t/<tool>?embed=1`) without the host page ever seeing the files. See [integration](docs/integration.md).

## Development

Node 22 or newer and pnpm 9.

```sh
pnpm install
pnpm dev             # http://localhost:5190
pnpm check           # lint, formatting, types, unit tests, generated docs, build
pnpm test:e2e        # browser tests against the production build
```

[CONTRIBUTING.md](CONTRIBUTING.md) explains the layout and how to add a tool, [architecture](docs/architecture.md) how a job runs, [dependencies](docs/dependencies.md) why each library was chosen, and [performance](docs/performance.md) what to expect.

## License

Apache-2.0 for Files itself; see [LICENSE](LICENSE) and [NOTICE](NOTICE). The engines it ships (qpdf, PDF.js, MozJPEG, libwebp, libavif, libheif, Tesseract and others) keep their own licenses, listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and included in full in every build.

Security reports: [SECURITY.md](SECURITY.md).
