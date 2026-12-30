// Surface quality for paint and glass. Two tools:
//   fitNormals  - replaces averaged vertex normals by a local linear regression of the face-normal field. Averaging leans normals into every bevel and follows the
//                 triangulation (wobbly reflections, "pillow" panels); regression reproduces the true curvature right up to the panel gap. In calm areas it widens
//                 its window until ripples disappear, near character lines it keeps the window small, so swage lines stay crisp.
//   refine      - splits edges whose chord deviates from the curved surface (PN-triangle midpoints; circular arcs along creases and wheel arches), worst edges first,
//                 so a light source gets round arches and silhouettes without wasting triangles on flat areas.
import { MeshoptSimplifier } from 'meshoptimizer';
import { Mesh, SLOT_NAMES } from './mesh.mjs';

const DEG = 180 / Math.PI, ramp = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Corner -> shared shading vertex (same point, same normal within ~2 degrees). */
function shadingVertices(m) {
  const vid = new Int32Array(m.n * 3), per = new Map(), pt = [], nrm = []; for (let i = 0; i < m.n * 3; i++) { const p = m.tri[i], x = m.N[i * 3], y = m.N[i * 3 + 1], z = m.N[i * 3 + 2]; let l = per.get(p), v = -1; if (!l) per.set(p, l = []); for (const q of l) if (nrm[q * 3] * x + nrm[q * 3 + 1] * y + nrm[q * 3 + 2] * z > 0.9994) { v = q; break; } if (v < 0) { v = pt.length; pt.push(p); nrm.push(x, y, z); l.push(v); } vid[i] = v; } return { vid, pt: new Uint32Array(pt), nrm: new Float64Array(nrm) };
}
/** Half-edges across which shading is continuous (2: at both ends, 1: at one end, 0: crease or border). */
function smoothEdges(m, twin, vid) { const s = new Uint8Array(m.n * 3); for (let h = 0; h < s.length; h++) { const o = twin[h]; if (o < 0) continue; const f = h / 3 | 0, k = h % 3, q = o / 3 | 0, j = o % 3; const a = vid[h] === vid[q * 3 + (j + 1) % 3], b = vid[f * 3 + (k + 1) % 3] === vid[o]; s[h] = a && b ? 2 : a || b ? 1 : 0; } return s; }

/**
 * sel(f): faces to improve. o = { reach: window in local edge lengths, min/max: window limits (m), calm: window used where the surface is quiet (m, 0 = off),
 *   quiet: rms angle (deg) that counts as quiet, sigma: angle (deg) that separates features, limit: largest correction (deg) }
 */
