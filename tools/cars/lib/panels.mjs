// Cuts detachable panels out of a body. A config only gives rough outlines in metres; the border itself is found by a watershed that
// floods from the certain inside and the certain outside and meets where it is cheapest: at slits, grooves and creases, i.e. at the real panel gap.
//
//   region = { panel:'door*', side:[[z,y],...], top:[[x,z],...], front:[[x,y],...], box:{x,y,z}, margin:0.05, depth:0.25, cut:false, slots:[...], not:[...] }
//   All x are distances from the centre line (cars are symmetric); "door*" makes doorL and doorR in one go. Several outlines = intersection.
import { BVH } from './bvh.mjs';
import { PANELS } from './format.mjs';
import { panelId, slotId } from './mesh.mjs';

/** Signed distance to a polygon, positive inside. Edges lying on the centre line (x ~ 0) are no borders. */
export function polyDistance(poly, u, v, symU) {
  let inside = false, d = 1e9; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [ax, ay] = poly[j], [bx, by] = poly[i]; if ((ay > v) !== (by > v) && u < (bx - ax) * (v - ay) / (by - ay) + ax) inside = !inside; if (symU && Math.abs(ax) < 1e-3 && Math.abs(bx) < 1e-3) continue; const ex = bx - ax, ey = by - ay, t = Math.max(0, Math.min(1, ((u - ax) * ex + (v - ay) * ey) / (ex * ex + ey * ey || 1))); d = Math.min(d, Math.hypot(u - ax - ex * t, v - ay - ey * t)); } return inside ? d : -d;
}
const DEFAULT_DEPTH = { hood: 0.2, trunk: 0.22, roof: 0.14, 'door*': 0.24, 'fender*': 0.3, 'mirror*': 9, 'skirt*': 0.3, bumperF: 9, bumperR: 9, wing: 9 };

export function regionDistance(r, x, y, z) {
  const ax = r.sym === false ? x : Math.abs(x); let d = 1e9; if (r.side) d = Math.min(d, polyDistance(r.side, z, y, false)); if (r.top) d = Math.min(d, polyDistance(r.top, ax, z, r.sym !== false)); if (r.front) d = Math.min(d, polyDistance(r.front, ax, y, r.sym !== false));
  if (r.box) for (const [k, v] of [['x', ax], ['y', y], ['z', z]]) { const b = r.box[k]; if (!b) continue; if (b[0] !== null && !(k === 'x' && b[0] <= 0)) d = Math.min(d, v - b[0]); if (b[1] !== null && b[1] !== undefined) d = Math.min(d, b[1] - v); } return d;
}

