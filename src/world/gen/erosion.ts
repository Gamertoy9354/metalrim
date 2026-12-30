// Landscape evolution on a square height grid: depression filling, stream-power incision (implicit, FastScape style),
// hillslope creep and talus. This is what turns smooth design shapes into ridges, ravines and scree fans.
export interface Grid { n: number; cell: number; h: Float32Array }
const DX = [1, 1, 0, -1, -1, -1, 0, 1], DZ = [0, 1, 1, 1, 0, -1, -1, -1];

/** Raises closed hollows until water can leave them (priority flood). `outlet` cells are where water may vanish: sea and lakes. */
export function fillPits(g: Grid, outlet: Uint8Array, eps = 0.002): void {
  const { n, h } = g, N = n * n, done = new Uint8Array(N), heap = new Int32Array(N + 1), key = new Float32Array(N + 1); let size = 0;
  const push = (i: number, k: number): void => { let c = ++size; while (c > 1) { const p = c >> 1; if (key[p]! <= k) break; key[c] = key[p]!; heap[c] = heap[p]!; c = p; } key[c] = k; heap[c] = i; };
  const pop = (): number => {
    const top = heap[1]!, k = key[size]!, v = heap[size]!; size--; let c = 1;
    for (;;) { let d = c * 2; if (d > size) break; if (d < size && key[d + 1]! < key[d]!) d++; if (key[d]! >= k) break; key[c] = key[d]!; heap[c] = heap[d]!; c = d; } key[c] = k; heap[c] = v; return top;
  };
  for (let i = 0; i < N; i++) { const x = i % n, z = (i / n) | 0; if (outlet[i] || x === 0 || z === 0 || x === n - 1 || z === n - 1) { done[i] = 1; } }
  for (let i = 0; i < N; i++) { if (!done[i]) continue; const x = i % n, z = (i / n) | 0; let edge = false; for (let k = 0; k < 8 && !edge; k++) { const a = x + DX[k]!, b = z + DZ[k]!; if (a >= 0 && b >= 0 && a < n && b < n && !done[b * n + a]) edge = true; } if (edge) push(i, h[i]!); }
  while (size) {
    const i = pop(), x = i % n, z = (i / n) | 0, hi = h[i]!;
    for (let k = 0; k < 8; k++) { const a = x + DX[k]!, b = z + DZ[k]!; if (a < 0 || b < 0 || a >= n || b >= n) continue; const j = b * n + a; if (done[j]) continue; done[j] = 1; if (h[j]! <= hi) h[j] = hi + eps; push(j, h[j]!); }
  }
}

/** One implicit time step of dh/dt = -K (A - Ac)^m S over the whole grid. `k` = erodibility per cell (already times dt), 0 = protected;
 *  `critical` = cells that must drain through a point before a channel forms (sets the spacing of valleys). Returns the drainage area in cells. */
