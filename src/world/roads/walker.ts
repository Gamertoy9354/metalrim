// Follows lanes through the road graph: used by traffic, rivals, police patrols and the autopilot. Allocation-free after construction.
import type { Island } from '../core/data.ts';
import { edgeAt } from '../core/features.ts';
import { lanes } from '../core/surface.ts';
import type { Next, RoadNetwork } from './network.ts';

const laneCache = new Map<number, { f: number[]; b: number[] }>();
export function lanesOf(I: Island, e: number): { f: number[]; b: number[] } { const p = I.ep[e]!; let l = laneCache.get(p); if (!l) laneCache.set(p, (l = lanes(I.profiles[p]!))); return l; }
interface Leg { e: number; dir: 1 | -1; lane: number; s0: number; len: number; gap: number }   // s0 = first usable metre in driving direction, len = usable length, gap = length of the junction after it
export interface Pose { x: number; y: number; z: number; fx: number; fz: number }
const buf: Next[] = [], A: Pose = { x: 0, y: 0, z: 0, fx: 0, fz: 1 }, B: Pose = { x: 0, y: 0, z: 0, fx: 0, fz: 1 };
export class Walker {
  readonly legs: Leg[] = [0, 1, 2, 3].map(() => ({ e: 0, dir: 1 as 1 | -1, lane: 0, s0: 0, len: 1, gap: 0 })); n = 0; s = 0; /** sideways offset, + = left */ off = 0; offTarget = 0;
  private net: RoadNetwork; rand: () => number; /** Overrides the random choice at junctions: index into the options, -1 = random. */ choose: ((options: Next[], n: number) => number) | null = null;
  constructor(net: RoadNetwork, rand: () => number = Math.random) { this.net = net; this.rand = rand; }
  private setLeg(l: Leg, e: number, dir: 1 | -1, lane: number): void { const I = this.net.I, tA = I.trimA[e]!, tB = I.trimB[e]!; l.e = e; l.dir = dir; const set = dir > 0 ? lanesOf(I, e).f : lanesOf(I, e).b; l.lane = Math.max(0, Math.min(set.length - 1, lane)); const a = dir > 0 ? tA : tB, b = dir > 0 ? tB : tA; l.s0 = Math.min(a, I.len[e]! * 0.45); l.len = Math.max(0.5, I.len[e]! - l.s0 - Math.min(b, I.len[e]! * 0.45)); l.gap = 0; }
  start(e: number, dir: 1 | -1, lane: number, along: number): void { this.setLeg(this.legs[0]!, e, dir, lane); const L = this.legs[0]!, I = this.net.I; this.n = 1; this.s = Math.max(0, Math.min(L.len, (dir > 0 ? along : I.len[e]! - along) - L.s0)); this.off = this.offTarget = 0; this.extend(); }
  get leg(): Leg { return this.legs[0]!; }
  get lanes(): number { const l = this.leg, q = lanesOf(this.net.I, l.e); return (l.dir > 0 ? q.f : q.b).length; }
  get limit(): number { return this.net.speed[this.leg.e]!; }
  /** speed limit of the i-th leg from here */
  net_speed(i: number): number { return this.net.speed[this.legs[Math.min(i, this.n - 1)]!.e]!; }
  /** metres to the end of the current leg, negative inside the junction */
  get toEnd(): number { return this.leg.len - this.s; }
  private extend(): void {
    while (this.n < 4) { const L = this.legs[this.n - 1]!, c = this.net.next(L.e, L.dir, buf); if (!c) break; let i = this.choose ? this.choose(buf, c) : -1; if (i < 0) i = Math.floor(this.rand() * c); const q = buf[i]!, N = this.legs[this.n]!; const from = L.dir > 0 ? lanesOf(this.net.I, L.e).f.length : lanesOf(this.net.I, L.e).b.length, set = q.dir > 0 ? lanesOf(this.net.I, q.e).f.length : lanesOf(this.net.I, q.e).b.length; this.setLeg(N, q.e, q.dir, from === set ? L.lane : L.lane === from - 1 ? set - 1 : L.lane); this.legPose(L, L.len, A); this.legPose(N, 0, B); L.gap = Math.max(0.2, Math.hypot(B.x - A.x, B.z - A.z) * (1 + 0.12 * (1 - Math.max(-1, Math.min(1, A.fx * B.fx + A.fz * B.fz))))); this.n++; }
  }
  private legPose(L: Leg, s: number, o: Pose): void { const I = this.net.I, set = L.dir > 0 ? lanesOf(I, L.e).f : lanesOf(I, L.e).b, al = L.dir > 0 ? L.s0 + s : I.len[L.e]! - L.s0 - s, q = edgeAt(I, L.e, al, set[L.lane] ?? 0); o.x = q.x; o.y = q.y; o.z = q.z; o.fx = q.fx * L.dir; o.fz = q.fz * L.dir; }
  /** Pose `ahead` metres further on. False when the road ends before that (o = end of the road). */
  pose(ahead: number, o: Pose): boolean {
    let s = this.s + ahead, i = 0; for (;;) {
      const L = this.legs[i]!; if (s <= L.len || i >= this.n - 1) { this.legPose(L, Math.max(0, Math.min(L.len, s)), o); if (this.off) { o.x += o.fz * this.off; o.z -= o.fx * this.off; } return s <= L.len + 0.01; } s -= L.len;
      if (s < L.gap) { this.legPose(L, L.len, A); this.legPose(this.legs[i + 1]!, 0, B); const t = s / L.gap, m = L.gap, t2 = t * t, t3 = t2 * t, h0 = 2 * t3 - 3 * t2 + 1, h1 = t3 - 2 * t2 + t, h2 = -2 * t3 + 3 * t2, h3 = t3 - t2; o.x = h0 * A.x + h1 * m * A.fx + h2 * B.x + h3 * m * B.fx; o.z = h0 * A.z + h1 * m * A.fz + h2 * B.z + h3 * m * B.fz; o.y = A.y + (B.y - A.y) * t; const d0 = 6 * t2 - 6 * t, d1 = 3 * t2 - 4 * t + 1, d3 = 3 * t2 - 2 * t; const fx = (d0 * (A.x - B.x)) / m + d1 * A.fx + d3 * B.fx, fz = (d0 * (A.z - B.z)) / m + d1 * A.fz + d3 * B.fz, l = Math.hypot(fx, fz) || 1; o.fx = fx / l; o.fz = fz / l; if (this.off) { o.x += o.fz * this.off; o.z -= o.fx * this.off; } return true; } s -= L.gap; i++;
    }
  }
  /** Moves on; false at a dead end. */
  advance(ds: number): boolean { this.s += ds; let L = this.legs[0]!; while (this.s >= L.len + L.gap) { if (this.n < 2) { this.s = L.len; return false; } this.s -= L.len + L.gap; const f = this.legs.shift()!; this.legs.push(f); this.n--; this.extend(); L = this.legs[0]!; } return true; }
  /** Changes the lane without a jump: the offset runs out over time (see glide). d = +1 to the left (inner) lane, -1 to the right. */
  change(d: 1 | -1): boolean { const L = this.leg, I = this.net.I, set = L.dir > 0 ? lanesOf(I, L.e).f : lanesOf(I, L.e).b, to = L.lane - d; if (to < 0 || to >= set.length || this.s > L.len) return false; const w = (set[L.lane]! - set[to]!) * L.dir; L.lane = to; this.off += w; const keep = this.off; this.n = 1; this.extend(); this.off = keep; return true; }
  glide(dt: number, speed: number): void { const d = this.offTarget - this.off, m = Math.max(0.35, Math.min(2.6, speed * 0.16)) * dt * Math.min(1, 0.25 + Math.abs(d)); this.off += Math.max(-m, Math.min(m, d)); }
  /** Sharpest bend within the next metres as the speed allowed there (m/s) for a given sideways grip. */
  safeSpeed(ahead: number, grip: number, brake: number, P: Pose, Q: Pose): number { let v = 99; const st = Math.max(5, ahead / 8); this.pose(0, P); for (let d = st; d <= ahead; d += st) { const ok = this.pose(d, Q), c = Math.max(-1, Math.min(1, P.fx * Q.fx + P.fz * Q.fz)), k = Math.acos(c) / st, lim = k > 0.002 ? Math.sqrt(grip / k) : 99; v = Math.min(v, Math.sqrt(lim * lim + 2 * brake * Math.max(0, d - st))); if (!ok) { v = Math.min(v, Math.sqrt(2 * brake * Math.max(0, d - st))); break; } P.fx = Q.fx; P.fz = Q.fz; } return v; }
}
