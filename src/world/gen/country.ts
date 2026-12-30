// Everything outside the city: coast roads, foothills, forest, farmland. Waypoints by hand, the line between them by the land (trace.ts).
import { alignment, nearest, poseAt, through, type Line } from './geom.ts';
import type { Express } from './express.ts';
import type { Net, RoadOpts, RPath } from './net.ts';
import type { ProfileKey } from './profiles.ts';
import { MIRROR, QUARRY } from './terrain.ts';
import type { Tracer } from './trace.ts';
import { Track } from './macro.ts';

type Pt = readonly number[];
/** Tightest bend a traced road may have, by kind. */
const TIGHT: Partial<Record<ProfileKey, number>> = { countryRoad: 75, coastRoad: 52, hillRoad: 34, countryLane: 28, gravelRoad: 26, farmTrack: 20 };
export interface Country { [key: string]: RPath }
/** Centre line of the dam crest: an arch that leans against the water. */
export const DAM: [number, number][] = [[-70, -716], [-10, -735], [60, -748], [135, -753], [210, -748], [280, -735], [340, -716]];

export function layCountry(net: Net, tr: Tracer, ex: Express): Country {
  const c: Country = {}, over = 7.3;
  const wild = (key: string, name: string, prof: ProfileKey, pts: Pt[], o: { lazy?: number; margin?: number; grade?: number; tol?: number; ease?: number; radius?: number; ends?: RPath['ends'] } = {}): RPath => { const p = (c[key] = net.road(name, prof, tr.road(pts, { radius: TIGHT[prof] ?? 34, ...o }), { tag: 'country', ends: o.ends })); tr.repel(p.line, 46, 2.4); return p; };
  const drawn = (key: string, name: string, prof: ProfileKey, line: Line | Pt[], o: RoadOpts & { r?: number; ease?: number } = {}): RPath => { const p = (c[key] = net.road(name, prof, line as Line, { tag: 'country', r: 220, ease: 50, ...o })); tr.repel(p.line, 46, 2.4); return p; };
  const curve = (pts: Pt[], ease = 70): Line => through(pts, { step: 3, ease });
  tr.repel(ex.rim.line, 90, 5); tr.repel(ex.r7.line, 80, 5); tr.repel(ex.r5e.line, 70, 5);

  /* ---- west and north coast ---- */
  wild('bay', 'Bay Road', 'coastRoad', [[-1782, 452], [-1870, 235], [-2010, 80], [-2270, -100], [-2500, -270], [-2700, -470], [-2860, -760], [-2990, -985]], { lazy: 1.2 });
  const bn = nearest(ex.rim.line, -3190, -1040), bt = poseAt(ex.rim.line, bn.s), nx = bt.dz, nz = -bt.dx; // R1 runs south-west here: left = inland
  drawn('bridgeNorth', 'Bay Road', 'coastRoad', alignment([[-2990, -985], [bn.x + nx * 90, bn.z + nz * 90, 120], [bn.x - nx * 90, bn.z - nz * 90, 120], [-3420, -905]], { step: 3, ease: 40 })); net.pass(c.bridgeNorth, ex.rim, over, 160);
  wild('cliff', 'Cliffside Drive', 'coastRoad', [[-3420, -905], [-3470, -1250], [-3440, -1560], [-3420, -1950], [-3290, -2330], [-3195, -2610]], { lazy: 0.8, tol: 14, ease: 80 });
  const cn = nearest(ex.rim.line, -2985, -2520), ct = poseAt(ex.rim.line, cn.s), cx = ct.dz, cz = -ct.dx;
  drawn('cape', 'Cape Road', 'hillRoad', alignment([[cn.x + cx * 62 + ct.dx * -26, cn.z + cz * 62 + ct.dz * -26], [cn.x + cx * 48, cn.z + cz * 48, 26], [cn.x - cx * 90, cn.z - cz * 90, 100], [-3195, -2610]], { step: 3, ease: 24 })); net.pass(c.cape, ex.rim, over, 130);
  wild('light', 'Lighthouse Road', 'countryLane', [[-3195, -2610], [-3240, -2900], [-3390, -3180], [-3520, -3400]], { ends: ['snap', 'bulb'], tol: 14 });
  wild('oldCape', 'Old Cape Road', 'coastRoad', [[-3262, -2960], [-2950, -3200], [-2640, -3330], [-2300, -3450], [-1900, -3490], [-1500, -3500], [-1100, -3490], [-700, -3440], [-380, -3400], [0, -3330]], { lazy: 1.1, margin: 260 });
  wild('north', 'North Shore Road', 'countryRoad', [[0, -3330], [330, -3350], [700, -3440], [1100, -3410], [1500, -3380], [1900, -3440], [2400, -3450], [2790, -3400], [2870, -3180], [3120, -2860], [3350, -2720], [3390, -2450], [3400, -2120], [3470, -1786]], { lazy: 0.7, margin: 220, tol: 16, ease: 90 });
  /* ---- east coast, down to the beach ---- */
  drawn('east', 'Eastshore Drive', 'coastRoad', curve([[3470, -1786], [3570, -1480], [3690, -1130], [3745, -760], [3715, -390], [3620, -70], [3490, 215], [3452, 500], [3530, 745], [3690, 985], [3752, 1230], [3610, 1500], [3530, 1760], [3570, 2070], [3575, 2370], [3440, 2650], [3210, 2890], [2980, 3080], [2830, 3300], [2600, 3440], [2310, 3400], [2060, 3320], [1900, 3235], [1760, 3180]], 120));
  /* ---- forest ---- */
  drawn('northwood', 'Northwood Road', 'countryRoad', curve([[0, -3330], [0, -3205], [14, -3010], [-60, -2780], [50, -2540], [250, -2340], [490, -2170], [800, -2090], [1110, -2062], [1400, -2010], [1640, -1925]], 90)); net.pass(c.northwood, ex.rim, -6.8, 120); net.pass(c.northwood, ex.r7, over, 190);
  const onNorthwood = (x: number, z: number): number[] => { const q = nearest(c.northwood.line, x, z); return [q.x, q.z]; };
  wild('sawmill', 'Sawmill Loop', 'gravelRoad', [onNorthwood(-40, -2690), [-280, -2420], [-450, -2160], [-340, -1850], [-120, -1640], [170, -1720], [280, -2010], [262, -2330]], { lazy: 0.9 });
  wild('hunter', 'Hunters Track', 'gravelRoad', [[-120, -1640], [-70, -1400], [-205, -1085]], { lazy: 0.8 });
  wild('reservoir', 'Reservoir Track', 'gravelRoad', [[-262, -800], [-252, -960], [-120, -1130], [80, -1212], [260, -1190], [420, -1235], [570, -1120], [572, -960], [500, -800]], { lazy: 0.8, margin: 160 });
  // the haul road winds down into the pit
  { const sp: number[][] = [], n = 22; for (let i = 0; i <= n; i++) { const u = i / n, a = 2.8 + u * 4.7, r = 236 - 154 * u; sp.push([QUARRY.x + 1.2 * r * Math.cos(a), QUARRY.z + r * Math.sin(a)]); } const l = through([[262, -2330], [304, -2390], ...sp, [QUARRY.x - 6, QUARRY.z + 12]], { step: 3, ease: 40 }), top = tr.height(304, -2390); drawn('haul', 'Quarry Haul Road', 'haulRoad', l, { ends: ['snap', 'bulb'] }); c.haul.y = new Track([[0, tr.height(262, -2330)], [90, top], [l.len * 0.93, QUARRY.y + 0.4], [l.len, QUARRY.y]]); }
  /* ---- foothills ---- */
  wild('skyline', 'Skyline Drive', 'hillRoad', [[-590, 287], [-640, 90], [-775, -120], [-690, -350], [-790, -620], [-700, -900]], { lazy: 1.3 });
  drawn('dam', 'Dam Road', 'damRoad', curve(DAM, 30), { y: new Track([[0, MIRROR.crest], [10, MIRROR.crest]]) });
  wild('damWest', 'Dam Road', 'hillRoad', [[-700, -900], [-480, -860], [-262, -790], [-70, -716]], { lazy: 1 });
  drawn('damEast', 'Dam Road', 'hillRoad', curve([[340, -716], [350, -716.5], [420, -728], [500, -775], [606, -822], [720, -850], [800, -890]], 50)); net.pass(c.damEast, ex.r7, over, 150);
  wild('foothill', 'Foothill Road', 'hillRoad', [[-775, -120], [-1010, 20], [-1290, 110], [-1560, 110], [-1870, 235]], { lazy: 1.2 });
  wild('signal', 'Signal Hill Road', 'countryLane', [[-690, -350], [-560, -330], [-430, -238]], { ends: ['snap', 'bulb'], lazy: 1.2 });
  wild('gorge', 'Gorge Road', 'countryLane', [[150, 266], [62, 60], [52, -150], [96, -380], [150, -640]], { ends: ['snap', 'bulb'], lazy: 0.9, margin: 200 });
  wild('lakeview', 'Lakeview Road', 'hillRoad', [[438, 290], [410, 60], [440, -200], [470, -480], [430, -728]], { lazy: 1.2 });
  wild('ridge', 'Cedar Ridge Road', 'hillRoad', [[1136, 320], [1180, 60], [1100, -300], [1240, -640], [1300, -985]], { lazy: 1.2 });
  /* ---- farmland ---- */
  wild('orchard', 'Orchard Road', 'countryRoad', [[800, -890], [1010, -1100], [1300, -985], [1600, -770], [1930, -705], [2505, -760], [2660, -770]], { lazy: 0.9 });
  drawn('longMile', 'Long Mile', 'countryRoad', [[2478, 415], [2494, 100], [2508, -900], [2496, -1450], [2430, -1868]], { r: 900, ease: 80 });
  wild('oldMill', 'Old Mill Road', 'countryRoad', [[1905, 262], [1955, -100], [1890, -480], [1930, -705], [1990, -1000], [1945, -1330], [1962, -1665]], { lazy: 0.8 });
  wild('windmill', 'Windmill Road', 'countryLane', [[1945, -1330], [2220, -1240], [2500, -1250]], { lazy: 0.6 });
  drawn('eastRoute', 'Millbrook Road', 'countryRoad', curve([[2292, -1890], [2430, -1868], [2700, -1838], [3000, -1800], [3300, -1800], [3470, -1786]], 90)); net.pass(c.eastRoute, ex.rim, over, 190);
  drawn('northRoute', 'Windy Gap Road', 'countryRoad', curve([[2018, -2150], [2030, -2400], [2150, -2660], [2380, -2890], [2470, -3130], [2400, -3450]], 90)); net.pass(c.northRoute, ex.rim, over, 180);
  wild('vineyard', 'Vineyard Road', 'countryLane', [[1890, -480], [2130, -420], [2330, -470], [2502, -420]], { lazy: 0.7 });
  wild('sunrise', 'Sunrise Road', 'countryLane', [[2500, -1370], [2700, -1500], [2950, -1570], [3110, -1660], [3130, -1800]], { lazy: 0.4, ease: 80 });
  wild('northfield', 'Northfield Road', 'countryRoad', [[2150, -2660], [2420, -2600], [2700, -2500], [2900, -2280], [2950, -2050], [2990, -1800]], { lazy: 0.6, ease: 90 });
  wild('stoneCreek', 'Stone Creek Road', 'countryLane', [[1400, -2010], [1330, -1750], [1300, -1500], [1424, -1290]], { lazy: 0.8 });
  wild('foxHollow', 'Fox Hollow Road', 'countryLane', [[1400, -2010], [1500, -2280], [1700, -2480], [2050, -2520]], { lazy: 0.8 });
  wild('pineRidge', 'Pine Ridge Track', 'gravelRoad', [onNorthwood(-60, -2800), [-330, -2830], [-640, -2660], [-860, -2520]], { lazy: 0.9, ends: ['snap', 'bulb'] });
  wild('farmA', 'Harvest Track', 'farmTrack', [[2500, -1250], [2700, -1470], [2690, -1700], [2700, -1838]], { lazy: 0.5 });
  wild('farmB', 'Barley Track', 'farmTrack', [[2050, -2520], [2350, -2380], [2560, -2140], [2560, -1852]], { lazy: 0.6 });
  wild('farmC', 'Creek Track', 'farmTrack', [[1300, -985], [1420, -1280], [1580, -1560], [1650, -1735], [1748, -1803]], { lazy: 0.7 });
  wild('farmD', 'Orchard Lane', 'farmTrack', [[1600, -770], [1560, -480], [1700, -230], [1945, -160]], { lazy: 0.7 });
  return c;
}
