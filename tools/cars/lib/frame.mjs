// Finds wheels, axes, front end and scale of a raw model, and moves it into car space:
// metres, +Z forward, +Y up, +X left, origin on the ground in the middle of the four hubs.
import { measureComps, transformSoup } from './load.mjs';

const AX = ['x', 'y', 'z'];
const vec = (name) => { const s = name[0] === '-' ? -1 : 1, a = AX.indexOf(name[name.length - 1]); const v = [0, 0, 0]; v[a] = s; return v; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** How round is a component around axis `a`? Returns { r, centre, cover } where cover = worst sector radius / best radius. */
export function roundness(s, comp, a) {
  const b = (a + 1) % 3, c = (a + 2) % 3, cb = comp.centre[b], cc = comp.centre[c], N = 24, rad = new Float64Array(N);
  for (const f of comp.list) for (let k = 0; k < 3; k++) { const o = s.idx[f * 3 + k] * 3, u = s.pos[o + b] - cb, v = s.pos[o + c] - cc, i = Math.min(N - 1, ((Math.atan2(v, u) / (2 * Math.PI) + 0.5) * N) | 0), r = Math.hypot(u, v); if (r > rad[i]) rad[i] = r; }
  const r = Math.max(...rad); return { r, cover: Math.min(...rad) / r };
}

/** Main axes of an island (area weighted): the thin direction of a tyre is its axle, also when the wheel is steered or cambered. */
function thinAxis(s, c) {
  const m = [0, 0, 0], q = [0, 0, 0, 0, 0, 0]; let n = 0; const P = s.pos; for (const f of c.list) for (let k = 0; k < 3; k++) { const o = s.idx[f * 3 + k] * 3, x = P[o] - c.centre[0], y = P[o + 1] - c.centre[1], z = P[o + 2] - c.centre[2]; m[0] += x; m[1] += y; m[2] += z; q[0] += x * x; q[1] += y * y; q[2] += z * z; q[3] += x * y; q[4] += x * z; q[5] += y * z; n++; }
  const [mx, my, mz] = m.map((v) => v / n), M = [[q[0] / n - mx * mx, q[3] / n - mx * my, q[4] / n - mx * mz], [0, q[1] / n - my * my, q[5] / n - my * mz], [0, 0, q[2] / n - mz * mz]]; M[1][0] = M[0][1]; M[2][0] = M[0][2]; M[2][1] = M[1][2]; const V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let it = 0; it < 24; it++) { let i = 0, j = 1; if (Math.abs(M[0][2]) > Math.abs(M[i][j])) { i = 0; j = 2; } if (Math.abs(M[1][2]) > Math.abs(M[i][j])) { i = 1; j = 2; } if (Math.abs(M[i][j]) < 1e-14 * (M[0][0] + M[1][1] + M[2][2])) break; const t = 0.5 * Math.atan2(2 * M[i][j], M[j][j] - M[i][i]), co = Math.cos(t), si = Math.sin(t); for (let k = 0; k < 3; k++) { const a = M[k][i], b = M[k][j]; M[k][i] = co * a - si * b; M[k][j] = si * a + co * b; } for (let k = 0; k < 3; k++) { const a = M[i][k], b = M[j][k]; M[i][k] = co * a - si * b; M[j][k] = si * a + co * b; } for (let k = 0; k < 3; k++) { const a = V[k][i], b = V[k][j]; V[k][i] = co * a - si * b; V[k][j] = si * a + co * b; } }
  const e = [M[0][0], M[1][1], M[2][2]], i = e.indexOf(Math.min(...e)); return [V[0][i], V[1][i], V[2][i]];
}
/** Radius, width and roundness of an island around an arbitrary axis through its centre. */
function discAround(s, c, ax) {
  const u = Math.abs(ax[1]) < 0.9 ? unit3(cross(ax, [0, 1, 0])) : unit3(cross(ax, [1, 0, 0])), v = cross(ax, u), N = 24, rad = new Float64Array(N); let lo = 1e30, hi = -1e30; for (const f of c.list) for (let k = 0; k < 3; k++) { const o = s.idx[f * 3 + k] * 3, x = s.pos[o] - c.centre[0], y = s.pos[o + 1] - c.centre[1], z = s.pos[o + 2] - c.centre[2], a = x * u[0] + y * u[1] + z * u[2], b = x * v[0] + y * v[1] + z * v[2], w = x * ax[0] + y * ax[1] + z * ax[2], i = Math.min(N - 1, ((Math.atan2(b, a) / (2 * Math.PI) + 0.5) * N) | 0), r = Math.hypot(a, b); if (r > rad[i]) rad[i] = r; if (w < lo) lo = w; if (w > hi) hi = w; } const r = Math.max(...rad); return { r, w: hi - lo, cover: Math.min(...rad) / r };
}
const unit3 = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };

