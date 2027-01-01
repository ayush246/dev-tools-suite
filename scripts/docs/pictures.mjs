/**
 * Takes the pictures for the guides (/docs): every tool with an example open, in light and dark, and where
 * the number of each step goes. Run it after a tool's screen or a guide's steps have changed:
 *
 *   npm run build && npm run docs:pictures                  all tools
 *   npm run docs:pictures -- json-formatter,ocr             only these
 *   npm run docs:pictures -- all path/to/build              another build than dist/
 *
 * Needs Edge or Chrome. Set BROWSER to its path if it isn't found.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SCENES } from './scenes.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const [only = 'all', build = join(root, 'dist')] = process.argv.slice(2);
const OUT = join(root, 'public/guides'), LIST = join(root, 'src/app/components/docs/pictures.ts'), GUIDE_DIR = join(root, 'src/app/components/docs/guides');
/** Size of the window in CSS pixels, and how much sharper the picture is. */
const WIDTH = 1180, HEIGHT = 900, SCALE = 1.25;

const guides = [];
for (const f of ['json', 'encode', 'text', 'generators', 'debug', 'security', 'productivity', 'time', 'files']) guides.push(...Object.values(await import(pathToFileURL(join(GUIDE_DIR, f + '.ts')).href)).flat());
const queue = guides.filter(g => only === 'all' || only.split(',').includes(g.path.slice(1)));
const saved = existsSync(LIST) ? JSON.parse(readFileSync(LIST, 'utf8').match(/= (\{[^]*\});/)[1]) : {};

// ── A small web server for the build ──
const site = join(build, 'browser'), TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.json': 'application/json', '.webp': 'image/webp' };
if (!existsSync(join(site, 'index.html'))) { console.error(`No build in ${site}. Run "npm run build" first.`); process.exit(1); }
const server = createServer((q, r) => {
  let f = join(site, decodeURIComponent(q.url.split('?')[0]));
  if (!f.startsWith(site) || !existsSync(f) || statSync(f).isDirectory()) f = join(site, 'index.html');
  r.writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'application/octet-stream' }).end(readFileSync(f));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

