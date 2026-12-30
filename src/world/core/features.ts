// Things along the roads that both the picture and the collisions need: barriers, lamps, signals. Pure functions of the island data.
import type { BarrierKind, LampKind } from '../../core/contracts/world.ts';
import type { Island } from './data.ts';
import { lanes } from './surface.ts';

export interface BarrierRun { e: number; l: number; s0: number; s1: number; kind: BarrierKind; side: number }   // l = lateral offset of the face towards the road, side +1 left / -1 right / 0 median
export interface Lamp { x: number; y: number; z: number; yaw: number; e: number; s: number; l: number; kind: LampKind; reach: number; h: number; two: boolean }
export interface Signal { x: number; y: number; z: number; yaw: number; node: number; group: 0 | 1; reach: number; e: number; end: 0 | 1 }
export const LAMP_H: Record<string, number> = { city: 8.6, highway: 11, town: 6.4, park: 4.4, neon: 5.6, flood: 13 };

export const _at = { x: 0, y: 0, z: 0, fx: 0, fz: 1, k: 0 };
/** Point at s metres along an edge with lateral offset l. */
export function edgeAt(I: Island, e: number, s: number, l = 0): typeof _at {
  let a = I.es[e], b = a + I.ec[e] - 1; const hi = b; while (b - a > 1) { const m = (a + b) >> 1; if (I.cum[m] <= s) a = m; else b = m; } const u = Math.max(0, Math.min(1, (s - I.cum[a]) / (I.cum[b] - I.cum[a] || 1))), P = I.pts; void hi;
  let fx = I.tx[a] + (I.tx[b] - I.tx[a]) * u, fz = I.tz[a] + (I.tz[b] - I.tz[a]) * u; const n = Math.hypot(fx, fz) || 1; fx /= n; fz /= n; _at.fx = fx; _at.fz = fz; _at.x = P[a * 3] + (P[b * 3] - P[a * 3]) * u + fz * l; _at.z = P[a * 3 + 2] + (P[b * 3 + 2] - P[a * 3 + 2]) * u - fx * l; _at.y = P[a * 3 + 1] + (P[b * 3 + 1] - P[a * 3 + 1]) * u; _at.k = a; return _at;
}
const stAt = (I: Island, e: number, s: number): number => I.st[edgeAt(I, e, s).k];

