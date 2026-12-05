import { useEffect, useState } from 'preact/hooks';
import { en, type Message, type MessageKey } from './en';
import { sr } from './sr';

export type Lang = 'en' | 'sr';
export type { MessageKey };

const tables: Record<Lang, Record<MessageKey, Message>> = { en, sr };
const STORAGE_KEY = 'files.lang';
const listeners = new Set<() => void>();

function initialLang(): Lang {
  const fromUrl = /[?&]lang=(en|sr)\b/.exec(location.hash)?.[1] as Lang | undefined;
  if (fromUrl) return fromUrl;
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'en' || saved === 'sr') return saved;
  } catch {
    // storage can be blocked (private mode, embedded iframes)
  }
  // Serbian for Serbian and the closely related languages a Serbian UI serves well.
  return navigator.languages.some((l) => /^(sr|hr|bs|cnr|me)\b/i.test(l)) ? 'sr' : 'en';
}

let lang: Lang = typeof location === 'undefined' ? 'en' : initialLang();

export function getLang(): Lang {
  return lang;
}

export function setLang(next: Lang): void {
  lang = next;
  document.documentElement.lang = next === 'sr' ? 'sr-Latn' : 'en';
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // not persisted; still switches for this visit
  }
  for (const l of listeners) l();
}

export type Params = Record<string, string | number>;

function fill(s: string, params: Params): string {
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m));
}

/** Translates a key; a Plural picks its form from params.n. */
export function t(key: MessageKey, params: Params = {}): string {
  const msg = tables[lang][key] ?? en[key];
  if (typeof msg === 'string') return fill(msg, params);
  const n = Number(params.n ?? 0);
  const form = new Intl.PluralRules(lang === 'sr' ? 'sr-Latn' : 'en').select(n) as
    'one' | 'few' | 'other';
  return fill(msg[form] ?? msg.other, params);
}

export function locale(): string {
  return lang === 'sr' ? 'sr-Latn-RS' : 'en-GB';
}

/** Re-renders the calling component when the language changes. */
export function useLang(): Lang {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((x) => x + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  return lang;
}

export function tables_(): Record<Lang, Record<MessageKey, Message>> {
  return tables;
}
