// Plan-view geometry toolkit of the world generator: polylines, road alignments, polygons, a segment index.
// Everything is 2D: x = east, z = south. "Left" of a direction (dx, dz) is (dz, -dx), the same convention as RoadEdge.
import { clamp } from '../../core/math.ts';

/* ------------------------------------------------ polylines ------------------------------------------------ */
export interface Line { x: Float64Array; z: Float64Array; s: Float64Array; n: number; len: number; closed: boolean }
export interface Pose { x: number; z: number; dx: number; dz: number }
export type P2 = readonly [number, number];

/** A closed line repeats its first point at the end, so every segment is (i, i + 1). */
export function lineFrom(xs: ArrayLike<number>, zs: ArrayLike<number>, closed = false): Line {
  const m = xs.length, shut = closed && Math.hypot(xs[0]! - xs[m - 1]!, zs[0]! - zs[m - 1]!) > 1e-6, n = m + (shut ? 1 : 0);
  const x = new Float64Array(n), z = new Float64Array(n), s = new Float64Array(n);
  for (let i = 0; i < m; i++) { x[i] = xs[i]!; z[i] = zs[i]!; }
  if (shut) { x[m] = xs[0]!; z[m] = zs[0]!; }
  for (let i = 1; i < n; i++) s[i] = s[i - 1]! + Math.hypot(x[i]! - x[i - 1]!, z[i]! - z[i - 1]!);
  return { x, z, s, n, len: s[n - 1]!, closed };
}
export const linePts = (p: readonly P2[], closed = false): Line => lineFrom(p.map((v) => v[0]), p.map((v) => v[1]), closed);

/** Index of the segment that contains arc length s. */
export function segAt(l: Line, s: number): number {
  let lo = 0, hi = l.n - 2;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (l.s[m]! <= s) lo = m; else hi = m - 1; }
  return lo;
}
/** Position + unit tangent at arc length s. Open lines extrapolate straight on, closed ones wrap. The tangent is interpolated so that it turns smoothly. */
export function poseAt(l: Line, s: number, o: Pose = { x: 0, z: 0, dx: 1, dz: 0 }): Pose {
  if (l.closed) { s %= l.len; if (s < 0) s += l.len; }
  const i = segAt(l, s), ds = Math.max(1e-9, l.s[i + 1]! - l.s[i]!), t = (s - l.s[i]!) / ds;
  const ux = (l.x[i + 1]! - l.x[i]!) / ds, uz = (l.z[i + 1]! - l.z[i]!) / ds;
  o.x = l.x[i]! + ux * t * ds; o.z = l.z[i]! + uz * t * ds;
  let a = i, b = i + 1; // neighbour segment on the closer side
  if (t < 0.5) { a = i - 1; b = i; } else { a = i + 1; b = i + 2; }
  if (l.closed) { if (a < 0) { a = l.n - 2; b = l.n - 1; } else if (b > l.n - 1) { a = 0; b = 1; } }
  if (a < 0 || b > l.n - 1 || s < 0 || s > l.len) { o.dx = ux; o.dz = uz; return o; }
  const dl = Math.max(1e-9, l.s[b]! - l.s[a]!), vx = (l.x[b]! - l.x[a]!) / dl, vz = (l.z[b]! - l.z[a]!) / dl;
  const w = Math.abs(t - 0.5), dx = ux * (1 - w) + vx * w, dz = uz * (1 - w) + vz * w, m = Math.hypot(dx, dz) || 1;
  o.dx = dx / m; o.dz = dz / m; return o;
}
/** Point at arc length s, moved sideways by off (+ = left). */
export function offsetAt(l: Line, s: number, off: number): [number, number] { const p = poseAt(l, s); return [p.x + p.dz * off, p.z - p.dx * off]; }

