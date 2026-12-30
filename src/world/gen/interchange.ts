// Standard interchanges, built from the same few ideas everywhere: extra lanes beside the main road, arcs, and "over" or "under".
// Local frame of an interchange: w = metres along the traffic on the near side, v = metres towards the side where the other road comes from.
import { nearest, offsetAt, poseAt, type Line } from './geom.ts';
import { PROF, PROFILES, laneOffsets, type ProfileKey } from './profiles.ts';
import { profileOf, type Attach, type Net, type RPath } from './net.ts';
import { Track } from './macro.ts';

export const RANK = { street: 0, under: 1, main: 2, over: 3 } as const;
const SPLIT = 40;                                          // distance from the end of the minor road to the first ramp nose
const RISE = 7.2;                                          // height a crossing ramp gains or loses against the main road (road surface to road surface)
export const station = (p: RPath | Line, x: number, z: number): number => nearest('line' in p ? p.line : p, x, z).s;
const lane0 = (k: ProfileKey): number => laneOffsets(PROFILES[PROF[k]]).f[0];

/** Height track of a ramp from the two ends, with a hump (+) or dip (-) of `rise` metres centred at station `at`, or passing height `abs` there. */
export function rampHeights(p: RPath, yA: number, yB: number, at = -1, rise = 0, abs = NaN): Track {
  const L = p.line.len, a = p.a?.lane ?? 0, b = L - (p.b?.lane ?? 0), mix = (s: number): number => yA + (yB - yA) * Math.max(0, Math.min(1, (s - a) / Math.max(1, b - a)));
  const pts: [number, number][] = [[0, yA], [a + 1, mix(a)]]; if (!Number.isNaN(abs)) pts.push([at - 24, abs], [at + 24, abs]); else if (rise) { pts.push([at - 26, mix(at - 26) + rise], [at + 26, mix(at + 26) + rise]); } else pts.push([(a + b) / 2, mix((a + b) / 2)]); pts.push([b - 1, mix(b)], [L, yB]); return new Track(pts.filter((q) => q[0] >= 0 && q[0] <= L));
}

export interface TeeOpts { split?: number; rOver?: number; rUnder?: number; rTurn?: number; reach?: number; near?: number; prof?: ProfileKey; ramp?: ProfileKey; names?: [string, string, string, string]; lane?: number; swap?: boolean }
/** Three-way motorway junction without loops: the road `minor` ends at `main`. Traffic from the minor road that turns left flies over, traffic from the far carriageway dives under (or the other way round with `swap`).
 *  The minor road is cut back to its split node; two-lane connectors carry on from there. */
