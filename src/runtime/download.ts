/** Object URLs are created on demand and revoked shortly after the click starts the download. */
export function downloadBlob(blob: Blob, name: string): void {
  // Note: Firefox's default action for WebP is "Open in Firefox", so a WebP result opens in a tab
  // instead of downloading. That is a browser setting the page cannot override.
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * Asks for a folder to write into (Chromium's File System Access API). Call it straight from the
 * click handler, before any slow work: browsers show the picker only during a user gesture.
 */
export function pickDirectory(): Promise<FileSystemDirectoryHandle> {
  const w = window as unknown as {
    showDirectoryPicker(o: object): Promise<FileSystemDirectoryHandle>;
  };
  return w.showDirectoryPicker({ mode: 'readwrite' });
}

/**
 * Writes files into a picked folder. Paths are the already-sanitised relative paths from the
 * archive code; folders are created as needed.
 */
export async function writeToDirectory(
  root: FileSystemDirectoryHandle,
  files: { path: string; data: Blob }[],
): Promise<number> {
  let written = 0;
  for (const f of files) {
    const parts = f.path.split('/').filter((p) => p && p !== '.' && p !== '..');
    const name = parts.pop();
    if (!name) continue;
    let dir = root;
    for (const p of parts) dir = await dir.getDirectoryHandle(p, { create: true });
    const handle = await dir.getFileHandle(name, { create: true });
    const w = await handle.createWritable();
    await w.write(f.data);
    await w.close();
    written++;
  }
  return written;
}
