// Turns the surface roads into a planar map and finds its faces: the superblocks that streets.ts fills, and later the city blocks for the lots.
import { crossings, poseAt, polyArea, type Pose } from './geom.ts';
import type { Net, RPath } from './net.ts';

/** One boundary segment of a face, on path p between stations s0 and s1 (running along or against the path). The face lies on its left. */
export interface FaceSeg { p: RPath; s0: number; s1: number }
export interface Face { segs: FaceSeg[]; pts: number[]; seg: number[]; st: number[]; area: number } // outline points x,z; for every point the segment it starts and its station on that path

interface Half { p: RPath; s0: number; s1: number; from: number; to: number; ang: number; twin: number; next: number; used: boolean }
/** \`keep\` decides which roads (and which stretches of them) take part. */
export function faces(net: Net, keep: (p: RPath) => boolean): Face[] {
  const P = net.paths.filter((p) => !p.dead && keep(p)), cuts = new Map<RPath, { s: number; node: number }[]>(); let virt = net.nodes.length; for (const p of P) cuts.set(p, p.cuts.map((c) => ({ s: c.s, node: c.node })));
  for (let i = 0; i < P.length; i++) for (let j = i; j < P.length; j++) for (const h of crossings(P[i].line, P[j].line)) { // bridges and underpasses: crossings that are no junctions
    const a = cuts.get(P[i])!, b = cuts.get(P[j])!, ca = a.find((c) => Math.abs(c.s - h.sa) < 5), cb = b.find((c) => Math.abs(c.s - h.sb) < 5); if (ca && cb) continue; const n = ca ? ca.node : cb ? cb.node : virt++; if (!ca) a.push({ s: h.sa, node: n }); if (!cb) b.push({ s: h.sb, node: n });
  }
  const H: Half[] = [], at = new Map<number, number[]>(), q: Pose = { x: 0, z: 0, dx: 0, dz: 0 }, add = (p: RPath, s0: number, s1: number, a: number, b: number): void => {
    const L = s1 - s0, r = Math.min(9, L * 0.4), i = H.length; poseAt(p.line, s0, q); const ax = q.x, az = q.z; poseAt(p.line, s0 + r, q); const a0 = Math.atan2(q.x - ax, q.z - az); poseAt(p.line, s1, q); const bx = q.x, bz = q.z; poseAt(p.line, s1 - r, q); const a1 = Math.atan2(q.x - bx, q.z - bz);
    H.push({ p, s0, s1, from: a, to: b, ang: a0, twin: i + 1, next: -1, used: false }, { p, s0: s1, s1: s0, from: b, to: a, ang: a1, twin: i, next: -1, used: false }); for (const [n, h] of [[a, i], [b, i + 1]]) { let l = at.get(n); if (!l) at.set(n, (l = [])); l.push(h); }
  };
  for (const p of P) { const c = cuts.get(p)!.sort((a, b) => a.s - b.s); for (let k = 0; k + 1 < c.length; k++) if (c[k + 1].s - c[k].s > 0.5) add(p, c[k].s, c[k + 1].s, c[k].node, c[k + 1].node); if (p.line.closed && c.length) add(p, c[c.length - 1].s, c[0].s + p.line.len, c[c.length - 1].node, c[0].node); }
  // dead ends do not bound anything: strip them
  let again = true; const dead = new Uint8Array(H.length); while (again) { again = false; for (const l of at.values()) { const live = l.filter((h) => !dead[h]); if (live.length === 1) { dead[live[0]] = dead[H[live[0]].twin] = 1; again = true; } } }
  for (const l of at.values()) { const live = l.filter((h) => !dead[h]).sort((a, b) => H[a].ang - H[b].ang); for (let i = 0; i < live.length; i++) { const inn = H[live[i]].twin; H[inn].next = live[(i - 1 + live.length) % live.length]; } } // yaw grows counter-clockwise; the next edge clockwise from the way we came keeps the face on the left
  const out: Face[] = [];
  for (let i = 0; i < H.length; i++) {
    if (H[i].used || dead[i]) continue; const segs: FaceSeg[] = []; let h = i, guard = 0; while (!H[h].used && guard++ < 4000) { H[h].used = true; segs.push({ p: H[h].p, s0: H[h].s0, s1: H[h].s1 }); h = H[h].next; if (h < 0) break; }
    const f = outline(segs); if (f.area > 60) out.push(f);
  }
  return out;
}
/** Samples the boundary of a face. */
export function outline(segs: FaceSeg[], step = 6): Face {
  const pts: number[] = [], seg: number[] = [], st: number[] = [], q: Pose = { x: 0, z: 0, dx: 0, dz: 0 };
  segs.forEach((g, i) => { const L = Math.abs(g.s1 - g.s0), m = Math.max(1, Math.ceil(L / step)); for (let k = 0; k < m; k++) { const s = g.s0 + ((g.s1 - g.s0) * k) / m; poseAt(g.p.line, s, q); pts.push(q.x, q.z); seg.push(i); st.push(s); } });
  return { segs, pts, seg, st, area: polyArea(pts) };
}