/** Splits triangles exactly along the region's outlines (for models that have no modelled gap there). */
export function cutAlong(m, r) {
  const segs = []; const add = (poly, iu, iv, sym) => { for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[j], b = poly[i]; if (sym && Math.abs(a[0]) < 1e-3 && Math.abs(b[0]) < 1e-3) continue; segs.push({ a, b, iu, iv, sym }); } };
  if (r.side) add(r.side, 2, 1, false); if (r.top) add(r.top, 0, 2, true); if (r.front) add(r.front, 0, 1, true);
  if (r.box) { const b = r.box, inf = 50; if (b.z) for (const v of b.z) if (v !== null) segs.push({ a: [v, -inf], b: [v, inf], iu: 2, iv: 1 }); if (b.y) for (const v of b.y) if (v !== null) segs.push({ a: [-inf, v], b: [inf, v], iu: 2, iv: 1 }); if (b.x) for (const v of b.x) if (v !== null && v > 0) segs.push({ a: [v, -inf], b: [v, inf], iu: 0, iv: 1, sym: true }); }
  let cuts = 0; for (const s of segs) for (const sg of s.sym && s.iu === 0 ? [1, -1] : [1]) cuts += cutSegment(m, s, sg, r); return cuts;
}
function cutSegment(m, s, sg, r) {
  const { a, b, iu, iv } = s, dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L, SNAP = 0.0015, margin = (r.margin ?? 0.05) * 2, pt = m.pts;
  const U = (p) => (iu === 0 ? pt[p * 3] * sg : pt[p * 3 + iu]), dist = (p) => (U(p) - a[0]) * nx + (pt[p * 3 + iv] - a[1]) * ny, along = (p) => ((U(p) - a[0]) * dx + (pt[p * 3 + iv] - a[1]) * dy) / L;
  const mid = new Map(), newP = [], hit = []; const D = new Float64Array(m.np); for (let p = 0; p < m.np; p++) { D[p] = dist(p); if (Math.abs(D[p]) < SNAP) D[p] = 0; }
  const cross = (p, q) => (D[p] > 0 && D[q] < 0) || (D[p] < 0 && D[q] > 0);
  for (let f = 0; f < m.n; f++) { const t = [m.tri[f * 3], m.tri[f * 3 + 1], m.tri[f * 3 + 2]]; if (!(cross(t[0], t[1]) || cross(t[1], t[2]) || cross(t[2], t[0]))) continue; let lo = 1e9, hi = -1e9; for (let k = 0; k < 3; k++) { const p = t[k], q = t[(k + 1) % 3]; if (D[p] === 0) { const w = along(p); lo = Math.min(lo, w); hi = Math.max(hi, w); } if (cross(p, q)) { const k2 = D[p] / (D[p] - D[q]), w = along(p) * (1 - k2) + along(q) * k2; lo = Math.min(lo, w); hi = Math.max(hi, w); } } if (hi < -1e-6 || lo > L + 1e-6) continue; m.centre(f, C); const d = regionDistance(r, C[0], C[1], C[2]); if (Math.abs(d) > margin + 0.3) continue; hit.push(f); }
  if (!hit.length) return 0; const edges = new Set(), key = (p, q) => (p < q ? p * 2 ** 26 + q : q * 2 ** 26 + p); for (const f of hit) for (let k = 0; k < 3; k++) { const p = m.tri[f * 3 + k], q = m.tri[f * 3 + (k + 1) % 3]; if (cross(p, q)) edges.add(key(p, q)); }
  // every face that owns a split edge is split too (also neighbours just outside the segment), so no T-junctions appear
  const faces = []; for (let f = 0; f < m.n; f++) { for (let k = 0; k < 3; k++) if (edges.has(key(m.tri[f * 3 + k], m.tri[f * 3 + (k + 1) % 3]))) { faces.push(f); break; } }
  const pointOn = (p, q) => { const k = key(p, q); let v = mid.get(k); if (v === undefined) { const lo = Math.min(p, q), hi = Math.max(p, q), w = D[lo] / (D[lo] - D[hi]); v = m.np + newP.length; newP.push([0, 1, 2].map((c) => pt[lo * 3 + c] * (1 - w) + pt[hi * 3 + c] * w)); mid.set(k, v); } return v; };
  const out = []; const kill = new Uint8Array(m.n);
  for (const f of faces) {
    const poly = []; for (let k = 0; k < 3; k++) { const k2 = (k + 1) % 3, p = m.tri[f * 3 + k], q = m.tri[f * 3 + k2]; poly.push({ p, c: k, d: D[p] }); if (edges.has(key(p, q))) { const w = D[p] / (D[p] - D[q]); poly.push({ p: pointOn(p, q), c: k, c2: k2, w, d: 0 }); } }
    const cuts = poly.map((v, i) => (v.c2 !== undefined ? i : -1)).filter((i) => i >= 0); let tris; const n = poly.length;
    if (cuts.length === 2) { const [i, j] = cuts, A = [], B = []; for (let k = i; ; k = (k + 1) % n) { A.push(k); if (k === j) break; } for (let k = j; ; k = (k + 1) % n) { B.push(k); if (k === i) break; } tris = [...fan(A), ...fan(B)]; } else { const i = cuts[0], o = []; for (let k = 0; k < n; k++) o.push((i + k) % n); tris = fan(o); }
    kill[f] = 1; for (const t of tris) out.push({ f, v: t.map((i) => poly[i]) });
  }
  const M2 = grow(m, newP, out); Object.assign(m, M2.filter((f) => f >= kill.length || !kill[f])); return faces.length;
}
const C = [0, 0, 0], fan = (l) => { const o = []; for (let i = 1; i + 1 < l.length; i++) o.push([l[0], l[i], l[i + 1]]); return o; };
function grow(m, pts, faces) {
  const o = new m.constructor(m.np + pts.length, m.n + faces.length); o.pts.set(m.pts.subarray(0, m.np * 3)); pts.forEach((p, i) => o.pts.set(p, (m.np + i) * 3)); for (const [a, w] of m.constructor.PER_FACE) o[a].set(m[a].subarray(0, m.n * w));
  faces.forEach(({ f, v }, i) => { const n = m.n + i; for (const a of ['slot', 'panel', 'comp', 'crease', 'protect', 'tag']) o[a][n] = m[a][f]; v.forEach((c, k) => { o.tri[n * 3 + k] = c.p; const w = c.w ?? 0, k1 = c.c, k2 = c.c2 ?? c.c; let l = 0; for (let q = 0; q < 3; q++) { const x = m.N[f * 9 + k1 * 3 + q] * (1 - w) + m.N[f * 9 + k2 * 3 + q] * w; o.N[n * 9 + k * 3 + q] = x; l += x * x; } l = Math.sqrt(l) || 1; for (let q = 0; q < 3; q++) o.N[n * 9 + k * 3 + q] /= l; for (let q = 0; q < 2; q++) o.T[n * 6 + k * 2 + q] = m.T[f * 6 + k1 * 2 + q] * (1 - w) + m.T[f * 6 + k2 * 2 + q] * w; }); }); return o;
}

