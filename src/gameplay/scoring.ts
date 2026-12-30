// System 'score': turns tricks into a chain with a multiplier, banks it when the timer runs out, loses it in a crash.
// Detection lives in tricks.ts, money in economy.ts. Runs after every physics step, headless, without allocating while driving.
import type { GameEvents } from '../core/contracts/events.ts';
import type { Game, GameSystem, TrafficCarView, VehicleHandle } from '../core/contracts/game.ts';
import type { ImpactInfo } from '../core/contracts/vehicle.ts';
import { clamp, lerp, sat } from '../core/math.ts';
import { chainReward, type Reward } from './economy.ts';
import { TRICKS, Tricks, type Tier, type TrickDef, type TrickFrame, type TrickSink } from './tricks.ts';

/** Rules of the chain. */
export const CHAIN = {
  window: 3.5, windowMin: 2.2,                  // seconds until the next trick at x1 and at full multiplier: the higher you climb, the thinner the air
  max: 10,
  kiss: 1.2, wreck: 9,                          // m/s of dv: softer contacts are free, harder ones end the chain, everything between costs multiplier
  variety: 1.5,                                 // multiplier step for something not done in the last three tricks
} as const;
export const chainWindow = (mult: number): number => lerp(CHAIN.window, CHAIN.windowMin, (mult - 1) / (CHAIN.max - 1));

export interface ChainState {
  active: boolean;
  points: number;                               // finished tricks, before the multiplier
  live: number;                                 // tricks still running (drift, slipstream ...), before the multiplier
  mult: number;
  time: number;                                 // share of the timer left, 0..1 (what the HUD ring shows)
  left: number; window: number;                 // the same in seconds
  count: number;                                // tricks so far
}
/** Personal records. Kept for the session and, by the progression system, for ever (save.p.best). */
export interface Bests { chain: number; mult: number; tricks: number; drift: number; driftTime: number; driftAngle: number; links: number; gap: number; air: number; height: number; speed: number; smashes: number; takedowns: number } // SI units; gap = closest miss in m, 0 = none yet
export const noBests = (): Bests => ({ chain: 0, mult: 1, tricks: 0, drift: 0, driftTime: 0, driftAngle: 0, links: 0, gap: 0, air: 0, height: 0, speed: 0, smashes: 0, takedowns: 0 });

/** Description of a trick added by another module; anything left out gets a sensible default. */
export type NewTrick = Partial<Omit<TrickDef, 'index' | 'id' | 'words'>> & Pick<TrickDef, 'id' | 'words'>;
export interface TrickHandle {
  readonly def: TrickDef;
  /** One-shot trick, or the end of a continuous one. Returns the points really added (0 while nobody is driving). */
  award(points: number, tier?: Tier, label?: string, quiet?: boolean): number;
  /** Continuous trick: call every step or frame with the running value; quality 0..1 scales what `def.run` gives. */
  live(points: number, quality?: number): void;
  drop(): void;                                  // ended without a reward
}

const MAX_TRICKS = 96, T = TRICKS;
type Extras = GameSystem & { views?: readonly TrafficCarView[]; list?: readonly VehicleHandle[] };

export class ScoreSystem implements GameSystem, TrickSink {
  readonly name = 'score';
  readonly chain: ChainState = { active: false, points: 0, live: 0, mult: 1, time: 0, left: 0, window: CHAIN.window, count: 0 };
  readonly tricks: Tricks;
  /** All points banked since the game started. */
  total = 0;
  /** Records of this session / of all time. */
  session: Bests = noBests(); bests: Bests = noBests();
  /** Nitro earned by finished tricks since the nitro system last emptied it (share of a tank), and what running tricks give per second. */
  nitroEarned = 0; nitroFlow = 0;
  readonly livePoints = new Float64Array(MAX_TRICKS); readonly liveQuality = new Float64Array(MAX_TRICKS);

  private game!: Game; private readonly offs: (() => void)[] = []; private defs: TrickDef[] = Object.values(TRICKS); private running: TrickDef[] = [];
  private driving = false; private crashed = false; private t = 0; private beat = 0; private flipped = 0;
  private readonly heat = new Float64Array(MAX_TRICKS); private readonly heatAt = new Float64Array(MAX_TRICKS); private readonly held = new Float64Array(MAX_TRICKS); private readonly lastWord = new Int8Array(MAX_TRICKS * 4).fill(-1);
  private recent0 = -1; private recent1 = -1; private recent2 = -1; private touchAt = -99; private touchDv = 0; private slowAt = -99; private feelAt = -99; private feelPower = 0; private downs = 0;
  // reused event payloads
  private readonly eScore: GameEvents['score'] = { kind: '', label: '', points: 0, tier: 0 }; private readonly eCombo: GameEvents['combo'] = { points: 0, mult: 1, time: 0 }; private readonly eBank: GameEvents['comboBank'] = { points: 0, cash: 0, rep: 0, mult: 1, count: 0 };
  private readonly eLost: GameEvents['comboLost'] = { points: 0 }; private readonly eSlow: GameEvents['slowmo'] = { scale: 0.3, ms: 60, reason: 'nearMiss' }; private readonly eShake: GameEvents['shake'] = { strength: 0, ms: 0 }; private readonly eRumble: GameEvents['rumble'] = { low: 0, high: 0, ms: 0 };
  private readonly reward: Reward = { cash: 0, rep: 0 };

