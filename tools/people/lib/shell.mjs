// Turns the triangle soup of an avatar (cloth layers, hair cards, eyes, inner mouth ...) into one closed outer skin that can be simplified to a hundred triangles
// without cracks: unsigned distance grid -> flood fill from outside -> surface nets -> vertices pulled back onto the real surface.
import { closestOnTriangle } from './bvh.mjs';

/**
 * pos, tri: the soup. h: cell size, iso: how far the skin is laid around the surface (gaps below 2 x iso close).
 * grow: extra thickness of hair cards (card(t) = 1), closes the grooves between strands; it is taken back afterwards.
 * soft(t) = 1: the skin is pulled back along its own smooth normal (hair, distant levels); 0: every vertex lands on the real surface (crisp cloth edges).
 * Returns { pos, tri, src (nearest source triangle per vertex), bary }.
 */
export function buildShell(pos, tri, { h = 0.006, iso = 0.0052, soft = null, keep = 0.001, keepSoft = 0.003, grow = 0, card = soft } = {}) {
  const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; for (let i = 0; i < tri.length; i++) for (let k = 0; k < 3; k++) { const v = pos[tri[i] * 3 + k]; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; }
  const pad = iso + 3 * h + grow, n = [0, 1, 2].map((k) => Math.ceil((hi[k] - lo[k] + 2 * pad) / h) + 1), org = lo.map((v) => v - pad), [nx, ny, nz] = n, N = nx * ny * nz, D = new Float32Array(N).fill(1), S = new Int32Array(N).fill(-1), band = iso + 1.8 * h, o = new Float64Array(8);
  for (let t = 0; t < tri.length / 3; t++) {
    const g = grow && card?.(t) ? grow : 0, bd = band + g, a = tri[t * 3] * 3, b = tri[t * 3 + 1] * 3, c = tri[t * 3 + 2] * 3, r = [0, 1, 2].map((k) => [Math.max(0, Math.floor((Math.min(pos[a + k], pos[b + k], pos[c + k]) - bd - org[k]) / h)), Math.min(n[k] - 1, Math.ceil((Math.max(pos[a + k], pos[b + k], pos[c + k]) + bd - org[k]) / h))]);
    for (let z = r[2][0]; z <= r[2][1]; z++) for (let y = r[1][0]; y <= r[1][1]; y++) for (let x = r[0][0], i = (z * ny + y) * nx + x; x <= r[0][1]; x++, i++) { const d2 = closestOnTriangle(org[0] + x * h, org[1] + y * h, org[2] + z * h, pos, a, b, c, o), e = D[i] + g; if (d2 < e * e) { D[i] = Math.sqrt(d2) - g; S[i] = t; } }
  }
  // Cells that are walled in on all sides in their horizontal plane (under a skirt, between hair and neck, below a jacket hem) count as solid: no inner surfaces, no holes.
  const shut = new Uint8Array(N); { const blk = new Uint8Array(nx * nz); for (let y = 0; y < ny; y++) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    const xs = dx < 0 ? nx - 1 : 0, xe = dx < 0 ? -1 : nx, xi = dx < 0 ? -1 : 1, zs = dz < 0 ? nz - 1 : 0, ze = dz < 0 ? -1 : nz, zi = dz < 0 ? -1 : 1;
    for (let z = zs; z !== ze; z += zi) for (let x = xs; x !== xe; x += xi) { const i = (z * ny + y) * nx + x, px = x - dx, pz = z - dz, b = D[i] <= iso || (px >= 0 && px < nx && pz >= 0 && pz < nz && blk[pz * nx + px]) ? 1 : 0; blk[z * nx + x] = b; shut[i] += b; } } }
  // outside = everything the flood reaches through cells farther than iso from the surface
  const out = new Uint8Array(N), st = new Int32Array(N); let sp = 0; const push = (i) => { if (!out[i] && D[i] > iso && shut[i] < 8) { out[i] = 1; st[sp++] = i; } }; push(0);
  while (sp) { const i = st[--sp], x = i % nx, y = ((i / nx) | 0) % ny, z = (i / (nx * ny)) | 0; if (x) push(i - 1); if (x < nx - 1) push(i + 1); if (y) push(i - nx); if (y < ny - 1) push(i + nx); if (z) push(i - nx * ny); if (z < nz - 1) push(i + nx * ny); }
  // surface nets; f > 0 outside
  const f = (i) => (out[i] ? Math.max(D[i] - iso, 1e-5) : Math.min(D[i] - iso, -1e-5)), cell = new Int32Array(N).fill(-1), P = [], T = []; const cor = [0, 1, nx, nx + 1, nx * ny, nx * ny + 1, nx * ny + nx, nx * ny + nx + 1], edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  for (let z = 0; z < nz - 1; z++) for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) {
    const i = (z * ny + y) * nx + x; let m = 0; for (let k = 0; k < 8; k++) if (out[i + cor[k]]) m |= 1 << k; if (m === 0 || m === 255) continue;
    let sx = 0, sy = 0, sz = 0, c = 0; for (const [a, b] of edges) { const oa = (m >> a) & 1, ob = (m >> b) & 1; if (oa === ob) continue; const fa = f(i + cor[a]), fb = f(i + cor[b]), t = fa / (fa - fb); sx += (a & 1) + ((b & 1) - (a & 1)) * t; sy += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t; sz += (a >> 2) + ((b >> 2) - (a >> 2)) * t; c++; }
    cell[i] = P.length / 3; P.push(org[0] + (x + sx / c) * h, org[1] + (y + sy / c) * h, org[2] + (z + sz / c) * h);
  }
  const quad = (a, b, c, d, flip) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; const l1 = (P[a * 3] - P[c * 3]) ** 2 + (P[a * 3 + 1] - P[c * 3 + 1]) ** 2 + (P[a * 3 + 2] - P[c * 3 + 2]) ** 2, l2 = (P[b * 3] - P[d * 3]) ** 2 + (P[b * 3 + 1] - P[d * 3 + 1]) ** 2 + (P[b * 3 + 2] - P[d * 3 + 2]) ** 2; if (l1 < l2) { if (flip) T.push(a, c, b, a, d, c); else T.push(a, b, c, a, c, d); } else if (flip) T.push(a, d, b, b, d, c); else T.push(a, b, d, b, c, d); };
  for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
    const i = (z * ny + y) * nx + x, a = out[i]; if (a !== out[i + 1]) quad(cell[i - nx - nx * ny], cell[i - nx * ny], cell[i], cell[i - nx], !!a); if (a !== out[i + nx]) quad(cell[i - 1 - nx * ny], cell[i - nx * ny], cell[i], cell[i - 1], !a); if (a !== out[i + nx * ny]) quad(cell[i - 1 - nx], cell[i - nx], cell[i], cell[i - 1], !!a);
  }
  // pull back onto the surface
  const V = P.length / 3, src = new Int32Array(V).fill(-1), bary = new Float32Array(V * 3), Q = new Float32Array(P), near = new Float32Array(V * 3), dist = new Float32Array(V), so = new Float32Array(V);
  for (let v = 0; v < V; v++) {
    const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2], gx = Math.floor((x - org[0]) / h), gy = Math.floor((y - org[1]) / h), gz = Math.floor((z - org[2]) / h); let best = 1e9, bt = -1;
    for (let r = 0; r < 3 && bt < 0; r++) for (let dz = -r; dz < 2 + r; dz++) for (let dy = -r; dy < 2 + r; dy++) for (let dx = -r; dx < 2 + r; dx++) { const cx = gx + dx, cy = gy + dy, cz = gz + dz; if (cx < 0 || cy < 0 || cz < 0 || cx >= nx || cy >= ny || cz >= nz) continue; const t = S[(cz * ny + cy) * nx + cx]; if (t < 0) continue; const d = closestOnTriangle(x, y, z, pos, tri[t * 3] * 3, tri[t * 3 + 1] * 3, tri[t * 3 + 2] * 3, o); if (d < best) { best = d; bt = t; for (let k = 0; k < 3; k++) { near[v * 3 + k] = o[k]; bary[v * 3 + k] = o[3 + k]; } } }
    src[v] = bt; dist[v] = bt < 0 ? 0 : Math.sqrt(best); so[v] = bt < 0 ? 1 : soft ? soft(bt) : 0;
  }
  // cells sealed far away from any surface (the plug below a skirt) take their data from the neighbours
  const F = new Uint32Array(T); for (let i = 0; i < 40; i++) { let open = 0; for (let t = 0; t < F.length; t += 3) for (let k = 0; k < 3; k++) { const a = F[t + k], b = F[t + (k + 1) % 3]; if (src[a] < 0 && src[b] >= 0) { src[a] = src[b]; for (let c = 0; c < 3; c++) bary[a * 3 + c] = bary[b * 3 + c]; dist[a] = -1; } else if (src[a] < 0) open++; } if (!open) break; }
  let nor = new Float32Array(V * 3); for (let t = 0; t < F.length; t += 3) { const a = F[t] * 3, b = F[t + 1] * 3, c = F[t + 2] * 3, ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2], x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx; for (const i of [a, b, c]) { nor[i] += x; nor[i + 1] += y; nor[i + 2] += z; } }
  const unit = (A) => { for (let v = 0; v < V; v++) { const l = Math.hypot(A[v * 3], A[v * 3 + 1], A[v * 3 + 2]) || 1; A[v * 3] /= l; A[v * 3 + 1] /= l; A[v * 3 + 2] /= l; } return A; }; unit(nor);
  const spread = (A, size, times) => { for (let i = 0; i < times; i++) { const B = Float32Array.from(A), c = new Float32Array(V).fill(1); for (let t = 0; t < F.length; t += 3) for (let k = 0; k < 3; k++) { const a = F[t + k], b = F[t + (k + 1) % 3]; for (let j = 0; j < size; j++) { B[a * size + j] += A[b * size + j]; B[b * size + j] += A[a * size + j]; } c[a]++; c[b]++; } for (let v = 0; v < V; v++) for (let j = 0; j < size; j++) A[v * size + j] = B[v * size + j] / c[v]; } return A; };
  nor = unit(spread(nor, 3, 3)); spread(so, 1, 3);
  const pull = new Float32Array(V); for (let v = 0; v < V; v++) pull[v] = dist[v] < 0 ? 0 : Math.max(0, Math.min(dist[v], iso + grow + 0.5 * h) - keepSoft); spread(pull, 1, grow ? 10 : 3);
  for (let v = 0; v < V; v++) { const w = Math.min(1, so[v] * 1.6), d = Math.max(dist[v], 1e-6), e = dist[v] < 0 ? 1 : Math.min(1, keep / d); for (let k = 0; k < 3; k++) { const p = P[v * 3 + k], sharp = dist[v] < 0 ? p : near[v * 3 + k] + (p - near[v * 3 + k]) * e; Q[v * 3 + k] = sharp * (1 - w) + (p - nor[v * 3 + k] * pull[v]) * w; } }
  return { pos: Q, tri: F, src, bary, normal: nor, grid: n };
}
/** Keeps only connected parts with at least minShare of all triangles; optional keepTri[t] = 0 removes triangles first. */
export function compact(mesh, keepTri = null, minShare = 0.004) {
  const T = mesh.tri.length / 3, V = mesh.pos.length / 3, par = new Int32Array(V); for (let i = 0; i < V; i++) par[i] = i; const find = (a) => { while (par[a] !== a) { par[a] = par[par[a]]; a = par[a]; } return a; };
  const alive = new Uint8Array(T); for (let t = 0; t < T; t++) { if (keepTri && !keepTri[t]) continue; alive[t] = 1; const a = find(mesh.tri[t * 3]), b = find(mesh.tri[t * 3 + 1]); par[a] = b; par[find(mesh.tri[t * 3 + 2])] = find(b); }
  const cnt = new Map(); let total = 0; for (let t = 0; t < T; t++) if (alive[t]) { const r = find(mesh.tri[t * 3]); cnt.set(r, (cnt.get(r) ?? 0) + 1); total++; }
  const map = new Int32Array(V).fill(-1), tri = [], old = []; for (let t = 0; t < T; t++) if (alive[t] && cnt.get(find(mesh.tri[t * 3])) >= total * minShare) for (let k = 0; k < 3; k++) { const v = mesh.tri[t * 3 + k]; if (map[v] < 0) { map[v] = old.length; old.push(v); } tri.push(map[v]); }
  const take = (a, s) => { const r = new a.constructor(old.length * s); old.forEach((v, i) => { for (let k = 0; k < s; k++) r[i * s + k] = a[v * s + k]; }); return r; };
  const m = { ...mesh, tri: new Uint32Array(tri), pos: take(mesh.pos, 3) }; for (const [k, s] of [['src', 1], ['bary', 3], ['normal', 3]]) if (mesh[k]) m[k] = take(mesh[k], s); m.parts = cnt.size; return m;
}
