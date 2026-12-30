// Lab for src/audio/engine: hear any car, drive it by hand or by script, look at its spectrum, measure what it costs.
//   /labs/engine-audio.html?car=kaido-gt34&mode=drive
// window.__lab offers render(), bench(), loops(), swap() for automated checks (all through OfflineAudioContext + the real worklet).
import { DemoDrive, SCENARIOS, type Scenario } from '../src/audio/engine/demo-drive.ts';
import { defaultInput, INPUTS, type EngineInput, type Gauges, type WorkletOptions } from '../src/audio/engine/model.ts';
import { buildModel, STOCK_UPGRADES, type Upgrades, type VoiceSource } from '../src/audio/engine/profiles.ts';
import { FAMILY, REFERENCE, TRAFFIC } from '../src/audio/engine/reference-specs.ts';
import { EngineVoice, loadEngineWorklet, LoopVoice, renderLoops } from '../src/audio/engine/voice.ts';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T, query = new URLSearchParams(location.search);
const sourceFor = (id: string): VoiceSource => (id in REFERENCE ? { ...REFERENCE[id]!, id } : id in TRAFFIC ? { id, engine: TRAFFIC[id]! } : { engine: FAMILY[id as keyof typeof FAMILY]! });
const configFor = (u: Upgrades): { perf: any } => ({ perf: { ...u, swap: null } });