export function resample(l: Line, step: number): Line {
  const n = Math.max(2, Math.round(l.len / step) + 1), xs = new Float64Array(l.closed ? n - 1 : n), zs = new Float64Array(xs.length), p: Pose = { x: 0, z: 0, dx: 0, dz: 0 };
  for (let i = 0; i < xs.length; i++) { poseAt(l, (i / (n - 1)) * l.len, p); xs[i] = p.x; zs[i] = p.z; }
  if (!l.closed) { xs[n - 1] = l.x[l.n - 1]!; zs[n - 1] = l.z[l.n - 1]!; }
  return lineFrom(xs, zs, l.closed);
}
/** Slides a box window of `win` metres over the line, `passes` times. Turns arc/tangent joints into clothoid-like transitions; end points and end tangents stay. */
export function easeLine(l: Line, win: number, passes = 2): Line {
  const m = l.closed ? l.n - 1 : l.n, step = l.len / (l.n - 1), h = Math.max(1, Math.round(win / 2 / step));
  let x = Float64Array.from(l.x.subarray(0, m)), z = Float64Array.from(l.z.subarray(0, m));
  const get = (a: Float64Array, i: number): number => (l.closed ? a[((i % m) + m) % m]! : i < 0 ? 2 * a[0]! - a[Math.min(m - 1, -i)]! : i >= m ? 2 * a[m - 1]! - a[Math.max(0, 2 * (m - 1) - i)]! : a[i]!);
  for (let p = 0; p < passes; p++) {
    const nx = new Float64Array(m), nz = new Float64Array(m);
    for (let i = 0; i < m; i++) { let sx = 0, sz = 0; for (let k = -h; k <= h; k++) { sx += get(x, i + k); sz += get(z, i + k); } nx[i] = sx / (2 * h + 1); nz[i] = sz / (2 * h + 1); }
    x = nx; z = nz;
  }
  return lineFrom(x, z, l.closed);
}
/** Opens up bends that are tighter than `rMin` by smoothing just there; everything else and the ends stay put. */
export function relaxLine(l: Line, rMin: number, passes = 60): Line {
  let c = resample(l, 3); const h = 4;
  for (let p = 0; p < passes; p++) {
    const k = curvature(c, 7), n = c.n, w = new Float64Array(n); let bad = 0; for (let i = 0; i < n; i++) if (Math.abs(k[i]!) * rMin > 1) { bad++; for (let j = -10; j <= 10; j++) { const q = i + j; if (q > 0 && q < n - 1) w[q] = Math.max(w[q]!, 0.5 + 0.5 * Math.cos((Math.PI * j) / 11)); } }
    if (!bad) break; const x = Float64Array.from(c.x), z = Float64Array.from(c.z); for (let i = 1; i < n - 1; i++) { if (!w[i]) continue; const g = Math.min(h, i, n - 1 - i); let sx = 0, sz = 0; for (let j = -g; j <= g; j++) { sx += c.x[i + j]!; sz += c.z[i + j]!; } x[i] = c.x[i]! + (sx / (2 * g + 1) - c.x[i]!) * w[i]!; z[i] = c.z[i]! + (sz / (2 * g + 1) - c.z[i]!) * w[i]!; }
    c = resample(lineFrom(x, z, l.closed), 3);
  }
  return c;
}
export function subLine(l: Line, s0: number, s1: number): Line {
  const xs: number[] = [], zs: number[] = [], a = poseAt(l, s0); xs.push(a.x); zs.push(a.z);
  for (let i = 0; i < l.n; i++) if (l.s[i]! > s0 + 1e-3 && l.s[i]! < s1 - 1e-3) { xs.push(l.x[i]!); zs.push(l.z[i]!); }
  const b = poseAt(l, s1); xs.push(b.x); zs.push(b.z); return lineFrom(xs, zs);
}
export const reverseLine = (l: Line): Line => lineFrom(Float64Array.from(l.x).reverse(), Float64Array.from(l.z).reverse(), false);
export function joinLines(...ls: Line[]): Line {
  const xs: number[] = [], zs: number[] = [];
  for (const l of ls) for (let i = 0; i < l.n; i++) { const k = xs.length; if (k && Math.hypot(xs[k - 1]! - l.x[i]!, zs[k - 1]! - l.z[i]!) < 0.05) continue; xs.push(l.x[i]!); zs.push(l.z[i]!); }
  return lineFrom(xs, zs);
}
/** Signed curvature (1/m, + = turning left) at every vertex, measured over +-`reach` metres. */
export function curvature(l: Line, reach = 6): Float64Array {
  const k = new Float64Array(l.n), a: Pose = { x: 0, z: 0, dx: 0, dz: 0 }, b: Pose = { x: 0, z: 0, dx: 0, dz: 0 };
  for (let i = 0; i < l.n; i++) {
    let s0 = l.s[i]! - reach, s1 = l.s[i]! + reach; if (!l.closed) { s0 = Math.max(0, s0); s1 = Math.min(l.len, s1); }
    poseAt(l, s0 + 1e-6, a); poseAt(l, s1 - 1e-6, b);
    k[i] = Math.atan2(a.dz * b.dx - a.dx * b.dz, a.dx * b.dx + a.dz * b.dz) / Math.max(1e-6, s1 - s0); // yaw = atan2(dx, dz), left turn = yaw grows
  }
  return k;
}

