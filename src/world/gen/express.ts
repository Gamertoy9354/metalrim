// Expressways, their interchanges, toll plaza and parking areas. All positions are hand-placed; the shapes come from interchange.ts.
import { nearest, poseAt, subLine } from './geom.ts';
import { LINK, LOOP, R5E, R5W, R7, RIM, Track } from './macro.ts';
import { RANK, diamond, rampHeights, restArea, slip, station, tee, trumpet } from './interchange.ts';
import type { City } from './city.ts';
import type { Country } from './country.ts';
import type { Towns } from './towns.ts';
import type { Net, RPath } from './net.ts';

export interface Express { rim: RPath; loop: RPath; r5w: RPath; r5e: RPath; r7: RPath; link: RPath }
type Ground = (x: number, z: number) => number;
/** Station on R7's own line where the avenue ends and the expressway begins. */
export const R7_START = nearest(R7.line, 851, 214).s;
/** Main lines and everything that joins them to each other. Local exits follow in addExits() because they need the avenues. */
export function layExpress(net: Net): Express {
  const at = (l: typeof RIM, x: number, z: number): number => nearest(l.line, x, z).s, S = (x: number, z: number): number => at(RIM, x, z);
  const rim = net.road('The Rim', 'rimWide', RIM.line, { express: true, rank: RANK.main, y: RIM.y, tag: 'main', sched: [] });
  // 2 x 3 around the city and on the bridge, 2 x 2 along the coast and through the mountain
  const L = RIM.line.len, sched = rim.sched, put = (x0: number, z0: number, x1: number, z1: number, prof: RPath['prof']): void => { const a = S(x0, z0), b = S(x1, z1); if (b > a) sched.push({ s0: a, s1: b, prof }); else sched.push({ s0: a, s1: L + 1, prof }, { s0: -1, s1: b, prof }); };
  put(-2966, -520, -2848, 1360, 'rimBridge'); put(-1240, 2705, -780, 2690, 'rimWall'); put(620, 2652, 1880, 2636, 'rimWall'); put(2560, 2960, 3300, 640, 'rimCoast'); put(3300, 640, 2000, -3130, 'rimCoast'); put(2000, -3130, -1330, -3222, 'rimCoast'); put(-1400, -3219, -2280, -3095, 'rimTunnel'); put(-2280, -3095, -2974, -860, 'rimCoast'); put(-2974, -770, -2968, -610, 'toll');
  const loop = net.road('Inner Loop', 'loop', LOOP.line, { express: true, rank: RANK.main, y: LOOP.y, tag: 'main' }), lS = (x: number, z: number): number => at(LOOP, x, z); loop.sched.push({ s0: lS(-125, 584), s1: lS(455, 603), prof: 'loopTunnel' }); loop.cover.push({ s0: lS(-125, 584), s1: lS(455, 603) }); rim.cover.push({ s0: S(-1400, -3219), s1: S(-2280, -3095) });
  const r5w = net.road('Crosstown', 'crosstown', R5W.line, { express: true, rank: RANK.main, y: R5W.y, tag: 'main' }), r5e = net.road('Crosstown', 'crosstown', R5E.line, { express: true, rank: RANK.main, y: R5E.y, tag: 'main' }), r7 = net.road('Kurogane Parkway', 'parkway', subLine(R7.line, R7_START, R7.line.len), { express: true, rank: RANK.main, y: new Track(R7.y.s.map((s, i): [number, number] => [s - R7_START, R7.y.v[i]])), tag: 'main' }), link = net.road('Link South', 'crosstown', LINK.line, { express: true, rank: RANK.main, y: LINK.y, tag: 'main' });
  tee(net, rim, r5w, 0, { reach: 350, swap: true, names: ['R1 South', 'R5 Crosstown', 'R1 North', 'R5 Crosstown'] });
  tee(net, loop, r5w, 1, { reach: 330, split: 245, lane: 90, near: 220, names: ['C1 North', 'R5 West', 'C1 South', 'R5 West'] });
  tee(net, loop, r5e, 0, { reach: 330, split: 245, lane: 90, near: 220, names: ['C1 South', 'R5 East', 'C1 North', 'R5 East'] });
  tee(net, loop, link, 0, { reach: 290, split: 232, lane: 80, near: 210, rOver: 96, rUnder: 96, names: ['C1 East', 'R1 Palm Strand', 'C1 West', 'R1 Palm Strand'] });
  tee(net, rim, link, 1, { reach: 330, split: 232, lane: 110, near: 220, rOver: 96, rUnder: 96, names: ['R1 East', 'C1 Inner Loop', 'R1 West', 'C1 Inner Loop'] });
  trumpet(net, rim, r5e, 1, { names: ['R5 City', 'R1 South', 'R1 North', 'R5 City'] });
  trumpet(net, rim, r7, 1, { names: ['R7 City', 'R1 East', 'R1 West', 'R7 City'], loop: 60 });
  return { rim, loop, r5w, r5e, r7, link };
}

