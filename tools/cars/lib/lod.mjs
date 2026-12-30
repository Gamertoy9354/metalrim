// Mesh -> render vertices, and level-of-detail reduction with meshoptimizer.
// The whole car is reduced as one connected mesh: triangle density follows a single geometric error (found by bisection for the budget), so panels, trim
// and paint keep matching borders without cracks, and important slots get finer error limits than the interior or the underbody.
import { MeshoptSimplifier } from 'meshoptimizer';
import { PANELS } from './format.mjs';
import { SLOT_NAMES } from './mesh.mjs';

export const groupName = (g) => { const s = SLOT_NAMES[g >> 5], p = PANELS[g & 31]; return p ? `${s}@${p}` : s; };
const UV_SLOTS = new Set(['tex', 'plate'].map((s) => SLOT_NAMES.indexOf(s)));

/** Unique (point, normal, uv, slot@panel) vertices. */
export function toVertices(m) {
  const map = new Map(), pos = [], nrm = [], uv = [], group = [], prot = [], tag = [], idx = new Uint32Array(m.n * 3), P = m.pts;
  for (let f = 0; f < m.n; f++) {
    const g = (m.slot[f] << 5) | m.panel[f], hasUv = UV_SLOTS.has(m.slot[f]); for (let k = 0; k < 3; k++) {
      const p = m.tri[f * 3 + k], n = f * 9 + k * 3, t = f * 6 + k * 2, key = `${g}|${p}|${Math.round(m.N[n] * 1000)},${Math.round(m.N[n + 1] * 1000)},${Math.round(m.N[n + 2] * 1000)}${hasUv ? '|' + Math.round(m.T[t] * 8192) + ',' + Math.round(m.T[t + 1] * 8192) : ''}`; let v = map.get(key);
      if (v === undefined) { v = group.length; map.set(key, v); pos.push(P[p * 3], P[p * 3 + 1], P[p * 3 + 2]); nrm.push(m.N[n], m.N[n + 1], m.N[n + 2]); uv.push(hasUv ? m.T[t] : 0, hasUv ? m.T[t + 1] : 0); group.push(g); prot.push(m.protect[f]); tag.push(m.tag[f]); } idx[f * 3 + k] = v;
    }
  }
  return { pos: new Float32Array(pos), nrm: new Float32Array(nrm), uv: new Float32Array(uv), group: new Uint16Array(group), prot: new Float32Array(prot), tag: new Uint8Array(tag), idx, ao: null, open: null };
}

/** Faces whose shading normals point away from their own front (folds, thin edges, sheets welded back to back) get the normal of the face, on vertices of their own. */
export function faceForward(V) {
  const extra = [], idx = V.idx.slice(), nv = V.group.length, P = V.pos, N = V.nrm;
  for (let f = 0; f < idx.length; f += 3) { const [a, b, c] = [idx[f], idx[f + 1], idx[f + 2]].map((v) => v * 3), u = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], v = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]], g = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...g); if (l < 1e-12) continue; let d = 0; for (const o of [a, b, c]) for (let q = 0; q < 3; q++) d += N[o + q] * g[q]; if (d >= 0.05 * l) continue; for (let k = 0; k < 3; k++) { extra.push([idx[f + k], g.map((x) => x / l)]); idx[f + k] = nv + extra.length - 1; } }
  if (!extra.length) return { V, fixed: 0 }; const o = { ...V, idx }; for (const [k, w] of [['pos', 3], ['nrm', 3], ['uv', 2], ['group', 1], ['prot', 1], ['tag', 1], ['ao', 1], ['open', 1]]) { if (!V[k]) continue; const x = new V[k].constructor(V[k].length + extra.length * w); x.set(V[k]); extra.forEach(([v, n], i) => { for (let q = 0; q < w; q++) x[(nv + i) * w + q] = k === 'nrm' ? n[q] : V[k][v * w + q]; }); o[k] = x; } return { V: o, fixed: extra.length / 3 };
}

