// Natural shape of Caldera Island before any street is built: coast, plateau, hills, the volcano, lakes, quarry, then erosion.
// The design is a set of hand-placed heights and shapes; noise and water do the detailing. Deterministic, Node only (offline).
import { clamp, lerp, sat, smoothstep } from '../../core/math.ts';
import { fbm2, noise2, ridged2 } from '../../core/noise.ts';
import { SegIndex, easeLine, inPoly, lineFrom, linePts, nearest, polyDist, through, type Line } from './geom.ts';
import { Fluvial, blur, creep, fillPits, refine, talus, type Grid } from './erosion.ts';
import type { MacroRoad } from './macro.ts';

export const TN = 1025, TCELL = 8, THALF = 4096;
export const gx = (i: number): number => i * TCELL - THALF;

/* ------------------------------------------------ design data ------------------------------------------------ */
// Coast, starting at the bridge's south landing and running with the sea on the right-hand side: [x, z, kind]
// kind: 0 = sand, 1 = cliff, 2 = quay or sea wall (drawn as ruled straight lines, vertical edge).
const COAST: [number, number, number][] = [
  [-2960, 1248, 2], [-2960, 1520, 2], [-3104, 1520, 2], [-3344, 1624, 2], [-3344, 2024, 2], [-3104, 2120, 2], [-2984, 2120, 2], [-2984, 2432, 2], [-2760, 2720, 2], [-2584, 2888, 2], [-2240, 2984, 2], [-1904, 2984, 2], [-1904, 3080, 2], [-1640, 3120, 2], [-1640, 2968, 2], [-1400, 2968, 2], [-1400, 3152, 2],
  [-1330, 3225, 0.7], [-1190, 3205, 0.1], [-900, 3176, 0], [-450, 3160, 0], [50, 3158, 0], [560, 3170, 0], [1000, 3196, 0], [1400, 3240, 0], [1700, 3310, 0.3], [1900, 3440, 0.9], [2140, 3560, 1], [2420, 3530, 1], [2620, 3660, 1], [2860, 3560, 0.9], [2950, 3370, 0.4], [3130, 3190, 0.1], [3390, 2990, 0.1], [3600, 2680, 0.2], [3760, 2420, 0.7], [3700, 2060, 0.8], [3660, 1800, 0.3],
  [3790, 1520, 0.9], [3930, 1240, 1], [3830, 960, 0.9], [3640, 740, 0.2], [3560, 480, 0], [3610, 190, 0.1], [3790, -60, 0.6], [3890, -370, 1], [3930, -800, 1], [3850, -1260, 0.9], [3740, -1560, 0.6], [3570, -1830, 0.1], [3500, -2130, 0], [3500, -2420, 0.3], [3560, -2690, 0.9], [3380, -2950, 1], [3130, -3040, 0.8], [2980, -3240, 0.9], [3010, -3480, 1], [2740, -3640, 1], [2380, -3560, 0.8], [2080, -3640, 0.7], [1780, -3560, 0.4],
  [1480, -3470, 0.1], [1200, -3490, 0.3], [960, -3640, 0.9], [700, -3700, 1], [500, -3560, 0.7], [330, -3430, 0.1], [60, -3405, 0], [-200, -3440, 0.2], [-390, -3590, 0.9], [-700, -3620, 1], [-930, -3790, 1], [-1290, -3760, 1], [-1480, -3620, 1], [-1800, -3660, 1], [-2110, -3820, 1], [-2380, -3660, 1], [-2660, -3440, 1], [-2930, -3400, 1], [-3180, -3480, 1], [-3560, -3520, 1], [-3640, -3290, 1], [-3450, -3010, 1], [-3370, -2760, 1], [-3420, -2420, 1],
  [-3590, -2100, 1], [-3580, -1800, 1], [-3740, -1560, 1], [-3640, -1240, 0.9], [-3720, -860, 1], [-3600, -560, 1], [-3310, -370, 0.9], [-3120, -170, 0.9], [-2900, -200, 0.8], [-2700, -190, 0.4], [-2420, -60, 0.2], [-2160, 110, 0.2], [-1960, 270, 0.1], [-1848, 420, 0.1], [-1816, 520, 0.6],
  [-1816, 560, 2], [-1816, 1040, 2], [-1960, 1040, 2], [-1960, 1248, 2],
];
/** Rocks and islets off the coast: [x, z, radius, height, kind]. */
const ISLETS: number[][] = [[-3830, -1980, 44, 42, 1], [-3890, -2110, 26, 30, 1], [-3800, -2190, 18, 20, 1], [-3800, -3420, 70, 30, 1], [-3790, -3250, 20, 17, 1], [3420, -3420, 120, 24, 1], [3560, -3310, 40, 15, 1], [2060, 3830, 105, 6, 0], [1840, 3800, 36, 3, 0], [1160, -3800, 34, 22, 1], [-1660, -3880, 40, 34, 1], [3960, 640, 32, 18, 1]];
// Heights of the land without hills, volcano and small relief: [x, z, y]
const LAND: [number, number, number][] = [
  [-3200, 1800, 4.4], [-2800, 1500, 4.4], [-2450, 1400, 4.2], [-2000, 1400, 4.2], [-2450, 1900, 4.6], [-2000, 1900, 4.8], [-2800, 2300, 4.6], [-2400, 2500, 4.6], [-2000, 2400, 5.0], [-2300, 2900, 4.4], [-1700, 2900, 4.6], [-1650, 1300, 4.8], [-1650, 1700, 5.4], [-1650, 2300, 5.4],
  [-1700, 700, 4.8], [-1500, 480, 6.2], [-1300, 700, 7.2], [-1200, 1000, 7.6], [-1250, 1400, 7.4], [-1300, 1900, 6.8], [-1250, 2400, 6.2], [-900, 700, 11.5], [-900, 1050, 10.2], [-900, 1500, 9.2], [-900, 2050, 8.0], [-900, 2500, 6.6], [-900, 2850, 5.2],
  [-480, 1550, 10], [-480, 1050, 12.2], [-480, 650, 15], [-150, 700, 15.6], [150, 700, 15.8], [100, 1000, 14.2], [100, 1300, 13], [100, 1600, 11.8], [400, 1000, 14.8], [400, 1300, 13.8], [700, 1000, 15.6], [700, 1500, 13.2], [-200, 2050, 9], [150, 2050, 9.2], [600, 2050, 9.8], [1000, 2050, 10.6],
  [1070, 1000, 16], [1070, 1500, 13.6], [880, 600, 17.2], [1300, 650, 20], [1300, 1000, 17.6], [1350, 1400, 14.2], [1300, 2000, 11.2], [0, 2350, 7.8], [500, 2350, 8.2], [1000, 2350, 8.8], [0, 2650, 6.4], [800, 2650, 6.8], [1400, 2650, 7.6], [-600, 2650, 6], [0, 2900, 5.2], [900, 2900, 5.4], [1600, 2900, 6], [0, 3100, 4.6], [900, 3100, 4.7], [1700, 3100, 5],
  [-1400, 250, 12], [-1100, 380, 14], [-800, 350, 19], [-450, 330, 21.5], [-150, 330, 20], [120, 330, 18.5], [420, 330, 20.5], [850, 330, 22], [1200, 330, 25], [330, 520, 17.5],
  [1650, 1550, 13.4], [1650, 1850, 11.6], [1650, 2250, 9.6], [2050, 1600, 13], [2050, 1950, 12], [2000, 2350, 9.6], [1500, 450, 27], [1950, 700, 29], [2450, 700, 28], [2000, 1180, 17], [2450, 1150, 18], [2350, 1700, 14], [2650, 1700, 15.5], [2650, 2100, 14], [3000, 1800, 15], [2700, 2550, 10.5], [3150, 2400, 11], [2400, 2750, 9.5], [2700, 3150, 15], [2300, 3150, 13], [2150, 3430, 20], [2620, 3480, 26], [2850, 3250, 14], [3350, 2800, 10], [3500, 2350, 14],
  [3350, 1500, 15], [3330, 1000, 17], [3600, 1200, 20], [3000, 900, 21], [3300, 500, 18], [2900, 500, 22], [3500, 0, 17], [3600, -500, 20], [3600, -1000, 22], [3450, -1500, 22], [3300, -2100, 23], [3050, -2650, 27], [3350, -2700, 30], [2650, -3150, 28], [2700, -3480, 34], [2100, -3450, 30], [800, -3600, 34], [-650, -3480, 46], [-1200, -3650, 60], [-2100, -3650, 66], [-3450, -3350, 58], [-3600, -900, 44], [3800, -800, 26],
  [2900, -1350, 22.5], [2900, -900, 21.8], [2900, -400, 21], [2900, 100, 20.4], [2650, -400, 22.5], [2650, 100, 23], [3150, -500, 20.5],
  [2350, 0, 40], [2400, -700, 34], [1900, -300, 50], [1800, -800, 48], [2150, -1250, 33], [1950, -1900, 31], [1700, -1600, 40], [2350, -1700, 28], [2350, -2150, 30], [2750, -1900, 24], [2800, -2350, 27], [2400, -2650, 38], [1950, -2500, 40], [2250, -2950, 32], [1550, -2350, 46], [1300, -1700, 60], [1600, -2950, 35], [1500, -1100, 58],
  [1000, -1250, 80], [700, -1700, 86], [100, -1550, 98], [-350, -1750, 108], [450, -2150, 86], [0, -2350, 92], [-450, -2550, 92], [650, -2550, 74], [1100, -2900, 46], [450, -2950, 54], [-100, -2950, 62], [-650, -3000, 76], [0, -3350, 28], [800, -3380, 24], [1600, -3350, 22], [-800, -3420, 60], [-1300, -3420, 78], [-1300, -3000, 92],
  [-700, -900, 88], [-420, -520, 72], [-250, -80, 44], [60, 60, 24], [300, -60, 40], [440, -420, 72], [200, -950, 84], [560, -900, 82], [200, -1300, 104], [850, -300, 52], [1000, -700, 72], [-850, -300, 66], [-1200, -150, 50], [-1100, 120, 30], [1250, -60, 38], [1500, -500, 56],
  [-1650, 120, 22], [-1500, -200, 42], [-1950, -80, 26], [-2250, -330, 40], [-2600, -420, 46], [-2850, -420, 44], [-2700, -800, 58], [-3250, -620, 46],
  [-1750, -1900, 70], [-2900, -1700, 62], [-3400, -1200, 48], [-3400, -1900, 58], [-3150, -2300, 74], [-2700, -2900, 82], [-3200, -2950, 62], [-2300, -3350, 72], [-1800, -3420, 74],
];
// Rounded hills: [x, z, height, radius x, radius z, rotation deg, crispness 1..3]
const HILLS: number[][] = [
  [-430, -260, 92, 330, 230, -8, 1.5], [-880, -420, 46, 330, 260, 20, 1.4], [330, -330, 52, 210, 260, 10, 1.4], [-330, -1120, 46, 300, 260, 0, 1.3], [300, -1420, 34, 380, 240, 0, 1.2], [1090, -480, 56, 330, 300, 30, 1.4], [1380, -900, 34, 330, 260, 0, 1.2], [1200, 60, 30, 260, 210, 0, 1.3],
  [1770, 470, 64, 350, 300, 15, 1.6], [2230, 790, 50, 330, 330, 0, 1.5], [1660, 930, 30, 240, 190, 0, 1.5], [2370, 300, 38, 300, 250, -20, 1.4], [2020, 180, 26, 260, 200, 0, 1.3], [2790, 700, 20, 260, 300, 0, 1.2],
  [-120, -2050, 34, 420, 300, 25, 1.2], [420, -1850, 24, 300, 260, 0, 1.2], [-650, -2780, 26, 330, 260, 0, 1.2], [1500, -1450, 18, 340, 260, 30, 1.2], [2560, -2250, 14, 330, 420, 0, 1.2], [2080, -900, 16, 320, 300, 0, 1.2], [2300, -2820, 14, 380, 240, 10, 1.2],
  [2500, 3230, 22, 380, 170, 5, 1.5], [3660, 1250, 14, 160, 330, 0, 1.4], [3780, -800, 20, 150, 420, 0, 1.4], [-2650, -650, 30, 300, 240, 0, 1.3],
];
export const VOLCANO = { x: -1750, z: -1900, rim: 602, lake: 350, lakeR: 372, foot: 1880 };
export const MIRROR = { y: 73, crest: 77.2 };
const MIRROR_POLY: [number, number][] = [[-150, -770], [-190, -870], [-150, -1000], [-40, -1100], [120, -1150], [270, -1125], [350, -1180], [470, -1130], [520, -1010], [505, -880], [440, -790], [330, -742], [200, -722], [60, -726], [-60, -742]];
export const QUARRY = { x: 600, z: -2560, y: 26 };
const GORGE: [number, number][] = [[175, -700], [150, -560], [92, -400], [78, -230], [20, -80], [16, 60], [70, 190], [130, 300]];
export const RUNWAY = { x: 2900, z0: -1310, z1: 300 };

