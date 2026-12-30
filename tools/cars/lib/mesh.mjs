// Working mesh of the pipeline: welded points + triangle corners with their own normals and uvs (like Blender's mesh), so that
// topology questions (neighbours, islands, creases) use points while shading data may differ on both sides of a hard edge.
import { weldMap } from './load.mjs';
import { PANELS, SLOTS, WHEEL_SLOTS, WHEEL_SLOTS_R } from './format.mjs';

export const SLOT_NAMES = [...SLOTS, ...WHEEL_SLOTS, ...WHEEL_SLOTS_R], slotId = (s) => { const i = SLOT_NAMES.indexOf(s); if (i < 0) throw new Error(`Unknown slot "${s}". Valid: ${SLOT_NAMES.join(', ')}`); return i; }, panelId = (p) => { const i = PANELS.indexOf(p ?? ''); if (i < 0) throw new Error(`Unknown panel "${p}". Valid: ${PANELS.slice(1).join(', ')}`); return i; };

export class Mesh {
  constructor(np = 0, n = 0) { this.np = np; this.n = n; this.pts = new Float64Array(np * 3); this.tri = new Uint32Array(n * 3); this.N = new Float32Array(n * 9); this.T = new Float32Array(n * 6); this.slot = new Uint8Array(n); this.panel = new Uint8Array(n); this.comp = new Int32Array(n).fill(-1); this.crease = new Float32Array(n).fill(-1); this.protect = new Float32Array(n).fill(1); this.tag = new Uint8Array(n); } // tag: bit 1 = only in LOD0 (mechanics behind panels)
  static PER_FACE = [['tri', 3], ['N', 9], ['T', 6], ['slot', 1], ['panel', 1], ['comp', 1], ['crease', 1], ['protect', 1], ['tag', 1]];
  /** New mesh with only the faces for which keep(f) is true; unused points are dropped. */
  filter(keep) {
    const list = []; for (let f = 0; f < this.n; f++) if (keep(f)) list.push(f); const map = new Int32Array(this.np).fill(-1); let np = 0; for (const f of list) for (let k = 0; k < 3; k++) { const p = this.tri[f * 3 + k]; if (map[p] < 0) map[p] = np++; }
    const o = new Mesh(np, list.length); for (let p = 0; p < this.np; p++) if (map[p] >= 0) for (let k = 0; k < 3; k++) o.pts[map[p] * 3 + k] = this.pts[p * 3 + k];
    list.forEach((f, i) => { for (const [a, w] of Mesh.PER_FACE) for (let k = 0; k < w; k++) o[a][i * w + k] = this[a][f * w + k]; }); for (let i = 0; i < o.tri.length; i++) o.tri[i] = map[o.tri[i]]; return o;
  }
  static merge(list) {
    const o = new Mesh(list.reduce((t, m) => t + m.np, 0), list.reduce((t, m) => t + m.n, 0)); let p = 0, n = 0;
    for (const m of list) { o.pts.set(m.pts.subarray(0, m.np * 3), p * 3); for (const [a, w] of Mesh.PER_FACE) o[a].set(m[a].subarray(0, m.n * w), n * w); for (let i = n * 3; i < (n + m.n) * 3; i++) o.tri[i] += p; p += m.np; n += m.n; } return o;
  }
  clone() { return Mesh.merge([this]); }
  /** Face normals (unit) and areas. */
  faceGeo() { const G = new Float32Array(this.n * 3), A = new Float32Array(this.n), P = this.pts, t = this.tri; for (let f = 0; f < this.n; f++) { const a = t[f * 3] * 3, b = t[f * 3 + 1] * 3, c = t[f * 3 + 2] * 3, ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2], x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z); A[f] = l / 2; const k = l > 1e-14 ? 1 / l : 0; G[f * 3] = x * k; G[f * 3 + 1] = y * k; G[f * 3 + 2] = z * k; } return { G, A }; }
  centre(f, out = [0, 0, 0]) { const P = this.pts, a = this.tri[f * 3] * 3, b = this.tri[f * 3 + 1] * 3, c = this.tri[f * 3 + 2] * 3; for (let k = 0; k < 3; k++) out[k] = (P[a + k] + P[b + k] + P[c + k]) / 3; return out; }
  bounds(sel) { const min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9]; for (let f = 0; f < this.n; f++) if (!sel || sel(f)) for (let k = 0; k < 3; k++) { const p = this.tri[f * 3 + k] * 3; for (let a = 0; a < 3; a++) { const v = this.pts[p + a]; if (v < min[a]) min[a] = v; if (v > max[a]) max[a] = v; } } return { min, max }; }
  /** Half-edge twins: h = 3f+k is the edge corner k -> k+1. twin[h] = other half-edge, -1 border, -2 more than two faces. */
  twins(sel) {
    const nh = this.n * 3, twin = new Int32Array(nh).fill(-1), first = new Map(), t = this.tri, np = this.np;
    for (let f = 0; f < this.n; f++) { if (sel && !sel(f)) continue; for (let k = 0; k < 3; k++) { const h = f * 3 + k, a = t[h], b = t[f * 3 + (k + 1) % 3], key = a < b ? a * np + b : b * np + a, o = first.get(key); if (o === undefined) first.set(key, h); else if (twin[o] === -1) { twin[o] = h; twin[h] = o; } else { if (twin[o] >= 0) twin[twin[o]] = -2; twin[o] = -2; twin[h] = -2; } } }
    return twin;
  }
  /** Islands connected through edges for which link(h, twin) holds (default: every shared edge). Returns { id:Int32Array, count, faces:[[...]] }. */
  islands(twin = this.twins(), link = null, sel = null) {
    const id = new Int32Array(this.n).fill(-1), faces = [], stack = []; for (let s = 0; s < this.n; s++) { if (id[s] >= 0 || (sel && !sel(s))) continue; const g = faces.length, l = []; faces.push(l); id[s] = g; stack.push(s); while (stack.length) { const f = stack.pop(); l.push(f); for (let k = 0; k < 3; k++) { const h = f * 3 + k, o = twin[h]; if (o < 0) continue; const q = o / 3 | 0; if (id[q] >= 0 || (link && !link(h, o)) || (sel && !sel(q))) continue; id[q] = g; stack.push(q); } } } return { id, count: faces.length, faces };
  }
  flipFace(f) { const s = (a, w) => { for (let k = 0; k < w; k++) { const i = f * 3 * w + w + k, j = f * 3 * w + 2 * w + k, q = a[i]; a[i] = a[j]; a[j] = q; } }; s(this.tri, 1); s(this.N, 3); s(this.T, 2); }
}

