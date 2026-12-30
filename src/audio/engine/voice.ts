// The engine sound as the rest of the game sees it. One EngineVoice per car that is close enough to deserve one (player: full, rivals and
// police: lite), renderLoops() + LoopVoice for ordinary traffic.
//
//   const v = new EngineVoice(ctx, spec, { config }); v.output.connect(engineBus);
//   v.update(state, 'exterior', distance, doppler, dt, camera.position);      // every frame, allocates nothing
//   bus.on('backfire', (e) => v.bang(e.strength));
import type { CarConfig, EngineSpec, VehicleState } from '../../core/contracts/vehicle.ts';
import { defaultInput, INPUTS, type EngineInput, type EngineModel, type Gauges, type ToWorklet, type WorkletOptions } from './model.ts';
import { buildModel, upgradesOf, type VoiceSource } from './profiles.ts';
// Vite serves this as a module in dev and emits it as its own chunk in a build; both give addModule() a URL that works.
import workletUrl from './worklet.ts?worker&url';

/** What update() reads. A VehicleState fits; simpler things (police, rivals on rails) may leave the optional parts out. */
export type VoiceState = Pick<VehicleState, 'rpm' | 'gear' | 'shifting' | 'throttle' | 'boost' | 'limiter' | 'engineLoad' | 'vLong' | 'engineOn'> & Partial<Pick<VehicleState, 'clutch' | 'nitroOn' | 'damage' | 'rPos' | 'fwd'>>;
export interface VoiceOptions {
  config?: Partial<CarConfig> | null;   // upgrades; `perf.swap` counts only together with the swapped EngineSpec
  lite?: boolean;                       // rivals, police: about a third of the cost, no wave steepening, no valve gear
  pops?: 'auto' | 'events';             // auto: overrun bangs come from the synth. events: the simulation calls bang(), only a light crackle stays automatic
  crank?: boolean;                      // true: play the starter when the first update() finds the engine running
  gain?: number; seed?: number;
}
type Point = { x: number; y: number; z: number };

const loaded = new WeakMap<BaseAudioContext, Promise<void>>();
/** Load the processor into a context once. Call it early (after the first user gesture) to avoid a late first sound. */
export function loadEngineWorklet(ctx: BaseAudioContext): Promise<void> {
  let p = loaded.get(ctx); if (!p) { p = ctx.audioWorklet ? ctx.audioWorklet.addModule(workletUrl) : Promise.reject(new Error('no AudioWorklet (insecure context?)')); loaded.set(ctx, p); p.catch(() => {}); } return p;
}
const sourceOf = (s: EngineSpec | VoiceSource): VoiceSource => ('engine' in s ? s : { engine: s });
const modelOf = (s: VoiceSource, c?: Partial<CarConfig> | null, swapped = false): EngineModel => buildModel(s, upgradesOf(c), swapped);
/** AudioParam indices, in the order of INPUTS. */
const IX = Object.fromEntries(INPUTS.map(([k], i) => [k, i])) as Record<keyof EngineInput, number>;
/** Changes smaller than this are not worth an automation event. */
const EPS = Float32Array.from(INPUTS, ([k]) => (k === 'rpm' ? 0.5 : k === 'speed' || k === 'distance' ? 0.02 : k === 'doppler' ? 2e-4 : 2e-3));

export class EngineVoice {
  readonly output: GainNode;
  /** Resolves when sound can come out. update() may be called before that. */
  readonly ready: Promise<void>;
  /** Overall level of this voice, 0..1+. */
  gain: number;
  /** Set to receive gauges about 20 times per second (lab, debugging). */
  onGauges: ((g: Gauges) => void) | null = null;
  private src: VoiceSource; private config: Partial<CarConfig> | null; private opt: VoiceOptions; private node: AudioWorkletNode | ScriptProcessorNode | null = null; private send: (m: ToWorklet) => void; private queue: ToWorklet[] = [];
  private params: { value: number }[] = []; private last = new Float32Array(INPUTS.length).fill(NaN); private on = -1; private dead = false;

