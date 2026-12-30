// Where is the ground? Answers analytically from the road network and the terrain grid, anywhere on the island, without loaded chunks.
// The chunk builder uses the same functions, so what you see is what you drive on.
import { SURFACE, type SurfaceId } from '../../core/surfaces.ts';
import type { GroundHit, GroundSampler, RoadHit, RoadProfile } from '../../core/contracts/world.ts';
import { HALF, biomeAt, gridH, type Island } from './data.ts';

export const HC = 32, HN = 256, VERGE = 2.6, SINK = 0.35;
const LAYER_SURF: Record<string, SurfaceId> = { asphalt: 0, asphalt_fine: 0, asphalt_patched: 1, asphalt_worn: 1, concrete: 2, concrete_slabs: 2, cobble: 3, pavers: 3, planks: 6, gravel: 9, dirt: 8 };
const BIOME_SURF: SurfaceId[] = [SURFACE.sand, SURFACE.sand, SURFACE.grass, SURFACE.grass, SURFACE.grass, SURFACE.grass, SURFACE.dirt, SURFACE.rock, SURFACE.gravel, SURFACE.concrete, SURFACE.grass, SURFACE.gravel, SURFACE.dirt, SURFACE.sand];

export class RoadIndex {
  readonly I: Island; /** CSR hash grid: cell -> segment (index of the first sample). */ readonly start: Int32Array; readonly item: Int32Array; readonly edgeOf: Int32Array;
  /** cell -> junction / apron polygons */ readonly polyStart: Int32Array; readonly polyItem: Int32Array;
  /** polygons: first vertex, count, y, edge to follow for the height (-1 = flat), kind 0 junction, 1 apron */ readonly polys: { s: number; n: number; y: number; on: number; kind: number; x0: number; z0: number; x1: number; z1: number; surf: SurfaceId }[] = [];
  /** Pavement around junction corners: kerb line, outer line (x,z ...), height of the top. */ readonly corners: { node: number; a: number[]; b: number[]; y: number; kerb: number }[] = []; readonly poly: Float32Array;
  readonly hold: Float32Array;                             // widest half width per profile incl. pavement
  constructor(I: Island) {
    this.I = I; const { pts: P } = I, np = P.length / 3; this.edgeOf = new Int32Array(np); this.hold = Float32Array.from(I.profiles, (p) => Math.max(p.wL + p.walkL, p.wR + p.walkR));
    const cnt = new Int32Array(HN * HN + 1), each = (f: (c: number, k: number) => void): void => { for (let e = 0; e < I.ne; e++) { const s = I.es[e], n = I.ec[e], r = this.hold[I.ep[e]] + 7; for (let k = s; k < s + n - 1; k++) { const a = k * 3, x0 = Math.min(P[a], P[a + 3]) - r, x1 = Math.max(P[a], P[a + 3]) + r, z0 = Math.min(P[a + 2], P[a + 5]) - r, z1 = Math.max(P[a + 2], P[a + 5]) + r; for (let j = cl(z0); j <= cl(z1); j++) for (let i = cl(x0); i <= cl(x1); i++) f(j * HN + i, k); } } };
    const cl = (v: number): number => Math.max(0, Math.min(HN - 1, Math.floor((v + HALF) / HC)));
    each((c) => cnt[c + 1]++); for (let i = 0; i < HN * HN; i++) cnt[i + 1] += cnt[i]; this.start = cnt; const at = cnt.slice(); this.item = new Int32Array(cnt[HN * HN]); each((c, k) => { this.item[at[c]++] = k; });
    for (let e = 0; e < I.ne; e++) this.edgeOf.fill(e, I.es[e], I.es[e] + I.ec[e]);
    const add = (s: number, n: number, y: number, on: number, kind: number, surf: SurfaceId): void => { if (n < 3) return; let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (let i = s; i < s + n; i++) { const x = I.poly[i * 2], z = I.poly[i * 2 + 1]; x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); } this.polys.push({ s, n, y, on, kind, x0, z0, x1, z1, surf }); };
    const firstOf = new Map<number, number>(); for (let e = I.ne - 1; e >= 0; e--) firstOf.set(I.path[e], e);
    const surfOf = new Map<number, SurfaceId>(); for (let e = 0; e < I.ne; e++) for (const n of [I.ea[e], I.eb[e]]) if (n >= 0 && !surfOf.has(n)) surfOf.set(n, LAYER_SURF[I.profiles[I.ep[e]].layer] ?? 0);
    for (const n of I.nodes) add(n.p[0], n.p[1], n.y, -1, 0, surfOf.get(n.id) ?? 0); for (const a of I.aprons) add(a[0], a[1], a[4], a[8] >= 0 ? firstOf.get(a[8]) ?? -1 : -1, 1, 0);
    // corners: the kerb line of the file, widened by the pavement of the two roads it joins
    const ends = new Map<number, [number, number, number, number][]>(); for (let e = 0; e < I.ne; e++) { const p = I.profiles[I.ep[e]]; if (p.walkL <= 0) continue; for (const end of [0, 1]) { const nd = end ? I.eb[e] : I.ea[e]; if (nd < 0) continue; let k = I.es[e], s = end ? I.len[e] - I.trimB[e] : I.trimA[e]; while (k < I.es[e] + I.ec[e] - 2 && I.cum[k + 1] < s) k++; const u = Math.max(0, Math.min(1, (s - I.cum[k]) / (I.cum[k + 1] - I.cum[k] || 1))), x = P[k * 3] + (P[k * 3 + 3] - P[k * 3]) * u, z = P[k * 3 + 2] + (P[k * 3 + 5] - P[k * 3 + 2]) * u, fx = I.tx[k] + (I.tx[k + 1] - I.tx[k]) * u, fz = I.tz[k] + (I.tz[k + 1] - I.tz[k]) * u, l = Math.hypot(fx, fz); let q = ends.get(nd); if (!q) ends.set(nd, (q = [])); q.push([x + (fz / l) * p.wL, z - (fx / l) * p.wL, (fz / l) * p.walkL, (-fx / l) * p.walkL], [x - (fz / l) * p.wR, z + (fx / l) * p.wR, (-fz / l) * p.walkR, (fx / l) * p.walkR]); } }
    const extra: number[] = [], base = I.poly.length / 2; const cornerPoly: [number, number, number][] = [];
    for (const n of I.nodes) { const q = ends.get(n.id); if (!q) continue; for (let c = 0; c < n.k.length; c += 2) { const s = n.k[c], m = n.k[c + 1]; if (m < 2) continue; const near = (x: number, z: number): [number, number, number, number] | null => { let b = 9, r = null; for (const w of q) { const d = (w[0] - x) ** 2 + (w[1] - z) ** 2; if (d < b) { b = d; r = w; } } return r; }; const A = near(I.poly[s * 2], I.poly[s * 2 + 1]), B = near(I.poly[(s + m - 1) * 2], I.poly[(s + m - 1) * 2 + 1]); if (!A || !B) continue; const wa = Math.hypot(A[2], A[3]), wb = Math.hypot(B[2], B[3]), a: number[] = [], b: number[] = [];
      for (let i = 0; i < m; i++) { const x = I.poly[(s + i) * 2], z = I.poly[(s + i) * 2 + 1], i0 = Math.max(0, i - 1), i1 = Math.min(m - 1, i + 1), dx = I.poly[(s + i1) * 2] - I.poly[(s + i0) * 2], dz = I.poly[(s + i1) * 2 + 1] - I.poly[(s + i0) * 2 + 1], l = Math.hypot(dx, dz) || 1; let nx = dz / l, nz = -dx / l; if (nx * (x - n.x) + nz * (z - n.z) < 0) { nx = -nx; nz = -nz; } const t = i / (m - 1), w = wa + (wb - wa) * t; if (i === 0) { nx = A[2] / wa; nz = A[3] / wa; } if (i === m - 1) { nx = B[2] / wb; nz = B[3] / wb; } a.push(x, z); b.push(x + nx * w, z + nz * w); }
      this.corners.push({ node: n.id, a, b, y: n.y + 0.15, kerb: 0.15 }); const s0 = base + extra.length / 2; extra.push(...a); for (let i = m - 1; i >= 0; i--) extra.push(b[i * 2], b[i * 2 + 1]); cornerPoly.push([s0, m * 2, n.y + 0.15]); } }
    this.poly = new Float32Array(I.poly.length + extra.length); this.poly.set(I.poly); this.poly.set(extra, I.poly.length); I.poly = this.poly; for (const c of cornerPoly) add(c[0], c[1], c[2], -1, 2, SURFACE.sidewalk);
    const pc = new Int32Array(HN * HN + 1), pe = (f: (c: number, k: number) => void): void => this.polys.forEach((p, k) => { for (let j = cl(p.z0 - 6); j <= cl(p.z1 + 6); j++) for (let i = cl(p.x0 - 6); i <= cl(p.x1 + 6); i++) f(j * HN + i, k); });
    pe((c) => pc[c + 1]++); for (let i = 0; i < HN * HN; i++) pc[i + 1] += pc[i]; this.polyStart = pc; const pa = pc.slice(); this.polyItem = new Int32Array(pc[HN * HN]); pe((c, k) => { this.polyItem[pa[c]++] = k; });
  }
  inside(k: number, x: number, z: number): boolean { const p = this.polys[k]; if (x < p.x0 || x > p.x1 || z < p.z0 || z > p.z1) return false; const q = this.I.poly; let c = false; for (let i = p.s, j = p.s + p.n - 1; i < p.s + p.n; j = i++) { const zi = q[i * 2 + 1], zj = q[j * 2 + 1]; if (zi > z !== zj > z && x < ((q[j * 2] - q[i * 2]) * (z - zi)) / (zj - zi) + q[i * 2]) c = !c; } return c; }
  polyDist(k: number, x: number, z: number): number { const p = this.polys[k], q = this.I.poly; let b = 1e9; for (let i = p.s, j = p.s + p.n - 1; i < p.s + p.n; j = i++) { const ax = q[j * 2], az = q[j * 2 + 1], dx = q[i * 2] - ax, dz = q[i * 2 + 1] - az, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1))), d = (x - ax - dx * t) ** 2 + (z - az - dz * t) ** 2; if (d < b) b = d; } return Math.sqrt(b); }
  polyY(k: number, x: number, z: number): number { const p = this.polys[k]; if (p.on < 0) return p.y; const y = this.pathY(p.on, x, z, p.y); return Math.abs(y - p.y) < 8 ? y : p.y; }
  /** Height of the path that starts with edge e at the point nearest to (x,z). */
  pathY(e: number, x: number, z: number, yRef: number): number { const { I } = this, c = Math.max(0, Math.min(HN - 1, Math.floor((z + HALF) / HC))) * HN + Math.max(0, Math.min(HN - 1, Math.floor((x + HALF) / HC))); let b = 1e9, y = yRef; for (let i = this.start[c]; i < this.start[c + 1]; i++) { const k = this.item[i]; if (I.path[this.edgeOf[k]] !== I.path[e]) continue; proj(I, k, x, z); if (_p.d < b) { b = _p.d; y = _p.y; } } return y; }
}
/** Projection on a road segment (module-level scratch, no allocation). s = metres from the start of the edge, l = lateral (+ left), d = distance to the segment. */
export const _p = { t: 0, s: 0, l: 0, y: 0, d: 0 };
export function proj(I: Island, k: number, x: number, z: number): void {
  const P = I.pts, a = k * 3, ax = P[a], az = P[a + 2], dx = P[a + 3] - ax, dz = P[a + 5] - az, L2 = dx * dx + dz * dz || 1e-9; let t = ((x - ax) * dx + (z - az) * dz) / L2;
  // borders between segments follow the mitre of the smooth directions, as the mesh does
  const ta = (x - ax) * I.tx[k] + (z - az) * I.tz[k], tb = (x - P[a + 3]) * I.tx[k + 1] + (z - P[a + 5]) * I.tz[k + 1]; if (ta - tb > 1e-6) t = ta / (ta - tb); const u = t < 0 ? 0 : t > 1 ? 1 : t, px = ax + dx * u, pz = az + dz * u, L = Math.sqrt(L2);
  _p.t = t; _p.s = I.cum[k] + u * (I.cum[k + 1] - I.cum[k]); _p.y = P[a + 1] + (P[a + 4] - P[a + 1]) * u; _p.l = ((x - ax) * dz - (z - az) * dx) / L; _p.d = Math.hypot(x - px, z - pz);
}
const cellOf = (x: number, z: number): number => { const i = Math.floor((x + HALF) / HC), j = Math.floor((z + HALF) / HC); return i < 0 || j < 0 || i >= HN || j >= HN ? -1 : j * HN + i; };