/* ------------------------------------------------ offline checks ------------------------------------------------ */
interface RenderOptions { up?: Partial<Upgrades>; lite?: boolean; rate?: number; seconds?: number; rpm?: number; interior?: boolean; gain?: number }
/** Drive a scenario through the worklet exactly as the game does (controls at 60 Hz) and return the buffer. */
async function offline(id: string, kind: Scenario, o: RenderOptions = {}): Promise<{ buffer: AudioBuffer; ms: number }> {
  const src = sourceFor(id), drive = new DemoDrive(src, kind, { rpm: o.rpm, seconds: o.seconds }), fs = o.rate ?? 48000, ctx = new OfflineAudioContext(2, Math.ceil(drive.length * fs), fs); await loadEngineWorklet(ctx);
  const node = new AudioWorkletNode(ctx, 'metalrim-engine', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2], processorOptions: { model: buildModel(src, { ...STOCK_UPGRADES, ...o.up }), lite: !!o.lite, seed: 1, running: true, steady: false, autoPops: true } satisfies WorkletOptions });
  const v = defaultInput(), last: Partial<EngineInput> = {}; for (let t = 0; t < drive.length; t += 1 / 60) { drive.step(1 / 60, v); v.interior = o.interior ? 1 : 0; v.gain = o.gain ?? 1; for (const [k] of INPUTS) if (last[k] !== v[k]) { node.parameters.get(k)!.setValueAtTime(v[k], t); last[k] = v[k]; } }
  node.connect(ctx.destination); const t0 = performance.now(), buffer = await ctx.startRendering(); return { buffer, ms: performance.now() - t0 };
}
function stats(b: AudioBuffer): { peak: number; rms: number; dc: number; bad: number; silence: number } {
  let peak = 0, sum = 0, dc = 0, bad = 0, quiet = 0; for (let c = 0; c < b.numberOfChannels; c++) for (const v of b.getChannelData(c)) { if (!Number.isFinite(v)) { bad++; continue; } const a = Math.abs(v); if (a > peak) peak = a; if (a < 1e-7) quiet++; sum += v * v; dc += v; }
  const n = b.length * b.numberOfChannels, d = (v: number): number => Math.round(200 * Math.log10(Math.max(1e-9, v))) / 10; return { peak: d(peak), rms: d(Math.sqrt(sum / n)), dc: dc / n, bad, silence: quiet / n };
}
const lab = {
  cars: Object.keys(REFERENCE), types: Object.keys(FAMILY), traffic: Object.keys(TRAFFIC), voice: null as EngineVoice | null,
  render: async (id: string, kind: Scenario, o?: RenderOptions) => { const r = await offline(id, kind, o); return { ...stats(r.buffer), seconds: r.buffer.duration, ms: Math.round(r.ms) }; },
  /** Milliseconds of audio-thread time per 128-sample block: render time minus the time of the same graph with a muted voice, best of three. */
  bench: async (id: string, lite = false, seconds = 12): Promise<{ block: number; overhead: number; load: number }> => {
    let best = 1e9, idle = 1e9; const blocks = (seconds * 48000) / 128; for (let i = 0; i < 3; i++) { best = Math.min(best, (await offline(id, 'pull', { lite, seconds })).ms); idle = Math.min(idle, (await offline(id, 'pull', { lite, seconds, gain: 0 })).ms); }
    const block = (best - idle) / blocks; return { block: +block.toFixed(4), overhead: +(idle / blocks).toFixed(4), load: +((block / (128 / 48)) * 100).toFixed(2) };
  },
  /** Loop quality: length, level and the size of the step at the seam compared with the usual step between samples. */
  loops: async (id: string) => {
    const t0 = performance.now(), l = await renderLoops(sourceFor(id)), ms = Math.round(performance.now() - t0), look = (x: { buffer: AudioBuffer; rpm: number }) => { const y = x.buffer.getChannelData(0), n = y.length; let step = 0; for (let i = 1; i < n; i++) step += (y[i]! - y[i - 1]!) ** 2; return { rpm: Math.round(x.rpm), ms: Math.round(x.buffer.duration * 1000), rms: stats(x.buffer).rms, seam: +(Math.abs(y[0]! - y[n - 1]!) / Math.max(1e-9, Math.sqrt(step / n))).toFixed(2) }; };
    return { ms, idle: look(l.idle), on: l.on.map(look), off: l.off.map(look) };
  },
  /** Change upgrades and cars in the middle of a full-throttle run; the largest sample step shows whether anything clicked. */
  swap: async (a: string, b: string) => {
    const fs = 48000, ctx = new OfflineAudioContext(2, fs * 3, fs), v = new EngineVoice(ctx, sourceFor(a), { seed: 3 }); v.output.connect(ctx.destination); await v.ready; const s = { rpm: 5200, gear: 3, shifting: 0, throttle: 1, boost: 1, limiter: false, engineLoad: 1, vLong: 40, engineOn: true };
    v.update(s, 'exterior', 6, 1, 0.016); const at = (t: number, f: () => void): void => { void ctx.suspend(t).then(() => { f(); void ctx.resume(); }); };
    at(0.8, () => v.setConfig(configFor({ ...STOCK_UPGRADES, exhaust: 4, intake: 4, turbo: 4 }))); at(1.6, () => v.setSpec(sourceFor(b))); at(2.4, () => v.dispose()); const x = (await ctx.startRendering()).getChannelData(0), step = (from: number, to: number): number => { let m = 0; for (let i = from * fs + 1; i < to * fs; i++) m = Math.max(m, Math.abs(x[i | 0]! - x[(i | 0) - 1]!)); return +m.toFixed(4); };
    return { before: step(0.4, 0.78), upgrade: step(0.79, 0.9), after: step(1, 1.58), carChange: step(1.59, 1.7), later: step(1.9, 2.38), disposed: step(2.5, 3) };
  },
};
(window as any).__lab = lab;

