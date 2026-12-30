// Hand-drawn places with a plan of their own: harbour, Eastlake, Cedar Heights, Millbrook, the airfield, the race track, beach and pier.
import { alignment, nearest, offsetAt, poseAt, through, type Line } from './geom.ts';
import type { City } from './city.ts';
import type { Express } from './express.ts';
import type { Net, RoadOpts, RPath } from './net.ts';
import type { ProfileKey } from './profiles.ts';
import { RUNWAY } from './terrain.ts';

type Pt = readonly number[];
export interface Towns { [key: string]: RPath }
/** Local frame of Millbrook: u along Main Street (east), v to the south. */
const MB = { x: 1950, z: -1905, c: Math.cos(0.052), s: Math.sin(0.052) };
/** The switchback street: no other street may enter its slope. */
export const LANTANA = { x: 1772, z: 564, r: 72 };
export const mill = (u: number, v: number): [number, number] => [MB.x + u * MB.c - v * MB.s, MB.z + u * MB.s + v * MB.c];
/** Eastlake's lake: outline of the water, the road around it, water level. */
export const EASTLAKE = { x: 1805, z: 1790, y: 10.4, poly: [[1660, 1780], [1690, 1725], [1745, 1700], [1820, 1715], [1890, 1695], [1945, 1730], [1955, 1790], [1915, 1840], [1840, 1855], [1780, 1890], [1710, 1885], [1670, 1835]] as [number, number][] };
const LAKE_ROAD: Pt[] = [[1612, 1782], [1640, 1696], [1730, 1652], [1826, 1668], [1900, 1644], [1985, 1684], [2010, 1780], [1964, 1870], [1872, 1904], [1800, 1950], [1700, 1944], [1630, 1880]];

