// Packs dist/ into release/files-<version>.zip with SHA256SUMS. Entries are sorted and carry a
// fixed timestamp, so the same build gives the same archive byte for byte.
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { zipSync } from 'fflate';

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const dist = join(root, 'dist');
const out = join(root, 'release');
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
// ZIP stores local wall-clock time; a local-midnight date gives the same bytes in every timezone.
const mtime = new Date(2026, 0, 1);

const walk = (dir) =>
  readdirSync(dir).flatMap((n) =>
    statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)],
  );
const files = walk(dist)
  .map((f) => relative(dist, f).split(sep).join('/'))
  .sort();
const tree = {};
for (const f of files) {
  // Already-compressed formats are stored; the rest is deflated.
  const level = /\.(wasm|png|jpe?g|webp|avif|gz|zip|ttf)$/i.test(f) ? 0 : 9;
  tree[`files-${version}/${f}`] = [new Uint8Array(readFileSync(join(dist, f))), { level, mtime }];
}
for (const extra of ['LICENSE', 'NOTICE', 'THIRD_PARTY_NOTICES.md', 'README.md']) {
  tree[`files-${version}/${extra}`] = [
    new Uint8Array(readFileSync(join(root, extra))),
    { level: 9, mtime },
  ];
}
rmSync(out, { recursive: true, force: true });
mkdirSync(out);
const name = `files-${version}.zip`;
const zip = zipSync(tree);
writeFileSync(join(out, name), zip);
const sum = createHash('sha256').update(zip).digest('hex');
writeFileSync(join(out, 'SHA256SUMS'), `${sum}  ${name}\n`);
console.log(
  `${name}: ${(zip.length / 1048576).toFixed(1)} MiB, ${files.length} files, sha256 ${sum}`,
);