/** Soup (after rules) -> welded Mesh. keep(f) filters faces. */
export function meshFromSoup(s, keep, slotOf, panelOf, extra = {}, tol = 2e-4) {
  const nf = s.facePart.length, list = []; for (let f = 0; f < nf; f++) if (keep(f)) list.push(f);
  const nv = s.pos.length / 3, used = new Uint8Array(nv); for (const f of list) for (let k = 0; k < 3; k++) used[s.idx[f * 3 + k]] = 1; const ids = []; for (let v = 0; v < nv; v++) if (used[v]) ids.push(v);
  const pos = new Float64Array(ids.length * 3); ids.forEach((v, i) => { for (let k = 0; k < 3; k++) pos[i * 3 + k] = s.pos[v * 3 + k]; }); const back = new Uint32Array(nv); ids.forEach((v, i) => { back[v] = i; });
  const w = weldMap(pos, ids.length, tol), dense = new Int32Array(ids.length).fill(-1); let np = 0; for (let i = 0; i < ids.length; i++) if (w[i] === i) dense[i] = np++;
  const m = new Mesh(np, list.length); for (let i = 0; i < ids.length; i++) if (w[i] === i) for (let k = 0; k < 3; k++) m.pts[dense[i] * 3 + k] = pos[i * 3 + k]; let n = 0;
  for (const f of list) {
    const t = [0, 1, 2].map((k) => dense[w[back[s.idx[f * 3 + k]]]]); if (t[0] === t[1] || t[1] === t[2] || t[0] === t[2]) continue;
    for (let k = 0; k < 3; k++) { const v = s.idx[f * 3 + k]; m.tri[n * 3 + k] = t[k]; for (let q = 0; q < 3; q++) m.N[n * 9 + k * 3 + q] = s.nrm[v * 3 + q]; m.T[n * 6 + k * 2] = s.uv[v * 2]; m.T[n * 6 + k * 2 + 1] = s.uv[v * 2 + 1]; }
    m.slot[n] = slotId(slotOf(f)); m.panel[n] = panelId(panelOf(f)); m.comp[n] = s.faceComp[f]; if (extra.crease) m.crease[n] = extra.crease(f); if (extra.protect) m.protect[n] = extra.protect(f); n++;
  }
  return n === m.n ? m : m.filter((f) => f < n);
}