  constructor(ctx: BaseAudioContext, spec: EngineSpec | VoiceSource, options: VoiceOptions = {}) {
    this.src = sourceOf(spec); this.opt = options; this.config = options.config ?? null; this.gain = options.gain ?? 1; this.output = ctx.createGain(); this.send = (m) => { this.queue.push(m); };
    this.ready = loadEngineWorklet(ctx).then(() => { if (!this.dead) this.attach(ctx); }, (e) => { console.warn('[engine-audio] worklet unavailable, using the main thread:', String(e).slice(0, 160)); return this.dead ? undefined : this.fallback(ctx); });
  }

  /** Once per frame. `distance` in metres from the listener, `doppler` as a frequency factor (1 = none). With `cam` the voice also knows which end of the car it hears. */
  update(state: VoiceState, view: 'exterior' | 'interior', distance: number, doppler: number, dt: number, cam?: Point | null): void {
    void dt; const on = state.engineOn ? 1 : 0;
    if (on !== this.on) { if (on) { if (this.on < 0 && !this.opt.crank) this.send({ t: 'run' }); else this.send({ t: 'start' }); } else if (this.on > 0) this.send({ t: 'stop' }); this.on = on; }
    let side = 0, facing = -1;
    if (cam && state.rPos && state.fwd) { const dx = state.rPos.x - cam.x, dz = state.rPos.z - cam.z, d = Math.hypot(dx, dz) || 1, f = state.fwd; facing = -(f.x * dx + f.z * dz) / d; side = (f.z * dx - f.x * dz) / d; }
    this.set(IX.rpm, state.rpm); this.set(IX.throttle, state.throttle); this.set(IX.load, state.engineLoad); this.set(IX.boost, state.boost); this.set(IX.speed, state.vLong); this.set(IX.gear, state.gear); this.set(IX.shifting, state.shifting);
    this.set(IX.clutch, state.clutch ?? 0); this.set(IX.limiter, state.limiter ? 1 : 0); this.set(IX.nitro, state.nitroOn ? 1 : 0); this.set(IX.damage, state.damage ? state.damage.engine : 0);
    this.set(IX.interior, view === 'interior' ? 1 : 0); this.set(IX.gain, this.gain); this.set(IX.doppler, doppler); this.set(IX.distance, distance); this.set(IX.side, side); this.set(IX.facing, facing);
  }

  /** Starter motor, first ignition, flare, idle. update() does this by itself when state.engineOn changes. */
  start(): void { this.on = 1; this.send({ t: 'start' }); }
  stop(): void { this.on = 0; this.send({ t: 'stop' }); }
  /** An overrun bang, 0..1; pair it with the flame. */
  bang(strength: number): void { this.send({ t: 'bang', v: strength }); }
  blowoff(strength: number): void { this.send({ t: 'blowoff', v: strength }); }

  /** New upgrades. After an engine swap also pass the engine that is in the car now. Fades over about 40 ms, no click. */
  setConfig(config: Partial<CarConfig> | null, engine?: EngineSpec): void { this.config = config; if (engine) this.src = { ...this.src, engine }; this.send({ t: 'model', m: modelOf(this.src, config, !!config?.perf?.swap) }); }
  /** Another car on the same voice (garage, pooled rivals). */
  setSpec(spec: EngineSpec | VoiceSource, config: Partial<CarConfig> | null = null): void { this.src = sourceOf(spec); this.setConfig(config); }

  /** Direct access for the lab and for tests. */
  input(k: keyof EngineInput, v: number): void { this.set(IX[k], v); }
  tell(m: ToWorklet): void { this.send(m); }

  dispose(): void { if (this.dead) return; this.dead = true; this.send({ t: 'dispose' }); this.node?.disconnect(); this.output.disconnect(); this.node = null; this.queue.length = 0; this.send = () => {}; }

  private set(i: number, v: number): void { if (Math.abs(v - this.last[i]!) <= EPS[i]! || !Number.isFinite(v)) return; this.last[i] = v; const p = this.params[i]; if (p) p.value = v; }
  private options(): WorkletOptions { return { model: modelOf(this.src, this.config, !!this.config?.perf?.swap), lite: !!this.opt.lite, seed: this.opt.seed ?? 1 + ((Math.random() * 1e6) | 0), running: false, steady: false, autoPops: this.opt.pops !== 'events' }; }