export function tee(net: Net, main: RPath, minor: RPath, end: 0 | 1, o: TeeOpts = {}): { over: RPath; under: RPath; right: RPath; leave: RPath; sMain: number } {
  const axis = minor.line, tip = poseAt(axis, end ? axis.len : 0), hit = nearest(main.line, tip.x, tip.z), sH = hit.s, back = poseAt(axis, end ? axis.len - 120 : 120), side = nearest(main.line, back.x, back.z).side as 1 | -1, dn = -side as 1 | -1;
  const split = o.split ?? 255, reach = o.reach ?? 350, near = o.near ?? 235, lane = o.lane ?? 110, conn = o.prof ?? 'connector', rk = o.ramp ?? 'ramp', nm = o.names ?? [`${main.name} link`, `${minor.name} link`, `${main.name} on-ramp`, `${minor.name} exit`];
  const sM = end ? axis.len - split : split; if (end) net.trim(minor, 0, sM); else net.trim(minor, sM, axis.len); const sEnd = end ? minor.line.len : 0, mp = profileOf(minor, sEnd), mo = laneOffsets(mp), c0 = lane0(conn);
  // towards the main road the minor road's own forward lanes are used when it ends there, its backward lanes when it starts there
  const offIn = end ? mo.f[0] - c0 : mo.b[0] + c0, offOut = end ? mo.b[0] + c0 : mo.f[0] - c0, dirIn = (end ? 1 : -1) as 1 | -1, node = net.node(poseAt(axis, sM).x, poseAt(axis, sM).z, 'merge'); minor.cuts.push({ s: sEnd, node }); minor.ends[end] = 'join';
  const rO = o.rOver ?? 105, rU = o.rUnder ?? 105, rT = o.rTurn ?? 80, yM = minor.y!.at(sM), yH = (w: number): number => main.y!.at(sH + dn * w);
  if (!end) minor.y = shift(minor.y!, sM); // stations moved with the cut
  const M = (off: number, dir: 1 | -1, par: number): Attach => ({ on: minor, s: sEnd, side: (off > 0 ? 1 : -1) as 1 | -1, par, lane: 0, off, dir, axis, as: sM });
  const over = net.ramp(nm[0], conn, M(offIn, dirIn, split - rO - 24), null, { on: main, s: sH - dn * reach, side: -side as 1 | -1, par: reach - rO - 14, lane }, { rank: o.swap ? RANK.under : RANK.over, r: rO });
  const under = net.ramp(nm[1], conn, { on: main, s: sH + dn * reach, side: -side as 1 | -1, par: reach - rU - 14, lane }, null, M(offOut, -dirIn as 1 | -1, split - rU - 24), { rank: o.swap ? RANK.over : RANK.under, r: rU });
  const crossO = nearest(over.line, ...offsetAt(main.line, sH - dn * 40, 0)).s, crossU = nearest(under.line, ...offsetAt(main.line, sH + dn * 40, 0)).s;
  const up = o.swap ? -RISE : RISE, mH = main.y!.at(sH); over.y = rampHeights(over, yM, yH(-reach), crossO, 0, mH + up); under.y = rampHeights(under, yH(reach), yM, crossU, 0, mH - up);
  const right = net.ramp(nm[2], rk, { on: over, s: SPLIT, side: -1, par: Math.max(36, split - rT - 70 - SPLIT), lane: 34 }, null, { on: main, s: sH + dn * near, side, par: near - rT - 24, lane }, { rank: RANK.main, r: rT });
  const leave = net.ramp(nm[3], rk, { on: main, s: sH - dn * near, side, par: near - rT - 24, lane }, null, { on: under, s: under.line.len - SPLIT, side: -1, par: Math.max(36, split - rT - 70 - SPLIT), lane: 34 }, { rank: RANK.main, r: rT });
  right.y = rampHeights(right, yM, yH(near)); leave.y = rampHeights(leave, yH(-near), yM);
  return { over, under, right, leave, sMain: sH };
}
const shift = (t: Track, by: number): Track => new Track(t.s.map((s, i) => [s - by, t.v[i]] as [number, number]));

