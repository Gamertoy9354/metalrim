// Junctions in plan view: how far each road is cut back, the outline of the shared area, kerb returns, tapers, turning circles, roundabouts, ramp noses.
// Arms are sorted counter-clockwise (growing yaw). Seen from the node looking out along an arm, L / R are the distances to its left / right paved edge.
import { clamp } from '../../core/math.ts';
import type { RoadClass, RoadProfile } from '../../core/contracts/world.ts';
import { nearest, offsetAt, poseAt, type Pose } from './geom.ts';
import { profileOf, type Join, type Net, type PNode, type RPath } from './net.ts';

export interface Arm { p: RPath; s: number; dir: 1 | -1; prof: RoadProfile; L: number; R: number; room: number; ang: number; trim: number }
export type Control = 'none' | 'signal' | 'stop' | 'merge' | 'roundabout';
/** Paved wedge that belongs to no road strip: the gore between two carriageways, or the taper where an extra lane begins or ends. */
export interface Apron { kind: 'gore' | 'taper'; poly: number[]; x: number; z: number; yaw: number; w: number } // x, z, yaw, w: blunt end of a gore (crash cushion), facing the traffic
export interface Opening { p: RPath; side: 1 | -1; s0: number; s1: number }                    // stretch of a road edge without kerb, line and barrier because more pavement follows
export interface Junction { node: PNode; arms: Arm[]; poly: number[]; corners: number[][]; control: Control; aprons: Apron[]; openings: Opening[]; split: boolean; island: number }

/** Position on an arm, t metres away from the node, direction pointing outwards. off = metres to the left of that direction. */
export function onArm(a: Arm, t: number, off = 0, o: Pose = { x: 0, z: 0, dx: 0, dz: 0 }): Pose { poseAt(a.p.line, a.s + a.dir * t, o); if (a.dir < 0) { o.dx = -o.dx; o.dz = -o.dz; } o.x += o.dz * off; o.z -= o.dx * off; return o; }
export function makeArm(p: RPath, s: number, dir: 1 | -1, room: number): Arm {
  const prof = profileOf(p, clamp(s + dir * 1.5, 0.01, p.line.len - 0.01)), a: Arm = { p, s, dir, prof, L: dir > 0 ? prof.wL : prof.wR, R: dir > 0 ? prof.wR : prof.wL, room, ang: 0, trim: 0 }, c = onArm(a, 0), q = onArm(a, Math.min(16, room * 0.6)); a.ang = Math.atan2(q.x - c.x, q.z - c.z); return a;
}

const RADIUS: Record<RoadClass, number> = { highway: 12, ramp: 12, avenue: 8, street: 5.5, lane: 3, suburb: 6.5, country: 11, mountain: 9, dirt: 8, track: 9, runway: 16, pier: 5 };
/** Kerb radius between two roads: small lanes decide in town, trucks decide in the harbour. */
function kerbRadius(a: RoadProfile, b: RoadProfile): number { const r = Math.min(RADIUS[a.cls], RADIUS[b.cls]) + (a.cls === 'avenue' && b.cls === 'avenue' ? 1.5 : 0); return a.layer === 'concrete_slabs' && b.layer === 'concrete_slabs' && a.cls !== 'lane' && b.cls !== 'lane' ? r + 4 : r; }

