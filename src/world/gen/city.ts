// Rim City by hand: the avenues that give every district its shape. The small streets between them are grown by streets.ts.
import { LOOP, R7, RIM } from './macro.ts';
import { R7_START, type Express } from './express.ts';
import { linePts, nearest, poseAt, reverseLine, subLine, joinLines, easeLine, resample, type Line } from './geom.ts';
import type { ProfileKey } from './profiles.ts';
import type { Net, RPath } from './net.ts';

export interface City { [key: string]: RPath }
const P = (x: number, z: number): [number, number] => [x, z];
/** Stretch of an expressway's own centreline between two points (the short way): for the avenues that run exactly below it. */
function below(l: Line, a: [number, number], b: [number, number]): Line {
  const s0 = nearest(l, a[0], a[1]).s, s1 = nearest(l, b[0], b[1]).s, lo = Math.min(s0, s1), hi = Math.max(s0, s1), p = !l.closed || hi - lo < l.len / 2 ? subLine(l, lo, hi) : joinLines(subLine(l, hi, l.len - 0.01), subLine(l, 0.01, lo));
  return Math.hypot(p.x[0] - a[0], p.z[0] - a[1]) < Math.hypot(p.x[p.n - 1] - a[0], p.z[p.n - 1] - a[1]) ? p : reverseLine(p);
}
const straight = (...p: [number, number][]): Line => resample(linePts(p), 3);
const smooth = (win: number, ...l: Line[]): Line => easeLine(resample(joinLines(...l), 3), win, 2);

/** Changes the profile of a road between two points on it. */
export function stretch(p: RPath, a: [number, number], b: [number, number], prof: ProfileKey): void {
  let s0 = nearest(p.line, a[0], a[1]).s, s1 = nearest(p.line, b[0], b[1]).s; if (s0 > s1) [s0, s1] = [s1, s0]; if (s0 < 8) s0 = -1; if (s1 > p.line.len - 8) s1 = p.line.len + 1; p.sched.push({ s0, s1, prof });
}