export function fitNormals(m, sel, { reach = 2.1, min = 0.012, max = 0.11, calm = 0.16, quiet = 1.1, sigma = 11, limit = 26 } = {}) {
  const twin = m.twins(), { vid, pt, nrm } = shadingVertices(m), smooth = smoothEdges(m, twin, vid), { G, A } = m.faceGeo(), nv = pt.length, P = m.pts, C = new Float64Array(m.n * 3), c = [0, 0, 0]; for (let f = 0; f < m.n; f++) { m.centre(f, c); C.set(c, f * 3); }
  const start = new Uint32Array(nv + 1), use = new Uint8Array(nv); for (let i = 0; i < vid.length; i++) { start[vid[i] + 1]++; if (sel(i / 3 | 0)) use[vid[i]] = 1; } for (let v = 0; v < nv; v++) start[v + 1] += start[v]; const at = start.slice(), fan = new Uint32Array(vid.length); for (let i = 0; i < vid.length; i++) fan[at[vid[i]]++] = i / 3 | 0;
  const seen = new Int32Array(m.n), Q = new Int32Array(m.n), D = new Float64Array(m.n), out = new Float64Array(nrm); let stamp = 0;
  const collect = (v, R, cap) => { stamp++; let n = 0, head = 0; const p = pt[v] * 3, px = P[p], py = P[p + 1], pz = P[p + 2]; for (let i = start[v]; i < start[v + 1]; i++) { const f = fan[i]; if (seen[f] !== stamp) { seen[f] = stamp; Q[n++] = f; } }
    while (head < n) { const f = Q[head]; D[head++] = Math.hypot(C[f * 3] - px, C[f * 3 + 1] - py, C[f * 3 + 2] - pz); if (n >= cap) continue; for (let k = 0; k < 3; k++) { if (!smooth[f * 3 + k]) continue; const q = twin[f * 3 + k] / 3 | 0; if (seen[q] === stamp || Math.hypot(C[q * 3] - px, C[q * 3 + 1] - py, C[q * 3 + 2] - pz) > R || G[f * 3] * G[q * 3] + G[f * 3 + 1] * G[q * 3 + 1] + G[f * 3 + 2] * G[q * 3 + 2] < 0.86) continue; seen[q] = stamp; Q[n++] = q; } } return n; };
  // weighted linear regression of the two slopes over (x, y) in the tangent plane at n0; returns [nx, ny, nz, rms in degrees, samples]
  const fit = (v, n, R, n0, sig) => {
    const [nx, ny, nz] = n0, s = nz >= 0 ? 1 : -1, a = -1 / (s + nz), b = nx * ny * a, ux = 1 + s * nx * nx * a, uy = s * b, uz = -s * nx, wx = b, wy = s + ny * ny * a, wz = -ny, p = pt[v] * 3, px = P[p], py = P[p + 1], pz = P[p + 2], s2 = 1 / (2 * (1 - Math.cos(sig / DEG))), r2 = 1 / (R * R), cap = R * R * 0.12;
    let S = 0, Sx = 0, Sy = 0, Sxx = 0, Sxy = 0, Syy = 0, Ta = 0, Tax = 0, Tay = 0, Tb = 0, Tbx = 0, Tby = 0, Taa = 0, cnt = 0;
    for (let i = 0; i < n; i++) { const f = Q[i], gx = G[f * 3], gy = G[f * 3 + 1], gz = G[f * 3 + 2], d = gx * nx + gy * ny + gz * nz; if (d < 0.5) continue; const w = A[f] / (1 + A[f] / cap) * Math.exp(-1.6 * D[i] * D[i] * r2 - 2 * (1 - d) * s2); if (w < 1e-14) continue; const X = C[f * 3] - px, Y = C[f * 3 + 1] - py, Z = C[f * 3 + 2] - pz, x = X * ux + Y * uy + Z * uz, y = X * wx + Y * wy + Z * wz, sa = (gx * ux + gy * uy + gz * uz) / d, sb = (gx * wx + gy * wy + gz * wz) / d; S += w; Sx += w * x; Sy += w * y; Sxx += w * x * x; Sxy += w * x * y; Syy += w * y * y; Ta += w * sa; Tax += w * sa * x; Tay += w * sa * y; Tb += w * sb; Tbx += w * sb * x; Tby += w * sb * y; Taa += w * (sa * sa + sb * sb); cnt++; }
    if (S <= 0) return null; const ix = Sx / S, iy = Sy / S, lam = S * R * R * (cnt < 4 ? 0.5 : 0.012), cxx = Sxx - Sx * ix + lam, cxy = Sxy - Sx * iy, cyy = Syy - Sy * iy + lam, det = cxx * cyy - cxy * cxy, ax = Tax - Ta * ix, ay = Tay - Ta * iy, bx = Tbx - Tb * ix, by = Tby - Tb * iy, g1 = (ax * cyy - ay * cxy) / det, g2 = (ay * cxx - ax * cxy) / det, h1 = (bx * cyy - by * cxy) / det, h2 = (by * cxx - bx * cxy) / det, ma = Ta / S - g1 * ix - g2 * iy, mb = Tb / S - h1 * ix - h2 * iy;
    const rms = Math.sqrt(Math.max(0, (Taa - Ta * Ta / S - Tb * Tb / S - g1 * ax - g2 * ay - h1 * bx - h2 * by) / S)), x = nx + ma * ux + mb * wx, y = ny + ma * uy + mb * wy, z = nz + ma * uz + mb * wz, l = Math.hypot(x, y, z); return [x / l, y / l, z / l, rms * DEG, cnt];
  };
  const cl = Math.cos(limit / DEG); let changed = 0;
  for (let v = 0; v < nv; v++) {
    if (!use[v]) continue; const n0 = [nrm[v * 3], nrm[v * 3 + 1], nrm[v * 3 + 2]], p = pt[v] * 3; let L = 0, W = 0; for (let i = start[v]; i < start[v + 1]; i++) for (let k = 0; k < 3; k++) { const q = m.tri[fan[i] * 3 + k] * 3; if (q === p) continue; const l = Math.hypot(P[q] - P[p], P[q + 1] - P[p + 1], P[q + 2] - P[p + 2]); L += l * l; W += l; }
    const E = W ? L / W : 0.02, R = Math.max(min, Math.min(max, reach * E)), wide = calm && Math.max(calm, Math.min(0.36, 3.4 * E)); let a = fit(v, collect(v, R * 1.25, 220), R, n0, sigma * 1.7); if (!a) continue; const n = collect(v, R * 1.25, 220); a = fit(v, n, R, a, sigma) ?? a; let r = a;
    if (wide > R * 1.15) { const b = fit(v, collect(v, wide, 420), wide, a, sigma * 0.55); if (b && b[4] > 5) { const ang = Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])) * DEG, t = ramp(quiet * 2.2, quiet * 0.8, b[3]) * ramp(3.6, 1.6, ang); if (t > 0) { const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t, z = a[2] + (b[2] - a[2]) * t, l = Math.hypot(x, y, z); r = [x / l, y / l, z / l]; } } }
    if (r[0] * n0[0] + r[1] * n0[1] + r[2] * n0[2] < cl) continue; out[v * 3] = r[0]; out[v * 3 + 1] = r[1]; out[v * 3 + 2] = r[2]; changed++;
  }
  for (let i = 0; i < vid.length; i++) if (use[vid[i]]) for (let a = 0; a < 3; a++) m.N[i * 3 + a] = out[vid[i] * 3 + a]; return changed;
}

