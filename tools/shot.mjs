// Headless-Chrome test harness (real Intel GPU through ANGLE/D3D11). Runs under the shared heavy lock.
//
//   node tools/shot.mjs --url "/labs/car.html?car=r34" --out shots/car.png [options]
//
//   --size 1280x720        viewport (default 1280x720, dpr 1)
//   --wait "<js>"          poll until this expression is truthy (default: window.__ready === true). Use --wait none to skip.
//   --delay 500            ms to keep rendering after ready, before the first shot
//   --eval "<js>"          run once after ready (may be async; its result is printed)
//   --shots "a:<js>;;b:<js>"   several shots: before each one the js runs, then --settle ms pass, then <out>-a.png is written
//   --settle 400           ms between a shot's js and the capture
//   --perf 4               sample window.__perf (or rAF) for N seconds and print fps / frame-time stats
//   --keys "KeyW:3000,KeyA+KeyW:800"   hold keys for ms, in sequence, after ready (for driving tests)
//   --script file.mjs      export default async ({ page, shot, sleep, log, evaluate }) => {...}   for longer scenarios
//   --timeout 60000        max ms to become ready          --quiet  only print errors
//   --mobile               emulate a touch phone
// Console errors, page errors and failed requests are always printed; exit code 2 if any uncaught page error happened.
import puppeteer from 'puppeteer-core';
import { mkdirSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { acquire, release, ROOT } from './lib/lock.mjs';

const args = {}; for (let i = 2; i < process.argv.length; i++) { const k = process.argv[i]; if (k.startsWith('--')) { const v = process.argv[i + 1]; if (v === undefined || v.startsWith('--')) args[k.slice(2)] = true; else { args[k.slice(2)] = v; i++; } } }
const BASE = args.base || 'http://127.0.0.1:5180';
// Git Bash rewrites '/labs/x' to 'C:/Program Files/Git/labs/x': undo that, and accept paths without a leading slash.
if (typeof args.url === 'string') args.url = '/' + args.url.replace(/^[A-Za-z]:[\\/].*?[\\/]Git(?=[\\/])/, '').replace(/^\/+/, '');
const [W, H] = String(args.size || '1280x720').split('x').map(Number);
const out = resolve(ROOT, args.out || 'shots/shot.png'); mkdirSync(dirname(out), { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => { if (!args.quiet) console.log(...a); };

let server = null;
async function ensureServer() {
  try { const r = await fetch(BASE + '/@vite/client', { signal: AbortSignal.timeout(4000) }); if (r.ok) return; } catch { /* not running */ }
  if (args.base) throw new Error('No server at ' + BASE);
  const { createServer } = await import('vite');
  server = await createServer({ root: ROOT, configFile: resolve(ROOT, 'vite.config.ts'), logLevel: 'error' });
  await server.listen(); log('[shot] started a temporary dev server');
}

await acquire('shot ' + (args.url || '/'));
let browser, code = 0;
const hardStop = setTimeout(() => { console.error('[shot] hard timeout'); try { browser?.process()?.kill(); } catch { /* */ } release(); process.exit(3); }, Number(args.hard || 170000));
try {
  await ensureServer();
  const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
  browser = await puppeteer.launch({ executablePath: chrome, headless: true, protocolTimeout: 150000, defaultViewport: null,
    args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--no-first-run', '--mute-audio', '--autoplay-policy=no-user-gesture-required', `--window-size=${W},${H}`,
      '--disable-extensions', '--disable-background-networking', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--force-device-scale-factor=1', '--hide-scrollbars', '--js-flags=--expose-gc'] });
  const page = (await browser.pages())[0] || await browser.newPage();
  await page.setViewport({ width: W, height: H, deviceScaleFactor: 1, isMobile: !!args.mobile, hasTouch: !!args.mobile });
  const seen = new Map();
  const say = (tag, t) => { const k = tag + t.slice(0, 160); const n = (seen.get(k) || 0) + 1; seen.set(k, n); if (n <= 2) console.log(`[${tag}] ${t.slice(0, 900)}`); };
  page.on('console', (m) => { const t = m.type(); const s = m.text(); if (/GPU stall due to ReadPixels|Automatic fallback to software|\[vite\]/.test(s)) return; if (t === 'error') say('console.error', s); else if (t === 'warn') say('warn', s); else if (!args.quiet) say('log', s); });
  page.on('pageerror', (e) => { code = 2; say('PAGE ERROR', (e.stack || e.message || String(e))); });
  page.on('requestfailed', (r) => { if (!/ERR_ABORTED/.test(r.failure()?.errorText || '')) say('request failed', r.url() + ' ' + r.failure()?.errorText); });
  page.on('response', (r) => { if (r.status() >= 400) say('http ' + r.status(), r.url()); });
  const t0 = Date.now();
  await page.goto(BASE + (args.url || '/'), { waitUntil: 'domcontentloaded', timeout: 60000 });
  const cond = args.wait === undefined || args.wait === true ? 'window.__ready === true' : args.wait;
  if (cond !== 'none') {
    const limit = Number(args.timeout || 60000); let ok = false;
    while (Date.now() - t0 < limit) { try { if (await page.evaluate(`!!(${cond})`)) { ok = true; break; } } catch { /* navigating */ } if (code) break; await sleep(150); }
    log(ok ? `[shot] ready after ${Date.now() - t0} ms` : `[shot] NOT READY after ${Date.now() - t0} ms (condition: ${cond})`);
    if (!ok) code = code || 4;
  }
  const evaluate = (js) => page.evaluate(`(async()=>{ return (${js}); })()`);
  const run = (js) => page.evaluate(`(async()=>{ ${/;|\breturn\b|^\s*(const|let|var|for|if)\b/.test(js) ? js : 'return (' + js + ')'} })()`);
  const shot = async (name) => { const f = name ? out.replace(/\.(png|jpg|jpeg)$/i, `-${name}.$1`) : out; const jpg = /\.jpe?g$/i.test(f); await page.screenshot({ path: f, type: jpg ? 'jpeg' : 'png', ...(jpg ? { quality: 88 } : {}) }); log('[shot] wrote', f); return f; };
  if (args.delay) await sleep(Number(args.delay));
  if (args.eval) { const r = await run(args.eval); if (r !== undefined) console.log('[eval]', typeof r === 'string' ? r : JSON.stringify(r)); }
  if (args.keys) for (const seg of String(args.keys).split(',')) { const [ks, ms] = seg.split(':'); const list = ks.split('+').filter((k) => k && k !== '_'); for (const k of list) await page.keyboard.down(k); await sleep(Number(ms)); for (const k of list) await page.keyboard.up(k); }
  if (args.perf) {
    const r = await page.evaluate(async (sec) => {
      const dts = []; let last = performance.now(); const end = last + sec * 1000; const P = window.__perf; const acc = {}; let n = 0;
      await new Promise((res) => { const f = (t) => { const now = performance.now(); dts.push(now - last); last = now; if (P) { for (const k in P) if (typeof P[k] === 'number') acc[k] = (acc[k] || 0) + P[k]; n++; } if (now < end) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); });
      dts.shift(); dts.sort((a, b) => a - b); const q = (p) => +dts[Math.min(dts.length - 1, Math.floor(dts.length * p))].toFixed(1);
      const avg = {}; for (const k in acc) avg[k] = +(acc[k] / n).toFixed(2);
      return { frames: dts.length, fps: +(1000 * dts.length / dts.reduce((a, b) => a + b, 0)).toFixed(1), p50: q(.5), p95: q(.95), p99: q(.99), max: q(1), heapMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : null, avg };
    }, Number(args.perf === true ? 4 : args.perf));
    console.log('[perf]', JSON.stringify(r));
  }
  if (args.script) { const m = await import(pathToFileURL(resolve(ROOT, args.script)).href); await m.default({ page, shot, sleep, log: console.log, evaluate, run }); }
  else if (args.shots) for (const seg of String(args.shots).split(';;')) { const i = seg.indexOf(':'); const name = seg.slice(0, i).trim(), js = seg.slice(i + 1).trim(); if (js) { const r = await run(js); if (r !== undefined && r !== null) log(`[${name}]`, JSON.stringify(r)); } await sleep(Number(args.settle || 400)); await shot(name); }
  else await shot();
} catch (e) { console.error('[shot] FAILED', e.message); code = code || 1; }
finally { clearTimeout(hardStop); try { await browser?.close(); } catch { /* */ } try { await server?.close(); } catch { /* */ } release(); }
process.exit(code);