function wheelCandidates(s) {
  const cand = []; for (const c of s.comps) {
    if (c.faces < 20) continue; const d = c.max.map((v, i) => v - c.min[i]), big = Math.max(...d); if (big < s.size * 0.03 || big > s.size * 0.32) continue; const ax = thinAxis(s, c), a = ax.map(Math.abs).indexOf(Math.max(...ax.map(Math.abs))); if (Math.abs(ax[a]) < 0.76) continue;
    const ro = discAround(s, c, ax); if (ro.cover < 0.93 || ro.w > ro.r * 1.75) continue; cand.push({ a, c: c.centre, r: ro.r, w: ro.w, comp: c, axis: ax[a] < 0 ? ax.map((v) => -v) : ax });
  }
  return cand;
}
const clusterHubs = (list) => { const hubs = []; for (const x of [...list].sort((p, q) => q.r - p.r)) { const h = hubs.find((q) => Math.hypot(q.c[0] - x.c[0], q.c[1] - x.c[1], q.c[2] - x.c[2]) < q.r * 0.9); if (h) h.members.push(x); else hubs.push({ c: x.c, r: x.r, w: x.w, axis: x.axis, members: [x] }); } return hubs; };

/** Source models that were posed at an angle on their stage: finds the four hubs as a rectangle of any direction. Returns { axis: up axis index, deg } = turn about +axis that aligns the car with the source axes. */
export function findYaw(s) {
  const hubs = clusterHubs(wheelCandidates(s)).slice(0, 14), n = hubs.length; let best = null;
  for (let up = 0; up < 3; up++) { const u = (up + 1) % 3, v = (up + 2) % 3; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) for (let k = j + 1; k < n; k++) for (let l = k + 1; l < n; l++) {
    const q = [hubs[i], hubs[j], hubs[k], hubs[l]], R = Math.max(...q.map((h) => h.r)); if (Math.min(...q.map((h) => h.r)) < R * 0.6 || Math.max(...q.map((h) => h.c[up])) - Math.min(...q.map((h) => h.c[up])) > R * 0.45) continue;
    const m = [u, v].map((a) => q.reduce((t, h) => t + h.c[a], 0) / 4), p = q.map((h) => [h.c[u] - m[0], h.c[v] - m[1]]).sort((a, b) => Math.atan2(a[1], a[0]) - Math.atan2(b[1], b[0])), d = p.map((a) => Math.hypot(...a)); if (Math.max(...d) - Math.min(...d) > R * 0.4) continue;
    const e = p.map((a, t) => [p[(t + 1) % 4][0] - a[0], p[(t + 1) % 4][1] - a[1]]), L = e.map((a) => Math.hypot(...a)); if (Math.abs(L[0] - L[2]) > R * 0.4 || Math.abs(L[1] - L[3]) > R * 0.4) continue; const t = L[0] > L[1] ? 0 : 1, ratio = L[t] / L[1 - t]; if (ratio < 1.25 || ratio > 2.7 || L[1 - t] < R * 2.4) continue;
    const g = Math.atan2(e[t][1] - e[t + 2][1], e[t][0] - e[t + 2][0]), off = g - Math.round(g / (Math.PI / 2)) * Math.PI / 2; if (!best || R > best.R * 1.02) best = { R, axis: up, deg: -off * 180 / Math.PI };
  } } return best && Math.abs(best.deg) > 0.4 ? best : null;
}
/** Turns the raw soup about its (signed) up direction. */
export function turnSoup(s, U, deg) { const a = deg * Math.PI / 180, [x, y, z] = U, c = Math.cos(a), n = Math.sin(a), t = 1 - c, R = [t * x * x + c, t * x * y - n * z, t * x * z + n * y, t * x * y + n * z, t * y * y + c, t * y * z - n * x, t * x * z - n * y, t * y * z + n * x, t * z * z + c]; transformSoup(s, R, [0, 0, 0]); const m = (v) => [0, 1, 2].map((i) => R[i * 3] * v[0] + R[i * 3 + 1] * v[1] + R[i * 3 + 2] * v[2]); for (const p of s.parts) if (p.origin) p.origin = m(p.origin); return m; }