/** Terrain as it is drawn: the grid, pressed under every road and blended beside it. `tunnel` in the result: this spot lies in a tunnel mouth. */
export const _t = { y: 0, tunnel: false };
export function landHeight(R: RoadIndex, x: number, z: number, sink = SINK): number {
  const { I } = R, c = cellOf(x, z), g = gridH(I, x, z); let y = g; _t.tunnel = false; if (c < 0) { _t.y = y; return y; } let bd = 7, by = 0, low = 1e9;
  for (let i = R.start[c]; i < R.start[c + 1]; i++) {
    const k = R.item[i]; proj(I, k, x, z); if (_p.d > 40) continue; const e = R.edgeOf[k], pr = I.profiles[I.ep[e]], w = _p.l > 0 ? pr.wL + pr.walkL : pr.wR + pr.walkR, d = _p.d - w, st = Math.min(I.st[k], I.st[k + 1]), sb = Math.max(I.st[k], I.st[k + 1]);
    if (sb === 2) { if (d < 1.5 && g < _p.y + 7.5) { _t.tunnel = true; if (d < 0.8) low = Math.min(low, _p.y - sink); } if (st === 2) continue; }
    if (st === 1) { if (d < 3 && pr.cls !== 'pier') low = Math.min(low, _p.y - 1.4); continue; } if (d < bd - 1e-3 || (d < 0 && _p.y < by)) { if (d < 0 && bd < 0 && _p.y > by) continue; bd = d; by = _p.y; }
  }
  for (let i = R.polyStart[c]; i < R.polyStart[c + 1]; i++) { const k = R.polyItem[i], p = R.polys[k]; if (x < p.x0 - 6 || x > p.x1 + 6 || z < p.z0 - 6 || z > p.z1 + 6) continue; const d = R.inside(k, x, z) ? -1 : R.polyDist(k, x, z), py = d < bd ? R.polyY(k, x, z) : 0; if (d < bd && py - g < 4) { bd = d; by = py; } }
  if (bd < 7) { const a = by - sink; if (bd < 2.2) y = a; else { const t = (bd - 2.2) / 4.8; y = a + (g - a) * t * t * (3 - 2 * t); } }
  if (low < y) y = low; _t.y = y; return y;
}