const wrap = (a: number): number => { a %= 2 * Math.PI; return a < 0 ? a + 2 * Math.PI : a; };
/** Meeting point of the left edge of arm a and the right edge of the next arm b, as distances along both, by Newton steps on the real (curved) edges. */
function meet(a: Arm, b: Arm): { t: number; u: number; th: number } | null {
  let t = 10, u = 10; const A: Pose = { x: 0, z: 0, dx: 0, dz: 0 }, B: Pose = { x: 0, z: 0, dx: 0, dz: 0 }; let th = 0;
  for (let k = 0; k < 7; k++) { onArm(a, t, a.L, A); onArm(b, u, -b.R, B); const den = A.dx * B.dz - A.dz * B.dx; th = wrap(Math.atan2(A.dz * B.dx - A.dx * B.dz, A.dx * B.dx + A.dz * B.dz)); if (Math.abs(den) < 0.12) return null; const ex = B.x - A.x, ez = B.z - A.z, dt = (ex * B.dz - ez * B.dx) / den, du = (ex * A.dz - ez * A.dx) / den; t = clamp(t + dt, -45, Math.min(90, a.room)); u = clamp(u + du, -45, Math.min(90, b.room)); if (Math.abs(dt) + Math.abs(du) < 0.01) break; }
  return { t, u, th };
}
/** Curve from P (heading t0) to Q (heading t1): straight, arc of radius r (or the largest that fits), straight. */
function returnCurve(P: Pose, Q: Pose, r: number): number[] {
  const den = P.dx * Q.dz - P.dz * Q.dx, ex = Q.x - P.x, ez = Q.z - P.z, out: number[] = [P.x, P.z];
  const a = Math.abs(den) > 0.05 ? (ex * Q.dz - ez * Q.dx) / den : -1, b = Math.abs(den) > 0.05 ? -(ex * P.dz - ez * P.dx) / den : -1; // P + a*tP = Q - b*tQ
  if (a > 0.05 && b > 0.05) {
    const turn = Math.atan2(P.dz * Q.dx - P.dx * Q.dz, P.dx * Q.dx + P.dz * Q.dz), tan = Math.tan(Math.abs(turn) / 2), T = Math.min(a, b, r * tan), R = T / Math.max(1e-6, tan), cx = P.x + P.dx * a, cz = P.z + P.dz * a, sx = cx - P.dx * T, sz = cz - P.dz * T, side = Math.sign(turn), ox = sx + P.dz * side * R, oz = sz - P.dx * side * R, m = Math.max(2, Math.ceil(Math.abs(turn) / 0.2), Math.ceil((Math.abs(turn) * R) / 2.2)); // side + = left
    if (a - T > 0.3) out.push(sx, sz); for (let k = 1; k <= m; k++) { const g = (turn * k) / m, c = Math.cos(g), s = Math.sin(g), qx = sx - ox, qz = sz - oz; out.push(ox + qx * c + qz * s, oz - qx * s + qz * c); } if (b - T > 0.3) out.push(Q.x, Q.z); else { out[out.length - 2] = Q.x; out[out.length - 1] = Q.z; } return out;
  }
  const L = Math.hypot(ex, ez), m = Math.max(2, Math.ceil(L / 4)); for (let k = 1; k <= m; k++) { const t = k / m, t2 = t * t, t3 = t2 * t, h0 = 2 * t3 - 3 * t2 + 1, h1 = t3 - 2 * t2 + t, h2 = -2 * t3 + 3 * t2, h3 = t3 - t2; out.push(h0 * P.x + h1 * P.dx * L + h2 * Q.x + h3 * Q.dx * L, h0 * P.z + h1 * P.dz * L + h2 * Q.z + h3 * Q.dz * L); } return out;
}
const flipped = (p: Pose): Pose => ({ x: p.x, z: p.z, dx: -p.dx, dz: -p.dz });