// ── The browser, driven over its DevTools connection ──
const exe = [process.env.BROWSER, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/microsoft-edge'].find(p => p && existsSync(p));
if (!exe) { console.error('No Edge or Chrome found. Set BROWSER to its path.'); process.exit(1); }
const browser = spawn(exe, ['--headless=new', '--no-first-run', '--lang=en-US', '--hide-scrollbars', '--remote-debugging-port=0', '--user-data-dir=' + mkdtempSync(join(tmpdir(), 'guides-')), 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const address = await new Promise((done, fail) => { let t = ''; browser.stderr.on('data', d => { t += d; const m = /ws:\/\/\S+/.exec(t); if (m) done(m[0]); }); browser.on('exit', () => fail(new Error('The browser closed.'))); });
const ws = new WebSocket(address); await new Promise(r => { ws.onopen = r; });
let id = 0; const waiting = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); waiting.get(m.id)?.(m); waiting.delete(m.id); };
/** Gives up after 30 seconds, so one stuck page can't stop the run. */
const send = (method, params = {}, sessionId) => new Promise(r => { const n = ++id; waiting.set(n, r); setTimeout(() => { if (waiting.delete(n)) r({ error: method + ' took too long' }); }, 30_000).unref(); ws.send(JSON.stringify({ id: n, method, params, sessionId })); });

const { result: { userAgent: agent } } = await send('Browser.getVersion');

/** Helpers that run in the page. */
const IN_PAGE = `(() => {
  const shown = e => { const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1 && e.checkVisibility({ visibilityProperty: true, opacityProperty: true }); };
  const pane = () => [...document.querySelectorAll('.pane')].find(shown) ?? document;
  const words = e => { const c = e.cloneNode(true); c.querySelectorAll('mat-icon, script, style').forEach(x => x.remove()); return c.textContent.replace(/\\s+/g, ' ').trim(); };
  const scopes = () => [document.querySelector('.cdk-overlay-container'), pane()].filter(Boolean);
  const css = s => { const [q, n = 0] = s.split(' >> '); return scopes().flatMap(x => [...x.querySelectorAll(q)]).filter(shown)[+n]; };
  const find = at => {
    if (at.startsWith('css=')) return css(at.slice(4));
    const all = scopes().flatMap(x => [...x.querySelectorAll('*')]).filter(e => shown(e) && e.tagName !== 'MAT-ICON');
    const best = l => l.sort((a, b) => a.getElementsByTagName('*').length - b.getElementsByTagName('*').length)[0];
    const named = all.find(e => e.getAttribute('aria-label') === at || e.getAttribute('placeholder') === at);
    const e = named ?? best(all.filter(e => e.textContent.length < 400 && words(e) === at)) ?? best(all.filter(e => e.textContent.length < 400 && words(e).startsWith(at))) ?? best(all.filter(e => e.textContent.length < 400 && words(e).includes(at)));
    return e?.closest('button, a, label, .mat-mdc-form-field, [role=tab], [role=radio], .mat-button-toggle') ?? e;
  };
  const type = (s, text) => { const e = css(s); if (!e) return false; e.focus(); Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value').set.call(e, text); e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); return true; };
  const picture = async (s, kind) => {
    const c = Object.assign(document.createElement('canvas'), kind === 'photo' ? { width: 1800, height: 1200 } : { width: 1000, height: 760 }), x = c.getContext('2d');
    if (kind === 'photo') {
      const g = x.createLinearGradient(0, 0, 0, 900); g.addColorStop(0, '#f6a966'); g.addColorStop(1, '#f58560'); x.fillStyle = g; x.fillRect(0, 0, 1800, 1200);
      x.fillStyle = '#fff1d0'; x.beginPath(); x.arc(1260, 420, 130, 0, 7); x.fill();
      x.fillStyle = '#7b4b94'; x.beginPath(); x.moveTo(0, 900); x.lineTo(480, 330); x.lineTo(930, 820); x.lineTo(1300, 520); x.lineTo(1800, 900); x.fill(); x.fillStyle = '#2d2a4a'; x.fillRect(0, 880, 1800, 320);
    } else {
      x.fillStyle = '#fff'; x.fillRect(0, 0, 1000, 760); x.fillStyle = '#222'; x.font = '600 44px Georgia'; x.fillText('Sample Store', 70, 110); x.font = '30px Georgia';
      ['Order ORD-24017', '22 December 2026', '', 'Tea set, hand painted     48.50', 'Coffee cup, blue               12.00', 'Total                                   60.50', '', 'Thank you for your order.', 'We hope to see you again soon.'].forEach((t, i) => x.fillText(t, 70, 190 + i * 56));
      x.fillStyle = '#aaa'; x.font = 'italic 17px Georgia'; x.fillText('Rcpt 8O0B-1lI7/S5  qty. Ill0', 560, 130); // hard to read on purpose
    }
    const input = [...pane().querySelectorAll(s)][0], d = new DataTransfer();
    d.items.add(new File([await new Promise(r => c.toBlob(r, kind === 'photo' ? 'image/jpeg' : 'image/png', .95))], kind === 'photo' ? 'mountains.jpg' : 'receipt.png', { type: kind === 'photo' ? 'image/jpeg' : 'image/png' }));
    input.files = d.files; input.dispatchEvent(new Event('change', { bubbles: true })); return true;
  };
  /** Where each step's number goes: on the upper corner of a control or something large, so that its words stay readable, or beside a line of text. In percent of the picture. */
  const marks = list => {
    const p = pane().getBoundingClientRect(), bottom = Math.min(p.bottom, innerHeight), out = [];
    for (const at of list) {
      const e = at && find(at); if (!e) { out.push(at ? 'missing' : null); continue; }
      const r = e.getBoundingClientRect();
      if (r.top > bottom - 12 || r.bottom < p.top || r.left > p.right) { out.push('outside'); continue; }
      const small = r.height < 56, control = small && e.matches('button, a, mat-form-field, [role=radio], [role=tab], mat-button-toggle');
      const x = r.left - (control ? 3 : small ? 19 : 0), y = control ? r.top - 5 : small ? r.top + r.height / 2 : r.top;
      const point = [Math.max(x - p.left, 17), Math.min(Math.max(y - p.top, 17), bottom - p.top - 17)];
      while (out.some(o => Array.isArray(o) && Math.hypot(o[0] - point[0], o[1] - point[1]) < 30)) point[0] += 32;
      out.push(point);
    }
    return { clip: { x: p.left, y: p.top, width: p.width, height: bottom - p.top }, marks: out.map(o => Array.isArray(o) ? [+(o[0] / p.width * 100).toFixed(1), +(o[1] / (bottom - p.top) * 100).toFixed(1)] : o) };
  };
  window.__guide = { find, css, type, picture, marks, text: () => words(pane()) };
})()`;
const HIDE = `app-toast-host, .mat-mdc-tooltip-panel { display: none !important } *, *::before, *::after { caret-color: transparent !important; transition: none !important }`;

const trouble = [];
/** Each tool gets a fresh window: leaving a page with unsaved work would ask a question no one can answer. */
async function take(g) {
  const { result: { targetId } } = await send('Target.createTarget', { url: 'about:blank', newWindow: true }); // a window of its own: tabs in the background aren't drawn
  const { result: { sessionId } } = await send('Target.attachToTarget', { targetId, flatten: true });
  const on = (m, p) => send(m, p, sessionId);
  const run = async code => { const { result } = await on('Runtime.evaluate', { expression: code, returnByValue: true, awaitPromise: true, userGesture: true }); return result?.result?.value; };
  const call = (f, ...a) => run(`__guide.${f}(${a.map(x => JSON.stringify(x)).join(',')})`);
  const until = async (code, tries = 100) => { for (let i = 0; i < tries; i++) { if (await run(code)) return true; await sleep(150); } return false; };
  const settle = async () => { let last, same = 0; for (let i = 0; i < 60 && same < 5; i++) { await sleep(200); const t = await call('text'); same = t === last ? same + 1 : 0; last = t; } };
  await on('Page.enable');
  await on('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: SCALE, mobile: false, screenWidth: 1920, screenHeight: 1080 });
  await on('Emulation.setTimezoneOverride', { timezoneId: 'America/New_York' });
  await on('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await on('Emulation.setUserAgentOverride', { userAgent: agent.replace('Headless', ''), acceptLanguage: 'en-US' });
  await on('Emulation.setFocusEmulationEnabled', { enabled: true });
  await on('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.clear(); localStorage.setItem('app.theme', 'light') } catch {} window.requestIdleCallback = () => 0;` });

  const act = async ([what, where, more]) => {
    if (what === 'type') return call('type', where, more);
    if (what === 'picture') return call('picture', where, more);
    if (what === 'wait') return until(`__guide.text().includes(${JSON.stringify(where)})`, 300);
    if (what === 'gone') return until(`!__guide.text().includes(${JSON.stringify(where)})`, 300);
    if (what === 'pause') { await sleep(where); return true; }
    if (what === 'key') { for (const type of ['keyDown', 'keyUp']) await on('Input.dispatchKeyEvent', { type, key: where, code: where, windowsVirtualKeyCode: 13, text: type === 'keyDown' ? '\r' : undefined }); return true; }
    return run(`(() => { const e = __guide.find(${JSON.stringify(where)}); e?.click(); return !!e })()`);
  };
  const example = `(() => { const l = [...document.querySelectorAll('.pane button, .pane a')].filter(b => b.offsetParent && /^(\\w+ )?(try (it|an?) |try a|sample$|example$|customer orders)/i.test(b.innerText.trim().replace(/\\s+/g, ' '))); l[0]?.click(); return !!l[0] })()`;

  const began = Date.now();
  await on('Page.navigate', { url: base + g.path });
  await until(`document.querySelector('app-tool-header') && document.fonts.status === 'loaded'`);
  await run(IN_PAGE); await run(`document.head.append(Object.assign(document.createElement('style'), { textContent: ${JSON.stringify(HIDE)} }))`);
  await sleep(300);
  if (SCENES[g.path]) for (const s of SCENES[g.path]) { if (!await act(s)) trouble.push(`${g.path}: could not ${s.slice(0, 2).join(' ')}`); await sleep(250); }
  else if (!await run(example)) trouble.push(`${g.path}: no example button, add it to scenes.mjs`);
  await sleep(250); await run(`document.querySelector('.mat-mdc-menu-panel button')?.click()`);
  await settle(); await run(`document.activeElement?.blur()`); await sleep(400);

  const { clip, marks } = await call('marks', g.steps.map(s => s[2] ?? null));
  marks.forEach((m, i) => { if (typeof m === 'string') trouble.push(`${g.path}: step ${i + 1} "${g.steps[i][2]}" is ${m}`); });
  saved[g.path] = { width: Math.round(clip.width * SCALE), height: Math.round(clip.height * SCALE), marks: marks.map(m => Array.isArray(m) ? m : null) };
  for (const theme of ['light', 'dark']) {
    await run(`document.documentElement.dataset.theme = '${theme}'`); await sleep(350);
    const shoot = () => on('Page.captureScreenshot', { format: 'webp', quality: 80, clip: { ...clip, scale: 1 } });
    let { result } = await shoot(); if (!result) ({ result } = await shoot());
    if (!result) { trouble.push(`${g.path}: no ${theme} picture`); continue; }
    writeFileSync(join(OUT, `${g.path.slice(1)}-${theme}.webp`), Buffer.from(result.data, 'base64'));
  }
  if (Date.now() - began > 30_000) console.log(`${g.path} took ${Math.round((Date.now() - began) / 1000)} s`);
  await send('Target.closeTarget', { targetId });
}
mkdirSync(OUT, { recursive: true });
const count = queue.length;
await Promise.all(Array.from({ length: Math.min(8, Math.max(2, cpus().length >> 1)) }, async () => { for (let g; (g = queue.shift());) await take(g); }));

const rows = guides.filter(g => saved[g.path]).map(g => `  ${JSON.stringify(g.path)}: ${JSON.stringify(saved[g.path])}`);
writeFileSync(LIST, `/** Made by \`npm run docs:pictures\`. Do not edit. Marks are percentages of the picture, one for each step. */
export const PICTURES: Record<string, { width: number; height: number; marks: ([x: number, y: number] | null)[] }> = {\n${rows.join(',\n')}\n};\n`);
await send('Browser.close').catch(() => {}); server.close();
console.log(`${count} tools, ${trouble.length} to look at\n${trouble.join('\n')}`);
process.exit(0);