/** Assigns m.panel for all faces that have no panel yet. Returns a report per panel. */
export function segmentPanels(m, regions, say = () => {}) {
  if (!regions.length) return {}; for (const r of regions) if (r.cut) { const n = cutAlong(m, r); say(`  cut ${r.panel}: ${n} triangles split along the outline`); }
  const n = m.n, free = new Uint8Array(n); for (let f = 0; f < n; f++) free[f] = m.panel[f] === 0 ? 1 : 0; const bvh = new BVH(m.pts, m.tri.filter((_, i) => free[i / 3 | 0])), map = []; for (let f = 0; f < n; f++) if (free[f]) map.push(f);
  const { G, A } = m.faceGeo(), R = regions.map((r) => ({ ...r, margin: r.margin ?? 0.05, depth: r.depth ?? DEFAULT_DEPTH[r.panel] ?? 9, allow: r.slots ? new Set(r.slots.map(slotId)) : null, not: new Set((r.not ?? ['under', 'interior']).map(slotId)) })), nr = R.length, sd = new Float32Array(n * nr).fill(-9);
  for (let f = 0; f < n; f++) { if (!free[f]) continue; const c = m.centre(f, C), x = c[0], y = c[1], z = c[2]; for (let i = 0; i < nr; i++) { const r = R[i]; if (r.not.has(m.slot[f]) || (r.allow && !r.allow.has(m.slot[f]))) continue; let d = regionDistance(r, x, y, z); if (d > -r.margin && r.depth < 9) { let deep = 0; if (r.side || (!r.top && /^(door|fender|skirt)/.test(r.panel))) { const s = Math.sign(x) || 1, h = bvh.closest(s * 3, y, z, -s, 1e-7, 1e-7); deep = h === Infinity ? 0 : 3 - h - Math.abs(x); } else { const h = bvh.closest(x, 4, z, 1e-7, -1, 1e-7); deep = h === Infinity ? 0 : 4 - h - y; } if (deep > r.depth) d = -9; } sd[f * nr + i] = d; } }
  // islands that lie almost completely inside or outside one region are not cut at all (handles, badges, lamps, window frames)
  const twin = m.twins(), label = new Int16Array(n).fill(-1), by = new Map(); for (let f = 0; f < n; f++) if (free[f]) { const k = m.comp[f] < 0 ? -1 - f : m.comp[f]; let l = by.get(k); if (!l) by.set(k, l = []); l.push(f); }
  const undecided = []; for (const l of by.values()) { let a = 0; const w = new Float64Array(nr); for (const f of l) { a += A[f]; for (let i = 0; i < nr; i++) if (sd[f * nr + i] > 0) w[i] += A[f]; } let b = 0; for (let i = 1; i < nr; i++) if (w[i] > w[b]) b = i; const share = w[b] / a; if (share > (R[b].whole ?? 0.82)) for (const f of l) label[f] = b + 1; else if (share < 0.04) for (const f of l) label[f] = 0; else undecided.push(...l); }
  // multi-source Dijkstra over the undecided faces
  const dist = new Float32Array(n).fill(1e9), heap = new Heap(); const und = new Uint8Array(n); for (const f of undecided) und[f] = 1;
  for (const f of undecided) { let core = -1, cores = 0, out = true; for (let i = 0; i < nr; i++) { const d = sd[f * nr + i]; if (d > R[i].margin) { cores++; core = i; } if (d > -R[i].margin) out = false; } if (cores === 1) { label[f] = core + 1; dist[f] = 0; heap.push(f, 0); } else if (out) { label[f] = 0; dist[f] = 0; heap.push(f, 0); } }
  const a0 = [0, 0, 0], a1 = [0, 0, 0], cost = (f, q) => { m.centre(f, a0); m.centre(q, a1); const d = Math.hypot(a0[0] - a1[0], a0[1] - a1[1], a0[2] - a1[2]), c = G[f * 3] * G[q * 3] + G[f * 3 + 1] * G[q * 3 + 1] + G[f * 3 + 2] * G[q * 3 + 2], t = Math.max(0, Math.min(1, (0.985 - c) / 0.3)); return d + t * 0.35 + (m.slot[f] !== m.slot[q] ? 0.12 : 0); };
  while (heap.size) { const f = heap.pop(), d = heap.key; if (d > dist[f] + 1e-6) continue; for (let k = 0; k < 3; k++) { const o = twin[f * 3 + k]; if (o < 0) continue; const q = o / 3 | 0; if (!und[q]) continue; const nd = d + cost(f, q); if (nd < dist[q] - 1e-7) { dist[q] = nd; label[q] = label[f]; heap.push(q, nd); } } }
  for (const f of undecided) if (label[f] < 0) { let b = 0; for (let i = 1; i < nr; i++) if (sd[f * nr + i] > sd[f * nr + b]) b = i; label[f] = sd[f * nr + b] > 0 ? b + 1 : 0; }
  // tidy: single teeth along the border and tiny stray islands follow their surroundings
  const flat = (f, q) => G[f * 3] * G[q * 3] + G[f * 3 + 1] * G[q * 3 + 1] + G[f * 3 + 2] * G[q * 3 + 2] > 0.94;
  for (let round = 0; round < 3; round++) for (const f of undecided) { let other = -1, cnt = 0, own = 0; for (let k = 0; k < 3; k++) { const o = twin[f * 3 + k]; if (o < 0) continue; const q = o / 3 | 0; if (!flat(f, q)) continue; if (label[q] === label[f]) own++; else if (other < 0 || label[q] === other) { other = label[q]; cnt++; } } if (cnt >= 2 && own <= 1 && dist[f] > 0) label[f] = other; }
  const isl = m.islands(twin, (h, o) => label[h / 3 | 0] === label[o / 3 | 0], (f) => und[f] === 1); for (const l of isl.faces) { let a = 0; for (const f of l) a += A[f]; if (a > 0.004) continue; const c = new Map(); for (const f of l) for (let k = 0; k < 3; k++) { const o = twin[f * 3 + k]; if (o < 0) continue; const q = o / 3 | 0; if (label[q] !== label[f] && label[q] >= 0) c.set(label[q], (c.get(label[q]) || 0) + 1); } let b = -1, bn = 0; for (const [k, v] of c) if (v > bn) { b = k; bn = v; } if (b >= 0) for (const f of l) label[f] = b; }
  const rep = {}; for (let f = 0; f < n; f++) { if (!free[f] || label[f] <= 0) continue; const nm = R[label[f] - 1].panel, c = m.centre(f, C), name = nm.endsWith('*') ? nm.slice(0, -1) + (c[0] >= 0 ? 'L' : 'R') : nm; m.panel[f] = panelId(name); const e = rep[name] ??= { faces: 0, area: 0, gap: 0, open: 0 }; e.faces++; e.area += A[f]; }
  // border quality: how much of the border runs along slits / creases and how much through smooth surface
  for (let h = 0; h < n * 3; h++) { const o = twin[h]; if (o < h) continue; const f = h / 3 | 0, q = o / 3 | 0; if (m.panel[f] === m.panel[q]) continue; const a = m.tri[h] * 3, b = m.tri[f * 3 + (h % 3 + 1) % 3] * 3, l = Math.hypot(m.pts[a] - m.pts[b], m.pts[a + 1] - m.pts[b + 1], m.pts[a + 2] - m.pts[b + 2]), soft = flat(f, q) && m.slot[f] === m.slot[q]; for (const g of [f, q]) { const e = rep[PANELS[m.panel[g]]]; if (e) e[soft ? 'open' : 'gap'] += l; } }
  return rep;
}

class Heap { // binary heap of (face, key)
  constructor() { this.f = []; this.k = []; this.size = 0; this.key = 0; }
  push(f, k) { let i = this.size++; while (i > 0) { const p = (i - 1) >> 1; if (this.k[p] <= k) break; this.f[i] = this.f[p]; this.k[i] = this.k[p]; i = p; } this.f[i] = f; this.k[i] = k; }
  pop() { const r = this.f[0]; this.key = this.k[0]; const n = --this.size, f = this.f[n], k = this.k[n]; let i = 0; for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && this.k[c + 1] < this.k[c]) c++; if (this.k[c] >= k) break; this.f[i] = this.f[c]; this.k[i] = this.k[c]; i = c; } this.f[i] = f; this.k[i] = k; return r; }
}
