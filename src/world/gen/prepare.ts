// Between the drawing and the graph: profile changes get a place of their own, roundabouts are declared, and no driver may ever be trapped in a one-way maze.
import { clamp } from '../../core/math.ts';
import { poseAt } from './geom.ts';
import { flip } from './names.ts';
import { profileOf, type Net, type NodeKind, type RPath } from './net.ts';
import type { ProfileKey } from './profiles.ts';

/** Marks the junction nearest to (x, z) as a roundabout with the given outer radius. */
export function roundabout(net: Net, x: number, z: number, r: number, name: string): void {
  let best = 60, id = -1; const live = new Set<number>(); for (const p of net.paths) if (!p.dead && !p.express) for (const c of p.cuts) live.add(c.node);
  for (const n of net.nodes) if (n.kind === 'cross' && live.has(n.id)) { const d = Math.hypot(n.x - x, n.z - z); if (d < best) { best = d; id = n.id; } }
  if (id < 0) { net.note(`no junction for the roundabout ${name}`); return; } net.nodes[id].kind = 'round'; net.nodes[id].r = r;
}

/** Profile schedule as a clean list of intervals that cover the whole path; changes sit on junctions where one is near, elsewhere on a joint of their own. */
export function settleProfiles(net: Net): void {
  for (const p of net.paths) {
    if (p.dead) continue; const L = p.line.len; if (!p.line.closed) { const has = (s: number): boolean => p.cuts.some((c) => Math.abs(c.s - s) < 1); for (const s of [0, L]) if (!has(s)) { const q = poseAt(p.line, s); p.cuts.push({ s, node: net.node(q.x, q.z, 'end') }); } }
    p.cuts.sort((a, b) => a.s - b.s); const c = p.cuts; if (!p.line.closed) { c[0].s = 0; c[c.length - 1].s = L; } if (!p.sched.length) continue;
    const at = [...new Set(p.sched.flatMap((q) => [q.s0, q.s1]).filter((s) => s > 1 && s < L - 1))].sort((a, b) => a - b), key = (s: number): ProfileKey => { for (const q of p.sched) if (s >= q.s0 && s < q.s1) return q.prof; return p.prof; };
    let seg: { s0: number; s1: number; prof: ProfileKey }[] = []; const lim = [0, ...at, L]; for (let i = 0; i + 1 < lim.length; i++) { const prof = key((lim[i] + lim[i + 1]) / 2), last = seg[seg.length - 1]; if (last && last.prof === prof) last.s1 = lim[i + 1]; else seg.push({ s0: lim[i], s1: lim[i + 1], prof }); }
    const firm = c.filter((k) => ['cross', 'round', 'joint'].includes(net.nodes[k.node].kind) || k.s < 1 || k.s > L - 1), solid = p.cover.length > 0;
    for (let i = 0; i + 1 < seg.length; i++) { const s = seg[i].s1; let b = p.express ? 14 : solid && seg.some((q) => q.prof === 'underpass') ? 12 : 60, t = s; for (const k of firm) if (Math.abs(k.s - s) < b) { b = Math.abs(k.s - s); t = k.s; }
      if (p.express) for (const k of c) if (Math.abs(k.s - t) < 26) t = k.s + (t < k.s ? -26 : 26); // never on top of a merge
      seg[i].s1 = seg[i + 1].s0 = t; }
    seg = seg.filter((q) => q.s1 - q.s0 > 6 || q.s0 <= 0); for (let i = 0; i < seg.length; i++) { seg[i].s0 = i ? seg[i - 1].s1 : 0; } seg[seg.length - 1].s1 = L; p.sched = seg;
    for (let i = 0; i + 1 < seg.length; i++) { const s = seg[i].s1; if (!p.cuts.some((k) => Math.abs(k.s - s) < 1)) net.cut(p, s, -1, 'joint'); else { const k = p.cuts.find((q) => Math.abs(q.s - s) < 1)!; seg[i].s1 = seg[i + 1].s0 = k.s; } }
    if (p.line.closed && seg.length > 1 && !p.cuts.some((k) => k.s < 1 || k.s > L - 1)) net.cut(p, 0, -1, 'joint');
  }
}

/* ------------------------------------------------ one-way streets ------------------------------------------------ */
/** One piece of road between two nodes; a0 / a1 = yaw with which one leaves node a / node b into it. */
export interface Link { a: number; b: number; a0: number; a1: number; f: boolean; r: boolean }
/** Strongly connected parts of the network as a driver sees it. State 2k = driving link k from a to b, 2k + 1 = the other way.
 *  `strict(n)` = no sharp turns possible at node n (merges, dual carriageways). Returns the component of every state (-1 = nobody drives there) and the biggest one. */