/**
 * Makes the winding consistent inside every island, then turns each island so that its front faces the open side
 * (rays from both sides vote: the side from which light escapes more easily is the outside). forceFlip(f) inverts the vote per face.
 */
export function orient(m, bvh, report, forceFlip = null, trust = false) {
  // trust: where two sheets meet edge to edge with opposite winding and both agree with the author's normals, they are two skins, not one with a mistake
  const own = trust ? (() => { const { G } = m.faceGeo(); return (f) => m.N[f * 9] * G[f * 3] + m.N[f * 9 + 1] * G[f * 3 + 1] + m.N[f * 9 + 2] * G[f * 3 + 2] > 0; })() : () => false;
  const twin = m.twins(), t = m.tri, seen = new Uint8Array(m.n), stack = []; let turned = 0, flippedIslands = 0, flippedFaces = 0; const islands = [];
  for (let s = 0; s < m.n; s++) {
    if (seen[s]) continue; seen[s] = 1; stack.push(s); const l = [];
    while (stack.length) { const f = stack.pop(); l.push(f); for (let k = 0; k < 3; k++) { const h = f * 3 + k, o = twin[h]; if (o < 0) continue; const q = o / 3 | 0; if (seen[q]) continue; const a = t[h], b = t[f * 3 + (k + 1) % 3]; let qa = -1; for (let j = 0; j < 3; j++) if (t[q * 3 + j] === a && t[q * 3 + (j + 1) % 3] === b) qa = j; if (qa >= 0 && own(f) && own(q)) continue; seen[q] = 1; if (qa >= 0) { turnFace(m, q, twin); turned++; } stack.push(q); } }
    islands.push(l);
  }
  const { G, A } = m.faceGeo(), c = [0, 0, 0], dirs = hemisphere(10);
  for (const l of islands) {
    let area = 0; for (const f of l) area += A[f]; const nS = Math.min(l.length, 36), step = l.length / nS; let vote = 0; const nrmAgree = { p: 0, n: 0 };
    for (let i = 0; i < nS; i++) { const f = l[(i * step + step / 2) | 0]; m.centre(f, c); const nx = G[f * 3], ny = G[f * 3 + 1], nz = G[f * 3 + 2]; const w = Math.sqrt(A[f]); vote += w * (openness(bvh, c, nx, ny, nz, dirs, i) - openness(bvh, c, -nx, -ny, -nz, dirs, i)); }
    for (const f of l) { const d = m.N[f * 9] * G[f * 3] + m.N[f * 9 + 1] * G[f * 3 + 1] + m.N[f * 9 + 2] * G[f * 3 + 2]; if (d > 0) nrmAgree.p += A[f]; else if (d < 0) nrmAgree.n += A[f]; }
    let flip = vote < 0; if (Math.abs(vote) < 0.02 * nS * Math.sqrt(area / l.length)) flip = nrmAgree.n > nrmAgree.p; // undecided (free-standing sheet): trust the author's normals
    if (forceFlip && forceFlip(l[0])) flip = !flip; if (flip) { for (const f of l) m.flipFace(f); flippedIslands++; flippedFaces += l.length; for (const f of l) for (let k = 0; k < 3; k++) G[f * 3 + k] *= -1; }
    // source normals that point through the back of their face are mirrored leftovers
    for (const f of l) { let d = 0; for (let k = 0; k < 9; k++) d += m.N[f * 9 + k] * G[f * 3 + k % 3]; if (d < 0) for (let k = 0; k < 9; k++) m.N[f * 9 + k] *= -1; }
  }
  if (report) report.orient = { inconsistentFaces: turned, flippedIslands, flippedFaces, islands: islands.length }; return m;
}
function turnFace(m, f, twin) { // keeps the half-edge table valid while winding is repaired
  m.flipFace(f); const a = twin[f * 3], b = twin[f * 3 + 1], c = twin[f * 3 + 2]; // corners 1,2 swapped: edges (0-1,1-2,2-0) become (0-2,2-1,1-0)
  twin[f * 3] = c; twin[f * 3 + 1] = b; twin[f * 3 + 2] = a; if (c >= 0) twin[c] = f * 3; if (b >= 0) twin[b] = f * 3 + 1; if (a >= 0) twin[a] = f * 3 + 2;
}
export function hemisphere(n) { const o = []; for (let i = 0; i < n; i++) { const u = (i + 0.5) / n, r = Math.sqrt(u), p = i * 2.399963; o.push([r * Math.cos(p), r * Math.sin(p), Math.sqrt(1 - u)]); } return o; }
export function basis(nx, ny, nz) { const s = nz >= 0 ? 1 : -1, a = -1 / (s + nz), b = nx * ny * a; return [1 + s * nx * nx * a, s * b, -s * nx, b, s + ny * ny * a, -ny]; }
function openness(bvh, c, nx, ny, nz, dirs, seed) {
  const B = basis(nx, ny, nz), e = 6e-4, R = 1.5; let t = 0; const ca = Math.cos(seed * 1.7), sa = Math.sin(seed * 1.7);
  for (const d of dirs) { const u = d[0] * ca - d[1] * sa, v = d[0] * sa + d[1] * ca, x = B[0] * u + B[3] * v + nx * d[2], y = B[1] * u + B[4] * v + ny * d[2], z = B[2] * u + B[5] * v + nz * d[2], h = bvh.closest(c[0] + nx * e, c[1] + ny * e, c[2] + nz * e, x, y, z, R); t += h === Infinity ? 1.6 : h / R; } return t / dirs.length;
}