export interface TrumpetOpts { loop?: number; reach?: number; near?: number; names?: [string, string, string, string]; ramp?: ProfileKey; lane?: number; outer?: number }
/** Classic trumpet: the minor road crosses above the main road, one loop and one wide sweep on the far side. */
export function trumpet(net: Net, main: RPath, minor: RPath, end: 0 | 1, o: TrumpetOpts = {}): { loop: RPath; sweep: RPath; right: RPath; leave: RPath; sMain: number } {
  const axis = minor.line, tip = poseAt(axis, end ? axis.len : 0), sH = nearest(main.line, tip.x, tip.z).s, back = poseAt(axis, end ? axis.len - 120 : 120), side = nearest(main.line, back.x, back.z).side as 1 | -1, dn = -side as 1 | -1;
  const R = o.loop ?? 62, reach = o.reach ?? 360, near = o.near ?? 260, lane = o.lane ?? 110, rk = o.ramp ?? 'countryRamp', nm = o.names ?? [`${minor.name} loop`, `${main.name} sweep`, `${main.name} on-ramp`, `${minor.name} exit`], mw = profileOf(main, sH), hw = PROFILES[PROF[rk]];
  const F = (w: number, v: number): [number, number] => offsetAt(main.line, sH + dn * w, side * v), edge = (side > 0 ? mw.wR : mw.wL) + hw.wL;
  // carry the minor road straight over to its split node; the far side is laid out in the skewed frame of the two roads
  const h = poseAt(axis, end ? axis.len : 0), mt = poseAt(main.line, sH), ox = end ? h.dx : -h.dx, oz = end ? h.dz : -h.dz, G = (w: number, v: number): [number, number] => [mt.x + dn * w * mt.dx - v * ox, mt.z + dn * w * mt.dz - v * oz], beyond = edge + 30, ex = h.x + h.dx * (end ? beyond : -beyond), ez = h.z + h.dz * (end ? beyond : -beyond), y0 = minor.y!, n = axis.n, xs = [...axis.x], zs = [...axis.z]; for (let k = 1; k <= 10; k++) { const x = h.x + ((ex - h.x) * k) / 10, z = h.z + ((ez - h.z) * k) / 10; if (end) { xs.push(x); zs.push(z); } else { xs.unshift(x); zs.unshift(z); } } void n;
  net.reline(minor, { ...lineOf(xs, zs) }); if (!end) minor.y = shift(y0, -beyond); const L = minor.line.len, sEnd = end ? L : 0, mp = profileOf(minor, sEnd), mo = laneOffsets(mp), c0 = lane0(rk), node = net.node(ex, ez, 'merge'); minor.cuts.push({ s: sEnd, node }); minor.ends[end] = 'join';
  const mid = (a: number[]): number => a.reduce((p, c) => p + c, 0) / a.length, offIn = end ? mid(mo.f) - c0 : mid(mo.b) + c0, offOut = end ? mid(mo.b) + c0 : mid(mo.f) - c0, dirIn = (end ? 1 : -1) as 1 | -1, yM = minor.y!.at(sEnd), yH = (w: number): number => main.y!.at(sH + dn * w);
  const M = (off: number, dir: 1 | -1, par: number): Attach => ({ on: minor, s: sEnd, side: (off > 0 ? 1 : -1) as 1 | -1, par, lane: 0, off, dir, axis: minor.line, as: sEnd });
  const skew = 1 / Math.max(0.6, Math.abs(mt.dx * oz - mt.dz * ox)), D = 2 * R * skew; // a loop between two roads that do not cross squarely needs longer sides
  const v1 = -(edge + D), w0 = -Math.abs(offOut), out = o.outer ?? 46, wEnd = w0 - D - out - 120, sweepEnd = Math.max(reach, -wEnd + 90 + lane);
  const loop = net.ramp(nm[0], rk, { on: main, s: sH + dn * 150, side: -side as 1 | -1, par: 150 + R - w0 - 6, lane }, [[...F(w0 - D, -edge), R], [...G(w0 - D, v1), R], [...G(w0, v1), R]], M(offOut, -dirIn as 1 | -1, 12), { rank: RANK.main, r: R, ease: 18 });
  const sweep = net.ramp(nm[1], rk, M(offIn, dirIn, 12), [[...G(Math.abs(offIn), v1 - out), R + 24], [...G(w0 - D - out, v1 - out), R + 24], [...F(wEnd, -edge), 260]], { on: main, s: sH - dn * sweepEnd, side: -side as 1 | -1, par: sweepEnd + wEnd - 60, lane }, { rank: RANK.main, r: 90, ease: 30 });
  loop.y = rampHeights(loop, yH(150), yM); sweep.y = rampHeights(sweep, yM, yH(-sweepEnd));
  const at = (d: number): number => (end ? sEnd - beyond - d : beyond + d), inSide = (end ? -1 : 1) as 1 | -1;
  const right = net.ramp(nm[2], rk, { on: minor, s: at(near), side: inSide, par: 90, lane: 80 }, null, { on: main, s: sH + dn * near, side, par: near - 110, lane }, { rank: RANK.main, r: 90 });
  const leave = net.ramp(nm[3], rk, { on: main, s: sH - dn * near, side, par: near - 110, lane }, null, { on: minor, s: at(near), side: -inSide as 1 | -1, par: 90, lane: 80 }, { rank: RANK.main, r: 90 });
  right.y = rampHeights(right, minor.y!.at(at(near)), yH(near)); leave.y = rampHeights(leave, yH(-near), minor.y!.at(at(near)));
  return { loop, sweep, right, leave, sMain: sH };
}
import { lineFrom } from './geom.ts';
const lineOf = (xs: number[], zs: number[]): Line => lineFrom(xs, zs);