export function driveComponents(links: Link[], nodes: number, strict: (n: number) => boolean): { comp: Int32Array; main: number; next: number[][] } {
  const N = links.length * 2, out: number[][] = Array.from({ length: nodes }, () => []), next: number[][] = Array.from({ length: N }, () => []);
  links.forEach((l, k) => { if (l.f) out[l.a].push(2 * k); if (l.r) out[l.b].push(2 * k + 1); });
  const turn = (a: number, b: number): number => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  links.forEach((l, k) => { for (const d of [0, 1]) { if (!(d ? l.r : l.f)) continue; const n = d ? l.a : l.b, arrive = (d ? l.a0 : l.a1) + Math.PI, s = strict(n), o = out[n]; let any = false; for (const m of o) { if (m >> 1 === k) continue; const q = links[m >> 1], leave = m & 1 ? q.a1 : q.a0; if (turn(arrive, leave) < (s ? 1.2 : 2.9)) { next[2 * k + d].push(m); any = true; } } if (!any && !s) for (const m of o) if (m >> 1 === k) next[2 * k + d].push(m); } }); // turning round is only for dead ends
  // Tarjan, iterative
  const comp = new Int32Array(N).fill(-1), low = new Int32Array(N), num = new Int32Array(N).fill(-1), st: number[] = [], on = new Uint8Array(N), size: number[] = []; let cnt = 0, nc = 0;
  for (let r = 0; r < N; r++) { if (num[r] >= 0 || !(r & 1 ? links[r >> 1].r : links[r >> 1].f)) continue; const call: [number, number][] = [[r, 0]]; num[r] = low[r] = cnt++; st.push(r); on[r] = 1;
    while (call.length) { const top = call[call.length - 1], v = top[0]; if (top[1] < next[v].length) { const w = next[v][top[1]++]; if (num[w] < 0) { num[w] = low[w] = cnt++; st.push(w); on[w] = 1; call.push([w, 0]); } else if (on[w]) low[v] = Math.min(low[v], num[w]); } else { call.pop(); if (call.length) { const u = call[call.length - 1][0]; low[u] = Math.min(low[u], low[v]); } if (low[v] === num[v]) { let c = 0, w = -1; do { w = st.pop()!; on[w] = 0; comp[w] = nc; c++; } while (w !== v); size.push(c); nc++; } } } }
  let main = 0; for (let i = 1; i < size.length; i++) if (size[i] > size[main]) main = i; return { comp, main, next };
}
function linksOf(net: Net): { links: Link[]; own: RPath[] } {
  const links: Link[] = [], own: RPath[] = []; for (const p of net.paths) { if (p.dead) continue; const c = p.cuts, n = c.length, L = p.line.len; for (let i = 0; i < (p.line.closed ? n : n - 1); i++) { const s0 = c[i].s, s1 = i + 1 < n ? c[i + 1].s : c[0].s + L, r = Math.min(14, (s1 - s0) * 0.4), A = poseAt(p.line, s0), B = poseAt(p.line, s0 + r), C = poseAt(p.line, s1), D = poseAt(p.line, s1 - r), q = profileOf(p, clamp((s0 + s1) / 2, 0, L)); links.push({ a: c[i].node, b: c[(i + 1) % n].node, a0: Math.atan2(B.x - A.x, B.z - A.z), a1: Math.atan2(D.x - C.x, D.z - C.z), f: q.lanesF > 0, r: q.lanesB > 0 }); own.push(p); } }
  return { links, own };
}
const TWO_WAY: Partial<Record<ProfileKey, ProfileKey>> = { midOneWay: 'midStreet', coreOneWay: 'coreStreet', neonLane: 'neonStreet', coreAlley: 'service', alley: 'service' };
/** Turns one-way streets round, or makes them two-way, until every street can be reached and left again. */
export function freeTraps(net: Net): { flipped: number; widened: number; left: string[] } {
  let flipped = 0, widened = 0; const tried = new Set<number>(), strict = (n: number): boolean => net.nodes[n].kind === 'merge' || net.nodes[n].kind === 'joint', skip = (p: RPath): boolean => p.tag === 'track' || p.tag === 'runway';
  const count = (): { bad: Map<RPath, number>; total: number } => { const { links, own } = linksOf(net), { comp, main } = driveComponents(links, net.nodes.length, strict), bad = new Map<RPath, number>(); let total = 0; links.forEach((l, k) => { if (skip(own[k])) return; const n = (l.f && comp[2 * k] !== main ? 1 : 0) + (l.r && comp[2 * k + 1] !== main ? 1 : 0); if (n) { bad.set(own[k], (bad.get(own[k]) ?? 0) + n); total += n; } }); return { bad, total }; };
  let now = count(); for (let round = 0; round < 60 && now.total; round++) {
    const p = [...now.bad.keys()].filter((q) => q.tag === 'grid' && TWO_WAY[q.prof]).sort((a, b) => a.id - b.id).find((q) => !tried.has(q.id)); if (!p) break; tried.add(p.id); flip(p); const t = count(); if (t.total < now.total) { flipped++; now = t; continue; } flip(p); p.prof = TWO_WAY[p.prof]!; widened++; now = count();
  }
  return { flipped, widened, left: [...now.bad.keys()].map((p) => `${p.name} (${p.tag})`) };
}
export const nodeKindCount = (net: Net): Record<NodeKind, number> => { const o = {} as Record<NodeKind, number>; for (const n of net.nodes) o[n.kind] = (o[n.kind] ?? 0) + 1; return o; };
