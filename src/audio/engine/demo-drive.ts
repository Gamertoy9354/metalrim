// A one-dimensional car that drives the synthesizer in the lab and in the offline tools: enough physics (torque, gearing, boost lag, drag,
// limiter, shift times) to produce the control curves the real simulation will send, and nothing more.
import type { VoiceSource } from './profiles.ts';
import type { EngineInput } from './model.ts';

export type Scenario = 'idle' | 'sweep' | 'coast' | 'steady' | 'pull' | 'overrun' | 'limiter' | 'launch' | 'blips' | 'start' | 'drive';
export const SCENARIOS: Scenario[] = ['idle', 'sweep', 'coast', 'steady', 'pull', 'overrun', 'limiter', 'launch', 'blips', 'start', 'drive'];
const sat = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

export class DemoDrive {
  t = 0; length: number; rpm: number; gear = 1; speed = 0; thr = 0; boost = 0; shifting = 0; limiter = 0; load = 0; on = true; neutral = false; brake = 0;
  readonly src: VoiceSource; readonly kind: Scenario; private shiftT = 0; private shiftTo = 1; private lim = 0; private fixed: number;
  constructor(src: VoiceSource, kind: Scenario, o: { rpm?: number; seconds?: number } = {}) {
    this.src = src; this.kind = kind; const e = src.engine; this.rpm = Math.max(1, e.idle); this.fixed = o.rpm ?? e.redline * 0.6;
    this.length = o.seconds ?? { idle: 5, sweep: 12, coast: 8, steady: 4, pull: 16, overrun: 9, limiter: 5, launch: 7, blips: 8, start: 8, drive: 45 }[kind];
    if (kind === 'coast') this.rpm = e.redline; if (kind === 'steady') this.rpm = this.fixed;
    if (kind === 'overrun') { this.gear = Math.min(3, this.ratios.length); this.rpm = e.redline * 0.62; this.speed = this.speedAt(this.rpm); }
    if (kind === 'pull' && e.type !== 'EV') { this.rpm = e.redline * 0.35; this.speed = this.speedAt(this.rpm); }
    if (kind === 'limiter' || kind === 'blips' || kind === 'idle' || kind === 'start') this.neutral = true;
  }
  private get ratios(): number[] { return this.src.gearbox?.ratios ?? [3.4, 2.1, 1.5, 1.15, 0.93, 0.78]; }
  private get final(): number { return this.src.gearbox?.final ?? 3.9; }
  private get radius(): number { return this.src.tyre?.radiusR ?? 0.33; }
  private speedAt(rpm: number): number { return ((rpm / 60) * Math.PI * 2 * this.radius) / (this.ratios[this.gear - 1]! * this.final); }
  private rpmAt(gear: number): number { return ((Math.abs(this.speed) / (Math.PI * 2 * this.radius)) * 60) * this.ratios[gear - 1]! * this.final; }
  private torque(rpm: number): number { const c = this.src.engine.curve; let i = 0; while (i < c.length - 2 && rpm > c[i + 1]![0]) i++; const a = c[i]!, b = c[i + 1]!; return a[1] + (b[1] - a[1]) * sat((rpm - a[0]) / (b[0] - a[0] || 1)); }

