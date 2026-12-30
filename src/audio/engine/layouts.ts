// Crank geometry: when every chamber fires and which pipes its exhaust travels through. This table alone decides which engine
// orders exist (firing order, half orders, the V8 burble), so it is kept apart from everything that is a matter of tuning.
//
// Angles are degrees of crankshaft (eccentric shaft for rotaries) after the firing top dead centre of chamber 0.
import type { EngineType } from '../../core/contracts/vehicle.ts';

export interface Layout {
  revs: number;       // crank revolutions per complete cycle: 2 for four-strokes, 3 for a rotary
  fire: number[];     // firing angle of each chamber
  pipe: number[];     // chamber -> primary pipe
  group: number[];    // primary pipe -> collector
  line: number[];     // collector -> exhaust line (0 = left, 1 = right)
}

/** Firing order (1-based cylinder numbers) with a fixed or an alternating interval -> angle per cylinder. */
function fireAngles(order: number[], intervals: number[]): number[] {
  const out = new Array<number>(order.length).fill(0); let a = 0;
  for (let i = 0; i < order.length; i++) { out[order[i]! - 1] = a; a += intervals[i % intervals.length]!; }
  return out;
}
/** Groups are lists of cylinder numbers that share a collector. */
function headers(n: number, groups: number[][]): number[] {
  const g = new Array<number>(n).fill(0); groups.forEach((list, i) => { for (const c of list) g[c - 1] = i; }); return g;
}
const seq = (n: number): number[] => Array.from({ length: n }, (_, i) => i);
const four = (order: number[], intervals: number[], groups: number[][], line: number[]): Layout => ({ revs: 2, fire: fireAngles(order, intervals), pipe: seq(order.length), group: headers(order.length, groups), line });

export const LAYOUTS = {
  /* inline */
  i3: four([1, 3, 2], [240], [[1, 2, 3]], [0]),
  i4: four([1, 3, 4, 2], [180], [[1, 2, 3, 4]], [0]),                              // 4-into-1
  i4tri: four([1, 3, 4, 2], [180], [[1, 4], [2, 3]], [0, 0]),                      // 4-2-1: cylinders 360 degrees apart are paired
  i5: four([1, 2, 4, 5, 3], [144], [[1, 2, 3, 4, 5]], [0]),
  i6: four([1, 5, 3, 6, 2, 4], [120], [[1, 2, 3], [4, 5, 6]], [0, 0]),             // front and rear three, then merged
  i6single: four([1, 5, 3, 6, 2, 4], [120], [[1, 2, 3, 4, 5, 6]], [0]),            // one log manifold
  /* boxer: the left pair reaches the merge through a long cross-over pipe (unequal-length headers) */
  f4: four([1, 3, 2, 4], [180], [[1, 3], [2, 4]], [0, 0]),
  f6: four([1, 6, 2, 4, 3, 5], [120], [[1, 2, 3], [4, 5, 6]], [0, 1]),
  f6turbo: four([1, 6, 2, 4, 3, 5], [120], [[1, 2, 3], [4, 5, 6]], [0, 0]),        // both banks end in one turbo
  /* V */
  v6: four([1, 2, 3, 4, 5, 6], [120], [[1, 3, 5], [2, 4, 6]], [0, 1]),             // 60 degrees, even
  v6odd: four([1, 6, 5, 4, 3, 2], [90, 150], [[1, 3, 5], [2, 4, 6]], [0, 1]),      // 90 degrees on three shared pins: uneven
  v8cross: four([1, 8, 4, 3, 6, 5, 7, 2], [90], [[1, 3, 5, 7], [2, 4, 6, 8]], [0, 1]), // each bank fires 270-180-90-180: the burble
  v8flat: four([1, 5, 3, 7, 4, 8, 2, 6], [90], [[1, 2, 3, 4], [5, 6, 7, 8]], [0, 1]),  // each bank is an even inline four
  v10: four([1, 6, 5, 10, 2, 7, 3, 8, 4, 9], [72], [[1, 2, 3, 4, 5], [6, 7, 8, 9, 10]], [0, 1]),
  v10odd: four([1, 6, 5, 10, 2, 7, 3, 8, 4, 9], [90, 54], [[1, 2, 3, 4, 5], [6, 7, 8, 9, 10]], [0, 1]), // 90 degree block on five shared pins
  v12: four([1, 12, 5, 8, 3, 10, 6, 7, 2, 11, 4, 9], [60], [[1, 2, 3], [4, 5, 6], [7, 8, 9], [10, 11, 12]], [0, 0, 1, 1]), // 3-into-1, twice per bank
  v12six: four([1, 12, 5, 8, 3, 10, 6, 7, 2, 11, 4, 9], [60], [[1, 2, 3, 4, 5, 6], [7, 8, 9, 10, 11, 12]], [0, 1]),        // 6-into-1 per bank
  w16: four([1, 14, 9, 4, 7, 12, 15, 6, 13, 8, 3, 16, 11, 2, 5, 10], [45], [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16]], [0, 0, 1, 1]), // one turbo per four cylinders
  /* rotary: every rotor has three faces that share one exhaust port, one power pulse per shaft revolution */
  r2: { revs: 3, fire: [0, 360, 720, 180, 540, 900], pipe: [0, 0, 0, 1, 1, 1], group: [0, 0], line: [0] } as Layout,
  r3: { revs: 3, fire: [0, 360, 720, 120, 480, 840, 240, 600, 960], pipe: [0, 0, 0, 1, 1, 1, 2, 2, 2], group: [0, 0, 0], line: [0] } as Layout,
} as const;
export type LayoutName = keyof typeof LAYOUTS;

export const DEFAULT_LAYOUT: Record<Exclude<EngineType, 'EV'>, LayoutName> = {
  I3: 'i3', I4: 'i4tri', I5: 'i5', I6: 'i6', F4: 'f4', F6: 'f6', V6: 'v6', V8X: 'v8cross', V8F: 'v8flat', V10: 'v10', V12: 'v12', W16: 'w16', R2: 'r2', R3: 'r3',
};

/** Theoretical strength (0..1) of an engine order from the firing angles alone; the reference that the analysis tool checks against. */
export function orderStrength(fire: readonly number[], order: number, members?: readonly number[]): number {
  let re = 0, im = 0, n = 0;
  for (let i = 0; i < fire.length; i++) { if (members && !members.includes(i)) continue; const a = (order * fire[i]! * Math.PI) / 180; re += Math.cos(a); im += Math.sin(a); n++; }
  return Math.hypot(re, im) / Math.max(1, n);
}
