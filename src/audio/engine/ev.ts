// Electric drive. Three physical sources and one designed one:
//   motor orders   - radial forces of the poles and slots, louder with torque, ringing in the housing as they sweep through its resonances
//   gear meshes    - two reduction stages with shaft side bands
//   inverter       - the switching carrier with side bands that fan out with speed; above a certain speed it locks to the motor and steps down
//                    through pulse ratios, which gives the family of falling and climbing notes known from fast trains
//   sport layer    - the composed voice: octave-stacked frequency-modulated partials that keep climbing with speed and tear open with load
import type { EngineInput, EngineModel, EvModel } from './model.ts';

const TAU = Math.PI * 2, SN = 4096; const SINE = new Float64Array(SN + 2); for (let i = 0; i < SN + 2; i++) SINE[i] = Math.sin((i / SN) * TAU);
const sin1 = (p: number): number => { const x = p * SN, i = x | 0; return SINE[i]! + (SINE[i + 1]! - SINE[i]!) * (x - i); };
const sat = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const frac = (v: number): number => v - Math.floor(v);
/** Response of a housing resonance at `c` Hz, width `w`. */
const ring = (hz: number, c: number, w: number): number => 1 / (1 + ((hz - c) / w) ** 2);
const RATIOS = [27, 21, 15, 11, 9, 7, 5, 3];      // switching pulses per electrical period once the inverter runs synchronously
const OCT = 5;

export class EvSynth {
  private fs: number; private e!: EvModel; private redline = 16000; private pitch = 1;
  private p = new Float64Array(24); private g = new Float64Array(16); private q = new Float64Array(16); private f = new Float64Array(12); private rnd = 77;
  private ratio = 0; private ratioFade = 1; private carrier = 8000; private swell = 0; private tq = 0; private breath = 0;
  constructor(fs: number) { this.fs = fs; }
  set(m: EngineModel): void { this.e = m.ev!; this.redline = m.redline; this.pitch = m.pitch; }

  /** Aim partial k at a frequency and level; anything above the usable band fades out instead of folding back. */
  private partial(k: number, hz: number, a: number): void { this.q[k] = hz / this.fs; const t = hz > 20 && hz < this.top ? a : 0; this.g[k]! += (t - this.g[k]!) * this.kP; }
  private kP = 0; private top = 0;

