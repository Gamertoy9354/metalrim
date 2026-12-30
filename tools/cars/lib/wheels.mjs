// Takes the four wheels out of the body, keeps one complete front-left wheel centred on its hub, and adds brakes when the source has none.
import { Mesh, slotId } from './mesh.mjs';
import { Builder } from './parts.mjs';

/** Which wheel (0..3) each component belongs to: everything inside the cylinder of a wheel. Returns Int8Array per component, -1 = body. */
export function wheelMembers(s, hubs, { reach = 1.03, inner = 0.09, outer = 0.05 } = {}) {
  const own = new Int8Array(s.comps.length).fill(-1);
  s.comps.forEach((c, i) => {
    for (let h = 0; h < 4; h++) {
      const { c: H, r, w } = hubs[h], half = (w || r * 0.7) / 2, sg = Math.sign(H[0]) || 1; if (Math.hypot(c.centre[1] - H[1], c.centre[2] - H[2]) > r) continue; const a = (c.min[0] - H[0]) * sg, b = (c.max[0] - H[0]) * sg; if (Math.min(a, b) < -half - inner || Math.max(a, b) > half + outer) continue;
      let R = 0; for (const f of c.list) { for (let k = 0; k < 3; k++) { const o = s.idx[f * 3 + k] * 3, d = Math.hypot(s.pos[o + 1] - H[1], s.pos[o + 2] - H[2]); if (d > R) R = d; } if (R > r * reach) break; } if (R <= r * reach) { own[i] = h; break; }
    }
  }); return own;
}

/** Automatic part names for the components of one wheel. */
export function classifyWheel(s, comps, hub) {
  const out = new Map(), R = hub.r, info = comps.map((c) => { let hi = 0, lo = 1e9; for (const f of c.list) for (let k = 0; k < 3; k++) { const o = s.idx[f * 3 + k] * 3, d = Math.hypot(s.pos[o + 1] - hub.c[1], s.pos[o + 2] - hub.c[2]); if (d > hi) hi = d; if (d < lo) lo = d; } const off = Math.hypot(c.centre[1] - hub.c[1], c.centre[2] - hub.c[2]), m = s.materials[s.parts[c.part].mat], p = s.parts[c.part]; return { c, hi, lo, off, t: c.max[0] - c.min[0], label: `${m.name} ${p.node}`.toLowerCase(), m }; });
  const rubber = info.filter((i) => i.hi > R * 0.965), rubberMat = new Set(rubber.map((i) => i.m)); const rimR = Math.max(0, ...info.filter((i) => !rubber.includes(i) && i.off < R * 0.1).map((i) => i.hi)) || R * 0.72;
  for (const i of info) {
    let slot = 'wheelRim';
    if (/caliper/.test(i.label)) slot = 'wheelCaliper'; else if (/tire|tyre|rubber/.test(i.label) && i.hi > rimR * 0.98) slot = 'wheelTyre'; else if (rubber.includes(i)) slot = 'wheelTyre'; else if (rubberMat.has(i.m) && i.lo > rimR * 0.9) slot = 'wheelTyre';
    else if (/rotor|brake.?dis[ck]/.test(i.label)) slot = 'wheelDisc'; else if (i.off < R * 0.06 && i.t < 0.045 && i.hi < rimR * 0.95 && i.hi > rimR * 0.5 && i.lo < rimR * 0.45) slot = 'wheelDisc'; else if (i.off > R * 0.22 && i.hi < rimR && i.lo > rimR * 0.25 && i.c.max[1] - i.c.min[1] > R * 0.18) slot = 'wheelCaliper';
    out.set(i.c.index, slot);
  } return { slots: out, rimRadius: rimR };
}

