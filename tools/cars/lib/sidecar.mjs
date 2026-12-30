// Automatic estimates for everything the game attaches to a car: lamps, exhausts, plates, body-kit mounts, cameras, collision box.
// Every value can be overridden in the config ("sidecar": { "eye": [..], "mount": { "wing": { "pos": [..] } } }).
import { BVH } from './bvh.mjs';
import { PANELS } from './format.mjs';
import { SLOT_NAMES } from './mesh.mjs';

const r3 = (v) => (Array.isArray(v) ? v.map(r3) : typeof v === 'number' ? Math.round(v * 1000) / 1000 : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, r3(x)])) : v);
export const round3 = r3;

/** Rays against the outer body. f(face) filters what counts. Distances come back as coordinates, NaN when nothing is there. */
export class Probe {
  constructor(m, filter = () => true) { this.m = m; const ids = []; for (let f = 0; f < m.n; f++) if (filter(SLOT_NAMES[m.slot[f]], PANELS[m.panel[f]], f)) ids.push(f); this.ids = ids; const t = new Uint32Array(ids.length * 3); ids.forEach((f, i) => { t[i * 3] = m.tri[f * 3]; t[i * 3 + 1] = m.tri[f * 3 + 1]; t[i * 3 + 2] = m.tri[f * 3 + 2]; }); this.bvh = new BVH(m.pts, t); const b = m.bounds((f) => filter(SLOT_NAMES[m.slot[f]], PANELS[m.panel[f]], f)); this.min = b.min; this.max = b.max; }
  ray(o, d, max = 20) { const t = this.bvh.closest(o[0], o[1], o[2], d[0] || 1e-7, d[1] || 1e-7, d[2] || 1e-7, max); return t === Infinity ? NaN : t; }
  top(x, z, from = 6) { return from - this.ray([x, from, z], [0, -1, 0]); }
  bottom(x, z) { return -2 + this.ray([x, -2, z], [0, 1, 0]); }
  side(y, z, s = 1) { return 4 - this.ray([4 * s, y, z], [-s, 0, 0]); }
  front(x, y) { return 6 - this.ray([x, y, 6], [0, 0, -1]); }
  rear(x, y) { return -6 + this.ray([x, y, -6], [0, 0, 1]); }
  /** Slope of the top surface along z (rad, positive = rising towards the front). */
  pitch(x, z, d = 0.06) { const a = this.top(x, z + d), b = this.top(x, z - d); return Math.atan2(a - b, 2 * d) || 0; }
}
const ok = Number.isFinite, med = (l) => { const s = l.filter(ok).sort((a, b) => a - b); return s.length ? s[s.length >> 1] : NaN; };

/** Area-weighted centre of faces of one slot on one side. */
function lampCentre(m, slot, test) { const { A } = m.faceGeo(), c = [0, 0, 0], q = [0, 0, 0]; let a = 0; for (let f = 0; f < m.n; f++) { if (SLOT_NAMES[m.slot[f]] !== slot) continue; m.centre(f, c); if (!test(c)) continue; for (let k = 0; k < 3; k++) q[k] += c[k] * A[f]; a += A[f]; } return a > 1e-5 ? q.map((v) => v / a) : null; }

export function measureArch(m, hub, r) {
  const bins = new Float64Array(24).fill(9), sg = Math.sign(hub.c[0]), out = hub.c[0] * sg + (hub.w || 0.2) / 2; for (let f = 0; f < m.n; f++) { const s = SLOT_NAMES[m.slot[f]]; if (s !== 'paint' && s !== 'paint2' && s !== 'trim' && s !== 'carbon') continue; for (let k = 0; k < 3; k++) { const p = m.tri[f * 3 + k] * 3, x = m.pts[p] * sg, y = m.pts[p + 1] - hub.c[1], z = m.pts[p + 2] - hub.c[2]; if (x < out - 0.1 || x > out + 0.25 || y < 0.02) continue; const d = Math.hypot(y, z); if (d < r * 1.005 || d > r * 1.7) continue; const b = Math.min(23, (Math.atan2(y, z) / Math.PI * 24) | 0); if (d < bins[b]) bins[b] = d; } }
  const v = med([...bins.slice(4, 20)].filter((d) => d < 9)); return ok(v) ? v : r * 1.12;
}

/**
 * m: full-detail car-space mesh (body only, no wheels), hubs, wheel: { radiusF, radiusR, widthF, widthR, rimRadius }, plates, cabin (from structure), cfg.
 */
