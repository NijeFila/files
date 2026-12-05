export type UnsafeReason = 'absolute' | 'drive' | 'traversal' | 'control' | 'empty';

export interface SafePath {
  /** Normalised relative path with forward slashes, or null when the entry must not be written. */
  path: string | null;
  reason?: UnsafeReason;
  /** Characters or names were changed to be valid on Windows, macOS and Linux. */
  renamed: boolean;
}

const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;

function cleanSegment(s: string): string {
  let out = s.replace(/[<>:"|?*]/g, '_').replace(/[. ]+$/, '');
  if (out === '') out = '_';
  if (RESERVED.test(out)) out = `_${out}`;
  return out.slice(0, 200);
}

/**
 * Turns an archive member name into a path that stays inside the extraction folder.
 * Absolute paths, drive letters and ".." that climb above the root are refused outright rather
 * than silently rewritten, so the user sees which entries were unsafe.
 */
export function safeArchivePath(name: string): SafePath {
  if (/[\x00-\x1f\x7f]/.test(name)) return { path: null, reason: 'control', renamed: false };
  const slashed = name.replace(/\\/g, '/');
  if (/^[a-zA-Z]:/.test(slashed)) return { path: null, reason: 'drive', renamed: false };
  if (slashed.startsWith('/')) return { path: null, reason: 'absolute', renamed: false };
  const stack: string[] = [];
  for (const seg of slashed.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (stack.length === 0) return { path: null, reason: 'traversal', renamed: false };
      stack.pop();
      continue;
    }
    stack.push(seg);
  }
  if (stack.length === 0) return { path: null, reason: 'empty', renamed: false };
  const cleaned = stack.map(cleanSegment);
  return { path: cleaned.join('/'), renamed: cleaned.some((s, i) => s !== stack[i]) };
}

/** Code page 437, which ZIP uses for names without the UTF-8 flag. */
const CP437_HIGH =
  'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ';

export function decodeZipName(raw: Uint8Array, utf8Flag: boolean): string {
  if (utf8Flag) return new TextDecoder('utf-8').decode(raw);
  // Many tools write UTF-8 without setting the flag; accept it when it decodes cleanly.
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(raw);
  } catch {
    let s = '';
    for (const b of raw) s += b < 128 ? String.fromCharCode(b) : CP437_HIGH[b - 128];
    return s;
  }
}
