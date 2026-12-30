// EngineSynth: a small real-time gas-dynamics model of an engine. Pure TypeScript without any browser API, so exactly the same code runs
// in the AudioWorklet, in an OfflineAudioContext and in Node (tools/audio/engine).
//
// What is simulated, sample by sample:
//   crank angle -> every chamber fires, opens its exhaust valve at its real angle and empties through a nonlinear orifice into its own primary pipe
//   -> collector -> (turbine) -> merge -> mid pipe -> X-pipe -> two-chamber muffler -> tail pipe -> radiation.
// All pipes are bidirectional waveguides, so pulses reflect, interfere and resonate as they do in metal. Because the cylinder pressure at valve
// opening follows charge, combustion and misfires, load, idle lope, overrun and limiter need no extra samples or tricks: they come out of the gas.
// The other sources (intake runners, valve train, turbo, supercharger, gears, starter, electric motor) are added as separate buses.
//
// Rules for this file: no allocation after setModel(), no Math.random (seeded), every feedback loop is kept away from denormals.
import { EvSynth } from './ev.ts';
import { defaultInput, type EngineInput, type EngineModel } from './model.ts';

const SUB = 32;                                   // samples between control updates (0.67 ms at 48 kHz)
const BLK = 8;                                    // samples per block inside the pipe network
const MAX_CH = 16, MAX_PIPE = 16, MAX_COLL = 4, MAX_BANG = 6;
const PB = 8, PSIZE = 1 << PB, PMASK = PSIZE - 1; // primaries: up to 255 samples
const LB = 10, LSIZE = 1 << LB, LMASK = LSIZE - 1; // long pipes: up to 1023 samples
const T = 256;                                    // resolution of the valve and piston tables
const TAU = Math.PI * 2;
const SHOCK = 0.0006;                             // s: most a wave front may gain in the long pipe at 1 atm
const FRONT = 0.62, TAIL = 0.4;                   // samples per sample: how fast steepening may move a read position (limits aliasing)
const TINY = 1e-18;                               // keeps recursive filters out of the denormal range
const SN = 4096; const SINE = new Float64Array(SN + 2); for (let i = 0; i < SN + 2; i++) SINE[i] = Math.sin((i / SN) * TAU);
/** Sine of a phase given in turns, 0 <= p < 1. */
const sin1 = (p: number): number => { const x = p * SN, i = x | 0; return SINE[i]! + (SINE[i + 1]! - SINE[i]!) * (x - i); };
const sat = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const frac = (v: number): number => v - Math.floor(v);