export function layTowns(net: Net, ex: Express, city: City): Towns {
  const t: Towns = {}, road = (key: string, name: string, prof: ProfileKey, pts: Line | Pt[], o: RoadOpts & { r?: number; ease?: number; closed?: boolean } = {}): RPath => (t[key] = net.road(name, prof, pts as Line, { tag: 'local', r: 90, ease: 24, ...o }));
  const curve = (pts: Pt[], ease = 40, closed = false): Line => through(pts, { step: 3, ease, closed });

  /* ---- Harbor Nine: container terminal, wharf, dry dock, ferry ---- */
  road('quayN', 'North Quay', 'quayRoad', [[-1652, 1296], [-1930, 1290], [-2905, 1286], [-2908, 1452]], { r: 40 });
  road('container', 'Container Way', 'harbourAve', [[-1650, 1442], [-1985, 1436], [-2300, 1442], [-2700, 1452], [-2908, 1452], [-3050, 1500], [-3130, 1552]], { r: 100 });
  road('oreQuay', 'Ore Quay', 'harbourRoad', [[-1782, 452], [-1788, 742], [-1786, 1004]], { r: 200 });
  // Breakwater: the artificial island with the big parking area below the spiral ramp
  road('breakwater', 'Breakwater Road', 'harbourRoad', [[-3130, 1552], [-3276, 1650], [-3300, 1830], [-3270, 1980], [-3130, 2060], [-3010, 2062]], { r: 60 });
  road('pa1', 'Breakwater PA', 'restArea', [[-3130, 1552], [-3128, 1700], [-3126, 1800], [-3130, 2060]], { r: 200, ease: 0 }); road('pa2', 'Breakwater PA', 'service', [[-3130, 1880], [-3298, 1880]], { ease: 0 });
  road('wharf', 'Wharf Avenue', 'harbourAve', [[-1612, 2056], [-1985, 2094], [-2290, 2110], [-2520, 2160], [-2590, 2330], [-2612, 2500], [-2720, 2660]], { r: 140 });
  road('crane', 'Crane Street', 'harbourRoad', [[-1984, 1290], [-1986, 1440], [-1978, 1760], [-1985, 2094], [-1976, 2420], [-1962, 2680], [-1950, 2928]], { r: 200 });
  road('gantry', 'Gantry Street', 'harbourRoad', [[-2290, 1288], [-2294, 1442], [-2280, 1770], [-2290, 2110], [-2286, 2440], [-2268, 2560], [-2262, 2932]], { r: 200 });
  road('anchor', 'Anchor Street', 'harbourRoad', [[-2590, 1287], [-2592, 1450], [-2570, 1720], [-2520, 2160]], { r: 200 });
  road('slipway', 'Slipway Road', 'harbourRoad', [[-1645, 1752], [-1980, 1762], [-2282, 1770], [-2572, 1722], [-2850, 1764], [-3010, 1800], [-3126, 1800], [-3300, 1798]], { r: 200 });
  road('ferry', 'Ferry Road', 'harbourRoad', [[-1650, 2930], [-1900, 2926], [-2262, 2932], [-2530, 2846], [-2720, 2660], [-2930, 2416], [-2934, 2170], [-2990, 2070], [-3010, 2062]], { r: 70 });
  road('stack', 'Stack Lane', 'harbourRoad', [[-1980, 2420], [-2286, 2440], [-2586, 2420]], { r: 200 });
  /* ---- Eastlake: a lake, a road around it, quiet streets with turning circles, the stadium quarter ---- */
  road('eastDrive', 'Eastlake Drive', 'suburbMain', curve([[1346, 1572], [1500, 1566], [1660, 1512], [1850, 1478], [2020, 1500], [2140, 1600], [2186, 1770], [2160, 1940], [2060, 2070], [1900, 2140], [1720, 2130], [1560, 2068], [1332, 2050]], 60));
  road('lakeshore', 'Lakeshore Drive', 'suburbStreet', curve(LAKE_ROAD, 26, true), { closed: true });
  road('lakeW', 'Heron Street', 'suburbStreet', curve([[1338, 1806], [1470, 1800], [1560, 1782], [1612, 1788]], 20)); road('lakeN', 'Birch Street', 'suburbStreet', curve([[1792, 1486], [1786, 1580], [1766, 1656]], 20)); road('lakeE', 'Kingfisher Road', 'suburbStreet', curve([[2008, 1772], [2090, 1788], [2186, 1776]], 20)); road('lakeS', 'Willow Bend', 'suburbStreet', curve([[1790, 1951], [1822, 2040], [1818, 2140]], 20));
  road('nw1', 'Maple Street', 'suburbStreet', curve([[1470, 1568], [1490, 1650], [1470, 1730], [1478, 1801]], 30)); road('nw2', 'Aspen Court', 'culDeSac', curve([[1486, 1664], [1540, 1674], [1586, 1652]], 14), { ends: ['snap', 'bulb'] }); road('n3', 'Cherry Court', 'culDeSac', curve([[1787, 1572], [1720, 1572], [1662, 1602]], 16), { ends: ['snap', 'bulb'] }); road('n4', 'Lilac Court', 'culDeSac', curve([[1788, 1556], [1850, 1562], [1898, 1590]], 16), { ends: ['snap', 'bulb'] });
  road('ne1', 'Juniper Street', 'suburbStreet', curve([[1950, 1482], [1958, 1560], [2024, 1612], [2092, 1664], [2178, 1680]], 34)); road('ne2', 'Robin Court', 'culDeSac', curve([[2084, 1660], [2068, 1716]], 6), { ends: ['snap', 'bulb'] });
  road('sw1', 'Alder Street', 'suburbStreet', curve([[1474, 1801], [1466, 1890], [1500, 1970], [1494, 2056]], 34)); road('sw2', 'Hazel Court', 'culDeSac', curve([[1482, 1934], [1560, 1944], [1632, 1996]], 24), { ends: ['snap', 'bulb'] }); road('sw3', 'Linden Street', 'suburbStreet', curve([[1664, 2112], [1700, 2050], [1760, 2030], [1822, 2042]], 26));
  road('se1', 'Poplar Street', 'suburbStreet', curve([[1926, 1893], [1990, 1960], [2020, 2040], [2010, 2098]], 30)); road('se2', 'Wren Court', 'culDeSac', curve([[2090, 1788], [2104, 1860], [2076, 1922]], 20), { ends: ['snap', 'bulb'] }); road('se3', 'Finch Court', 'culDeSac', curve([[2008, 2004], [1950, 2004], [1900, 2036]], 16), { ends: ['snap', 'bulb'] });
  road('school', 'School Lane', 'suburbStreet', curve([[1338, 1690], [1400, 1694], [1482, 1700]], 20)); road('w3', 'Magpie Court', 'culDeSac', curve([[1338, 1920], [1392, 1926], [1424, 1898]], 12), { ends: ['snap', 'bulb'] });
  road('stadium', 'Stadium Way', 'greenAvenue', curve([[1334, 2372], [1500, 2366], [1700, 2330], [1880, 2350], [2030, 2330], [2150, 2200], [2170, 1960]], 70)); road('mall', 'Fairground Road', 'suburbMain', curve([[1720, 2130], [1712, 2230], [1700, 2330], [1690, 2460], [1700, 2650]], 40)); road('sunset', 'Sunset Road', 'suburbMain', curve([[1338, 2500], [1520, 2492], [1690, 2470], [1880, 2500], [2010, 2556], [2140, 2650]], 50));
  road('arena', 'Arena Street', 'suburbStreet', curve([[1884, 2350], [1892, 2420], [1882, 2500]], 20)); road('s1', 'Plover Street', 'suburbStreet', [[1512, 2366], [1520, 2430], [1518, 2494]]);
  // the road to the coast below the Rim, and the paddock
  road('coral', 'Coral Way', 'countryRoad', curve([[1930, 2640], [2030, 2654], [2140, 2650], [2236, 2684], [2268, 2756], [2234, 2826], [2184, 2922], [2196, 3060], [2270, 3190], [2310, 3400]], 50)); net.pass(t.coral, ex.rim, 7.3, 150);
  /* ---- Cedar Heights ---- */
  road('cedarDrive', 'Cedar Drive', 'suburbMain', curve([[1330, 1002], [1560, 1040], [1820, 1068], [2155, 1090], [2400, 1050], [2560, 930]], 80)); road('summit', 'Summit Avenue', 'suburbMain', curve([[1392, 338], [1560, 300], [1740, 246], [1905, 262], [2110, 226], [2320, 290], [2478, 415], [2560, 640], [2560, 930]], 80));
  // streets that ignore the grid: one long straight over both crests, two that wind along the hill, and the famous switchbacks
  road('hillA', 'Highbury Street', 'hillStreet', [[1950, 256], [1952, 1084]], { r: 900 }); road('hillB', 'Prospect Street', 'hillStreet', [[2236, 262], [2228, 1078]], { r: 900 });
  road('vista', 'Vista Drive', 'suburbStreet', curve([[1560, 300], [1606, 410], [1566, 530], [1626, 650], [1592, 780], [1676, 900], [1690, 1054]], 50)); road('panorama', 'Panorama Crescent', 'suburbMain', curve([[1346, 640], [1480, 668], [1626, 650], [1790, 634], [1951, 604], [2100, 640], [2232, 610], [2400, 600], [2556, 640]], 60)); road('crown', 'Crown Street', 'suburbStreet', curve([[1590, 478], [1690, 500], [1772, 492], [1860, 500], [1951, 492]], 30));
  { const top = 494, bottom = 634, x = 1772, A = 27, legs = 7, z0 = top + 21, dz = (bottom - top - 40) / (legs - 1), pts: number[][] = [[x, top], [x, z0, 9]]; for (let k = 0; k < legs; k++) { const sg = k % 2 ? -1 : 1, z = z0 + k * dz; if (k) pts.push([x - sg * A, z, 7.4]); if (k < legs - 1) pts.push([x + sg * A, z, 7.4]); else pts.push([x, z, 9]); } pts.push([x, bottom]); road('zigzag', 'Lantana Street', 'zigzag', alignment(pts, { step: 1.5, ease: 3 }), {}); }
  road('northLake', 'Lakeside Avenue', 'suburbMain', [[2155, 1090], [2152, 1330], [2140, 1600]], { r: 400 }); net.pass(t.northLake, ex.r5e, 7.3, 165);
  /* ---- Vulcan Field ---- */
  const R = RUNWAY; road('runway', 'Vulcan Field Runway', 'runway', [[R.x, R.z0], [R.x, R.z1]], { ends: ['free', 'free'], tag: 'runway', ease: 0 });
  road('taxi', 'Taxiway A', 'taxiway', [[R.x, R.z0 + 40], [2806, R.z0 + 40], [2806, R.z1 - 40], [R.x, R.z1 - 40]], { r: 34, ease: 10, tag: 'runway' }); road('taxiB', 'Taxiway B', 'taxiway', [[2674, -540], [2806, -540], [R.x, -540]], { r: 34, ease: 0, tag: 'runway' });
  road('hangar', 'Hangar Road', 'service', [[2660, -770], [2674, -540], [2672, 60], [2640, 330], [2600, 470]], { r: 160 }); road('airfieldS', 'Airfield Road', 'countryRoad', curve([[2494, 330], [2600, 470], [2790, 520], [2990, 470], [3130, 330], [3190, 80], [3220, -200], [3330, -420], [3470, -470], [3600, -470], [3722, -440]], 80)); net.pass(t.airfieldS, ex.rim, 7.3, 180);
  road('cedarAir', 'Beacon Road', 'countryRoad', curve([[2560, 930], [2700, 830], [2860, 700], [2990, 470]], 60));
  /* ---- Millbrook ---- */
  const m = (...p: [number, number][]): Pt[] => p.map((q) => mill(q[0], q[1])); road('main', 'Main Street', 'townMain', [[1640, -1925], ...m([-190, 0], [230, 0]), [2292, -1890]], { r: 400 });
  road('mill1', 'Church Street', 'townStreet', m([-196, -128], [-64, -126], [66, -124], [214, -130], [300, -96], [330, -2]), { r: 60 }); road('mill2', 'Willow Street', 'townStreet', m([-196, -128], [-190, -190], [-120, -246], [64, -248], [180, -240], [214, -130]), { r: 50 }); road('mill3', 'Depot Street', 'townStreet', m([-196, 112], [64, 114], [226, 110], [312, 60], [330, -2]), { r: 60 });
  road('mill4', 'Mill Street', 'townStreet', m([-196, -128], [-196, 0], [-196, 112], [-190, 220]), { r: 200 }); road('mill5', 'First Street', 'townStreet', m([-64, -126], [-64, 0], [-62, 113])); road('mill6', 'Second Street', 'townStreet', [mill(56, -248), mill(64, -126), mill(64, 113), mill(40, 236)], { r: 300 }); road('mill7', 'Elm Street', 'townStreet', m([214, -130], [226, 0], [226, 110], [214, 216]), { r: 200 });
  road('mill8', 'Cooper Street', 'townStreet', m([-190, 220], [40, 236], [214, 216]), { r: 200 }); road('mill9', 'Quilt Lane', 'culDeSac', m([-120, -246], [-150, -330], [-90, -392]), { r: 40, ends: ['snap', 'bulb'] }); road('mill10', 'Larkspur Court', 'culDeSac', m([-120, 226], [-140, 310], [-80, 372]), { r: 40, ends: ['snap', 'bulb'] }); road('mill11', 'Barnyard Lane', 'townStreet', m([214, 216], [330, 190], [400, 90], [392, -4]), { r: 60 });
  /* ---- the Obsidian Ring ---- */
  road('circuit', 'Obsidian Ring', 'circuit', alignment([[2330, 1690, 46], [2990, 1702, 52], [3046, 1880, 160], [3108, 2090, 130], [2960, 2290, 90], [2930, 2470, 50], [2700, 2500, 300], [2560, 2470, 60], [2450, 2520, 55], [2286, 2460, 60], [2262, 2230, 70], [2400, 2120, 60], [2500, 2190, 60], [2640, 2104, 90], [2800, 2110, 24], [2800, 1996, 24], [2640, 1984, 110], [2500, 1900, 90], [2312, 1890, 46]], { step: 3, ease: 18, closed: true }), { closed: true, tag: 'track' });
  const ci = t.circuit, s0 = nearest(ci.line, 2400, 1692).s, s1 = nearest(ci.line, 2960, 1702).s, P = (s: number, off: number): number[] => { const q = offsetAt(ci.line, s, off); return [q[0], q[1], 160]; };
  t.pit = net.ramp('Pit Lane', 'pitLane', { on: ci, s: s0, side: 1, par: 40, dir: 1 }, [P(s0 + 90, 30), P((s0 + s1) / 2, 31), P(s1 - 90, 30)], { on: ci, s: s1, side: 1, par: 40, dir: 1 }, { express: false, rank: 0, tag: 'track', r: 160 });
  { const q = offsetAt(ci.line, (s0 + s1) / 2, 31); road('paddock', 'Paddock Road', 'service', [[2150, 1420], [2330, 1450], [2480, 1500], [2640, 1560], [q[0], q[1]]], { r: 70 }); road('paddockE', 'Grandstand Road', 'service', [[2480, 1500], [2760, 1470], [3010, 1450], [3170, 1500], [3200, 1700], [3204, 1900], [3150, 2140], [3064, 2320], [3000, 2480], [2890, 2582], [2600, 2592], [2330, 2580], [2190, 2500], [2196, 2320], [2150, 2200]], { r: 120 }); }
  /* ---- beach and pier ---- */
  road('pier', 'Caldera Pier', 'pier', [[1252, 3132], [1262, 3230], [1268, 3490]], { r: 400, ends: ['snap', 'bulb'], tag: 'pier' });
  road('beachW', 'Lifeguard Lane', 'service', [[-640, 3084], [-642, 3134]], { ends: ['snap', 'bulb'] }); road('beachE', 'Surf Lane', 'service', [[640, 3086], [644, 3142]], { ends: ['snap', 'bulb'] });
  void poseAt; void city; return t;
}
