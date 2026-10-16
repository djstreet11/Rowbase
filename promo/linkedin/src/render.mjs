// Renders studio.html views with headless Chrome over CDP (no npm deps; Node 22+ global WebSocket).
//   node render.mjs <outdir> [only-prefix]
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = process.argv[2], only = process.argv[3] || '';
const page = 'file://' + join(here, 'studio.html');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9333;

const jobs = [];
for (let i = 1; i <= 8; i++) jobs.push({ v: `c${i}`, w: 1080, h: 1350, s: 2, file: `carousel/slide-${i}.png` });
jobs.push({ v: 'carousel', pdf: true, file: 'rowbase-carousel.pdf' });
const posts = ['p1-launch', 'p2-four-layers', 'p3-uuid-refs', 'p4-toon-mcp', 'p5-filters-builder', 'p6-build-in-public', 'p7-quote-trap'];
posts.forEach((n, i) => jobs.push({ v: `p${i + 1}`, w: 1080, h: 1350, s: 2, file: `posts/${n}.png` }));
for (let i = 1; i <= 7; i++) jobs.push({ v: `g${i}`, w: 1200, h: 750, s: 2, file: `frames/tour-${i}.png` });
for (let i = 0; i < 40; i++) jobs.push({ v: 't', q: `&step=${i}`, w: 1200, h: 750, s: 2, file: `frames/term-${String(i).padStart(2, '0')}.png`, term: true });

const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, '--hide-scrollbars', '--disable-gpu',
  `--user-data-dir=${mkdtempSync(join(tmpdir(), 'rb-chrome-'))}`, '--allow-file-access-from-files', 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let target;
for (let i = 0; i < 50 && !target; i++) {
  try { target = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find(t => t.type === 'page'); } catch { await sleep(200); }
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r, { once: true }));
let id = 0; const pending = new Map(), waiters = [];
ws.addEventListener('message', e => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  else if (m.method) waiters.filter(w => w.method === m.method).forEach(w => { w.fn(m); waiters.splice(waiters.indexOf(w), 1); });
});
const send = (method, params = {}) => new Promise((res, rej) => {
  const i = ++id; pending.set(i, m => m.error ? rej(new Error(method + ': ' + m.error.message)) : res(m.result));
  ws.send(JSON.stringify({ id: i, method, params }));
});
const once = method => new Promise(fn => waiters.push({ method, fn }));
await send('Page.enable');

let termSteps = Infinity;
for (const j of jobs) {
  if (only && !j.file.startsWith(only)) continue;
  if (j.term && +j.q.split('=')[1] >= termSteps) continue;
  const f = join(out, j.file); mkdirSync(dirname(f), { recursive: true });
  if (!j.pdf) await send('Emulation.setDeviceMetricsOverride', { width: j.w, height: j.h, deviceScaleFactor: j.s, mobile: false });
  const loaded = once('Page.loadEventFired');
  await send('Page.navigate', { url: `${page}?v=${j.v}${j.q || ''}` });
  await loaded; await sleep(150);
  if (j.term && termSteps === Infinity)
    termSteps = (await send('Runtime.evaluate', { expression: 'STEPS.length', returnByValue: true })).result.value;
  if (j.pdf) {
    await send('Emulation.clearDeviceMetricsOverride');
    const r = await send('Page.printToPDF', { paperWidth: 1080 / 96, paperHeight: 1350 / 96, marginTop: 0, marginBottom: 0,
      marginLeft: 0, marginRight: 0, printBackground: true, preferCSSPageSize: true });
    writeFileSync(f, Buffer.from(r.data, 'base64'));
  } else {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(f, Buffer.from(r.data, 'base64'));
  }
  console.log(j.file);
}
console.log('TERM_STEPS', termSteps);
ws.close(); chrome.kill();
