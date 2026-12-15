/** Binary units, as Windows and most file managers show them; exact bytes go in the title. */
export function formatBytes(n: number, locale = 'en'): string {
  if (!Number.isFinite(n)) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let v = n;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  const digits = u === 0 || v >= 100 ? 0 : v >= 10 ? 1 : 2;
  return `${v.toLocaleString(locale, { maximumFractionDigits: digits, minimumFractionDigits: 0 })} ${units[u]}`;
}

/** "m:ss", or "h:mm:ss" from an hour up; rounded to whole seconds first, so never "0:60". */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** Whether `bytes` is at most `mb` megabytes, in the binary units formatBytes shows. */
export function withinMegabytes(bytes: number, mb: number): boolean {
  return bytes <= mb * 1024 * 1024;
}

/** Signed change from `before` to `after` in percent; negative means smaller. */
export function percentChange(before: number, after: number): number {
  if (before <= 0) return 0;
  return ((after - before) / before) * 100;
}

export function baseName(name: string): string {
  const slash = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'));
  const file = name.slice(slash + 1);
  const dot = file.lastIndexOf('.');
  return dot > 0 ? file.slice(0, dot) : file;
}

export function withExtension(name: string, ext: string): string {
  return `${baseName(name) || 'file'}.${ext}`;
}

/** Makes a name unique within `taken` (case-insensitive, as on Windows and macOS). */
export function uniqueName(name: string, taken: Set<string>): string {
  const key = (s: string) => s.toLowerCase();
  if (!taken.has(key(name))) {
    taken.add(key(name));
    return name;
  }
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let i = 2; ; i++) {
    const candidate = `${stem} (${i})${ext}`;
    if (!taken.has(key(candidate))) {
      taken.add(key(candidate));
      return candidate;
    }
  }
}