  private attach(ctx: BaseAudioContext): void {
    const node = new AudioWorkletNode(ctx, 'metalrim-engine', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2], processorOptions: this.options() }); this.node = node;
    node.onprocessorerror = () => console.error('[engine-audio] processor stopped'); node.port.onmessage = (e: MessageEvent<Gauges>) => this.onGauges?.(e.data);
    this.params = INPUTS.map(([k]) => node.parameters.get(k)!); this.begin((m) => node.port.postMessage(m)); node.connect(this.output);
  }
  /** http on a phone has no AudioWorklet. The same synth then runs in a ScriptProcessor: more latency, same sound. */
  private async fallback(ctx: BaseAudioContext): Promise<void> {
    const { EngineSynth } = await import('./synth.ts'); if (this.dead) return; const o = this.options(), s = new EngineSynth(ctx.sampleRate, o.model, o), node = ctx.createScriptProcessor(1024, 0, 2); s.autoPops = o.autoPops; this.node = node;
    node.onaudioprocess = (e) => { const b = e.outputBuffer; if (!s.silent) s.process(b.getChannelData(0), b.getChannelData(1), b.length); };
    this.params = INPUTS.map(([k]) => ({ set value(v: number) { s.in[k] = v; } }) as { value: number });
    this.begin((m) => { if (m.t === 'model') s.setModel(m.m); else if (m.t === 'bang' || m.t === 'blowoff') s[m.t](m.v); else if (m.t === 'start' || m.t === 'stop' || m.t === 'run') s[m.t](); }); node.connect(this.output);
  }
  private begin(send: (m: ToWorklet) => void): void {
    this.send = send; for (let i = 0; i < this.params.length; i++) if (!Number.isNaN(this.last[i]!)) this.params[i]!.value = this.last[i]!; for (const m of this.queue) if (m.t !== 'model') send(m); this.queue.length = 0; if (this.onGauges) send({ t: 'gauges', v: true });
  }
}

/* ------------------------------------------------ loops for ordinary traffic ------------------------------------------------ */
export interface EngineLoop { buffer: AudioBuffer; rpm: number }
/** on = pulling, off = rolling with a closed throttle. All loops have the same loudness relations as the live voice. */
export interface EngineLoops { idle: EngineLoop; on: EngineLoop[]; off: EngineLoop[]; idleRpm: number; redline: number }
export interface LoopOptions { config?: Partial<CarConfig> | null; sampleRate?: number; seconds?: number; channels?: 1 | 2; lite?: boolean }