/** Cuts one wheel out of a car-space mesh, hub at the origin, outer face towards +X. mirror: take it from the right side. */
export function centreWheel(m, hub, mirror) { const o = m.clone(); for (let p = 0; p < o.np; p++) { o.pts[p * 3] = (o.pts[p * 3] - hub.c[0]) * (mirror ? -1 : 1); o.pts[p * 3 + 1] -= hub.c[1]; o.pts[p * 3 + 2] -= hub.c[2]; } o.panel.fill(0); if (mirror) { for (let i = 0; i < o.N.length; i += 3) o.N[i] *= -1; for (let f = 0; f < o.n; f++) o.flipFace(f); } return o; }

/**
 * Ventilated, slotted brake disc with hat plus a six-piston caliper, sized to the rim. x = lateral position of the disc centre (negative = inboard).
 * The caliper sits at the back of the wheel (behind the axle), where most sports cars carry it on the front axle.
 */
export function makeBrakes(rimR, x, { disc = true, caliper = true, scale = 0.84, thickness = 0.03 } = {}) {
  const b = new Builder(), R = rimR * scale, r0 = R * 0.56, hat = R * 0.5, h = thickness / 2;
  if (disc) {
    b.use('wheelDisc', { crease: 30 }); b.lathe([[x - h, r0], [x - h, R - 0.003], [x - h + 0.003, R], [x - 0.0045, R], [x - 0.0045, R - 0.018], [x + 0.0045, R - 0.018], [x + 0.0045, R], [x + h - 0.003, R], [x + h, R - 0.003], [x + h, r0], [x - h, r0]], 48);
    b.use('wheelDisc', { crease: 35 }); b.lathe([[x - h, r0 + 0.004], [x + h * 0.6, hat], [x + h + 0.028, hat - 0.012], [x + h + 0.034, hat - 0.022], [x + h + 0.034, R * 0.2], [x + h + 0.034, 0]], 32); b.lathe([[x + h + 0.03, R * 0.21], [x + h + 0.05, R * 0.2], [x + h + 0.052, R * 0.17], [x + h + 0.052, 0]], 20);
    b.use('wheelDisc', { crease: 0 }); for (let i = 0; i < 10; i++) { const a = i / 10 * Math.PI * 2, n = 4, P = []; for (let k = 0; k <= n; k++) { const t = k / n, q = a + t * 0.36, rr = r0 + 0.012 + (R - r0 - 0.026) * t; P.push([rr * Math.cos(q), rr * Math.sin(q), -Math.sin(q + 0.5), Math.cos(q + 0.5)]); } const X = x + h + 0.0004; b.begin(); for (let k = 0; k < n; k++) { const e = P[k], f = P[k + 1], w = 0.0016, l = [b.point([X, e[0] - e[2] * w, e[1] - e[3] * w]), b.point([X, e[0] + e[2] * w, e[1] + e[3] * w]), b.point([X, f[0] + f[2] * w, f[1] + f[3] * w]), b.point([X, f[0] - f[2] * w, f[1] - f[3] * w])]; b.quad(...l); } b.end({ dir: [1, 0, 0] }); }
  }
  if (caliper) {
    const arc = 0.62, rI = R * 0.66, rO = Math.min(R + 0.02, rimR * 0.965), n = 10, W = h + 0.03, mid = -Math.PI / 2 + 0.12; b.use('wheelCaliper', { crease: 32 }); // around -Z, slightly raised
    const rings = []; for (let i = 0; i <= n; i++) { const t = i / n * 2 - 1, q = mid + t * arc, e = 1 - 0.34 * Math.max(0, Math.abs(t) - 0.62) / 0.38, ri = rO - (rO - rI) * e, ro = rO - 0.004 * t * t, w = W * (0.9 + 0.1 * e), c = 0.007, sec = [[-w, ri], [-w, ro - c], [-w + c, ro], [w - c, ro], [w, ro - c], [w, ri + c], [w - c * 0.6, ri], [h + 0.004, ri], [h + 0.004, ro - 0.016], [-h - 0.004, ro - 0.016], [-h - 0.004, ri]]; rings.push(sec.map(([a, r]) => [x + a, r * Math.cos(q), r * Math.sin(q)])); } b.loft(rings);
    for (const t of [-0.3, 0, 0.3]) { const q = mid + t * arc * 1.35, r = (rI + rO) / 2, y = r * Math.cos(q), z = r * Math.sin(q), s = (rO - rI) * 0.27; b.at([x + W * 0.985, y, z], [0, 0, 0], (o) => o.lathe([[0, s], [0.0035, s * 0.94], [0.0035, s * 0.55], [0.001, s * 0.5], [0.001, 0]], 14)); }
    b.at([x + W * 0.95, (rO - 0.012) * Math.cos(mid), (rO - 0.012) * Math.sin(mid)], [-(mid), 0, 0], (o) => o.box([0, 0, 0], [0.012, 0.012, 0.1], 0.003)); b.tube([[x - W, rI * Math.cos(mid) + 0.01, rI * Math.sin(mid)], [x - W - 0.02, rI * 0.6 * Math.cos(mid), rI * 0.6 * Math.sin(mid)], [x - W - 0.03, 0, 0]], 0.006, 6);
  } return b.mesh();
}

