// Ears for somebody who cannot listen: measures voices and holds them against theory.
//   node tools/audio/engine/analyse.mjs <id,id|types|cars|traffic|all> [--up exhaust:3] [--lite] [--sheet out.png]   full report, optional spectrogram sheet
//   node tools/audio/engine/analyse.mjs <...> --check      one line per voice, exit code 1 when something is wrong (regression test, about 2 s per voice)
//   node tools/audio/engine/analyse.mjs types --matrix     how far apart the voices are (dB), against two renders of the same voice
import { args, db, mono, spectrogramSheet } from './lib.mjs';
import * as M from './metrics.mjs';
import { orderStrength } from '../../../src/audio/engine/layouts.ts';
import { buildModel, expand, render, source, upgrades } from './sources.mjs';

const POINTS = [0.35, 0.55, 0.78, 0.97], pad = (v, n = 6, d = 0) => (Number.isFinite(v) ? v.toFixed(d) : String(v)).padStart(n), sat = (v) => Math.max(0, Math.min(1, v));

/** Which orders the firing angles allow: for the whole engine and for each exhaust line on its own. */
export function theory(m) {
  const { fire, pipe, group, line, revs } = m.layout, step = 1 / revs, firing = fire.length / revs, lines = [0, 1].map((l) => fire.map((_, c) => c).filter((c) => line[group[pipe[c]]] === l)).filter((l) => l.length), out = [];
  for (let k = 1; k * step <= firing * 4 + 1e-6; k++) { const o = k * step; out.push({ order: o, all: orderStrength(fire, o), bank: Math.max(...lines.map((l) => orderStrength(fire, o, l))) }); } return { firing, step, orders: out };
}
const steady = (src, o, rpm, throttle, extra = {}) => { const up = src.engine.boost ? sat((rpm / (src.engine.boost.spool || 3000)) ** 1.6) : 0; return render(src, 'steady', { ...o, rpm, seconds: extra.seconds ?? 3, chaos: extra.chaos, solo: extra.solo ?? o.solo, input: { throttle, load: throttle, boost: throttle ? up : 0, ...(o.input ?? {}) } }); };

export async function analyse(id, o = {}) {
  const src = await source(id), e = src.engine, ev = e.type === 'EV', model = buildModel(src, o.up), th = ev ? null : theory(model), at = (r, f) => f(mono([r.L, r.R]), r.fs), out = { id, type: e.type, th, rows: [] };
  const idle = render(src, 'idle', { ...o, seconds: 5 }), x = mono([idle.L, idle.R]), revs = model.layout.revs, bi = M.basics(idle.L, idle.R, idle.fs);
  out.idle = { rpm: e.idle, lufs: bi.lufs, centroid: M.centroid(x, idle.fs, 1.2, 4.8), cv: ev ? 0 : M.cycleCv(x, idle.fs, idle.rpmAt, revs, 1.2, 4.9), rough: M.roughness(x, idle.fs, 1.2, 4.8) };
  for (const p of POINTS) {
    const rpm = e.redline * p, on = steady(src, o, rpm, 1), off = steady(src, o, rpm, 0, { seconds: 2.4 }), y = mono([on.L, on.R]), z = mono([off.L, off.R]), b = M.basics(on.L, on.R, on.fs), c = M.basics(off.L, off.R, off.fs), row = { rpm, on: b.lufs, off: c.lufs, crest: b.crest, peak: b.peak, dc: b.dc, bad: b.bad + c.bad, centroid: M.centroid(y, on.fs, 0.8, 2.9), centroidOff: M.centroid(z, off.fs, 0.8, 2.3), rough: M.roughness(y, on.fs, 0.8, 2.9), clicks: M.clicks(on.L.subarray(24000), on.fs).length, octaves: M.octaves(y, on.fs, 0.8, 2.9) };
    if (!ev) { const sp = M.orderSpectrum(y, on.fs, on.rpmAt, 0.8, 2.95, revs * 8), q = steady(src, o, rpm, 1, { chaos: 0, seconds: 2.4, solo: 'exhaust+intake' }), g = M.offGrid(q.L, q.fs, rpm * (model.pitch || 1), revs); Object.assign(row, { ton: M.toneToNoise(sp, th.step, th.step, th.firing * 4), harm: [1, 2, 3, 4, 5, 6].map((h) => db(sp.at(h * th.firing) / sp.at(th.firing))), top: M.topOrders(sp, th.step, th.firing * 4, 8), alias: g });
      const lv = th.orders.map((t) => ({ ...t, v: sp.at(t.order) })), best = lv.reduce((a, b2) => (b2.v > a.v ? b2 : a)), no = lv.filter((t) => t.all < 0.05 && t.bank < 0.05); row.best = best; row.forbidden = no.length ? db(Math.sqrt(no.reduce((s, t) => s + t.v ** 2, 0) / no.length) / best.v) : -99; }
    out.rows.push(row);
  }
  if (o.scenes !== false) { out.scenes = {}; for (const sc of ['sweep', 'pull', 'overrun', 'limiter', 'start']) { const r = render(src, sc, o), b = M.basics(r.L, r.R, r.fs); out.scenes[sc] = { r, lufs: b.lufs, max: b.lufsMax, peak: b.peak, crest: b.crest, dc: b.dc, bad: b.bad, bangs: r.syn.bangs, clicks: sc === 'sweep' ? M.clicks(r.L.subarray(24000), r.fs).length : 0 }; } }
  return out;
}

