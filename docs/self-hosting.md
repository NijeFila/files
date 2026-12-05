# Self-hosting

The release is a folder of static files. Any web server that can serve files over HTTPS (or on `localhost`) can host it. There is nothing to configure in the app itself.

## Get the files

Either download `files-<version>.zip` from the [latest release](https://github.com/NijeFila/files/releases/latest) and check it:

```sh
sha256sum -c SHA256SUMS
unzip files-1.0.0.zip        # creates files-1.0.0/
```

or build from source (Node 22+, pnpm 9):

```sh
git clone https://github.com/NijeFila/files.git
cd files
pnpm install --frozen-lockfile
pnpm build          # output in dist/
```

Serve the folder at the root of a domain or in any subdirectory; all paths are relative.

## Requirements for the server

| Requirement                                   | Why                                                                                                                                 |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| HTTPS, or `http://localhost`                  | Service workers (offline use) and some browser APIs only work in a secure context. A copy opened as `file://` does not work at all. |
| `.wasm` served as `application/wasm`          | Lets browsers compile WebAssembly while it downloads. Most servers already do this.                                                 |
| `.mjs` served as `text/javascript`            | The PDF.js worker is an `.mjs` file. Browsers refuse to run a module script with another type.                                      |
| `.webmanifest` as `application/manifest+json` | For installing the app; harmless if missing.                                                                                        |

No rewrites are needed: routes are in the URL hash (`#/t/pdf-merge`).

## Recommended headers

The page already carries its Content Security Policy in a `<meta>` tag. Sending it as a header as well adds `frame-ancestors`, which a `<meta>` tag cannot set:

```
Content-Security-Policy: default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' blob: data:; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self'; font-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()
```

Change `frame-ancestors 'self'` to the sites that may embed Files in an iframe (see [integration](integration.md)). Do not loosen `connect-src`: it is what keeps file data on the device.

### Optional: faster AVIF

With cross-origin isolation, the AVIF encoder uses several threads. In our measurement a 2400 × 1600 photo took 1.9 s instead of 4.3 s. Everything the app loads is same-origin, so these headers do not break anything in Files itself:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

They do affect embedding: a page that embeds Files in an iframe then needs matching headers too.

## Caching

Files under `assets/` have content hashes in their names and never change: cache them for a year (`Cache-Control: public, max-age=31536000, immutable`). Everything else (`index.html`, `sw.js`, `offline.json`, `tools.json`, `manifest.webmanifest`, `vendor/`) should be revalidated (`Cache-Control: no-cache`), so a new release is picked up. The service worker caches by release, and old caches are deleted when a new version activates.

## Examples

### Caddy

```
files.example.com {
	root * /srv/files
	file_server
	encode zstd gzip
	header {
		Content-Security-Policy "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' blob: data:; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self'; font-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'"
		X-Content-Type-Options nosniff
		Referrer-Policy no-referrer
		Cache-Control "no-cache"
	}
	@hashed path /assets/*
	header @hashed Cache-Control "public, max-age=31536000, immutable"
}
```

Caddy serves `.wasm` and `.mjs` with the right types.

### nginx

```nginx
server {
    listen 443 ssl;
    server_name files.example.com;
    root /srv/files;

    types {
        application/wasm wasm;
        text/javascript js mjs;
        application/manifest+json webmanifest;
    }
    include mime.types;

    add_header Content-Security-Policy "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' blob: data:; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self'; font-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'" always;
    add_header X-Content-Type-Options nosniff always;
    add_header Referrer-Policy no-referrer always;

    location /assets/ {
        add_header Cache-Control "public, max-age=31536000, immutable";
    }
    location / {
        add_header Cache-Control "no-cache";
    }
}
```

`add_header` inside a `location` replaces the ones from `server`, so repeat the security headers there if your nginx version does not inherit them, or move them into an `include` file.

### Apache

```apache
AddType application/wasm .wasm
AddType text/javascript .mjs
AddType application/manifest+json .webmanifest

Header always set Content-Security-Policy "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' blob: data:; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self'; font-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'"
Header always set X-Content-Type-Options nosniff
Header always set Referrer-Policy no-referrer

<Directory "/srv/files/assets">
    Header set Cache-Control "public, max-age=31536000, immutable"
</Directory>
```

### GitHub Pages and other static hosts

Upload the folder. Hosts that cannot set headers still get the CSP from the `<meta>` tag; `frame-ancestors` is then not enforced.

### Quick local test

```sh
npx vite preview --port 5191        # from a source checkout, after pnpm build
# or, from any folder of built files (Python 3.13 serves .mjs and .wasm with the right types):
python3 -m http.server 8080
```

## Checking a copy

Open the browser's network panel, use a few tools, and check that every request goes to your own domain. The test suite does the same automatically (`e2e/helpers.ts` fails any test that makes a request to another origin).