export interface BaseTerrain { h: Float32Array; sd: Float32Array; kind: Float32Array; flow: Float32Array; coast: Line; coastKind: Float32Array; mirror: Line }

/* ------------------------------------------------ helpers ------------------------------------------------ */
/** Smooth surface through scattered heights (multiquadric interpolation), evaluated on a coarse grid. */
function landSurface(n: number, cell: number): Float32Array {
  const P = LAND, m = P.length, c2 = 190 * 190, A: Float64Array[] = [], phi = (dx: number, dz: number): number => Math.sqrt(dx * dx + dz * dz + c2);
  for (let i = 0; i < m; i++) { const r = new Float64Array(m + 2); for (let j = 0; j < m; j++) r[j] = phi(P[i][0] - P[j][0], P[i][1] - P[j][1]) - (i === j ? 4 : 0); r[m] = 1; r[m + 1] = P[i][2]; A.push(r); }
  { const r = new Float64Array(m + 2); r.fill(1, 0, m); A.push(r); }
  const N = m + 1; for (let c = 0; c < N; c++) { let p = c; for (let r = c + 1; r < N; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r; const t = A[c]; A[c] = A[p]; A[p] = t; const pr = A[c]; for (let r = c + 1; r < N; r++) { const f = A[r][c] / pr[c]; if (f) { const q = A[r]; for (let k = c; k <= N; k++) q[k] -= f * pr[k]; } } }
  const w = new Float64Array(N); for (let r = N - 1; r >= 0; r--) { let s = A[r][N]; for (let k = r + 1; k < N; k++) s -= A[r][k] * w[k]; w[r] = s / A[r][r]; }
  const o = new Float32Array(n * n); for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) { const wx = x * cell - THALF, wz = z * cell - THALF; let v = w[m]; for (let j = 0; j < m; j++) v += w[j] * phi(wx - P[j][0], wz - P[j][1]); o[z * n + x] = v; } return o;
}
const smin = (a: number, b: number, k: number): number => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
const smax = (a: number, b: number, k: number): number => -smin(-a, -b, k);

