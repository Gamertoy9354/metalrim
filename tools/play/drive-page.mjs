// Runs inside tools/shot.mjs (--script): lets the autopilot drive and measures frame times, hitches, speed, errors and memory. Options from shots/play/_job.json.
import { readFileSync } from 'node:fs';
export default async ({ page, shot, sleep, log }) => {
  const job = JSON.parse(readFileSync('shots/play/_job.json', 'utf8'));
  await page.evaluate(() => {
    const g = window.__game, r = (window.__run = { dt: [], hitches: [], v: [], pos: [], t0: performance.now(), events: {}, stuck: 0 }); let last = performance.now(), lp = null;
    const f = () => { const n = performance.now(), d = n - last; last = n; r.dt.push(d); const s = g.player?.state; if (d > 50) r.hitches.push([Math.round(n - r.t0), Math.round(d), s ? `${s.pos.x.toFixed(0)},${s.pos.z.toFixed(0)}` : '']); requestAnimationFrame(f); }; requestAnimationFrame(f);
    setInterval(() => { const s = g.player?.state; if (!s) return; const v = Math.hypot(s.vel.x, s.vel.z) * 3.6; r.v.push(v); const p = [s.pos.x, s.pos.y, s.pos.z]; if (lp && Math.hypot(p[0] - lp[0], p[2] - lp[2]) < 0.5) r.stuck++; lp = p; r.pos.push(p.map((k) => Math.round(k))); }, 1000);
    for (const e of ['impact', 'crash', 'trick', 'near', 'takedown', 'district', 'comboBank', 'comboLost', 'propBreak', 'landing']) try { g.events.on(e, () => { r.events[e] = (r.events[e] || 0) + 1; }); } catch { /* unknown event */ }
  });
  const n = Math.max(1, Math.floor(job.seconds / job.every));
  for (let i = 0; i < n; i++) { await sleep(job.every * 1000); if (job.pictures) await shot(String(i + 1).padStart(2, '0')); }
  const o = await page.evaluate(() => { const r = window.__run, d = [...r.dt].sort((a, b) => a - b), q = (p) => +d[Math.min(d.length - 1, Math.floor(d.length * p))].toFixed(1), P = window.__perf ?? {}; const sum = r.dt.reduce((a, b) => a + b, 0);
    return { frames: d.length, fps: +(1000 * d.length / sum).toFixed(1), p50: q(.5), p95: q(.95), p99: q(.99), max: q(1), hitches: r.hitches.slice(0, 25), hitchCount: r.hitches.length, vAvg: Math.round(r.v.reduce((a, b) => a + b, 0) / Math.max(1, r.v.length)), vMax: Math.round(Math.max(0, ...r.v)), stuck: r.stuck, path: r.pos.filter((_, i) => i % 5 === 0), events: r.events, heapMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : null, perf: Object.fromEntries(Object.entries(P).map(([k, v]) => [k, typeof v === 'number' ? +v.toFixed(2) : v])) }; });
  log('[drive] ' + JSON.stringify(o));
};
