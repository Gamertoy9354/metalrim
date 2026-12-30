// Machine-wide queue for heavy jobs. This laptop has 2 cores and little free RAM, so at most ONE browser (lane "gpu") and ONE
// bake/Blender job (lane "cpu") run at a time, and the two lanes overlap only while enough memory is free.
// Measurements (process started with --perf, or { exclusive: true }) take both lanes, so that numbers are not disturbed.
import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { freemem } from 'node:os';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const DIR = resolve(ROOT, '.lock'), LEGACY = resolve(DIR, 'heavy'), MIN_FREE = 1.15e9;
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const owner = (dir) => { if (!existsSync(dir)) return null; try { const o = JSON.parse(readFileSync(resolve(dir, 'owner.json'), 'utf8')); if (alive(o.pid)) return o; try { rmSync(dir, { recursive: true, force: true }); } catch { /* raced */ } return null; } catch { return { label: 'a job that is starting', pid: 0 }; } };
const take = (lane, label) => { const dir = resolve(DIR, lane); if (owner(dir)) return false; try { mkdirSync(dir); } catch { return false; } writeFileSync(resolve(dir, 'owner.json'), JSON.stringify({ pid: process.pid, label, at: Date.now() })); held.push(dir); return true; };
const drop = (lane) => { const dir = resolve(DIR, lane), i = held.indexOf(dir); if (i >= 0) held.splice(i, 1); try { rmSync(dir, { recursive: true, force: true }); } catch { /* gone */ } };
const held = [];
/** label: shown to waiting jobs. lane: 'gpu' (browser) or 'cpu' (bakes, Blender); derived from the label when omitted. */
export async function acquire(label = 'job', maxWaitMs = 540000, { lane = /^shot\b/.test(label) ? 'gpu' : 'cpu', exclusive = process.argv.includes('--perf') } = {}) {
  mkdirSync(DIR, { recursive: true }); const other = lane === 'gpu' ? 'cpu' : 'gpu', t0 = Date.now(); let lastMsg = 0, mine = false;
  for (;;) {
    const old = owner(LEGACY); let blocker = old;
    if (!old) {
      if (!mine) mine = take(lane, label);                       // first my own lane, so that nobody overtakes me while I wait for the rest
      if (!mine) blocker = owner(resolve(DIR, lane));
      else if (exclusive) { if (take(other, label + ' (measuring)')) return; blocker = owner(resolve(DIR, other)); }
      else { const o = owner(resolve(DIR, other)); if (!o || freemem() > MIN_FREE || o.at > 0 && Date.now() - o.at > 120000 && freemem() > MIN_FREE * 0.8) return; blocker = o; }
    }
    if (Date.now() - t0 > maxWaitMs) { if (mine) drop(lane); throw new Error(`The ${lane} lane is still held by "${blocker?.label}" after ${Math.round((Date.now() - t0) / 1000)}s. Try again.`); }
    if (Date.now() - lastMsg > 20000) { lastMsg = Date.now(); console.log(`[lock] waiting for "${blocker?.label ?? '?'}" ...`); }
    await sleep(300 + Math.random() * 400);
  }
}
export function release() { for (const d of held.splice(0)) try { rmSync(d, { recursive: true, force: true }); } catch { /* gone */ } }
process.on('exit', release);
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => { release(); process.exit(1); });
export { ROOT, existsSync };
