// Hand-authored backbone of the island: the expressways. Everything else (terrain shelves, ramps, avenues) refers to these lines.
import { alignment, nearest, type Line } from './geom.ts';

/** Smooth monotone interpolation through (s, value) pairs: no overshoot between control heights. */
export class Track {
  s: number[]; v: number[]; private m: number[]; private closedLen: number;
  constructor(pts: [number, number][], closedLen = 0) {
    pts.sort((a, b) => a[0] - b[0]); if (closedLen) { const f = pts[0], l = pts[pts.length - 1]; pts = [[l[0] - closedLen, l[1]], ...pts, [f[0] + closedLen, f[1]]]; }
    this.closedLen = closedLen; this.s = pts.map((p) => p[0]); this.v = pts.map((p) => p[1]); const n = pts.length, d: number[] = []; this.m = new Array<number>(n).fill(0);
    for (let i = 0; i < n - 1; i++) d.push((this.v[i + 1] - this.v[i]) / Math.max(1e-6, this.s[i + 1] - this.s[i]));
    for (let i = 1; i < n - 1; i++) this.m[i] = d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i]);
    if (n > 1) { this.m[0] = d[0]; this.m[n - 1] = d[n - 2]; }
  }
  at(s: number): number {
    const S = this.s, n = S.length; if (this.closedLen) { const lo = S[1]; s = lo + ((((s - lo) % this.closedLen) + this.closedLen) % this.closedLen); }
    if (n === 1 || s <= S[0]) return this.v[0]; if (s >= S[n - 1]) return this.v[n - 1];
    let i = 0; while (i < n - 2 && S[i + 1] < s) i++; const h = S[i + 1] - S[i], t = (s - S[i]) / h, t2 = t * t, t3 = t2 * t;
    return this.v[i] * (2 * t3 - 3 * t2 + 1) + this.m[i] * h * (t3 - 2 * t2 + t) + this.v[i + 1] * (3 * t2 - 2 * t3) + this.m[i + 1] * h * (t3 - t2);
  }
}

export interface MacroRoad { id: string; name: string; line: Line; y: Track; shelf: Track }
/** ctrl rows: [x, z, radius, y, shelf?]  y = absolute deck height, shelf 0..1 = how strongly the land is modelled towards the road there. */
function macro(id: string, name: string, ctrl: number[][], o: { closed?: boolean; ease: number; r: number }): MacroRoad {
  const line = alignment(ctrl.map((c) => [c[0], c[1], c[2]]), { r: o.r, ease: o.ease, closed: o.closed, step: 3 });
  const st = ctrl.map((c) => nearest(line, c[0], c[1]).s); if (!o.closed) { st[0] = 0; st[st.length - 1] = line.len; }
  return { id, name, line, y: new Track(ctrl.map((c, i) => [st[i], c[3]]), o.closed ? line.len : 0), shelf: new Track(ctrl.map((c, i) => [st[i], c[4] ?? 0]), o.closed ? line.len : 0) };
}

/** R1 The Rim. Runs down the west side, east along the beach, up the east coast, back west through the North Rim Tunnel. */
export const RIM = macro('R1', 'The Rim', [
  [-2976, -700, 900, 50, 0.9], [-2959, -430, 1, 47, 0], [-2900, 520, 1, 50, 0], [-2843, 1440, 1, 45, 0], [-2824, 1750, 1500, 35, 0], [-2700, 2330, 700, 21, 0], [-2270, 2762, 560, 15, 0], [-1628, 2727, 9000, 13.6, 0], [-1250, 2705, 1800, 14, 0], [-700, 2681, 9000, 14.6, 0],
  [-230, 2662, 9000, 21, 0], [0, 2652, 4000, 21.5, 0], [440, 2652, 9000, 21, 0], [980, 2652, 9000, 14.8, 0], [1500, 2645, 9000, 14.4, 0], [1900, 2636, 900, 14.5, 0], [2500, 2965, 560, 11.5, 0.9], [3130, 2560, 600, 12.5, 0.9], [3345, 1750, 1300, 16, 0.9], [3318, 1130, 1800, 18, 0.9], [3290, 600, 1800, 20, 0.9],
  [3450, -100, 1600, 21, 0.9], [3500, -900, 1000, 22, 0.9], [3300, -1800, 900, 26, 0.9], [2890, -2620, 700, 31, 0.9], [2080, -3112, 900, 33, 0.9], [1000, -3262, 1800, 40, 0.9], [0, -3205, 2200, 49, 0.9], [-800, -3262, 1600, 62, 0.9],
  [-1330, -3222, 1800, 74, 0], [-2330, -3090, 800, 83, 0], [-3000, -2560, 520, 80, 0.9], [-3275, -1760, 1000, 68, 0.9], [-3290, -1200, 800, 58, 0.9],
], { closed: true, ease: 90, r: 900 });

/** C1 Inner Loop, clockwise. Heights are refined later relative to the streets; these are the design targets. */
export const LOOP = macro('C1', 'Inner Loop', [
  [-905, 612, 290, 24], [-520, 640, 700, 23.5], [-190, 585, 900, 10.5], [150, 583, 1500, 6.8], [430, 602, 1500, 7.4], [690, 640, 600, 18.6], [1085, 588, 290, 27.5], [1108, 1010, 800, 29], [1066, 1230, 1500, 29.4], [1090, 1580, 900, 27.2],
  [1084, 2040, 290, 23.5], [650, 2000, 420, 22.5], [380, 2085, 420, 23.3], [90, 2046, 1500, 23.8], [-260, 2072, 480, 23.3], [-500, 1998, 480, 22.5], [-930, 2040, 290, 22.5], [-934, 1600, 900, 23.8], [-896, 1260, 1500, 24.6], [-926, 950, 320, 24.6],
], { closed: true, ease: 70, r: 700 });

export const R5W = macro('R5W', 'Crosstown', [[-2788, 1985, 1, 27], [-2560, 1935, 700, 25.5], [-2150, 1770, 900, 19.5], [-1640, 1640, 700, 15.5], [-1270, 1330, 520, 19.8], [-896, 1262, 1, 24.6]], { ease: 80, r: 700 });
export const R5E = macro('R5E', 'Crosstown', [[1070, 1208, 1, 29.4], [1390, 1262, 700, 25.2, 0], [1660, 1352, 900, 15.5, 0.6], [2150, 1322, 1200, 14.5, 0.9], [2680, 1240, 900, 17.5, 0.9], [3040, 1130, 900, 22, 0.8], [3318, 1130, 1, 25, 0]], { ease: 80, r: 800 });
export const R7 = macro('R7', 'Kurogane Parkway', [[884, 706, 1, 16.3], [884, 520, 1200, 17.6, 0], [850, 210, 700, 27, 0.8], [690, -160, 700, 45, 0.95], [588, -560, 800, 62.5, 0.95], [640, -1010, 800, 79, 0.95], [930, -1500, 900, 82, 0.95], [1110, -2060, 900, 67, 0.95], [1320, -2480, 700, 52, 0.95], [1900, -2705, 600, 40, 0.95], [2080, -3118, 1, 40.5, 0]], { ease: 80, r: 800 });
export const LINK = macro('LINK', 'Link South', [[96, 2046, 1, 22.5], [104, 2350, 1, 20], [112, 2652, 1, 18]], { ease: 0, r: 2000 });