function buildCoast(): { line: Line; kind: Float32Array } {
  const n = COAST.length, xs: number[] = [], zs: number[] = [], ks: number[] = []; let run = 0;
  for (let i = 0; i < n; i++) {
    const b = COAST[i], c = COAST[(i + 1) % n], L = Math.hypot(c[0] - b[0], c[1] - b[1]);
    if (b[2] === 2 && c[2] === 2) { const m = Math.max(1, Math.round(L / 8)); for (let k = 0; k < m; k++) { xs.push(lerp(b[0], c[0], k / m)); zs.push(lerp(b[1], c[1], k / m)); ks.push(2); } run += L; continue; }
    // natural shore: spline, then pushed in and out by noise that dies towards sand and masonry
    const a = COAST[(i + n - 1) % n], d = COAST[(i + 2) % n], l = through([a, b, c, d], { step: 9 }), s0 = nearest(l, b[0], b[1]).s, s1 = nearest(l, c[0], c[1]).s, m = Math.round((s1 - s0) / 9);
    for (let k = 0; k < m; k++) {
      const t = k / m, s = s0 + (s1 - s0) * t, j = Math.min(l.n - 2, Math.floor((s / l.len) * (l.n - 1))), dx = l.x[j + 1] - l.x[j], dz = l.z[j + 1] - l.z[j], q = Math.hypot(dx, dz) || 1, kind = lerp(b[2] === 2 ? 0.2 : b[2], c[2] === 2 ? 0.2 : c[2], t), u = run + s - s0;
      const fade = (b[2] === 2 ? smoothstep(0, 0.6, t) : 1) * (c[2] === 2 ? 1 - smoothstep(0.4, 1, t) : 1), px = l.x[j], pz = l.z[j];
      const off = fade * ((3 + 62 * kind) * fbm2(px / 330, pz / 330, 2, 71) + 38 * kind * kind * fbm2(px / 105, pz / 105, 3, 72) + 4 * noise2(u / 60, 3.3, 73));
      xs.push(px - (dz / q) * off); zs.push(pz + (dx / q) * off); ks.push(kind);
    }
    run += L;
  }
  const line = lineFrom(xs, zs, true), kind = new Float32Array(line.n); for (let i = 0; i < line.n; i++) kind[i] = ks[i % ks.length]; return { line, kind };
}