export interface DiamondOpts { d?: number | [number, number]; len?: number; lane?: number; ramp?: ProfileKey; r?: number; skip?: ('offR' | 'onR' | 'offL' | 'onL')[]; names?: string; lead?: number; ground: (x: number, z: number) => number }
/** Four ramps between an expressway and a surface road that crosses it without a junction. Each side gets one ramp terminal at lateral distance d. */
export function diamond(net: Net, main: RPath, cross: RPath, x: number, z: number, o: DiamondOpts): { sMain: number; sCross: number } {
  const sH = station(main, x, z), sX = station(cross, ...offsetAt(main.line, sH, 0)), len = o.len ?? 300, lane = o.lane ?? 100, rk = o.ramp ?? 'ramp', skip = o.skip ?? [], hw = PROFILES[PROF[rk]].wL;
  for (const side of [-1, 1] as const) {
    const D = Array.isArray(o.d) ? o.d[side < 0 ? 0 : 1] : (o.d ?? 60), dir = -side as 1 | -1, tag = side < 0 ? 'R' : 'L', lead = o.lead ?? 70;
    // terminal: where the cross road is D metres away from the main road on this side
    let sT = sX, bestE = 1e9; for (let s = Math.max(0, sX - 260); s <= Math.min(cross.line.len, sX + 260); s += 1) { const p = poseAt(cross.line, s), q = nearest(main.line, p.x, p.z, sH - 300, sH + 300); if (q.side !== side) continue; const e = Math.abs(q.d - D) + Math.abs(s - sX) * 0.02; if (e < bestE) { bestE = e; sT = s; } }
    const T = poseAt(cross.line, sT), wT = nearest(main.line, T.x, T.z, sH - 300, sH + 300).s - sH, edge = (side < 0 ? profileOf(main, sH).wR : profileOf(main, sH).wL) + hw, F = (w: number, v: number): [number, number] => offsetAt(main.line, sH + dir * w, side * v), t0 = dir * wT, yT = net.wish(cross, sT, o.ground(T.x, T.z));
    if (!skip.includes(`off${tag}`)) { const p = net.ramp(`${o.names ?? cross.name} exit`, rk, { on: main, s: sH - dir * len, side, par: lane, lane }, [[...F(t0 - lead - 62, edge + 5), 190], [...F(t0 - lead, D), 120]], { on: cross, s: sT }, { rank: RANK.main, r: o.r ?? 140 }); p.y = rampHeights(p, main.y!.at(sH - dir * len), yT); }
    if (!skip.includes(`on${tag}`)) { const p = net.ramp(`${o.names ?? cross.name} on-ramp`, rk, { on: cross, s: sT }, [[...F(t0 + lead, D), 120], [...F(t0 + lead + 62, edge + 5), 190]], { on: main, s: sH + dir * len, side, par: lane, lane }, { rank: RANK.main, r: o.r ?? 140 }); p.y = rampHeights(p, yT, main.y!.at(sH + dir * len)); }
  }
  return { sMain: sH, sCross: sX };
}

