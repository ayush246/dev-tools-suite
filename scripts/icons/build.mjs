/**
 * Makes src/fonts/icons.woff2: Material Symbols with only the icons this app uses.
 * The full font is about 580 KB and holds thousands of icons, so this is the biggest single saving on a
 * first visit. Runs before "npm start" and "npm run build"; use "npm run icons" after adding a new icon
 * while the dev server is running.
 *
 * Icons are found by trying every word in the source against the font. A plain word that happens to be
 * an icon name ("list") is kept too: a few spare icons cost little, a missing one shows up as text.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as fontkit from 'fontkit';
import subsetFont from 'subset-font';

const root = fileURLToPath(new URL('../../', import.meta.url));
const FONT = join(root, 'node_modules/@material-symbols/font-400/material-symbols-rounded.woff2');
const OUT = join(root, 'src/fonts/icons.woff2'), LIST = join(root, 'src/fonts/icons.txt');

const files = dir => readdirSync(dir).flatMap(n => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? files(p) : /\.(ts|html)$/.test(n) && !/\.spec\.ts$/.test(n) ? [p] : [];
});
const words = new Set();
for (const f of files(join(root, 'src/app'))) for (const m of readFileSync(f, 'utf8').matchAll(/(?<![\w-])[a-z][a-z0-9_]*(?![\w-])/g)) words.add(m[0]);

const source = readFileSync(FONT);
const stamp = createHash('sha256').update(source).update([...words].sort().join(' ')).digest('hex').slice(0, 16);
if (existsSync(OUT) && existsSync(LIST) && readFileSync(LIST, 'utf8').startsWith(`# ${stamp}`)) { console.log('Icons are up to date.'); process.exit(0); }

const font = fontkit.create(source);
const pointOf = new Map();
for (const c of font.characterSet) { const id = font.glyphForCodePoint(c).id; if (c >= 0xe000) pointOf.set(id, c); }
const icons = new Map();
for (const w of words) {
  if (w.length < 2) continue;
  const g = font.layout(w).glyphs;
  if (g.length === 1 && pointOf.has(g[0].id)) icons.set(w, pointOf.get(g[0].id));
}

// Letters are needed to spell the names. Without "closure", only the names of kept icons still turn into pictures.
const text = 'abcdefghijklmnopqrstuvwxyz0123456789_ ' + String.fromCodePoint(...icons.values());
const out = await subsetFont(source, text, { targetFormat: 'woff2', noLayoutClosure: true });

const check = fontkit.create(out), broken = [...icons.keys()].filter(w => check.layout(w).glyphs.length !== 1);
if (broken.length) { console.error('These icons were lost while making the font: ' + broken.join(', ')); process.exit(1); }
mkdirSync(join(root, 'src/fonts'), { recursive: true });
writeFileSync(OUT, out);
writeFileSync(LIST, `# ${stamp}\n# Made by scripts/icons/build.mjs. Do not edit.\n${[...icons.keys()].sort().join('\n')}\n`);
console.log(`${icons.size} icons, ${Math.round(out.length / 1024)} KB instead of ${Math.round(source.length / 1024)} KB.`);
