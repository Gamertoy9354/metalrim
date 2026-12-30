// Seeded 2D gradient noise + fractal variants (deterministic across Node, workers and browsers).
import { hash2 } from './rng.ts';
const G = new Float32Array(32); for (let i = 0; i < 16; i++) { G[i * 2] = Math.cos((i / 16) * Math.PI * 2); G[i * 2 + 1] = Math.sin((i / 16) * Math.PI * 2); }
const grad = (ix: number, iz: number, fx: number, fz: number, s: number): number => { const h = (hash2(ix, iz, s) >>> 4) & 15; return G[h * 2]! * fx + G[h * 2 + 1]! * fz; };
/** Gradient noise, roughly -1..1, feature size 1 unit. */
export function noise2(x: number, z: number, seed = 0): number {
  const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  const a = grad(ix, iz, fx, fz, seed), b = grad(ix + 1, iz, fx - 1, fz, seed), c = grad(ix, iz + 1, fx, fz - 1, seed), d = grad(ix + 1, iz + 1, fx - 1, fz - 1, seed);
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 1.5;
}
export function fbm2(x: number, z: number, oct = 5, seed = 0, lac = 2.03, gain = 0.5): number { let s = 0, a = 1, n = 0; for (let i = 0; i < oct; i++) { s += a * noise2(x, z, seed + i * 101); n += a; a *= gain; x = x * lac + 17.3; z = z * lac - 9.1; } return s / n; }
export function ridged2(x: number, z: number, oct = 5, seed = 0, lac = 2.05, gain = 0.5): number { let s = 0, a = 1, n = 0, prev = 1; for (let i = 0; i < oct; i++) { let v = 1 - Math.abs(noise2(x, z, seed + i * 131)); v *= v; s += a * v * prev; n += a; prev = v; a *= gain; x = x * lac + 31.7; z = z * lac + 11.9; } return s / n; }
