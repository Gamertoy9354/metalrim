// Fills the superblocks between the avenues with streets. Every superblock is cut again and again across its longer side until the blocks have the size that fits the district.
// Streets try to continue what they meet on the other side of an avenue, so long streets, T-junctions and odd corners appear by themselves.
import { RNG } from '../../core/rng.ts';
import { clamp } from '../../core/math.ts';
import { inPoly, linePts, polyCentroid, poseAt, resample, SegIndex, type Pose } from './geom.ts';
import { faces, outline, type Face, type FaceSeg } from './planar.ts';
import type { ProfileKey } from './profiles.ts';
import { profileOf, type Net, type RPath } from './net.ts';

export interface Style {
  bw: number; bh: number;                                 // wished distance between streets (long and short side of a block)
  axis?: number;                                          // fixed direction of the grid in degrees (0 = streets run south / east), otherwise the superblock decides
  first: ProfileKey[]; then: ProfileKey[]; oneway?: ProfileKey[]; way?: number;   // profiles by generation; way = share of one-way streets
  alley?: ProfileKey; alleys?: number;                    // service lanes through finished blocks
  gap: number; snap: number; grade?: number; jitter?: number; names: string;
}
export interface Zone { poly: number[]; style: Style; seed: string }

const blockSize = (f: Face, ax: number, az: number): [number, number, number, number] => { let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity; for (let i = 0; i < f.pts.length; i += 2) { const u = f.pts[i] * ax + f.pts[i + 1] * az, v = f.pts[i] * az - f.pts[i + 1] * ax; a = Math.min(a, u); b = Math.max(b, u); c = Math.min(c, v); d = Math.max(d, v); } return [a, b, c, d]; };

export class StreetGrower {
  net: Net; low = new SegIndex<RPath>(48); made: RPath[] = []; keepOut: { x: number; z: number; r: number }[] = [];
  constructor(net: Net) { this.net = net; for (const p of net.paths) if (p.express && !p.dead) this.low.add(p.line, p); }