/** Second-order filter bank with preallocated state: b0 b1 b2 a1 a2 z1 z2 per filter. */
const BQ = 7;
type Kind = 'low' | 'high' | 'band' | 'peak' | 'lowShelf' | 'highShelf';
function biquad(a: Float64Array, idx: number, kind: Kind, hz: number, fs: number, q: number, db = 0): void {
  const o = idx * BQ, w = TAU * Math.min(0.47, Math.max(1e-5, hz / fs)), c = Math.cos(w), s = Math.sin(w), al = s / (2 * q), A = Math.pow(10, db / 40);
  let b0 = 1, b1 = 0, b2 = 0, a0 = 1, a1 = 0, a2 = 0;
  if (kind === 'low') { b0 = b2 = (1 - c) / 2; b1 = 1 - c; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
  else if (kind === 'high') { b0 = b2 = (1 + c) / 2; b1 = -(1 + c); a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
  else if (kind === 'band') { b0 = al; b2 = -al; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
  else if (kind === 'peak') { b0 = 1 + al * A; b1 = -2 * c; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * c; a2 = 1 - al / A; }
  else {
    const k = 2 * Math.sqrt(A) * al, p = A + 1, m = A - 1;
    if (kind === 'lowShelf') { b0 = A * (p - m * c + k); b1 = 2 * A * (m - p * c); b2 = A * (p - m * c - k); a0 = p + m * c + k; a1 = -2 * (m + p * c); a2 = p + m * c - k; }
    else { b0 = A * (p + m * c + k); b1 = -2 * A * (m + p * c); b2 = A * (p + m * c - k); a0 = p - m * c + k; a1 = 2 * (m - p * c); a2 = p - m * c - k; }
  }
  a[o] = b0 / a0; a[o + 1] = b1 / a0; a[o + 2] = b2 / a0; a[o + 3] = a1 / a0; a[o + 4] = a2 / a0;
}

/* Half-band interpolator used when the core runs at half the output rate (rivals, police, 96 kHz devices). */
const HB = 6; const HALF = new Float64Array(HB);
{ let sum = 0; for (let k = 0; k < HB; k++) { const x = (k + 0.5) * Math.PI, w = 0.5 + 0.5 * Math.cos((Math.PI * (k + 0.5)) / HB); HALF[k] = (Math.sin(x) / x) * w; sum += HALF[k]!; } for (let k = 0; k < HB; k++) HALF[k]! *= 0.5 / sum; }

export type Phase = 'off' | 'crank' | 'catch' | 'run' | 'stop';
/** steady = no hunting and instant pipe temperatures, so that a recording of whole engine cycles loops without a seam. */
export interface SynthOptions { lite?: boolean; seed?: number; running?: boolean; steady?: boolean }

export class EngineSynth {
  /** Write the driving state here at any rate; it is smoothed inside. */
  readonly in: EngineInput = defaultInput();
  /** Bus trims for tools and tests (solo / mute). */
  readonly trim = { exhaust: 1, intake: 1, mech: 1, forced: 1, gear: 1 };
  /** false = pops only come from bang(); use it when the simulation owns the flames. */
  autoPops = true;
  /** 0 disables everything random (order and aliasing tests). */
  chaos = 1;
  /** Read-only gauges. */
  rpm = 0; shaft = 0; level = 0; phase: Phase = 'off'; bangs = 0;

  readonly rate: number; readonly core: number; readonly lite: boolean; readonly steady: boolean; private readonly decim: number; private readonly dt: number;
  private m!: EngineModel; private next: EngineModel | null = null; private duck = 1; private ev: EvSynth | null = null;

  /* output fifo */
  private bufL: Float64Array; private bufR: Float64Array; private rd = 0; private avail = 0;
  private upL = new Float64Array(HB * 2 + SUB * 2); private upR = new Float64Array(HB * 2 + SUB * 2);

  /* smoothed controls */
  private r1 = 0; private thr = 0; private load = 0; private boost = 0; private speed = 0; private map = 0.33; private view = 0; private gain = 0; private dop = 1; private dist = 6; private side = 0; private face = -1; private nitro = 0; private dmg = 0;
  private fresh = true; private loadSeen = false; private rate1 = 0; private rPrev = 0; private shiftPrev = 0; private thrPrev = 0; private thrPeak = 0;
  private tGas = 320; private tPipe = 320; private clock = 0; private jit = 0; private jitT = 0; private lopePh = 0; private wob = 0;
  private chop = 0; private limHold = 0; private limDip = 0; private shiftCut = 0; private popHeat = 0; private popGate = 0; private lag = 0;
  private cut = 0; private cutFuel = 0; private fuelOff = false; private chopHz = 15; private cv = 0.05; private missP = 0; private idleN = 0;
  private stateT = 0; private catchBurn = 1; private ext = 0; private own = 0; private crankPh = 0;

  /* crank and events */
  private ph = 0; private dph = 0; private dphT = 0; private base = 0; private evAt = 0; private evI = 0; private nEv = 0;
  private evPos = new Float64Array(MAX_CH * 3); private evKind = new Uint8Array(MAX_CH * 3); private evCh = new Uint8Array(MAX_CH * 3);
  private nCh = 0; private nP = 0; private nG = 0; private nL = 0;
  private burn = new Float64Array(MAX_CH); private dev = new Float64Array(MAX_CH); private rich = new Float64Array(MAX_CH); private fuel = new Float64Array(MAX_CH); private amp = new Float64Array(MAX_CH);
  private pipeOf = new Int32Array(MAX_CH); private collOf = new Int32Array(MAX_PIPE); private lineOf = new Int32Array(MAX_COLL);
  private exN = 0; private exCh = new Int32Array(MAX_CH + 2); private exX = new Float64Array(MAX_CH + 2); private P = new Float64Array(MAX_CH); private FL = new Float64Array(MAX_CH); private bk = new Float64Array(MAX_PIPE); private shared = false;
  private inN = 0; private inCh = new Int32Array(MAX_CH + 2); private inX = new Float64Array(MAX_CH + 2); private inA = new Float64Array(MAX_CH);
  private invEx = 1; private invIn = 1; private tickIn = 0; private knockIn = 0;
  private AT = new Float64Array(2 * (T + 2)); private cam = 0; private exO = new Int32Array(MAX_CH); private VT = new Float64Array(T + 2); private DT = new Float64Array(T + 2); private IT = new Float64Array(T + 2); private RT = new Float64Array(T + 2);

  /* waveguides */
  private w = 0; private w2 = 0;
  private pf = new Float64Array(MAX_PIPE << PB); private pb = new Float64Array(MAX_PIPE << PB); private pY = new Float64Array(MAX_PIPE); private pS = new Float64Array(MAX_PIPE); private pIn = new Float64Array(MAX_PIPE * BLK); private src = new Float64Array(MAX_PIPE * BLK); private yb = new Float64Array(MAX_PIPE * BLK); private Dp = new Float64Array(MAX_PIPE); private len = new Float64Array(MAX_PIPE);
  private sf = new Float64Array(MAX_COLL << LB); private sb = new Float64Array(MAX_COLL << LB); private sY = new Float64Array(MAX_COLL); private sT = new Float64Array(MAX_COLL); private sIn = new Float64Array(MAX_COLL * BLK); private sOut = new Float64Array(MAX_COLL * BLK); private Ds = new Float64Array(MAX_COLL); private nIn = new Float64Array(MAX_COLL); private sum = new Float64Array(MAX_COLL * BLK);
  private mf = new Float64Array(2 << LB); private mb = new Float64Array(2 << LB); private af = new Float64Array(2 << LB); private ab = new Float64Array(2 << LB); private nf = new Float64Array(2 << PB); private nb = new Float64Array(2 << PB);
  private cf = new Float64Array(2 << LB); private cb = new Float64Array(2 << LB); private tf = new Float64Array(2 << LB); private tb = new Float64Array(2 << LB);
  private mY = new Float64Array(2); private mS = new Float64Array(2); private a1 = new Float64Array(2); private a2 = new Float64Array(2); private rl = new Float64Array(2); private hp = new Float64Array(2); private jn = new Float64Array(2); private jm = new Float64Array(2); private lineIn = new Float64Array(2 * BLK); private mv = new Float64Array(2 * BLK); private bang2 = new Float64Array(2 * BLK); private hot = false; private block = 1; private ddph = 0; private lineN = new Float64Array(2);
  private Dm = 60; private D1 = 40; private Dn = 10; private D2 = 30; private Dt = 30;
  /* bangs: unburned mixture that lights in the hot pipe */
  private bN = 0; private bT = new Float64Array(MAX_BANG); private bA = new Float64Array(MAX_BANG); private bR = new Float64Array(MAX_BANG); private bD = new Float64Array(MAX_BANG); private bE = new Float64Array(MAX_BANG); private bL = new Int32Array(MAX_BANG);

  /* per-chunk signals */
  private xl = new Float64Array(SUB); private xr = new Float64Array(SUB); private qi = new Float64Array(SUB); private tk = new Float64Array(SUB); private kn = new Float64Array(SUB); private wh = new Float64Array(SUB); private la = new Float64Array(SUB); private ra = new Float64Array(SUB); private it = new Float64Array(SUB); private me = new Float64Array(SUB); private fo = new Float64Array(SUB); private ge = new Float64Array(SUB); private env = new Float64Array(SUB); private ol = new Float64Array(SUB); private or = new Float64Array(SUB);

  /* intake */
  private rf = new Float64Array(PSIZE); private rb = new Float64Array(PSIZE); private du = new Float64Array(LSIZE); private iy = new Float64Array(8); private Dr = 60; private Dd = 100; private iw = 0; private thG = 0;
  /* mechanics, forced induction, gears */
  private res = new Float64Array(5 * 5); private pc = new Float64Array(16); private nz = new Float64Array(8); private shaftV = 0; private bovT = 9; private bovA = 0; private fluPh = 0; private meshG = 0; private diffG = 0; private meshHz = 0; private diffHz = 0; private gateN = 0;
  private startG = 0; private coolT = 99;
  /* listener */
  private eq = new Float64Array(BQ * 16); private lv = 0; private lvE = 0; private lg = 1; private plan = 1; private hL = 0; private hR = 0; private glide = new Float64Array(12); private gr = new Float64Array(LSIZE * 2); private gw = 0; private dcx = 0; private dcy = 0; private dcxr = 0; private dcyr = 0; private lpHz = 0; private airY0 = 0; private airY1 = 0; private inY = 0; private meY = 0; private geY = 0;

  /** Filter coefficients and reflection factors that only change with the model. */
  private co = new Float64Array(16);
  private rnd = 1; private rnd2 = 2; private eddy = 0; private earL = 0; private earR = 0;

  /* coefficients that only depend on the core rate */
  private kFast: number; private k10: number; private k30: number; private k80: number; private kSlow: number;

  constructor(sampleRate: number, model: EngineModel, o: SynthOptions = {}) {
    this.rate = sampleRate; this.lite = !!o.lite; this.steady = !!o.steady;
    // The core always runs near 48 kHz (24 kHz for the cheap variant); faster devices get a clean interpolation instead of a bigger bill.
    let d = 1; while (sampleRate / d > 50000) d *= 2; if (this.lite) d *= 2;
    this.decim = d; this.core = sampleRate / d; this.dt = SUB / this.core;
    this.bufL = new Float64Array(SUB * d); this.bufR = new Float64Array(SUB * d);
    const k = (tau: number): number => 1 - Math.exp(-this.dt / tau);
    this.kFast = k(0.007); this.k10 = k(0.01); this.k30 = k(0.03); this.k80 = k(0.08); this.kSlow = k(0.35);
    this.rnd = ((o.seed ?? 1) * 7919 + 12345) | 0; this.rnd2 = ((o.seed ?? 1) * 104729 + 54321) | 0;
    this.apply(model); if (o.running) { this.phase = 'run'; this.ext = 1; }
  }

  /* ------------------------------------------------------------------ control surface ------------------------------------------------------------------ */
  /** Change the engine or its upgrades while running: ducks for a few milliseconds, swaps, fades back in. */
  setModel(m: EngineModel): void { this.next = m; }
  /** Starter motor, then the engine catches. */
  start(): void { if (this.phase === 'run' || this.phase === 'crank' || this.phase === 'catch') return; this.phase = 'crank'; this.stateT = 0; this.ext = 0; this.catchBurn = 0; this.startG = 1; if (this.phase === 'crank' && this.own < 1) this.own = 1; }
  stop(): void { if (this.phase === 'off' || this.phase === 'stop') return; this.own = this.rpm; this.phase = 'stop'; this.stateT = 0; this.coolT = 0; }
  /** Skip the start sequence (respawn, rivals). */
  run(): void { this.phase = 'run'; this.ext = 1; this.catchBurn = 1; this.startG = 0; }
  /** A backfire ordered from outside, 0..1. */
  bang(strength: number): void { this.ignite(sat(strength) * 0.8 + 0.1, 0, this.nL > 1 && this.rand() < 0.5 ? 1 : 0); }
  /** Blow-off ordered from outside. Ignored while one is already on its way out (the synth also notices a lifted throttle by itself). */
  blowoff(strength: number): void { if (this.m.bov && this.bovT > 0.4) { this.bovT = 0; this.bovA = sat(strength); this.fluPh = 0; } }

  /** True when there is nothing to hear and nothing about to start: the worklet skips the work then. */
  get silent(): boolean { return (this.phase === 'off' && this.level < 2e-5 && this.coolT > 25) || (this.gain < 1e-4 && this.in.gain < 1e-4 && !this.fresh); }

  /** Fill n stereo frames. Works with any block size. */
  process(L: Float32Array, R: Float32Array, n: number): void {
    let o = 0;
    while (o < n) {
      if (this.avail === 0) { this.chunk(); this.rd = 0; this.avail = SUB * this.decim; }
      const c = Math.min(n - o, this.avail), a = this.bufL, b = this.bufR, r = this.rd;
      for (let i = 0; i < c; i++) { L[o + i] = a[r + i]!; R[o + i] = b[r + i]!; }
      this.rd += c; this.avail -= c; o += c;
    }
  }

  /* ------------------------------------------------------------------ set-up ------------------------------------------------------------------ */
  private rand(): number { this.rnd = (Math.imul(this.rnd, 1664525) + 1013904223) | 0; return (this.rnd >>> 0) * 2.3283064365386963e-10; }
  /** Bell-shaped random number, sigma about 1, bounded to +-3. */
  private gauss(): number { return (this.rand() + this.rand() + this.rand() - 1.5) * 2; }

  private apply(m: EngineModel): void {
    this.m = m; const fs = this.core, L = m.layout; let seed = m.seed | 0 || 1; const fixed = (): number => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed / 0x7fffffff) * 2 - 1; };
    if (m.ev) { this.ev ??= new EvSynth(fs); this.ev.set(m); this.nCh = this.nP = this.nG = this.nL = 0; } else this.ev = null;
    const nCh = m.ev ? 0 : L.fire.length; this.nCh = nCh; this.nG = m.ev ? 0 : L.line.length; this.nP = m.ev ? 0 : this.lite ? this.nG : L.group.length; this.nL = m.ev ? 0 : this.lite ? 1 : Math.max(...L.line) + 1;
    this.nIn.fill(0); this.lineN.fill(0);
    for (let p = 0; p < this.nP; p++) { const g = this.lite ? p : L.group[p]!; this.collOf[p] = g; this.nIn[g]!++; this.len[p] = (m.primary[p] ?? m.primary[0] ?? 0.5) * (1 + (this.lite ? 0 : 0.03 * m.spread * 10 * fixed())); }
    for (let g = 0; g < this.nG; g++) { this.lineOf[g] = this.lite ? 0 : L.line[g]!; this.lineN[this.lineOf[g]!]!++; }
    for (let c = 0; c < nCh; c++) { this.pipeOf[c] = this.lite ? L.group[L.pipe[c]!]! : L.pipe[c]!; this.amp[c] = 1 + m.spread * fixed(); this.burn[c] = 1; }
    const co = this.co, lp = (hz: number): number => 1 - Math.exp((-TAU * hz) / fs), yM = m.yMid, kV = lp(m.turbHz);
    // The cheap variant lets a whole collector share one primary. Its pulses would meet a wider opening there, so they are scaled to what the real junction passes on.
    co[0] = this.lite && nCh ? (1 + m.yColl) / (L.group.length / L.line.length + m.yColl) : 1; co[1] = lp(m.lossHz * 1.6); co[2] = lp(m.lossHz); co[3] = lp(m.soakHz); co[4] = lp(mix(12000, 1500, m.turbine));
    co[5] = (yM - m.area1) / (yM + m.area1); co[6] = (yM - m.area2) / (yM + m.area2); co[7] = lp(m.mouthHz * 1.1); co[8] = lp(m.mouthHz); co[9] = lp(850); co[10] = lp(140); co[11] = kV; co[12] = Math.sqrt((2 - kV) / kV); co[13] = nCh ? (4 / Math.max(3, (nCh * 2) / L.revs / (Math.max(...L.line) + 1))) ** 2 : 0; // tail pipes are sized for the cylinders they serve, so the jet does not grow with their number
    // one sorted event list per cycle: 0 = combustion, 1 = exhaust valve opens, 2 = intake valve opens
    const cyc = L.revs * 360, list: [number, number, number][] = [];
    for (let c = 0; c < nCh; c++) { const f = L.fire[c]!; list.push([frac(f / cyc), 0, c], [frac((f + m.evo) / cyc), 1, c], [frac((f + m.ivo) / cyc), 2, c]); }
    list.sort((a, b) => a[0] - b[0]); this.nEv = list.length; list.forEach((e, i) => { this.evPos[i] = e[0]; this.evKind[i] = e[1]; this.evCh[i] = e[2]; });
    this.evI = 0; this.base = 0; while (this.evI < this.nEv && this.evPos[this.evI]! <= this.ph) this.evI++; if (this.evI >= this.nEv) { this.evI = 0; this.base = 1; } this.evAt = this.nEv ? this.base + this.evPos[this.evI]! : 9; this.exN = this.inN = 0; this.FL.fill(0);
    this.shared = nCh > this.nP; // several chambers on one pipe: their flows have to see each other or the port overlap creates energy
    this.invEx = cyc / m.exDur; this.invIn = cyc / m.inDur;
    // valve and piston tables over the time the valve is open. A rotary chamber sees 270 degrees of shaft per stroke instead of 180.
    const st = L.revs === 3 ? 2 / 3 : 1, vc = 1 / (m.cr - 1), rod = 0.28;
    for (let i = 0; i <= T + 1; i++) {
      const x = Math.min(1, i / T), w = 4 * x * (1 - x);
      const lift = Math.pow(w, 2 - 1.2 * m.exFlank); this.AT[i] = m.valve * lift * (1.6 - 0.6 * lift); { const l2 = Math.pow(w, 2 - 1.2 * sat(m.exFlank + 0.32)); this.AT[i + T + 2] = 1.3 * m.valve * l2 * (1.6 - 0.6 * l2); } // the wild cam: opens faster and further
      let th = ((m.evo + x * m.exDur) * st * Math.PI) / 180; this.VT[i] = 1 / (vc + 0.5 * (1 - Math.cos(th)) + 0.25 * rod * Math.sin(th) ** 2); this.DT[i] = 0.5 * Math.sin(th) * (1 + rod * Math.cos(th)) * ((m.exDur * st * Math.PI) / 180);
      th = ((m.ivo + x * m.inDur) * st * Math.PI) / 180; const open = 1 - (1 - Math.min(1, x / 0.3)) ** 2, shut = Math.min(1, (1 - x) / 0.07), s = Math.sin(Math.min(Math.PI, th - (st * 360 * Math.PI) / 180 + 0.25)); this.IT[i] = open * shut * shut * (3 - 2 * shut) * (0.3 + 0.7 * Math.sqrt(Math.max(0, s))); // the column rams on after bottom dead centre until the valve cuts it off
      this.RT[i] = x < 0.24 ? Math.sin((x / 0.24) * Math.PI) ** 2 : 0;                                                     // exhaust gas blown back into the vacuum of a closed throttle
    }
    // mechanical resonators: three for valve gear, two for the block
    for (let i = 0; i < 5; i++) { const hz = i < 3 ? m.tickHz[i]! : m.knockHz * (i === 3 ? 1 : 1.83), q = i < 3 ? 4.5 : 4, r = Math.exp((-Math.PI * hz) / q / fs), o = i * 5; this.res[o] = 2 * r * Math.cos((TAU * hz) / fs); this.res[o + 1] = -r * r; this.res[o + 2] = (1 - r * r) * 0.5; }
    // exhaust tone, left and right
    for (let c = 0; c < 2; c++) { const o = c * 4; biquad(this.eq, o, 'lowShelf', m.bassHz, fs, 0.7, m.bassDb); biquad(this.eq, o + 1, 'peak', m.bodyHz, fs, m.bodyQ, m.bodyDb); biquad(this.eq, o + 2, 'peak', m.edgeHz, fs, m.edgeQ, m.edgeDb); biquad(this.eq, o + 3, 'highShelf', 5200, fs, 0.7, m.airDb); }
    biquad(this.eq, 10, 'peak', m.boomHz, fs, 3.2, 0); this.lpHz = 0;
  }

  /** Put burning mixture into exhaust line `line`, `wait` seconds from now. */
  private ignite(a: number, wait: number, line: number): void {
    if (this.bN >= MAX_BANG || this.m.ev) return; const i = this.bN++, fs = this.core;
    this.bT[i] = -wait * fs; this.bA[i] = a; this.bE[i] = 0; this.bL[i] = line;
    this.bR[i] = 1 / Math.max(5, fs * (0.00012 + 0.0004 * this.rand() + 0.0002 * a)); this.bD[i] = Math.exp(-1 / (fs * (0.0008 + 0.0022 * a * (0.5 + this.rand())))); this.bangs++;
  }

  /** With probability p one crack of about the given strength follows a moment later, sometimes two. */
  private crack(p: number, a: number): void { if (!this.autoPops) p *= 0.25; for (let k = 0; k < 2; k++) if (this.rand() < p * (k ? 0.35 : 1)) this.ignite(a * (0.3 + 0.9 * this.rand()), 0.004 + 0.03 * this.rand(), this.nL > 1 && this.rand() < 0.5 ? 1 : 0); }

  /* ------------------------------------------------------------------ control rate ------------------------------------------------------------------ */
  private chunk(): void {
    if (this.next) { this.duck -= this.dt / 0.012; if (this.duck <= 0) { this.duck = 0; this.apply(this.next); this.next = null; } } else if (this.duck < 1) this.duck = Math.min(1, this.duck + this.dt / 0.025);
    this.control();
    if (this.ev) { this.ev.render(this.in, this.rpm, this.thr, this.load, this.speed, this.phase === 'run' || this.phase === 'catch' ? 1 : 0, this.xl, this.xr, SUB); this.it.fill(0); this.me.fill(0); this.fo.fill(0); }
    else { this.gas(); this.intake(); if (!this.lite) this.mechanics(); else this.me.fill(0); this.blower(); }
    this.gears(); this.listen(); this.emit();
  }

  private control(): void {
    const i = this.in, m = this.m, dt = this.dt, c = this.chaos; this.clock += dt;
    if (this.fresh) { this.fresh = false; this.r1 = this.rPrev = i.rpm; this.rpm = this.phase === 'run' ? i.rpm : 0; this.thr = i.throttle; this.speed = i.speed; this.view = i.interior; this.dist = i.distance; this.dop = i.doppler; this.side = i.side; this.face = i.facing; this.boost = i.boost; }
    // two cascaded one-poles turn the 60 Hz staircase of the game loop into a smooth glide (14 ms latency)
    this.r1 += this.kFast * (i.rpm - this.r1); const target = this.r1;
    this.thr += this.k10 * (sat(i.throttle) - this.thr); this.load += this.k10 * (sat(i.load) - this.load); if (i.load > 0.1) this.loadSeen = true;
    this.boost += this.k30 * (sat(i.boost) - this.boost); this.speed += this.k30 * (i.speed - this.speed); this.view += this.k30 * (sat(i.interior) - this.view); this.gain += this.k30 * (i.gain - this.gain);
    this.dop += this.k30 * (Math.min(1.6, Math.max(0.6, i.doppler)) - this.dop); this.dist += this.k80 * (i.distance - this.dist); this.side += this.k80 * (i.side - this.side); this.face += this.k80 * (i.facing - this.face); this.nitro += this.k80 * (i.nitro - this.nitro); this.dmg += this.k80 * (sat(i.damage) - this.dmg);

    let rpm = target, burnOn = 1, thr = this.thr; this.stateT += dt;
    if (this.phase === 'crank') {
      // the starter fights every compression stroke
      const n = Math.max(1, this.nCh), hump = 1 - 0.34 * (0.5 + 0.5 * Math.cos(TAU * frac(this.ph * n))); const want = m.crankRpm * hump * Math.min(1, this.stateT / 0.12);
      this.own += (want - this.own) * Math.min(1, dt / 0.018); rpm = this.own; burnOn = 0; thr = 0.05;
      if (this.stateT > m.crankTime || m.ev) { this.phase = 'catch'; this.stateT = 0; this.catchBurn = 0.25; }
    } else if (this.phase === 'catch') {
      // first cylinders light, revs flare and settle
      this.catchBurn = Math.min(1, this.catchBurn + (dt / 0.28) * (1 - 0.6 * m.cold)); this.startG = Math.max(0, this.startG - dt / 0.09);
      const flare = m.idle * (1.25 + 0.75 * (1 - m.cold)) + 260, want = this.stateT < 0.42 ? flare : mix(flare, m.idle, sat((this.stateT - 0.42) / 0.7));
      this.own += (want - this.own) * Math.min(1, dt / (this.stateT < 0.42 ? 0.13 : 0.2)); this.ext = sat((this.stateT - 0.8) / 0.4); rpm = mix(this.own, target, this.ext); thr = Math.max(thr, 0.22 * (1 - sat((this.stateT - 0.25) / 0.5)));
      if (this.stateT > 1.2) { this.phase = 'run'; this.ext = 1; }
    } else if (this.phase === 'stop') {
      const n = Math.max(1, this.nCh); this.own -= dt * (420 + 0.9 * this.own); rpm = Math.max(0, this.own * (1 - 0.3 * sat(1 - this.own / 420) * (0.5 + 0.5 * Math.cos(TAU * frac(this.ph * n))))); burnOn = 0; thr = 0; if (this.own <= 8) { this.phase = 'off'; this.own = 0; }
    } else if (this.phase === 'off') { rpm = 0; burnOn = 0; thr = 0; this.coolT += dt; } else this.startG = 0;

    const r0 = rpm / m.redline, idleR = m.idle / m.redline;
    // revs that climb with a closed throttle while a gear is changing are a rev-matching blip
    this.rate1 += this.k10 * ((target - this.rPrev) / dt - this.rate1); this.rPrev = target; const blip = this.phase === 'run' && this.thr < 0.2 ? sat((this.rate1 - 4500) / 12000) : 0; thr = Math.max(thr, 0.7 * blip);
    this.idleN += this.k30 * (sat(1 - (r0 - idleR * 1.12) / 0.1) * sat(1 - thr * 5) - this.idleN); const idleN = this.idleN;

    /* irregular running: slow hunting, big-cam lope, limiter bounce, and the pulse of every power stroke at low revs */
    this.jitT -= dt; if (this.jitT <= 0) { this.jitT = 0.06 + 0.12 * this.rand(); this.jit = this.gauss(); }
    this.lopePh = frac(this.lopePh + dt * (1.5 + 0.5 * m.lope)); this.wob += this.k80 * (this.jit * (0.0035 + 0.011 * idleN + 0.03 * idleN * m.lope) + 0.035 * idleN * m.lope * sin1(this.lopePh) - this.wob);
    if (this.phase === 'run' && !this.steady) rpm *= 1 + c * this.wob - this.limDip;
    if (this.nCh && !this.steady) rpm *= 1 + c * (0.022 * idleN + 0.0025) * sin1(frac(this.ph * this.nCh + 0.2)) * Math.min(1, 6 / this.nCh);
    this.rpm += this.kFast * (rpm - this.rpm) * (this.phase === 'run' ? 1 : 3); if (this.phase !== 'run') this.rpm = rpm;

    /* limiter, shift cut, traction cut, launch control. Ignition stops in short bursts; what was already in the ports burns in the pipe, one or two cracks per burst */
    const limited = this.phase === 'run' && (i.limiter > 0.5 || (this.rpm > m.limiter * 1.004 && thr > 0.5)), launch = limited && this.rpm < m.limiter * 0.9; this.limHold = limited ? 0.1 : Math.max(0, this.limHold - dt);
    let cut = 0, cutFuel = 0;
    if (this.limHold > 0) {
      this.chop += dt * this.chopHz; if (this.chop >= 1) { this.chop -= 1; this.chopHz = (launch ? 15 : 11 + 8 * m.hardCut) * (0.8 + 0.4 * this.rand()); this.crack(launch ? 0.95 : 0.12 + 0.75 * m.pops * m.hardCut, launch ? 0.75 : 0.5); }
      const off = this.chop < 0.52; if (launch) cut = off ? 0.95 : 0.4; else if (off) cut = 0.45 + 0.55 * m.hardCut;
      this.limDip += this.k10 * ((off ? 0.02 : 0) * (0.4 + 0.6 * m.hardCut) - this.limDip);
    } else { this.chop = 1; this.limDip += this.k30 * -this.limDip; }
    if (i.shifting > 0 && this.shiftPrev === 0 && thr > 0.35 && m.hardCut > 0.3) { this.shiftCut = 0.045 + 0.03 * m.hardCut; this.crack(m.hardCut * (0.35 + 0.6 * m.pops), 0.7); } this.shiftPrev = i.shifting;
    if (this.shiftCut > 0) { this.shiftCut -= dt; cut = 1; }
    if (this.loadSeen && this.phase === 'run' && this.thr > 0.3 && this.load < 0.05) cut = Math.max(cut, 0.8);
    this.missP = 0.5 * this.dmg * this.dmg + 0.05 * this.dmg;

    /* overrun: fuel is shut off, but some always gets through, and it lights in a hot pipe: many small crackles, few real bangs, in flurries */
    this.thrPeak = Math.max(this.thrPeak - dt * 1.2, thr); const over = this.phase === 'run' && thr < 0.045 && r0 > idleR + 0.1; this.fuelOff = over;
    if (this.thrPrev >= 0.045 && thr < 0.045) { const heat = sat((this.thrPeak - 0.25) / 0.6) * sat((r0 - 0.3) / 0.35); this.popHeat = Math.max(this.popHeat, heat); if (m.antiLag > 0 && this.map > 1.05) this.lag = Math.max(this.lag, heat); } this.thrPrev = thr;
    this.popHeat -= this.popHeat * dt * (over ? 0.9 : 3); this.lag = Math.max(0, this.lag - dt / (over ? 1.8 : 0.25)); if (this.rand() < dt * 6) this.popGate = this.rand();
    if (over) {
      const hot = sat((this.tPipe + this.tGas - 760) / 260) * (this.autoPops ? 1 : 0.25); if (this.rand() < dt * hot * m.pops * this.popHeat * (3 + 34 * this.popGate * this.popGate)) { const u = this.rand(); this.ignite((0.07 + 0.75 * u * u * u) * (0.4 + 0.6 * this.popHeat), 0, this.nL > 1 && this.rand() < 0.5 ? 1 : 0); }
      if (this.rand() < dt * hot * 11 * m.antiLag * this.lag) this.ignite(0.3 + 0.6 * this.rand(), 0, 0); // race anti-lag keeps burning in the manifold for a while
    }
    this.cut = cut * c; if (burnOn === 0) this.cut = 1; else if (this.phase === 'catch' && this.rand() > this.catchBurn) { this.cut = Math.max(this.cut, 1 - this.catchBurn); cutFuel = 0.12; } this.cutFuel = cutFuel;

    /* charge: throttle against engine speed, plus boost */
    const area = 0.045 + 0.02 * m.lope * idleN + 2.9 * Math.pow(thr, 1.7), rr = Math.max(r0, 0.02) / area; const mapT = Math.max(0.17, 1 / Math.sqrt(1 + rr * rr)) * (1 + m.boost * this.boost) * (1 + 0.18 * this.nitro);
    this.map += this.k30 * ((this.phase === 'off' ? 1 : mapT) - this.map); this.cv = (mix(m.cvLoad, m.cvIdle, sat(idleN * 0.85 + 0.3 * sat(1 - this.map))) + 0.12 * this.dmg) * c;

    if (m.cam > 0) { if (this.rpm > m.cam && thr > 0.4) this.cam = 1; else if (this.rpm < m.cam - 220 || thr < 0.2) this.cam = 0; } else this.cam = 0;

    this.plan = mix(0.42 + 0.12 * idleN, 1, Math.pow(sat((this.map - 0.22) / 0.7), 0.7)) * Math.pow(Math.max(0.03, r0) / 0.75, 0.52); // loudness plan, 1 = full load at 75 % revs

    /* gas temperature sets the speed of sound in every pipe: notes open up under load and sag on overrun */
    const fired = burnOn && !over ? 1 - 0.7 * cut : 0, tg = (fired ? 700 + 520 * sat(this.map * 0.75) * sat(0.25 + r0) : this.phase === 'off' ? 320 : 470) * (fired ? m.hot : 1); this.tGas += (tg - this.tGas) * Math.min(1, dt / (tg > this.tGas ? 0.14 : 0.3)); this.tPipe += (0.6 * this.tGas + 110 - this.tPipe) * Math.min(1, dt / (this.steady ? 0.05 : 2.5));
    const time = this.dop * m.pitch, q = this.core / (19.54 * time), qp = q / Math.sqrt(0.93 * this.tGas), qm = q / Math.sqrt(0.42 * this.tGas + 0.45 * this.tPipe), qs = q / Math.sqrt(0.24 * this.tGas + 0.62 * this.tPipe); // samples per metre
    for (let p = 0; p < this.nP; p++) this.Dp[p] = Math.min(PSIZE - 3, Math.max(2.5, this.len[p]! * qp)); for (let g = 0; g < this.nG; g++) this.Ds[g] = Math.min(LSIZE - 3, Math.max(2.5, (m.second[g] ?? m.second[0]!) * qp * 1.05));
    this.Dm = Math.min(LSIZE - 3, Math.max(4, m.mid * qm)); this.D1 = Math.min(LSIZE - 3, Math.max(3, m.ch1 * qs)); this.Dn = Math.min(PSIZE - 3, Math.max(2, Math.round(m.neck * qs))); this.D2 = Math.min(LSIZE - 3, Math.max(3, m.ch2 * qs)); this.Dt = Math.min(LSIZE - 3, Math.max(3, m.tail * qs));
    let min = Math.min(this.Dn + 1, this.D1, this.D2, this.Dt, this.Dm * 0.4); const k = this.lite ? 1 : 1 - 0.36 * m.steep; for (let p = 0; p < this.nP; p++) min = Math.min(min, this.Dp[p]! * k); for (let g = 0; g < this.nG; g++) min = Math.min(min, this.Ds[g]!); this.block = min >= 9.5 ? 8 : min >= 5.5 ? 4 : min >= 3.5 ? 2 : 1;
    const cold = this.core / 345 / time; this.Dr = Math.min(PSIZE - 3, Math.max(3, m.runner * cold)); this.Dd = Math.min(LSIZE - 3, Math.max(3, m.duct * cold)); this.thG = 0.03 + 0.97 * Math.pow(sat(thr), 1.25);
    this.dphT = (this.rpm / 60 / m.layout.revs) * (time / this.core);

    /* turbo shaft */
    if (m.turboHz > 0) {
      // exhaust flow drives it, the compressor loads it; the simulation's boost value is the speed it has to agree with
      const flow = sat(r0) * this.map, want = Math.sqrt(sat(this.boost)) * 0.93 + 0.12 * sat(flow) + 0.05 * sat(r0 * 2), up = want > this.shaftV; this.shaftV += (want - this.shaftV) * Math.min(1, dt / (up ? 0.05 + 0.2 * m.spool : m.bov === 2 && thr < 0.1 ? 0.35 : 0.75));
      if (m.bov && this.bovT > 0.5 && this.thr < 0.12 && this.boost > 0.22 && this.shaftV > 0.45 && this.thrPeak > 0.4) { this.bovT = 0; this.bovA = sat(this.shaftV * 1.05); this.fluPh = 0; }
      this.bovT += dt; this.shaft = this.shaftV;
    }
  }

  /** One crank event. Kept out of the sample loop: it happens a few hundred times per second, not 48 000. */
  private event(dph: number): void {
    const i = this.evI, k = this.evKind[i]!, ch = this.evCh[i]!, m = this.m, late = this.ph - this.evAt;
    if (k === 0) {
      let b = 1, fuel = 0;
      if (this.cut > 0 && this.rand() < this.cut) { b = 0; fuel = this.cutFuel * (0.5 + 0.8 * this.rand()); this.rich[ch] = 0; }
      else if (this.fuelOff) b = 0;
      else {
        // a cylinder that misfired keeps its mixture and answers with a strong stroke
        const lope = m.lope * this.idleN, poor = this.chaos * (this.missP + 0.5 * lope) * (1 - this.rich[ch]!);
        if (poor > 0 && this.rand() < poor) { b = 0.05 + 0.15 * this.rand(); this.rich[ch] = 0.85; fuel = this.missP > 0.05 ? 0.35 * this.rand() : 0; }
        else { const d = this.cv * this.gauss() - 0.4 * this.dev[ch]!; this.dev[ch] = d; b = (1 + d) * (1 + 0.45 * lope * this.rich[ch]!); this.rich[ch] = 0; if (b < 0.1) b = 0.1; }
        b *= (1 + 0.15 * this.nitro) * (1 + 0.55 * this.idleN); // idle mixture burns late, so more pressure is left when the valve opens
      }
      this.burn[ch] = b; this.fuel[ch] = fuel; this.knockIn += m.knock * b * this.map * (0.65 + 0.7 * this.rand());
    } else if (k === 1) {
      if (this.exN <= MAX_CH) { const n = this.exN++; this.exCh[n] = ch; this.exX[n] = (late - dph) * this.invEx; this.exO[ch] = this.cam ? T + 2 : 0; this.P[ch] = Math.max(0.1, this.map * (0.84 + m.burn * this.burn[ch]!) * this.amp[ch]! * (this.cam ? 1.1 : 1)); }
      const f = this.fuel[ch]!; if (f > 0.03 && this.tPipe + this.tGas > 900) { this.ignite(f * (0.25 + 0.55 * this.map), 0.001 + 0.007 * this.rand(), this.lineOf[this.collOf[this.pipeOf[ch]!]!]!); this.fuel[ch] = 0; }
    } else if (this.inN <= MAX_CH) { const n = this.inN++; this.inCh[n] = ch; this.inX[n] = (late - dph) * this.invIn; this.inA[ch] = (1 + 0.5 * this.cv * this.gauss()) * (this.cam ? 1.7 : 1); }
    if (++this.evI >= this.nEv) { this.evI = 0; this.base++; }
    this.evAt = this.base + this.evPos[this.evI]!;
  }

  /* ------------------------------------------------------------------ gas dynamics (audio rate) ------------------------------------------------------------------ */
  // Works on blocks of `block` samples (8 at most). No delay in use is shorter than a block, so every pipe can read its whole block before anybody
  // writes it. Many small loops over one pipe each are what makes a V12 affordable in JavaScript: the compiler keeps their state in registers.
  private gas(): void {
    const B = this.block; this.ddph = (this.dphT - this.dph) / SUB;
    for (let at = 0; at < SUB; at += B) { this.valves(at, B); this.headers(B); this.pipes(at, B); this.w = (this.w + B) & LMASK; this.w2 = (this.w2 + B) & PMASK; }
  }

  /** Returning waves, crank events, exhaust and intake valves. */
  private valves(at: number, B: number): void {
    const m = this.m, nP = this.nP, pin = this.pIn, src = this.src, pb = this.pb, Dp = this.Dp, base = this.w2 + 1 + PSIZE;
    // the wave that arrives at the valves now (one sample of lag here would turn an open port into an amplifier)
    for (let p = 0; p < nP; p++) {
      const b = p << PB, o = p * BLK, u = base - Dp[p]!, k = u | 0, h = u - k; let v = pb[b + (k & PMASK)]!;
      for (let s = 0; s < B; s++) { const n = pb[b + ((k + s + 1) & PMASK)]!; pin[o + s] = 0.97 * (v + (n - v) * h); src[o + s] = TINY; v = n; }
    }
    const AT = this.AT, VT = this.VT, DT = this.DT, IT = this.IT, RT = this.RT, P = this.P, FL = this.FL, bk = this.bk, exX = this.exX, exCh = this.exCh, exO = this.exO, inX = this.inX, inCh = this.inCh, inA = this.inA, pipeOf = this.pipeOf, qi = this.qi, tk = this.tk, kn = this.kn, wh = this.wh, co = this.co;
    const dtG = (this.dop * m.pitch) / this.core, zp = m.zp, zs = zp * co[0]!, turb = m.turb * this.chaos, kV = co[11]!, gV = co[12]!, shared = this.shared, ddph = this.ddph, invEx = this.invEx, invIn = this.invIn;
    const map = this.map, flowIn = (this.rpm / 7000) * map, rev = Math.max(0, 1 - map) * 0.5, ticks = 0.55 + 0.35 * sat(this.rpm / m.redline);
    let ph = this.ph, dph = this.dph, evAt = this.evAt, nEx = this.exN, nInt = this.inN, rnd = this.rnd2, eddy = this.eddy;
    for (let s = 0; s < B; s++) {
      dph += ddph; ph += dph; let tick = 0, knock = 0;
      if (ph >= evAt) { this.ph = ph; this.exN = nEx; this.inN = nInt; while (this.ph >= this.evAt) this.event(dph); if (ph >= 1) { ph -= 1; this.base -= 1; this.evAt -= 1; } evAt = this.evAt; nEx = this.exN; nInt = this.inN; knock = this.knockIn; this.knockIn = 0; }
      rnd = (Math.imul(rnd, 1664525) + 1013904223) | 0; const white = rnd * 4.656612873077393e-10; wh[at + s] = white; eddy += kV * (white - eddy); const flutter = turb * (gV * eddy + 0.25 * white), dx = dph * invEx;
      if (shared) { for (let p = 0; p < nP; p++) bk[p] = 0; for (let a = 0; a < nEx; a++) { const ch = exCh[a]!; bk[pipeOf[ch]!]! += zp * FL[ch]!; } }
      for (let a = 0; a < nEx; a++) {
        const x = exX[a]! + dx; if (x >= 1) { nEx--; FL[exCh[a]!] = 0; exX[a] = exX[nEx]!; exCh[a] = exCh[nEx]!; a--; tick += ticks; continue; }
        exX[a] = x; const ch = exCh[a]!, t = x > 0 ? x * T : 0, j = t | 0, f = t - j, jo = j + exO[ch]!, A = AT[jo]! + (AT[jo + 1]! - AT[jo]!) * f, iv = VT[j]! + (VT[j + 1]! - VT[j]!) * f, dv = DT[j]! + (DT[j + 1]! - DT[j]!) * f, pipe = pipeOf[ch]!, o = pipe * BLK + s, p = P[ch]!;
        // `back`: the wave coming back plus what the other chambers push into the same pipe (rotary port overlap)
        const back = 2 * pin[o]! + (shared ? bk[pipe]! - zp * FL[ch]! : 0), squeeze = 0.65 * iv, half = squeeze * p * dv * dx, X = p - half - 1 - back, z = zp + squeeze * dtG; let F: number;
        // Orifice flow against the wave already in the pipe: a quadratic, solved exactly. `z` adds half a step of the chamber's own pressure change (implicit
        // midpoint rule); with a plain Euler step an open port reflects more than it receives and the primaries start to whistle by themselves.
        if (X >= 0) { const b = A * A * p, bz = b * z; F = 0.5 * (Math.sqrt(bz * bz + 4 * b * X) - bz); } else { const u = 1 + back, b = 0.4 * A * A * (u > 0.2 ? u : 0.2), bz = b * z; F = -0.5 * (Math.sqrt(bz * bz - 4 * b * X) - bz); }
        if (shared) { bk[pipe]! += zp * (F - FL[ch]!); FL[ch] = F; }
        const n = p - 2 * (squeeze * F * dtG + half); P[ch] = n > 0.05 ? n : 0.05; src[o]! += zs * F * (1 + flutter * (X > 1.6 ? 1.6 : X < -1 ? 1 : X < 0 ? -X : X)); // the jet through the gap roars in proportion to the pressure behind it
      }
      // intake valves: only their flow is needed here, the runners are linear and handled afterwards
      let q = 0; const dy = dph * invIn;
      for (let a = 0; a < nInt; a++) { const x = inX[a]! + dy; if (x >= 1) { nInt--; inX[a] = inX[nInt]!; inCh[a] = inCh[nInt]!; a--; tick += ticks; continue; } inX[a] = x; const t = x > 0 ? x * T : 0, j = t | 0, f = t - j; q += inA[inCh[a]!]! * (flowIn * (IT[j]! + (IT[j + 1]! - IT[j]!) * f) - rev * (RT[j]! + (RT[j + 1]! - RT[j]!) * f)); }
      qi[at + s] = q; tk[at + s] = tick; kn[at + s] = knock;
    }
    this.ph = ph; this.dph = dph; this.exN = nEx; this.inN = nInt; this.rnd2 = rnd; this.eddy = eddy;
  }

  /** Primaries, collectors and secondary pipes up to the merge. */
  private headers(B: number): void {
    const m = this.m, nP = this.nP, nG = this.nG, pin = this.pIn, src = this.src, sum = this.sum, yb = this.yb, pf = this.pf, pb = this.pb, pY = this.pY, pS = this.pS, collOf = this.collOf, Dp = this.Dp, kP = this.co[1]!, stP = this.lite ? 0 : 0.45 * m.steep, W2 = this.w2 + 1, base2 = W2 + PSIZE;
    for (let i = nG * BLK - 1; i >= 0; i--) sum[i] = 0;
    for (let p = 0; p < nP; p++) {
      const b = p << PB, o = p * BLK, g = collOf[p]! * BLK, D = Dp[p]!, u = base2 - D; let y = pY[p]!;
      if (stP > 0) {
        // A strong pulse travels faster than a weak one: its own pressure shortens the delay, so its front steepens. The slew limits bound how far a front can
        // be compressed per sample; without them the loop turns chaotic and aliases.
        const k = stP * D; let sh = pS[p]!;
        for (let s = 0; s < B; s++) { let ds = k * (y > 0.8 ? 0.8 : y < -0.5 ? -0.5 : y) - sh; if (ds > FRONT) ds = FRONT; else if (ds < -TAIL) ds = -TAIL; sh += ds; const t = u + s + sh, j = t | 0, v = pf[b + (j & PMASK)]!; y += kP * (v + (pf[b + ((j + 1) & PMASK)]! - v) * (t - j) - y); yb[o + s] = y; sum[g + s]! += y; }
        pS[p] = sh;
      } else { const k = u | 0, h = u - k; let v = pf[b + (k & PMASK)]!; for (let s = 0; s < B; s++) { const n = pf[b + ((k + s + 1) & PMASK)]!; y += kP * (v + (n - v) * h - y); v = n; yb[o + s] = y; sum[g + s]! += y; } }
      pY[p] = y; for (let s = 0; s < B; s++) pf[b + ((W2 + s) & PMASK)] = pin[o + s]! + src[o + s]!;
    }
    const sf = this.sf, sb = this.sb, sY = this.sY, sT = this.sT, sIn = this.sIn, sOut = this.sOut, Ds = this.Ds, lineIn = this.lineIn, lineOf = this.lineOf, nIn = this.nIn, yC = m.yColl, kT = this.co[4]!, tT = 1 - 0.6 * m.turbine, W = this.w + 1, base = W + LSIZE;
    for (let i = 2 * BLK - 1; i >= 0; i--) lineIn[i] = 0;
    for (let g = 0; g < nG; g++) {
      const b = g << LB, o = g * BLK, l = lineOf[g]! * BLK, u = base - Ds[g]!, k = u | 0, h = u - k, inv = 2 / (nIn[g]! + yC); let v = sf[b + (k & LMASK)]!, z = sb[b + (k & LMASK)]!, y = sY[g]!, a = sT[g]!;
      for (let s = 0; s < B; s++) {
        const i = b + ((k + s + 1) & LMASK), vn = sf[i]!, zn = sb[i]!, back = z + (zn - z) * h; y += kP * (v + (vn - v) * h - y); v = vn; z = zn;
        const pj = inv * (sum[o + s]! + yC * back); sf[b + ((W + s) & LMASK)] = pj - back; sum[o + s] = pj; a += kT * (tT * y - a); sIn[o + s] = a; sOut[o + s] = y; lineIn[l + s]! += yC * a;
      }
      sY[g] = y; sT[g] = a;
    }
    for (let p = 0; p < nP; p++) { const b = p << PB, o = p * BLK, g = collOf[p]! * BLK; for (let s = 0; s < B; s++) pb[b + ((W2 + s) & PMASK)] = sum[g + s]! - yb[o + s]!; }
  }

  /** Explosions of unburned mixture in the hot pipe. */
  private bangsInto(at: number, B: number): void {
    const out = this.bang2, wh = this.wh, bT = this.bT, bA = this.bA, bR = this.bR, bD = this.bD, bE = this.bE, bL = this.bL; out.fill(0);
    for (let a = 0; a < this.bN; a++) {
      const o = bL[a]! * BLK, r = bR[a]!, dec = bD[a]!, amp = bA[a]!; let t = bT[a]!, e = bE[a]!, over = false;
      for (let s = 0; s < B; s++) { t += 1; if (t <= 0) continue; const u = t * r; if (u < 1) e = u * u * (3 - 2 * u); else { e *= dec; if (e < 0.002) { over = true; break; } } out[o + s]! += amp * e * (1 + 0.5 * wh[at + s]!); }
      bT[a] = t; bE[a] = e; if (over) { const z = --this.bN; bT[a] = bT[z]!; bA[a] = bA[z]!; bR[a] = bR[z]!; bD[a] = bD[z]!; bE[a] = bE[z]!; bL[a] = bL[z]!; a--; }
    }
  }

  /** Merge, mid pipe, X-pipe, two-chamber muffler, tail pipe and radiation, per exhaust line. */
  private pipes(at: number, B: number): void {
    const m = this.m, co = this.co, nG = this.nG, nL = this.nL, W = this.w + 1, base = W + LSIZE, W2 = this.w2 + 1, lineIn = this.lineIn, lineN = this.lineN, mv = this.mv, bang = this.bang2, wh = this.wh, yC = m.yColl, yM = m.yMid, gM = m.loss, gS = m.soak, kM = co[2]!, kS = co[3]!;
    if (this.bN) { this.bangsInto(at, B); this.hot = true; } else if (this.hot) { bang.fill(0); this.hot = false; }
    const mach = sat((this.rpm / m.redline) * this.map), gR = 0.9 - 0.42 * mach, gA = 1 - 0.16 * mach, stM = this.lite ? 0 : m.steep * Math.min(0.6 * this.Dm, this.core * SHOCK);
    const mf = this.mf, mb = this.mb, mY = this.mY, mS = this.mS;
    for (let l = 0; l < nL; l++) {
      const b = l << LB, o = l * BLK, u = base - (l ? Math.min(LSIZE - 3, this.Dm * (1 + m.asym)) : this.Dm), k = u | 0, h = u - k, inv = 2 / (lineN[l]! * yC + yM); let y = mY[l]!, sh = mS[l]!, z = mb[b + (k & LMASK)]!;
      for (let s = 0; s < B; s++) {
        let ds = stM * (y > 0.8 ? 0.8 : y < -0.5 ? -0.5 : y) - sh; if (ds > FRONT) ds = FRONT; else if (ds < -TAIL) ds = -TAIL; sh += ds; const t = u + s + sh, j = t | 0, v = mf[b + (j & LMASK)]!; y += kM * (v + (mf[b + ((j + 1) & LMASK)]! - v) * (t - j) - y); mv[o + s] = y * gM;
        const zn = mb[b + ((k + s + 1) & LMASK)]!, back = gM * (z + (zn - z) * h); z = zn; const pm = inv * (lineIn[o + s]! + yM * back); mf[b + ((W + s) & LMASK)] = gA * (pm - back) + bang[o + s]!; lineIn[o + s] = pm;
      }
      mY[l] = y; mS[l] = sh;
    }
    const sb = this.sb, sIn = this.sIn, sOut = this.sOut, tT = 1 - 0.6 * m.turbine, tR = 0.55 * m.turbine;
    for (let g = 0; g < nG; g++) { const b = g << LB, o = g * BLK, l = this.lineOf[g]! * BLK; for (let s = 0; s < B; s++) sb[b + ((W + s) & LMASK)] = tT * (lineIn[l + s]! - sIn[o + s]!) + tR * sOut[o + s]!; }
    if (nL === 2 && m.cross > 0) { const c = 0.5 * m.cross; for (let s = 0; s < B; s++) { const d = (mv[s]! - mv[BLK + s]!) * c; mv[s]! -= d; mv[BLK + s]! += d; } }
    const u1 = base - this.D1, k1 = u1 | 0, h1 = u1 - k1, u2 = base - this.D2, k2 = u2 | 0, h2 = u2 - k2, u3 = base - this.Dt, k3 = u3 | 0, h3 = u3 - k3, kn = W2 + PSIZE - this.Dn, gN = 0.45 + 0.5 * m.soak, rA = co[5]!, rC = co[6]!, kR = co[7]!, kH = co[8]!, kJ = co[9]!, kJ2 = co[10]!, far = 1 - m.near, jet = m.jet * co[13]! * this.chaos;
    const af = this.af, ab = this.ab, nf = this.nf, nb = this.nb, cf = this.cf, cb = this.cb, tf = this.tf, tb = this.tb;
    for (let l = 0; l < nL; l++) {
      const b = l << LB, bn = l << PB, o = l * BLK, out = l ? this.xr : this.xl;
      let z = ab[b + (k1 & LMASK)]!; for (let s = 0; s < B; s++) { const n = ab[b + ((k1 + s + 1) & LMASK)]!, c = gS * (z + (n - z) * h1), x = mv[o + s]!, d = rA * (x - c), i = b + ((W + s) & LMASK); z = n; af[i] = x + d; mb[i] = c + d; }             // mid pipe | chamber 1
      let v = af[b + (k1 & LMASK)]!, a = this.a1[l]!; for (let s = 0; s < B; s++) { const n = af[b + ((k1 + s + 1) & LMASK)]!; a += kS * (v + (n - v) * h1 - a); v = n; const c = gS * a, r = gN * nb[bn + ((kn + s) & PMASK)]!, d = -rA * (c - r); nf[bn + ((W2 + s) & PMASK)] = c + d; ab[b + ((W + s) & LMASK)] = r + d; } this.a1[l] = a; // chamber 1 | neck
      z = cb[b + (k2 & LMASK)]!; for (let s = 0; s < B; s++) { const n = cb[b + ((k2 + s + 1) & LMASK)]!, c = gS * (z + (n - z) * h2), x = gN * nf[bn + ((kn + s) & PMASK)]!, d = rC * (x - c); z = n; cf[b + ((W + s) & LMASK)] = x + d; nb[bn + ((W2 + s) & PMASK)] = c + d; }          // neck | chamber 2
      v = cf[b + (k2 & LMASK)]!; a = this.a2[l]!; z = tb[b + (k3 & LMASK)]!; for (let s = 0; s < B; s++) { const n = cf[b + ((k2 + s + 1) & LMASK)]!, q = tb[b + ((k3 + s + 1) & LMASK)]!; a += kS * (v + (n - v) * h2 - a); v = n; const c = gS * a, r = z + (q - z) * h3, d = -rC * (c - r), i = b + ((W + s) & LMASK); z = q; tf[i] = c + d; cb[i] = r + d; } this.a2[l] = a; // chamber 2 | tail
      // Open end: low frequencies go back up the pipe (less of them the faster the gas streams out), the rest leaves. A distant ear hears the change of the outflow.
      v = tf[b + (k3 & LMASK)]!; let r = this.rl[l]!, hp = this.hp[l]!, j1 = this.jn[l]!, j2 = this.jm[l]!;
      for (let s = 0; s < B; s++) { const n = tf[b + ((k3 + s + 1) & LMASK)]!, x = v + (n - v) * h3; v = n; r += kR * (x - r); tb[b + ((W + s) & LMASK)] = -gR * r; const u = x + gR * r; hp += kH * (u - hp); j1 += kJ * (wh[at + s]! * u * u - j1); j2 += kJ2 * (j1 - j2); out[at + s] = u - far * hp + jet * (j1 - j2); }
      this.rl[l] = r; this.hp[l] = hp; this.jn[l] = j1; this.jm[l] = j2;
    }
    if (nL === 1) { const x = this.xl, y = this.xr; for (let s = at; s < at + B; s++) y[s] = x[s]!; }
  }

  /* ------------------------------------------------------------------ intake ------------------------------------------------------------------ */
  private intake(): void {
    const m = this.m, fs = this.core, y = this.iy, rf = this.rf, rb = this.rb, du = this.du, qi = this.qi, out = this.it, itb = m.itb, thG = this.thG, Dr = this.Dr, Dd = this.Dd; let w = this.iw, rnd = this.rnd2;
    const kO = 1 - Math.exp((-TAU * 4200) / fs), g = Math.tan(Math.PI * Math.min(0.45, m.plenumHz / fs)), R = 1 / m.plenumQ, h = 1 / (1 + g * (g + R)), kH = 1 - Math.exp((-TAU * 1500) / fs), kD = 1 - Math.exp((-TAU * 2600) / fs), hiss = m.induction * this.chaos, kN = 1 - Math.exp((-TAU * 1300) / fs), kN2 = 1 - Math.exp((-TAU * 260) / fs);
    const flow = (this.rpm / 7000) * this.map, slot = hiss * flow * (0.12 * thG + 0.35 * thG * (1 - thG)); // turbulence at the throttle plate is worst half open
    for (let s = 0; s < SUB; s++) {
      w = (w + 1) & LMASK; const p = w & PMASK; let t = p + PSIZE - Dr, j = t | 0, f = t - j; let a = rf[j & PMASK]!; a += (rf[(j + 1) & PMASK]! - a) * f; let b = rb[j & PMASK]!; b += (rb[(j + 1) & PMASK]! - b) * f;
      rf[p] = 0.9 * b - qi[s]! + TINY; y[0]! += kO * (a - y[0]!); rb[p] = -0.88 * y[0]!; const u = a + 0.88 * y[0]!;
      rnd = (Math.imul(rnd, 1664525) + 1013904223) | 0; const n = rnd * 4.656612873077393e-10; y[5]! += kN * (n - y[5]!); y[6]! += kN2 * (y[5]! - y[6]!); const no = (y[5]! - y[6]!) * (slot + hiss * 0.5 * thG * Math.abs(u));
      // plenum + throttle body: a resonant low-pass; individual trumpets skip it
      const v3 = u - y[2]!, v1 = h * (y[1]! + g * v3), v2 = y[2]! + g * v1; y[1] = 2 * v1 - y[1]!; y[2] = 2 * v2 - y[2]!;
      const x = thG * (0.45 * itb * u + (1 - itb) * (2.2 * v2 + 0.3 * u)) + no;
      t = w + LSIZE - Dd; j = t | 0; f = t - j; let d = du[j & LMASK]!; d += (du[(j + 1) & LMASK]! - d) * f; y[3]! += kD * (d - y[3]!); const z = x - (0.55 - 0.3 * itb) * y[3]!; du[w] = z;
      y[4]! += kH * (z - y[4]!); out[s] = z - 0.75 * y[4]!;
    }
    this.iw = w; this.rnd2 = rnd;
  }

  /* ------------------------------------------------------------------ valve gear, block, starter ------------------------------------------------------------------ */
  private mechanics(): void {
    const m = this.m, r = this.res, out = this.me, tk = this.tk, kn = this.kn, pc = this.pc, fs = this.core, rate = this.dop * m.pitch / fs, rev = (this.rpm / 60) * rate, c = this.chaos, rr = sat(this.rpm / m.redline); let rnd = this.rnd2;
    const dC = rev * m.chainOrder, dF = rev * m.fanOrder, gC = m.chain * rr * (0.4 + 0.6 * rr), gF = m.fan * rr * rr, tick = m.tick * c, sg = this.startG, dS = sg > 0 ? (m.starterHz * (0.25 + 0.75 * this.rpm / m.crankRpm)) / fs : 0, nz = this.nz, kF = 1 - Math.exp((-TAU * 1800) / fs);
    for (let s = 0; s < SUB; s++) {
      rnd = (Math.imul(rnd, 1664525) + 1013904223) | 0; const n = rnd * 4.656612873077393e-10; let y = 0; const a = tk[s]! * tick * (0.25 + 1.5 * n * n) * (n > 0 ? 1 : -1), b = kn[s]! * (1 + 0.5 * n);
      for (let i = 0; i < 5; i++) { const o = i * 5, v = (i < 3 ? a : b) * r[o + 2]! + r[o]! * r[o + 3]! + r[o + 1]! * r[o + 4]! + TINY; r[o + 4] = r[o + 3]!; r[o + 3] = v; y += v; }
      if (gC > 0) { pc[0] = frac(pc[0]! + dC); y += gC * sin1(pc[0]!); }
      if (gF > 0) { pc[1] = frac(pc[1]! + dF); nz[0]! += kF * (n - nz[0]!); y += gF * (0.5 * sin1(pc[1]!) + nz[0]! * (1.4 + 0.8 * sin1(pc[1]!))); }
      if (sg > 0) { pc[2] = frac(pc[2]! + dS); pc[3] = frac(pc[3]! + dS * 2.63); const t = sin1(pc[2]!), z = sin1(pc[3]!); y += sg * 0.11 * (t + 0.5 * z + 0.35 * t * z + 0.25 * n * (0.6 + 0.4 * t)); }
      out[s] = y;
    }
    // a hot engine that has just been switched off ticks while it cools
    if (this.phase === 'off' && this.tPipe > 420 && this.rand() < this.dt * 2.2 * Math.exp(-this.coolT / 9)) { const o = ((this.rand() * 3) | 0) * 5; r[o + 3]! += 0.05 * this.rand(); this.tPipe -= 3; }
    this.rnd2 = rnd;
  }

  /* ------------------------------------------------------------------ turbo and supercharger ------------------------------------------------------------------ */
  private blower(): void {
    const m = this.m, out = this.fo, pc = this.pc, nz = this.nz, fs = this.core, xl = this.xl; out.fill(0); const c = this.chaos; let rnd = this.rnd2;
    if (m.turboHz > 0) {
      const n = this.shaftV, hz = m.turboHz * n * this.dop, d1 = hz / fs, d2 = (hz * 0.385) / fs, load = 0.3 + 0.7 * sat(this.map - 0.4), g = 0.05 * n * n * load, gn = m.surge * 0.35 * n * n * sat(this.map - 0.5) * c, kW = 1 - Math.exp((-TAU * Math.min(0.4 * fs, 900 + 2600 * n)) / fs), kX = 1 - Math.exp((-TAU * 600) / fs);
      let bv = 0, bvK = 0.2, fl = 0; if (this.bovT < 1.4) { const a = this.bovA, t = this.bovT; if (m.bov === 1) { bv = m.bovGain * a * Math.min(1, t / 0.012) * Math.exp(-t / (0.07 + 0.16 * a)); bvK = 1 - Math.exp((-TAU * (1500 + 4200 * Math.exp(-t / 0.16))) / fs); } else if (m.bov === 2) { const T0 = 0.28 + 0.5 * a; if (t < T0) { fl = m.bovGain * a * (1 - t / T0); this.fluPh += this.dt * mix(27, 13, t / T0); bvK = 1 - Math.exp((-TAU * 2600) / fs); } } }
      const flEnv = fl > 0 ? fl * Math.exp(-frac(this.fluPh) * 5.5) * Math.min(1, frac(this.fluPh) * 14) : 0, gate = m.gate * sat((this.boost - 0.7) / 0.3) * sat(this.thr * 1.4 - 0.4) * c;
      for (let s = 0; s < SUB; s++) {
        rnd = (Math.imul(rnd, 1664525) + 1013904223) | 0; const w = rnd * 4.656612873077393e-10; nz[1]! += kW * (w - nz[1]!); nz[2]! += kX * (nz[1]! - nz[2]!); pc[4] = frac(pc[4]! + d1); pc[5] = frac(pc[5]! + d2);
        let y = g * (sin1(pc[4]!) + 0.35 * sin1(pc[5]!)) * (1 - 0.6 * flEnv) + gn * (nz[1]! - nz[2]!); if (bv > 0 || flEnv > 0) { nz[3]! += bvK * (w - nz[3]!); nz[4]! += kX * (nz[3]! - nz[4]!); y += (nz[3]! - nz[4]!) * (bv + 1.3 * flEnv) + 0.12 * flEnv * sin1(pc[4]!); }
        if (gate > 0) y += gate * w * Math.abs(xl[s]!); out[s] = y;
      }
    }
    if (m.scOrder > 0) {
      const rev = ((this.rpm / 60) * this.dop * m.pitch) / fs, d1 = rev * m.scOrder * m.scLobes, dr = rev * m.scOrder, r = sat(this.rpm / m.redline), g = 0.16 * (0.22 + 0.78 * sat(this.map - 0.35)) * Math.pow(r, 1.15);
      for (let s = 0; s < SUB; s++) { pc[6] = frac(pc[6]! + d1); pc[7] = frac(pc[7]! + dr); const p = pc[6]!, am = 1 + 0.22 * sin1(pc[7]!); out[s]! += g * am * (sin1(p) + 0.55 * sin1(frac(p * 2 + 0.2)) + 0.25 * sin1(frac(p * 3 + 0.4)) + 0.12 * sin1(frac(p * 5))); }
    }
    this.rnd2 = rnd;
  }

  /* ------------------------------------------------------------------ gears ------------------------------------------------------------------ */
  private gears(): void {
    const m = this.m, out = this.ge, i = this.in, pc = this.pc, fs = this.core, v = Math.abs(this.speed), g = i.gear, wheel = (v / (TAU * m.wheelRadius)) * this.dop, rev = g < 0; let gm = 0, hz = 0;
    const ratio = rev ? m.reverse : g > 0 ? m.ratios[g - 1] ?? 1 : 0, engaged = ratio > 0 && i.shifting === 0 ? 1 : 0.15;
    if (ratio > 0) { hz = wheel * m.final * ratio * (rev ? 17 : m.teeth[g - 1] ?? 23); const torque = 0.35 + 0.65 * sat(this.load * 1.2); gm = (rev ? Math.max(0.55, m.straight) : m.straight) * engaged * torque * sat(v / 4) * 0.075; }
    this.meshG += this.k10 * (gm - this.meshG); if (hz > 0) this.meshHz += this.k10 * (hz - this.meshHz); const dz = wheel * m.final * m.pinion; this.diffHz = dz; this.diffG += this.k30 * (m.diffWhine * 0.04 * sat(v / 12) * (0.5 + 0.5 * sat(this.load)) - this.diffG);
    if (this.meshG < 1e-5 && this.diffG < 1e-5) { out.fill(0); return; }
    const d1 = this.meshHz / fs, d2 = this.diffHz / fs, ds = d1 / 23, a = this.meshHz * 2 < fs * 0.45 ? 0.5 : 0, b = this.meshHz * 3 < fs * 0.45 ? 0.25 : 0, g1 = this.meshHz < fs * 0.45 ? this.meshG : 0, g2 = this.diffG;
    for (let s = 0; s < SUB; s++) { pc[8] = frac(pc[8]! + d1); pc[9] = frac(pc[9]! + d2); pc[10] = frac(pc[10]! + ds); const p = pc[8]!, q = pc[9]!; out[s] = g1 * (1 + 0.25 * sin1(pc[10]!)) * (sin1(p) + a * sin1(frac(2 * p + 0.1)) + b * sin1(frac(3 * p + 0.3))) + g2 * (sin1(q) + 0.4 * sin1(frac(2 * q))); }
  }

  /* ------------------------------------------------------------------ listener ------------------------------------------------------------------ */
  private listen(): void {
    const m = this.m, fs = this.core, xl = this.xl, xr = this.xr, it = this.it, me = this.me, fo = this.fo, ge = this.ge, ol = this.ol, or = this.or, eq = this.eq, G = this.glide, t = this.trim, v = this.view, d = this.dist;
    // Level rider: between idle and full cry a real engine gains 30 dB or more and jumps by 10 dB at every pipe resonance; a game mix can use about half of that.
    // It listens to the finished tone (without deep bass, as the ear does) and pulls it 70 % of the way towards a planned loudness over revs and load.
    const e = this.lvE / (SUB * 2); this.lvE = 0; this.lv += (e - this.lv) * (e > this.lv ? this.k80 : this.k80 * 0.5); this.level = Math.sqrt(this.lv);
    let want = 1; if (m.ref > 0) {
      const top = this.phase === 'run' ? 7 : this.phase === 'catch' ? mix(1.2, 7, sat(this.stateT / 0.9)) : 1.2; // cranking and running down stay quiet
      want = Math.min(top, Math.pow(this.plan / (this.level / m.ref + 0.012), 0.7));
    }
    this.lg += this.k30 * (want - this.lg);
    // where things are: exhaust at the back, intake and engine at the front, seen from the side they separate
    const far = 1 / (1 + Math.max(0, d - 6) / 9), wide = sat(9 / Math.max(4, d)) * (1 - 0.6 * v), pe = -0.55 * this.side * wide, pi = 0.55 * this.side * wide, back = -this.face, open = 1 - v;
    const mute = this.gain * this.duck * m.master * far, gE = this.lg * m.exhaust * t.exhaust * mute * (1 + 0.14 * back * open) * mix(1, 0.9 - 0.35 * m.cabin, v), gI = 1.6 * m.intake * t.intake * mute * (1 - 0.18 * back * open) * mix(1, 1.05, v), gM = 1.6 * m.mech * t.mech * mute * mix(1, 0.75 - 0.4 * m.cabin, v), gF = 1.3 * m.forced * t.forced * mute * mix(1, 0.8 - 0.35 * m.cabin, v), gG = 2.5 * m.gear * t.gear * mute * mix(0.55, 1.15 - 0.6 * m.cabin, v), dual = this.nL === 2 || !!this.ev, spread = dual ? 0.45 * wide * Math.max(-1, Math.min(1, back * 2)) : 0;
    const tg0 = gE * (1 - 0.8 * Math.max(0, pe)), tg1 = gE * (1 + 0.8 * Math.min(0, pe)), tg2 = gI * (1 - 0.8 * Math.max(0, pi)), tg3 = gI * (1 + 0.8 * Math.min(0, pi)), tg4 = gM * (1 - 0.6 * Math.max(0, pi)), tg5 = gM * (1 + 0.6 * Math.min(0, pi)), inv = 1 / SUB;
    const s0 = (tg0 - G[0]!) * inv, s1 = (tg1 - G[1]!) * inv, s2 = (tg2 - G[2]!) * inv, s3 = (tg3 - G[3]!) * inv, s4 = (tg4 - G[4]!) * inv, s5 = (tg5 - G[5]!) * inv, s6 = (gF - G[6]!) * inv, s7 = (gG - G[7]!) * inv, s8 = (spread - G[8]!) * inv;
    let g0 = G[0]!, g1 = G[1]!, g2 = G[2]!, g3 = G[3]!, g4 = G[4]!, g5 = G[5]!, g6 = G[6]!, g7 = G[7]!, g8 = G[8]!;
    // cabin or body shadow on the exhaust: second-order low-pass that glides with the view
    const hz = Math.exp(mix(Math.log(mix(5200, 17000, 0.5 + 0.5 * back)), Math.log(mix(1500, 340, m.cabin)), v)); if (Math.abs(hz - this.lpHz) > this.lpHz * 0.01) { this.lpHz = hz; biquad(eq, 8, 'low', hz, fs, 0.62); biquad(eq, 9, 'low', hz, fs, 0.62); biquad(eq, 10, 'peak', m.boomHz, fs, 2.6, 7 * v * (0.4 + 0.6 * m.cabin)); biquad(eq, 11, 'peak', m.boomHz, fs, 2.6, 7 * v * (0.4 + 0.6 * m.cabin)); }
    const kA = 1 - Math.exp((-TAU * (19000 / (1 + d / 42))) / fs), kI = 1 - Math.exp((-TAU * mix(15000, mix(3800, 1100, m.cabin), v)) / fs), kMe = 1 - Math.exp((-TAU * mix(17000, mix(5200, 1700, m.cabin), v)) / fs), kDc = 1 - (TAU * 14) / fs;
    // the road reflects: a delayed copy whose lag shrinks with distance
    const lag = Math.min(LSIZE - 3, Math.max(2, ((0.95 / Math.max(2.5, d)) * fs) / 345)), gg = 0.42 * open; let hL = this.hL, hR = this.hR, loud = 0; const kL = (TAU * 160) / fs;
    // each ear hears its own pipe first and the other one a little later and softer; a single pipe needs only one channel up to here
    const la = this.la, ra = dual ? this.ra : la; if (dual) { let eL = this.earL, eR = this.earR; for (let s = 0; s < SUB; s++) { g8 += s8; const x0 = xl[s]!, x1 = xr[s]!; eL += 0.35 * (x0 - eL); eR += 0.35 * (x1 - eR); la[s] = 0.5 * ((1 + g8) * x0 + (1 - g8) * eR); ra[s] = 0.5 * ((1 + g8) * x1 + (1 - g8) * eL); } this.earL = eL + TINY; this.earR = eR + TINY; } else for (let s = 0; s < SUB; s++) la[s] = xl[s]!;
    for (let k = 0; k < 4; k++) { this.filter(k, la); if (dual) this.filter(k + 4, ra); }
    for (let s = 0; s < SUB; s++) { const a = la[s]!, b = ra[s]!, u = a - hL, z = b - hR; hL += kL * u; hR += kL * z; loud += u * u + z * z; }
    this.filter(8, la); if (dual) this.filter(9, ra); if (v > 0.002) { this.filter(10, la); if (dual) this.filter(11, ra); }
    this.ground(la, 0, lag, gg); if (dual) this.ground(ra, LSIZE, lag, gg); this.gw = (this.gw + SUB) & LMASK;
    let nY = this.inY, hY = this.meY, xY = this.geY, a0 = this.airY0, a1 = this.airY1, dx = this.dcx, dy = this.dcy, ex = this.dcxr, ey = this.dcyr;
    for (let s = 0; s < SUB; s++) {
      g0 += s0; g1 += s1; g2 += s2; g3 += s3; g4 += s4; g5 += s5; g6 += s6; g7 += s7;
      nY += kI * (it[s]! + TINY - nY); hY += kMe * (me[s]! + TINY - hY); xY += kMe * (fo[s]! + TINY - xY); const x = xY * g6 + ge[s]! * g7;
      a0 += kA * (la[s]! * g0 + nY * g2 + hY * g4 + x - a0); a1 += kA * (ra[s]! * g1 + nY * g3 + hY * g5 + x - a1);
      dy = a0 - dx + kDc * dy + TINY; dx = a0; ey = a1 - ex + kDc * ey + TINY; ex = a1;
      // soft ceiling: transparent below -6 dBFS, never reaches 1
      const p = dy > 2.6 ? 2.6 : dy < -2.6 ? -2.6 : dy, q = ey > 2.6 ? 2.6 : ey < -2.6 ? -2.6 : ey; ol[s] = (p * (27 + p * p)) / (27 + 9 * p * p); or[s] = (q * (27 + q * q)) / (27 + 9 * q * q);
    }
    this.inY = nY; this.meY = hY; this.geY = xY; this.airY0 = a0; this.airY1 = a1; this.dcx = dx; this.dcy = dy; this.dcxr = ex; this.dcyr = ey;
    G[0] = g0; G[1] = g1; G[2] = g2; G[3] = g3; G[4] = g4; G[5] = g5; G[6] = g6; G[7] = g7; G[8] = g8; this.hL = hL; this.hR = hR; this.lvE = loud;
  }

  /** One second-order section over the current chunk. */
  private filter(k: number, x: Float64Array): void {
    const e = this.eq, o = k * BQ, b0 = e[o]!, b1 = e[o + 1]!, b2 = e[o + 2]!, a1 = e[o + 3]!, a2 = e[o + 4]!; let z1 = e[o + 5]!, z2 = e[o + 6]!;
    for (let s = 0; s < SUB; s++) { const v = x[s]!, y = b0 * v + z1; z1 = b1 * v - a1 * y + z2 + TINY; z2 = b2 * v - a2 * y; x[s] = y; }
    e[o + 5] = z1; e[o + 6] = z2;
  }
  /** Adds the reflection from the road: the signal itself, `lag` samples (at least 2) ago. */
  private ground(x: Float64Array, bank: number, lag: number, g: number): void {
    const r = this.gr, w = this.gw + 1, u = w + LSIZE - lag, k = u | 0, h = u - k; for (let s = 0; s < SUB; s++) { const a = x[s]!; r[bank + ((w + s) & LMASK)] = a; const i = k + s, v = r[bank + (i & LMASK)]!; x[s] = a + g * (v + (r[bank + ((i + 1) & LMASK)]! - v) * h); }
  }

  /** Core rate -> output rate. */
  private emit(): void {
    const d = this.decim, L = this.bufL, R = this.bufR; if (d === 1) { L.set(this.ol); R.set(this.or); return; }
    this.up(this.upL, this.ol, L); this.up(this.upR, this.or, R);
    if (d === 4) { for (let i = SUB * 4 - 1; i >= 0; i--) { const k = i >> 1, f = (i & 1) * 0.5; L[i] = L[k]! + (L[Math.min(SUB * 2 - 1, k + 1)]! - L[k]!) * f; R[i] = R[k]! + (R[Math.min(SUB * 2 - 1, k + 1)]! - R[k]!) * f; } }
  }
  private up(h: Float64Array, x: Float64Array, y: Float64Array): void {
    const K = HB * 2; for (let i = 0; i < SUB; i++) h[K + i] = x[i]!;
    for (let i = 0; i < SUB; i++) { const c = i + HB; y[i * 2] = h[c]!; let a = 0; for (let k = 0; k < HB; k++) a += HALF[k]! * (h[c - k]! + h[c + 1 + k]!); y[i * 2 + 1] = a; }
    for (let i = 0; i < K; i++) h[i] = h[SUB + i]!;
  }
}