/* ------------------------------------------------ the volcano ------------------------------------------------ */
/** Distance of the crater rim from the volcano's centre; a = atan2(z, x). */
export const rimRadius = (a: number): number => VOLCANO.rim * (1 + 0.075 * Math.sin(2 * a + 0.5) + 0.05 * Math.sin(3 * a + 2.3) + 0.022 * Math.sin(5 * a + 0.4) + 0.012 * Math.sin(8 * a + 1.7));
export const rimCrest = (a: number): number => 466 + 40 * Math.cos(a - 2.1) + 15 * Math.sin(a * 2 + 0.6) + 7 * Math.sin(a * 5 + 2);
export const shoreRadius = (a: number): number => VOLCANO.lakeR * (1 + 0.06 * Math.sin(2 * a + 0.9) + 0.045 * Math.sin(3 * a + 1.9) + 0.03 * Math.sin(5 * a));
/** Undisturbed cone and caldera: height above the surrounding land, and the ceiling the bowl puts on it. r is measured in units where the rim is VOLCANO.rim. */
function volcanoProfile(r: number, a: number): { cone: number; crater: number } {
  const V = VOLCANO, crest = rimCrest(a), t = sat((V.foot - r) / (V.foot - V.rim));
  // eight big spurs with deep barrancos between them, bending slightly as they run down
  const b = a + (r - V.rim) * 0.00022, lobe = Math.abs(Math.sin(b * 4 + 0.9 * Math.sin(b * 3 + 1) + 0.5 * Math.sin(b * 5))), spur = 1 - 0.36 * (1 - Math.pow(lobe, 0.75)) * smoothstep(640, 1000, r) * smoothstep(V.foot, 1400, r);
  const cone = (crest - 62) * (0.78 * Math.pow(t, 1.66) + 0.22 * t * t * t) * spur;
  let crater = 1e9; // bowl: lake bed, flat shore for the lakeside road, talus, wall
  if (r < V.rim + 60) { const shore = shoreRadius(a), q = r - shore; if (q < 0) crater = V.lake - 1.2 - 26 * (1 - Math.exp(q / 70)); else if (q < 62) crater = V.lake + 0.6 + q * 0.085; else { const u = (q - 62) / (V.rim - 6 - shore - 62); crater = lerp(V.lake + 5.9, crest, Math.pow(sat(u), 1.25)) + Math.max(0, u - 1) * 400; } }
  return { cone, crater };
}

