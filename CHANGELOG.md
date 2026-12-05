# Changelog

All notable changes are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## 1.0.0 - 2026-12-05

First release.

### Tools

- PDF: merge with per-file page ranges, organize (reorder, rotate, remove), split (every page, chunks, ranges, at selected pages), extract, delete, rotate, compress (lossless, balanced, smallest, custom), images to PDF, PDF to images, page numbers, text and image watermarks, AES-256 password protection, password removal with the password, and document information.
- Images: convert between JPEG, PNG, WebP and AVIF (HEIC, GIF and BMP as input), compress, resize, crop, rotate and flip, and inspect and remove metadata without re-encoding.
- Text recognition in Serbian (Latin and Cyrillic) and English, for images and scanned PDF pages.
- Archives: create ZIP files with folders and renamed paths; open ZIP, TAR, GZIP and TAR.GZ with per-entry download.
- Data: CSV, TSV, JSON and XLSX conversion with preview, encoding and separator detection, and protection against formulas in CSV.
- Website assets: responsive images with `<picture>` HTML, favicon and app icon sets with a web manifest, and social preview images.
- Audio and video conversion through the browser's WebCodecs, with bundled MP3, FLAC and AAC encoders.
- Tasks that combine steps: documents for email (with a size target), photos to one document.

### Everything else

- Suggestions on the home page for the chosen files, and honest notes for files nothing here can convert.
- English and Serbian interface.
- Works offline after one click; installable as an app.
- Content Security Policy that limits network access to the app's own origin.
- `tools.json` registry and an embed mode for integration.