/* ------------------------------------------------ alignments ------------------------------------------------ */
export interface AlignOpts { r?: number; ease?: number; step?: number; closed?: boolean }
/** Road alignment as an engineer draws it: tangents between points of intersection, joined by arcs, then eased into spirals.
 *  pi[i] = [x, z, radius?]. Radii shrink automatically where the tangents are too short. */
export function alignment(pi: readonly (readonly number[])[], o: AlignOpts = {}): Line {
  const step = o.step ?? 2.5, n = pi.length, closed = !!o.closed;
  if (n === 2 && !closed) return resample(linePts([[pi[0]![0]!, pi[0]![1]!], [pi[1]![0]!, pi[1]![1]!]]), step);
  const P = (i: number): readonly number[] => pi[((i % n) + n) % n]!;
  const T = new Float64Array(n), R = new Float64Array(n), D = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    if (!closed && (i === 0 || i === n - 1)) continue;
    const a = P(i - 1), b = P(i), c = P(i + 1), ux = b[0]! - a[0]!, uz = b[1]! - a[1]!, vx = c[0]! - b[0]!, vz = c[1]! - b[1]!;
    D[i] = Math.atan2(uz * vx - ux * vz, ux * vx + uz * vz); // + = left
    T[i] = Math.min(1e6, (b[2] ?? o.r ?? 400) * Math.tan(Math.min(Math.abs(D[i]!) / 2, 1.55)));
  }
  for (let pass = 0; pass < 3; pass++) for (let i = 0; i < (closed ? n : n - 1); i++) {
    const j = (i + 1) % n, L = Math.hypot(P(j)[0]! - P(i)[0]!, P(j)[1]! - P(i)[1]!) * 0.995, sum = T[i]! + T[j]!;
    if (sum > L) { // the shorter tangent keeps its wish if possible
      const small = Math.min(T[i]!, T[j]!), big = Math.max(T[i]!, T[j]!), lim = small < L / 2 ? L - small : L / 2; if (T[i]! >= big) T[i] = Math.min(T[i]!, lim); if (T[j]! >= big || lim === L / 2) T[j] = Math.min(T[j]!, lim); if (lim === L / 2) T[i] = Math.min(T[i]!, lim);
    }
  }
  const xs: number[] = [], zs: number[] = [];
  const push = (x: number, z: number): void => { const k = xs.length; if (k && Math.hypot(x - xs[k - 1]!, z - zs[k - 1]!) < 1e-3) return; xs.push(x); zs.push(z); };
  for (let i = 0; i < n; i++) {
    const b = P(i); if (T[i]! < 1e-3 || Math.abs(D[i]!) < 1e-5) { push(b[0]!, b[1]!); continue; }
    const a = P(i - 1), c = P(i + 1), ul = Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!), ux = (b[0]! - a[0]!) / ul, uz = (b[1]! - a[1]!) / ul, vl = Math.hypot(c[0]! - b[0]!, c[1]! - b[1]!), vx = (c[0]! - b[0]!) / vl, vz = (c[1]! - b[1]!) / vl;
    const r = T[i]! / Math.tan(Math.abs(D[i]!) / 2); R[i] = r; const side = Math.sign(D[i]!), sx = b[0]! - ux * T[i]!, sz = b[1]! - uz * T[i]!, ox = sx + uz * side * r, oz = sz - ux * side * r;
    const m = Math.max(2, Math.ceil((r * Math.abs(D[i]!)) / Math.min(step, r * 0.12)));
    for (let k = 0; k <= m; k++) { const g = (D[i]! * k) / m, cg = Math.cos(g), sg = Math.sin(g), qx = sx - ox, qz = sz - oz; push(ox + qx * cg + qz * sg, oz - qx * sg + qz * cg); } // + angle = left turn = yaw up
    push(b[0]! + vx * T[i]!, b[1]! + vz * T[i]!);
  }
  let l = resample(lineFrom(xs, zs, closed), step);
  if (o.ease) l = easeLine(l, o.ease);
  return l;
}
/** Smooth curve through all points (centripetal Catmull-Rom), then eased. For roads that follow the land rather than a ruler. */
export function through(p: readonly (readonly number[])[], o: AlignOpts = {}): Line {
  const step = o.step ?? 2.5, n = p.length, closed = !!o.closed, xs: number[] = [], zs: number[] = [];
  const G = (i: number): readonly number[] => (closed ? p[((i % n) + n) % n]! : i < 0 ? [2 * p[0]![0]! - p[1]![0]!, 2 * p[0]![1]! - p[1]![1]!] : i >= n ? [2 * p[n - 1]![0]! - p[n - 2]![0]!, 2 * p[n - 1]![1]! - p[n - 2]![1]!] : p[i]!);
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const a = G(i - 1), b = G(i), c = G(i + 1), d = G(i + 2), t1 = Math.sqrt(Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!)) || 1e-3, t2 = Math.sqrt(Math.hypot(c[0]! - b[0]!, c[1]! - b[1]!)) || 1e-3, t3 = Math.sqrt(Math.hypot(d[0]! - c[0]!, d[1]! - c[1]!)) || 1e-3;
    const m = Math.max(1, Math.ceil((t2 * t2) / step));
    for (let k = 0; k < m; k++) {
      const u = k / m; for (let q = 0; q < 2; q++) {
        const m1 = t2 * ((b[q]! - a[q]!) / t1 - (c[q]! - a[q]!) / (t1 + t2)) + (c[q]! - b[q]!), m2 = t2 * ((d[q]! - c[q]!) / t3 - (d[q]! - b[q]!) / (t2 + t3)) + (c[q]! - b[q]!);
        const v = b[q]! + u * (m1 + u * (3 * (c[q]! - b[q]!) - 2 * m1 - m2 + u * (2 * (b[q]! - c[q]!) + m1 + m2))); (q ? zs : xs).push(v);
      }
    }
  }
  if (!closed) { xs.push(p[n - 1]![0]!); zs.push(p[n - 1]![1]!); }
  let l = resample(lineFrom(xs, zs, closed), step); if (o.ease) l = easeLine(l, o.ease); return l;
}