  constructor() { this.tricks = undefined as unknown as Tricks; this.collectRunning(); }

  init(game: Game): void {
    this.game = game; const ev = game.events; (this as { tricks: Tricks }).tricks = new Tricks(this, ev);
    const mine = (id: number): boolean => game.player !== null && id === game.player.id;
    this.offs.push(
      ev.on('impact', (e) => { if (mine(e.id) && !this.tricks.impact(e.info)) this.touch(e.info); }),
      ev.on('scrape', (e) => { if (mine(e.id)) this.tricks.scrape(e); }),
      ev.on('crash', (e) => { if (mine(e.id)) this.lose(); }),
      ev.on('land', (e) => this.tricks.air.landed(this.tricks.frame, e.hard)),
      ev.on('reset', () => { const s = game.player?.state; if (s && (s.upside || s.airTime > 1)) this.lose(); else this.tricks.reset(); }),   // no escape from a crash by pressing R
      ev.on('nearMiss', (e) => { if (e.otherId < 0) { if (this.driving) this.tricks.passes.scenery(this.tricks.frame, e); } else { const g = Math.max(0.001, e.gap), s = this.session, b = this.bests; if (s.gap === 0 || g < s.gap) s.gap = g; if (b.gap === 0 || g < b.gap) b.gap = g; } }),
      ev.on('driftEnd', (e) => { if (e.crashed) return; this.record('drift', e.score); this.record('driftTime', e.time); this.record('driftAngle', e.maxAngle); this.record('links', this.tricks.drift.links); }),
      ev.on('propHit', (e) => { if (this.driving) this.tricks.propHit(e); }),
      ev.on('takedown', (e) => { this.tricks.takedown(e); this.downs++; }),
      ev.on('pursuit', (e) => { if (e.state === 'evaded') this.tricks.escaped(e.heat); else if (e.state === 'busted') this.lose(); }),
      ev.on('carChanged', () => this.tricks.reset()),
    );
  }
  dispose(): void { for (const f of this.offs) f(); this.offs.length = 0; }

  /** 0..1 while in the wake of another car. The vehicle simulation multiplies its drag area by (1 - 0.45 x slipstream) or similar. */
  get slipstream(): number { return this.tricks.slip.amount; }
  private record(k: keyof Bests, v: number): void { if (v > this.session[k]) this.session[k] = v; if (v > this.bests[k]) this.bests[k] = v; }
  /** What the chain would be worth if it were banked now. */
  get value(): number { return Math.round((this.chain.points + this.chain.live) * this.chain.mult); }

  /* ---- extension point ---- */
  /** Adds a trick (or replaces the one with the same id). The optional detector runs after the built-in ones on every step while driving. */
  registerTrick(trick: NewTrick, detector?: (f: TrickFrame, handle: TrickHandle) => void): TrickHandle {
    const old = this.defs.findIndex((d) => d.id === trick.id), index = old >= 0 ? old : this.defs.length; if (index >= MAX_TRICKS) throw new Error('Too many tricks');
    const def: TrickDef = { step: 0.25, refill: 1, nitro: 0.05, fade: 0.9, floor: 0.3, recover: 15, ...trick, index }; this.defs = this.defs.slice(); this.defs[index] = def; this.collectRunning();
    const handle: TrickHandle = {
      def, award: (points, tier = 0, label, quiet) => this.award(def, points, tier, label, quiet),
      live: (points, quality = 1) => { this.livePoints[index] = points; this.liveQuality[index] = this.driving ? quality : 0; }, drop: () => { this.livePoints[index] = this.liveQuality[index] = 0; },
    };
    if (detector) this.tricks.addDetector((f) => detector(f, handle));
    return handle;
  }
  trick(id: string): TrickDef | undefined { return this.defs.find((d) => d.id === id); }
  private collectRunning(): void { this.running = this.defs.filter((d) => d.run); }

