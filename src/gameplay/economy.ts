// What everything pays and costs. Pure numbers and formulas without state; balanced with tools/gameplay/economy-sim.mjs
// (targets: first upgrade < 3 min, second car < 20 min, S class ~3 h, everything 12-15 h, never more than 25 min without something new).
import type { CarClass, VehicleState } from '../core/contracts/vehicle.ts';
import { clamp } from '../core/math.ts';

export interface Reward { cash: number; rep: number }
export const CLASSES: readonly CarClass[] = ['D', 'C', 'B', 'A', 'S', 'X'];
/** Tier = index of the car class: 0 = D .. 5 = X. Events, rewards and prices all scale with it. */
export const tierOfClass = (cls: string | undefined): number => Math.max(0, CLASSES.indexOf(cls as CarClass));
/** Two significant digits: prices look like prices, not like formulas. */
export const nice = (v: number): number => { if (v < 100) return Math.round(v / 10) * 10; const m = 10 ** (Math.floor(Math.log10(v)) - 1); return Math.round(v / m) * m; };

/* ------------------------------------------------ chains ------------------------------------------------ */
export const CHAIN_PAY = {
  cash: 0.44, growth: 1.05,                     // cash per point at level 1, factor per level
  rep: 0.062, repGrowth: 0.01,                  // rep per point, + share per level
  soft: 2500, power: 0.6,                       // points beyond `soft` count less and less: a 100,000 point chain is a party, not a pension
} as const;
/** Points after soft-capping: equal to p for small chains, growing like p^power for huge ones. */
export const softPoints = (p: number): number => CHAIN_PAY.soft * (Math.pow(1 + p / (CHAIN_PAY.soft * CHAIN_PAY.power), CHAIN_PAY.power) - 1);
export function chainReward(points: number, level: number, out: Reward): Reward {
  const s = softPoints(points); out.cash = Math.round((s * CHAIN_PAY.cash * Math.pow(CHAIN_PAY.growth, level - 1)) / 5) * 5; out.rep = Math.round(s * CHAIN_PAY.rep * (1 + CHAIN_PAY.repGrowth * (level - 1))); return out;
}

/* ------------------------------------------------ activities ------------------------------------------------ */
export type ActivityKind = 'circuit' | 'sprint' | 'drift' | 'time' | 'drag' | 'speedtrap' | 'speedzone' | 'jump' | 'delivery' | 'pursuit' | 'weave' | 'meet' | 'prologue';
export type Medal = 0 | 1 | 2 | 3;               // none, bronze, silver, gold
/** Gold reward at tier D. `minutes` = typical length, for balancing; `best` = which way a result improves (seconds vs points, km/h, metres). */
export const ACTIVITY: Record<ActivityKind, { cash: number; rep: number; minutes: number; best: 'low' | 'high' }> = {
  circuit: { cash: 7600, rep: 700, minutes: 3.6, best: 'low' }, sprint: { cash: 6400, rep: 600, minutes: 2.8, best: 'low' }, drag: { cash: 2600, rep: 230, minutes: 0.9, best: 'low' },
  time: { cash: 6200, rep: 620, minutes: 2.7, best: 'low' }, drift: { cash: 4400, rep: 460, minutes: 1.9, best: 'high' }, speedtrap: { cash: 1100, rep: 130, minutes: 0.4, best: 'high' },
  speedzone: { cash: 1900, rep: 200, minutes: 0.8, best: 'high' }, jump: { cash: 1500, rep: 170, minutes: 0.5, best: 'high' }, delivery: { cash: 5600, rep: 420, minutes: 2.6, best: 'low' },
  pursuit: { cash: 8200, rep: 900, minutes: 4, best: 'high' }, weave: { cash: 3000, rep: 330, minutes: 1.2, best: 'high' }, meet: { cash: 4200, rep: 380, minutes: 1.9, best: 'low' }, prologue: { cash: 0, rep: 110, minutes: 1.5, best: 'low' },
};
export const MEDAL_PAY: readonly number[] = [0.45, 0.66, 0.84, 1];
export const MEDAL_NAME: readonly string[] = ['NO MEDAL', 'BRONZE', 'SILVER', 'GOLD'];
export const TIER_CASH: readonly number[] = [1, 1.6, 2.6, 4.4, 8, 14.5];
export const TIER_REP: readonly number[] = [1, 1.15, 1.35, 1.6, 1.9, 2.2];
/** One-time extra for every medal step gained on an event, as a share of the gold reward. */
export const MEDAL_BONUS = 0.12;
/** Playing the same event again and again: 100 %, 92 %, 84 % ... never below 60 %. Any other event in between resets it. */
export const repeatPay = (timesInARow: number): number => Math.max(0.6, 1 - 0.08 * Math.max(0, timesInARow));

