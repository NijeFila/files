# Integration

How to run Files as part of another site: deploying it, listing its tools from the registry, embedding single tools, language, look, and what the host page can and cannot see.

## Deploy it as its own site

Files is a static build. Deploy `dist/` (or the release ZIP) to its own origin, for example `files.example.com`, following [self-hosting](self-hosting.md). A separate origin matters for privacy: the browser then keeps the embedding site's scripts out of the Files page, so nothing on the host can read the files a visitor opens.

Serving Files from a path on the same origin as the rest of a site (`example.com/files/`) also works, but then any script on that origin can reach into it. Use a separate origin unless you control every script on yours.

## The tool registry

Every build contains `tools.json`, generated from `src/registry` (the same source as the app's menus and the docs). It lists categories and tools:

```json
{
  "name": "Files",
  "version": "1.0.0",
  "routes": {
    "tool": "#/t/{id}",
    "embed": "#/t/{id}?embed=1",
    "language": "?lang=en|sr (inside the hash)"
  },
  "categories": [{ "id": "pdf", "name": { "en": "PDF", "sr": "PDF" } }],
  "tools": [
    {
      "id": "pdf-merge",
      "category": "pdf",
      "workflow": false,
      "name": { "en": "Merge PDFs", "sr": "Spajanje PDF-ova" },
      "description": { "en": "Combine several PDFs into one, in the order you choose.", "sr": "…" },
      "inputs": [{ "format": "pdf", "mime": "application/pdf", "extensions": ["pdf"] }],
      "outputs": [{ "format": "pdf", "mime": "application/pdf", "extensions": ["pdf"] }],
      "multiple": true,
      "engines": ["qpdf", "pdf.js"],
      "requires": ["wasm", "moduleWorkers"],
      "limitations": ["Bookmarks and document properties come from the first file.", "…"],
      "route": "#/t/pdf-merge"
    }
  ]
}
```

| Field                 | Meaning                                                                                                                                                                                                                     |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                  | Stable identifier. It is also the route: `#/t/<id>`. Ids do not change within a major version.                                                                                                                              |
| `category`            | `workflow`, `pdf`, `image`, `ocr`, `archive`, `data`, `web` or `media`.                                                                                                                                                     |
| `workflow`            | Goal-oriented tool that combines several steps (also shown under Tasks).                                                                                                                                                    |
| `name`, `description` | Display text in English and Serbian.                                                                                                                                                                                        |
| `inputs`, `outputs`   | Formats with MIME types and extensions. A format is listed only if the tool really handles it.                                                                                                                              |
| `multiple`            | Accepts several files at once.                                                                                                                                                                                              |
| `engines`             | Libraries that do the work.                                                                                                                                                                                                 |
| `requires`            | Browser features the tool needs: `wasm`, `moduleWorkers`, `offscreenCanvas`, `webCodecsAudio`, `webCodecsVideo`. The app checks them at run time; an integrator can check them up front to hide tools a browser cannot run. |
| `limitations`         | What the tool does not do, in English, suitable for showing next to the tool.                                                                                                                                               |

A human-readable version is in [tools.md](tools.md), and the format matrix in [formats.md](formats.md).

## Linking to a tool

```
https://files.example.com/#/t/image-compress
https://files.example.com/#/t/image-compress?lang=sr
```

Without `?lang`, the app uses the visitor's earlier choice, then the browser language (Serbian for `sr`, `hr`, `bs`, `cnr` and `me`, English otherwise).

## Embedding a tool

Add `embed=1` to show only the tool, without the header and menu:

```html
<iframe
  src="https://files.example.com/#/t/pdf-merge?embed=1&lang=sr"
  title="Spajanje PDF-ova"
  style="width: 100%; height: 640px; border: 0"
  allow="clipboard-write"
></iframe>
```

- **Files stay in the frame.** The visitor chooses files inside the iframe, and results download from it. Files has no API for passing files in or out: there is no message channel a host could use to receive file contents, names or extracted text.
- **Height.** In embed mode the page posts its content height to the parent whenever it changes, as `{ type: 'files:height', height: <pixels> }`. That message carries nothing else. To let the frame grow:

  ```js
  const frame = document.querySelector('iframe');
  addEventListener('message', (e) => {
    if (e.origin !== 'https://files.example.com' || e.data?.type !== 'files:height') return;
    frame.style.height = `${e.data.height}px`;
  });
  ```

- **`allow="clipboard-write"`** lets the "Copy" button in text recognition work inside the frame.
- **Sandboxing.** If you add a `sandbox` attribute, include `allow-scripts allow-same-origin allow-downloads`. Without `allow-same-origin` the frame has no origin of its own and cannot load its workers; without `allow-downloads` results cannot be saved.
- **`frame-ancestors`.** If the Files host sends a CSP header, list the embedding site in `frame-ancestors`, otherwise the browser refuses to show the frame.
- **Cross-origin isolation.** If the Files host sends `Cross-Origin-Embedder-Policy: require-corp`, the embedding page must be cross-origin isolated too, or leave those headers off.

## Localization

The interface is in English and Serbian (Latin script). Strings live in `src/i18n/en.ts` and `src/i18n/sr.ts`; the Serbian table must have every English key with the same placeholders, and a unit test enforces it. Plurals use `Intl.PluralRules` with the forms `one`, `few` and `other`.

To add a language: copy `sr.ts`, translate it, add it to `tables` in `src/i18n/index.ts` and to the `Lang` type, map its browser language codes in `initialLang`, and add a test for its plural forms. Tool names and descriptions in `tools.json` come from the same tables.

## Look

Colors, radii and fonts are CSS custom properties at the top of `src/styles.css`, with a light and a dark set (the app follows the system setting):

```css
:root {
  --bg: #f6f5f1; /* page */
  --surface: #ffffff; /* panels, inputs */
  --ink: #1b1b18; /* text */
  --accent: #1d5b45; /* links, primary buttons, focus */
  --radius: 8px;
  --font: system-ui, …;
}
```

Change them and rebuild. Keep text contrast at 4.5 : 1 or more; the accessibility tests (axe) check it in CI. The app uses the system font stack and loads no web fonts.

## Offline and caching

The service worker (`sw.js`) caches the app's own files per release and deletes old caches on update. "Make all tools available offline" on the Privacy and limits page downloads every engine and language model (about 38 MB). Hosts should serve `assets/` as immutable and everything else with revalidation; see [self-hosting](self-hosting.md#caching).

## Browser support and limits

Tools check their own requirements and show a notice instead of failing. Size limits protect the tab from running out of memory. Both are described in [limitations](limitations.md).

## Privacy guarantees an integrator can rely on

- No request carries file contents, names or derived data; the CSP's `connect-src 'self'` enforces it.
- No analytics or third-party code is included. An integrator who adds some to the Files page itself takes on the responsibility of keeping file data out of it; adding it only to the embedding page cannot reach into a cross-origin frame.
- Nothing about the files is stored after the tab closes.

Details: [privacy](privacy.md).
