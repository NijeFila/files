import { render } from 'preact';
import { liveWorkers, setIdleTimeout } from './runtime/pool';
import { App } from './ui/app';
import './styles.css';

render(<App />, document.getElementById('app')!);

// Read-only hooks for the browser tests (worker cleanup); they expose no file data.
Object.assign(window, { __files: { liveWorkers, setIdleTimeout } });

// The service worker only caches this app's own files for offline use; it never sees file
// contents, which are read from disk by the page and never fetched.
if (
  import.meta.env.PROD &&
  'serviceWorker' in navigator &&
  (location.protocol === 'https:' ||
    location.hostname === 'localhost' ||
    location.hostname === '127.0.0.1')
) {
  addEventListener(
    'load',
    () => void navigator.serviceWorker.register('./sw.js').catch(() => undefined),
  );
}
