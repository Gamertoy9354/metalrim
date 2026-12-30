// Fixed-step game loop: 120 Hz simulation, free-running rendering with interpolation, smooth slow motion.
import { damp } from './math.ts';
export const FIXED_DT = 1 / 120;
export interface LoopHooks { fixed(dt: number): void; frame(dt: number, real: number, alpha: number): void; }
interface Slow { scale: number; until: number; reason: string }
export class Loop {
  timeScale = 1; paused = false; alpha = 1; running = false; steps = 0; fpsCap = 0;
  private acc = 0; private last = 0; private raf = 0; private slows: Slow[] = []; private hooks: LoopHooks; private lastFrame = 0;
  constructor(hooks: LoopHooks) { this.hooks = hooks; }
  /** Strongest active request wins; returns to 1 smoothly. ms is wall-clock time. */
  slowmo(scale: number, ms: number, reason = ''): void { this.slows = this.slows.filter((s) => s.reason !== reason || !reason); this.slows.push({ scale, until: performance.now() + ms, reason }); }
  cancelSlowmo(): void { this.slows.length = 0; }
  start(): void { if (this.running) return; this.running = true; this.last = performance.now(); const f = (t: number): void => { if (!this.running) return; this.raf = requestAnimationFrame(f); if (this.fpsCap && t - this.lastFrame < 1000 / this.fpsCap - 1.5) return; this.lastFrame = t; this.tick(performance.now()); }; this.raf = requestAnimationFrame(f); }
  stop(): void { this.running = false; cancelAnimationFrame(this.raf); }
  /** Advance by hand (tests, frame-stepping). */
  tick(now: number): void {
    const real = Math.min(0.1, Math.max(0, (now - this.last) / 1000)); this.last = now;
    let target = 1; if (this.slows.length) { this.slows = this.slows.filter((s) => s.until > now); for (const s of this.slows) target = Math.min(target, s.scale); }
    this.timeScale = Math.abs(this.timeScale - target) < 0.004 ? target : damp(this.timeScale, target, target < this.timeScale ? 22 : 5, real);
    const dt = this.paused ? 0 : real * this.timeScale;
    this.acc += dt; this.steps = 0;
    while (this.acc >= FIXED_DT && this.steps < 10) { this.hooks.fixed(FIXED_DT); this.acc -= FIXED_DT; this.steps++; }
    if (this.steps >= 10) this.acc = 0;                 // too slow to keep up: drop time instead of spiralling
    this.alpha = this.acc / FIXED_DT;
    this.hooks.frame(dt, real, this.alpha);
  }
}