/** Share of smooth-looking edges whose source normals are split: 1 = flat shaded export. */
function splitShare(m, faces, twin, G) {
  let n = 0, split = 0; for (const f of faces) for (let k = 0; k < 3; k++) { const h = f * 3 + k, o = twin[h]; if (o < h) continue; const q = o / 3 | 0, d = G[f * 3] * G[q * 3] + G[f * 3 + 1] * G[q * 3 + 1] + G[f * 3 + 2] * G[q * 3 + 2]; if (d > 0.99985 || d < 0.94) continue; n++; const p = m.tri[h]; let j = 0; while (j < 3 && m.tri[q * 3 + j] !== p) j++; let dn = 0; for (let a = 0; a < 3; a++) dn += m.N[f * 9 + k * 3 + a] * m.N[q * 9 + j * 3 + a]; if (dn < 0.9995) split++; } return n > 12 ? split / n : 0;
}

/**
 * Normals. mode per face via crease: -1 auto (keep good source normals, recompute flat-shaded or missing ones), -2 always keep, 0 flat, >0 smooth up to that angle in degrees.
 * Recomputed normals are area x angle weighted and never cross an edge sharper than the crease angle, so bevels stay crisp and big panels stay calm.
 */
export function buildNormals(m, defaultCrease = 38, report) {
  const twin = m.twins(), { G, A } = m.faceGeo(), isl = m.islands(twin), redo = new Uint8Array(m.n), angle = new Float32Array(m.n).fill(Math.cos(defaultCrease * Math.PI / 180)); let islandsRedone = 0, bad = 0;
  for (const l of isl.faces) {
    const c = m.crease[l[0]]; if (c === -2) continue; if (c >= 0) { for (const f of l) { redo[f] = 1; angle[f] = c === 0 ? 2 : Math.cos(m.crease[f] * Math.PI / 180); } continue; }
    let zero = 0; for (const f of l) if (Math.abs(m.N[f * 9]) + Math.abs(m.N[f * 9 + 1]) + Math.abs(m.N[f * 9 + 2]) < 0.1) zero++; if (zero > l.length * 0.02 || splitShare(m, l, twin, G) > 0.55) { for (const f of l) redo[f] = 1; islandsRedone++; }
  }
  // single corners whose normal leans more than 80 degrees away from their own face are errors: repair just those
  for (let f = 0; f < m.n; f++) if (!redo[f] && m.crease[f] !== -2) { for (let k = 0; k < 3; k++) { const i = f * 9 + k * 3; if (m.N[i] * G[f * 3] + m.N[i + 1] * G[f * 3 + 1] + m.N[i + 2] * G[f * 3 + 2] < 0.17) { redo[f] = 2; bad++; break; } } }
  recompute(m, twin, G, A, redo, angle); if (report) report.normals = { islands: isl.count, recomputedIslands: islandsRedone, repairedFaces: bad }; return m;
}
function recompute(m, twin, G, A, redo, cosA) {
  const start = new Uint32Array(m.np + 1); for (let i = 0; i < m.n * 3; i++) start[m.tri[i] + 1]++; for (let p = 0; p < m.np; p++) start[p + 1] += start[p]; const at = start.slice(), fan = new Uint32Array(m.n * 3); for (let i = 0; i < m.n * 3; i++) fan[at[m.tri[i]]++] = i;
  const grp = new Int32Array(m.n * 3), angleAt = (f, k) => { const P = m.pts, a = m.tri[f * 3 + k] * 3, b = m.tri[f * 3 + (k + 1) % 3] * 3, c = m.tri[f * 3 + (k + 2) % 3] * 3, ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2]; return Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy + uz * vz) / (Math.hypot(ux, uy, uz) * Math.hypot(vx, vy, vz) || 1)))); };
  const next = new Float32Array(m.N);
  for (let p = 0; p < m.np; p++) {
    const s = start[p], e = start[p + 1]; let any = false; for (let i = s; i < e; i++) { grp[i] = i; if (redo[fan[i] / 3 | 0]) any = true; } if (!any) continue; const find = (a) => { while (grp[a] !== a) a = grp[a]; return a; };
    for (let i = s; i < e; i++) { const c = fan[i], f = c / 3 | 0, k = c % 3; for (const h of [f * 3 + k, f * 3 + (k + 2) % 3]) { const o = twin[h]; if (o < 0) continue; const q = o / 3 | 0, d = G[f * 3] * G[q * 3] + G[f * 3 + 1] * G[q * 3 + 1] + G[f * 3 + 2] * G[q * 3 + 2]; if (d < Math.max(cosA[f], cosA[q])) continue; for (let j = s; j < e; j++) if ((fan[j] / 3 | 0) === q) { const a = find(i), b = find(j); if (a !== b) grp[b] = a; } } }
    const sum = new Map(); for (let i = s; i < e; i++) { const g = find(i), c = fan[i], f = c / 3 | 0, w = angleAt(f, c % 3) * A[f]; let v = sum.get(g); if (!v) sum.set(g, v = [0, 0, 0]); for (let a = 0; a < 3; a++) v[a] += G[f * 3 + a] * w; }
    for (let i = s; i < e; i++) { const c = fan[i], f = c / 3 | 0; if (!redo[f]) continue; const v = sum.get(find(i)), l = Math.hypot(...v) || 1; for (let a = 0; a < 3; a++) next[c * 3 + a] = v[a] / l; }
  }
  m.N = next;
}

