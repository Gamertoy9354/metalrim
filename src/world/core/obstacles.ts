// Solid things of the static world for collisions: buildings (boxes), barriers (wall segments), trees, lamp posts, signals (cylinders). Spatial hash, no loaded chunks needed.
import { armsOf, barrierRuns, lampsOf, signalsOf } from './features.ts';
import { HALF, type Island } from './data.ts';
import type { IslandGround } from './surface.ts';
/** kind 0 building box, 1 wall segment, 2 tree, 3 lamp post, 4 signal, 5 pillar box. Box: a,b = half sizes. Segment: (x,z)-(a,b), nx,nz = normal towards the road. Cylinder: a = radius. */
export interface Solid { id: number; kind: number; x: number; z: number; yaw: number; a: number; b: number; nx: number; nz: number; y0: number; y1: number; down: boolean }
const HC = 32, HN = 256;
export class Obstacles {
  readonly list: Solid[] = []; private cells: Map<number, number[]> = new Map(); private stamp = new Uint32Array(0); private now = 0;
  constructor(I: Island, G: IslandGround) {
    const push = (s: Omit<Solid, 'id' | 'down'>, x0: number, z0: number, x1: number, z1: number): void => { const id = this.list.length; this.list.push({ ...s, id, down: false }); for (let j = Math.floor((z0 + HALF) / HC); j <= Math.floor((z1 + HALF) / HC); j++) for (let i = Math.floor((x0 + HALF) / HC); i <= Math.floor((x1 + HALF) / HC); i++) { const k = j * HN + i; let l = this.cells.get(k); if (!l) this.cells.set(k, (l = [])); l.push(id); } };
    for (let i = 0; i < I.nb; i++) { const o = i * 8, B = I.bld, r = Math.hypot(B[o + 3]!, B[o + 4]!) / 2; push({ kind: 0, x: B[o]!, z: B[o + 1]!, yaw: B[o + 2]!, a: B[o + 3]! / 2, b: B[o + 4]! / 2, nx: 0, nz: 0, y0: B[o + 6]!, y1: B[o + 7]! + B[o + 5]! }, B[o]! - r, B[o + 1]! - r, B[o]! + r, B[o + 1]! + r); }
    const P = I.pts; for (const b of barrierRuns(I)) { const s = I.es[b.e]!, n = I.ec[b.e]!; for (let k = s; k < s + n - 1; k++) { const c0 = I.cum[k]!, c1 = I.cum[k + 1]!, a = Math.max(c0, b.s0), e = Math.min(c1, b.s1); if (e - a < 0.05) continue; const at = (c: number): [number, number, number] => { const u = (c - c0) / (c1 - c0 || 1), fx = I.tx[k]! + (I.tx[k + 1]! - I.tx[k]!) * u, fz = I.tz[k]! + (I.tz[k + 1]! - I.tz[k]!) * u, l = Math.hypot(fx, fz) || 1; return [P[k * 3]! + (P[k * 3 + 3]! - P[k * 3]!) * u + (fz / l) * b.l, P[k * 3 + 2]! + (P[k * 3 + 5]! - P[k * 3 + 2]!) * u - (fx / l) * b.l, P[k * 3 + 1]! + (P[k * 3 + 4]! - P[k * 3 + 1]!) * u]; }; const p = at(a), q = at(e), dx = q[0] - p[0], dz = q[1] - p[1], l = Math.hypot(dx, dz) || 1, sd = b.side || 0; push({ kind: 1, x: p[0], z: p[1], yaw: 0, a: q[0], b: q[1], nx: (-dz / l) * sd, nz: (dx / l) * sd, y0: Math.min(p[2], q[2]) - 0.6, y1: Math.max(p[2], q[2]) + 1 }, Math.min(p[0], q[0]) - 0.5, Math.min(p[1], q[1]) - 0.5, Math.max(p[0], q[0]) + 0.5, Math.max(p[1], q[1]) + 0.5); } }
    for (let i = 0; i < I.nt; i++) { const x = I.tree[i * 4]! / 8, z = I.tree[i * 4 + 1]! / 8; push({ kind: 2, x, z, yaw: 0, a: 0.32, b: 0, nx: 0, nz: 0, y0: -1e3, y1: 1e3 }, x, z, x, z); }
    for (let e = 0; e < I.ne; e++) for (const q of lampsOf(I, e)) if (Math.abs(q.l) > 1) push({ kind: 3, x: q.x, z: q.z, yaw: 0, a: 0.13, b: q.h, nx: 0, nz: 0, y0: q.y - 0.5, y1: q.y + 6 }, q.x, q.z, q.x, q.z);
    const arms = armsOf(I); for (const n of I.nodes) if (n.c === 1) for (const q of signalsOf(I, n.id, arms.get(n.id) ?? [])) push({ kind: 4, x: q.x, z: q.z, yaw: 0, a: 0.15, b: 5.6, nx: 0, nz: 0, y0: q.y - 0.5, y1: q.y + 5 }, q.x, q.z, q.x, q.z);
    this.stamp = new Uint32Array(this.list.length); void G;
  }
  near(x: number, z: number, r: number, out: Solid[]): number { let n = 0; const t = ++this.now; for (let j = Math.floor((z - r + HALF) / HC); j <= Math.floor((z + r + HALF) / HC); j++) for (let i = Math.floor((x - r + HALF) / HC); i <= Math.floor((x + r + HALF) / HC); i++) { const l = this.cells.get(j * HN + i); if (!l) continue; for (let k = 0; k < l.length; k++) { const id = l[k]!; if (this.stamp[id] === t) continue; this.stamp[id] = t; const s = this.list[id]!; if (!s.down) out[n++] = s; } } return n; }
}
