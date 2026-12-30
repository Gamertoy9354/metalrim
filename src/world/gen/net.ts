// The road network while it is being designed: named paths (smooth centrelines) and the places where they meet.
// Expressways and ramps only join where a merge says so; surface roads get a junction wherever they cross at the same level.
import { crossings, curvature, easeLine, joinLines, alignment, lineFrom, linePts, nearest, offsetAt, poseAt, subLine, type Line, type Pose } from './geom.ts';
import { clamp, smoothstep } from '../../core/math.ts';
import { PROF, PROFILES, type ProfileKey } from './profiles.ts';
import type { RoadProfile } from '../../core/contracts/world.ts';
import type { Track } from './macro.ts';

export type NodeKind = 'cross' | 'merge' | 'joint' | 'end' | 'bulb' | 'round';
export interface PNode { id: number; x: number; z: number; kind: NodeKind; r: number }       // r = radius of a roundabout or turning circle
export interface Cut { s: number; node: number }
/** An end that lies beside another road instead of on it: ramps and merges. off = lateral offset of the ramp's centreline (+ = left of `on`),
 *  lane = length over which the ramp is simply an extra lane of `on` (same surface plane), dir = driving direction relative to `on`. */
export interface Join { on: RPath; s: number; off: number; lane: number; dir: 1 | -1 }
export interface RPath {
  id: number; name: string; line: Line; prof: ProfileKey; sched: { s0: number; s1: number; prof: ProfileKey }[];
  express: boolean; rank: number;                       // rank: who passes above whom where there is no junction
  y: Track | null; up: Track | null;                    // absolute height target / height above the ground; null, null = follow the ground
  passes: Pass[];                                       // crossings without a junction that this road was told to make
  cover: { s0: number; s1: number }[];                  // stretches that must be tunnels
  cuts: Cut[]; a: Join | null; b: Join | null; tag: string; ends: [EndKind, EndKind]; done: boolean; dead: boolean;
}
/** Bridge over or underpass below another road: absolute height at station s, blended back to the normal height over `reach` metres on both sides. */
export interface Pass { s: number; y: number; flat: number; reach: number }
export type EndKind = 'snap' | 'free' | 'bulb' | 'join';
export interface RoadOpts { tag?: string; express?: boolean; rank?: number; y?: Track | null; up?: Track | null; ends?: [EndKind, EndKind]; sched?: RPath['sched'] }
/** How a ramp leaves or enters a road. s = station of the merge node, side = +1 left / -1 right of `on`, par = length that runs parallel, lane = part of it that shares the road's surface (default all).
 *  Carriageway splits give the exact offset and direction, and may follow an axis that is longer than the road itself. */
export interface Attach { on: RPath; s: number; side: 1 | -1; par: number; lane?: number; off?: number; dir?: 1 | -1; axis?: Line; as?: number }
export type RampEnd = Attach | { on: RPath; s: number } | { x: number; z: number; hx: number; hz: number };

export const profileOf = (p: RPath, s: number): RoadProfile => { for (const q of p.sched) if (s >= q.s0 && s < q.s1) return PROFILES[PROF[q.prof]]; return PROFILES[PROF[p.prof]]; };
const isAttach = (e: RampEnd): e is Attach => 'side' in e;

export class Net {
  paths: RPath[] = []; nodes: PNode[] = []; notes: string[] = [];
  /** Height of the untouched land; tells tunnels and bridges from roads that really meet. */
  ground: (x: number, z: number) => number = () => 0;
  note(m: string): void { this.notes.push(m); }