export class Fluvial {
  rec: Int32Array; order: Int32Array; area: Float32Array; len: Float32Array; private first: Int32Array; private next: Int32Array; private stack: Int32Array; seed = 12345; jitter = 0.55;
  constructor(n: number) { const N = n * n; this.rec = new Int32Array(N); this.order = new Int32Array(N); this.area = new Float32Array(N); this.len = new Float32Array(N); this.first = new Int32Array(N); this.next = new Int32Array(N); this.stack = new Int32Array(N); }
  step(g: Grid, outlet: Uint8Array, k: Float32Array, m = 0.45, maxCut = 1e9, critical = 0): Float32Array {
    const { n, h, cell } = g, N = n * n, { rec, order, area, len, first, next, stack } = this; first.fill(-1); const diag = cell * Math.SQRT2;
    const jit = this.jitter;
    for (let i = 0; i < N; i++) {
      rec[i] = i; len[i] = cell; area[i] = 1; if (outlet[i]) continue; const x = i % n, z = (i / n) | 0; if (x === 0 || z === 0 || x === n - 1 || z === n - 1) continue;
      // a random handicap per direction and step: on average water then runs where the slope points, not along the 8 grid axes
      const hi = h[i], w = (this.seed = (Math.imul(this.seed, 1664525) + 1013904223) | 0) ^ (this.seed >>> 13); let best = 0, r = i, L = cell;
      for (let k = 0; k < 8; k++) { const j = i + DX[k] + DZ[k] * n, d = k & 1 ? diag : cell, s = ((hi - h[j]) / d) * (1 - jit * (((w >>> (k * 4)) & 15) / 15)); if (s > best) { best = s; r = j; L = d; } }
      rec[i] = r; len[i] = L; if (r !== i) { next[i] = first[r]; first[r] = i; }
    }
    let c = 0; for (let i = 0; i < N; i++) { if (rec[i] !== i) continue; let sp = 0; stack[sp++] = i; while (sp) { const j = stack[--sp]!; order[c++] = j; for (let d = first[j]!; d >= 0; d = next[d]!) stack[sp++] = d; } }
    for (let q = N - 1; q >= 0; q--) { const i = order[q]!, r = rec[i]!; if (r !== i) area[r]! += area[i]!; }
    const a0 = cell * cell;
    for (let q = 0; q < N; q++) { const i = order[q]!, r = rec[i]!, ki = k[i]!; const ac = area[i]! - critical; if (r === i || ki <= 0 || ac <= 0) continue; const f = (ki * Math.pow(ac * a0, m)) / len[i]!, v = (h[i]! + f * h[r]!) / (1 + f); h[i] = h[i]! - v > maxCut ? h[i]! - maxCut : v; }
    return area;
  }
}
/** Linear hillslope diffusion, amount per step 0..0.2, weighted by a mask. */
export function creep(g: Grid, amount: number, mask: Float32Array, steps = 1): void {
  const { n, h } = g, t = new Float32Array(n * n);
  for (let s = 0; s < steps; s++) { t.set(h); for (let z = 1; z < n - 1; z++) for (let x = 1, i = z * n + 1; x < n - 1; x++, i++) { const w = mask[i]!; if (w > 0) h[i] = t[i]! + amount * w * (t[i - 1]! + t[i + 1]! + t[i - n]! + t[i + n]! - 4 * t[i]!); } }
}
/** Slides loose material down wherever the slope exceeds `talus` (tan of the angle, per cell value). */
export function talus(g: Grid, limit: (i: number) => number, mask: Float32Array, steps: number, rate = 0.45): void {
  const { n, h, cell } = g, d = new Float32Array(n * n), off = [1, -1, n, -n, n + 1, n - 1, -n + 1, -n - 1], ln = [1, 1, 1, 1, Math.SQRT2, Math.SQRT2, Math.SQRT2, Math.SQRT2];
  for (let s = 0; s < steps; s++) {
    d.fill(0); let moved = 0;
    for (let z = 1; z < n - 1; z++) for (let x = 1, i = z * n + 1; x < n - 1; x++, i++) {
      if (mask[i]! <= 0) continue; const lim = limit(i) * cell, hi = h[i]!; let mx = 0, j = -1; for (let k = 0; k < 8; k++) { const e = hi - h[i + off[k]!]! - lim * ln[k]!; if (e > mx) { mx = e; j = i + off[k]!; } }
      if (j >= 0) { const q = mx * 0.5 * rate * mask[i]!; d[i]! -= q; d[j]! += q; moved++; }
    }
    for (let i = 0; i < d.length; i++) h[i]! += d[i]!; if (!moved) break;
  }
}
/** Separable box blur, repeated: a cheap Gaussian. radius in cells. */
export function blur(src: Float32Array, n: number, radius: number, passes = 2): Float32Array {
  let a = Float32Array.from(src), b = new Float32Array(src.length); const w = 1 / (2 * radius + 1);
  for (let p = 0; p < passes; p++) {
    for (let z = 0; z < n; z++) { const o = z * n; let s = 0; for (let k = -radius; k <= radius; k++) s += a[o + Math.min(n - 1, Math.max(0, k))]!; for (let x = 0; x < n; x++) { b[o + x] = s * w; s += a[o + Math.min(n - 1, x + radius + 1)]! - a[o + Math.max(0, x - radius)]!; } }
    for (let x = 0; x < n; x++) { let s = 0; for (let k = -radius; k <= radius; k++) s += b[Math.min(n - 1, Math.max(0, k)) * n + x]!; for (let z = 0; z < n; z++) { a[z * n + x] = s * w; s += b[Math.min(n - 1, z + radius + 1) * n + x]! - b[Math.max(0, z - radius) * n + x]!; } }
  }
  return a;
}
/** Smooth 2x refinement (n -> 2n - 1) with a 4-tap cubic. */
export function refine(src: Float32Array, n: number): Float32Array {
  const m = 2 * n - 1, t = new Float32Array(m * n), o = new Float32Array(m * m), at = (z: number, x: number): number => src[z * n + (x < 0 ? 0 : x >= n ? n - 1 : x)]!, bt = (z: number, x: number): number => t[(z < 0 ? 0 : z >= n ? n - 1 : z) * m + x]!;
  for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) { t[z * m + 2 * x] = src[z * n + x]!; if (x < n - 1) t[z * m + 2 * x + 1] = (9 * (at(z, x) + at(z, x + 1)) - at(z, x - 1) - at(z, x + 2)) / 16; }
  for (let z = 0; z < n; z++) for (let x = 0; x < m; x++) { o[2 * z * m + x] = t[z * m + x]!; if (z < n - 1) o[(2 * z + 1) * m + x] = (9 * (bt(z, x) + bt(z + 1, x)) - bt(z - 1, x) - bt(z + 2, x)) / 16; }
  return o;
}