/** Outline of a junction from its arms. Fills in trims, polygon and corners. */
export function shapeJunction(j: Junction): void {
  const A = j.arms, n = A.length; j.poly = []; j.corners = []; if (!n) return; const N = j.node;
  if (n === 1) { if (N.kind === 'bulb' && N.r > 0) circleEnd(j); return; }
  if (N.kind === 'round') { roundabout(j); return; }
  const isTaper = n === 2 && Math.abs(wrap(A[1].ang - A[0].ang) - Math.PI) < 0.32;
  if (isTaper) {
    const a = A[0], b = A[1], d = Math.max(Math.abs(a.L - b.R), Math.abs(a.R - b.L)); if (d < 0.06) return; const fast = a.prof.cls === 'highway' || b.prof.cls === 'highway', half = clamp((d * (fast ? 16 : 5)) / 2, fast ? 12 : 3, fast ? 34 : 12); a.trim = Math.min(half, a.room * 0.4); b.trim = Math.min(half, b.room * 0.4);
  } else {
    const want = new Float64Array(n).fill(j.split ? 13 : 2.5);
    for (let k = 0; k < n; k++) {
      const a = A[k], b = A[(k + 1) % n], th = wrap(b.ang - a.ang) || 2 * Math.PI; if (j.split && (th < 0.5 || Math.abs(th - Math.PI) < 0.5)) continue; if (Math.abs(th - Math.PI) < 0.24) continue;
      const m = meet(a, b); if (!m) continue; const r = th > Math.PI ? 3.5 : kerbRadius(a.prof, b.prof) * (th < 1 ? 0.75 : th > 2 ? 1.5 : 1), T = r / Math.max(0.2, Math.abs(Math.tan(m.th / 2))); want[k] = Math.max(want[k], m.t + T); want[(k + 1) % n] = Math.max(want[(k + 1) % n], m.u + T);
    }
    for (let k = 0; k < n; k++) A[k].trim = Math.ceil(clamp(want[k] + 0.4, 2, Math.max(2, A[k].room * 0.5 - 1)) * 4) / 4;
  }
  for (let k = 0; k < n; k++) {
    const a = A[k], b = A[(k + 1) % n], P = flipped(onArm(a, a.trim, a.L)), Q = onArm(b, b.trim, -b.R), R0 = onArm(a, a.trim, -a.R), th = wrap(b.ang - a.ang) || 2 * Math.PI, r = th > Math.PI + 0.24 ? 3.5 : kerbRadius(a.prof, b.prof) * (th > 2 ? 1.5 : 1);
    const c = j.split && th < 0.5 ? [P.x, P.z, Q.x, Q.z] : returnCurve(P, Q, r); j.corners.push(c); j.poly.push(R0.x, R0.z, ...c.slice(0, c.length - 2)); // the next arm adds the corner's last point
  }
}
/** Turning circle at the end of a road. */
function circleEnd(j: Junction): void {
  const a = j.arms[0], w = Math.max(a.L, a.R), r = Math.max(j.node.r, w + 2.5), f = 7, t = Math.sqrt((r + f) ** 2 - (w + f) ** 2); a.trim = Math.min(Math.ceil(t * 4) / 4, a.room * 0.6); const c = arcs(a, a, r, f, j.node); j.corners = [c]; const R0 = onArm(a, a.trim, -a.R); j.poly = [R0.x, R0.z, ...c.slice(0, c.length - 2)];
}
/** Edge line that leaves arm a on its left side, joins the circle of radius r, follows it counter-clockwise and leaves it into arm b. */
function arcs(a: Arm, b: Arm, r: number, f: number, N: PNode): number[] {
  const P = onArm(a, a.trim, a.L), Q = onArm(b, b.trim, -b.R), out = [P.x, P.z], touch = (w: number): number => Math.asin(clamp((w + f) / (r + f), 0, 1)); // angle between the arm and the point where its kerb return touches the circle
  const y0 = Math.atan2(P.x - N.x, P.z - N.z) - Math.asin(clamp(a.L / Math.hypot(P.x - N.x, P.z - N.z), -1, 1)), y1 = Math.atan2(Q.x - N.x, Q.z - N.z) + Math.asin(clamp(b.R / Math.hypot(Q.x - N.x, Q.z - N.z), -1, 1)), g0 = y0 + touch(a.L), span = wrap(y1 - touch(b.R) - g0), at = (g: number, q = r): [number, number] => [N.x + Math.sin(g) * q, N.z + Math.cos(g) * q];
  const fillet = (yaw: number, w: number, side: 1 | -1): number[] => { const t = Math.sqrt((r + f) ** 2 - (w + f) ** 2), dx = Math.sin(yaw), dz = Math.cos(yaw), ox = N.x + dx * t + dz * side * (w + f), oz = N.z + dz * t - dx * side * (w + f), pts: number[] = [], a0 = Math.atan2(-dz * side, dx * side), v = at(yaw + side * touch(w)), a1 = Math.atan2(v[0] - ox, v[1] - oz); let d = a1 - a0; d = Math.atan2(Math.sin(d), Math.cos(d)); for (let k = 0; k <= 5; k++) { const g = a0 + (d * k) / 5; pts.push(ox + Math.sin(g) * f, oz + Math.cos(g) * f); } return pts; };
  out.push(...fillet(y0, a.L, 1)); const m = Math.max(2, Math.ceil((span * r) / 2.6)); for (let k = 1; k < m; k++) out.push(...at(g0 + (span * k) / m)); const e = fillet(y1, b.R, -1); for (let k = e.length - 2; k >= 0; k -= 2) out.push(e[k], e[k + 1]); out.push(Q.x, Q.z); return clean(out);
}
function clean(p: number[]): number[] { const o = [p[0], p[1]]; for (let i = 2; i < p.length; i += 2) if (Math.hypot(p[i] - o[o.length - 2], p[i + 1] - o[o.length - 1]) > 0.12) o.push(p[i], p[i + 1]); else if (i === p.length - 2 && o.length > 2) { o[o.length - 2] = p[i]; o[o.length - 1] = p[i + 1]; } return o; }
function roundabout(j: Junction): void {
  const A = j.arms, n = A.length, r = j.node.r, lanes = A.some((a) => a.prof.lanesF + a.prof.lanesB > 2) ? 2 : 1, f = lanes > 1 ? 16 : 11; j.island = r - (lanes > 1 ? 10.5 : 7.2);
  for (const a of A) { const w = Math.max(a.L, a.R); a.trim = Math.min(Math.ceil((Math.sqrt((r + f) ** 2 - (w + f) ** 2) + 0.5) * 4) / 4, a.room * 0.5); }
  for (let k = 0; k < n; k++) {
    const a = A[k], b = A[(k + 1) % n], gap = wrap(b.ang - a.ang), need = Math.asin(clamp((a.L + f) / (r + f), 0, 1)) + Math.asin(clamp((b.R + f) / (r + f), 0, 1)), R0 = onArm(a, a.trim, -a.R), c = gap > need + 0.03 ? arcs(a, b, r, f, j.node) : returnCurve(flipped(onArm(a, a.trim, a.L)), onArm(b, b.trim, -b.R), f);
    j.corners.push(c); j.poly.push(R0.x, R0.z, ...c.slice(0, c.length - 2));
  }
}