  road(name: string, prof: ProfileKey, line: Line | readonly (readonly number[])[], o: RoadOpts & { r?: number; ease?: number; closed?: boolean } = {}): RPath {
    const l = Array.isArray(line) ? alignment(line as readonly number[][], { r: o.r ?? 120, ease: o.ease ?? 24, step: 3, closed: o.closed }) : (line as Line);
    const p: RPath = { id: this.paths.length, name, line: l, prof, sched: o.sched ?? [], express: o.express ?? false, rank: o.rank ?? (o.express ? 2 : 0), y: o.y ?? null, up: o.up ?? null, passes: [], cover: [], cuts: [], a: null, b: null, tag: o.tag ?? 'road', ends: o.ends ?? ['snap', 'snap'], done: false, dead: false };
    this.paths.push(p); return p;
  }
  node(x: number, z: number, kind: NodeKind, r = 0): number { this.nodes.push({ id: this.nodes.length, x, z, kind, r }); return this.nodes.length - 1; }
  /** Puts a node on a path; reuses one that is already there. */
  cut(p: RPath, s: number, node = -1, kind: NodeKind = 'cross', tol = 0.6): number {
    if (p.line.closed) s = ((s % p.line.len) + p.line.len) % p.line.len;
    for (const c of p.cuts) if (Math.abs(c.s - s) < tol) return c.node;
    if (node < 0) { const q = poseAt(p.line, s); node = this.node(q.x, q.z, kind); }
    p.cuts.push({ s, node }); p.cuts.sort((a, b) => a.s - b.s); return node;
  }

  /* ---------------- ramps ---------------- */
  /** One-way road from a to b (in driving direction). `via` = points of intersection [x, z, radius]; without them the two end tangents are joined by one arc. */
  ramp(name: string, prof: ProfileKey, a: RampEnd, via: number[][] | null, b: RampEnd, o: RoadOpts & { r?: number; ease?: number } = {}): RPath {
    const hw = PROFILES[PROF[prof]], par = (e: RampEnd, end: 0 | 1): { l: Line | null; p: Pose; join: Join | null } => {
      if (!isAttach(e)) { if ('hx' in e) return { l: null, p: { x: e.x, z: e.z, dx: e.hx, dz: e.hz }, join: null }; const q = poseAt(e.on.line, e.s); return { l: null, p: { x: q.x, z: q.z, dx: 0, dz: 0 }, join: null }; }
      const mp = profileOf(e.on, e.s), one = mp.lanesB === 0, dir = e.dir ?? ((one ? 1 : -e.side) as 1 | -1), axis = e.axis ?? e.on.line, as = e.as ?? e.s, off = e.off ?? (e.side > 0 ? mp.wL + (dir > 0 ? hw.wR : hw.wL) : -(mp.wR + (dir > 0 ? hw.wL : hw.wR))), xs: number[] = [], zs: number[] = [], m = Math.max(2, Math.ceil(e.par / 3));
      for (let k = 0; k <= m; k++) { const t = (k / m) * e.par, q = offsetAt(axis, as + dir * (end ? t - e.par : t), off); xs.push(q[0]); zs.push(q[1]); }
      const l = lineFrom(xs, zs), p = poseAt(l, end ? 0 : l.len); return { l, p, join: { on: e.on, s: e.s, off, lane: Math.min(e.par, e.lane ?? e.par), dir } };
    };
    const A = par(a, 0), B = par(b, 1), r = o.r ?? 90; let pis: number[][];
    if (via) pis = [[A.p.x, A.p.z], ...(A.l ? [[A.p.x + A.p.dx * 14, A.p.z + A.p.dz * 14, 400]] : []), ...via, ...(B.l ? [[B.p.x - B.p.dx * 14, B.p.z - B.p.dz * 14, 400]] : []), [B.p.x, B.p.z]];
    else { // meet of the two tangents
      const den = A.p.dx * B.p.dz - A.p.dz * B.p.dx, t = ((B.p.x - A.p.x) * B.p.dz - (B.p.z - A.p.z) * B.p.dx) / den, u = ((B.p.x - A.p.x) * A.p.dz - (B.p.z - A.p.z) * A.p.dx) / den;
      if (!(t > 5 && u < -5)) this.note(`ramp ${name}: tangents do not meet (${t.toFixed(0)}, ${u.toFixed(0)})`);
      pis = [[A.p.x, A.p.z], [A.p.x + A.p.dx * t, A.p.z + A.p.dz * t, r], [B.p.x, B.p.z]];
    }
    const free = alignment(pis, { r, step: 2.5 }), raw = joinLines(...(A.l ? [A.l] : []), free, ...(B.l ? [B.l] : [])), lenA = A.l ? A.l.len : 0, lenB = B.l ? B.l.len : 0;
    // ease the free part only: the parallel lanes must keep touching their road exactly
    const e = easeLine(raw, o.ease ?? 26), xs = new Float64Array(raw.n), zs = new Float64Array(raw.n);
    for (let i = 0; i < raw.n; i++) { const s = raw.s[i], w = (A.l ? smoothstep(lenA - 2, lenA + 34, s) : 1) * (B.l ? smoothstep(raw.len - lenB + 2, raw.len - lenB - 34, s) : 1); xs[i] = raw.x[i] + (e.x[i] - raw.x[i]) * w; zs[i] = raw.z[i] + (e.z[i] - raw.z[i]) * w; }
    const p = this.road(name, prof, lineFrom(xs, zs), { tag: 'ramp', express: true, ...o, ends: ['join', 'join'] }); p.a = A.join; p.b = B.join;
    if (isAttach(a)) p.cuts.push({ s: 0, node: this.cut(a.on, a.s, -1, 'merge') }); else if ('s' in a) p.cuts.push({ s: 0, node: this.cut(a.on, a.s) }); else p.ends[0] = 'free';
    if (isAttach(b)) p.cuts.push({ s: p.line.len, node: this.cut(b.on, b.s, -1, 'merge') }); else if ('s' in b) p.cuts.push({ s: p.line.len, node: this.cut(b.on, b.s) }); else p.ends[1] = 'free';
    return p;
  }