/**
 * Looks for the four tyres: round, flat components of (nearly) equal size that sit on the corners of an axis-aligned rectangle. Steered and cambered wheels are fine (up to 40 degrees).
 * Returns null when the model has no recognisable set, otherwise { lat, up, lon, hubs:[{ c, r, w, axis, comps }] } in source units.
 */
export function findWheels(s) {
  const cand = wheelCandidates(s);

  let best = null;
  for (let a = 0; a < 3; a++) {
    const hubs = clusterHubs(cand.filter((x) => x.a === a));
    // try every combination of 4 among the biggest dozen: rectangle in two axes, level in the third
    const top = hubs.slice(0, 14), n = top.length; if (n < 4) continue;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) for (let k = j + 1; k < n; k++) for (let l = k + 1; l < n; l++) {
      const q = [top[i], top[j], top[k], top[l]], rMax = Math.max(...q.map((h) => h.r)), rMin = Math.min(...q.map((h) => h.r)); if (rMin < rMax * 0.6) continue;
      for (const lon of [(a + 1) % 3, (a + 2) % 3]) {
        const up = 3 - a - lon, sa = [...q].sort((x, y) => x.c[a] - y.c[a]), right = sa.slice(0, 2), left = sa.slice(2); if (left[0].c[a] - right[1].c[a] < rMax * 1.6) continue;
        const f = (g) => g.sort((x, y) => x.c[lon] - y.c[lon]); f(left); f(right); const tol = rMax * 0.35;
        if (Math.abs(left[0].c[lon] - right[0].c[lon]) > tol || Math.abs(left[1].c[lon] - right[1].c[lon]) > tol) continue; const base = left[1].c[lon] - left[0].c[lon]; if (base < rMax * 4 || base > rMax * 16) continue;
        const ups = q.map((h) => h.c[up]); if (Math.min(Math.max(...ups) - Math.min(...ups), ...[1, -1].map((g) => { const e = q.map((h) => h.c[up] + g * h.r); return Math.max(...e) - Math.min(...e); })) > tol || [0, 1].some((e) => Math.abs(left[e].r - right[e].r) > rMax * 0.08 || Math.abs(left[e].c[up] - right[e].c[up]) > rMax * 0.25)) continue; const score = rMax * 4 + rMin - (Math.max(...ups) - Math.min(...ups)); if (!best || score > best.score) best = { score, lat: a, lon, up, hubs: [left[0], left[1], right[0], right[1]] };
      }
    }
  }
  if (!best) return null;
  // the body reaches much further above the hubs than below them; planes, domes and things beside the car do not count
  const base = Math.abs(best.hubs[1].c[best.lon] - best.hubs[0].c[best.lon]), hy = best.hubs.reduce((t, h) => t + h.c[best.up], 0) / 4, mid = [best.lat, best.lon].map((a) => best.hubs.reduce((t, h) => t + h.c[a], 0) / 4); let hi = 0, lo = 0; for (const c of s.comps) { const d = c.max.map((v, i) => v - c.min[i]); if (Math.max(...d) > base * 2.4 || d[best.up] < base * 0.004 || Math.abs(c.centre[best.lat] - mid[0]) > base * 0.45 || Math.abs(c.centre[best.lon] - mid[1]) > base) continue; hi = Math.max(hi, c.max[best.up] - hy); lo = Math.max(lo, hy - c.min[best.up]); }
  best.upSign = hi >= lo ? 1 : -1; for (const h of best.hubs) { h.w = Math.max(...h.members.filter((m) => m.r > h.r * 0.97).map((m) => m.w)); h.comps = h.members.map((m) => m.comp.id); delete h.members; }
  return best;
}

/**
 * Votes for which end is the front. Positive score = the +lon end. Every vote is reported so that a human (or agent) can judge it.
 */
