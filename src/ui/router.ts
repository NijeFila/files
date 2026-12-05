import { useEffect, useState } from 'preact/hooks';

export interface Route {
  page: 'home' | 'tool' | 'about' | 'formats';
  toolId?: string;
  /** Embedded mode hides navigation; see docs/integration.md. */
  embed: boolean;
}

export function parseRoute(hash = location.hash): Route {
  const [path = '', query = ''] = hash.replace(/^#/, '').split('?');
  const params = new URLSearchParams(query);
  const embed = params.get('embed') === '1';
  const parts = path.split('/').filter(Boolean);
  if (parts[0] === 't' && parts[1]) return { page: 'tool', toolId: parts[1], embed };
  if (parts[0] === 'about') return { page: 'about', embed };
  if (parts[0] === 'formats') return { page: 'formats', embed };
  return { page: 'home', embed };
}

export function useRoute(): Route {
  const [route, setRoute] = useState(parseRoute);
  useEffect(() => {
    const on = () => setRoute(parseRoute());
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return route;
}

/** Files chosen on the home page travel to the tool in memory only. */
let handoff: File[] = [];
export function handOff(files: File[]): void {
  handoff = files;
}
export function takeHandoff(): File[] {
  const f = handoff;
  handoff = [];
  return f;
}
