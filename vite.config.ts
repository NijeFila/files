import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import { licenses } from './scripts/vite-licenses.ts';
import { CSP } from './src/csp.ts';

// The production page carries its own CSP so that hosts which cannot set headers (GitHub Pages,
// a folder on a USB stick served by any static server) still get it. Dev skips it because Vite's
// HMR client needs a websocket.
function contentSecurityPolicy(): Plugin {
  return {
    name: 'files-csp',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace(
        '<meta charset="utf-8" />',
        `<meta charset="utf-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`,
      );
    },
  };
}

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string;
};

const thirdParty = licenses();

export default defineConfig({
  base: './',
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  plugins: [contentSecurityPolicy(), thirdParty.main],
  oxc: {
    jsx: { runtime: 'automatic', importSource: 'preact' },
  },
  worker: { format: 'es', plugins: () => [thirdParty.worker()] },
  optimizeDeps: {
    // These packages locate their .wasm files relative to import.meta.url; pre-bundling would
    // move the JS away from the binaries.
    exclude: [
      '@jsquash/avif',
      '@jsquash/jpeg',
      '@jsquash/png',
      '@jsquash/oxipng',
      '@jsquash/resize',
      '@jsquash/webp',
    ],
  },
  build: {
    target: 'es2022',
    modulePreload: { polyfill: false },
    reportCompressedSize: false,
    sourcemap: false,
    chunkSizeWarningLimit: 1500,
  },
  server: { port: 5190, strictPort: true },
  preview: { port: 5191, strictPort: true },
});