  /* ---- awards ---- */
  private heatOf(def: TrickDef): number { return this.heat[def.index] * Math.exp((this.heatAt[def.index] - this.t) / def.recover); }
  /** The more often the same thing comes up, the less it pays (1 .. def.floor); it recovers while the driver does something else. */
  worth(def: TrickDef): number { return Math.max(def.floor, Math.pow(def.fade, this.heatOf(def))); }
  award(def: TrickDef, points: number, tier: Tier = 0, label?: string, quiet = false): number {
    const i = def.index; this.livePoints[i] = this.liveQuality[i] = 0; if ((!this.driving && !this.crashed) || !(points > 0)) return 0;
    const heat = this.heatOf(def), pay = this.worth(def); this.heat[i] = Math.min(heat + 1, Math.log(Math.max(0.01, def.floor)) / Math.log(Math.min(0.999, def.fade))); this.heatAt[i] = this.t;
    const add = Math.round(points * pay * 0.2) * 5; if (add <= 0) return 0;
    const c = this.chain, first = c.count === 0; if (!c.active) this.begin();
    c.points += add; c.count++;
    const fresh = i !== this.recent0 && i !== this.recent1 && i !== this.recent2; this.recent2 = this.recent1; this.recent1 = this.recent0; this.recent0 = i;
    if (!first || def.step >= 1) { c.mult = Math.min(CHAIN.max, c.mult + def.step * (0.3 + 0.7 * pay) * (fresh ? CHAIN.variety : 1)); c.window = chainWindow(c.mult); }
    c.left = Math.max(c.left, c.window * def.refill * Math.min(1, pay * 2)); c.time = Math.min(1, c.left / c.window);   // worn-out tricks cannot keep a chain alive for ever
    this.nitroEarned = Math.min(2, this.nitroEarned + def.nitro * (0.4 + 0.6 * pay));
    this.held[i] += add;
    if (!quiet) { const e = this.eScore; e.kind = def.id; e.label = label ?? this.word(def, tier); e.points = this.held[i]; e.tier = tier; this.held[i] = 0; this.game.events.emit('score', e); this.feel(def, tier); }
    this.sendCombo(); return add;
  }
  /** One of the texts of that tier; the plain name comes up a third of the time, and never the same text twice in a row. */
  private word(def: TrickDef, tier: number): string {
    let k = Math.min(tier, def.words.length - 1); while (k > 0 && !def.words[k]?.length) k--; const list = def.words[k], slot = def.index * 4 + k, last = this.lastWord[slot];
    let i = Math.random() < 0.34 ? 0 : Math.floor(Math.random() * list.length); if (i === last && list.length > 1) i = (i + 1 + Math.floor(Math.random() * (list.length - 1))) % list.length;
    this.lastWord[slot] = i; return list[i];
  }
  private begin(): void { const c = this.chain; c.active = true; c.points = 0; c.count = 0; c.mult = 1; c.window = c.left = CHAIN.window; c.time = 1; this.recent0 = this.recent1 = this.recent2 = -1; this.downs = 0; }
  private clear(): void { const c = this.chain; c.active = false; c.points = c.live = c.count = c.left = c.time = 0; c.mult = 1; c.window = CHAIN.window; this.held.fill(0); this.tricks.chainEnded(); this.sendCombo(); }
  private sendCombo(): void { const c = this.chain, e = this.eCombo; e.points = c.points + Math.round(c.live); e.mult = c.mult; e.time = c.time; this.beat = 6; this.game.events.emit('combo', e); }

  /** Hands the chain over to the bank. Called by the timer; call it yourself before the player leaves the road (garage, end of an event). */
  bank(): void {
    const c = this.chain; if (!c.active) return; const total = Math.round(c.points * c.mult), e = this.eBank;
    if (total > 0) {
      chainReward(total, this.game.save?.p.level ?? 1, this.reward); e.points = total; e.cash = this.reward.cash; e.rep = this.reward.rep; e.mult = c.mult; e.count = c.count; this.total += total;
      const record = this.bests.chain; this.record('chain', total); this.record('mult', c.mult); this.record('tricks', c.count); this.record('takedowns', this.downs);
      this.clear(); this.game.events.emit('comboBank', e);
      if (record > 5000 && total > record * 1.05) this.game.events.emit('toast', { text: 'New best chain', sub: total.toLocaleString('en-US') + ' points', icon: 'record', ms: 2600 });
    } else this.clear();
  }
  /** The chain is gone. */
  lose(): void { const total = this.chain.active ? this.value : 0; this.tricks.reset(true); if (!this.chain.active) return; this.clear(); if (total > 0) { this.eLost.points = total; this.game.events.emit('comboLost', this.eLost); } }

