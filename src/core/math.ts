// Small, allocation-free maths helpers used everywhere.
export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;
export const KMH = 3.6;            // m/s -> km/h
export const MPH = 2.2369363;      // m/s -> mph
export const GRAVITY = 9.81;

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const sat = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const invLerp = (a: number, b: number, v: number): number => (v - a) / (b - a);
/** Clamped remap of v from [a,b] to [c,d]. */
export const remap = (v: number, a: number, b: number, c: number, d: number): number => c + (d - c) * sat((v - a) / (b - a));
export const smoothstep = (a: number, b: number, v: number): number => { const t = sat((v - a) / (b - a)); return t * t * (3 - 2 * t); };
/** Frame-rate independent exponential approach. lambda ~ 1/time-constant. */
export const damp = (a: number, b: number, lambda: number, dt: number): number => b + (a - b) * Math.exp(-lambda * dt);
/** Move a towards b by at most maxDelta. */
export const approach = (a: number, b: number, maxDelta: number): number => (a < b ? Math.min(b, a + maxDelta) : Math.max(b, a - maxDelta));
export const wrapAngle = (a: number): number => { a = (a + Math.PI) % TAU; if (a < 0) a += TAU; return a - Math.PI; };
export const angleDiff = (from: number, to: number): number => wrapAngle(to - from);
export const dampAngle = (a: number, b: number, lambda: number, dt: number): number => a + angleDiff(a, b) * (1 - Math.exp(-lambda * dt));
export const mod = (a: number, n: number): number => ((a % n) + n) % n;
export const sqr = (v: number): number => v * v;
export const hypot2 = (x: number, z: number): number => Math.sqrt(x * x + z * z);

/** Closest point on 2D segment AB to P. Returns t in [0,1]; distance squared via dist2AtT. */
export function segT(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
  return l2 < 1e-9 ? 0 : sat(((px - ax) * dx + (pz - az) * dz) / l2);
}
export function segDist2(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const t = segT(px, pz, ax, az, bx, bz), x = ax + (bx - ax) * t - px, z = az + (bz - az) * t - pz;
  return x * x + z * z;
}
/** Catmull-Rom (centripetal-ish uniform) interpolation of 4 scalars. */
export function catmull(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (3 * p1 - p0 - 3 * p2 + p3) * t3);
}