export function findFront(s, wheels) {
  const { lon, lat, up, upSign, hubs } = wheels, mid = hubs.reduce((t, h) => t + h.c[lon], 0) / 4, r = hubs[0].r, votes = []; const vote = (w, why) => { if (w) votes.push({ w, why }); };
  const hy = hubs.reduce((t, h) => t + h.c[up], 0) / 4, hx = hubs.reduce((t, h) => t + h.c[lat], 0) / 4; let lo = 1e30, hi = -1e30; for (const c of s.comps) { if (c.faces < 8) continue; lo = Math.min(lo, c.min[lon]); hi = Math.max(hi, c.max[lon]); }
  const hue = (c) => { const [a, b, d] = c, m = Math.max(a, b, d), n = Math.min(a, b, d); if (m - n < 0.12) return -1; return ((m === a ? (b - d) / (m - n) + 6 : m === b ? (d - a) / (m - n) + 2 : (a - b) / (m - n) + 4) % 6) / 6; };
  const name = { front: 0, rear: 0 }; let redF = 0, redR = 0;
  for (const c of s.comps) {
    const p = s.parts[c.part], m = s.materials[p.mat], label = `${p.name} ${m.name}`.toLowerCase(), z = c.centre[lon] - mid; if (Math.abs(z) < r) continue; const sg = Math.sign(z);
    if (/hood|bonnet|head.?li|headlamp|windshield|windscreen|front|grill|_f[lr]\b|\bf[lr]_|steer/.test(label)) name[sg > 0 ? 'front' : 'rear'] += 1;
    if (/trunk|boot|tail|rear|exhaust|muffler|spoiler|brake.?light|_[br][lr]\b|licen[cs]e/.test(label)) name[sg > 0 ? 'rear' : 'front'] += 1;
    const col = m.emissive[0] + m.emissive[1] + m.emissive[2] > 0.05 ? m.emissive : m.color, h = hue(col), end = z > 0 ? hi - c.max[lon] : c.min[lon] - lo; if ((h < 0.045 && h >= 0 || h > 0.96) && c.area < s.size * s.size * 0.02 && end < r * 1.6 && (c.centre[up] - hy) * upSign > 0) { if (sg > 0) redF += c.area; else redR += c.area; }
  }
  if (name.front + name.rear) vote(3 * (name.front - name.rear) / (name.front + name.rear), `node/material names: ${name.front} point to +, ${name.rear} to -`);
  if (redF + redR > 0) vote(2 * (redR - redF) / (redF + redR), `red lamps: area ${redF.toExponential(1)} at the + end, ${redR.toExponential(1)} at the - end`);
  // mirrors: small mirrored pairs at the outside of the glasshouse are always ahead of the cabin centre
  let half = 0; for (const c of s.comps) if (c.area > s.size * s.size * 0.01) half = Math.max(half, Math.abs(c.max[lat] - hx), Math.abs(c.min[lat] - hx)); let mz = 0, mn = 0;
  for (const c of s.comps) { const d = c.max.map((v, i) => v - c.min[i]); if (Math.abs(c.centre[lat] - hx) > half * 0.72 && (c.centre[up] - hy) * upSign > r * 0.95 && Math.max(...d) < r * 1.1 && Math.max(...d) > r * 0.25 && Math.abs(c.centre[lon] - mid) < r * 3.2) { mz += (c.centre[lon] - mid) * c.area; mn += c.area; } }
  if (mn) vote(1.6 * Math.max(-1, Math.min(1, mz / mn / (r * 0.9))), `door mirrors sit ${(mz / mn / r).toFixed(2)} wheel radii towards ${mz > 0 ? '+' : '-'}`);
  // rear tyres are never narrower than the front ones
  const wide = [0, 1].map((i) => hubs.filter((h) => (h.c[lon] > mid) === !!i).reduce((t, h) => t + h.w * h.r, 0)); if (Math.abs(wide[0] - wide[1]) > 0.03 * (wide[0] + wide[1])) vote(wide[0] > wide[1] ? 1 : -1, `bigger tyres at the ${wide[0] > wide[1] ? '-' : '+'} end`);
  // the roof peak and the glass sit behind the middle on front-engined cars, overhangs are longer behind: weak hint only
  const oF = hi - Math.max(...hubs.map((h) => h.c[lon])), oR = Math.min(...hubs.map((h) => h.c[lon])) - lo; if (Math.abs(oF - oR) > r * 0.15) vote(oR > oF ? 0.4 : -0.4, `longer overhang at the ${oR > oF ? '-' : '+'} end`);
  const score = votes.reduce((t, v) => t + v.w, 0); return { sign: score >= 0 ? 1 : -1, score, sure: Math.abs(score) > 1.2, votes };
}