/* ------------------------------------------------ queries ------------------------------------------------ */
export interface Near { d: number; s: number; side: number; x: number; z: number }
/** Closest point on a line. side: + = the query point lies left of the line. Optional station window. */
export function nearest(l: Line, x: number, z: number, s0 = -Infinity, s1 = Infinity): Near {
  let best = Infinity, bs = 0, bx = 0, bz = 0, bi = 0;
  for (let i = 0; i < l.n - 1; i++) {
    if (l.s[i + 1]! < s0 || l.s[i]! > s1) continue;
    const ax = l.x[i]!, az = l.z[i]!, dx = l.x[i + 1]! - ax, dz = l.z[i + 1]! - az, l2 = dx * dx + dz * dz, t = l2 < 1e-12 ? 0 : clamp(((x - ax) * dx + (z - az) * dz) / l2, 0, 1), px = ax + dx * t, pz = az + dz * t, d = (px - x) ** 2 + (pz - z) ** 2;
    if (d < best) { best = d; bs = l.s[i]! + t * Math.sqrt(l2); bx = px; bz = pz; bi = i; }
  }
  const dx = l.x[bi + 1]! - l.x[bi]!, dz = l.z[bi + 1]! - l.z[bi]!;
  return { d: Math.sqrt(best), s: bs, side: Math.sign((x - bx) * dz - (z - bz) * dx) || 1, x: bx, z: bz };
}
export interface Hit { sa: number; sb: number; x: number; z: number }
/** All proper crossings of two lines (or of a line with itself when a === b). */
export function crossings(a: Line, b: Line): Hit[] {
  const out: Hit[] = [], cell = 64, map = new Map<number, number[]>(), key = (i: number, j: number): number => (i + 512) * 2048 + j + 512, self = a === b;
  for (let j = 0; j < b.n - 1; j++) {
    const i0 = Math.floor(Math.min(b.x[j]!, b.x[j + 1]!) / cell), i1 = Math.floor(Math.max(b.x[j]!, b.x[j + 1]!) / cell), k0 = Math.floor(Math.min(b.z[j]!, b.z[j + 1]!) / cell), k1 = Math.floor(Math.max(b.z[j]!, b.z[j + 1]!) / cell);
    for (let p = i0; p <= i1; p++) for (let q = k0; q <= k1; q++) { const k = key(p, q); let c = map.get(k); if (!c) map.set(k, (c = [])); c.push(j); }
  }
  const seen = new Set<number>();
  for (let i = 0; i < a.n - 1; i++) {
    const ax = a.x[i]!, az = a.z[i]!, bx = a.x[i + 1]!, bz = a.z[i + 1]!; seen.clear();
    for (let p = Math.floor(Math.min(ax, bx) / cell); p <= Math.floor(Math.max(ax, bx) / cell); p++) for (let q = Math.floor(Math.min(az, bz) / cell); q <= Math.floor(Math.max(az, bz) / cell); q++) for (const j of map.get(key(p, q)) ?? []) {
      if (seen.has(j) || (self && j <= i + 1)) continue; seen.add(j);
      const cx = b.x[j]!, cz = b.z[j]!, ex = b.x[j + 1]! - cx, ez = b.z[j + 1]! - cz, rx = bx - ax, rz = bz - az, den = rx * ez - rz * ex; if (Math.abs(den) < 1e-12) continue;
      const t = ((cx - ax) * ez - (cz - az) * ex) / den, u = ((cx - ax) * rz - (cz - az) * rx) / den;
      if (t >= 0 && t < 1 && u >= 0 && u < 1) out.push({ sa: a.s[i]! + t * (a.s[i + 1]! - a.s[i]!), sb: b.s[j]! + u * (b.s[j + 1]! - b.s[j]!), x: ax + rx * t, z: az + rz * t });
    }
  }
  return out;
}