/* ------------------------------------------------ main ------------------------------------------------ */
export function buildBaseTerrain(shelves: MacroRoad[], log: (m: string) => void = () => {}): BaseTerrain {
  let t0 = performance.now(); const lap = (m: string): void => { const t = performance.now(); log(`  ${m} ${(t - t0).toFixed(0)} ms`); t0 = t; };
  const n = TN, N = n * n, coast = buildCoast();
  // signed distance to the shore: exact near it, interpolated from a coarse grid elsewhere
  const cn = 129, cc = 64, sdc = new Float32Array(cn * cn), kc = new Float32Array(cn * cn), poly: number[] = []; for (let i = 0; i < coast.line.n - 1; i++) poly.push(coast.line.x[i], coast.line.z[i]);
  for (let z = 0; z < cn; z++) for (let x = 0; x < cn; x++) { const wx = x * cc - THALF, wz = z * cc - THALF; let b = 1e18, bi = 0; for (let i = 0; i < coast.line.n; i += 4) { const d = (coast.line.x[i] - wx) ** 2 + (coast.line.z[i] - wz) ** 2; if (d < b) { b = d; bi = i; } } sdc[z * cn + x] = Math.sqrt(b) * (inPoly(poly, wx, wz) ? 1 : -1); kc[z * cn + x] = coast.kind[bi]; }
  const kcb = blur(kc, cn, 1, 1), up = (a: Float32Array, m: number): Float32Array => { let q = a, k = m; while (k < n) { q = refine(q, k); k = 2 * k - 1; } return q; };
  const sd = up(sdc, cn), kind = up(kcb, cn), idx = new SegIndex<number>(48); for (let i = 0; i < coast.line.n - 1; i++) idx.seg(coast.line.x[i], coast.line.z[i], coast.line.x[i + 1], coast.line.z[i + 1], i, i + 1, i);
  { // exact ring around the shore + sign by scanline (cheaper than a point-in-polygon test per sample)
    const inside = new Uint8Array(N), X = coast.line.x, Z = coast.line.z;
    for (let z = 0; z < n; z++) { const wz = gx(z) + 1e-4, cut: number[] = []; for (let i = 0; i < coast.line.n - 1; i++) if (Z[i] > wz !== Z[i + 1] > wz) cut.push(X[i] + ((wz - Z[i]) / (Z[i + 1] - Z[i])) * (X[i + 1] - X[i])); cut.sort((a, b) => a - b); for (let k = 0; k + 1 < cut.length; k += 2) { const a = Math.ceil((cut[k] + THALF) / TCELL), b = Math.floor((cut[k + 1] + THALF) / TCELL); for (let x = Math.max(0, a); x <= Math.min(n - 1, b); x++) inside[z * n + x] = 1; } }
    for (let z = 0, i = 0; z < n; z++) for (let x = 0; x < n; x++, i++) { let d = Math.abs(sd[i]); if (d < 150) { let bd = 240, bk = 0; idx.query(gx(x), gx(z), d < 90 ? 100 : 240, (q, _s, e) => { if (e < bd) { bd = e; bk = q; } }); if (bd < 240) { d = bd; kind[i] = lerp(kind[i], coast.kind[bk], smoothstep(110, 20, bd)); } } sd[i] = inside[i] ? d : -d; }
  }
  lap('coast');
  const base = up(landSurface(65, 128), 65); lap('land surface');
  const h = new Float32Array(N), ero = new Float32Array(N), outlet = new Uint8Array(N), V = VOLCANO, mp: number[] = MIRROR_POLY.flat();
  const mirror = through(MIRROR_POLY, { closed: true, step: 6 }), mpoly: number[] = []; for (let i = 0; i < mirror.n - 1; i++) mpoly.push(mirror.x[i], mirror.z[i]);
  const hills = HILLS.map((q) => ({ x: q[0], z: q[1], h: q[2], rx: q[3], rz: q[4], c: Math.cos((q[5] * Math.PI) / 180), s: Math.sin((q[5] * Math.PI) / 180), p: q[6] })), gorge = easeLine(through(GORGE, { step: 6 }), 60);
  // low-frequency noise at half resolution, interpolated: the eye cannot tell, the clock can
  const hn = 513, field = (f: (x: number, z: number) => number): Float32Array => { const o = new Float32Array(hn * hn); for (let z = 0, i = 0; z < hn; z++) for (let x = 0; x < hn; x++, i++) o[i] = f(x * 16 - THALF, z * 16 - THALF); return refine(o, hn); };
  const wx = field((x, z) => noise2(x / 760, z / 760, 11) * 74 + noise2(x / 290, z / 290, 12) * 26), wz = field((x, z) => noise2(x / 760, z / 760, 13) * 74 + noise2(x / 290, z / 290, 14) * 26);
  const roll = field((x, z) => fbm2(x / 620, z / 620, 3, 21)), rough = field((x, z) => ridged2(x / 430, z / 430, 4, 22)); lap('noise fields');
  // region masks (0..1): city stays calm, foothills and forest get relief, farmland rolls gently
  const ragged = (x: number): number => 95 * noise2(x / 430, 3.3, 61) + 45 * noise2(x / 150, 7.7, 62);
  const foothill = (x: number, z: number): number => smoothstep(235, -150, z + ragged(x)) * smoothstep(-3100, -2500, z) * smoothstep(1500, 900, x) * (1 - 0.75 * smoothstep(-1100, -1500, z));
  const farm = (x: number, z: number): number => smoothstep(1000, 1500, x) * smoothstep(250, -150, z) * smoothstep(3500, 3150, x) * (1 - smoothstep(2560, 2700, x) * smoothstep(3200, 3080, x) * smoothstep(-1500, -1380, z) * 0.9);
  for (let z = 0, i = 0; z < n; z++) for (let x = 0; x < n; x++, i++) {
    const X = gx(x), Z = gx(z), d = sd[i], k = kind[i];
    if (d < 0) { // sea floor: gentle in front of sand, deep below cliffs and quays
      const e = -d, sand = -0.2 - e * 0.021 - Math.max(0, e - 130) * 0.035, rock = -2.5 - 9 * (1 - Math.exp(-e / 30)) - e * 0.035, w = sat(k); h[i] = Math.max(-34, lerp(sand, rock, w * w) + noise2(X / 140, Z / 140, 81) * Math.min(1.4, e * 0.012)); outlet[i] = 1; continue;
    }
    let y = base[i]; const fh = foothill(X, Z), fm = farm(X, Z);
    for (const q of hills) { const ax = X - q.x, az = Z - q.z; if (Math.abs(ax) > 560 || Math.abs(az) > 560) continue; const u = (ax * q.c + az * q.s) / q.rx, v = (-ax * q.s + az * q.c) / q.rz, e = u * u + v * v; if (e < 2.6) y += q.h * Math.exp(-Math.pow(e, q.p * 0.62) * 1.55) * smoothstep(2.6, 1.6, e); }
    y += fh * (rough[i] - 0.42) * 78 + fm * (roll[i] * 23 + (rough[i] - 0.45) * 9); let er = 0.55 * fh + 0.3 * fm;
    // volcano, distorted so that no contour is a circle
    const ax = X - V.x, az = Z - V.z, r0 = Math.hypot(ax, az);
    if (r0 < 2150) {
      const a = Math.atan2(az, ax), w = smoothstep(620, 1000, r0), rx = ax + wx[i] * w, rz = az + wz[i] * w, r1 = Math.hypot(rx, rz), rr = rimRadius(a), r = r1 < rr ? (r1 / rr) * V.rim : V.rim + (r1 - rr) * ((V.foot - V.rim) / (V.foot + 20 - rr)), p = volcanoProfile(r, a), low = smoothstep(V.foot, 1250, r);
      y = lerp(y, Math.min(y, 78), low * 0.8) + p.cone; if (r < V.rim + 60) y = Math.min(y, p.crater); er = Math.max(er, smoothstep(660, 820, r) * smoothstep(V.foot + 150, 1500, r) * 1.0); if (r < 640) er = 0; if (r < shoreRadius(a) - 20) outlet[i] = 1;
      const isl = Math.hypot(X + 1842, (Z + 1965) * 1.12) * (1 + 0.12 * noise2(X / 50, Z / 50, 32)); if (isl < 120) y = Math.max(y, V.lake - 24 + 58 * Math.pow(1 - isl / 120, 1.15) - 13 * smoothstep(24, 0, isl)); // cinder cone in the crater lake
    }
    // shore
    if (k < 1.5) { const sand = 0.35 + d * 0.037 + Math.max(0, d - 105) * 0.3, rock = 2.5 + d * 1.75, cap = lerp(sand, rock, Math.pow(sat(k), 1.6)); y = smin(y, cap, 1 + 4 * sat(k)); er *= smoothstep(10, 60, d); }
    h[i] = y; ero[i] = er;
  }
  for (const q of ISLETS) for (let z = Math.max(0, Math.floor((q[1] - (q[2] * 3 + 190) + THALF) / 8)); z < Math.min(n, (q[1] + (q[2] * 3 + 190) + THALF) / 8); z++) for (let x = Math.max(0, Math.floor((q[0] - (q[2] * 3 + 190) + THALF) / 8)); x < Math.min(n, (q[0] + (q[2] * 3 + 190) + THALF) / 8); x++) {
    const X = gx(x), Z = gx(z), i = z * n + x, r = Math.hypot(X - q[0], Z - q[1]), d = q[2] * (1 + 0.42 * noise2(X / (q[2] * 1.1) + 5, Z / (q[2] * 1.1), 91) + 0.15 * noise2(X / 24, Z / 24, 92)) - r; if (d > 0) { h[i] = Math.max(h[i], q[4] ? Math.min(3 + d * 1.6, q[3] * (0.72 + 0.4 * noise2(X / 45, Z / 45, 93))) : Math.min(0.3 + d * 0.06, q[3])); sd[i] = Math.max(sd[i], d); outlet[i] = 0; } else h[i] = Math.max(h[i], Math.max(-34, (q[4] ? -5 + d * 0.3 : -0.3 + d * 0.045 - d * d * 0.0009)));
  }
  lap('shapes');
  // Mirror Lake and the gorge below its dam
  for (let z = Math.floor((-1500 + THALF) / 8); z < (420 + THALF) / 8; z++) for (let x = Math.floor((-700 + THALF) / 8); x < (1000 + THALF) / 8; x++) {
    const i = z * n + x, X = gx(x), Z = gx(z); let y = h[i];
    if (Z < -430) { const inl = inPoly(mpoly, X, Z), e = polyDist(mp, X, Z); if (inl) { y = MIRROR.y - 1 - 30 * smoothstep(0, 130, e); ero[i] = 0; outlet[i] = 1; } else { const bank = MIRROR.y + 1.2 + e * 0.3, dam = sat(smoothstep(-705, -765, Z) + smoothstep(420, 520, X) + smoothstep(-60, -160, X)), rise = MIRROR.y + 2.5 + Math.min(e, 60) * 0.12; if (rise > y) y = lerp(y, rise, dam * smoothstep(230, 60, e)); y = Math.min(y, bank + e * e * 0.004 + 6); ero[i] *= smoothstep(20, 120, e); } }
    const g = nearest(gorge, X, Z); if (g.d < 330 && !outlet[i]) { const u = g.s / gorge.len, floor = lerp(33, 17.5, Math.pow(u, 0.75)), wide = lerp(16, 60, u * u), side = lerp(0.62, 0.1, u); y = smin(y, floor + Math.max(0, g.d - wide) * side + Math.max(0, g.d - wide) ** 2 * 0.0006, 8); }
    h[i] = y;
  }
  // the land leans towards the expressways before water shapes it, so that they sit in valleys and on terraces instead of raw cuts
  for (const r of shelves) { const l = r.line, ix = new SegIndex<number>(96); for (let i = 0; i < l.n - 1; i += 4) { const j = Math.min(l.n - 1, i + 4); ix.seg(l.x[i], l.z[i], l.x[j], l.z[j], l.s[i], l.s[j], 0); }
    const seen = new Uint8Array(N); for (let q = 0; q < l.n; q += 12) { const cx = Math.round((l.x[q] + THALF) / 8), cz = Math.round((l.z[q] + THALF) / 8); for (let z = Math.max(0, cz - 24); z <= Math.min(n - 1, cz + 24); z++) for (let x = Math.max(0, cx - 24); x <= Math.min(n - 1, cx + 24); x++) { const i = z * n + x; if (seen[i]) continue; seen[i] = 1; if (sd[i] < 6) continue; const g = ix.nearest(gx(x), gx(z), 190); if (!g) continue; const w = r.shelf.at(g.s) * smoothstep(185, 24, g.d) * smoothstep(0, 40, sd[i]); if (w <= 0) continue; h[i] = lerp(h[i], r.y.at(g.s) - 0.6, w); ero[i] *= 1 - 0.8 * smoothstep(150, 40, g.d) * Math.min(1, r.shelf.at(g.s) * 1.2); } } }
  lap('lakes, gorge, shelves');
  // ---- water and gravity: coarse pass for the valley network, fine pass for gullies
  const half: Grid = { n: hn, cell: 16, h: new Float32Array(hn * hn) }, eh = new Float32Array(hn * hn), oh = new Uint8Array(hn * hn); for (let z = 0; z < hn; z++) for (let x = 0; x < hn; x++) { const i = 2 * z * n + 2 * x, j = z * hn + x; half.h[j] = h[i]; eh[j] = ero[i]; oh[j] = outlet[i]; }
  const before = Float32Array.from(half.h), fl = new Fluvial(hn), kk = new Float32Array(hn * hn), protect = Float32Array.from(half.h);
  for (let j = 0; j < kk.length; j++) { half.h[j] += eh[j] * (9 * noise2((j % hn) / 5.3, ((j / hn) | 0) / 5.3, 41) + 16 * noise2((j % hn) / 15.7, ((j / hn) | 0) / 15.7, 44)); }
  for (let s = 0; s < 50; s++) {
    if (s % 11 === 0) { fillPits(half, oh); for (let j = 0; j < kk.length; j++) if (eh[j] < 0.02) half.h[j] = protect[j]; }
    for (let j = 0; j < kk.length; j++) { const y = half.h[j], hard = 0.62 + 0.38 * Math.sin(y * 0.115 + 1.3 * Math.sin(y * 0.021)); kk[j] = eh[j] * 0.0175 * (y > 70 ? hard : 1); }
    fl.step(half, oh, kk, 0.5, 9, 9); creep(half, 0.02, eh); if (s % 5 === 4) talus(half, () => 0.74, eh, 3, 0.8);
  }
  lap('valleys');
  const dh = new Float32Array(hn * hn); for (let j = 0; j < dh.length; j++) dh[j] = (half.h[j] - before[j]) * (oh[j] ? 0 : 1); const df = refine(dh, hn);
  for (let i = 0; i < N; i++) if (!outlet[i]) h[i] += df[i] * sat(ero[i] * 30);
  const g8: Grid = { n, cell: 8, h }, fine = new Fluvial(n), kf = new Float32Array(N), mask = new Float32Array(N);
  for (let z = 0, i = 0; z < n; z++) for (let x = 0; x < n; x++, i++) { const e = ero[i]; mask[i] = sat(e * 3); if (e > 0.02 && !outlet[i]) h[i] += e * (3.4 * (ridged2(gx(x) / 88, gx(z) / 88, 2, 42) - 0.4) + 1.1 * noise2(gx(x) / 23, gx(z) / 23, 43)); kf[i] = e * 0.012; }
  let flow = new Float32Array(N); for (let s = 0; s < 7; s++) flow = Float32Array.from(fine.step(g8, outlet, kf, 0.44, 3, 12));
  creep(g8, 0.06, mask, 1);
  talus(g8, (i) => { const y = h[i]; return y > 110 ? 0.86 + 0.75 * Math.max(0, Math.sin(y * 0.115 + 1.3 * Math.sin(y * 0.021))) : 0.62; }, mask, 9); lap('gullies and talus');
  quarry(g8); flats(g8, sd);
  lap('quarry, flats');
  return { h, sd, kind, flow, coast: coast.line, coastKind: coast.kind, mirror };
}

