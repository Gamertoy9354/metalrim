// System 'nitro': fills the player's tank from tricks and adds two things on top of the plain boost of the vehicle simulation.
//   Perfect boost: press again right after a burst has ended (released, or tank empty) and a stronger second stage lights. The second stage has
//   a fixed length; press again around its end for the third. Too early or too late, and it is an ordinary boost.
//   Overdrive: a full tank is under pressure. The next burst starts harder, more so the more nitro was earned on top of a full tank.
// Hand-shake with the simulation: it owns state.nitro (0..1), drains it by dt / params.nitro.capacity while burning (state.nitroOn) and refills
// params.nitro.regen per second. We only add to the tank, hand back part of the drain during special stages, and scale params.nitro.force.
import type { Game, GameSystem, VehicleHandle } from '../core/contracts/game.ts';
import type { VehicleParams } from '../core/contracts/vehicle.ts';
import { clamp, damp } from '../core/math.ts';
import type { ScoreSystem } from './scoring.ts';
import { TRICKS, type TrickDef } from './tricks.ts';

export const NITRO = {
  burst: 0.8,                                    // s: shorter bursts cannot be chained, hammering the key gets nobody anywhere
  late: 0.36, lead: 0.25,                        // s: the window stays open this long after a burst, and opens this long before a timed stage is over
  power: [1, 1, 1.45, 1.8], time: [0, 0, 1.2, 1.4], drain: [1, 1, 0.55, 0.45], // by stage 0..3: force factor, length in s (0 = as long as the key is held), share of the normal consumption
  over: { power: 1.35, more: 0.25, time: 1.5, longer: 1.5, drain: 0.5 },       // overdrive; `more` and `longer` at full over-pressure
  fill: 1.4,                                     // tanks per second at which earned nitro flows in: the gauge moves, it does not jump
  spill: 0.5,                                    // share of the surplus that turns into over-pressure while the tank is full
} as const;

export class NitroSystem implements GameSystem {
  readonly name = 'nitro';
  /** 0 = off, 1 = normal burst, 2 and 3 = perfect boosts. */
  stage = 0;
  /** Force factor in effect: flame length, FOV kick and sound can follow it. 1 while nothing special happens. */
  power = 1;
  /** Over-pressure on top of a full tank, 0..1, and whether an overdrive is running. */
  over = 0; overdrive = false;
  /** Share of the perfect-boost window that is left, 0 = closed. The HUD lights the arc while it is above 0. */
  window = 0;
  /** Perfect boosts since the start of the session. */
  perfects = 0;
  private game!: Game; private readonly offs: (() => void)[] = []; private pending = 0; private was = false;
  private burn = 0; private left = 0;            // seconds burnt in this stage, seconds left of a timed one
  private last = 0; private since = 0;           // stage that has just ended (0 = nothing to chain) and how long ago
  private overLeft = 0; private overPower = 1;
  private ref: VehicleParams['nitro'] | null = null; private base = 0; private applied = 0;
  private readonly shake = { strength: 0.26, ms: 200 }; private readonly rumble = { low: 0.7, high: 0.6, ms: 180 };

  init(game: Game): void {
    this.game = game; const ev = game.events;
    this.offs.push(ev.on('carChanged', () => this.stop()), ev.on('reset', () => this.stop()), ev.on('crash', (e) => { if (e.id === game.player?.id) { this.stop(); this.over = 0; } }));
  }
  dispose(): void { this.stop(); for (const f of this.offs) f(); this.offs.length = 0; }

  /** Adds a share of the tank (0.1 = 10 %). Flows in quickly but visibly; what does not fit becomes over-pressure. */
  addNitro(amount: number): void { if (amount > 0) this.pending = Math.min(2, this.pending + amount); }
  /** Full tank at once, for the start of an event. */
  refill(): void { const s = this.game.player?.state; if (s) s.nitro = 1; this.pending = 0; }
  /** Tank full: the next press is an overdrive. */
  get armed(): boolean { return (this.game.player?.state.nitro ?? 0) > 0.985; }

  /** Everything off; the car gets its own nitro force back. */
  private stop(): void {
    this.stage = this.last = 0; this.burn = this.left = this.overLeft = this.window = 0; this.overdrive = false; this.power = 1;
    if (this.ref && this.ref.force === this.applied) this.ref.force = this.base; this.ref = null;
  }
  private scale(v: VehicleHandle, power: number): void {
    const n = v.params.nitro; if (n !== this.ref || n.force !== this.applied) { this.ref = n; this.base = n.force; }   // new car, or somebody derived the parameters again
    n.force = this.applied = power === 1 ? this.base : this.base * power;
  }