  render(i: EngineInput, rpm: number, thr: number, load: number, speed: number, on: number, L: Float64Array, R: Float64Array, n: number): void {
    const e = this.e, fs = this.fs, p = this.p, g = this.g, q = this.q, f = this.f, dt = n / fs, dop = i.doppler * this.pitch, lim = fs * 0.44;
    const rev = (rpm / 60) * dop, fe = rev * e.poles, x = sat(rpm / this.redline), v = Math.abs(speed);
    // torque: drive under load, a softer reversed pull while the motors brake the car
    const regen = thr < 0.05 && v > 3 ? 0.45 * sat(v / 12) : 0, tq = Math.max(sat(Math.max(thr * 0.85, load)), regen); this.tq += (tq - this.tq) * Math.min(1, dt / 0.03); const T = this.tq; this.swell += (on - this.swell) * Math.min(1, dt / 0.35); const A = this.swell; this.breath = frac(this.breath + dt * 0.21);

    /* inverter: free-running carrier at low speed, pulse ratios locked to the motor above it */
    const fixed = e.carrier * dop; let want = 0; if (fe * RATIOS[0]! > fixed) { want = 1; while (want < RATIOS.length && fe * RATIOS[want]! > fixed * 1.12) want++; if (want > RATIOS.length) want = RATIOS.length; }
    if (want !== this.ratio) { this.ratioFade -= dt / 0.02; if (this.ratioFade <= 0) { this.ratio = want; this.ratioFade = 0; } } else if (this.ratioFade < 1) this.ratioFade = Math.min(1, this.ratioFade + dt / 0.03);
    this.carrier = this.ratio ? fe * RATIOS[Math.min(RATIOS.length - 1, this.ratio)]! : fixed; const fc = this.carrier, inv = e.inverter * this.ratioFade * A * (0.12 + 0.88 * T) * sat(v * 0.7 + thr * 3) * (this.ratio ? 1 : 1 - 0.35 * x);
    /* frequencies and target levels of the partials */
    this.kP = Math.min(1, dt / 0.012); this.top = lim;
    const o1 = rev * 2 * e.poles, o3 = o1 * 3, o6 = o1 * 6, w = e.whine * A;
    this.partial(0, o1, w * 0.16 * T * (0.3 + 0.7 * ring(o1, 420, 260))); this.partial(1, o3, w * 0.2 * T * (0.16 + ring(o3, 1150, 420) + 0.6 * ring(o3, 3300, 700))); this.partial(2, o6, w * 0.13 * T * (0.1 + ring(o6, 1150, 420) + 0.9 * ring(o6, 3300, 900)));
    this.partial(3, rev * e.gear1, w * 0.11 * (0.3 + 0.7 * T) * sat(v / 6) * (0.35 + ring(rev * e.gear1, 2300, 1300))); this.partial(4, rev * e.gear2, w * 0.1 * (0.3 + 0.7 * T) * sat(v / 6) * (0.4 + ring(rev * e.gear2, 900, 500)));
    this.partial(5, fc, inv * 0.05); this.partial(6, fc + 2 * fe, inv * 0.075); this.partial(7, Math.abs(fc - 2 * fe), inv * 0.075); this.partial(8, fc + 4 * fe, inv * 0.035); this.partial(9, Math.abs(fc - 4 * fe), inv * 0.035);

    /* sport layer: octaves of one root, windowed so that there is always one climbing in and one leaving */
    const climb = e.root * (1 + 5.6 * Math.pow(x, 0.82)) * dop, body = 95 * (1 + 1.7 * x) * (1 + 0.5 * T), idx = 0.25 + 2.1 * T * T + 0.5 * x, lay = e.layer * A * (0.1 + 0.25 * sat(v / 8) + 0.65 * T);
    const amps = this.oct, inc = this.inc; let sum = 0; for (let k = 0; k < OCT; k++) { const hz = climb * (1 << k) * 0.5, d = Math.log2(hz / body); amps[k] = Math.exp(-d * d * 0.55); sum += amps[k]!; inc[k] = hz / fs; } for (let k = 0; k < OCT; k++) amps[k]! *= lay * 0.42 / sum;
    const cut = 260 + e.formant * (0.35 * x + 0.9 * T), kf = 1 - Math.exp((-TAU * Math.min(cut, lim)) / fs), hum = 0.05 * e.sub * A * (1 - sat(v / 14)) * (0.75 + 0.25 * sin1(this.breath)), sub = e.sub * A * 0.2 * T * (1 - 0.6 * x), dSub = ((34 + 22 * x) * dop) / fs, air = 0.012 * A * (0.3 + x), growl = 0.35 * T, cr = e.chord; let rnd = this.rnd;
    for (let s = 0; s < n; s++) {
      rnd = (Math.imul(rnd, 1664525) + 1013904223) | 0; const nz = rnd * 4.656612873077393e-10; let y = 0;
      for (let k = 0; k < 10; k++) { if (g[k]! < 1e-6) continue; const a = (p[k] = frac(p[k]! + q[k]!)); y += g[k]! * sin1(a); }
      p[10] = frac(p[10]! + dSub); p[11] = frac(p[11]! + rev / fs); const shaft = sin1(p[11]!);
      let a = 0, b = 0;
      for (let k = 0; k < OCT; k++) {
        const d = inc[k]!, m = amps[k]!, r = (p[12 + k] = frac(p[12 + k]! + d)), t = (p[17 + k] = frac(p[17 + k]! + d * cr[1] * 1.0023)), mod = idx * 0.159 * sin1(frac(r * cr[2])); a += m * sin1(frac(r + mod + 4)); b += m * 0.8 * sin1(frac(t - mod + 4));
      }
      const am = 1 + growl * shaft; f[0]! += kf * ((a + 0.35 * b) * am - f[0]!); f[1]! += kf * (f[0]! - f[1]!); f[2]! += kf * ((b + 0.35 * a) * am - f[2]!); f[3]! += kf * (f[2]! - f[3]!);
      f[4]! += 0.09 * (nz - f[4]!); const low = sub * sin1(p[10]!) + hum * (sin1(p[12]!) + 0.4 * sin1(p[17]!)) + air * f[4]!;
      L[s] = 1.5 * f[1]! + y + low; R[s] = 1.5 * f[3]! + y + low;
    }
    this.rnd = rnd;
  }
  private oct = new Float64Array(OCT); private inc = new Float64Array(OCT);
}
