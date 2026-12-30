// What a voice costs: milliseconds per 128-sample block at 48 kHz after warm-up (real time = 2.667 ms). Other programs share this machine, so the
// figure is the lower quartile over batches of 50 blocks: what the code needs when nobody interrupts it.
//   node tools/audio/engine/bench.mjs [id,id|types|cars|all] [--parts] [--seconds 6] [--fs 48000]
import { args } from './lib.mjs';
import { source, buildModel, DemoDrive, EngineSynth, expand } from './sources.mjs';

const a = args(), fs = Number(a.fs ?? 48000), secs = Number(a.seconds ?? 6), pick = a._[0] ?? 'dominion-manta,kaido-gt34,tempesta-contra,W16,senko-rs7,axiom-ion', ids = expand(pick), PARTS = ['control', 'gas', 'intake', 'mechanics', 'blower', 'gears', 'listen', 'emit'];
function run(src, lite, parts) {
  const s = new EngineSynth(fs, buildModel(src), { running: true, lite }), L = new Float32Array(128), R = new Float32Array(128), t = {}; s.in.distance = 6;
  if (parts) for (const p of PARTS) { const f = s[p].bind(s); t[p] = 0; s[p] = () => { const t0 = performance.now(); f(); t[p] += performance.now() - t0; }; }
  let drive = new DemoDrive(src, 'pull'), next = 0, n = 0, batch = 0, k = 0; const list = []; const go = (seconds, count) => { const end = n + seconds * fs; for (; n < end; n += 128) { if (n / fs >= next) { if (!drive.step(1 / 60, s.in)) drive = new DemoDrive(src, 'pull'); next += 1 / 60; } const t0 = performance.now(); s.process(L, R, 128); const d = performance.now() - t0; if (count) { batch += d; if (++k === 50) { list.push(batch / 50); batch = k = 0; } } } };
  go(3, false); for (const p in t) t[p] = 0; go(secs, true); const blocks = (secs * fs) / 128; for (const p in t) t[p] /= blocks; list.sort((x, y) => x - y); return { ms: list[list.length >> 2], mid: list[list.length >> 1], t };
}
let sumF = 0, sumL = 0; for (const id of ids) {
  const src = await source(id); let f = null, l = null; for (let i = 0; i < 3; i++) { const x = run(src, false), y = run(src, true); if (!f || x.ms < f.ms) f = x; if (!l || y.ms < l.ms) l = y; } sumF += f.ms; sumL += l.ms;
  console.log(`${id.padEnd(22)} full ${f.ms.toFixed(3)} ms (${((f.ms / (128000 / fs)) * 100).toFixed(1)} % of real time, median ${f.mid.toFixed(3)})   lite ${l.ms.toFixed(3)} ms = ${((l.ms / f.ms) * 100).toFixed(0)} %`);
  if (a.parts) for (const lite of [false, true]) { const p = run(src, lite, true); console.log(`  ${lite ? 'lite' : 'full'}  ` + PARTS.map((k) => `${k} ${p.t[k].toFixed(3)}`).join('  ')); }
}
console.log(`average: full ${(sumF / ids.length).toFixed(3)} ms, lite ${(sumL / ids.length).toFixed(3)} ms = ${((sumL / sumF) * 100).toFixed(0)} %`);
