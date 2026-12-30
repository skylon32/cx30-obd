// Upisuje popis datoteka i oznaku verzije u sw.js. Pokreni prije objave: node tools/build-sw.mjs
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';

const root = new URL('../', import.meta.url);
const list = (dir, re) => readdirSync(new URL(dir, root)).filter(f => re.test(f)).sort().map(f => dir + f);
const files = ['index.html', 'styles.css', 'manifest.webmanifest', ...list('js/', /\.js$/), ...list('js/views/', /\.js$/), ...list('fonts/', /\.woff2$/), ...list('icons/', /\.png$/)];
const hash = createHash('sha256');
const sums = {};
for (const f of files) {
  const body = readFileSync(new URL(f, root));
  hash.update(f).update(body);
  sums[f] = createHash('sha256').update(body).digest('hex').slice(0, 12);
}
sums['./'] = sums['index.html'];
const old = readFileSync(new URL('sw.js', root), 'utf8');
const next = old.replace(/const VERSION = .*;/, `const VERSION = 'cx30-${hash.digest('hex').slice(0, 12)}';`)
  .replace(/const FILES = \{[^}]*\};/, `const FILES = ${JSON.stringify(sums, null, 2)};`);
if (process.argv.includes('--check')) process.exit(old === next ? 0 : 1);
writeFileSync(new URL('sw.js', root), next);