  fixedUpdate(dt: number): void {
    const g = this.game, v = g.player; if (!v || (g.mode !== 'drive' && g.mode !== 'event')) { if (this.stage || this.ref) this.stop(); return; }
    const s = v.state, score = g.get<ScoreSystem>('score'), key = v.input.nitro, pressed = key && !this.was, capacity = Math.max(0.5, v.params.nitro.capacity); this.was = key;
    if (score) { this.addNitro(score.nitroEarned + score.nitroFlow * dt); score.nitroEarned = 0; }

    if (this.last > 0 && (this.since += dt) > NITRO.late) this.last = 0;                                // window missed
    if (pressed) {
      if (this.last > 0) this.ignite(this.last + 1, s.nitro, capacity, v);
      else if (this.stage === 0 && s.nitro > 0.02) { this.stage = 1; this.burn = this.left = 0; if (this.armed) this.release(); }
    }
    if (this.stage > 0) {
      if (key && (s.nitro > 0.0005 || this.left > 0)) {
        if (s.nitroOn) this.burn += dt;
        const drain = Math.min(NITRO.drain[this.stage], this.overLeft > 0 ? NITRO.over.drain : 1); if (drain < 1 && s.nitroOn) s.nitro = Math.min(1, s.nitro + ((1 - drain) * dt) / capacity);
        if (this.overLeft > 0 && (this.overLeft -= dt) <= 0) this.overdrive = false;
        if (this.left > 0 && (this.left -= dt) <= 0) { this.offer(this.stage); this.stage = 1; this.burn = this.left = 0; }   // time is up: burns on as a normal boost, with the window open
      } else {                                                                                            // key released or tank empty
        if (this.left > 0 ? this.left <= NITRO.lead : this.last === 0 && this.burn >= NITRO.burst) this.offer(this.stage);
        this.stage = 0; this.burn = this.left = this.overLeft = 0; this.overdrive = false;
      }
    }
    this.window = this.last > 0 ? 1 - this.since / NITRO.late : this.stage === 2 && this.left <= NITRO.lead ? 1 : 0;

    const want = NITRO.power[this.stage] * (this.overdrive ? this.overPower : 1); this.power = Math.abs(want - this.power) < 0.004 ? want : damp(this.power, want, want > this.power ? 30 : 9, dt); this.scale(v, this.power);
    this.fillTank(s, dt);
  }
  private fillTank(s: VehicleHandle['state'], dt: number): void {
    if (this.pending > 0) {
      const flow = Math.min(this.pending, NITRO.fill * dt), into = Math.min(flow, Math.max(0, 1 - s.nitro)); this.pending = this.pending - flow < 1e-6 ? 0 : this.pending - flow; s.nitro += into;
      if (flow > into) this.over = clamp(this.over + (flow - into) * NITRO.spill, 0, 1);
    }
    if (s.nitro < 0.9 && !this.overdrive) this.over = Math.max(0, this.over - dt * 0.05);                // pressure is lost when the tank is not kept full
  }
  /** A burst is over: from now on, and for a moment only, a press lights the next stage. */
  private offer(stage: number): void { this.last = stage < 3 ? stage : 0; this.since = 0; }
  private ignite(next: number, tank: number, capacity: number, v: VehicleHandle): void {
    this.stage = next; this.left = NITRO.time[next]; this.burn = 0; this.last = 0; this.perfects++;
    v.state.nitro = Math.min(1, Math.max(tank, (this.left * NITRO.drain[next]) / capacity + 0.02));       // the stage is guaranteed, even from the last drop
    this.reward(TRICKS.perfectBoost, next === 3 ? 140 : 70, next === 3 ? 1 : 0);
  }
  private release(): void {
    const o = this.over; this.overPower = NITRO.over.power + NITRO.over.more * o; this.overLeft = NITRO.over.time + NITRO.over.longer * o; this.overdrive = true; this.over = 0; this.reward(TRICKS.overdrive, 80 + 160 * o, o > 0.95 ? 2 : o > 0.5 ? 1 : 0);
  }
  private reward(def: TrickDef, points: number, tier: 0 | 1 | 2): void { this.game.get<ScoreSystem>('score')?.award(def, points, tier); this.game.events.emit('shake', this.shake); this.game.events.emit('rumble', this.rumble); }
}