export function barrierRuns(I: Island): BarrierRun[] {
  const open = new Map<number, number[][]>(); for (const o of I.openings) { const k = o[0] * 2 + (o[1] > 0 ? 1 : 0); let l = open.get(k); if (!l) open.set(k, (l = [])); l.push([o[2], o[3]]); } const out: BarrierRun[] = [];
  for (let e = 0; e < I.ne; e++) {
    const p = I.profiles[I.ep[e]], a = I.trimA[e], b = I.len[e] - I.trimB[e]; if (b - a < 1) continue; const n0 = I.es[e], n = I.ec[e];
    for (const side of [1, -1]) {
      const kind = side > 0 ? p.barrierL : p.barrierR, w = side > 0 ? p.wL + p.walkL : p.wR + p.walkR; let runs: [number, number, BarrierKind][] = [];
      if (kind !== 'none') runs = [[a, b, kind]]; else { let s = -1; for (let i = 0; i < n; i++) { const el = I.st[n0 + i] > 0, c = I.cum[n0 + i]; if (el && s < 0) s = Math.max(a, c); if ((!el || i === n - 1) && s >= 0) { const t = Math.min(b, c); if (t - s > 1) runs.push([s, t, p.walkL > 0 ? 'fence' : 'wall']); s = -1; } } }
      for (const o of open.get(e * 2 + (side > 0 ? 1 : 0)) ?? []) runs = runs.flatMap(([x, y, k]) => (o[1] <= x || o[0] >= y ? [[x, y, k]] : [[x, o[0], k], [o[1], y, k]]) as [number, number, BarrierKind][]);
      for (const [x, y, k] of runs) if (y - x > 0.8) out.push({ e, l: side * (w + 0.05), s0: x, s1: y, kind: k, side });
    }
    if (p.medianKind === 'barrier') out.push({ e, l: 0, s0: a, s1: b, kind: 'jersey', side: 0 });
  }
  return out;
}
export function lampsOf(I: Island, e: number): Lamp[] {
  const p = I.profiles[I.ep[e]], out: Lamp[] = []; if (p.lamps === 'none' || p.cls === 'runway') return out; const h = LAMP_H[p.lamps] ?? 8, g = p.lampGap, put = (s: number, l: number, dir: number, two = false): void => { if (s < I.trimA[e] + 1 || s > I.len[e] - I.trimB[e] - 1) return; if (stAt(I, e, s) === 2) return; const q = edgeAt(I, e, s, l); out.push({ x: q.x, y: q.y + (Math.abs(l) > p.wL && p.walkL > 0 ? p.kerb : 0), z: q.z, yaw: Math.atan2(-q.fz * dir, q.fx * dir), e, s, l, kind: p.lamps, reach: p.lamps === 'park' || p.lamps === 'neon' ? 0.9 : p.lamps === 'flood' ? 1.2 : 2.6, h, two }); };
  const both = p.walkL > 0 || p.cls === 'avenue', oneSide = !both; for (let k = 0; k * g < I.len[e] + g; k++) { if (p.medianKind === 'barrier') put((k + 0.5) * g, 0, 1, true); else { const w = p.wR + (p.walkR > 0 ? 0.55 : 0.9); put((k + 0.5) * g, -w, -1); if (!oneSide) put(k * g, p.wL + (p.walkL > 0 ? 0.55 : 0.9), 1); } }
  return out;
}
/** Distance along the edge between lamps and lateral place of the light, as the road shader needs them: gap, lateral right, lateral left (0 = none), height. */
export function lampLayout(p: Island['profiles'][number]): [number, number, number, number] {
  if (p.lamps === 'none' || p.cls === 'runway') return [0, 0, 0, 1]; const h = LAMP_H[p.lamps] ?? 8; if (p.medianKind === 'barrier') return [p.lampGap, 2.6, 2.6, -h]; const r = p.lamps === 'park' || p.lamps === 'neon' ? 0.9 : p.lamps === 'flood' ? 1.2 : 2.6, w = p.wR + (p.walkR > 0 ? 0.55 : 0.9) - r; return [p.lampGap, w, p.walkL > 0 || p.cls === 'avenue' ? w : 0, h];
}
export const CYCLE = 26;
/** 0 green, 1 yellow, 2 red */
export function signalState(node: number, group: number, time: number): 0 | 1 | 2 { const t = (time + ((node * 7) % CYCLE) + (group ? CYCLE / 2 : 0)) % CYCLE; return t < 9.5 ? 0 : t < 11.5 ? 1 : 2; }
export function armsOf(I: Island): Map<number, { e: number; end: 0 | 1; fx: number; fz: number }[]> { const m = new Map<number, { e: number; end: 0 | 1; fx: number; fz: number }[]>(); for (let e = 0; e < I.ne; e++) { const a = I.es[e], b = a + I.ec[e] - 1; for (const end of [0, 1] as const) { const n = end ? I.eb[e] : I.ea[e]; if (n < 0) continue; const k = end ? b : a, s = end ? -1 : 1; let l = m.get(n); if (!l) m.set(n, (l = [])); l.push({ e, end, fx: I.tx[k] * s, fz: I.tz[k] * s }); } } return m; }
export function signalsOf(I: Island, node: number, arms: { e: number; end: 0 | 1; fx: number; fz: number }[]): Signal[] {
  const out: Signal[] = [], ref = arms[0]; if (!ref) return out; for (const a of arms) { const p = I.profiles[I.ep[a.e]], inbound = a.end === 1 ? p.lanesF : p.lanesB; if (!inbound) continue; const right = a.end === 1 ? -p.wR - 0.7 : p.wL + 0.7, s = a.end === 1 ? I.len[a.e] - I.trimB[a.e] - 0.8 : I.trimA[a.e] + 0.8, q = edgeAt(I, a.e, s, right); out.push({ x: q.x, y: q.y + p.kerb, z: q.z, yaw: Math.atan2(a.fx, a.fz), node, group: Math.abs(a.fx * ref.fx + a.fz * ref.fz) > 0.7 ? 0 : 1, reach: Math.min(7.5, (a.end === 1 ? p.lanesF : p.lanesB) * p.laneW + p.parking * 0.6), e: a.e, end: a.end }); }
  return out;
}
export { lanes };