/**
 * Calms ripples in the normals of curved paint without touching character lines: bilateral filter over smoothly connected neighbours.
 * strength 0..1, rounds 1..6, sigma = angle (deg) above which neighbours stop influencing each other.
 */
export function fairNormals(m, sel, { rounds = 2, strength = 0.6, sigma = 7, radius = 0.12 } = {}) {
  const key = new Map(), vert = new Int32Array(m.n * 3).fill(-1), P = [], N = []; // smoothing works on unique (point, normal) pairs
  for (let f = 0; f < m.n; f++) if (sel(f)) for (let k = 0; k < 3; k++) { const i = f * 3 + k, n = i * 3, h = `${m.tri[i]}:${Math.round(m.N[n] * 500)},${Math.round(m.N[n + 1] * 500)},${Math.round(m.N[n + 2] * 500)}`; let v = key.get(h); if (v === undefined) { v = P.length; key.set(h, v); P.push(m.tri[i]); N.push([m.N[n], m.N[n + 1], m.N[n + 2]]); } vert[i] = v; }
  const nb = P.map(() => new Set()); for (let f = 0; f < m.n; f++) if (sel(f)) for (let k = 0; k < 3; k++) { const a = vert[f * 3 + k], b = vert[f * 3 + (k + 1) % 3]; if (a !== b) { nb[a].add(b); nb[b].add(a); } }
  const s2 = 2 * (1 - Math.cos(sigma * Math.PI / 180)), pt = m.pts;
  for (let r = 0; r < rounds; r++) { const next = N.map((n, i) => { const o = [n[0], n[1], n[2]], p = P[i] * 3; for (const j of nb[i]) { const q = P[j] * 3, d2 = (pt[p] - pt[q]) ** 2 + (pt[p + 1] - pt[q + 1]) ** 2 + (pt[p + 2] - pt[q + 2]) ** 2, c = 1 - (n[0] * N[j][0] + n[1] * N[j][1] + n[2] * N[j][2]), w = strength * Math.exp(-2 * c / s2) * Math.exp(-d2 / (radius * radius)); o[0] += N[j][0] * w; o[1] += N[j][1] * w; o[2] += N[j][2] * w; } const l = Math.hypot(...o) || 1; return [o[0] / l, o[1] / l, o[2] / l]; }); for (let i = 0; i < N.length; i++) N[i] = next[i]; }
  for (let i = 0; i < vert.length; i++) if (vert[i] >= 0) for (let a = 0; a < 3; a++) m.N[i * 3 + a] = N[vert[i]][a]; return m;
}