/* ------------------------------------------------ ramps beside a road ------------------------------------------------ */
const NOSE = 2.3;                                          // width of the paved wedge where the two barriers start
export interface MergeZone { p: RPath; end: 0 | 1; j: Join; lane: number; lock: number; side: 1 | -1; gap(t: number): number }
/** How a ramp lies beside its road: for \`lane\` metres it is an extra lane, up to \`lock\` it stays in the same plane. t = metres from the merge node along the ramp. */
export function mergeZone(p: RPath, end: 0 | 1, j: Join): MergeZone {
  const side = (j.off > 0 ? 1 : -1) as 1 | -1, q: Pose = { x: 0, z: 0, dx: 0, dz: 0 }, gap = (t: number): number => { poseAt(p.line, end ? p.line.len - t : t, q); const h = nearest(j.on.line, q.x, q.z, j.on.line.closed ? -Infinity : j.s - t * 1.4 - 30, j.on.line.closed ? Infinity : j.s + t * 1.4 + 30), pr = profileOf(j.on, h.s), rp = profileOf(p, end ? p.line.len - 1 : 1), same = q.dx * poseAt(j.on.line, h.s).dx + q.dz * poseAt(j.on.line, h.s).dz > 0; return h.d - (side > 0 ? pr.wL : pr.wR) - (same === side > 0 ? rp.wR : rp.wL); };
  let lock = j.lane; if (j.lane > 1) { const max = Math.min(j.lane + 130, p.line.len * 0.6); while (lock < max && gap(lock) < NOSE) lock += 2; if (gap(Math.min(j.lane + 60, max)) < 0.4) lock = j.lane; }
  return { p, end, j, lane: j.lane, lock, side, gap };
}
/** Gore, taper and openings of one ramp end. */
export function shapeMerge(J: Junction, z: MergeZone): void {
  const { p, end, j, side } = z, on = j.on, rl = p.line, q: Pose = { x: 0, z: 0, dx: 0, dz: 0 }; if (z.lane < 1) return; const rp = profileOf(p, end ? rl.len - 1 : 1), inner = (t: number): [number, number] => { poseAt(rl, end ? rl.len - t : t, q); const o = poseAt(on.line, nearest(on.line, q.x, q.z).s), same = q.dx * o.dx + q.dz * o.dz > 0, off = (same ? -side : side) * ((same ? -side : side) > 0 ? rp.wL : rp.wR); return [q.x + q.dz * off, q.z - q.dx * off]; };
  const mainEdge = (x: number, zz: number): [number, number, number] => { const h = nearest(on.line, x, zz), pr = profileOf(on, h.s), o = offsetAt(on.line, h.s, side * (side > 0 ? pr.wL : pr.wR)); return [o[0], o[1], h.s]; };
  const along = (end ? -1 : 1) * j.dir as 1 | -1; // direction on the main road in which the ramp runs away from its merge node
  let sNose = j.s + along * z.lane;
  if (z.lock > z.lane + 3) { // gore wedge
    const a: number[] = [], b: number[] = []; for (let t = z.lane - 1; ; t += 4) { const u = Math.min(t, z.lock), v = inner(u), m = mainEdge(v[0], v[1]); a.push(m[0], m[1]); b.push(v[0], v[1]); sNose = m[2]; if (u === z.lock) break; }
    const k = a.length, mx = (a[k - 2] + b[k - 2]) / 2, mz = (a[k - 1] + b[k - 1]) / 2, dx = a[k - 2] + b[k - 2] - a[k - 4] - b[k - 4], dz = a[k - 1] + b[k - 1] - a[k - 3] - b[k - 3], ring: number[] = [...a]; for (let i = b.length - 2; i >= 0; i -= 2) ring.push(b[i], b[i + 1]); let area = 0; for (let i = 0, h = ring.length - 2; i < ring.length; h = i, i += 2) area += ring[i] * ring[h + 1] - ring[h] * ring[i + 1]; if (area < 0) { const r2: number[] = []; for (let i = ring.length - 2; i >= 0; i -= 2) r2.push(ring[i], ring[i + 1]); ring.splice(0, ring.length, ...r2); }
    J.aprons.push({ kind: 'gore', poly: ring, x: mx, z: mz, yaw: Math.atan2(-dx, -dz), w: Math.hypot(a[k - 2] - b[k - 2], a[k - 1] - b[k - 1]) });
  }
  // taper beyond the merge node
  const pr = profileOf(on, j.s), w = side > 0 ? pr.wL : pr.wR, full = rp.wL + rp.wR, L = on.express && on.tag === 'main' ? 48 : pr.cls === 'ramp' ? 24 : 26, ring: number[] = [], back = -along; const far = on.line.closed ? j.s + back * L : clamp(j.s + back * L, 0.5, on.line.len - 0.5), M = 6, outer: number[] = [], innerE: number[] = [];
  for (let k = 0; k <= M; k++) { const s = j.s + ((far - j.s) * k) / M, u = k / M, e = offsetAt(on.line, s, side * w), o = offsetAt(on.line, s, side * (w + full * (1 - u * u * (3 - 2 * u)))); innerE.push(e[0], e[1]); outer.push(o[0], o[1]); }
  ring.push(...innerE); for (let i = outer.length - 4; i >= 0; i -= 2) ring.push(outer[i], outer[i + 1]); let area = 0; for (let i = 0, h = ring.length - 2; i < ring.length; h = i, i += 2) area += ring[i] * ring[h + 1] - ring[h] * ring[i + 1]; if (area < 0) { const r2: number[] = []; for (let i = ring.length - 2; i >= 0; i -= 2) r2.push(ring[i], ring[i + 1]); ring.splice(0, ring.length, ...r2); }
  const e = poseAt(on.line, far); J.aprons.push({ kind: 'taper', poly: ring, x: ring[0], z: ring[1], yaw: Math.atan2(e.dx * back, e.dz * back), w: full });
  J.openings.push({ p: on, side, s0: Math.min(far, sNose), s1: Math.max(far, sNose) });
  const same = along * (end ? -1 : 1) > 0, rs = (same ? -side : side) as 1 | -1; J.openings.push(end ? { p, side: rs, s0: rl.len - z.lock, s1: rl.len } : { p, side: rs, s0: 0, s1: z.lock });
}

