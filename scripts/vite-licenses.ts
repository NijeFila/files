import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import type { Plugin } from 'vite';

interface Pkg {
  name: string;
  version: string;
  license: string;
  repository: string;
  texts: string[];
}

const LICENSE_FILE = /^(licen[cs]e|copying|notice)/i;

function readTexts(dir: string): string[] {
  const texts: string[] = [];
  for (const f of readdirSync(dir).sort()) {
    const full = join(dir, f);
    if (LICENSE_FILE.test(f) && statSync(full).isFile())
      texts.push(`--- ${f} ---\n${readFileSync(full, 'utf8').trim()}`);
  }
  // Some packages ship the licenses of what they compiled in a licenses/ folder (Mediabunny's
  // LAME, libFLAC and FFmpeg encoders).
  const sub = join(dir, 'licenses');
  if (existsSync(sub)) {
    for (const lib of readdirSync(sub).sort()) {
      for (const f of readdirSync(join(sub, lib)).sort())
        texts.push(
          `--- licenses/${lib}/${f} ---\n${readFileSync(join(sub, lib, f), 'utf8').trim()}`,
        );
    }
  }
  return texts;
}

function packageOf(id: string): string | null {
  const clean = id.replace(/^\0/, '').split('?')[0]!.split(sep).join('/');
  const i = clean.lastIndexOf('/node_modules/');
  if (i < 0) return null;
  const rest = clean.slice(i + '/node_modules/'.length).split('/');
  const name = rest[0]!.startsWith('@') ? `${rest[0]}/${rest[1]}` : rest[0]!;
  return clean.slice(0, i) + '/node_modules/' + name;
}

/**
 * Collects every npm package that ends up in the build (the page and every worker) and writes
 * their license texts to THIRD_PARTY_LICENSES.txt. One shared registry serves the main build and
 * the worker builds, which finish first.
 */
export function licenses(): { main: Plugin; worker: () => Plugin } {
  const found = new Map<string, Pkg>();
  const collect = (ids: Iterable<string>) => {
    for (const id of ids) {
      const dir = packageOf(id);
      if (!dir || found.has(dir) || !existsSync(join(dir, 'package.json'))) continue;
      const meta = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
        name: string;
        version: string;
        license?: string;
        repository?: string | { url?: string };
      };
      const repo =
        typeof meta.repository === 'string' ? meta.repository : (meta.repository?.url ?? '');
      found.set(dir, {
        name: meta.name,
        version: meta.version,
        license: meta.license ?? 'see text',
        repository: repo,
        texts: readTexts(dir),
      });
    }
  };
  const worker = (): Plugin => ({
    name: 'files-licenses-worker',
    generateBundle() {
      collect(this.getModuleIds());
    },
  });
  const main: Plugin = {
    name: 'files-licenses',
    apply: 'build',
    generateBundle() {
      collect(this.getModuleIds());
      const list = [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
      const body = [
        'Files bundles the following open-source packages. Their license texts follow.',
        'Runtime data copied unchanged into vendor/ carries its own license files next to it.',
        '',
        ...list.map((p) => `${p.name} ${p.version} (${p.license}) ${p.repository}`.trim()),
        '',
        ...list.map((p) =>
          [
            `==== ${p.name} ${p.version} ====`,
            p.texts.length
              ? p.texts.join('\n\n')
              : `License: ${p.license} (no license file in the package)`,
            '',
          ].join('\n'),
        ),
      ].join('\n');
      this.emitFile({ type: 'asset', fileName: 'THIRD_PARTY_LICENSES.txt', source: body });
    },
  };
  return { main, worker };
}