/**
 * Adaptive curved subdivision. weight(f) = importance of a face (0 = never a reason to split). Returns a new Mesh with at most maxFaces faces.
 * o = { maxFaces, tol: smallest chord error worth a split (m), rounds, minEdge }
 */
export function refine(m, weight, { maxFaces, tol = 3e-4, rounds = 3, minEdge = 0.012, turn = 34 } = {}, report) {
  let cur = m, before = m.n; const cosTurn = Math.cos(turn / DEG);
  for (let r = 0; r < rounds && cur.n < maxFaces; r++) {
    const P = cur.pts, t = cur.tri, np = cur.np, N = cur.N, { vid } = shadingVertices(cur), edges = new Map(), key = (a, b) => (a < b ? a * np + b : b * np + a);
    for (let h = 0; h < cur.n * 3; h++) { const f = h / 3 | 0, a = t[h], j = f * 3 + (h % 3 + 1) % 3, k = key(a, t[j]); let e = edges.get(k); if (!e) edges.set(k, e = { a: Math.min(a, t[j]), b: Math.max(a, t[j]), hs: [], off: null, err: 0, mid: -1, smooth: false }); e.hs.push(h); }
    // classification and crease polylines
    const curve = new Map(), link = (p, q) => { let l = curve.get(p); if (!l) curve.set(p, l = []); l.push(q); }; const at = (h, p) => (t[h] === p ? h : (h / 3 | 0) * 3 + (h % 3 + 1) % 3);
    for (const e of edges.values()) { if (e.hs.length === 2) { const [x, y] = e.hs; e.smooth = vid[at(x, e.a)] === vid[at(y, e.a)] && vid[at(x, e.b)] === vid[at(y, e.b)]; } if (!e.smooth) { link(e.a, e.b); link(e.b, e.a); } }
    const tangent = (p, q) => { // unit tangent at p of the crease curve running p -> q
      const d = [0, 1, 2].map((i) => P[q * 3 + i] - P[p * 3 + i]), l = Math.hypot(...d) || 1, u = d.map((v) => v / l); let best = cosTurn, bu = null, bl = 0, second = -1; for (const o of curve.get(p) ?? []) { if (o === q) continue; const g = [0, 1, 2].map((i) => P[p * 3 + i] - P[o * 3 + i]), gl = Math.hypot(...g) || 1, c = (g[0] * u[0] + g[1] * u[1] + g[2] * u[2]) / gl; if (c > best) { second = best; best = c; bu = g.map((v) => v / gl); bl = gl; } else if (c > second) second = c; } if (!bu) return u; const w = [0, 1, 2].map((i) => u[i] * bl + bu[i] * l), wl = Math.hypot(...w); return w.map((v) => v / wl); };
    const list = []; for (const e of edges.values()) {
      let w = 0; for (const h of e.hs) w = Math.max(w, weight(h / 3 | 0, cur)); if (w <= 0) continue; const a = e.a * 3, b = e.b * 3, d = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], L = Math.hypot(...d); if (L < minEdge) continue; let off;
      if (e.smooth) { const i = at(e.hs[0], e.a) * 3, j = at(e.hs[0], e.b) * 3, da = d[0] * N[i] + d[1] * N[i + 1] + d[2] * N[i + 2], db = d[0] * N[j] + d[1] * N[j + 1] + d[2] * N[j + 2]; if (Math.abs(da) > 0.5 * L || Math.abs(db) > 0.5 * L) continue; off = [0, 1, 2].map((q) => (db * N[j + q] - da * N[i + q]) / 8); }
      else { const ta = tangent(e.a, e.b), tb = tangent(e.b, e.a); off = [0, 1, 2].map((q) => L * (ta[q] + tb[q]) / 8); } // tb points back from b to a
      const s = Math.hypot(...off); if (s > 0.09 * L) off = off.map((v) => v * 0.09 * L / s); e.off = off; e.err = s * w;
      if (e.smooth && w >= 0.7) { // the two triangles interpolate normals differently from their quad's other diagonal: that difference is what makes reflections look serrated
        const [x, y] = e.hs, c = ((x / 3 | 0) * 3 + (x % 3 + 2) % 3), g = ((y / 3 | 0) * 3 + (y % 3 + 2) % 3), i = at(x, e.a) * 3, j = at(x, e.b) * 3, pc = t[c] * 3, pg = t[g] * 3; const apart = Math.hypot(...[0, 1, 2].map((q) => (P[a + q] + P[b + q] - P[pc + q] - P[pg + q]) / 2)) / L; const twist = Math.hypot(...[0, 1, 2].map((q) => (N[i + q] + N[j + q] - N[c * 3 + q] - N[g * 3 + q]) / 2)); e.err += 0.3 * L * twist * Math.max(0, 1 - apart * 2.2) * w; }
      if (e.err > tol) list.push(e);
    }
    if (!list.length) break; list.sort((x, y) => y.err - x.err); let room = maxFaces - cur.n, n = 0; for (const e of list) { if (room < e.hs.length) break; room -= e.hs.length; n++; } if (!n) break; const pts = [...cur.pts.subarray(0, np * 3)]; let np2 = np; for (let i = 0; i < n; i++) { const e = list[i]; e.mid = np2++; for (let q = 0; q < 3; q++) pts.push((P[e.a * 3 + q] + P[e.b * 3 + q]) / 2 + e.off[q]); }
    cur = split(cur, (a, b) => edges.get(key(a, b)).mid, pts, np2);
  }
  if (report) report.refine = { before, after: cur.n }; return cur;
}
function split(m, midOf, pts, np) {
  const F = []; let extra = 0; for (let f = 0; f < m.n; f++) { const e = [0, 1, 2].map((k) => midOf(m.tri[f * 3 + k], m.tri[f * 3 + (k + 1) % 3])); F.push(e); extra += e.reduce((t, v) => t + (v >= 0 ? 1 : 0), 0); }
  const o = new Mesh(np, m.n + extra); o.pts.set(pts); let n = 0;
  for (let f = 0; f < m.n; f++) {
    const e = F[f], c = [0, 1, 2].map((k) => ({ p: m.tri[f * 3 + k], n: [m.N[f * 9 + k * 3], m.N[f * 9 + k * 3 + 1], m.N[f * 9 + k * 3 + 2]], t: [m.T[f * 6 + k * 2], m.T[f * 6 + k * 2 + 1]] })), mid = [0, 1, 2].map((k) => (e[k] < 0 ? null : midCorner(c[k], c[(k + 1) % 3], e[k], m.pts)));
    const put = (a, b, d) => { [a, b, d].forEach((v, k) => { o.tri[n * 3 + k] = v.p; for (let q = 0; q < 3; q++) o.N[n * 9 + k * 3 + q] = v.n[q]; o.T[n * 6 + k * 2] = v.t[0]; o.T[n * 6 + k * 2 + 1] = v.t[1]; }); for (const a2 of ['slot', 'panel', 'comp', 'crease', 'protect', 'tag']) o[a2][n] = m[a2][f]; n++; }, cnt = e.filter((v) => v >= 0).length;
    if (!cnt) put(...c); else if (cnt === 3) { put(c[0], mid[0], mid[2]); put(mid[0], c[1], mid[1]); put(mid[2], mid[1], c[2]); put(mid[0], mid[1], mid[2]); }
    else if (cnt === 1) { const k = mid.findIndex(Boolean), a = c[k], b = c[(k + 1) % 3], d = c[(k + 2) % 3]; put(a, mid[k], d); put(mid[k], b, d); }
    else { const k = mid.findIndex((v) => !v), a = c[k], b = c[(k + 1) % 3], d = c[(k + 2) % 3], mb = mid[(k + 1) % 3], md = mid[(k + 2) % 3]; put(d, md, mb); const D = (x, y) => { let s = 0; for (let q = 0; q < 3; q++) s += (pts[x.p * 3 + q] - pts[y.p * 3 + q]) ** 2; return s; }; if (D(a, mb) < D(b, md)) { put(a, b, mb); put(a, mb, md); } else { put(a, b, md); put(b, mb, md); } }
  } return o;
}
/** Quadratic normal interpolation of PN triangles. */
function midCorner(a, b, p, P) { const d = [0, 1, 2].map((q) => P[b.p * 3 + q] - P[a.p * 3 + q]), s = a.n.map((v, q) => v + b.n[q]), dd = d[0] * d[0] + d[1] * d[1] + d[2] * d[2] || 1, v = 2 * (d[0] * s[0] + d[1] * s[1] + d[2] * s[2]) / dd, flat = a.n[0] * b.n[0] + a.n[1] * b.n[1] + a.n[2] * b.n[2] > 0.5, n = s.map((x, q) => (flat ? x - v * d[q] * 0.5 : x)), l = Math.hypot(...n) || 1; return { p, n: n.map((x) => x / l), t: [(a.t[0] + b.t[0]) / 2, (a.t[1] + b.t[1]) / 2] }; }

