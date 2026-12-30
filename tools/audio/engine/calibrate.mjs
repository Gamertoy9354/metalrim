// Measures how loud every bus of every voice is at unity gain and writes src/audio/engine/levels.ts, which buildModel() uses to set the balance.
//   node tools/audio/engine/calibrate.mjs [id,id...]     without ids: all cars, traffic and engine families
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loudness } from './lib.mjs';
import { ROOT, source, buildModel, EngineSynth, FAMILY, REFERENCE, TRAFFIC } from './sources.mjs';

const FILE = resolve(ROOT, 'src/audio/engine/levels.ts'), BUSES = ['exhaust', 'intake', 'mech', 'forced'], FS = 48000;
export async function measure(id) {
  const src = await source(id), m = buildModel(src), ev = !!m.ev, out = []; let ref = 0; Object.assign(m, { exhaust: 1, intake: 1, mech: 1, forced: 1, gear: 0, ref: 0 });
  for (const bus of BUSES) {
    if ((ev && bus !== 'exhaust') || (bus === 'forced' && !m.turboHz && !m.scOrder)) { out.push(-20); continue; }
    // the raw exhaust is quiet; the other buses are padded so that the soft ceiling of the output stays out of the measurement
    const pad = bus === 'exhaust' && !ev ? 1 : 0.1; m.master = pad; const s = new EngineSynth(FS, m, { running: true }); for (const k in s.trim) s.trim[k] = k === bus ? 1 : 0; Object.assign(s.in, { rpm: m.redline * (ev ? 0.45 : 0.75), throttle: 1, load: 1, boost: 1, speed: 28, gear: 3, distance: 6, facing: -1 });
    const warm = new Float32Array(FS * 0.7), L = new Float32Array(FS * 1.1), R = new Float32Array(FS * 1.1); s.process(warm, warm.slice(), warm.length); s.process(L, R, L.length);
    const v = loudness([L, R], FS).integrated; if (!(v > -69)) throw new Error(`${id} ${bus}: ${v} LUFS is below the gate of the meter`); out.push(Math.round((v - 20 * Math.log10(pad)) * 10) / 10);
    if (bus === 'exhaust' && !ev) ref = Math.round(200 * Math.log10(s.level)) / 10;
  }
  return [...out, ref];
}
const only = process.argv[2]?.split(','), ids = only ?? [...Object.keys(FAMILY), ...Object.keys(REFERENCE), ...Object.keys(TRAFFIC)], text = readFileSync(FILE, 'utf8'), rows = {};
for (const m of text.matchAll(/^ {2}'?([\w-]+)'?: \[([^\]]+)\]/gm)) rows[m[1]] = m[2].split(',').map(Number);
for (const id of ids) { rows[id] = await measure(id); if (only) console.log(id, rows[id].join('  ')); }
const q = (k) => (/^\w+$/.test(k) ? k : `'${k}'`), body = Object.entries(rows).map(([k, v]) => `  ${q(k)}: [${v.join(', ')}],`).join('\n');
writeFileSync(FILE, text.slice(0, text.indexOf('= {') + 3) + '\n' + body + '\n};\n'); console.log(`${ids.length} voices measured -> ${FILE}`);