  /** Advance by dt seconds and write the control values. Returns false when the scenario is over. */
  step(dt: number, out: EngineInput): boolean {
    const e = this.src.engine, t = this.t, ev = e.type === 'EV'; let want = 0, clutch = 0; this.on = true;
    switch (this.kind) {
      case 'idle': want = 0; break;
      case 'sweep': this.rpm = Math.max(e.idle, 200) * 1.15 + (e.redline - Math.max(e.idle, 200) * 1.15) * sat((t - 0.3) / (this.length - 0.6)); this.speed = this.speedAt(this.rpm); this.thr = this.load = 1; break;
      case 'coast': this.rpm = e.redline - (e.redline - Math.max(e.idle, 300) * 1.25) * sat((t - 0.3) / (this.length - 0.6)); this.speed = this.speedAt(this.rpm); this.thr = this.load = 0; break;
      case 'steady': this.rpm = this.fixed; this.thr = this.load = 1; this.speed = this.speedAt(this.rpm); break;
      case 'pull': want = 1; break;
      case 'overrun': want = t < 2.2 ? 1 : 0; if (t > 2.2) this.brake = 0.12; break;
      case 'limiter': want = t > 0.6 && t < 3.8 ? 1 : 0; break;
      case 'launch': want = t > 0.5 ? 1 : 0; clutch = t < 3.4 ? 1 : 0; break;
      case 'blips': { const u = t % 2; want = t > 0.6 && u > 0.6 && u < 0.85 + 0.12 * Math.floor(t / 2) ? 1 : 0; break; }
      case 'start': this.on = t > 0.3 && t < 6; want = t > 3.6 && t < 3.95 ? 0.8 : t > 4.4 && t < 4.7 ? 0.9 : 0; break;
      case 'drive': { const u = t % 45; want = u < 1 ? 0 : u < 14 ? 1 : u < 17 ? 0 : u < 20 ? 0.45 : u < 21.5 ? 0.15 : u < 27 ? 1 : u < 30 ? 0 : u < 34 ? 0.3 : u < 36 ? 0.7 : u < 40 ? 1 : 0; this.brake = u > 14 && u < 17 ? 0.5 : u > 27 && u < 30 ? 0.35 : u > 40 ? 0.8 : 0; break; }
    }
    const scripted = this.kind === 'sweep' || this.kind === 'coast' || this.kind === 'steady';
    if (!scripted) {
      this.thr += (want - this.thr) * Math.min(1, dt / 0.045);
      const bar = e.boost?.bar ?? 0, spool = e.boost?.kind === 'super' ? this.thr * sat(this.rpm / 3000) : sat((this.rpm / (e.boost?.spool || 3000)) ** 1.6) * sat(this.thr * 1.3 - 0.15); if (bar > 0) this.boost += (spool - this.boost) * Math.min(1, dt / (spool > this.boost ? Math.max(0.03, e.boost!.lag) : 0.07));
      // limiter with hysteresis, like the simulation
      const cap = this.kind === 'launch' && clutch ? e.redline * 0.58 : e.limiter; if (this.rpm >= cap && !ev) this.lim = 0.05; this.lim = Math.max(0, this.lim - dt); this.limiter = this.lim > 0 ? 1 : 0;
      const drive = this.limiter ? 0 : this.thr * (1 - (e.boost?.share ?? 0) * (1 - this.boost)), nm = this.torque(this.rpm) * drive - e.brakeNm * (1 - this.thr) * (this.rpm / e.redline) - (this.rpm > e.idle ? 6 : -30);
      if (this.shifting > 0) {
        const T = Math.max(0.05, this.src.gearbox?.shift ?? 0.2); this.shiftT += dt; this.shifting = Math.min(1, this.shiftT / T); const goal = this.rpmAt(this.shiftTo); this.rpm += (goal - this.rpm) * Math.min(1, dt / (T * 0.3)); if (this.shifting >= 1) { this.gear = this.shiftTo; this.shifting = 0; }
      } else if (this.neutral || clutch) {
        this.rpm += (nm / (e.inertia * 1.6)) * dt * 9.549; if (this.rpm < e.idle) this.rpm += (e.idle - this.rpm) * Math.min(1, dt * 8);
      } else {
        const ratio = this.ratios[this.gear - 1]! * this.final, force = (nm * ratio * 0.88) / this.radius, mass = 1350 + e.litres * 40, grip = 1.05 * mass * 9.81 * 0.62;
        const a = Math.max(-9, Math.min(grip, force) / mass - (0.42 * this.speed * this.speed) / mass - 0.12 - this.brake * 8.5); this.speed = Math.max(0, this.speed + a * dt);
        const locked = this.rpmAt(this.gear); this.rpm += (Math.max(locked, this.thr > 0.5 && !ev ? Math.min(e.redline * 0.55, 4200) : e.idle) - this.rpm) * Math.min(1, dt / (locked < e.idle * 1.6 ? 0.1 : 0.012));
        if (this.rpm > e.redline * 0.985 && this.thr > 0.5 && this.gear < this.ratios.length) { this.shifting = 1e-6; this.shiftT = 0; this.shiftTo = this.gear + 1; }
        else if (this.gear > 1 && this.kind === 'drive' && this.thr < 0.3 && this.rpm < e.redline * 0.42 && this.brake > 0) { this.shifting = 1e-6; this.shiftT = 0; this.shiftTo = this.gear - 1; }
        else if (this.gear > 1 && this.kind === 'drive' && this.thr > 0.8 && this.rpmAt(this.gear - 1) < e.redline * 0.8) { this.shifting = 1e-6; this.shiftT = 0; this.shiftTo = this.gear - 1; }
      }
      const up = this.shifting > 0 && this.shiftTo > this.gear; this.load += ((this.limiter ? 0 : up ? 0.05 : this.thr * (1 - 0.6 * (e.boost?.share ?? 0) * (1 - this.boost))) - this.load) * Math.min(1, dt / 0.02);
    } else this.boost = this.kind === 'coast' || !e.boost ? 0 : sat((this.rpm / (e.boost.spool || 3000)) ** 1.6);
    const manual = this.src.gearbox?.kind !== 'dct' && this.src.gearbox?.kind !== 'sequential';
    out.rpm = this.rpm; out.throttle = this.shifting > 0 && this.shiftTo > this.gear && manual ? this.thr * (this.shifting < 0.75 ? 0.02 : 0.6) : this.thr; out.load = scripted ? this.load : this.load; out.boost = this.boost; out.speed = this.neutral ? 0 : this.speed; out.gear = this.neutral ? 0 : this.gear; out.shifting = this.shifting; out.limiter = this.limiter; out.clutch = clutch;
    this.t += dt; return this.t < this.length;
  }
}