/** How much more geometric error a slot tolerates than paint when a mesh is thinned. */
const COARSE = { paint: 1, paint2: 1, carbon: 1, glass: 1, lens: 1.5, plate: 0.01, chrome: 3, lampHead: 4, lampTail: 3, lampInd: 4, lampRev: 4, trim: 3, tex: 3, metal: 5, interior: 9, under: 12, wheelRim: 1.5, wheelTyre: 2, wheelDisc: 3, wheelCaliper: 3 };
/**
 * Removes triangles that carry no visible shape (error in metres for paint, other slots tolerate more). sel(f) limits it to some faces; borders to the rest stay locked.
 * Used before the expensive steps: heavy scans shrink to a workable size, and light cars win triangles back for their paint. Works in place on topology, keeps all point ids.
 */
export function thin(m, sel, { error = 6e-5, target = 0, normalWeight = 0.02 } = {}) {
  const { vid, pt, nrm } = shadingVertices(m), nv = pt.length, pos = new Float32Array(nv * 3), nor = new Float32Array(nrm), lock = new Uint8Array(nv), first = new Int32Array(nv).fill(-1); for (let v = 0; v < nv; v++) { const p = pt[v] * 3; pos[v * 3] = m.pts[p]; pos[v * 3 + 1] = m.pts[p + 1]; pos[v * 3 + 2] = m.pts[p + 2]; }
  const owner = new Int32Array(m.np).fill(-1), bySlot = new Map(), rest = []; for (let f = 0; f < m.n; f++) { const g = sel(f) ? (m.slot[f] << 5) | m.panel[f] : -2; if (g === -2) rest.push(f); else { let l = bySlot.get(g); if (!l) bySlot.set(g, l = []); l.push(f); } for (let k = 0; k < 3; k++) { const p = m.tri[f * 3 + k]; if (owner[p] === -1) owner[p] = g; else if (owner[p] !== g) owner[p] = -3; if (first[vid[f * 3 + k]] < 0) first[vid[f * 3 + k]] = f * 3 + k; } } for (let v = 0; v < nv; v++) if (owner[pt[v]] === -3) lock[v] = 1;
  const run = (E) => { const out = []; let n = 0; for (const [g, l] of bySlot) { const ix = new Uint32Array(l.length * 3); l.forEach((f, i) => { ix[i * 3] = vid[f * 3]; ix[i * 3 + 1] = vid[f * 3 + 1]; ix[i * 3 + 2] = vid[f * 3 + 2]; }); const c = COARSE[SLOT_NAMES[g >> 5].replace(/R$/, '')] ?? 3, nw = normalWeight / Math.sqrt(c), [r] = MeshoptSimplifier.simplifyWithAttributes(ix, pos, 3, nor, 3, [nw, nw, nw], lock, 0, E * c, ['ErrorAbsolute', 'Sparse']); out.push([g, r]); n += r.length / 3; } return { out, n }; };
  let res = run(error); if (target && res.n + rest.length > target) { let lo = error, hi = 0.01; for (let i = 0; i < 7; i++) { const E = Math.sqrt(lo * hi), r = run(E); if (r.n + rest.length > target) lo = E; else { hi = E; res = r; if (r.n + rest.length > target * 0.94) break; } } }
  const o = new Mesh(m.np, rest.length + res.n); o.pts.set(m.pts); let n = 0; const copy = (f) => { for (const [a, w] of Mesh.PER_FACE) for (let k = 0; k < w; k++) o[a][n * w + k] = m[a][f * w + k]; n++; }; for (const f of rest) copy(f);
  for (const [g, r] of res.out) for (let i = 0; i < r.length; i += 3) { const c0 = first[r[i]], f0 = c0 / 3 | 0; for (let k = 0; k < 3; k++) { const v = r[i + k], c = first[v]; o.tri[n * 3 + k] = pt[v]; for (let q = 0; q < 3; q++) o.N[n * 9 + k * 3 + q] = nor[v * 3 + q]; o.T[n * 6 + k * 2] = m.T[c * 2]; o.T[n * 6 + k * 2 + 1] = m.T[c * 2 + 1]; } o.slot[n] = g >> 5; o.panel[n] = g & 31; o.comp[n] = m.comp[f0]; o.crease[n] = m.crease[f0]; o.protect[n] = m.protect[f0]; o.tag[n] = m.tag[f0]; n++; }
  return o.filter(() => true);
}
