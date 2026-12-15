# Changelog

All notable changes are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## 1.1.0 - 2026-12-15

### Added

- "Remove all" in lists of several files.
- Images to PDF, Photos to document, Documents for email and the website tools now ask before they use only the first frame of an animated image. The image converter already did.
- Creating a ZIP tells you how many entries were renamed because their names clashed, and "Save to a folder" tells you how many files it wrote.

### Changed

- Images to PDF and Photos to document rotate a photo on the page instead of re-encoding it.
- Compress images hands back the original when the result would not be smaller, like PDF compression.
- File lists show photos upright, so a portrait phone photo is no longer listed as landscape.
- The email size target counts megabytes the same way the page shows sizes.
- Website images no longer makes and throws away a JPEG for every width of a transparent picture, and encodes widths the picture does not reach only once.
- PDF compression skips colour-keyed images.

### Fixed

- A page range with spaces around the dash, such as "8 - 10", selected every page.
- XLSX: time cells came out as dates in 1900, durations lost whole days, workbooks using the 1904 date system were four years off, and a date-formatted number outside Excel's range stopped the conversion.
- Converting JSON or XLSX turned text such as "11000" into a number.
- TAR: GNU long link names and device files were listed as files.
- "Save to a folder" failed after a long extraction, and archives with many entries were slow to list.
- Running a job again, or leaving a tool, could cancel other work in the same worker.
- The crop box moved the wrong way on a turned or flipped picture.
- Media lengths could read "0:60", and long recordings showed no hours.
- Number fields jumped to 0 when cleared.
- Copy buttons did nothing when the browser refused clipboard access. They now select the text so it can be copied by hand.
- Choosing a damaged photo for cropping left an empty panel.
- The Download button could jump away when a before-and-after comparison or a page preview loaded above it.
- The metadata check under the results changed when another mode was picked afterwards.
- Text recognition downloaded its language data before checking the page range.
- Icons with 256 or more images were not recognised.
- The social preview example address kept ".jpg" after PNG was chosen.
- Writing CSV with a byte order mark needed several times the file size in memory.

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