/* ------------------------------------------------ live page ------------------------------------------------ */
const ctx = new AudioContext({ latencyHint: 'interactive' }), an = ctx.createAnalyser(); an.fftSize = 4096; an.smoothingTimeConstant = 0.35; an.connect(ctx.destination);
const ui = { car: query.get('car') ?? 'kaido-gt34', mode: query.get('mode') ?? 'drive', up: { ...STOCK_UPGRADES } as Upgrades, rpm: 0.45, throttle: 0.6, distance: 6, side: 0, facing: -1, interior: false, lite: false, loops: false, solo: '' };
let voice: EngineVoice | null = null, loopVoice: LoopVoice | null = null, drive: DemoDrive | null = null, seen: Gauges = { rpm: 0, shaft: 0, level: 0, phase: 'off', bangs: 0 }, cost = '-'; const v = defaultInput(), state = { rpm: 0, gear: 0, shifting: 0, throttle: 0, boost: 0, limiter: false, engineLoad: 0, vLong: 0, engineOn: true, clutch: 0, rPos: { x: 0, y: 0, z: 0 } as any, fwd: { x: 0, y: 0, z: 1 } as any }, cam = { x: 0, y: 1, z: -6 };
function rebuild(): void {
  voice?.dispose(); loopVoice?.dispose(); loopVoice = null; const src = sourceFor(ui.car); drive = ui.mode === 'manual' ? null : new DemoDrive(src, ui.mode as Scenario);
  voice = new EngineVoice(ctx, src, { config: configFor(ui.up), lite: ui.lite, crank: ui.mode === 'start' }); voice.onGauges = (g) => { seen = g; }; voice.output.connect(an); lab.voice = voice; solo();
  if (ui.loops) void renderLoops(src, { config: configFor(ui.up), sampleRate: ctx.sampleRate }).then((l) => { loopVoice = new LoopVoice(ctx, l); loopVoice.output.connect(an); });
}
const solo = (): void => { for (const k of ['exhaust', 'intake', 'mech', 'forced', 'gear'] as const) voice?.tell({ t: 'trim', k, v: !ui.solo || ui.solo === k ? 1 : 0 }); };

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, parent: HTMLElement, text = ''): HTMLElementTagNameMap[K] => { const e = document.createElement(tag); e.textContent = text; parent.append(e); return e; };
const car = $<HTMLSelectElement>('car'); for (const [name, list] of [['Cars', lab.cars], ['Engine families', lab.types], ['Traffic', lab.traffic]] as const) { const g = document.createElement('optgroup'); g.label = name; for (const id of list) g.append(new Option(id === 'EV' || id.length < 4 ? id : `${id}  (${sourceFor(id).engine.type})`, id)); car.append(g); } car.value = ui.car; car.onchange = () => { ui.car = car.value; rebuild(); cost = '-'; };
const modes: HTMLButtonElement[] = []; for (const m of ['manual', ...SCENARIOS]) { const b = make('button', $('modes'), m); modes.push(b); b.onclick = () => { ui.mode = m; void ctx.resume(); mark(); rebuild(); }; } const mark = (): void => modes.forEach((b) => b.classList.toggle('on', b.textContent === ui.mode)); mark();
const slide = (box: string, name: string, min: number, max: number, step: number, get: () => number, set: (x: number) => void): void => { const l = make('label', $(box)); make('span', l, name); const i = make('input', l), o = make('output', l); i.type = 'range'; i.min = String(min); i.max = String(max); i.step = String(step); i.value = String(get()); o.value = i.value; i.oninput = () => { set(Number(i.value)); o.value = i.value; }; };
slide('controls', 'revs', 0, 1.02, 0.005, () => ui.rpm, (x) => { ui.rpm = x; }); slide('controls', 'throttle', 0, 1, 0.01, () => ui.throttle, (x) => { ui.throttle = x; }); slide('controls', 'distance', 2, 120, 1, () => ui.distance, (x) => { ui.distance = x; }); slide('controls', 'side', -1, 1, 0.05, () => ui.side, (x) => { ui.side = x; }); slide('controls', 'front', -1, 1, 0.05, () => ui.facing, (x) => { ui.facing = x; });
for (const k of ['exhaust', 'intake', 'turbo', 'engine', 'gearbox'] as const) slide('upgrades', k, 0, 4, 1, () => ui.up[k], (x) => { ui.up[k] = x; voice?.setConfig(configFor(ui.up)); });
const toggle = (box: string, name: string, get: () => boolean, set: () => void): void => { const b = make('button', $(box), name); b.onclick = () => { set(); for (const c of $(box).querySelectorAll('button')) c.dispatchEvent(new Event('sync')); }; b.addEventListener('sync', () => b.classList.toggle('on', get())); b.dispatchEvent(new Event('sync')); };
toggle('buses', 'all', () => !ui.solo, () => { ui.solo = ''; solo(); }); for (const k of ['exhaust', 'intake', 'mech', 'forced', 'gear']) toggle('buses', k, () => ui.solo === k, () => { ui.solo = k; solo(); });
toggle('flags', 'interior', () => ui.interior, () => { ui.interior = !ui.interior; }); toggle('flags', 'lite', () => ui.lite, () => { ui.lite = !ui.lite; rebuild(); }); toggle('flags', 'traffic loops', () => ui.loops, () => { ui.loops = !ui.loops; rebuild(); });
const bench = make('button', $('flags'), 'measure cost'); bench.onclick = async () => { bench.disabled = true; const r = await lab.bench(ui.car, ui.lite, 6); cost = `${r.block.toFixed(3)} ms`; bench.disabled = false; };
$('note').textContent = 'Click a drive mode if the browser keeps the sound locked.'; addEventListener('pointerdown', () => void ctx.resume());