export function makeSidecar(cfg, m, hubs, wheel, plates, cabin, info) {
  const isBody = (s, p) => p !== 'wing' && !p.startsWith('mirror') && s !== 'interior' && s !== 'plate', body = new Probe(m, isBody), solid = new Probe(m, (s, p) => isBody(s, p) && s !== 'glass' && s !== 'under' && s !== 'metal'), all = new Probe(m), notes = [];
  const wmin = [...all.min], wmax = [...all.max]; hubs.forEach((h, i) => { const R = i < 2 ? wheel.radiusF : wheel.radiusR, W = (i < 2 ? wheel.widthF : wheel.widthR) / 2; wmin[0] = Math.min(wmin[0], h.c[0] - W); wmax[0] = Math.max(wmax[0], h.c[0] + W); wmin[1] = Math.min(wmin[1], h.c[1] - R); });
  const out = { id: cfg.id, bounds: { min: wmin, max: wmax }, wheels: hubs.map((h) => h.c), wheel };
  const aF = measureArch(m, hubs[0], wheel.radiusF), aR = measureArch(m, hubs[2], wheel.radiusR); out.arch = { radiusF: aF, radiusR: aR, gap: Math.max(0, Math.min(aF - wheel.radiusF, aR - wheel.radiusR)) };
  const zF = body.max[2], zR = body.min[2], halfW = Math.max(...[-0.5, 0, 0.5].map((z) => solid.side(0.6, z)).filter(ok), 0.7);
  // lamps: centre of the emitting area, pushed to the outer surface (lens included)
  const lamp = (slot, front, fb) => [1, -1].map((s) => { const c = lampCentre(m, slot, (q) => q[0] * s > 0.12 && (front ? q[2] > 0 : q[2] < 0)); if (!c) { notes.push(`${slot} ${front ? 'front' : 'rear'} ${s > 0 ? 'left' : 'right'}: no geometry, position guessed`); return fb(s); } const z = front ? all.front(c[0], c[1]) : all.rear(c[0], c[1]); return [c[0], c[1], ok(z) ? z + (front ? 0.01 : -0.01) : c[2]]; });
  const surf = (x, y, front) => { const z = front ? body.front(x, y) : body.rear(x, y); return [x, y, ok(z) ? z : front ? zF : zR]; };
  out.head = lamp('lampHead', true, (s) => surf(s * halfW * 0.72, 0.66, true)); out.tail = lamp('lampTail', false, (s) => surf(s * halfW * 0.72, 0.78, false));
  out.ind = { F: lamp('lampInd', true, (s) => surf(out.head[0][0] * s * 1.08, out.head[0][1] - 0.06, true)), R: lamp('lampInd', false, (s) => surf(out.tail[0][0] * s * 1.05, out.tail[0][1] - 0.05, false)) };
  out.exhaust = info.exhaust?.length ? info.exhaust : [surf(halfW * 0.55, 0.3, false)]; if (!info.exhaust?.length) notes.push('exhaust: no pipe found, position guessed');
  out.plateF = plates.F; out.plateR = plates.R;
  // mounts
  const mt = out.mount = {}, deck = new Probe(m, (s, p) => isBody(s, p) && s !== 'glass' && s !== 'trim' && s !== 'under' && s !== 'metal'); { let best = null; const y0 = Math.max(...Array.from({ length: 14 }, (_, i) => deck.top(0, zR + 0.03 + i * 0.03)).filter(ok), 0.6); for (let z = zR + 0.015; z < zR + 0.7; z += 0.01) { const y = deck.top(0, z); if (ok(y) && y > y0 - 0.09 && Math.abs(deck.pitch(0, z + 0.05, 0.04)) < 0.6) { best = z + 0.055; break; } } best ??= zR + 0.12; const y = deck.top(0, best); let w = 0; for (let x = 0.1; x < 1.1; x += 0.02) { const t = deck.top(x, best); if (ok(t) && t > y - 0.09) w = x; else break; } mt.wing = { pos: [0, ok(y) ? y : 0.9, best], width: Math.max(1, w * 1.9), pitch: -deck.pitch(0, best, 0.05) }; }
  const hoodFaces = panelBounds(m, 'hood', ['paint', 'paint2', 'carbon']); if (hoodFaces) { const { min, max } = hoodFaces, zc = (min[2] + max[2]) / 2, a = deck.top(0, zc + 0.2), b = deck.top(0, zc - 0.2); mt.hood = { pos: [0, deck.top(0, zc), zc], size: [(max[0] - min[0]) * 0.86, (max[2] - min[2]) * 0.86], pitch: Math.atan2(a - b, 0.4) || 0 }; } else { const zc = hubs[0].c[2]; mt.hood = { pos: [0, deck.top(0, zc), zc], size: [halfW * 1.3, 0.9], pitch: deck.pitch(0, zc, 0.2) }; notes.push('hood mount guessed (no hood panel)'); }
  { let y = -1; for (let z = zR; z < zF; z += 0.04) { const t = deck.top(0, z); if (ok(t) && t > y) y = t; } let z0 = 9, z1 = -9; for (let z = zR; z < zF; z += 0.02) { const t = deck.top(0.12, z); if (ok(t) && t > y - 0.05) { z0 = Math.min(z0, z); z1 = Math.max(z1, z); } } const zc = (z0 + z1) / 2; let w = 0; for (let x = 0; x < 1; x += 0.02) { const t = deck.top(x, zc); if (ok(t) && t > y - 0.09) w = x; else break; } mt.roof = { pos: [0, deck.top(0, zc), zc], size: [w * 2, z1 - z0] }; out._roofY = y; }
  { let y = 9, z = zF; for (let h = 0.06; h < 0.6; h += 0.01) { const t = body.front(0, h); if (ok(t) && t > zF - 0.45) { y = h; z = t; break; } } const w = Math.min(halfW * 2, sideAt(body, y + 0.04, zF - 0.35) * 2 || halfW * 1.9), edge = body.front(w * 0.42, y + 0.02); mt.splitter = { pos: [0, y, z], width: w, sweep: ok(edge) ? Math.max(0, z - edge) : 0.12 }; }
  { const z1 = hubs[0].c[2] - aF - 0.02, z0 = hubs[2].c[2] + aR + 0.02; let y = 9; for (const z of [z0 + 0.1, (z0 + z1) / 2, z1 - 0.1]) { for (let h = 0.04; h < 0.6; h += 0.01) { const t = solid.side(h, z); if (ok(t) && t > halfW - 0.22) { y = Math.min(y, h); break; } } } const x = med([z0 + 0.15, (z0 + z1) / 2, z1 - 0.15].map((z) => solid.side(y + 0.03, z))); mt.skirt = { x: ok(x) ? x : halfW, y: y < 9 ? y : 0.2, z0, z1 }; }
  { let y = 9, z = zR; for (let h = 0.06; h < 0.7; h += 0.01) { const t = solid.rear(0.05, h); if (ok(t) && t < zR + 0.5) { y = h; z = t; break; } } mt.diffuser = { pos: [0, y < 9 ? y : 0.3, z], width: Math.min(1.25, halfW * 1.45) }; }
  out.eye = cabin.eye; { const z = cabin.wsBase[2] + 0.28, y = deck.top(0, z); out.hoodCam = [0, (ok(y) ? y : 0.9) + 0.2, z]; } out.bumperCam = [0, Math.max(0.42, Math.min(0.62, out.head[0][1] - 0.08)), zF + 0.06];
  { const lo = Math.max(0.18, all.min[1]), hi = out._roofY - 0.03; delete out._roofY; const hx = halfW - 0.02, hz = (zF - zR) / 2 - 0.02; out.box = { half: [hx, (hi - lo) / 2, hz], centre: [0, (hi + lo) / 2, (zF + zR) / 2] }; }
  return { side: r3(merge(out, cfg.sidecar ?? {})), notes };
}
const sideAt = (p, y, z) => { const s = p.side(y, z); return ok(s) ? s : NaN; };
export function panelBounds(m, panel, slots) { const min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9]; let n = 0; for (let f = 0; f < m.n; f++) { if (PANELS[m.panel[f]] !== panel || (slots && !slots.includes(SLOT_NAMES[m.slot[f]]))) continue; n++; for (let k = 0; k < 3; k++) for (let a = 0; a < 3; a++) { const v = m.pts[m.tri[f * 3 + k] * 3 + a]; if (v < min[a]) min[a] = v; if (v > max[a]) max[a] = v; } } return n ? { min, max, n } : null; }
/** Deep merge for overrides; arrays and numbers replace. */
export function merge(a, b) { if (b === undefined) return a; if (!b || typeof b !== 'object' || Array.isArray(b) || !a || typeof a !== 'object' || Array.isArray(a)) return b; const o = { ...a }; for (const k of Object.keys(b)) o[k] = merge(a[k], b[k]); return o; }