/** Open-cast pit with three benches; the haul road spirals along them. */
function quarry(g: Grid): void {
  const { n, h } = g, Q = QUARRY; for (let z = Math.floor((Q.z - 420 + THALF) / 8); z < (Q.z + 420 + THALF) / 8; z++) for (let x = Math.floor((Q.x - 420 + THALF) / 8); x < (Q.x + 420 + THALF) / 8; x++) {
    const X = gx(x) - Q.x, Z = gx(z) - Q.z, a = Math.atan2(Z, X), R = 1 + 0.14 * Math.sin(a * 2 + 0.8) + 0.07 * Math.sin(a * 5) + 0.05 * noise2(Math.cos(a) * 3, Math.sin(a) * 3, 51), r = Math.hypot(X / 1.22, Z) / R, i = z * n + x;
    if (r > 330) continue; const top = h[i]; let y: number; if (r < 92) y = Q.y + 0.6 * noise2(X / 40, Z / 40, 52); else { const u = (r - 92) / 31, b = Math.floor(u), f = u - b; y = Q.y + (b + smoothstep(0.62, 1.0, f)) * 11.5; } if (y < top) h[i] = y;
  }
}
/** Places that people levelled: harbour, airfield, circuit infield, beaches keep their own profile. */
function flats(g: Grid, sd: Float32Array): void {
  const { n, h } = g; const pad = (x0: number, z0: number, x1: number, z1: number, y: (x: number, z: number) => number, soft: number, w = 1): void => {
    for (let z = Math.max(0, Math.floor((z0 - soft + THALF) / 8)); z <= Math.min(n - 1, (z1 + soft + THALF) / 8); z++) for (let x = Math.max(0, Math.floor((x0 - soft + THALF) / 8)); x <= Math.min(n - 1, (x1 + soft + THALF) / 8); x++) { const X = gx(x), Z = gx(z), i = z * n + x; if (sd[i] < 0) continue; const d = Math.hypot(Math.max(x0 - X, X - x1, 0), Math.max(z0 - Z, Z - z1, 0)), t = w * smoothstep(soft, 0, d) * (soft > 40 ? smoothstep(0, 30, sd[i]) : 1); h[i] = lerp(h[i], y(X, Z), t); }
  };
  pad(2700, -1350, 3000, 340, (_x, z) => 21.4 - 0.0008 * z, 260); // Vulcan Field
  pad(-3340, 1250, -1960, 2440, (x, z) => 4.1 + 0.0004 * (x + 3000) * sat((z - 1500) / 400), 24, 0.96); // Harbor Nine
  pad(-1816, 560, -1640, 1040, () => 4.2, 24); // ore quay
}
/** Bilinear height of the raw grid. */
export function gridHeight(h: Float32Array, x: number, z: number): number {
  const u = clamp((x + THALF) / TCELL, 0, TN - 1.001), v = clamp((z + THALF) / TCELL, 0, TN - 1.001), i = u | 0, j = v | 0, a = u - i, b = v - j, q = j * TN + i;
  return (h[q] * (1 - a) + h[q + 1] * a) * (1 - b) + (h[q + TN] * (1 - a) + h[q + TN + 1] * a) * b;
}
export { smax, smin, linePts };