export function layCity(net: Net, ex: Express): City {
  const c: City = {}, C1 = LOOP.line, R1 = RIM.line;
  const ave = (key: string, name: string, prof: ProfileKey, pts: number[][] | Line, r = 260): RPath => (c[key] = net.road(name, prof, pts, { r, ease: 40, tag: 'arterial' }));
  /* ---- north - south ---- */
  ave('dock', 'Dock Avenue', 'harbourAve', [[-1690, 1062], [-1652, 1290], [-1650, 1600], [-1612, 2050], [-1618, 2420], [-1650, 2930]]);
  ave('slag', 'Slag Avenue', 'foundryAve', [[-1312, 318], [-1240, 700], [-1222, 1150], [-1252, 1700], [-1222, 2200], [-1214, 2690], [-1196, 3062]]); stretch(c.slag, P(-1240, 1760), P(-1196, 3062), 'midAvenue');
  ave('bessemer', 'Bessemer Avenue', 'ringAvenue', smooth(60, straight(P(-972, 330), P(-938, 700)), below(C1, P(-927, 930), P(-930, 1720)), straight(P(-930, 1800), P(-932, 2040), P(-926, 2690), P(-888, 3088)))); stretch(c.bessemer, P(-930, 2060), P(-888, 3088), 'midAvenue'); stretch(c.bessemer, P(-972, 330), P(-932, 860), 'foundryAve');
  ave('hammer', 'Hammer Avenue', 'midAvenue', [[-590, 285], [-556, 700], [-578, 1000], [-567, 1270]]);
  ave('anvil', 'Anvil Avenue', 'coreAvenue', [[-212, 705], [-190, 1270], [-196, 1560], [-162, 2060], [-186, 2660], [-168, 3080]], 500); stretch(c.anvil, P(-196, 1560), P(-168, 3080), 'midAvenue');
  ave('boulevard', 'Foundry Boulevard', 'grandBlvd', [[118, 705], [106, 1100], [110, 1560], [97, 2050], [110, 2652], [112, 3074]], 900); stretch(c.boulevard, P(97, 2010), P(110, 2690), 'viaductAve'); stretch(c.boulevard, P(110, 2690), P(112, 3074), 'greenAvenue');
  ave('kurogane', 'Kurogane Avenue', 'coreAvenue', [[392, 705], [408, 1000], [398, 1300], [412, 1600], [402, 1948]], 500);
  ave('crucible', 'Crucible Avenue', 'greenAvenue', [[688, 705], [700, 1000], [688, 1300], [676, 1600], [694, 2000], [690, 2345], [704, 2660], [700, 3088]], 600); stretch(c.crucible, P(688, 705), P(680, 1560), 'coreAvenue');
  ave('meridian', 'Meridian Avenue', 'ringAvenue', smooth(60, straight(P(1136, 318), P(1112, 700)), below(C1, P(1107, 1010), P(1086, 1740)), straight(P(1086, 1800), P(1084, 2040), P(1090, 2650), P(1098, 3112)))); stretch(c.meridian, P(1136, 318), P(1108, 900), 'midAvenue'); stretch(c.meridian, P(1084, 2080), P(1098, 3112), 'midAvenue');
  ave('cedar', 'Cedar Avenue', 'midAvenue', [[1392, 330], [1340, 700], [1322, 1270], [1346, 1600], [1332, 2050], [1338, 2650], [1404, 3150]]);
  /* ---- east - west ---- */
  ave('highland', 'Highland Avenue', 'greenAvenue', [[-1770, 452], [-1312, 322], [-972, 340], [-590, 290], [-110, 282], [190, 262], [520, 296], [866, 322], [1136, 322], [1392, 338]], 420); stretch(c.highland, P(-1770, 452), P(-972, 340), 'foundryAve');
  ave('parkSouth', 'Park South Avenue', 'coreAvenue', [[-936, 706], [-560, 700], [-212, 705], [392, 705], [884, 706], [1112, 700], [1340, 704]], 500);
  ave('furnace', 'Furnace Street', 'foundryStreet', [[-1786, 742], [-1240, 716], [-936, 706]]);
  ave('exchange', 'Exchange Avenue', 'midAvenue', [[-1786, 1004], [-1224, 1008], [-926, 985], [-578, 1002], [-196, 988], [408, 992], [698, 984], [1107, 1000], [1330, 1002]], 420); stretch(c.exchange, P(-196, 988), P(698, 984), 'coreAvenue'); stretch(c.exchange, P(-1786, 1004), P(-926, 985), 'foundryAve');
  ave('union', 'Union Avenue', 'grandBlvd', [[-1652, 1300], [-1224, 1268], [-898, 1284], [-567, 1268], [-190, 1270], [110, 1268], [398, 1274], [688, 1268], [1068, 1262], [1322, 1290]], 420); stretch(c.union, P(-1652, 1300), P(-898, 1284), 'foundryAve'); stretch(c.union, P(-898, 1284), P(-190, 1270), 'greenAvenue'); stretch(c.union, P(688, 1268), P(1322, 1290), 'midAvenue');
  ave('ember', 'Ember Avenue', 'coreAvenue', [[-196, 1560], [110, 1560], [412, 1562], [676, 1556], [1089, 1574], [1346, 1572]], 420); stretch(c.ember, P(676, 1556), P(1346, 1572), 'midAvenue');
  ave('canal', 'Canal Avenue', 'ringAvenue', smooth(50, straight(P(-1612, 2056), P(-1238, 2036), P(-932, 2040), P(-700, 2020)), below(C1, P(-520, 2002), P(720, 2005)), straight(P(800, 2014), P(1084, 2040), P(1332, 2050)))); stretch(c.canal, P(-1612, 2056), P(-932, 2040), 'harbourAve'); stretch(c.canal, P(1084, 2040), P(1332, 2050), 'midAvenue');
  ave('market', 'Market Avenue', 'midAvenue', [[-1617, 2408], [-1218, 2384], [-928, 2360], [-560, 2352], [-172, 2356], [104, 2350], [690, 2345], [1087, 2356], [1334, 2372]], 420);
  ave('viaduct', 'Viaduct Avenue', 'viaductAve', smooth(40, straight(P(-1640, 2742), P(-1330, 2716)), below(R1, P(-1240, 2705), P(1860, 2637)), straight(P(1890, 2639), P(1930, 2640)))); stretch(c.viaduct, P(-1640, 2742), P(-1214, 2703), 'harbourAve');
  ave('flamingo', 'Flamingo Street', 'beachStreet', [[-1205, 2908], [-560, 2884], [0, 2868], [600, 2876], [1096, 2896], [1370, 2920]], 700);
  ave('ocean', 'Ocean Boulevard', 'oceanBlvd', [[-1640, 2930], [-1420, 2930], [-1330, 3070], [-1196, 3086], [-900, 3090], [-450, 3076], [50, 3072], [560, 3082], [1000, 3106], [1404, 3150], [1760, 3180]], 900); stretch(c.ocean, P(-1640, 2930), P(-1300, 3074), 'harbourAve');
  ave('diagonal', 'Caldera Boulevard', 'diagonal', [[110, 1560], [690, 2345], [935, 2654], [1252, 3132]], 900);
  /* ---- the crossing of the crossings: Neon Ward's two main streets, 17 degrees off the city's grid ---- */
  ave('neonMain', 'Lantern Street', 'neonMain', [[-567, 1268], [-480, 1550], [-346, 1990], [-330, 2052]], 160);
  ave('neonCross', 'Lucky Cat Street', 'neonMain', [[-926, 1688], [-480, 1550], [-196, 1463]], 160);
  /* ---- park, north side ---- */
  ave('parkWest', 'Ashford West', 'midStreet', [[-96, 283], [-92, 500], [-98, 704]]); ave('parkEast', 'Ashford East', 'midStreet', [[436, 288], [432, 500], [430, 704]]);
  ave('museum', 'Museum Street', 'midStreet', [[434, 470], [660, 478], [882, 474]]); ave('gallery', 'Gallery Street', 'midStreet', [[-576, 470], [-340, 464], [-94, 470]]);
  // the parkway starts as an avenue with signals; the expressway takes over north of Highland Avenue on the same line
  ave('r7ave', 'Parkway Avenue', 'greenAvenue', subLine(R7.line, 0, R7_START)); c.r7ave.ends = ['snap', 'join'];
  { const q = poseAt(ex.r7.line, 0), n = net.node(q.x, q.z, 'joint'); ex.r7.cuts.push({ s: 0, node: n }); ex.r7.ends[0] = 'join'; c.r7ave.cuts.push({ s: c.r7ave.line.len, node: n }); }
  // Ember Avenue dives below Union Square and the start of the diagonal
  net.pass(c.ember, c.boulevard, -6.3, 236, 84); stretch(c.ember, P(-128, 1560), P(348, 1560), 'underpass'); c.ember.cover.push({ s0: nearest(c.ember.line, 34, 1560).s, s1: nearest(c.ember.line, 196, 1560).s });
  return c;
}