/** Same vertices with other group names (panels or slots merged); vertices that become identical are joined so their border can be reduced. */
export function regroup(V, mapGroup, keepFace = null) {
  const map = new Map(), ng = [], src = [], to = new Uint32Array(V.group.length), out = []; const used = new Uint8Array(V.group.length); const idx = V.idx;
  for (let f = 0; f < idx.length; f += 3) { if (keepFace && !keepFace(idx[f], idx[f + 1], idx[f + 2])) continue; if (mapGroup(V.group[idx[f]]) < 0) continue; out.push(idx[f], idx[f + 1], idx[f + 2]); used[idx[f]] = used[idx[f + 1]] = used[idx[f + 2]] = 1; }
  for (let v = 0; v < V.group.length; v++) { if (!used[v]) continue; const g = mapGroup(V.group[v]), k = `${g}|${Math.round(V.pos[v * 3] * 2e4)},${Math.round(V.pos[v * 3 + 1] * 2e4)},${Math.round(V.pos[v * 3 + 2] * 2e4)}|${Math.round(V.nrm[v * 3] * 60)},${Math.round(V.nrm[v * 3 + 1] * 60)},${Math.round(V.nrm[v * 3 + 2] * 60)}${UV_SLOTS.has(g >> 5) ? `|${Math.round(V.uv[v * 2] * 4096)},${Math.round(V.uv[v * 2 + 1] * 4096)}` : ''}`; let n = map.get(k); if (n === undefined) { n = src.length; map.set(k, n); src.push(v); ng.push(g); } to[v] = n; }
  const pick = (a, w) => { if (!a) return null; const o = new a.constructor(src.length * w); src.forEach((v, i) => { for (let k = 0; k < w; k++) o[i * w + k] = a[v * w + k]; }); return o; };
  const id = []; for (let i = 0; i < out.length; i += 3) { const a = to[out[i]], b = to[out[i + 1]], c = to[out[i + 2]]; if (a !== b && b !== c && a !== c) id.push(a, b, c); }
  return { pos: pick(V.pos, 3), nrm: pick(V.nrm, 3), uv: pick(V.uv, 2), ao: pick(V.ao, 1), open: pick(V.open, 1), prot: pick(V.prot, 1), tag: pick(V.tag, 1), group: new Uint16Array(ng), idx: new Uint32Array(id) };
}

/** How much more error a slot tolerates than paint. */
const SLACK = { paint: 1, paint2: 1, glass: 1, lens: 1.2, chrome: 1.1, carbon: 1.1, lampHead: 1.3, lampTail: 1.2, lampInd: 1.3, lampRev: 1.3, plate: 1, tex: 1.4, trim: 1.4, metal: 1.8, interior: 2.6, under: 3.4, wheelRim: 1, wheelTyre: 1.2, wheelDisc: 1.6, wheelCaliper: 1.6 };
const BUCKETS = [3.4, 2.6, 1.8, 1.4, 1];

/**
 * Reduces V.idx to at most `target` triangles. Returns { idx, error } (error in metres for paint). lockPanels keeps panel borders untouched;
 * single treats all slots alike, so that even slot borders can collapse (far LOD).
 */