/** Axis names for a config from a wheel search. */
export function frameFromWheels(s, w, front) { return { up: (w.upSign > 0 ? '+' : '-') + AX[w.up], forward: (front.sign > 0 ? '+' : '-') + AX[w.lon] }; }

/**
 * Applies config.frame to the soup: { forward:'+z', up:'+y', wheelbase:2.665, yaw:0 (deg, applied first about up), stretch:[1,1,1], hubs:[FL,FR,RL,RR] | null (source units), radius:[f,r] | null }.
 * Returns { hubs (car space, FL FR RL RR), radius:[4], width:[4], scale, matrix, offset }.
 */
export function applyFrame(s, fr) {
  const F = vec(fr.forward ?? '+z'), U = vec(fr.up ?? '+y'), L = cross(U, F); const R = [...L, ...U, ...F];
  if (fr.yaw && !fr._wheels) { const m = turnSoup(s, U, fr.yaw); if (fr.hubs) fr = { ...fr, hubs: fr.hubs.map(m) }; } // _wheels: already turned by the caller
  let hubs; if (fr.hubs) hubs = fr.hubs.map((c, i) => ({ c, r: fr.radius ? fr.radius[i >> 1] : null, w: null, axis: null, comps: [] })); else { const w = fr._wheels || findWheels(s); if (!w) throw new Error('No wheels found. Give frame.hubs (FL, FR, RL, RR in source units, see the raw sheet) and frame.radius [front, rear].'); hubs = w.hubs; }
  const rot = (v) => [0, 1, 2].map((i) => R[i * 3] * v[0] + R[i * 3 + 1] * v[1] + R[i * 3 + 2] * v[2]);
  let q = hubs.map((h) => ({ ...h, c: rot(h.c), axis: h.axis ? rot(h.axis) : null })); q.sort((a, b) => b.c[2] - a.c[2]); q = [...q.slice(0, 2).sort((a, b) => b.c[0] - a.c[0]), ...q.slice(2).sort((a, b) => b.c[0] - a.c[0])];
  const base = (q[0].c[2] + q[1].c[2] - q[2].c[2] - q[3].c[2]) / 2, k = fr.scale ?? (fr.wheelbase ?? 2.6) / base, st = fr.stretch ?? [1, 1, 1], S = [k * st[0], k * st[1], k * st[2]];
  const rf = Math.max(q[0].r ?? 0, q[1].r ?? 0), rr = Math.max(q[2].r ?? 0, q[3].r ?? 0), gy = ((q[0].c[1] + q[1].c[1]) / 2 - rf + (q[2].c[1] + q[3].c[1]) / 2 - rr) / 2;
  const cx = (q[0].c[0] + q[1].c[0] + q[2].c[0] + q[3].c[0]) / 4, cz = (q[0].c[2] + q[1].c[2] + q[2].c[2] + q[3].c[2]) / 4, M = R.map((v, i) => v * S[i / 3 | 0]), T = [-cx * S[0], -gy * S[1] + (fr.raise ?? 0), -cz * S[2]];
  transformSoup(s, M, T); s.frame = { M, T, k };
  const toCar = (c) => [0, 1, 2].map((i) => M[i * 3] * c[0] + M[i * 3 + 1] * c[1] + M[i * 3 + 2] * c[2] + T[i]);
  for (const p of s.parts) if (p.origin) p.origin = toCar(p.origin);
  const out = q.map((h) => ({ c: [h.c[0] * S[0] + T[0], h.c[1] * S[1] + T[1], h.c[2] * S[2] + T[2]], r: (h.r ?? 0) * S[1], w: (h.w ?? 0) * S[0], axis: h.axis ? unit3(h.axis[0] < 0 ? h.axis.map((v) => -v) : h.axis) : null, comps: h.comps }));
  // many models are not centred over their own wheels: put the body (flanks between the axles) on x = 0, the wheels are made symmetric later
  let dx = 0; if (fr.centre !== false) { const n = 32, z0 = out[2].c[2] + out[2].r * 1.3, z1 = out[0].c[2] - out[0].r * 1.3, y0 = out[0].r * 1.1, y1 = out[0].r * 2.3, lo = new Float64Array(n).fill(1e9), hi = new Float64Array(n).fill(-1e9), lim = Math.abs(out[0].c[0]) + 0.35, P = s.pos; for (let i = 0; i < P.length; i += 3) { const x = P[i], y = P[i + 1], z = P[i + 2]; if (y < y0 || y > y1 || z < z0 || z > z1 || Math.abs(x) > lim) continue; const b = Math.min(n - 1, ((z - z0) / (z1 - z0) * n) | 0); if (x < lo[b]) lo[b] = x; if (x > hi[b]) hi[b] = x; } const m = [...lo].map((v, i) => (v < 0 && hi[i] > 0 && hi[i] - v > 1 ? (v + hi[i]) / 2 : NaN)).filter(Number.isFinite).sort((a, b) => a - b); dx = m.length ? m[m.length >> 1] : 0; if (Math.abs(dx) < 0.0008 || Math.abs(dx) > 0.06) dx = 0; else { transformSoup(s, [1, 0, 0, 0, 1, 0, 0, 0, 1], [-dx, 0, 0]); for (const p of s.parts) if (p.origin) p.origin[0] -= dx; for (const h of out) h.c[0] -= dx; } }
  return { hubs: out, scale: k, wheelbase: base * k, shifted: dx };
}