/* ------------------------------------------------ all junctions of a network ------------------------------------------------ */
export function buildJunctions(net: Net): { list: Junction[]; at: Map<number, Junction>; zones: MergeZone[] } {
  const at = new Map<number, Junction>(), get = (id: number): Junction => { let j = at.get(id); if (!j) at.set(id, (j = { node: net.nodes[id], arms: [], poly: [], corners: [], control: 'none', aprons: [], openings: [], split: false, island: 0 })); return j; }, zones: MergeZone[] = [];
  const joinAt = (p: RPath, s: number): Join | null => (p.a && s < 1 ? p.a : p.b && s > p.line.len - 1 ? p.b : null);
  for (const p of net.paths) { if (p.dead) continue; const c = p.cuts, n = c.length, L = p.line.len; for (let i = 0; i < n; i++) { const j = get(c[i].node); if (p.line.closed) { j.arms.push(makeArm(p, c[i].s, 1, i + 1 < n ? c[i + 1].s - c[i].s : c[0].s + L - c[i].s), makeArm(p, c[i].s, -1, i ? c[i].s - c[i - 1].s : c[0].s + L - c[n - 1].s)); } else { if (i + 1 < n) j.arms.push(makeArm(p, c[i].s, 1, c[i + 1].s - c[i].s)); if (i) j.arms.push(makeArm(p, c[i].s, -1, c[i].s - c[i - 1].s)); } } }
  for (const j of at.values()) {
    const joined = j.arms.filter((a) => joinAt(a.p, a.s)), rest = j.arms.filter((a) => !joinAt(a.p, a.s)); j.arms.sort((a, b) => a.ang - b.ang);
    if (joined.length) { // ramps that touch a road from the side
      j.split = rest.length === 1; for (const a of joined) { const jn = joinAt(a.p, a.s)!, z = mergeZone(a.p, a.dir > 0 ? 0 : 1, jn); zones.push(z); if (!j.split) shapeMerge(j, z); }
      j.control = 'merge'; if (j.split) shapeJunction(j); continue;
    }
    shapeJunction(j); j.control = controlOf(j);
  }
  return { list: [...at.values()].sort((a, b) => a.node.id - b.node.id), at, zones };
}
function controlOf(j: Junction): Control {
  const A = j.arms; if (j.node.kind === 'round') return 'roundabout'; if (A.length < 3) return 'none'; const n = (f: (p: RoadProfile) => boolean): number => A.filter((a) => f(a.prof)).length, ave = n((p) => p.cls === 'avenue'), ramp = n((p) => p.cls === 'ramp'), big = n((p) => p.cls === 'avenue' || p.cls === 'street' || p.cls === 'suburb'), city = n((p) => p.marking === 'city');
  if (A.some((a) => a.prof.cls === 'track' || a.prof.cls === 'runway' || a.prof.cls === 'pier')) return 'none'; if (ave >= 3 || (ave >= 2 && ramp)) return 'signal'; if (ave >= 2 && big >= 4) return A.some((a) => a.prof.lanesF + a.prof.lanesB >= 3 && a.prof.cls === 'street') || (j.node.id * 7919) % 5 < 3 ? 'signal' : 'stop';
  if (city >= 4 && n((p) => p.id >= 0 && (p.lamps === 'neon' || p.walkL > 4)) >= 3 && n((p) => p.cls === 'street') >= 4) return 'signal'; if (n((p) => p.cls === 'lane') >= A.length - 1) return 'none'; return 'stop';
}