  /* ---------------- joining surface roads ---------------- */
  /** Height above the ground at a station (0 for ordinary roads). */
  level(p: RPath, s: number): number { const q = poseAt(p.line, clamp(s, 0, p.line.len)), g = this.ground(q.x, q.z); return this.wish(p, s, g) - g; }
  /** Height a path would like to have at a station, g = ground height there. */
  wish(p: RPath, s: number, g: number): number { let y = p.y ? p.y.at(s) : g + (p.up ? p.up.at(s) : 0); for (const q of p.passes) { const w = 1 - smoothstep(q.flat, q.reach, Math.abs(s - q.s)); if (w > 0) y += (q.y - y) * w; } return y; }
  /** Takes `p` over (h > 0) or under (h < 0) the road `q` where they cross. */
  pass(p: RPath, q: RPath, h: number, reach = 170, flat = 22): void {
    const hits = crossings(p.line, q.line); if (!hits.length) this.note(`${p.name} does not cross ${q.name}`);
    for (const k of hits) { const c = poseAt(q.line, k.sb); p.passes.push({ s: k.sa, y: this.wish(q, k.sb, this.ground(c.x, c.z)) + h, flat, reach }); }
  }
  /** Moves one end of a path to (x, z), bending the last stretch smoothly. */
  moveEnd(p: RPath, end: 0 | 1, x: number, z: number, reach = 90): void {
    const l = p.line, k = end ? l.n - 1 : 0, dx = x - l.x[k], dz = z - l.z[k], R = Math.min(reach, l.len * 0.7), xs = Float64Array.from(l.x), zs = Float64Array.from(l.z);
    for (let i = 0; i < l.n; i++) { const d = end ? l.len - l.s[i] : l.s[i]; if (d > R) continue; const w = 1 - smoothstep(0, R, d); xs[i] += dx * w; zs[i] += dz * w; } this.reline(p, lineFrom(xs, zs));
  }
  /** Shifts a path sideways around station s so that it runs through (x, z). */
  bend(p: RPath, s: number, x: number, z: number, reach = 80): void {
    const l = p.line, q = poseAt(l, s), dx = x - q.x, dz = z - q.z, xs = Float64Array.from(l.x), zs = Float64Array.from(l.z);
    for (let i = 0; i < l.n; i++) { const d = Math.abs(l.s[i] - s); if (d > reach) continue; const w = (0.5 + 0.5 * Math.cos((Math.PI * d) / reach)) * Math.min(1, smoothstep(0, 12, Math.min(l.s[i], l.len - l.s[i])) + (s < 12 || s > l.len - 12 ? 1 : 0)); xs[i] += dx * w; zs[i] += dz * w; } this.reline(p, lineFrom(xs, zs));
  }
  /** Replaces the centreline, keeping cuts at the same points. */
  reline(p: RPath, l: Line): void { const old = p.line; p.line = l; for (const c of p.cuts) { const n = this.nodes[c.node]; c.s = c.s <= 0 ? 0 : c.s >= old.len - 1e-6 ? l.len : nearest(l, n.x, n.z).s; } for (const c of p.passes) { const q = poseAt(old, c.s); c.s = nearest(l, q.x, q.z).s; } }
  trim(p: RPath, s0: number, s1: number): void { p.line = subLine(p.line, s0, s1); for (const c of p.passes) c.s -= s0; for (const c of p.cover) { c.s0 -= s0; c.s1 -= s0; } p.cuts = p.cuts.filter((c) => c.s >= s0 - 0.5 && c.s <= s1 + 0.5).map((c) => ({ s: clamp(c.s - s0, 0, p.line.len), node: c.node })); }