/** Straight ramp between an elevated expressway and the avenue that runs below it in the same direction. `kind` as seen from the expressway. sMain = station of the merge node on it. */
export function slip(net: Net, main: RPath, avenue: RPath, sMain: number, side: 1 | -1, kind: 'off' | 'on', o: { drop?: number; lane?: number; laneAve?: number; name?: string; ground: (x: number, z: number) => number; ramp?: ProfileKey; shiftOut?: number }): RPath {
  const dir = -side as 1 | -1, lane = o.lane ?? 90, laneA = o.laneAve ?? 50, drop = o.drop ?? 230, total = lane + drop + laneA, far = kind === 'off' ? sMain + dir * total : sMain - dir * total, q = offsetAt(main.line, far, 0), near = nearest(avenue.line, q[0], q[1]); { const c = avenue.cuts.find((k) => net.nodes[k.node].kind === 'merge' && Math.abs(k.s - near.s) < 16); if (c) { const v = poseAt(avenue.line, c.s); near.s = c.s; near.x = v.x; near.z = v.z; } } // both ramps of a pair meet the avenue at one node
  const qa = poseAt(main.line, far), pa = poseAt(avenue.line, near.s), same = qa.dx * pa.dx + qa.dz * pa.dz > 0, sideA = (same ? side : -side) as 1 | -1, yA = avenue.y ? avenue.y.at(near.s) : o.ground(near.x, near.z);
  const m: Attach = { on: main, s: sMain, side, par: lane, lane }, a: Attach = { on: avenue, s: near.s, side: sideA, par: laneA, lane: laneA }, out = o.shiftOut ?? 0, mid: number[][] = []; const rk = o.ramp ?? 'ramp', hw = PROFILES[PROF[rk]].wL, eM = (side > 0 ? profileOf(main, sMain).wL : profileOf(main, sMain).wR) + hw, ap = profileOf(avenue, near.s), eA = (sideA > 0 ? ap.wL : ap.wR) + hw, sg = kind === 'off' ? 1 : -1;
  for (const f of [0.22, 0.5, 0.78]) { const w = lane + drop * f, v = eM + (eA - eM) * f + out * Math.sin(Math.PI * f); mid.push([...offsetAt(main.line, sMain + dir * sg * w, side * v), 500]); }
  const p = kind === 'off' ? net.ramp(o.name ?? `${avenue.name} exit`, rk, m, mid, a, { rank: RANK.under, r: 400 }) : net.ramp(o.name ?? `${main.name} on-ramp`, rk, a, mid.reverse(), m, { rank: RANK.under, r: 400 });
  p.y = kind === 'off' ? rampHeights(p, main.y!.at(sMain), yA) : rampHeights(p, yA, main.y!.at(sMain)); return p;
}

/** Parking area beside an expressway: exit, plaza, entry. */
export function restArea(net: Net, main: RPath, sMain: number, side: 1 | -1, name: string, o: { depth?: number; plaza?: number; lane?: number; approach?: number; y?: number; ramp?: ProfileKey } = {}): RPath {
  const dir = -side as 1 | -1, D = o.depth ?? 48, P = o.plaza ?? 150, lane = o.lane ?? 100, ap = o.approach ?? 130, rk = o.ramp ?? 'countryRamp', F = (w: number, v: number): [number, number] => offsetAt(main.line, sMain + dir * w, side * v), hw = PROFILES[PROF[rk]].wL, edge = (side > 0 ? profileOf(main, sMain).wL : profileOf(main, sMain).wR) + hw;
  const half = P / 2, y0 = o.y ?? main.y!.at(sMain), pts: number[][] = []; for (let k = 0; k <= 6; k++) pts.push([...F(-half + (P * k) / 6, D), 900]); const plaza = net.road(name, 'restArea', pts, { r: 900, ease: 0, express: true, rank: RANK.main, ends: ['join', 'join'], tag: 'rest' }), pa = poseAt(plaza.line, 0), pb = poseAt(plaza.line, plaza.line.len); plaza.y = new Track([[0, y0], [plaza.line.len, y0]]);
  const sOff = sMain + dir * -(half + ap + lane), sOn = sMain + dir * (half + ap + lane);
  const off = net.ramp(`${name} entry`, rk, { on: main, s: sOff, side, par: lane, lane }, [[...F(-half - ap + 34, edge + 4), 220], [...F(-half - 34, D), 140]], { x: pa.x, z: pa.z, hx: pa.dx, hz: pa.dz }, { rank: RANK.main, r: 140 });
  const on = net.ramp(`${name} way out`, rk, { x: pb.x, z: pb.z, hx: pb.dx, hz: pb.dz }, [[...F(half + 34, D), 140], [...F(half + ap - 34, edge + 4), 220]], { on: main, s: sOn, side, par: lane, lane }, { rank: RANK.main, r: 140 });
  const nA = net.node(pa.x, pa.z, 'joint'), nB = net.node(pb.x, pb.z, 'joint'); plaza.cuts.push({ s: 0, node: nA }, { s: plaza.line.len, node: nB }); off.cuts.push({ s: off.line.len, node: nA }); on.cuts.push({ s: 0, node: nB }); on.cuts.sort((a, b) => a.s - b.s); for (const q of [off, on]) q.ends = ['join', 'join'];
  off.y = rampHeights(off, main.y!.at(sOff), y0); on.y = rampHeights(on, y0, main.y!.at(sOn)); return plaza;
}
