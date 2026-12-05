// One policy for the built page (meta tag), the self-hosting docs and the e2e check.
// 'wasm-unsafe-eval' lets WebAssembly compile; it does not allow eval() of JavaScript.
// connect-src 'self' is needed to fetch the app's own WASM modules and OCR language data.
export const CSP = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  "connect-src 'self' blob: data:",
  "img-src 'self' blob: data:",
  "media-src 'self' blob:",
  "style-src 'self'",
  "font-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');