  /** A contact that is no crash: costs multiplier and time, in proportion. Several contacts within half a second count as one. */
  private touch(i: ImpactInfo): void {
    if (i.dv >= CHAIN.wreck) { this.lose(); return; }
    const c = this.chain, soft = i.against === 'prop' || i.against === 'ground' ? 4 : CHAIN.kiss; if (!c.active || i.dv < soft) return;    // things that break and hard landings are part of the fun
    const same = this.t - this.touchAt < 0.5, worse = same ? i.dv - this.touchDv : i.dv; if (same && worse <= 0) return;
    this.touchDv = i.dv; this.touchAt = this.t; const k = sat((worse - (same ? 0 : soft)) / (CHAIN.wreck - soft));
    c.mult = 1 + (c.mult - 1) * lerp(0.92, 0.4, k); c.window = chainWindow(c.mult); c.left = Math.min(c.left, c.window * lerp(0.9, 0.35, k)); c.time = c.left / c.window; this.sendCombo();
  }

  /** Feedback requests: a blink of slow motion for the closest passes, short shakes and rumbles. Rate-limited so that a perfect run stays readable. */
  private feel(def: TrickDef, tier: Tier): void {
    const close = def === T.closeShave || def === T.limbo || def === T.leapfrog || (def === T.thread && tier > 0) || (def === T.oncoming && tier > 1), big = def === T.takedown || def === T.copDown || def === T.rivalDown;
    if (close && this.t - this.slowAt > 2.5) { this.slowAt = this.t; this.eSlow.scale = tier > 1 ? 0.22 : 0.32; this.game.events.emit('slowmo', this.eSlow); }
    const power = big ? 0.4 : close ? 0.22 : def === T.nearMiss || def === T.thread || def === T.oncoming || def === T.wreckDodge ? 0.13 : def === T.skim || def === T.wallTap ? 0.1 : 0; if (power === 0) return;
    const since = this.t - this.feelAt; if (since < 0.16 || (since < 0.5 && power <= this.feelPower)) return; this.feelAt = this.t; this.feelPower = power;
    this.eShake.strength = power + 0.03 * tier; this.eShake.ms = big ? 220 : 110; this.eRumble.low = big ? 0.8 : power; this.eRumble.high = clamp(power * 3, 0.3, 0.9); this.eRumble.ms = big ? 160 : 70;
    this.game.events.emit('shake', this.eShake); this.game.events.emit('rumble', this.eRumble);
  }

  /* ---- per step ---- */
  postStep(dt: number): void {
    const g = this.game, player = g.player, m = g.mode; if (m === 'pause' || m === 'photo') return; this.t += dt; this.follow(m, player !== null);
    if (this.driving && player) {
      this.tricks.step(dt, player, g.get<Extras>('traffic')?.views, g.get<Extras>('vehicles')?.list, g.world, g.settings?.v.units === 'mph');
      const s = player.state; this.flipped = s.upside ? this.flipped + dt : 0; if (this.flipped > 0.8) { this.flipped = -1e9; this.lose(); } // lying on the roof is a crash, too
    }
    if (this.driving || this.crashed) this.run(dt);
  }
  update(): void { this.follow(this.game.mode, this.game.player !== null); }                                    // the garage may stop the physics
  private follow(mode: Game['mode'], car: boolean): void {
    if (mode === 'pause' || mode === 'photo') return;                                                          // everything waits
    const on = car && (mode === 'drive' || mode === 'event'); this.crashed = car && mode === 'crash'; if (on === this.driving) return;
    if (!on) { if (!this.crashed) { this.tricks.drift.end(null, 0); this.driving = false; this.bank(); } this.tricks.reset(); this.nitroFlow = 0; }
    this.driving = on;
  }
  private run(dt: number): void {
    const c = this.chain, list = this.running, q = this.liveQuality, p = this.livePoints; let hold = 0, live = 0, flow = 0, grow = 0;
    for (let k = 0; k < list.length; k++) { const i = list[k].index, v = q[i]; if (v <= 0) continue; const r = list[k].run!; live += p[i] * this.worth(list[k]); flow += r.nitro * v; grow += r.mult * v; if (v >= 0.01 && r.hold > hold) hold = r.hold; }
    c.live = live; this.nitroFlow = flow;
    if (!c.active) { if (live < 40) return; this.begin(); }
    if (grow > 0) { c.mult = Math.min(CHAIN.max, c.mult + grow * dt); c.window = chainWindow(c.mult); }
    if (hold >= 1) c.left = Math.max(c.left, c.window * 0.999); else c.left -= dt * (1 - hold);
    if (c.left <= 0) { this.bank(); return; }
    c.time = Math.min(1, c.left / c.window);
    if (--this.beat <= 0) {                                                                                     // 20 Hz between tricks
      const t = this.tricks; if (t.air.active) { this.record('air', t.air.time); this.record('height', t.air.height); } this.record('smashes', t.smashes); this.record('speed', t.frame.speed); this.sendCombo();
    }
  }
}
