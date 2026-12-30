// Deterministic randomness. World generation must never use Math.random().
export function hash32(a: number): number { a = Math.imul(a ^ (a >>> 16), 0x45d9f3b); a = Math.imul(a ^ (a >>> 16), 0x45d9f3b); return (a ^ (a >>> 16)) >>> 0; }
export function hash2(x: number, z: number, seed = 0): number { return hash32(Math.imul(x | 0, 374761393) ^ Math.imul(z | 0, 668265263) ^ Math.imul(seed | 0, 2147483647 ^ 0x5bd1e995)); }
export function hashStr(s: string): number { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; }
/** 0..1 float from integer lattice coordinates. */
export const rand2 = (x: number, z: number, seed = 0): number => hash2(x, z, seed) / 4294967296;

export class RNG {
  s: number;
  constructor(seed: number | string) { this.s = (typeof seed === 'string' ? hashStr(seed) : seed) >>> 0 || 1; }
  next(): number { let t = (this.s = (this.s + 0x6d2b79f5) >>> 0); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
  range(a: number, b: number): number { return a + (b - a) * this.next(); }
  int(a: number, b: number): number { return a + Math.floor(this.next() * (b - a + 1)); } // inclusive
  chance(p: number): boolean { return this.next() < p; }
  sign(): number { return this.next() < 0.5 ? -1 : 1; }
  pick<T>(arr: readonly T[]): T { return arr[Math.floor(this.next() * arr.length)]!; }
  weighted<T>(items: readonly T[], weights: readonly number[]): T { let t = 0; for (const w of weights) t += w; let r = this.next() * t; for (let i = 0; i < items.length; i++) { r -= weights[i]!; if (r <= 0) return items[i]!; } return items[items.length - 1]!; }
  gauss(): number { return Math.sqrt(-2 * Math.log(this.next() + 1e-12)) * Math.cos(6.283185307 * this.next()); }
  fork(tag: string | number): RNG { return new RNG(hash32((this.s ^ (typeof tag === 'string' ? hashStr(tag) : hash32(tag))) >>> 0)); }
}