/** Very light wheel for LOD2: lathed tyre, dark dished disc, six bright spokes and a rim lip. farShade() turns depth into the vertex AO that draws the spokes. */
export function farWheel(R, width, rimR, rimX, spokes = 6) {
  const b = new Builder(), h = width / 2; b.use('wheelTyre', { crease: 50 }); b.lathe([[-h, rimR * 0.9], [-h, R * 0.95], [-h * 0.75, R], [h * 0.75, R], [h, R * 0.95], [h, rimR]], 14); b.use('wheelRim', { crease: 50 }); b.lathe([[h, rimR], [h - 0.008, rimR * 0.9]], 14, { facing: { dir: [1, 0, 0] } }); b.lathe([[rimX - 0.06, rimR * 0.92], [rimX - 0.06, 0]], 10, { facing: { dir: [1, 0, 0] } });
  b.use('wheelRim', { crease: 0 }); for (let i = 0; i < spokes; i++) { const a = i / spokes * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), p = (r, w, x) => b.point([x, r * c - w * s, r * s + w * c]), w0 = rimR * 0.13, w1 = rimR * 0.085; b.begin(); b.quad(p(0, w0, rimX - 0.02), p(0, -w0, rimX - 0.02), p(rimR * 0.94, -w1, rimX - 0.012), p(rimR * 0.94, w1, rimX - 0.012)); b.end({ dir: [1, 0, 0] }); } return b.mesh();
}
export const farShade = (V, rimX) => Float32Array.from({ length: V.group.length }, (_, v) => (V.nrm[v * 3] < -0.5 ? 0.25 : V.pos[v * 3] < rimX - 0.05 && Math.hypot(V.pos[v * 3 + 1], V.pos[v * 3 + 2]) < 0.9 * V.pos.reduce((t, x, i) => (i % 3 === 1 ? Math.max(t, x) : t), 0) && V.nrm[v * 3] > 0.5 ? 0.1 : 1));
/** Dark half discs behind the wheels for LOD2, where the real wheel wells are gone. */
export function farWells(hubs, wheel, arch) { const b = new Builder(); b.use('trim', { crease: 0 }); hubs.forEach((h, i) => { const s = Math.sign(h.c[0]), x = h.c[0] - s * ((i < 2 ? wheel.widthF : wheel.widthR) / 2 + 0.02), R = (i < 2 ? arch.radiusF : arch.radiusR) + 0.1; b.begin(); const c = b.point([x, h.c[1] * 0.8, h.c[2]]), l = Array.from({ length: 8 }, (_, k) => b.point([x, h.c[1] * 0.8 + R * Math.sin(k / 7 * Math.PI) * 0.98, h.c[2] + R * Math.cos(k / 7 * Math.PI)])); for (let k = 0; k < 7; k++) b.tri(c, l[k], l[k + 1]); b.end({ dir: [s, 0, 0] }); }); return b.mesh(); }
export { Mesh, slotId };