export function activityReward(kind: string, medal: Medal, tier: number, o: { previous?: Medal; repeats?: number } = {}, out: Reward = { cash: 0, rep: 0 }): Reward {
  const a = ACTIVITY[kind as ActivityKind] ?? ACTIVITY.meet, t = clamp(Math.round(tier), 0, 5), steps = Math.max(0, medal - (o.previous ?? medal)), f = MEDAL_PAY[medal] * repeatPay(o.repeats ?? 0) + steps * MEDAL_BONUS;
  out.cash = nice(a.cash * TIER_CASH[t] * f); out.rep = Math.round(a.rep * TIER_REP[t] * f); return out;
}
/** Is `value` better than `best` for this kind of activity? */
export const isBetter = (kind: string, value: number, best: number | undefined): boolean => best === undefined || !(best > 0) || (ACTIVITY[kind as ActivityKind]?.best === 'low' ? value < best : value > best);

/* ------------------------------------------------ exploring ------------------------------------------------ */
/** Things to find: how many there are (WORLD_DESIGN section 8), what one pays at level 1, and the bonus for the complete set. */
export const COLLECT: Record<string, { name: string; total: number; cash: number; rep: number; allCash: number; allRep: number }> = {
  smash: { name: 'Billboards', total: 24, cash: 3600, rep: 260, allCash: 200000, allRep: 6000 },
  rim: { name: 'Golden rims', total: 40, cash: 4500, rep: 320, allCash: 500000, allRep: 12000 },
  view: { name: 'Viewpoints', total: 10, cash: 4000, rep: 350, allCash: 100000, allRep: 2500 },
};
export const DISTRICT_VISIT: Reward = { cash: 2000, rep: 300 };
/** Finds, pursuits and fines keep up with the player: x1 at level 1, about x9 at level 50. */
export const levelScale = (level: number): number => 1 + 0.06 * (level - 1) + 0.0021 * (level - 1) * (level - 1);
export function collectReward(kind: string, level: number, complete: boolean, out: Reward = { cash: 0, rep: 0 }): Reward {
  const c = COLLECT[kind] ?? COLLECT.view; out.cash = nice(c.cash * levelScale(level)) + (complete ? c.allCash : 0); out.rep = Math.round(c.rep * (1 + 0.02 * (level - 1))) + (complete ? c.allRep : 0); return out;
}

/* ------------------------------------------------ police ------------------------------------------------ */
export function escapeReward(heat: number, seconds: number, level: number, out: Reward = { cash: 0, rep: 0 }): Reward {
  const h = clamp(heat, 1, 5), f = Math.pow(h, 1.35) * (1 + Math.min(1, seconds / 300)); out.cash = nice(1500 * f * levelScale(level)); out.rep = Math.round(170 * f * (1 + 0.015 * (level - 1))); return out;
}
/** Busted. A fine hurts a little and never ruins anybody: at most 8 % of what is in the pocket. */
export const fineFor = (heat: number, level: number, cash: number): number => { const f = nice(450 * Math.pow(clamp(heat, 1, 5), 1.3) * levelScale(level)); return Math.max(0, Math.min(f, Math.floor((cash * 0.08) / 10) * 10)); };

/* ------------------------------------------------ keeping the car alive ------------------------------------------------ */
/** Repair at a gas station. The own garage works for free, and so does the reset key. Capped at 5 % of the cash so that a wreck never blocks anybody. */
export function repairCost(damage: VehicleState['damage'], carPrice: number, cash: number): number {
  const d = clamp(damage.body * 0.5 + damage.engine * 0.25 + damage.steer * 0.12 + damage.susp * 0.13, 0, 1); if (d < 0.02) return 0;
  return Math.max(0, Math.min(nice(d * clamp(carPrice * 0.012, 200, 9000)), Math.floor((cash * 0.05) / 10) * 10));
}
/** Selling returns this share of the price of the car and its upgrades. */
export const RESALE = 0.6;

/* ------------------------------------------------ upgrades ------------------------------------------------ */
/** Price of stage 1 of an average performance line by class, and how the stages climb from there. */
export const PERF_BASE: Record<CarClass, number> = { D: 700, C: 1000, B: 1500, A: 2400, S: 3800, X: 5800 };
export const PERF_STAGE: readonly number[] = [1, 2, 3.8, 6.8];
/** Gift with every new level. */
export const levelBonus = (level: number): number => nice(600 * Math.pow(level, 1.35));
