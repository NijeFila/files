/**
 * What each tool does not do, in plain English. Published in docs/tools.md and tools.json so an
 * integrator can show it next to the tool; the UI shows the relevant parts in context.
 */
export const LIMITATIONS: Record<string, string[]> = {
  'email-documents': [
    'Editing a signed PDF invalidates its signature.',
    'Lossy modes re-encode embedded photos as JPEG. Text and vector drawings are never turned into images.',
    'The size target is checked after processing; when it is missed, the tool says so instead of degrading the file further.',
    'Password-protected PDFs have to be unlocked first.',
    'Animated images contribute their first frame, after confirmation.',
  ],
  'photos-to-pdf': [
    'Crop is rectangular: no perspective correction, deskewing or shadow removal.',
    'The PDF contains pictures of the pages, not searchable text. Use text recognition for the text.',
    'Animated images contribute their first frame, after confirmation.',
  ],
  'pdf-merge': [
    'Bookmarks and document properties come from the first file.',
    'Password-protected PDFs have to be unlocked first.',
    'Signatures in the inputs are not valid in the result.',
  ],
  'pdf-organize': [
    'Rotation changes the page orientation flag; page content is not re-rendered.',
    'Bookmarks that point to removed pages stop working.',
    'Editing a signed PDF invalidates its signature.',
  ],
  'pdf-split': [
    'Each part keeps the document properties of the original; bookmarks to pages in other parts stop working.',
  ],
  'pdf-extract': ['Bookmarks to pages that were not extracted stop working.'],
  'pdf-delete': [
    'Bookmarks that point to removed pages stop working.',
    'Editing a signed PDF invalidates its signature.',
  ],
  'pdf-rotate': [
    'Rotation changes the page orientation flag; page content is not re-rendered.',
    'Editing a signed PDF invalidates its signature.',
  ],
  'pdf-compress': [
    'Savings depend on the content. PDFs that are mostly text often shrink little or not at all; the result is never guaranteed to be smaller.',
    'Only JPEG photos in RGB or grayscale are re-encoded. CMYK, JPEG 2000, JBIG2 and masked images are left as they are.',
    'Pages are never rasterized.',
  ],
  'images-to-pdf': [
    'Animated images contribute their first frame, after confirmation.',
    'The PDF is not searchable.',
  ],
  'pdf-to-images': [
    'Rendering uses PDF.js. Unusual fonts, blend modes or transparency can look slightly different than in other viewers.',
    'Scripts in the PDF never run. XFA forms show their static fallback only.',
    'Each image is limited to 40 megapixels.',
  ],
  'pdf-page-numbers': [
    'Numbers are drawn on top of the page and can overlap content near the edge.',
    'Text is limited to Latin, Latin Extended and Cyrillic letters (the bundled font).',
  ],
  'pdf-watermark': [
    'A watermark is an overlay, not protection: a PDF editor can remove it.',
    'Text is limited to Latin, Latin Extended and Cyrillic letters (the bundled font).',
  ],
  'pdf-protect': [
    'Uses AES-256, which readers older than about 2010 cannot open.',
    'Permission restrictions (printing, copying, editing) are honored by compliant readers only.',
  ],
  'pdf-unlock': [
    'Requires the password. There is no password recovery or cracking.',
    'When the author restricted changes, removing protection requires the permissions (owner) password.',
  ],
  'pdf-info': [
    'Signatures are detected, not validated: certificates are not checked.',
    'Properties are shown as stored in the file; they do not prove who made it.',
  ],
  'image-convert': [
    'Writes JPEG, PNG, WebP and AVIF. HEIC, GIF and BMP are read only.',
    'Animated images keep only the first frame, after confirmation.',
    'Results are 8-bit sRGB. Metadata and color profiles are not carried over; EXIF orientation is applied to the pixels.',
  ],
  'image-compress': [
    'PNG compression is lossless and saves less than WebP or AVIF.',
    'Results are 8-bit sRGB without metadata. When that is not smaller, the original is offered unchanged, metadata included.',
  ],
  'image-resize': [
    'Images are not enlarged unless allowed.',
    'Results are 8-bit sRGB without metadata.',
  ],
  'image-edit': ['Rotation is in 90° steps; there is no free rotation or straightening.'],
  'image-metadata': [
    'JPEG, PNG and WebP are cleaned without re-encoding. HEIC and AVIF need conversion, which drops all metadata.',
    'What the picture itself shows (faces, signs, screens, reflections) is not changed.',
    'Watermarks or hidden data in the pixels are not detected.',
  ],
  ocr: [
    'Serbian Latin, Serbian Cyrillic and English. Handwriting is not supported.',
    'Columns and tables come out as plain lines of text; no searchable PDF is produced.',
    'Accuracy depends on the scan: blurred, skewed or low-resolution pages give more errors.',
  ],
  'zip-create': ['No password protection.', 'Empty folders are not included.'],
  'archive-open': [
    'Reads ZIP (stored and deflate), TAR, GZIP and TAR.GZ. RAR, 7z, bzip2, xz and encrypted ZIP entries are not supported.',
    'Links and unsafe paths are listed but never extracted. This is not a malware scan.',
  ],
  'data-convert': [
    'Formulas are not calculated; their last saved values are used.',
    'Formatting, charts, macros and comments are lost. CSV and JSON hold one sheet.',
    'Password-protected XLSX and legacy XLS files are not supported.',
  ],
  'web-images': [
    'Images are never enlarged.',
    'Animated images keep only the first frame, after confirmation.',
  ],
  'web-favicon': [
    'SVG files are drawn without scripts or external resources; anything that needs them is lost.',
    'Animated images give still icons from the first frame, after confirmation.',
  ],
  'web-og-image': [
    'The HTML needs the absolute address where you will publish the image.',
    'Animated images give a still image from the first frame, after confirmation.',
  ],
  'audio-convert': [
    'Available output formats depend on the browser: MP3 and FLAC encoders are bundled, Opus uses the browser encoder, AAC uses the browser encoder or a bundled one.',
    'DRM-protected files cannot be read.',
  ],
  'video-convert': [
    'Needs WebCodecs. Speed and codecs depend on the browser and the graphics hardware.',
    'Only audio and video tracks are converted; subtitles are dropped.',
    'The result is held in memory, so very long videos can exceed what a browser tab may use.',
  ],
};