  grow(zones: Zone[], whole: { x: number; z: number }[], skip: (f: Face, c: [number, number]) => boolean): Face[] {
    const F = faces(this.net, (p) => !p.express && p.tag !== 'runway' && p.tag !== 'track'), done: Face[] = [];
    for (const f of F) {
      const c = polyCentroid(f.pts); if (skip(f, c)) continue; const z = [...zones].reverse().find((q) => inPoly(q.poly, c[0], c[1])); if (!z) continue; if (whole.some((w) => inPoly(f.pts, w.x, w.z))) { done.push(f); continue; }
      this.split(f, z.style, new RNG(`${z.seed}:${Math.round(c[0] / 40)}:${Math.round(c[1] / 40)}`), 0, done, whole);
    }
    return done;
  }
  private split(f: Face, st: Style, rng: RNG, depth: number, done: Face[], whole: { x: number; z: number }[]): void {
    if (depth > 7 || f.area < st.bw * st.bh * 1.28) { this.finish(f, st, rng, done); return; }
    let ax = 1, az = 0; // grid axis
    if (st.axis !== undefined) { const a = (st.axis * Math.PI) / 180; ax = Math.cos(a); az = -Math.sin(a); }
    else { // direction of the longest stretch of boundary
      const w = new Float64Array(90); const n = f.pts.length / 2; for (let i = 0; i < n; i++) { const j = (i + 1) % n, dx = f.pts[2 * j] - f.pts[2 * i], dz = f.pts[2 * j + 1] - f.pts[2 * i + 1], L = Math.hypot(dx, dz); if (L < 0.01) continue; const g = ((((Math.atan2(dz, dx) * 180) / Math.PI) % 90) + 90) % 90; for (let k = -4; k <= 4; k++) w[(Math.round(g) + k + 180) % 90] += L * (1 - Math.abs(k) / 5); }
      let b = 0; for (let i = 1; i < 90; i++) if (w[i] > w[b]) b = i; const a = (b * Math.PI) / 180; ax = Math.cos(a); az = Math.sin(a);
    }
    const [u0, u1, v0, v1] = blockSize(f, ax, az), U = u1 - u0, V = v1 - v0, long = st.bw, short = st.bh;
    // blocks may lie either way round: choose the orientation that needs less distortion
    const opts: { alongU: boolean; k: number; score: number }[] = []; const fit = (L: number, b: number): number => Math.max(1, Math.round(L / b));
    { const a = fit(U, long), b = fit(V, short), c = fit(U, short), d = fit(V, long), e1 = Math.abs(Math.log(U / a / long)) + Math.abs(Math.log(V / b / short)), e2 = Math.abs(Math.log(U / c / short)) + Math.abs(Math.log(V / d / long)); const [ku, kv] = e1 <= e2 + 0.05 ? [a, b] : [c, d]; if (ku > 1) opts.push({ alongU: true, k: ku, score: U / (e1 <= e2 ? long : short) }); if (kv > 1) opts.push({ alongU: false, k: kv, score: V / (e1 <= e2 ? short : long) }); }
    opts.sort((a, b) => b.score - a.score);
    for (const o of opts) {
      const mids: number[] = [], h = o.k >> 1; mids.push(h); if (o.k > 2) mids.push(h + 1 < o.k ? h + 1 : h - 1, h - 1 > 0 ? h - 1 : h);
      for (const m of mids) for (let tr = 0; tr < 4; tr++) {
        const t = clamp(m / o.k + ((rng.next() - 0.5) * (st.jitter ?? 0.16) * (1 + tr)) / o.k, 0.12, 0.88), cut = this.tryCut(f, st, rng, o.alongU ? u0 + U * t : v0 + V * t, ax, az, o.alongU, depth); if (!cut) continue;
        const [A, B] = cut; this.split(A, st, rng, depth + 1, done, whole); this.split(B, st, rng, depth + 1, done, whole); return;
      }
    }
    this.finish(f, st, rng, done);
  }
  /** Lays a street through the face where u (or v) equals \`at\`; returns the two halves. */
  private tryCut(f: Face, st: Style, rng: RNG, at: number, ax: number, az: number, alongU: boolean, depth: number): [Face, Face] | null {
    const n = f.pts.length / 2, nx = alongU ? ax : az, nz = alongU ? az : -ax, hit: { i: number; t: number; w: number }[] = []; // points with p . n = at
    for (let i = 0; i < n; i++) { const j = (i + 1) % n, a = f.pts[2 * i] * nx + f.pts[2 * i + 1] * nz - at, b = f.pts[2 * j] * nx + f.pts[2 * j + 1] * nz - at; if (a > 0 === b > 0) continue; const t = a / (a - b), x = f.pts[2 * i] + (f.pts[2 * j] - f.pts[2 * i]) * t, z = f.pts[2 * i + 1] + (f.pts[2 * j + 1] - f.pts[2 * i + 1]) * t; hit.push({ i, t, w: -x * nz + z * nx }); }
    if (hit.length < 2) return null; hit.sort((a, b) => a.w - b.w); let best = -1, bl = 0; for (let k = 0; k + 1 < hit.length; k += 2) { const L = hit[k + 1].w - hit[k].w; if (L > bl) { bl = L; best = k; } } if (bl < 46) return null;
    const ends = [this.anchor(f, st, rng, hit[best], -nz, nx, 1), this.anchor(f, st, rng, hit[best + 1], nz, -nx, 1)]; if (!ends[0] || !ends[1]) return null; const [A, B] = ends as Anchor[];
    if (A.k === B.k) return null; const dx = B.x - A.x, dz = B.z - A.z, L = Math.hypot(dx, dz); if (L < 46) return null;
    // a street may lean a little to meet its partner, but not more than ten degrees off the grid, and it must meet the kerb squarely enough
    const lean = Math.abs((dx * nx + dz * nz) / L); if (lean > 0.19) return null; for (const [e, sg] of [[A, 1], [B, -1]] as const) { const q = poseAt(f.segs[e.k].p.line, e.s), c = Math.abs((q.dx * dx + q.dz * dz) / L); if (c > 0.72) return null; void sg; }
    const line = resample(linePts([[A.x, A.z], [B.x, B.z]]), 3), prof = this.pick(st, rng, depth, L); if (this.blocked(line.x, line.z, line.n, profWidth(prof), st.grade ?? 0.1, f)) return null;
    const net = this.net, rev = rng.chance(0.5), p = net.road('', prof, rev ? resample(linePts([[B.x, B.z], [A.x, A.z]]), 3) : line, { tag: 'grid' }), sA = rev ? p.line.len : 0, sB = rev ? 0 : p.line.len; p.done = true; this.made.push(p);
    const nA = net.cut(f.segs[A.k].p, A.s, -1, 'cross', 2), nB = net.cut(f.segs[B.k].p, B.s, -1, 'cross', 2); p.cuts.push({ s: sA, node: nA }, { s: sB, node: nB }); p.cuts.sort((a, b) => a.s - b.s);
    // two halves: A..B along the boundary + street back, and B..A + street forth
    const ring = (from: Anchor, to: Anchor, back: FaceSeg): Face => { const g: FaceSeg[] = [], m = f.segs.length; const first = f.segs[from.k]; if (from.k === to.k && ahead(first, from.s, to.s)) g.push({ p: first.p, s0: from.s, s1: to.s }); else { if (Math.abs(first.s1 - from.s) > 0.01) g.push({ p: first.p, s0: from.s, s1: first.s1 }); for (let k = (from.k + 1) % m; k !== to.k; k = (k + 1) % m) g.push(f.segs[k]); const last = f.segs[to.k]; if (Math.abs(to.s - last.s0) > 0.01) g.push({ p: last.p, s0: last.s0, s1: to.s }); } g.push(back); return outline(g); };
    return [ring(A, B, { p, s0: sB, s1: sA }), ring(B, A, { p, s0: sA, s1: sB })];
  }
  /** Where exactly a street leaves the boundary: at a junction that is already there, or far enough from the next one. */
  private anchor(f: Face, st: Style, rng: RNG, h: { i: number; t: number }, dx: number, dz: number, _w: number): Anchor | null {
    const n = f.st.length, k = f.seg[h.i], g = f.segs[k], sNext = f.seg[(h.i + 1) % n] === k && (h.i + 1) % n ? f.st[h.i + 1] : g.s1, p = g.p; let s = f.st[h.i] + (sNext - f.st[h.i]) * h.t; const lo = Math.min(g.s0, g.s1), hi = Math.max(g.s0, g.s1), prof = profileOf(p, s), big = prof.cls === 'avenue', gap = Math.max(st.gap, big ? st.gap + 6 : 0), net = this.net;
    if (Math.abs(net.level(p, s)) > 1.2) return null; // bridges and underpasses have no side streets
    const wrap = (v: number): number => (p.line.closed ? ((v % p.line.len) + p.line.len) % p.line.len : v), q = poseAt(p.line, s), sideOn = (node: number): boolean => { // is there already a street on our side of this junction?
      for (const r of net.paths) if (!r.dead && r !== p) for (const c of r.cuts) if (c.node === node) { const e = c.s < 1 ? poseAt(r.line, Math.min(12, r.line.len)) : c.s > r.line.len - 1 ? poseAt(r.line, Math.max(0, r.line.len - 12)) : null; if (!e) { return true; } const o = net.nodes[node]; if ((e.x - o.x) * dx + (e.z - o.z) * dz > 0) return true; } return false; };
    let bs = Infinity, bn = -1, near = Infinity; for (const c of p.cuts) { let d = c.s - wrap(s); if (p.line.closed) { if (d > p.line.len / 2) d -= p.line.len; if (d < -p.line.len / 2) d += p.line.len; } const a = Math.abs(d); if (a < near) near = a; if (a < 34 && a < Math.abs(bs) && s + d > lo + 1 && s + d < hi - 1 && !sideOn(c.node)) { bs = d; bn = c.node; } }
    if (bn >= 0 && rng.chance(st.snap)) { const o = net.nodes[bn]; return { k, s: s + bs, x: o.x, z: o.z }; }
    if (near < gap) { // push away from the neighbour
      for (let tr = 1; tr <= 10; tr++) for (const sg of [1, -1]) { const v = s + sg * tr * 5; if (v < lo + gap || v > hi - gap) continue; if (p.cuts.every((c) => Math.abs(c.s - wrap(v)) >= gap)) { const o = poseAt(p.line, v); return { k, s: v, x: o.x, z: o.z }; } } return null;
    }
    if (s < lo + gap || s > hi - gap) return null; return { k, s, x: q.x, z: q.z };
  }
  private pick(st: Style, rng: RNG, depth: number, L: number): ProfileKey { if (st.oneway && rng.chance(st.way ?? 0.3) && depth > 0) return rng.pick(st.oneway); return depth < 2 && L > 120 ? rng.pick(st.first) : rng.pick(st.then); }
  /** Runs into a ramp, a low expressway, water, a landmark or a cliff? */
  blocked(xs: ArrayLike<number>, zs: ArrayLike<number>, n: number, half: number, grade: number, f?: Face): boolean {
    let bad = false; const net = this.net, q: Pose = { x: 0, z: 0, dx: 0, dz: 0 }; void f;
    for (let i = 0; i < n && !bad; i++) { const x = xs[i], z = zs[i], g = net.ground(x, z); if (g < 1.6) return true; for (const k of this.keepOut) if (Math.hypot(k.x - x, k.z - z) < k.r) return true; this.low.query(x, z, 30, (p, s, d) => { if (bad) return; const pr = profileOf(p, s); if (d > half + Math.max(pr.wL, pr.wR) + 1.5) return; poseAt(p.line, s, q); const e = net.wish(p, s, g) - g; if (e < 6.9 && e > -7.2) bad = true; }); }
    for (let i = 0; i + 14 < n && !bad; i += 5) if (Math.abs(net.ground(xs[i + 14], zs[i + 14]) - net.ground(xs[i], zs[i])) / 42 > grade) bad = true; return bad;
  }
  /** A finished block: maybe a lane through its middle. */
  private finish(f: Face, st: Style, rng: RNG, done: Face[]): void {
    if (st.alley && f.area > 4300 && f.area < 26000 && rng.chance(st.alleys ?? 0)) { const s2: Style = { ...st, bw: 60, bh: 60, first: [st.alley], then: [st.alley], oneway: undefined, gap: Math.min(26, st.gap), snap: 0.75, alley: undefined }; let ax = 1, az = 0; const n = f.pts.length / 2; let bl = 0; for (const g of f.segs) { const a = poseAt(g.p.line, g.s0), b = poseAt(g.p.line, g.s1), L = Math.hypot(b.x - a.x, b.z - a.z); if (L > bl) { bl = L; ax = (b.x - a.x) / L; az = (b.z - a.z) / L; } } void n; const [u0, u1, v0, v1] = blockSize(f, ax, az), alongU = rng.chance(0.62), t = rng.range(0.42, 0.58), cut = this.tryCut(f, s2, rng, alongU ? u0 + (u1 - u0) * t : v0 + (v1 - v0) * t, ax, az, alongU, 9); if (cut) { done.push(...cut); return; } }
    done.push(f);
  }
}
interface Anchor { k: number; s: number; x: number; z: number }
const ahead = (g: FaceSeg, a: number, b: number): boolean => (g.s1 > g.s0 ? b > a : b < a);
import { PROF, PROFILES } from './profiles.ts';
const profWidth = (k: ProfileKey): number => { const p = PROFILES[PROF[k]]; return Math.max(p.wL + p.walkL, p.wR + p.walkR); };