/** What must hold for every voice. Returns a list of complaints. */
export function verdict(a) {
  const bad = [], r = a.rows, say = (ok, t) => { if (!ok) bad.push(t); }, ev = a.type === 'EV', all = [...r, ...Object.values(a.scenes ?? {})];
  say(all.every((v) => !v.bad), 'not a number'); say(all.every((v) => Math.abs(v.dc) < 0.006), 'DC'); say(all.every((v) => v.peak <= 0.01), 'peak above full scale'); say(r.every((v) => v.clicks === 0) && !(a.scenes?.sweep.clicks > 0), `clicks ${r.map((v) => v.clicks).join('/')} sweep ${a.scenes?.sweep.clicks}`);
  say(a.idle.lufs > -42 && a.idle.lufs < -17, `idle ${a.idle.lufs.toFixed(1)} LUFS`); say(r[2].on > a.idle.lufs + 5, 'full load is not much louder than idle'); say(r[2].on > r[2].off + 1.5, `closed throttle as loud as full load (${r[2].off.toFixed(1)} / ${r[2].on.toFixed(1)})`); say(Math.max(...r.map((v) => v.on)) < -4, 'too loud');
  if (ev) return bad;
  say(r.every((v) => v.alias.ratio < -28 && v.alias.worst < -34), `aliasing ${r.map((v) => `${v.alias.ratio.toFixed(0)}/${v.alias.worst.toFixed(0)}`).join(' ')}`); say(r.every((v) => v.best.all > 0.25 || v.best.bank > 0.25), `strongest order ${r.map((v) => v.best.order).join(' ')} is not one the firing angles make`); say(r.every((v) => v.forbidden < -8), `impossible orders ${r.map((v) => v.forbidden.toFixed(0)).join(' ')} dB`);
  say(r[3].centroid > a.idle.centroid, 'not brighter at the top'); say(r[2].centroid > 0.95 * r[2].centroidOff, 'not brighter under load'); say(r.every((v) => v.ton > -8), 'more noise than engine'); return bad;
}

/** Fingerprint for the distance matrix: order balance, octave balance and envelope texture at idle, mid and top. */
async function fingerprint(id, seed) {
  const src = await source(id), e = src.engine, f = []; for (const [p, t] of [[0, 0], [0.45, 1], [0.8, 1], [0.6, 0]]) { const rpm = Math.max(e.idle, e.redline * p), r = steady(src, { seed }, rpm, t, { seconds: 2.6 }), x = mono([r.L, r.R]), o = M.octaves(x, r.fs, 0.7, 2.5).slice(1, 9).map((v) => Math.max(-40, v)); f.push(...o); const env = new Float64Array(2 ** Math.floor(Math.log2(1.8 * r.fs / 48))); let k = 0; for (let i = Math.round(0.7 * r.fs); k < env.length; i += 48, k++) { let s = 0; for (let j = i; j < i + 48; j++) s += x[j] ** 2; env[k] = Math.sqrt(s / 48); } let m = 0; for (const v of env) m += v / env.length; const q = M.averageSpectrum(env.map((v) => v / m - 1), 1000, 0, env.length / 1000, env.length); for (const [lo, hi] of [[4, 12], [12, 28], [28, 60], [60, 120], [120, 240]]) { let s = 0; for (let i = Math.round((lo * env.length) / 1000); i < (hi * env.length) / 1000; i++) s += q[i] ?? 0; f.push(Math.max(-40, 10 * Math.log10(s + 1e-9))); } } return f;
}
const apart = (a, b) => Math.sqrt(a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0) / a.length);