const cells = ['rev/min', 'gear', 'throttle', 'boost', 'phase', 'bangs', 'cost per block'].map((n) => { const d = make('div', $('gauges')), b = make('b', d, '-'); make('span', d, n); return b; });
const water = $<HTMLCanvasElement>('wave'), spec = $<HTMLCanvasElement>('spec'), wc = water.getContext('2d', { willReadFrequently: false })!, sc = spec.getContext('2d')!, bins = new Float32Array(an.frequencyBinCount), FMAX = 6000;
const fit = (): void => { for (const c of [water, spec]) { c.width = Math.max(2, c.clientWidth); c.height = Math.max(2, c.clientHeight); } wc.fillStyle = '#0b0c10'; wc.fillRect(0, 0, water.width, water.height); }; addEventListener('resize', fit); fit();
const heat = (x: number): string => `hsl(${(265 - 235 * x).toFixed(0)} 85% ${(4 + 62 * x).toFixed(0)}%)`; let lastT = performance.now(), frames = 0;
function frame(): void {
  requestAnimationFrame(frame); const now = performance.now(), dt = Math.min(0.05, (now - lastT) / 1000); lastT = now; const e = sourceFor(ui.car).engine;
  if (drive) { if (!drive.step(dt, v)) drive = new DemoDrive(drive.src, drive.kind); state.engineOn = drive.on; } else { v.rpm = e.idle + ui.rpm * (e.redline - e.idle); v.throttle = v.load = ui.throttle; v.boost = e.boost ? ui.throttle * Math.min(1, v.rpm / (e.boost.spool || 3000)) : 0; v.gear = 3; v.speed = ui.rpm * 45; v.limiter = ui.rpm > 1 ? 1 : 0; v.shifting = 0; state.engineOn = true; }
  state.rpm = v.rpm; state.gear = v.gear; state.shifting = v.shifting; state.throttle = v.throttle; state.boost = v.boost; state.limiter = v.limiter > 0; state.engineLoad = v.load; state.vLong = v.speed; const back = Math.sqrt(Math.max(0, 1 - ui.side * ui.side)) * (ui.facing < 0 ? -1 : 1); cam.x = -ui.side * ui.distance; cam.z = back * ui.distance;
  if (voice) { voice.gain = ui.loops ? 0 : 1; voice.update(state, ui.interior ? 'interior' : 'exterior', ui.distance, 1, dt, cam); } loopVoice?.update(v.rpm, v.load);
  const t = [Math.round(v.rpm).toString(), v.gear <= 0 ? (v.gear < 0 ? 'R' : 'N') : String(v.gear), Math.round(v.throttle * 100) + ' %', Math.round(v.boost * 100) + ' %', seen.phase, String(seen.bangs), cost]; if (frames++ % 6 === 0) t.forEach((x, i) => { cells[i]!.textContent = x; });
  an.getFloatFrequencyData(bins); const top = Math.min(bins.length, Math.round((FMAX / (ctx.sampleRate / 2)) * bins.length)), W = water.width, H = water.height; wc.drawImage(water, -1, 0); for (let y = 0; y < H; y += 2) { const k = Math.floor(((H - y) / H) * (top - 1)), a = Math.min(1, Math.max(0, (bins[k]! + 110) / 80)); wc.fillStyle = heat(a); wc.fillRect(W - 1, y, 1, 2); }
  sc.fillStyle = '#0b0c10'; sc.fillRect(0, 0, spec.width, spec.height); sc.strokeStyle = '#e88b4d'; sc.beginPath(); for (let x = 0; x < spec.width; x++) { const k = Math.floor((x / spec.width) * (top - 1)), y = spec.height * (1 - Math.min(1, Math.max(0, (bins[k]! + 120) / 100))); if (x) sc.lineTo(x, y); else sc.moveTo(x, y); } sc.stroke(); sc.fillStyle = '#8d97a8'; for (let f = 1000; f < FMAX; f += 1000) sc.fillText(f / 1000 + ' kHz', (f / FMAX) * spec.width + 3, 12);
}
rebuild(); voice!.ready.then(() => { (window as any).__ready = true; }); requestAnimationFrame(frame);
