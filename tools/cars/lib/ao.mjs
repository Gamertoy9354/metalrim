// Per-vertex ambient occlusion. Rays start on the faces around a vertex (not at the vertex itself), which is what removes the usual black
// speckles: samples that are buried inside other geometry are recognised (they see back faces at close range) and ignored.
import { basis } from './mesh.mjs';

const RAYS = 96, SETS = 8;
/** Cosine-weighted, well stratified direction sets. */
const DIRS = Array.from({ length: SETS }, (_, s) => { const d = new Float32Array(RAYS * 3); for (let i = 0; i < RAYS; i++) { const u = (i + 0.5) / RAYS, r = Math.sqrt(u), p = (i * 0.61803398875 + s / SETS * 0.61803) * Math.PI * 2; d[i * 3] = r * Math.cos(p); d[i * 3 + 1] = r * Math.sin(p); d[i * 3 + 2] = Math.sqrt(1 - u); } return d; });

/**
 * verts: { pos, nrm, idx } (indexed triangles), bvh: occluders, o: { range: 1.5 m, ground: {half:[x,z]} | null, boost(v) }.
 * Returns { ao:Float32Array, open:Float32Array } - open = share of rays that leave the car, used to find faces nobody can ever see.
 */
export function bakeAO({ pos, nrm, idx }, bvh, { range = 1.5, ground = null, spread = 0.03, smooth = 2, rays = RAYS, reach = 6, only = null } = {}) {
  const nv = pos.length / 3, start = new Uint32Array(nv + 1); for (const i of idx) start[i + 1]++; for (let v = 0; v < nv; v++) start[v + 1] += start[v]; const at = start.slice(), fan = new Uint32Array(idx.length); for (let i = 0; i < idx.length; i++) fan[at[idx[i]]++] = i / 3 | 0;
  const ao = new Float32Array(nv).fill(-1), open = new Float32Array(nv), same = new Map(); // identical position + normal share one result, so seams between slots never show
  for (let v = 0; v < nv; v++) {
    const n = start[v + 1] - start[v]; if (!n || (only && !only(v))) continue; const px = pos[v * 3], py = pos[v * 3 + 1], pz = pos[v * 3 + 2], nx = nrm[v * 3], ny = nrm[v * 3 + 1], nz = nrm[v * 3 + 2]; const key = `${Math.round(px * 4000)},${Math.round(py * 4000)},${Math.round(pz * 4000)},${Math.round(nx * 20)},${Math.round(ny * 20)},${Math.round(nz * 20)}`, old = same.get(key); if (old !== undefined) { ao[v] = ao[old]; open[v] = open[old]; continue; } same.set(key, v);
    const samples = Math.min(n, rays < 48 ? 3 : 6), per = Math.max(8, Math.floor(rays / samples)), stride = Math.max(samples, Math.round(RAYS / rays) * samples), B = basis(nx, ny, nz), D = DIRS[(v * 5) % SETS]; let sum = 0, wsum = 0, op = 0, used = 0;
    for (let s = 0; s < samples; s++) {
      const f = fan[start[v] + ((s * n / samples) | 0)], a = idx[f * 3] * 3, b = idx[f * 3 + 1] * 3, c = idx[f * 3 + 2] * 3; let ox = (pos[a] + pos[b] + pos[c]) / 3 - px, oy = (pos[a + 1] + pos[b + 1] + pos[c + 1]) / 3 - py, oz = (pos[a + 2] + pos[b + 2] + pos[c + 2]) / 3 - pz; const l = Math.hypot(ox, oy, oz) || 1, k = Math.min(0.4, spread / l); ox = px + ox * k; oy = py + oy * k; oz = pz + oz * k;
      const e = 0.0015; ox += nx * e; oy += ny * e; oz += nz * e; let vis = 0, back = 0, esc = 0, cnt = 0;
      for (let r = s; r < RAYS && cnt < per; r += stride, cnt++) {
        const u = D[r * 3], w = D[r * 3 + 1], h = D[r * 3 + 2], dx = B[0] * u + B[3] * w + nx * h, dy = B[1] * u + B[4] * w + ny * h, dz = B[2] * u + B[5] * w + nz * h, t = bvh.closest(ox, oy, oz, dx, dy, dz, reach);
        if (t < 0.03 && bvh.back) back++;
        if (t !== Infinity) { const q = Math.min(1, t / range); vis += q * q * 0.85; }
        else { esc++; if (ground && dy < 0 && (ny > -0.6 || py > 0.45)) { const g = -oy / dy, gx = Math.abs(ox + dx * g) - ground.half[0], gz = Math.abs(oz + dz * g) - ground.half[1], out = Math.max(gx, gz); vis += out < 0 ? 0.12 : 0.12 + 0.58 * Math.min(1, out / 0.7); } else vis += 1; }
      }
      if (back > cnt * 0.55) continue; sum += vis; wsum += cnt; op += esc; used++;
    }
    if (used) { ao[v] = sum / wsum; open[v] = op / wsum; }
  }
  // buried vertices take the value of their visible neighbours, then a light edge-aware blur removes the remaining sampling noise
  const nb = (v, fn) => { for (let i = start[v]; i < start[v + 1]; i++) { const f = fan[i] * 3; for (let k = 0; k < 3; k++) if (idx[f + k] !== v) fn(idx[f + k]); } };
  for (let r = 0; r < 6; r++) { const todo = []; for (let v = 0; v < nv; v++) if (ao[v] < 0 && start[v + 1] > start[v]) { let s = 0, w = 0; nb(v, (q) => { if (ao[q] >= 0) { s += ao[q]; w++; } }); if (w) todo.push([v, s / w]); } if (!todo.length) break; for (const [v, x] of todo) ao[v] = x * 0.8; } for (let v = 0; v < nv; v++) if (ao[v] < 0) ao[v] = only && !only(v) ? 0 : 0.03;
  for (let r = 0; r < smooth; r++) { const next = ao.slice(); for (let v = 0; v < nv; v++) { let s = ao[v] * 2, w = 2; nb(v, (q) => { const d = nrm[v * 3] * nrm[q * 3] + nrm[v * 3 + 1] * nrm[q * 3 + 1] + nrm[v * 3 + 2] * nrm[q * 3 + 2]; if (d < 0.8) return; const L = Math.hypot(pos[v * 3] - pos[q * 3], pos[v * 3 + 1] - pos[q * 3 + 1], pos[v * 3 + 2] - pos[q * 3 + 2]), k = d * 0.05 / (0.05 + L); s += ao[q] * k; w += k; }); next[v] = s / w; } ao.set(next); }
  unify(pos, nrm, ao); return { ao, open };
}
/** Vertices split only by slot or panel must keep identical values after the blur. */
function unify(pos, nrm, ao) { const m = new Map(); for (let v = 0; v < ao.length; v++) { const k = `${Math.round(pos[v * 3] * 4000)},${Math.round(pos[v * 3 + 1] * 4000)},${Math.round(pos[v * 3 + 2] * 4000)},${Math.round(nrm[v * 3] * 20)},${Math.round(nrm[v * 3 + 1] * 20)},${Math.round(nrm[v * 3 + 2] * 20)}`; const e = m.get(k); if (e) { e.s += ao[v]; e.n++; e.l.push(v); } else m.set(k, { s: ao[v], n: 1, l: [v] }); } for (const e of m.values()) if (e.n > 1) for (const v of e.l) ao[v] = e.s / e.n; }