/* ------------------------------------------------ polygons ------------------------------------------------ */
/** Shoelace area; positive = counter-clockwise seen from above (north up). */
export function polyArea(p: ArrayLike<number>): number { let a = 0; const n = p.length; for (let i = 0, j = n - 2; i < n; j = i, i += 2) a += p[i]! * p[j + 1]! - p[j]! * p[i + 1]!; return a / 2; }
export function polyCentroid(p: ArrayLike<number>): [number, number] {
  let a = 0, cx = 0, cz = 0; const n = p.length; for (let i = 0, j = n - 2; i < n; j = i, i += 2) { const f = p[j]! * p[i + 1]! - p[i]! * p[j + 1]!; a += f; cx += (p[j]! + p[i]!) * f; cz += (p[j + 1]! + p[i + 1]!) * f; }
  if (Math.abs(a) < 1e-6) { let x = 0, z = 0; for (let i = 0; i < n; i += 2) { x += p[i]!; z += p[i + 1]!; } return [(2 * x) / n, (2 * z) / n]; }
  return [cx / (3 * a), cz / (3 * a)];
}
export function inPoly(p: ArrayLike<number>, x: number, z: number): boolean {
  let c = false; const n = p.length; for (let i = 0, j = n - 2; i < n; j = i, i += 2) { const zi = p[i + 1]!, zj = p[j + 1]!; if (zi > z !== zj > z && x < ((p[j]! - p[i]!) * (z - zi)) / (zj - zi) + p[i]!) c = !c; } return c;
}
export function polyDist(p: ArrayLike<number>, x: number, z: number): number { // unsigned distance to the outline
  let best = Infinity; const n = p.length; for (let i = 0, j = n - 2; i < n; j = i, i += 2) { const ax = p[j]!, az = p[j + 1]!, dx = p[i]! - ax, dz = p[i + 1]! - az, l2 = dx * dx + dz * dz, t = l2 < 1e-12 ? 0 : clamp(((x - ax) * dx + (z - az) * dz) / l2, 0, 1), d = (ax + dx * t - x) ** 2 + (az + dz * t - z) ** 2; if (d < best) best = d; } return Math.sqrt(best);
}
export function polyBox(p: ArrayLike<number>): [number, number, number, number] { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (let i = 0; i < p.length; i += 2) { a = Math.min(a, p[i]!); c = Math.max(c, p[i]!); b = Math.min(b, p[i + 1]!); d = Math.max(d, p[i + 1]!); } return [a, b, c, d]; }
export const flat = (p: readonly (readonly number[])[]): number[] => p.flatMap((v) => [v[0]!, v[1]!]);