export function reduce(V, target, { lockPanels = false, normalWeight = 0.03, aoWeight = 0.004, permissive = false, maxError = 0.2, minError = 0, single = false } = {}) {
  const nv = V.group.length, tris = V.idx.length / 3; if (tris <= target && !minError) return { idx: V.idx, error: 0 };
  const hasAo = !!V.ao, w = hasAo ? 4 : 3, attr = new Float32Array(nv * w); for (let v = 0; v < nv; v++) { attr[v * w] = V.nrm[v * 3]; attr[v * w + 1] = V.nrm[v * 3 + 1]; attr[v * w + 2] = V.nrm[v * 3 + 2]; if (hasAo) attr[v * w + 3] = V.ao[v]; }
  // bucket per face by tolerated error; points shared between buckets (and between panels, if wanted) are locked
  const nf = tris, bucket = new Uint8Array(nf), remap = MeshoptSimplifier.generatePositionRemap(V.pos, 3); for (let f = 0; f < nf; f++) { const v = V.idx[f * 3], s = (SLACK[SLOT_NAMES[V.group[v] >> 5].replace(/R$/, '')] ?? 1.4) / V.prot[v]; let b = single ? BUCKETS.length - 1 : 0; for (let i = 1; i < BUCKETS.length && !single; i++) if (Math.abs(BUCKETS[i] - s) < Math.abs(BUCKETS[b] - s)) b = i; bucket[f] = b; }
  const owner = new Int8Array(nv).fill(-1), pan = new Int16Array(nv).fill(-1), lock = new Uint8Array(nv), grp = new Int32Array(nv).fill(-1); for (let f = 0; f < nf; f++) for (let k = 0; k < 3; k++) { const v = V.idx[f * 3 + k], r = remap[v]; if (grp[r] === -1) grp[r] = V.group[v]; else if (grp[r] !== V.group[v]) grp[r] = -2; if (owner[r] === -1) owner[r] = bucket[f]; else if (owner[r] !== bucket[f]) owner[r] = -2; const p = V.group[v] & 31; if (pan[r] === -1) pan[r] = p; else if (pan[r] !== p) pan[r] = -2; }
  for (let v = 0; v < nv; v++) { const r = remap[v]; if (owner[r] === -2 || (lockPanels && pan[r] === -2)) lock[v] = 1; else if (permissive && grp[r] === -2) lock[v] = 2; } // 2 = seam between slots: may move along the seam, never across it
  const parts = BUCKETS.map((_, b) => { const l = []; for (let f = 0; f < nf; f++) if (bucket[f] === b) l.push(V.idx[f * 3], V.idx[f * 3 + 1], V.idx[f * 3 + 2]); return new Uint32Array(l); });
  const flags = ['ErrorAbsolute', 'Prune', 'Sparse', ...(permissive ? ['Permissive'] : [])];
  const run = (E) => { const out = []; let n = 0; parts.forEach((ix, b) => { if (!ix.length) return; const nw = normalWeight * (b === BUCKETS.length - 1 ? 1 : 0.5), wt = hasAo ? [nw, nw, nw, aoWeight] : [nw, nw, nw], [r] = MeshoptSimplifier.simplifyWithAttributes(ix, V.pos, 3, attr, w, wt, lock, 0, E * BUCKETS[b], flags); out.push(r); n += r.length; }); const idx = new Uint32Array(n); let o = 0; for (const r of out) { idx.set(r, o); o += r.length; } return idx; };
  if (minError) { const idx = run(minError); if (idx.length / 3 <= target) return { idx, error: minError }; }
  let lo = Math.max(minError, 2e-5), hi = maxError, best = null, bestE = hi; for (let i = 0; i < 11; i++) { const E = Math.sqrt(lo * hi), idx = run(E); if (idx.length / 3 > target) lo = E; else { hi = E; best = idx; bestE = E; } if (best && best.length / 3 > target * 0.97) break; }
  if (!best) { best = run(maxError); bestE = maxError; } return { idx: best, error: bestE };
}

/** Joins two vertex sets. */
export function joinV(a, b) { const na = a.group.length, cat = (x, y) => { const o = new x.constructor(x.length + y.length); o.set(x); o.set(y, x.length); return o; }, o = {}; for (const [k, w] of [['pos', 3], ['nrm', 3], ['uv', 2], ['group', 1], ['prot', 1], ['tag', 1], ['ao', 1], ['open', 1]]) o[k] = cat(a[k] ?? new Float32Array(na * w), b[k] ?? new Float32Array(b.group.length * w)); o.idx = new Uint32Array(a.idx.length + b.idx.length); o.idx.set(a.idx); for (let i = 0; i < b.idx.length; i++) o.idx[a.idx.length + i] = b.idx[i] + na; return o; }

/** Splits a vertex set into nodes per group, ready for the GLB writer. */
export function toNodes(V, idx = V.idx) {
  const by = new Map(); for (let f = 0; f < idx.length; f += 3) { const g = V.group[idx[f]]; let l = by.get(g); if (!l) by.set(g, l = []); l.push(idx[f], idx[f + 1], idx[f + 2]); } const out = [];
  for (const [g, l] of [...by].sort((a, b) => a[0] - b[0])) { const map = new Map(), ix = new Uint32Array(l.length); l.forEach((v, i) => { let n = map.get(v); if (n === undefined) map.set(v, n = map.size); ix[i] = n; }); const vs = [...map.keys()], pick = (a, w) => { const o = new Float32Array(vs.length * w); vs.forEach((v, i) => { for (let k = 0; k < w; k++) o[i * w + k] = a[v * w + k]; }); return o; }; out.push({ name: groupName(g), slot: SLOT_NAMES[g >> 5], pos: pick(V.pos, 3), nrm: pick(V.nrm, 3), ao: V.ao ? pick(V.ao, 1) : null, uv: UV_SLOTS.has(g >> 5) ? pick(V.uv, 2) : null, idx: ix }); }
  return out;
}
export const withIdx = (V, idx) => ({ ...V, idx });