async function main() {
  const a = args(), ids = expand(a._[0] ?? 'types'), o = { up: upgrades(a.up), lite: !!a.lite };
  if (a.matrix) {
    const f = [], g = []; for (const id of ids) { f.push(await fingerprint(id, 1)); g.push(await fingerprint(id, 2)); } console.log('rms difference of octave balance and envelope texture in dB; last column: two renders of the same voice, nearest other voice'); console.log(' '.repeat(14) + ids.map((i) => i.slice(0, 5).padStart(6)).join('')); let worst = 99;
    ids.forEach((id, i) => { const d = f.map((v) => apart(f[i], v)), near = d.map((v, j) => [v, ids[j]]).filter((_, j) => j !== i).sort((p, q) => p[0] - q[0])[0]; worst = Math.min(worst, near[0]); console.log(id.slice(0, 13).padEnd(14) + d.map((v) => pad(v, 6, 1)).join('') + `  | same ${apart(f[i], g[i]).toFixed(1)}  nearest ${near[1]} ${near[0].toFixed(1)}`); }); console.log(`closest pair ${worst.toFixed(1)} dB apart`); return;
  }
  let failed = 0; const panels = [];
  for (const id of ids) {
    const r = await analyse(id, o), v = verdict(r); if (v.length) failed++;
    if (a.check) { console.log(`${v.length ? 'BAD' : 'ok '} ${id.padEnd(22)} idle ${pad(r.idle.lufs, 5, 1)}  full ${r.rows.map((x) => pad(x.on, 5, 1)).join(' ')}  closed ${pad(r.rows[2].off, 5, 1)} LUFS${r.th ? `  alias ${pad(Math.max(...r.rows.map((x) => x.alias.ratio)), 4)} dB` : ''}  ${v.join('; ')}`); }
    else {
      console.log(`\n${id}  (${r.type}${r.th ? `, firing order ${r.th.firing.toFixed(1)}` : ''})  ${v.length ? 'PROBLEMS: ' + v.join('; ') : 'all checks passed'}`); console.log(`  idle ${r.idle.rpm} rpm: ${r.idle.lufs.toFixed(1)} LUFS, centroid ${r.idle.centroid.toFixed(0)} Hz, cycle variation ${(r.idle.cv * 100).toFixed(0)} %, roughness ${r.idle.rough.toFixed(2)}`);
      console.log('     rpm | LUFS full closed | crest | centroid full closed | rough | tone/noise | harmonics of the firing order 2..6 | alias total worst | strongest orders'); for (const w of r.rows) console.log(`  ${pad(w.rpm, 6)} | ${pad(w.on, 9, 1)} ${pad(w.off, 6, 1)} | ${pad(w.crest, 5, 1)} | ${pad(w.centroid, 13)} ${pad(w.centroidOff, 6)} | ${pad(w.rough, 5, 2)} | ` + (r.th ? `${pad(w.ton, 10, 1)} | ${w.harm.slice(1).map((h) => pad(h, 6, 1)).join('')} | ${pad(w.alias.ratio, 11)} ${pad(w.alias.worst, 5)} | ${w.top.slice(0, 6).map((t) => `${t.order}:${t.db.toFixed(0)}`).join(' ')} (impossible ${w.forbidden.toFixed(0)})` : ''));
      if (r.scenes) console.log('  ' + Object.entries(r.scenes).map(([k, s]) => `${k} ${s.lufs.toFixed(1)} LUFS (max ${s.max.toFixed(1)}, peak ${s.peak.toFixed(1)}, ${s.bangs} bangs)`).join(' | '));
    }
    if (a.sheet) for (const k of a.scenes ? a.scenes.split(',') : ['sweep']) { const s = r.scenes[k]?.r ?? render(await source(id), k, o); panels.push({ title: `${id} ${k}`, x: mono([s.L, s.R]), fs: s.fs, fmax: Number(a.fmax ?? 6000), rpm: s.rpmAt }); }
  }
  if (a.sheet) console.log(await spectrogramSheet(a.sheet, panels, { cols: Number(a.cols ?? 3), height: 220 })); console.log(`\n${ids.length} voices, ${failed} with problems`); if (a.check && failed) process.exitCode = 1;
}
if (process.argv[1]?.replaceAll('\\', '/').endsWith('/analyse.mjs')) await main();