/* ------------------------------------------------ segment index ------------------------------------------------ */
/** Uniform grid over many polylines. Answers "what is near here" without scanning the whole network. */
export class SegIndex<T> {
  cell: number; map = new Map<number, number[]>(); ax: number[] = []; az: number[] = []; bx: number[] = []; bz: number[] = []; s0: number[] = []; s1: number[] = []; ref: T[] = []; private mark = new Int32Array(1024); private stamp = 0;
  constructor(cell = 48) { this.cell = cell; }
  add(l: Line, ref: T, from = -Infinity, to = Infinity): void { for (let i = 0; i < l.n - 1; i++) if (l.s[i + 1]! >= from && l.s[i]! <= to) this.seg(l.x[i]!, l.z[i]!, l.x[i + 1]!, l.z[i + 1]!, l.s[i]!, l.s[i + 1]!, ref); }
  seg(ax: number, az: number, bx: number, bz: number, s0: number, s1: number, ref: T): void {
    const id = this.ref.length, c = this.cell; this.ax.push(ax); this.az.push(az); this.bx.push(bx); this.bz.push(bz); this.s0.push(s0); this.s1.push(s1); this.ref.push(ref);
    for (let i = Math.floor(Math.min(ax, bx) / c); i <= Math.floor(Math.max(ax, bx) / c); i++) for (let k = Math.floor(Math.min(az, bz) / c); k <= Math.floor(Math.max(az, bz) / c); k++) { const q = (i + 512) * 4096 + k + 512; let l = this.map.get(q); if (!l) this.map.set(q, (l = [])); l.push(id); }
  }
  /** Calls f(ref, station, distance, segment id) for every segment within r. */
  query(x: number, z: number, r: number, f: (ref: T, s: number, d: number, seg: number) => void): void {
    if (this.mark.length < this.ref.length) this.mark = new Int32Array(this.ref.length * 2); const st = ++this.stamp, c = this.cell, r2 = r * r;
    for (let i = Math.floor((x - r) / c); i <= Math.floor((x + r) / c); i++) for (let k = Math.floor((z - r) / c); k <= Math.floor((z + r) / c); k++) { const l = this.map.get((i + 512) * 4096 + k + 512); if (!l) continue; for (const id of l) {
      if (this.mark[id] === st) continue; this.mark[id] = st;
      const ax = this.ax[id]!, az = this.az[id]!, dx = this.bx[id]! - ax, dz = this.bz[id]! - az, l2 = dx * dx + dz * dz, t = l2 < 1e-12 ? 0 : clamp(((x - ax) * dx + (z - az) * dz) / l2, 0, 1), d = (ax + dx * t - x) ** 2 + (az + dz * t - z) ** 2;
      if (d <= r2) f(this.ref[id]!, this.s0[id]! + t * (this.s1[id]! - this.s0[id]!), Math.sqrt(d), id);
    } }
  }
  nearest(x: number, z: number, r: number, ok?: (ref: T, s: number) => boolean): { ref: T; s: number; d: number } | null {
    let best: { ref: T; s: number; d: number } | null = null; this.query(x, z, r, (ref, s, d) => { if ((!best || d < best.d) && (!ok || ok(ref, s))) best = { ref, s, d }; }); return best;
  }
}
