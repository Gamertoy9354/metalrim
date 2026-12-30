// Finds natural lines through the landscape: least-effort routes between two places, and serpentines that climb at a constant grade.
import { clamp } from '../../core/math.ts';
import { blur } from './erosion.ts';
import { easeLine, lineFrom, nearest, relaxLine, resample, through, type Line } from './geom.ts';
import { gridHeight, THALF, TCELL, TN, type BaseTerrain } from './terrain.ts';

export class Tracer {
  t: BaseTerrain; soft: Float32Array; round: Float32Array; private cell = 16; private n = 513; private hh: Float32Array; private avoid: Float32Array;
  constructor(t: BaseTerrain) {
    this.t = t; this.soft = blur(t.h, TN, 2, 2); this.round = blur(t.h, TN, 5, 2); this.hh = new Float32Array(this.n * this.n); this.avoid = new Float32Array(this.n * this.n);
    for (let z = 0; z < this.n; z++) for (let x = 0; x < this.n; x++) { const i = 2 * z * TN + 2 * x, sd = t.sd[i]; this.hh[z * this.n + x] = this.soft[i]; this.avoid[z * this.n + x] = sd < 14 ? 60 : sd < 40 ? 2.5 : 0; }
  }
  height(x: number, z: number): number { return gridHeight(this.t.h, x, z); }
  /** Makes routes keep away from a line (expressways, lakes). */
  repel(l: Line, r: number, cost: number): void { for (let i = 0; i < l.n; i += 2) this.repelAt(l.x[i], l.z[i], r, cost); }
  repelAt(x: number, z: number, r: number, cost: number): void {
    const c = this.cell, i0 = Math.max(0, Math.floor((x - r + THALF) / c)), i1 = Math.min(this.n - 1, Math.ceil((x + r + THALF) / c)), k0 = Math.max(0, Math.floor((z - r + THALF) / c)), k1 = Math.min(this.n - 1, Math.ceil((z + r + THALF) / c));
    for (let k = k0; k <= k1; k++) for (let i = i0; i <= i1; i++) { const d = Math.hypot(i * c - THALF - x, k * c - THALF - z); if (d < r) { const q = k * this.n + i; this.avoid[q] = Math.max(this.avoid[q], cost * (1 - (d / r) * 0.6)); } }
  }
  /** Cheapest way from a to b: `lazy` = how strongly it avoids climbing (1 = country road, 2 = old road that follows the contours). */
  route(a: readonly number[], b: readonly number[], o: { lazy?: number; margin?: number; grade?: number } = {}): [number, number][] {
    const c = this.cell, n = this.n, H = this.hh, A = this.avoid, lazy = o.lazy ?? 1, m = o.margin ?? 500, soft = o.grade ?? 0.055, gi = (v: number): number => clamp(Math.round((v + THALF) / c), 0, n - 1);
    const x0 = gi(Math.min(a[0], b[0]) - m), x1 = gi(Math.max(a[0], b[0]) + m), z0 = gi(Math.min(a[1], b[1]) - m), z1 = gi(Math.max(a[1], b[1]) + m), w = x1 - x0 + 1, h = z1 - z0 + 1, N = w * h, cost = new Float32Array(N).fill(Infinity), from = new Int32Array(N).fill(-1);
    const S = (gi(a[1]) - z0) * w + gi(a[0]) - x0, G = (gi(b[1]) - z0) * w + gi(b[0]) - x0, gxx = G % w, gzz = (G / w) | 0, steps: number[][] = []; for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) { if (!dx && !dz) continue; let p = Math.abs(dx), q = Math.abs(dz); while (q) { const r = p % q; p = q; q = r; } if (p === 1) steps.push([dx, dz, Math.hypot(dx, dz) * c]); }
    // binary heap keyed by cost + straight distance
    const hk: number[] = [], hv: number[] = []; const push = (k: number, v: number): void => { let i = hk.length; hk.push(k); hv.push(v); while (i) { const p = (i - 1) >> 1; if (hk[p] <= k) break; hk[i] = hk[p]; hv[i] = hv[p]; i = p; } hk[i] = k; hv[i] = v; };
    const pop = (): number => { const r = hv[0], k = hk.pop()!, v = hv.pop()!, L = hk.length; if (L) { let i = 0; for (;;) { let q = 2 * i + 1; if (q >= L) break; if (q + 1 < L && hk[q + 1] < hk[q]) q++; if (hk[q] >= k) break; hk[i] = hk[q]; hv[i] = hv[q]; i = q; } hk[i] = k; hv[i] = v; } return r; };
    cost[S] = 0; push(0, S); const done = new Uint8Array(N);
    while (hk.length) {
      const i = pop(); if (done[i]) continue; done[i] = 1; if (i === G) break; const x = i % w, z = (i / w) | 0, gi0 = (z + z0) * n + x + x0, y = H[gi0];
      for (const [dx, dz, d] of steps) {
        const nx = x + dx, nz = z + dz; if (nx < 0 || nz < 0 || nx >= w || nz >= h) continue; const j = nz * w + nx; if (done[j]) continue; const q = (nz + z0) * n + nx + x0, y2 = H[q], g = Math.abs(y2 - y) / d;
        // side slope: ground left and right of the step
        const sx = clamp(nx + x0 + (dz > 0 ? 1 : dz < 0 ? -1 : 0), 0, n - 1), sz = clamp(nz + z0 - (dx > 0 ? 1 : dx < 0 ? -1 : 0), 0, n - 1), ssl = Math.abs(H[sz * n + sx] - y2) / c;
        const e = d * (1 + lazy * (g / soft) ** 2 * (g > soft * 1.8 ? 2.5 : 1) + 0.9 * ssl + A[q]), k = cost[i] + e; if (k < cost[j]) { cost[j] = k; from[j] = i; push(k + Math.hypot(nx - gxx, nz - gzz) * c, j); }
      }
    }
    const out: [number, number][] = []; for (let i = G; i >= 0; i = from[i]) out.push([((i % w) + x0) * c - THALF, (((i / w) | 0) + z0) * c - THALF]); out.reverse(); out[0] = [a[0], a[1]]; out[out.length - 1] = [b[0], b[1]]; return out;
  }
  /** Road through waypoints, each leg found by route(), then smoothed into flowing curves. */
  road(p: readonly (readonly number[])[], o: { lazy?: number; margin?: number; grade?: number; tol?: number; ease?: number; closed?: boolean; radius?: number } = {}): Line {
    const pts: [number, number][] = []; for (let i = 0; i + 1 < p.length; i++) { const l = this.route(p[i], p[i + 1], o); for (const q of i ? l.slice(1) : l) pts.push(q); }
    const s = simplify(pts, o.tol ?? 9), keep: [number, number][] = []; for (const q of s) { const k = keep.length; if (k && Math.hypot(keep[k - 1][0] - q[0], keep[k - 1][1] - q[1]) < 42 && q !== s[s.length - 1]) continue; keep.push(q); }
    return relaxLine(resample(easeLine(through(keep, { step: 3, closed: o.closed }), o.ease ?? 56, 3), 3), o.radius ?? 34);
  }
  /** Slope of the rounded terrain. */
  private slope(x: number, z: number): [number, number] { const e = 14, r = this.round; return [(gridHeight(r, x + e, z) - gridHeight(r, x - e, z)) / (2 * e), (gridHeight(r, x, z + e) - gridHeight(r, x, z - e)) / (2 * e)]; }
  /** Serpentine: every leg keeps its grade by steering across the slope and ends in a hairpin towards the mountain. `left` = the mountain is on the left in the first leg.
   *  A leg ends after `len` metres; the last one ends when `stop` says so. */
  serpentine(x: number, z: number, legs: { len: number; grade: number; r: number }[], left: boolean, stop: (x: number, z: number, s: number) => boolean, heading?: readonly [number, number]): { line: Line; hairpins: [number, number][] } {
    const xs = [x], zs = [z], st = 3, hair: [number, number][] = []; let side = left ? 1 : -1, dx = heading ? heading[0] : 0, dz = heading ? heading[1] : 0, total = 0;
    const want = (grade: number): [number, number] => { const [gx, gz] = this.slope(x, z), g = Math.hypot(gx, gz) || 1e-6, ux = gx / g, uz = gz / g, sn = Math.min(0.86, grade / g), cs = Math.sqrt(1 - sn * sn), cx = side > 0 ? -uz : uz, cz = side > 0 ? ux : -ux; return [cx * cs + ux * sn, cz * cs + uz * sn]; };
    if (!heading) [dx, dz] = want(legs[0].grade); const m = Math.hypot(dx, dz); dx /= m; dz /= m;
    for (let k = 0; k < legs.length; k++) {
      const L = legs[k]; let run = 0; const last = k === legs.length - 1;
      while (run < L.len || last) {
        const [tx, tz] = want(L.grade), turn = Math.atan2(dz * tx - dx * tz, dx * tx + dz * tz), lim = st / 30, a = clamp(turn * 0.14, -lim, lim), ca = Math.cos(a), sa = Math.sin(a), nx = dx * ca + dz * sa, nz = dz * ca - dx * sa; dx = nx; dz = nz; // + a = left
        x += dx * st; z += dz * st; xs.push(x); zs.push(z); run += st; total += st; if (stop(x, z, total) || (last && run > L.len)) return { line: easeLine(lineFrom(xs, zs), 16, 2), hairpins: hair };
      }
      // hairpin: turn towards the uphill side until the next leg's direction is reached
      const dir = side; side = -side; let turned = 0; const da = 1.6 / L.r; hair.push([x + dz * dir * L.r, z - dx * dir * L.r]);
      while (turned < Math.PI * 1.25) { const ca = Math.cos(da * dir), sa = Math.sin(da * dir), nx = dx * ca + dz * sa, nz = dz * ca - dx * sa; dx = nx; dz = nz; x += dx * 1.6; z += dz * 1.6; xs.push(x); zs.push(z); turned += da; total += 1.6; const [tx, tz] = want(legs[k + 1].grade); if (turned > 2.2 && Math.atan2(dz * tx - dx * tz, dx * tx + dz * tz) * dir < 0.12) break; }
    }
    return { line: easeLine(lineFrom(xs, zs), 16, 2), hairpins: hair };
  }
}
/** Douglas-Peucker. */
export function simplify(p: readonly [number, number][], tol: number): [number, number][] {
  const keep = new Uint8Array(p.length); keep[0] = keep[p.length - 1] = 1; const st: [number, number][] = [[0, p.length - 1]];
  while (st.length) { const [a, b] = st.pop()!; let best = tol, bi = -1; const ax = p[a][0], az = p[a][1], dx = p[b][0] - ax, dz = p[b][1] - az, l2 = dx * dx + dz * dz || 1; for (let i = a + 1; i < b; i++) { const t = clamp(((p[i][0] - ax) * dx + (p[i][1] - az) * dz) / l2, 0, 1), d = Math.hypot(p[i][0] - ax - dx * t, p[i][1] - az - dz * t); if (d > best) { best = d; bi = i; } } if (bi > 0) { keep[bi] = 1; st.push([a, bi], [bi, b]); } }
  return p.filter((_, i) => keep[i]);
}
export { nearest };