/** Render idle, low, mid and high loops (load on and off) off the main thread. Takes about half a second; keep the result. */
export async function renderLoops(spec: EngineSpec | VoiceSource, o: LoopOptions = {}): Promise<EngineLoops> {
  const src = sourceOf(spec), e = src.engine, fs = o.sampleRate ?? 44100, model = modelOf(src, o.config, !!o.config?.perf?.swap), revs = e.type === 'EV' ? 1 : model.layout.revs, want = o.seconds ?? 0.7, ch = o.channels ?? 1;
  const WARM = 0.45, FADE = Math.round(0.03 * fs), Q = 128, idle = Math.max(e.idle, 0), at = (x: number): number => idle + x * (e.redline - idle);
  const plan = [{ rpm: idle, thr: 0 }, ...[0.16, 0.42, 0.8].flatMap((x) => [{ rpm: at(x), thr: 0.85 }, { rpm: at(x), thr: 0 }])].map((s) => {
    // nudge the speed so that one engine cycle is a whole number of samples; the loop is then a whole number of identical phases
    const cycle = s.rpm > 0 ? Math.round((revs * 60 * fs) / s.rpm) : Math.round(fs * want), rpm = s.rpm > 0 ? (revs * 60 * fs) / cycle : 0, len = cycle * Math.max(1, Math.round((want * fs) / cycle)); return { ...s, rpm, len, start: 0 };
  });
  let t = 0; for (const s of plan) { s.start = t; t += Math.ceil((WARM * fs + FADE + s.len) / Q) * Q; }
  const ctx = new OfflineAudioContext(ch, t, fs); await loadEngineWorklet(ctx);
  const node = new AudioWorkletNode(ctx, 'metalrim-engine', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2], processorOptions: { model, lite: !!o.lite, seed: 7, running: true, steady: true, autoPops: false } satisfies WorkletOptions });
  const set = (k: keyof EngineInput, v: number, frame: number): void => { node.parameters.get(k)!.setValueAtTime(v, frame / fs); }, base = defaultInput(); for (const [k] of INPUTS) set(k, base[k], 0);
  const wheel = (2 * Math.PI * (src.tyre?.radiusR ?? 0.32)) / 60 / 8; for (const s of plan) { set('rpm', s.rpm, s.start); set('throttle', s.thr, s.start); set('load', s.thr, s.start); set('boost', s.thr * 0.7, s.start); set('speed', s.rpm > idle || !idle ? s.rpm * wheel : 0, s.start); }
  node.connect(ctx.destination); const all = await ctx.startRendering();
  const loops = plan.map((s): EngineLoop => {
    const buffer = new AudioBuffer({ length: s.len, numberOfChannels: ch, sampleRate: fs }), from = s.start + Math.ceil(WARM * fs) + FADE;
    for (let c = 0; c < ch; c++) { const x = all.getChannelData(c), y = buffer.getChannelData(c); y.set(x.subarray(from, from + s.len)); for (let k = 0; k < FADE; k++) { const w = k / FADE, i = s.len - FADE + k; y[i] = x[from + i]! * (1 - w) + x[from - FADE + k]! * w; } }
    return { buffer, rpm: s.rpm };
  });
  return { idle: loops[0]!, on: [loops[1]!, loops[3]!, loops[5]!], off: [loops[2]!, loops[4]!, loops[6]!], idleRpm: idle, redline: e.redline };
}

/** Plays a loop set: neighbouring loops are cross-faded by engine speed and load and retuned with playbackRate. */
export class LoopVoice {
  readonly output: GainNode; private list: { n: AudioBufferSourceNode; g: GainNode; rpm: number; load: number }[] = [];
  constructor(ctx: BaseAudioContext, loops: EngineLoops) {
    this.output = ctx.createGain(); const add = (l: EngineLoop, load: number): void => { const n = ctx.createBufferSource(), g = ctx.createGain(); n.buffer = l.buffer; n.loop = true; g.gain.value = 0; n.connect(g).connect(this.output); n.start(0, Math.random() * l.buffer.duration); this.list.push({ n, g, rpm: Math.max(l.rpm, 200), load }); };
    add(loops.idle, -1); loops.on.forEach((l) => add(l, 1)); loops.off.forEach((l) => add(l, 0));
  }
  /** Once per frame. `load` 0..1. */
  update(rpm: number, load: number, gain = 1, doppler = 1): void {
    const L = this.list, r = Math.max(rpm, 200), a = Math.log(r); let hi = 1; while (hi < 4 && L[hi]!.rpm < r) hi++; const lo = hi - 1, top = hi === 4, x0 = Math.log(L[lo]!.rpm), x = top ? 0 : Math.min(1, Math.max(0, (a - x0) / (Math.log(L[hi]!.rpm) - x0)));
    for (let i = 0; i < L.length; i++) {
      const s = L[i]!, k = i > 3 ? i - 3 : i, w = k === lo ? Math.cos((x * Math.PI) / 2) : k === hi && !top ? Math.sin((x * Math.PI) / 2) : 0, v = i === 0 ? w : w * (s.load ? Math.sqrt(load) : Math.sqrt(1 - load));
      s.g.gain.value = v * gain; if (v > 0) s.n.playbackRate.value = (r / s.rpm) * doppler;
    }
  }
  dispose(): void { for (const s of this.list) { try { s.n.stop(); } catch { /* never started */ } s.n.disconnect(); s.g.disconnect(); } this.list.length = 0; this.output.disconnect(); }
}
