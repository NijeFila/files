export type Cell = string | number | boolean | null;

export interface Table {
  columns: string[];
  rows: Cell[][];
  /** Notes for the user: formulas without cached values, values kept as text, and so on. */
  notes: string[];
}

export type Encoding =
  | 'utf-8'
  | 'utf-16le'
  | 'utf-16be'
  | 'windows-1250'
  | 'windows-1251'
  | 'windows-1252'
  | 'iso-8859-2';
export const ENCODINGS: Encoding[] = [
  'utf-8',
  'windows-1250',
  'windows-1251',
  'iso-8859-2',
  'windows-1252',
  'utf-16le',
  'utf-16be',
];

const CYRILLIC = /[Ѐ-ӿ]/g;
const LATIN_EXT = /[čćžšđČĆŽŠĐ]/g;
const WESTERN = /[àâäçéèêëîïôöùûüÿñßÀÂÄÇÉÈÊËÎÏÔÖÙÛÜŸÑ]/g;

/** Picks an encoding: BOM, then strict UTF-8, then the legacy code page whose letters fit best. */
export function detectEncoding(bytes: Uint8Array): { encoding: Encoding; bom: number } {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf)
    return { encoding: 'utf-8', bom: 3 };
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { encoding: 'utf-16le', bom: 2 };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { encoding: 'utf-16be', bom: 2 };
  const sample = bytes.subarray(0, 256 * 1024);
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(
      sample.length < bytes.length ? sample.subarray(0, lastUtf8Boundary(sample)) : sample,
    );
    return { encoding: 'utf-8', bom: 0 };
  } catch {
    // fall through to legacy code pages
  }
  // Cyrillic text in Windows-1251 is mostly high bytes; Latin text with a few accents is not.
  let high = 0;
  let asciiLetters = 0;
  for (const b of sample) {
    if (b >= 0xc0) high++;
    else if ((b >= 0x41 && b <= 0x5a) || (b >= 0x61 && b <= 0x7a)) asciiLetters++;
  }
  if (
    high > 0 &&
    high / (high + asciiLetters) > 0.4 &&
    (new TextDecoder('windows-1251').decode(sample).match(CYRILLIC) ?? []).length >= high * 0.9
  )
    return { encoding: 'windows-1251', bom: 0 };
  const score = (enc: Encoding, re: RegExp) =>
    (new TextDecoder(enc).decode(sample).match(re) ?? []).length;
  const candidates: [Encoding, number][] = [
    ['windows-1250', score('windows-1250', LATIN_EXT)],
    ['iso-8859-2', score('iso-8859-2', LATIN_EXT) - 0.5],
    ['windows-1252', score('windows-1252', WESTERN) - 1],
  ];
  candidates.sort((a, b) => b[1] - a[1]);
  return { encoding: candidates[0]![0], bom: 0 };
}

/** Avoids cutting a multi-byte UTF-8 sequence when only a sample is checked. */
function lastUtf8Boundary(b: Uint8Array): number {
  let i = b.length;
  for (let k = 0; k < 4 && i > 0; k++) {
    const c = b[i - 1]!;
    if ((c & 0xc0) === 0x80) i--;
    else {
      if (c >= 0xc0) i--;
      break;
    }
  }
  return i;
}

export function decodeText(
  bytes: Uint8Array,
  encoding?: Encoding,
): { text: string; encoding: Encoding } {
  const detected = detectEncoding(bytes);
  const enc = encoding ?? detected.encoding;
  const skip = enc === detected.encoding ? detected.bom : 0;
  return { text: new TextDecoder(enc).decode(bytes.subarray(skip)), encoding: enc };
}

const NUMBER = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/;

/**
 * A string becomes a number only if the number prints back identically: "007", "1.50",
 * "+381601234567" and 20-digit identifiers stay text, so nothing is lost on the way.
 */
export function typedValue(s: string): Cell {
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (NUMBER.test(s)) {
    const n = Number(s);
    if (Number.isFinite(n) && String(n) === s) return n;
  }
  return s;
}

export function cellText(c: Cell): string {
  if (c === null) return '';
  return typeof c === 'string' ? c : String(c);
}

/** Formula injection guard (OWASP): text that a spreadsheet would run as a formula gets a leading '. */
const FORMULA_START = /^[=+\-@\t\r＝＋－＠]/;
const PLAIN_NUMBER = /^[+-]?\d+([.,]\d+)?$/;

export function guardFormula(c: Cell): string {
  const s = cellText(c);
  if (typeof c !== 'string') return s;
  return FORMULA_START.test(s) && !PLAIN_NUMBER.test(s) ? `'${s}` : s;
}

/** Makes header names unique and non-empty: duplicate "Iznos" becomes "Iznos_2". */
export function uniqueColumns(names: string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((raw, i) => {
    const base = raw.trim() || `column_${i + 1}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base}_${n}`;
  });
}