/** Exits, entries and parking areas. Runs when all avenues and country roads are in place. */
export function layExits(net: Net, ex: Express, city: City, co: Country, to: Towns): void {
  const g = net.ground, { rim, loop, r5w, r5e, r7 } = ex, S = (p: RPath, x: number, z: number): number => station(p, x, z);
  /* ---- the Rim ---- */
  diamond(net, rim, city.dock, -1628, 2735, { d: 60, len: 310, names: 'Harbor Nine', ground: g });
  const via = city.viaduct, sl = (x: number, side: 1 | -1, kind: 'off' | 'on', name: string, drop: number): void => { slip(net, rim, via, S(rim, x, 2660), side, kind, { name, drop, lane: 64, laneAve: 36, ground: g }); };
  sl(-1240, -1, 'off', 'Palm Strand exit', 150); sl(-548, -1, 'on', 'Palm Strand on-ramp', 200); sl(-548, 1, 'off', 'Palm Strand exit', 200); sl(-1240, 1, 'on', 'Palm Strand on-ramp', 150); // around Bessemer Avenue
  sl(1016, -1, 'off', 'Ocean Boulevard exit', 150); sl(1716, -1, 'on', 'Ocean Boulevard on-ramp', 205); sl(1716, 1, 'off', 'Ocean Boulevard exit', 205); sl(1016, 1, 'on', 'Ocean Boulevard on-ramp', 150); // around Cedar Avenue
  diamond(net, rim, to.coral, 2238, 2816, { d: 60, len: 285, names: 'Coral Point', ramp: 'countryRamp', ground: g });
  diamond(net, rim, to.airfieldS, 3465, -468, { d: 62, len: 300, names: 'Vulcan Field', ramp: 'countryRamp', ground: g });
  diamond(net, rim, co.eastRoute, 3300, -1800, { d: 64, len: 310, names: 'Goldfields', ramp: 'countryRamp', ground: g });
  diamond(net, rim, co.northwood, 0, -3205, { d: 58, len: 290, names: 'Northwood', ramp: 'countryRamp', ground: g });
  diamond(net, rim, co.cape, -2985, -2520, { d: [58, 46], len: 260, names: 'Kurogane Pass', ramp: 'countryRamp', ground: g });
  diamond(net, rim, co.bridgeNorth, -3190, -1040, { d: 62, len: 290, names: 'Bay Road', ramp: 'countryRamp', ground: g });
  restArea(net, rim, S(rim, 3345, 1960), -1, 'Coral View PA'); restArea(net, rim, S(rim, 900, -3258), -1, 'North Shore PA'); restArea(net, rim, S(rim, -3278, -1780), -1, 'Cape View PA');
  // Breakwater PA: down the spiral from the bridge, back up from the ferry road
  { const cx = -2972, cz = 1652, R = 58, pis: number[][] = [], n = 20; for (let k = 0; k <= n; k++) { const a = (k / n) * 2.5 * Math.PI; pis.push([cx + R * Math.cos(a), cz + R * Math.sin(a)]); }
    const p = net.ramp('Breakwater PA', 'spiral', { on: rim, s: S(rim, -2852, 1330), side: -1, par: 70, lane: 70 }, [[-2902, 1500, 220], ...pis.slice(1).map((q) => [q[0], q[1], R]), [cx - 60, cz + R, 120]], { on: to.pa1, s: S(to.pa1, -3128, cz + R) }, { rank: RANK.under, r: 60, ease: 10 }), L = p.line.len; p.y = new Track([[0, rim.y!.at(S(rim, -2852, 1330))], [70, rim.y!.at(S(rim, -2852, 1400))], [L - 90, 5.2], [L, 4.4]]); }
  { const sM = S(rim, -2520, 2530), p = net.ramp('Breakwater PA way out', 'ramp', { on: to.ferry, s: S(to.ferry, -2934, 2196) }, [[-2886, 2200, 32], [-2842, 2290, 90]], { on: rim, s: sM, side: -1, par: 150, lane: 90 }, { rank: RANK.main, r: 120 }); p.y = rampHeights(p, 4.6, rim.y!.at(sM)); }
  /* ---- Crosstown and parkway ---- */
  diamond(net, r5w, city.dock, -1645, 1640, { d: 62, len: 340, names: 'Old Foundry', ground: g });
  diamond(net, r5e, to.northLake, 2152, 1325, { d: 58, len: 300, names: 'Eastlake', ground: g });
  diamond(net, r7, co.damEast, 606, -822, { d: 50, len: 280, names: 'Mirror Lake', ramp: 'countryRamp', ground: g });
  diamond(net, r7, co.northwood, 1110, -2062, { d: 60, len: 300, names: 'Millbrook', ramp: 'countryRamp', ground: g });
  /* ---- the Inner Loop ---- */
  const hook = (name: string, kind: 'off' | 'on', x: number, z: number, side: 1 | -1, street: RPath, tx: number, tz: number, pts: number[][], lane = 70): void => {
    const sM = S(loop, x, z), sT = S(street, tx, tz), t = poseAt(street.line, sT), y0 = loop.y!.at(sM), y1 = g(t.x, t.z), p = kind === 'off' ? net.ramp(name, 'ramp', { on: loop, s: sM, side, par: lane, lane }, pts, { on: street, s: sT }, { rank: RANK.main, r: 80 }) : net.ramp(name, 'ramp', { on: street, s: sT }, pts, { on: loop, s: sM, side, par: lane, lane }, { rank: RANK.main, r: 80 });
    p.y = kind === 'off' ? rampHeights(p, y0, y1) : rampHeights(p, y1, y0);
  };
  hook('Ashford Park exit', 'off', -590, 638, -1, city.parkSouth, -316, 704, [[-400, 648, 110], [-318, 668, 36]]);
  hook('Ashford Park on-ramp', 'on', 800, 628, -1, city.parkSouth, 556, 705, [[560, 672, 36], [660, 658, 120]]);
  hook('Museum exit', 'off', 806, 628, 1, city.museum, 604, 476, [[676, 600, 80], [606, 562, 50]]);
  hook('Gallery on-ramp', 'on', -596, 638, 1, city.gallery, -338, 464, [[-342, 552, 50], [-420, 606, 80]]);
  slip(net, loop, city.canal, S(loop, -218, 2068), -1, 'off', { name: 'Neon Ward exit', drop: 250, lane: 60, laneAve: 36, ground: g }); slip(net, loop, city.canal, S(loop, -218, 2068), 1, 'on', { name: 'Canal Avenue on-ramp', drop: 250, lane: 60, laneAve: 36, ground: g });
  { const sM = S(loop, 640, 2002), sC = S(city.canal, 1000, 2032), p = net.ramp('Caldera Boulevard exit', 'ramp', { on: loop, s: sM, side: 1, par: 60, lane: 60 }, [[790, 2026, 400], [880, 2040, 400]], { on: city.canal, s: sC, side: -1, par: 40, lane: 36 }, { rank: RANK.under, r: 300 }); p.y = rampHeights(p, loop.y!.at(sM), g(1000, 2032)); }
  hook('Ember Avenue on-ramp', 'on', 1008, 1920, -1, city.ember, 1006, 1569, [[1008, 1690, 200], [1034, 1786, 260]], 80);
}