/**
 * Turns steered / cambered wheels back to straight ahead (axle = X) around their own hub. Everything inside the tilted wheel cylinder moves along: tyre, rim, disc, caliper.
 * Returns the angles that were removed, in degrees, per hub.
 */
export function straightenWheels(s, hubs, { min = 1.2, reach = 1.03, inner = 0.1, outer = 0.05, skip = null } = {}) {
  const out = []; hubs.forEach((h, i) => {
    const ax = h.axis; if (!ax) { out.push(0); return; } const ang = Math.acos(Math.min(1, ax[0])) * 180 / Math.PI; if (ang < min) { out.push(0); return; } const side = Math.sign(h.c[0]) || 1;
    // rotation that maps ax to +X: about ax x X
    const k = unit3(cross(ax, [1, 0, 0])), c = ax[0], n = Math.sqrt(Math.max(0, 1 - c * c)), t = 1 - c, [x, y, z] = k, R = [t * x * x + c, t * x * y - n * z, t * x * z + n * y, t * x * y + n * z, t * y * y + c, t * y * z - n * x, t * x * z - n * y, t * y * z + n * x, t * z * z + c], verts = new Set(), P = s.pos;
    for (const q of s.comps) { if (skip && skip(q)) continue; const own = h.comps.includes(q.id); if (!own) { let inside = true; for (const f of q.list) { for (let j = 0; j < 3 && inside; j++) { const o = s.idx[f * 3 + j] * 3, a = P[o] - h.c[0], b = P[o + 1] - h.c[1], d = P[o + 2] - h.c[2], w = (a * ax[0] + b * ax[1] + d * ax[2]) * side, r = Math.sqrt(Math.max(0, a * a + b * b + d * d - w * w)); if (r > h.r * reach || w > h.w / 2 + outer || w < -h.w / 2 - inner) inside = false; } if (!inside) break; } if (!inside) continue; } for (const f of q.list) for (let j = 0; j < 3; j++) verts.add(s.idx[f * 3 + j]); }
    for (const v of verts) for (const [arr, o] of [[P, h.c], [s.nrm, [0, 0, 0]]]) { const a = arr[v * 3] - o[0], b = arr[v * 3 + 1] - o[1], d = arr[v * 3 + 2] - o[2]; for (let j = 0; j < 3; j++) arr[v * 3 + j] = R[j * 3] * a + R[j * 3 + 1] * b + R[j * 3 + 2] * d + o[j]; } h.axis = [1, 0, 0]; out.push(ang);
  }); if (out.some((v) => v > 0)) measureComps(s); return out;
}
