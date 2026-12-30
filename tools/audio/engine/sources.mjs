// Where the tools get their engines from: the game's own specs when src/vehicles has them, otherwise the reference table the voices were tuned with.
import { existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { EngineSynth } from '../../../src/audio/engine/synth.ts';
import { DemoDrive } from '../../../src/audio/engine/demo-drive.ts';
import { buildModel, STOCK_UPGRADES } from '../../../src/audio/engine/profiles.ts';
import { FAMILY, REFERENCE, TRAFFIC } from '../../../src/audio/engine/reference-specs.ts';
export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

let game = null;
export async function gameSpecs() {
  if (game) return game; game = {}; const f = resolve(ROOT, 'src/vehicles/specs.ts'); if (!existsSync(f)) return game;
  try { const m = await import(pathToFileURL(f).href); const list = Object.values(m).flatMap((v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? Object.values(v) : [])).filter((c) => c && c.id && c.engine?.type); for (const c of list) game[c.id] = c; } catch (e) { console.log('[sources] src/vehicles/specs.ts exists but does not load yet: ' + e.message.slice(0, 120)); } return game;
}
/** id = car id, engine type (I4, V8X ...) or traffic id. `ref` forces the reference table. */
export async function source(id, ref = false) {
  if (FAMILY[id]) return { id: undefined, name: id, engine: FAMILY[id], gearbox: undefined }; if (TRAFFIC[id]) return { id, name: id, engine: TRAFFIC[id] };
  const g = ref ? {} : await gameSpecs(); const s = g[id] ?? REFERENCE[id]; if (!s) throw new Error(`unknown car or engine "${id}"`); return { ...s, id, name: id };
}
/** 'types' | 'cars' | 'traffic' | 'all' | 'id,id,...' -> list of ids */
export const expand = (pick) => (pick === 'types' ? Object.keys(FAMILY) : pick === 'cars' ? Object.keys(REFERENCE) : pick === 'traffic' ? Object.keys(TRAFFIC) : pick === 'all' ? [...Object.keys(FAMILY), ...Object.keys(REFERENCE), ...Object.keys(TRAFFIC)] : String(pick).split(',').filter(Boolean));
export const upgrades = (s) => { const u = { ...STOCK_UPGRADES }; if (typeof s === 'string') for (const p of s.split(',')) { const [k, v] = p.split(':'); u[k] = Number(v); } return u; };

/** Render a scenario exactly like the game would: controls at 60 Hz, audio in 128-sample blocks. */
export function render(src, scenario, o = {}) {
  const fs = o.fs ?? 48000, model = o.model ?? buildModel(src, o.up ?? STOCK_UPGRADES), syn = new EngineSynth(fs, model, { lite: o.lite, seed: o.seed ?? 1, running: scenario !== 'start' }); if (o.chaos !== undefined) syn.chaos = o.chaos; if (o.solo) for (const k in syn.trim) syn.trim[k] = o.solo.split('+').includes(k) ? 1 : 0;
  const drive = new DemoDrive(src, scenario, { rpm: o.rpm, seconds: o.seconds }), n = Math.ceil(drive.length * fs), L = new Float32Array(n), R = new Float32Array(n), track = []; const inp = syn.in; Object.assign(inp, { distance: 6, facing: -1 }, o.input ?? {}); let next = 0; const bl = new Float32Array(128), br = new Float32Array(128); let was = scenario !== 'start';
  for (let i = 0; i < n; i += 128) { while (i / fs >= next) { drive.step(1 / 60, inp); if (scenario === 'start' && drive.on !== was) { was = drive.on; if (was) syn.start(); else syn.stop(); } if (o.input) Object.assign(inp, o.input); if (o.each) o.each(next, inp, syn); next += 1 / 60; } syn.process(bl, br, 128); L.set(bl.subarray(0, Math.min(128, n - i)), i); R.set(br.subarray(0, Math.min(128, n - i)), i); if ((i / 128) % 4 === 0) track.push([i / fs, syn.rpm, inp.throttle, inp.gear, syn.level, syn.shaft]); }
  const rpmAt = (t) => { const k = Math.max(0, Math.min(track.length - 1, Math.round((t * fs) / 512))); return track[k][1]; };
  return { fs, L, R, track, rpmAt, syn, model };
}
export { buildModel, EngineSynth, DemoDrive, FAMILY, REFERENCE, TRAFFIC };
