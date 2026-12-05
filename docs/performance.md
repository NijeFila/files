# Performance

Measured on 5 December 2026 with `scripts/bench.mjs`: Google Chrome driven by Playwright through the real interface, from the click on the main button until the result is on screen. Worker start-up and WebAssembly compilation are included; downloading the engine is not (the app was served from `localhost`).

Machine: AMD Ryzen 7 6800H (8 cores, 16 threads), 32 GB RAM, Windows 11. Laptops and phones will be slower; the ratios between tasks are the useful part.

| Task                                   | Input                                      | Seconds |
| -------------------------------------- | ------------------------------------------ | ------: |
| Merge two PDFs                         | 2 × 200 pages                              |     1.9 |
| Compress PDF, lossless                 | 20 pages with photos, 25.6 MiB             |     1.0 |
| Compress PDF, balanced                 | the same 20 pages                          |    12.1 |
| Split into single pages                | 200 pages                                  |     1.0 |
| Compress JPEG photos                   | 10 × 2400 × 1600                           |     4.9 |
| Convert to WebP                        | 10 × 2400 × 1600                           |     4.8 |
| Convert to AVIF                        | 1 × 2400 × 1600                            |     4.3 |
| Convert to AVIF, cross-origin isolated | 1 × 2400 × 1600                            |     1.9 |
| HEIC to JPEG                           | 1 phone photo, 4032 × 3024                 |     3.3 |
| Remove photo metadata                  | 10 × 1.3 MiB JPEG                          |     0.2 |
| Text recognition, first run            | 1 page, Serbian Latin, model load included |     0.5 |
| Text recognition, scanned PDF          | 1 page rendered at 300 dpi                 |     1.0 |
| Open XLSX with preview                 | 50,000 rows, 11.2 MiB                      |     0.8 |
| Then save as CSV                       | 50,000 rows                                |     0.1 |
| Create ZIP                             | 80 files, 120 MiB                          |     2.4 |
| Website images                         | 1 photo to 4 widths in AVIF, WebP and JPEG |    10.5 |
| Video to MP4                           | 3 s, 640 × 360                             |     0.8 |

Observations:

- Lossless PDF work (merge, split, rotate, lossless compression) is fast because qpdf rewrites structure without decoding content.
- Lossy PDF compression is dominated by decoding and re-encoding each photo, about 0.6 s per 2400 × 1600 image.
- AVIF is the slowest encoder. With `Cross-Origin-Opener-Policy` and `Cross-Origin-Embedder-Policy` headers the encoder uses threads and runs about twice as fast (see [self-hosting](self-hosting.md#optional-faster-avif)). The "Website images" task is mostly AVIF time.
- Text recognition on a clean page is quick; the language model is 1.5 to 3 MB and loads once per job.
- Metadata removal is near-instant because images are not re-encoded.

## Download size

What the browser fetches, before compression by the server:

| Part                                                 | Size                                                     | When                               |
| ---------------------------------------------------- | -------------------------------------------------------- | ---------------------------------- |
| App shell (HTML, JavaScript for both languages, CSS) | about 140 KB                                             | first visit                        |
| PDF tools (qpdf, PDF.js)                             | about 3.8 MB                                             | first PDF tool                     |
| Image tools                                          | 0.2 to 3.5 MB per codec (AVIF encoder is the largest)    | first use of each format           |
| HEIC decoder                                         | 1.5 MB                                                   | first HEIC photo                   |
| Text recognition                                     | about 4 MB of engine plus 1.5 to 3 MB per language       | first OCR job                      |
| Spreadsheets                                         | 0.5 MB                                                   | first data file                    |
| Audio and video                                      | 0.7 MB, plus 0.3 to 1.1 MB per bundled encoder when used | first media file                   |
| Everything, for offline use                          | about 38 MB                                              | "Make all tools available offline" |

## Re-running

```sh
pnpm build
npx vite preview --port 5191 &
pnpm bench
```

The script generates its inputs in `.scratch/bench` (a 12-megapixel HEIC needs the Python fixture environment from `scripts/fixtures/requirements.txt`; without it that row is skipped).