  /** Connects all surface roads that are not connected yet: loose ends reach for the nearest road, crossings become junctions. */
  resolve(o: { reach?: number; over?: number; join?: number } = {}): void {
    const surf = this.paths.filter((p) => !p.express && !p.dead), fresh = surf.filter((p) => !p.done), reach = o.reach ?? 60, over = o.over ?? 45;
    for (const p of fresh) for (const end of [0, 1] as const) {
      if (p.ends[end] !== 'snap' || p.line.closed) continue; if (p.cuts.some((c) => (end ? c.s > p.line.len - 1 : c.s < 1))) continue;
      { // drawn to the very same spot as the end of another road: one corner, whatever the height says
        const k0 = end ? p.line.n - 1 : 0, x0 = p.line.x[k0], z0 = p.line.z[k0]; let hit = false; for (const q of surf) { if (q === p || q.line.closed) continue; for (const e2 of [0, 1] as const) { const j = e2 ? q.line.n - 1 : 0; if (Math.hypot(q.line.x[j] - x0, q.line.z[j] - z0) > 3) continue; const s2 = e2 ? q.line.len : 0, c = q.cuts.find((v) => Math.abs(v.s - s2) < 1), n = c ? c.node : this.cut(q, s2); p.cuts.push({ s: end ? p.line.len : 0, node: n }); p.cuts.sort((a, b) => a.s - b.s); hit = true; break; } if (hit) break; } if (hit) continue; }
      const l = p.line, k = end ? l.n - 1 : 0, ex = l.x[k], ez = l.z[k], t = poseAt(l, end ? l.len : 0), hx = end ? t.dx : -t.dx, hz = end ? t.dz : -t.dz; let best: { q: RPath; s: number; cost: number; mode: 'trim' | 'ray' | 'near'; at: number } | null = null;
      for (const q of surf) {
        if (q === p) continue; const bb = nearest(q.line, ex, ez); if (bb.d > Math.max(reach, over) + 5) continue; if (Math.abs(this.level(q, bb.s) - this.level(p, end ? l.len : 0)) > 4) continue;
        for (const h of crossings(l, q.line)) { const past = end ? l.len - h.sa : h.sa; if (past < over) { const cost = past * 0.5; if (!best || cost < best.cost) best = { q, s: h.sb, cost, mode: 'trim', at: h.sa }; } }
        const ray = linePts([[ex, ez], [ex + hx * reach, ez + hz * reach]]); for (const h of crossings(ray, q.line)) { const cost = h.sa + 4; if (!best || cost < best.cost) best = { q, s: h.sb, cost, mode: 'ray', at: h.sa }; }
        if (bb.d < reach) { const cost = bb.d * 1.6 + 8; if (!best || cost < best.cost) best = { q, s: bb.s, cost, mode: 'near', at: 0 }; }
      }
      if (!best) { this.note(`loose end: ${p.name} (${ex.toFixed(0)}, ${ez.toFixed(0)})`); continue; }
      // join an existing junction rather than making a second one next to it
      { let bd = o.join ?? 20, bs = -1; for (const c of best.q.cuts) { const d = Math.abs(c.s - best.s); if (d < bd) { bd = d; bs = c.s; } } if (bs >= 0 && bs !== best.s) { best.s = bs; if (best.mode !== 'trim') best.mode = 'near'; } }
      // two ends that look for each other share a corner
      const q = best.q; if (!q.line.closed) for (const e2 of [0, 1] as const) { const ks = e2 ? q.line.len : 0; if (Math.abs(best.s - ks) < 14 && (q.ends[e2] === 'snap' || q.cuts.some((c) => Math.abs(c.s - ks) < 1))) { best.s = ks; if (best.mode !== 'trim') best.mode = 'near'; } }
      const g = poseAt(q.line, best.s); if (best.mode === 'trim') { if (end) this.trim(p, 0, best.at); else this.trim(p, best.at, l.len); const k2 = end ? p.line.n - 1 : 0; if (Math.hypot(p.line.x[k2] - g.x, p.line.z[k2] - g.z) > 0.05) this.moveEnd(p, end, g.x, g.z); }
      if (best.mode === 'ray') { const m = Math.max(1, Math.ceil(best.at / 3)), xs = [...l.x], zs = [...l.z], ax: number[] = [], az: number[] = []; for (let i = 1; i <= m; i++) { ax.push(ex + ((g.x - ex) * i) / m); az.push(ez + ((g.z - ez) * i) / m); } this.reline(p, end ? lineFrom([...xs, ...ax], [...zs, ...az]) : lineFrom([...ax.reverse(), ...xs], [...az.reverse(), ...zs])); }
      else this.moveEnd(p, end, g.x, g.z);
      const n = this.cut(q, best.s); this.nodes[n].x = g.x; this.nodes[n].z = g.z; const c = { s: end ? p.line.len : 0, node: n }; p.cuts.push(c); p.cuts.sort((a, b) => a.s - b.s);
    }
    for (const p of fresh) { // free and turning-circle ends
      if (p.line.closed) continue; for (const end of [0, 1] as const) { const s = end ? p.line.len : 0; if (!p.cuts.some((c) => Math.abs(c.s - s) < 1)) { const k = end ? p.line.n - 1 : 0; p.cuts.push({ s, node: this.node(p.line.x[k], p.line.z[k], p.ends[end] === 'bulb' ? 'bulb' : 'end') }); p.cuts.sort((a, b) => a.s - b.s); } }
    }
    for (let i = 0; i < surf.length; i++) for (let j = i; j < surf.length; j++) {
      const p = surf[i], q = surf[j]; if (p.done && q.done) continue; if (i !== j && !boxesTouch(p.line, q.line)) continue;
      for (const h of crossings(p.line, q.line)) {
        if (Math.abs(this.level(p, h.sa) - this.level(q, h.sb)) > 4) continue;
        const cp = p.cuts.find((c) => Math.abs(c.s - h.sa) < 4), cq = q.cuts.find((c) => Math.abs(c.s - h.sb) < 4); if (cp && cq && cp.node === cq.node) continue;
        if (cp) { if (!cq) { q.cuts.push({ s: h.sb, node: cp.node }); q.cuts.sort((a, b) => a.s - b.s); } } else if (cq) { p.cuts.push({ s: h.sa, node: cq.node }); p.cuts.sort((a, b) => a.s - b.s); } else { const n = this.cut(p, h.sa); q.cuts.push({ s: h.sb, node: n }); q.cuts.sort((a, b) => a.s - b.s); }
      }
    }
    for (const p of fresh) p.done = true;
  }
  /** Arms of a node: unit directions measured a little away from it. */
  arms(node: number, at = 24): { p: RPath; s: number; dir: 1 | -1; x: number; z: number; end: boolean }[] {
    const out: { p: RPath; s: number; dir: 1 | -1; x: number; z: number; end: boolean }[] = [], N = this.nodes[node];
    for (const p of this.paths) if (!p.dead) for (const c of p.cuts) if (c.node === node) for (const dir of [1, -1] as const) {
      if (!p.line.closed && (dir > 0 ? c.s > p.line.len - 2 : c.s < 2)) continue; const q = poseAt(p.line, p.line.closed ? c.s + dir * at : clamp(c.s + dir * at, 0, p.line.len)), x = q.x - N.x, z = q.z - N.z, m = Math.hypot(x, z) || 1; out.push({ p, s: c.s, dir, x: x / m, z: z / m, end: !p.line.closed && (c.s < 2 || c.s > p.line.len - 2) });
    }
    return out;
  }
  /** Joins junctions of surface roads that lie closer together than `min` metres and cuts off stubs that cross the road they start from a second time. */
  tidy(min = 20): void {
    const surf = this.paths.filter((p) => !p.dead && !p.express && p.tag !== 'track' && p.tag !== 'runway');
    for (const p of surf) { // a road that leaves another one, comes back over it within sight and leaves again: keep only the last meeting
      if (p.line.closed) continue; for (const end of [0, 1] as const) { const e = p.cuts[end ? p.cuts.length - 1 : 0]; if (!e) continue; let far = -1; for (const c of p.cuts) { const d = Math.abs(c.s - e.s); if (c === e || d > 110) continue; if (surf.some((q) => q !== p && q.cuts.some((k) => k.node === e.node) && q.cuts.some((k) => k.node === c.node))) far = Math.max(far, d); } if (far > 0) this.trim(p, end ? 0 : far, end ? p.line.len - far : p.line.len); }
    }
    for (let guard = 0; guard < 60; guard++) {
      let a = -1, b = -1, best = min; for (const p of surf) for (let i = 0; i + 1 < p.cuts.length; i++) { const u = p.cuts[i], v = p.cuts[i + 1], d = v.s - u.s; if (d < best && u.node !== v.node && this.nodes[u.node].kind !== 'merge' && this.nodes[v.node].kind !== 'merge') { best = d; a = u.node; b = v.node; } }
      if (a < 0) break; const weight = (n: number): number => this.arms(n).reduce((w, r) => w + (r.end ? 1 : 3) + PROFILES[PROF[r.p.prof]].wL * 0.2, 0); if (weight(b) > weight(a)) [a, b] = [b, a]; const A = this.nodes[a];
      for (const r of this.paths) { const k = r.cuts.findIndex((c) => c.node === b); if (k < 0) continue; const c = r.cuts[k], other = r.cuts.find((q) => q.node === a && Math.abs(q.s - c.s) < min * 2);
        if (other) { if (!r.line.closed && c.s < 1) this.trim(r, other.s, r.line.len); else if (!r.line.closed && c.s > r.line.len - 1) this.trim(r, 0, other.s); r.cuts = r.cuts.filter((q) => q.node !== b); if (r.line.len < 8) r.dead = true; continue; }
        if (!r.line.closed && c.s < 1) this.moveEnd(r, 0, A.x, A.z, 70); else if (!r.line.closed && c.s > r.line.len - 1) this.moveEnd(r, 1, A.x, A.z, 70); else this.bend(r, c.s, A.x, A.z, 70); r.cuts[r.cuts.indexOf(c)].node = a; }
    }
  }
  /** Bends the last stretch of roads that end at another road under a small angle, so that they meet it squarely. */
  square(least = 58): void {
    for (const N of this.nodes) { if (N.kind !== 'cross') continue; const arms = this.arms(N.id); if (arms.length < 3) continue;
      for (const a of arms) {
        if (!a.end || a.p.express || a.p.tag === 'grid' || a.p.line.len < 60) continue; const rest = arms.filter((b) => b !== a); let near = Math.PI; for (const b of rest) near = Math.min(near, Math.acos(clamp(a.x * b.x + a.z * b.z, -1, 1))); if (near > (least * Math.PI) / 180) continue;
        let bx = a.x, bz = a.z, bw = -1; for (let k = 0; k < 360; k += 2) { const t = (k * Math.PI) / 180, x = Math.sin(t), z = Math.cos(t); let m = Math.PI; for (const b of rest) m = Math.min(m, Math.acos(clamp(x * b.x + z * b.z, -1, 1))); const turn = Math.acos(clamp(x * a.x + z * a.z, -1, 1)), w = Math.min(m, 1.36) - turn * 0.24; if (turn < 1.45 && w > bw) { bw = w; bx = x; bz = z; } }
        const l = a.p.line, R = Math.min(96, l.len * 0.42), end = a.s > 2 ? 1 : 0, q = poseAt(l, end ? l.len - R : R), hx = end ? q.dx : -q.dx, hz = end ? q.dz : -q.dz, ex = N.x + bx * 15, ez = N.z + bz * 15, L = Math.hypot(ex - q.x, ez - q.z), xs: number[] = [], zs: number[] = [], m = Math.max(6, Math.ceil(L / 3)); // towards the junction
        for (let i = 0; i <= m; i++) { const t = i / m, t2 = t * t, t3 = t2 * t, h0 = 2 * t3 - 3 * t2 + 1, h1 = t3 - 2 * t2 + t, h2 = -2 * t3 + 3 * t2, h3 = t3 - t2, v = L * 1.05; xs.push(h0 * q.x + h1 * hx * v + h2 * ex - h3 * bx * v); zs.push(h0 * q.z + h1 * hz * v + h2 * ez - h3 * bz * v); } for (const d of [10, 5, 0]) { xs.push(N.x + bx * d); zs.push(N.z + bz * d); }
        const tail = lineFrom(xs, zs), body = end ? subLine(l, 0, l.len - R) : subLine(l, R, l.len); this.reline(a.p, end ? joinLines(body, tail) : joinLines(lineFrom([...xs].reverse(), [...zs].reverse()), body));
      }
    }
  }
  find(name: string): RPath { const p = this.paths.find((q) => q.name === name && !q.dead); if (!p) throw new Error(`no road called ${name}`); return p; }
}
function boxesTouch(a: Line, b: Line): boolean { const A = boxOf(a), B = boxOf(b); return A[0] <= B[2] && B[0] <= A[2] && A[1] <= B[3] && B[1] <= A[3]; }
const boxes = new WeakMap<Line, [number, number, number, number]>();
export function boxOf(l: Line): [number, number, number, number] { let b = boxes.get(l); if (!b) { b = [Infinity, Infinity, -Infinity, -Infinity]; for (let i = 0; i < l.n; i++) { b[0] = Math.min(b[0], l.x[i]); b[1] = Math.min(b[1], l.z[i]); b[2] = Math.max(b[2], l.x[i]); b[3] = Math.max(b[3], l.z[i]); } boxes.set(l, b); } return b; }
export const minRadius = (l: Line, reach = 6): number => { const k = curvature(l, reach); let m = 0; for (let i = 2; i < k.length - 2; i++) m = Math.max(m, Math.abs(k[i])); return 1 / Math.max(1e-6, m); };