export class IslandGround implements GroundSampler {
  readonly R: RoadIndex; readonly I: Island; constructor(R: RoadIndex) { this.R = R; this.I = R.I; }
  /** Index of the edge whose surface was hit last, -1 = terrain or junction. */ lastEdge = -1;
  sample(x: number, z: number, yRef: number, out: GroundHit, step = 1.2): boolean {
    const y = this.at(x, z, yRef + step); out.surface = this.surf; if (y < -900) { out.hit = false; return false; } out.hit = true; out.y = y; const e = this.lastEdge, top = y + 0.32, a = this.at(x + 0.4, z, top), b = this.at(x - 0.4, z, top), c = this.at(x, z + 0.4, top), d = this.at(x, z - 0.4, top); this.lastEdge = e;
    let nx = a > -900 && b > -900 ? (b - a) / 0.8 : 0, nz = c > -900 && d > -900 ? (d - c) / 0.8 : 0; const m = Math.hypot(nx, nz); if (m > 0.6) { nx *= 0.6 / m; nz *= 0.6 / m; } const l = 1 / Math.sqrt(nx * nx + nz * nz + 1); out.nx = nx * l; out.ny = l; out.nz = nz * l; return true;
  }
  height(x: number, z: number, yRef = 1e4): number { const y = this.at(x, z, yRef + 1.2); return y < -900 ? gridH(this.I, x, z) : y; }
  surf: SurfaceId = 0;
  /** Highest surface not above yMax; -999 = none. */
  at(x: number, z: number, yMax: number): number {
    const { R, I } = this, c = cellOf(x, z); this.lastEdge = -1; if (c < 0) { this.surf = SURFACE.water; return -6; } let best = -999, covered = false, vY = -999;
    for (let i = R.start[c]; i < R.start[c + 1]; i++) {
      const k = R.item[i]; proj(I, k, x, z); if (_p.d > 42) continue; const e = R.edgeOf[k], n = I.es[e] + I.ec[e] - 1; if ((_p.t < 0 && k > I.es[e]) || (_p.t > 1 && k + 1 < n) || _p.t < -0.25 || _p.t > 1.25) continue; const pr = I.profiles[I.ep[e]], left = _p.l > 0, w = left ? pr.wL : pr.wR, walk = left ? pr.walkL : pr.walkR, d = Math.abs(_p.l); if (d > w + walk + VERGE) continue;
      if (d > w + walk) { if (I.st[k] === 0) vY = Math.max(vY, _p.y + pr.kerb * (walk > 0 ? 1 : 0) - ((d - w - walk) / VERGE) * 0.42); continue; }
      let y = _p.y; const mouth = _p.s < I.trimA[e] || _p.s > I.len[e] - I.trimB[e]; let s: SurfaceId = LAYER_SURF[pr.layer] ?? 0; if (d > w && !mouth) { y += pr.kerb; s = SURFACE.sidewalk; } else if (d < pr.median / 2 - 0.15 && !mouth && (pr.medianKind === 'curb' || pr.medianKind === 'planted')) { y += 0.15; s = pr.medianKind === 'planted' ? SURFACE.grass : SURFACE.sidewalk; } if (I.st[k] === 0 && I.st[k + 1] === 0) covered = true; if (y > yMax || y <= best) continue; best = y; this.surf = s; this.lastEdge = e;
    }
    for (let i = R.polyStart[c]; i < R.polyStart[c + 1]; i++) { const k = R.polyItem[i]; if (!R.inside(k, x, z)) continue; const y = R.polyY(k, x, z); covered = true; if (y <= yMax && y > best - 0.2) { best = Math.max(y, best > y + 0.1 ? best : y); this.surf = R.polys[k].surf; } }
    if (!covered || best < -900) { let y = landHeight(R, x, z); const tun = _t.tunnel; if (vY > y && vY < y + 1.2) y = vY; if (!(tun && best > -900) && y <= yMax && y > best) { best = y; this.lastEdge = -1; this.surf = BIOME_SURF[biomeAt(I, x, z)] ?? SURFACE.grass; if (y < -0.4) this.surf = SURFACE.water; } }
    return best;
  }
  roadNear(x: number, z: number, maxDist: number, out: RoadHit, y?: number, drivable = false): boolean {
    const { R, I } = this, r = Math.max(0, Math.ceil(maxDist / HC)), ci = Math.floor((x + HALF) / HC), cj = Math.floor((z + HALF) / HC); let b = maxDist, hit = false;
    for (let ring = 0; ring <= r; ring++) { if (hit && b < (ring - 1) * HC) break; for (let j = cj - ring; j <= cj + ring; j++) for (let i = ci - ring; i <= ci + ring; i++) { if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== ring || i < 0 || j < 0 || i >= HN || j >= HN) continue; const c = j * HN + i;
      for (let q = R.start[c]; q < R.start[c + 1]; q++) { const k = R.item[q]; proj(I, k, x, z); const d = _p.d + (y === undefined ? 0 : Math.max(0, Math.abs(_p.y - y) - 2) * 4); if (d >= b) continue; const e = R.edgeOf[k], pr = I.profiles[I.ep[e]]; if (drivable && (pr.cls === 'pier' || pr.cls === 'runway' || I.len[e] < 24)) continue; b = d; hit = true; out.edge = e; out.dist = _p.d; out.along = _p.s; out.lateral = _p.l; out.y = _p.y; const u = Math.max(0, Math.min(1, _p.t)), a = k * 3; out.x = I.pts[a] + (I.pts[a + 3] - I.pts[a]) * u; out.z = I.pts[a + 2] + (I.pts[a + 5] - I.pts[a + 2]) * u; out.heading = Math.atan2(I.pts[a + 3] - I.pts[a], I.pts[a + 5] - I.pts[a + 2]); out.onRoad = _p.l > 0 ? _p.l < pr.wL : -_p.l < pr.wR; } } }
    return hit;
  }
}
/** Lane centres of a profile as lateral offsets: f = along the edge (negative side), b = against it. */
export function lanes(p: RoadProfile): { f: number[]; b: number[] } { const f: number[] = [], b: number[] = [], w = p.laneW, m = p.median / 2; if (!p.lanesB) { const o = ((p.lanesF - 1) * w) / 2 + (p.shoulderR - p.shoulderL) / 2; for (let i = 0; i < p.lanesF; i++) f.push(o - i * w); } else { for (let i = 0; i < p.lanesF; i++) f.push(-m - w * (i + 0.5)); for (let i = 0; i < p.lanesB; i++) b.push(m + w * (i + 0.5)); } return { f, b }; }
