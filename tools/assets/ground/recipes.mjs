// How every ground layer is made. Each recipe gets the output size n (px) and the density rho (px per metre) and returns a Mat (see lib.mjs).
// All colours are sRGB 0..255 means of the finished tile; they were picked together so that neighbouring materials belong to one family.
import { worley, addHeight, blend, blur, cavity, clamp, clone, crackNet, equalise, fbm, flatten, flattenRelief, grade, KEYS, lin, loadScan, luminance, mat, mix, mod, normalise, plane, relief, rng, setRough, smooth, stats, strokeField, synth } from './lib.mjs';
export const N = 1024;
const px = (metres, rho) => Math.round(metres * rho);
const mul = (m, k) => { for (let i = 0; i < k.length; i++) { m.r[i] *= k[i]; m.g[i] *= k[i]; m.b[i] *= k[i]; } return m; };
const tone = (m, f, amp) => { for (let i = 0; i < f.length; i++) { const k = Math.exp(clamp(f[i], -1, 1) * amp); m.r[i] *= k; m.g[i] *= k; m.b[i] *= k; } return m; };
/** Pull a scan to a common look before several scans are mixed. */
const prep = async (id, size, rgb, { flat = 45, k = 0.75, sd = 0, sat = 0.8, ao = 1, wave = 0 } = {}) => { const m = await loadScan(id, size, { ao }); flatten(m, flat, k); if (wave) flattenRelief(m, wave, 0.7); return grade(m, rgb, { sd, sat }); };
/** Blend towards a flat colour (0..1 mask), optionally with its own roughness: dirt, tar, stains. */
const stain = (m, mask, rgb, k = 1, rough = -1) => { const c = rgb.map(lin); for (let i = 0; i < mask.length; i++) { const a = clamp(mask[i] * k); if (a <= 0) continue; m.r[i] += (c[0] - m.r[i]) * a; m.g[i] += (c[1] - m.g[i]) * a; m.b[i] += (c[2] - m.b[i]) * a; if (rough >= 0) m.o[i] += (rough - m.o[i]) * a; } return m; };
const map = (p, f) => { const q = new Float32Array(p.length); for (let i = 0; i < p.length; i++) q[i] = f(p[i], i); return q; };

/** Paves the tile with rectangles {x,y,w,h} in px (they may cross the border). Every stone shows its own random cut of one of the scans.
 *  Returns the material, the distance to the stone's edge in px (d) and the stone index (id). warp = edge wobble in px. */
function pave(n, rects, scans, seed, { orient = [0, 1, 2, 3], gain = 0.06, warm = 0.012, warp = 0.6, tilt = 0, even = false } = {}) {
  const r = rng(seed), m = mat(n), d = plane(n), id = new Int16Array(n * n).fill(-1), w1 = fbm(n, 64, 3, seed + 1), w2 = fbm(n, 64, 3, seed + 2), O = [[1, 0, 0, 1], [0, -1, 1, 0], [-1, 0, 0, -1], [0, 1, -1, 0]];
  rects.forEach((q, k) => {
    const s = scans[q.scan ?? r.int(scans.length)], M = s.n, [a, b, c, e] = O[orient[r.int(orient.length)]], ox = r.int(M), oy = r.int(M), g = Math.exp(r.gauss() * gain) * (q.gain || 1), t = 1 + r.gauss() * warm, ts = r.gauss() * tilt, tt = r.gauss() * tilt, x0 = Math.floor(q.x), y0 = Math.floor(q.y), x1 = Math.ceil(q.x + q.w), y1 = Math.ceil(q.y + q.h);
    for (let y = y0; y < y1; y++) { const Y = mod(y, n) * n; for (let x = x0; x < x1; x++) { const i = Y + mod(x, n), dd = Math.min(x + 0.5 - q.x, q.x + q.w - x - 0.5, y + 0.5 - q.y, q.y + q.h - y - 0.5); if (id[i] >= 0 && dd <= d[i]) continue; const j = mod(oy + c * (x - x0) + e * (y - y0), M) * M + mod(ox + a * (x - x0) + b * (y - y0), M), S = s.s[j], T = s.t[j]; id[i] = k; d[i] = dd + (w1[i] + w2[i] * (x & 1 ? 1 : 1)) * warp; m.r[i] = s.r[j] * g * t; m.g[i] = s.g[j] * g; m.b[i] = (s.b[j] * g) / t; m.o[i] = s.o[j]; m.h[i] = s.h[j]; m.s[i] = a * S + c * T + ts; m.t[i] = b * S + e * T + tt; } }
  });
  if (even) { const c = new Float64Array(rects.length), v = [0, 1, 2].map(() => new Float64Array(rects.length)), P = [m.r, m.g, m.b]; for (let i = 0; i < id.length; i++) { const k = id[i]; c[k]++; for (let q = 0; q < 3; q++) v[q][k] += P[q][i]; } const mean = P.map((p) => stats(p).mean); for (let i = 0; i < id.length; i++) { const k = id[i]; for (let q = 0; q < 3; q++) P[q][i] *= (mean[q] / (v[q][k] / c[k] || 1)) * (rects[k].gain || 1) * (rects[k].warm ? rects[k].warm ** (1 - q) : 1); }
    // The same sheen everywhere: equal mean roughness and equal relief, otherwise single slabs light up when the sun is low.
    const ro = new Float64Array(rects.length), sl = new Float64Array(rects.length); let all = 0; for (let i = 0; i < id.length; i++) { ro[id[i]] += m.o[i]; const e = m.s[i] ** 2 + m.t[i] ** 2; sl[id[i]] += e; all += e; } const om = stats(m.o).mean; all /= id.length; for (let i = 0; i < id.length; i++) { const k = id[i], z = Math.sqrt(all / (sl[k] / c[k] || all)); m.o[i] += om - ro[k] / c[k]; m.s[i] *= z; m.t[i] *= z; } }
  return { m, d, id };
}

/* ---------------- asphalt ---------------- */
async function asphalt(n, rho) {
  const a = await prep('Asphalt015', px(1.7, rho), [61, 61, 62], { sat: 0.35, wave: 24 }), m = synth(a, n, { cell: 150, seed: 11, sharpness: 6 });
  flatten(m, 60, 0.75); tone(m, fbm(n, 5, 4, 3), 0.07); grade(m, [62, 62, 63], { sd: 0.21, sat: 0.6 }); relief(flattenRelief(m, 24, 0.7), 0.2); return setRough(m, 0.88, 0.04, 0.66, 1);
}
async function wornBase(n, rho, seed) {
  const a = await prep('Asphalt020L@2k', px(4.6, rho), [96, 95, 92], { flat: 60, k: 0.75, sd: 0.2, sat: 0.35 }), b = await prep('asphalt_04', px(4, rho), [97, 95, 91], { flat: 50, k: 0.8, sd: 0.2, sat: 0.4 });
  const m = synth([a, a, b], n, { cell: Math.round(rho * 1.1), seed, sharpness: 8 }); return flatten(m, 55, 0.62, 0.92);
}
async function asphaltWorn(n, rho) {
  const m = await wornBase(n, rho, 5), c = crackNet(n, 3, 9, 1.1, 0.5), keep = equalise(fbm(n, 6, 3, 44)), H = plane(n);
  for (let i = 0; i < c.length; i++) { c[i] *= smooth(0.55, 0.8, keep[i]); H[i] = -c[i] * 0.003; } stain(m, c, [44, 43, 42], 0.62, 0.95); addHeight(m, blur(H, n, 0.6), rho);
  tone(m, fbm(n, 7, 4, 46), 0.05); grade(m, [96, 95, 92], { sd: 0.21, sat: 0.8 }); relief(flattenRelief(m, 40, 0.6), 0.21); return setRough(m, 0.92, 0.035, 0.72, 1);
}
async function asphaltPatched(n, rho) {
  const m = await wornBase(n, rho, 8), r = rng(31); grade(m, [90, 89, 86], { sd: 0.2, sat: 0.7 });
  const fresh = synth(await prep('Asphalt015', px(1.7, rho), [79, 79, 79], { sat: 0.3, wave: 24 }), n, { cell: 130, seed: 4, sharpness: 6 }), coarse = synth(await prep('tarred_gravel', px(2.2, rho), [83, 82, 80], { sat: 0.3, wave: 24 }), n, { cell: 150, seed: 6, sharpness: 6 }), old = await wornBase(n, rho, 19); grade(old, [97, 95, 92], { sd: 0.17, sat: 0.5 });
  for (const q of [fresh, coarse]) flatten(q, 40, 0.8, 0.95);
  const wob = fbm(n, 40, 3, 71), wob2 = fbm(n, 9, 3, 72), H = plane(n), tar = plane(n), rim = plane(n), Q = [fresh, coarse, old];
  // Decades of repairs: a trench across the road, long strips in the wheel tracks, small squares. Tones go up and down around the base, so from far away the tile stays even.
  const P = [[1.05, 0.5, 2.2, 3.5, 2, 1], [3.55, -0.7, 1.1, 2.8, 1, 0.99], [5.0, 1.35, 1.8, 1.2, 0, 1.03], [0.1, 2.5, 0.72, 0.85, 0, 1], [5.55, 3.15, 1.15, 2.8, 2, 0.98], [3.6, 3.45, 1.55, 1.05, 1, 1.03], [0.35, 5.0, 2.7, 0.95, 1, 1.01], [4.2, 5.5, 0.85, 0.7, 0, 1.02]];
  for (const [x, y, w, h, kind, g] of P) {
    const q = Q[kind], ang = (r() - 0.5) * 0.06, ca = Math.cos(ang), sa = Math.sin(ang), cx = (x + w / 2) * rho, cy = (y + h / 2) * rho, hw = (w / 2) * rho, hh = (h / 2) * rho, R = Math.ceil(Math.hypot(hw, hh) + 14), seal = r() < 0.55, tw = r.range(1.6, 2.8), side = Array.from({ length: 4 }, () => r() < 0.75);
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      const i = mod(Math.round(cy) + dy, n) * n + mod(Math.round(cx) + dx, n), X = ca * dx + sa * dy, Y = -sa * dx + ca * dy, u = Math.abs(X) - hw + 5, v = Math.abs(Y) - hh + 5, sd = Math.hypot(Math.max(u, 0), Math.max(v, 0)) + Math.min(Math.max(u, v), 0) - 5 + wob[i] * 2.2 + wob2[i] * 3.2; if (sd > 9) continue;
      const a = 1 - smooth(-0.7, 0.7, sd); if (a > 0) { for (const c of ['r', 'g', 'b']) m[c][i] += (q[c][i] * g - m[c][i]) * a; m.s[i] += (q.s[i] - m.s[i]) * a; m.t[i] += (q.t[i] - m.t[i]) * a; m.o[i] += (q.o[i] - m.o[i]) * a; H[i] = mix(H[i], 0.0035, a); tar[i] *= 1 - a; rim[i] *= 1 - a; }
      const on = side[u > v ? (X > 0 ? 0 : 1) : Y > 0 ? 2 : 3] && seal, e = 1 - smooth(on ? tw - 1 : 0.2, on ? tw + 0.6 + wob[i] : 1.5, Math.abs(sd)); if (on) { if (e > tar[i]) tar[i] = e; } else if (e * 0.5 > rim[i]) rim[i] = e * 0.5;
    }
  }
  // Sealed cracks: glossy bitumen snakes that leave the tile on one side and come back on the other.
  const lines = []; for (const [sx, sy, dirx, w] of [[0, 2.55, 1, 1.9], [4.25, 0, 0, 2.1]]) { const pts = [], K = 40, nx = rng(sx * 91 + sy * 17 + 3), wave = Array.from({ length: 6 }, (_, k) => [nx.range(5, 26) / (1 + k * 0.6), nx() * 6.28, k + 1]); for (let k = 0; k <= K; k++) { let off = 0; for (const [am, ph, f] of wave) off += am * Math.sin(ph + (f * k * 6.283185) / K); const along = (k / K) * n; pts.push(dirx ? [along, sy * rho + off, w * (0.7 + 0.6 * nx())] : [sx * rho + off, along, w * (0.7 + 0.6 * nx())]); } pts[K][2] = pts[0][2]; lines.push(pts); }
  const D = strokeField(n, n, lines, 5, true); for (let i = 0; i < D.length; i++) { const t = 1 - smooth(-0.8, 0.9, D[i] + wob[i] * 1.1); if (t > tar[i]) tar[i] = t; }
  const net = crackNet(n, 12, 3, 1.1, 0.4), keep = equalise(fbm(n, 6, 3, 13)); for (let i = 0; i < net.length; i++) { net[i] *= smooth(0.68, 0.84, keep[i]) * (1 - tar[i]); H[i] += tar[i] * 0.0025 - net[i] * 0.003; }
  stain(m, net, [44, 43, 42], 0.62, 0.95); stain(m, rim, [48, 47, 46], 1); flatten(m, 120, 0.45, 0.8); stain(m, tar, [44, 44, 46], 0.9); grade(m, [85, 84, 82], { sat: 0.8 });
  relief(flattenRelief(m, 40, 0.6), 0.2); for (let i = 0; i < tar.length; i++) { m.s[i] *= 1 - 0.5 * tar[i]; m.t[i] *= 1 - 0.5 * tar[i]; } addHeight(m, blur(H, n, 0.9), rho, 1.1); setRough(m, 0.9, 0.04, 0.7, 1); for (let i = 0; i < tar.length; i++) m.o[i] = mix(m.o[i], 0.72, tar[i] * 0.9); return m;
}
async function asphaltFine(n, rho) {
  const a = await prep('asphalt_track', px(2, rho), [70, 70, 71], { sat: 0.35, wave: 20 }), b = await prep('asphalt_pit_lane', px(2, rho), [70, 70, 71], { sat: 0.3, wave: 20 });
  const m = synth([a, a, b], n, { cell: 180, seed: 21, sharpness: 5 }); flatten(m, 60, 0.8); tone(m, fbm(n, 6, 3, 8), 0.05); grade(m, [70, 70, 72], { sd: 0.14, sat: 0.6 }); relief(flattenRelief(m, 20, 0.8), 0.14); return setRough(m, 0.84, 0.03, 0.68, 1);
}

/* ---------------- concrete and paving ---------------- */
async function concrete(n, rho) {
  const c = [148, 145, 138], a = await prep('hangar_concrete_floor', px(2.2, rho), c, { sd: 0.13, sat: 0.45 }), b = await prep('Concrete047A', px(2.6, rho), c, { sd: 0.1, sat: 0.35 }), d = await prep('granular_concrete', px(2.4, rho), c, { sd: 0.1, sat: 0.4 });
  const m = synth([a, b, d, a], n, { cell: 250, seed: 9, sharpness: 5, hk: 0.2 }); flatten(m, 50, 0.72, 0.92);
  const net = crackNet(n, 2, 19, 1.0, 0.55), keep = equalise(fbm(n, 4, 3, 21)); for (let i = 0; i < net.length; i++) net[i] *= smooth(0.7, 0.85, keep[i]); stain(m, net, [84, 80, 74], 0.7, 0.95);
  tone(m, fbm(n, 6, 5, 33), 0.06); grade(m, c, { sat: 0.9 }); relief(flattenRelief(m, 30, 0.7), 0.12); return setRough(m, 0.84, 0.05, 0.6, 0.98);
}
async function concreteSlabs(n, rho) {
  const c = [141, 138, 131], S = await Promise.all([prep('brushed_concrete', px(2.5, rho), c, { flat: 90, k: 0.5, sd: 0.12, sat: 0.4 }), prep('hangar_concrete_floor', px(2.2, rho), c, { flat: 70, k: 0.6, sd: 0.13, sat: 0.4 }), prep('concrete_floor_02', px(3, rho), c, { flat: 60, k: 0.75, sd: 0.13, sat: 0.35 })]);
  const big = S.map((q, i) => { const g = synth(q, n, { cell: 230, seed: 50 + i, sharpness: 6 }); flatten(g, 110, 0.5); return g; }), s = n / 2, rects = [[0, 0, 0, 1.012], [1, 0, 1, 0.985], [0, 1, 2, 0.988], [1, 1, 1, 1.015]].map(([x, y, scan, gain]) => ({ x: x * s, y: y * s, w: s, h: s, scan, gain }));
  const { m, d } = pave(n, rects, big, 3, { gain: 0, warm: 0, warp: 0.5, even: true }), chip = fbm(n, 26, 3, 5), H = plane(n), joint = plane(n), grime = plane(n), dirt = fbm(n, 7, 4, 6);
  for (let i = 0; i < d.length; i++) { const w = 2.1 + Math.max(0, chip[i] - 0.42) * 26; joint[i] = 1 - smooth(w - 0.8, w + 0.8, d[i]); H[i] = -0.006 * (1 - smooth(w - 1.5, w + 1.8, d[i])); grime[i] = Math.exp(-d[i] / (0.14 * rho)) * clamp(0.75 + dirt[i]); }
  // One slab in the set has cracked across a corner, the rest only show crazing.
  const r = rng(77), cr = []; const walk = (x, y, a, L, w) => { const p = [[x, y, w]]; for (let k = 0; k < L; k++) { a += (r() - 0.5) * 0.5; x += Math.cos(a) * 9; y += Math.sin(a) * 9; p.push([x, y, w * (0.5 + 0.7 * r())]); } cr.push(p); }; walk(s + 6, s * 0.62, 0.62, 40, 0.8); walk(s * 0.3, s + 8, 1.35, 46, 0.6); walk(s * 1.55, s * 2 - 8, -1.2, 26, 0.55);
  const D = strokeField(n, n, cr, 4, true), crack = map(D, (v) => 1 - smooth(-0.3, 0.8, v)); for (let i = 0; i < H.length; i++) H[i] -= crack[i] * 0.003;
  flatten(m, 260, 0.35); stain(m, grime, [92, 87, 78], 0.36); stain(m, crack, [70, 66, 60], 0.8); grade(m, c, { sat: 0.9 }); stain(m, joint, [54, 52, 50], 0.9); grade(m, c);
  relief(flattenRelief(m, 30, 0.7), 0.13); addHeight(m, blur(H, n, 0.8), rho, 0.9); setRough(m, 0.84, 0.05, 0.6, 0.98); for (let i = 0; i < joint.length; i++) m.o[i] = mix(m.o[i], 0.72, joint[i]); return m;
}
async function sidewalk(n, rho) {
  const c = [151, 148, 141], a = await prep('granular_concrete', px(2.4, rho), c, { sd: 0.1, sat: 0.4 }), b = await prep('Concrete047A', px(2.6, rho), c, { sd: 0.09, sat: 0.35 }), e = await prep('gravel_embedded_concrete', px(2.2, rho), c, { sd: 0.11, sat: 0.4 });
  const K = 4, s = n / K, rects = []; for (let y = 0; y < K; y++) for (let x = 0; x < K; x++) rects.push({ x: x * s, y: y * s, w: s, h: s, scan: [0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1][y * K + x], gain: 1 + [1, -2, 2, -1, -1, 2, -2, 1, 2, -1, 1, -2, -2, 1, -1, 2][y * K + x] * 0.013, warm: 1 + [0, 1, -1, 1, 1, -1, 0, -1, -1, 0, 1, 1, 0, 1, -1, -1][y * K + x] * 0.007 });
  const { m, d, id } = pave(n, rects, [a, b, e].map((q, i) => flatten(synth(q, n, { cell: 200, seed: 90 + i, sharpness: 5 }), 70, 0.6)), 12, { gain: 0, warm: 0, warp: 0.35, tilt: 0.004, even: true });
  const broom = fbm(n, 6, 3, 14, 0.7, 256), broom2 = fbm(n, 256, 3, 15, 0.7, 6), H = plane(n), joint = plane(n), grime = plane(n), dirt = fbm(n, 8, 4, 16), chip = fbm(n, 40, 3, 17), flip = rng(8), dir = Array.from({ length: K * K }, () => flip() < 0.8);
  for (let i = 0; i < d.length; i++) {
    const w = 1.5 + Math.max(0, chip[i] - 0.5) * 16, frame = smooth(0.055 * rho, 0.072 * rho, d[i]);          // trowelled 6 cm border around each panel, broomed inside
    joint[i] = 1 - smooth(w - 0.6, w + 1.0, d[i]); H[i] = -0.007 * (1 - smooth(0.4, 4.2, d[i])) + (dir[id[i]] ? broom[i] : broom2[i]) * 0.0009 * frame; const k = 1.022 - 0.022 * frame + 0.028 * (dir[id[i]] ? broom[i] : broom2[i]) * frame; m.r[i] *= k; m.g[i] *= k; m.b[i] *= k; grime[i] = Math.exp(-d[i] / (0.05 * rho)) * clamp(0.8 + dirt[i]);
  }
  const r = rng(5), gum = []; for (let k = 0; k < 46; k++) { const x = r() * n, y = r() * n, q = r.range(1.6, 4.2); gum.push([[x, y, q], [x + r.range(-2, 2), y + r.range(-2, 2), q * 0.8]]); } const G = map(strokeField(n, n, gum, 4, true), (v) => 1 - smooth(-0.8, 0.9, v));
  const cr = []; const walk = (x, y, ang, L) => { const p = [[x, y, 0.55]]; for (let k = 0; k < L; k++) { ang += (r() - 0.5) * 0.6; x += Math.cos(ang) * 8; y += Math.sin(ang) * 8; p.push([x, y, 0.3 + 0.4 * r()]); } cr.push(p); }; walk(s + 3, s * 0.4, 0.5, 34); walk(s * 2.7, s * 2 + 3, 1.8, 32); walk(s * 3 + 3, s * 3.3, 0.35, 30);
  const crack = map(strokeField(n, n, cr, 3, true), (v) => 1 - smooth(-0.3, 0.7, v)); for (let i = 0; i < H.length; i++) H[i] -= crack[i] * 0.002;
  flatten(m, 240, 0.25); stain(m, grime, [96, 91, 82], 0.42); stain(m, G, [98, 95, 90], 0.42); stain(m, crack, [80, 76, 70], 0.75); grade(m, c, { sat: 0.9 }); stain(m, joint, [66, 63, 58], 0.86); grade(m, c);
  relief(flattenRelief(m, 24, 0.8), 0.1); addHeight(m, blur(H, n, 0.7), rho, 0.9); return setRough(m, 0.86, 0.04, 0.66, 0.98);
}
async function pavers(n, rho) {
  const U = n / 40, tones = [[139, 133, 124], [126, 121, 114], [150, 143, 132], [136, 122, 110]], scans = []; for (let i = 0; i < 4; i++) scans.push(await prep(i & 1 ? 'granular_concrete' : 'gravel_embedded_concrete', px(1.8, rho), tones[i], { flat: 24, k: 0.8, sd: 0.13, sat: 0.4 }));
  const r = rng(61), rects = []; for (let j = 0; j < 40; j++) for (let i = 0; i < 40; i++) { const t = mod(i - j, 4), u = r(), scan = u < 0.46 ? 0 : u < 0.72 ? 1 : u < 0.9 ? 2 : 3; if (t === 0) rects.push({ x: i * U, y: j * U, w: 2 * U, h: U, scan }); else if (t === 3) rects.push({ x: i * U, y: j * U, w: U, h: 2 * U, scan }); }   // 20 x 10 cm blocks, 90 degree herringbone
  const { m, d } = pave(n, rects, scans, 62, { gain: 0.05, warm: 0.012, warp: 0.35, tilt: 0.02 }), H = plane(n), joint = plane(n), chip = fbm(n, 90, 2, 63), dirt = equalise(fbm(n, 6, 4, 64));
  for (let i = 0; i < d.length; i++) { const w = 1.0 + Math.max(0, chip[i] - 0.45) * 5; joint[i] = 1 - smooth(w - 0.7, w + 0.8, d[i]); H[i] = -0.0045 * (1 - smooth(0.3, 3.4, d[i])); }
  flatten(m, 120, 0.4); stain(m, map(dirt, (v) => smooth(0.55, 1, v)), [104, 98, 88], 0.2); stain(m, joint, [74, 69, 61], 0.82, 0.95); grade(m, [133, 127, 118]);
  const keepS = m.s, keepT = m.t; relief(m, 0.12); addHeight(m, blur(H, n, 0.6), rho, 0.8); void keepS; void keepT; return setRough(m, 0.84, 0.05, 0.6, 0.98);
}
async function cobble(n) {
  const m = await loadScan('PavingStones151@2k', n); flatten(m, 120, 0.7, 0.8); grade(m, [110, 106, 100], { contrast: 0.92, sat: 0.75 }); relief(m, 0.34); return setRough(m, 0.76, 0.09, 0.45, 0.98);
}

/* ---------------- nature ---------------- */
async function grass(n, rho) {
  const g = [85, 92, 51], s1 = await prep('Grass004', px(1.5, rho), g, { flat: 45, sd: 0.36, sat: 0.42 }), s2 = await prep('leafy_grass', px(2, rho), [88, 92, 52], { flat: 40, sd: 0.34, sat: 0.5 }), s3 = await prep('sparse_grass', px(2, rho), [86, 87, 53], { flat: 40, sd: 0.34, sat: 0.5 });
  const m = synth(s1, n, { cell: 120, seed: 2, sharpness: 6 }), b = synth([s2, s2, s3], n, { cell: 150, seed: 3, sharpness: 6 }), f = equalise(fbm(n, 8, 4, 7)), k = plane(n);
  for (let i = 0; i < k.length; i++) k[i] = smooth(0.25, 0.75, f[i]) * 0.92; blend(m, b, k); flatten(m, 40, 0.82, 0.9); tone(m, fbm(n, 6, 3, 91), 0.05);
  grade(m, g, { sd: 0.35, sat: 0.95 }); relief(flattenRelief(m, 30, 0.7), 0.42); return setRough(m, 0.95, 0.025, 0.82, 1);
}
async function grassDry(n, rho) {
  const g = [143, 128, 86], s1 = await prep('withered_grass', px(2, rho), g, { flat: 40, sd: 0.27, sat: 0.6 }), s2 = await prep('leafy_grass', px(2, rho), [139, 127, 84], { flat: 40, sd: 0.27, sat: 0.4 }), s3 = await prep('sparse_grass', px(2, rho), [140, 125, 86], { flat: 40, sd: 0.27, sat: 0.4 });
  const m = synth([s1, s1, s3], n, { cell: 170, seed: 12, sharpness: 6 }), b = synth(s2, n, { cell: 170, seed: 13, sharpness: 6 }), f = equalise(fbm(n, 8, 4, 17)), k = plane(n); for (let i = 0; i < k.length; i++) k[i] = smooth(0.4, 0.85, f[i]) * 0.85; blend(m, b, k); flatten(m, 42, 0.82, 0.88); tone(m, fbm(n, 6, 3, 19), 0.045);
  grade(m, g, { sd: 0.27, sat: 0.95 }); relief(flattenRelief(m, 30, 0.7), 0.38); return setRough(m, 0.95, 0.025, 0.82, 1);
}
async function dirt(n, rho) {
  const c = [117, 101, 81], s1 = await prep('dirt_floor', px(2.1, rho), c, { flat: 40, sd: 0.22, sat: 0.5 }), s2 = await prep('Ground103', px(2.2, rho), c, { flat: 40, sd: 0.22, sat: 0.4 }), s3 = await prep('dry_ground_rocks', px(3.6, rho), [115, 101, 84], { flat: 36, k: 0.88, sd: 0.27, sat: 0.5 });
  const m = synth([s1, s2, s2], n, { cell: 190, seed: 41, sharpness: 6 }), b = synth(s3, n, { cell: 230, seed: 42, sharpness: 7 }), f = equalise(fbm(n, 9, 4, 43)), hb = normalise(b.h), k = plane(n); for (let i = 0; i < k.length; i++) k[i] = smooth(0.5, 0.78, f[i] + clamp(hb[i], -1.5, 2.5) * 0.07); blend(m, b, k); flatten(m, 42, 0.8, 0.9); tone(m, fbm(n, 6, 3, 45), 0.05);
  grade(m, c, { sd: 0.24, sat: 0.95 }); relief(flattenRelief(m, 50, 0.5), 0.3); return setRough(m, 0.94, 0.03, 0.78, 1);
}
async function gravel(n, rho) {
  const c = [128, 122, 112], s1 = await prep('Gravel035', px(1.9, rho), c, { flat: 36, k: 0.85, sd: 0.33, sat: 0.55 }), s2 = await prep('floor_pebbles_01', px(2.2, rho), c, { flat: 36, k: 0.85, sd: 0.33, sat: 0.5 });
  const m = synth([s1, s1, s2], n, { cell: 170, seed: 51, sharpness: 9, hk: 0.5 }); flatten(m, 40, 0.82, 0.92); grade(m, c, { sd: 0.33, sat: 0.9 }); relief(flattenRelief(m, 40, 0.6), 0.42); return setRough(m, 0.91, 0.04, 0.7, 1);
}
async function sand(n, rho) {
  const c = [196, 178, 145], s1 = await prep('Ground054', px(3.5, rho), c, { flat: 80, sat: 0.8 }), s2 = await prep('Ground080', px(2.6, rho), c, { flat: 80, sat: 0.7 });
  const m = synth([s1, s1, s2], n, { cell: 260, seed: 55, sharpness: 4, rot: 4 }); flatten(m, 80, 0.7); tone(m, fbm(n, 5, 4, 56), 0.05); grade(m, c, { contrast: 1.15, sat: 0.9 }); relief(flattenRelief(m, 60, 0.4), 0.24); return setRough(m, 0.95, 0.02, 0.85, 1);
}
async function rock(n, rho) {
  const c = [98, 94, 88], s1 = await prep('Rock030', px(4, rho), c, { flat: 90, k: 0.65, sat: 0.7 }), s2 = await prep('Rock050', px(4, rho), c, { flat: 90, k: 0.65, sat: 0.5 });
  const m = synth([s1, s2], n, { cell: 340, seed: 65, sharpness: 9, hk: 0.55 }); flatten(m, 110, 0.6); grade(m, c, { sd: 0.32, sat: 0.9 }); cavity(m, m.h, 14, 0.18); grade(m, c); relief(m, 0.5); return setRough(m, 0.88, 0.05, 0.62, 1);
}
async function cliff(n, rho) {
  const c = [89, 85, 80], s1 = await prep('Rock022', px(5.2, rho), c, { flat: 120, k: 0.6, sat: 0.9 }), s2 = await prep('marble_cliff_02', px(7.5, rho), [92, 86, 78], { flat: 90, k: 0.8, sd: 0.4, sat: 0.4 });
  const m = synth(s1, n, { cell: 350, seed: 72, sharpness: 10, hk: 0.6, rot: 2 }), b = synth(s2, n, { cell: 400, seed: 73, sharpness: 10, hk: 0.5, rot: 2 }), f = equalise(fbm(n, 3, 4, 74, 0.5, 5)), hb = normalise(b.h), hm = normalise(m.h), k = plane(n); for (let i = 0; i < k.length; i++) k[i] = smooth(0.6, 0.7, f[i] + (hb[i] - hm[i]) * 0.05); blend(m, b, k); flatten(m, 120, 0.6);
  // Weathering of a volcanic wall: rust and pale mineral streaks run down, colours stay muted.
  const run = equalise(fbm(n, 34, 4, 75, 0.55, 3)), run2 = equalise(fbm(n, 22, 4, 76, 0.55, 2)); grade(m, c, { sd: 0.42, sat: 0.85 }); const br = equalise(fbm(n, 6, 4, 77)); stain(m, map(run, (v, i) => smooth(0.66, 1, v) * smooth(0.35, 0.8, br[i])), [116, 92, 72], 0.2); stain(m, map(run2, (v, i) => smooth(0.7, 1, v) * smooth(0.65, 0.2, br[i])), [132, 129, 122], 0.12); cavity(m, m.h, 18, 0.2); grade(m, c); relief(m, 0.62); return setRough(m, 0.88, 0.05, 0.6, 1);
}
async function forest(n, rho) {
  const s1 = await prep('forest_leaves_02', px(3, rho), [88, 74, 48], { flat: 60, k: 0.7, sat: 0.72 }), s2 = await prep('mud_forest', px(2.3, rho), [74, 60, 42], { flat: 50, k: 0.7, sat: 0.7 }), s3 = await prep('forest_leaves_03', px(2.3, rho), [80, 66, 46], { flat: 50, sat: 0.7 });
  const m = synth([s1, s1, s3], n, { cell: 230, seed: 81, sharpness: 9, hk: 0.4 }), b = synth(s2, n, { cell: 220, seed: 82, sharpness: 8 }), f = equalise(fbm(n, 5, 4, 83)), hm = normalise(m.h), k = plane(n); for (let i = 0; i < k.length; i++) k[i] = smooth(0.52, 0.64, f[i] - hm[i] * 0.05); blend(m, b, k); flatten(m, 80, 0.72, 0.6);
  grade(m, [83, 70, 47], { sd: 0.42, sat: 0.9 }); relief(flattenRelief(m, 50, 0.4), 0.45); return setRough(m, 0.94, 0.03, 0.78, 1);
}
async function field(n, rho) {
  // Ripe wheat seen from above: dense ears and stems along V, drilled every 25 cm, soil only shows through in the shade between the rows.
  const soil = synth(await prep('farm_soil', px(2, rho), [98, 79, 55], { flat: 40, sat: 0.5 }), n, { cell: 200, seed: 101, sharpness: 7 }), s1 = await prep('withered_grass', px(1.7, rho), [160, 134, 82], { flat: 36, k: 0.85, sat: 0.5 }), s2 = await prep('leafy_grass', px(1.7, rho), [158, 132, 80], { flat: 36, k: 0.85, sat: 0.2 });
  const m = synth([s1, s1, s2], n, { cell: 140, seed: 102, sharpness: 8, hk: 0.6 }), fib = fbm(n, 256, 3, 103, 0.6, 20), wob = fbm(n, 12, 3, 104, 0.5, 6), gap = fbm(n, 60, 3, 105, 0.5, 16), ears = worley(n, 150, 107, 0.95, 60, wob, 0.6), hs = normalise(m.h), rows = 24, k = plane(n), H = plane(n), sh = plane(n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const i = y * n + x, u = mod((x / n) * rows + wob[i] * 0.22, 1), v = 0.5 + 0.5 * Math.cos((u - 0.5) * 6.283185), e = Math.exp(-((ears.d1[i] / 0.34) ** 2)) * (0.35 + 0.65 * v), g = v + hs[i] * 0.1 + gap[i] * 0.5 + fib[i] * 0.2 + e * 0.35; k[i] = 1 - smooth(-0.12, 0.2, g); H[i] = v * 0.045 * (0.8 + gap[i] * 0.5) + e * 0.012; sh[i] = Math.exp((clamp(v, 0, 1) - 0.62) * 0.34 + fib[i] * 0.36 + (e - 0.3) * 0.5 + gap[i] * 0.16); }
  for (let i = 0; i < sh.length; i++) { const q = i % n === n - 1 ? i - n + 1 : i + 1; m.r[i] *= sh[i]; m.g[i] *= sh[i]; m.b[i] *= sh[i] ** 0.85; m.s[i] += (fib[q] - fib[i]) * 0.7; } blend(m, soil, k, 0.8); flatten(m, 60, 0.75, 0.85); grade(m, [150, 126, 79], { sd: 0.33, sat: 0.95 }); relief(flattenRelief(m, 30, 0.6), 0.34); addHeight(m, blur(H, n, 1.2), rho, 0.6); return setRough(m, 0.95, 0.025, 0.82, 1);
}

/* ---------------- decks and roofs ---------------- */
/** Plank borders in a scan whose boards run vertically: darkest columns. */
function boards(m, minW) { const n = m.n, L = luminance(m), col = new Float32Array(n); for (let x = 0; x < n; x++) { let s = 0; for (let y = 0; y < n; y++) s += Math.log(L[y * n + x]); col[x] = s / n; } const av = col.reduce((a, b) => a + b) / n, cuts = []; for (let x = 0; x < n; x++) { let best = true; for (let k = -minW; k <= minW; k++) if (col[mod(x + k, n)] < col[x]) { best = false; break; } if (best && col[x] < av - 0.18) cuts.push(x); } return cuts; }
async function planks(n, rho) {
  const c = [134, 121, 104], A = await loadScan('old_planks_02', 1024), B = await loadScan('weathered_planks', 1024); for (const q of [A, B]) { flatten(q, 140, 0.6); }
  grade(A, c, { contrast: 0.95, sat: 0.55 }); grade(B, [122, 110, 96], { contrast: 0.85, sat: 0.4 }); const src = [A, B], cuts = src.map((q) => boards(q, 60)), r = rng(121), m = mat(n), K = 26, H = plane(n), nail = [], dark = plane(n);
  console.log('  boards found', cuts.map((q) => q.length).join('+'));
  for (let k = 0; k < K; k++) {
    const x0 = Math.round((k * n) / K), x1 = Math.round(((k + 1) * n) / K), w = x1 - x0; let y0 = Math.round(r() * n); const pieces = [y0, y0 + Math.round(n * r.range(0.4, 0.6)), y0 + n];     // two boards per row, butt joints staggered
    for (let p = 0; p < 2; p++) {
      const si = r() < 0.72 ? 0 : 1, q = src[si], cu = cuts[si], j = r.int(cu.length), a = cu[j], b = cu[(j + 1) % cu.length] + (j + 1 === cu.length ? q.n : 0), ow = b - a, off = r.int(q.n), flip = r() < 0.5, mir = r() < 0.5, g = Math.exp(r.gauss() * 0.1), warm = 1 + r.gauss() * 0.02, sy = q.n / 2 / rho;       // both scans are 2 m tall
      for (let y = pieces[p]; y < pieces[p + 1]; y++) { const Y = mod(y, n) * n, vy = Math.round((flip ? -1 : 1) * (y - pieces[p]) * sy) + off, end = Math.min(y - pieces[p], pieces[p + 1] - 1 - y);
        for (let x = 0; x < w; x++) { const fx = (x + 0.5) / w, sx = a + (mir ? 1 - fx : fx) * ow, i = Y + ((x0 + x) % n); let R = 0, G = 0, Bl = 0, S = 0, T = 0, O = 0, cnt = 0; const st = Math.max(1, Math.round((ow / w) / 2)); for (let e = -st; e <= st; e += st) for (let f = 0; f < 2; f++) { const jx = mod(Math.round(sx + e * 0.6), q.n), jy = mod(vy + f, q.n) * q.n + jx; R += q.r[jy]; G += q.g[jy]; Bl += q.b[jy]; S += q.s[jy]; T += q.t[jy]; O += q.o[jy]; cnt++; }
          m.r[i] = ((R / cnt) * g) * warm; m.g[i] = (G / cnt) * g; m.b[i] = ((Bl / cnt) * g) / warm; m.s[i] = (S / cnt) * (mir ? -1 : 1); m.t[i] = (T / cnt) * (flip ? -1 : 1); m.o[i] = O / cnt; const e2 = Math.min(x + 0.5, w - x - 0.5), gapD = 1 - smooth(0.8, 2.2, Math.min(e2, end + 0.5)); dark[i] = Math.max(dark[i], gapD); H[i] = -0.006 * (1 - smooth(0.5, 3, Math.min(e2, end + 0.5))); } }
      for (const ny of [pieces[p] + 9, pieces[p + 1] - 9]) for (const nx of [0.24, 0.76]) nail.push([[x0 + nx * w, ny, 0.9], [x0 + nx * w + 0.3, ny, 0.9]]);
    }
  }
  const D = strokeField(n, n, nail, 6, true); flatten(m, 200, 0.4); stain(m, map(D, (v) => Math.exp(-Math.max(v, 0) / 2.2)), [58, 46, 38], 0.75); stain(m, dark, [34, 30, 26], 0.92, 0.95); grade(m, c); relief(m, 0.17); addHeight(m, blur(H, n, 0.6), rho, 0.8); return setRough(m, 0.84, 0.06, 0.55, 1);
}
async function metalPlate(n, rho) {
  const c = [112, 110, 107], A = await loadScan('DiamondPlate009', px(1.45, rho)); flatten(A, 50, 0.75); grade(A, c, { contrast: 0.95, sat: 0.35 }); const rust = synth(await prep('metal_plate_02', px(2, rho), [92, 72, 57], { flat: 70, k: 0.7, sat: 0.9 }), n, { cell: 230, seed: 131, sharpness: 6 });
  const s = n / 4, rects = []; for (let y = 0; y < 4; y++) for (let k = 0; k < 2; k++) rects.push({ x: k * 2 * s + (y & 1 ? s : 0), y: y * s, w: 2 * s, h: s }); const { m, d } = pave(n, rects, [A], 132, { orient: [0, 2], gain: 0.05, warm: 0.006, warp: 0.15, tilt: 0.006 });     // 2 x 1 m deck plates
  const f = equalise(fbm(n, 9, 5, 133)), fine = fbm(n, 70, 4, 134), hd = normalise(m.h), run = equalise(fbm(n, 60, 3, 135, 0.55, 9)), H = plane(n), gap = plane(n), k = plane(n), bolts = []; for (const q of rects) for (const [bx, by] of [[0.05, 0.1], [0.95, 0.1], [0.05, 0.9], [0.95, 0.9], [0.5, 0.1], [0.5, 0.9]]) bolts.push([[q.x + bx * q.w, q.y + by * q.h, 3.4], [q.x + bx * q.w + 0.2, q.y + by * q.h, 3.4]]);
  const B = strokeField(n, n, bolts, 8, true); for (let i = 0; i < d.length; i++) { const e = Math.exp(-d[i] / (0.05 * rho)); const drip = Math.exp(-d[i] / (0.16 * rho)) * smooth(0.55, 0.95, run[i]), bolt = Math.exp(-Math.max(B[i], 0) / 9); k[i] = clamp(smooth(0.5, 1.15, f[i] * 0.45 + e * 0.42 + drip * 0.3 + bolt * 0.25 + fine[i] * 0.55 - clamp(hd[i], -1, 1.5) * 0.14)) * 0.72; gap[i] = 1 - smooth(0.8, 2, d[i]); H[i] = -0.005 * (1 - smooth(0.6, 2.6, d[i])) + 0.002 * (1 - smooth(-1.2, 0.8, B[i])); }
  const relS = new Float32Array(m.s), relT = new Float32Array(m.t); blend(m, rust, k); for (let i = 0; i < relS.length; i++) { m.s[i] = relS[i] + m.s[i] * 0.2; m.t[i] = relT[i] + m.t[i] * 0.2; m.o[i] = mix(0.46, 0.8, k[i]) + fine[i] * 0.05; } stain(m, map(B, (v) => smooth(0, 1, v) * (1 - smooth(1.5, 3.4, v))), [44, 38, 34], 0.75); stain(m, gap, [30, 28, 27], 0.95, 0.9); grade(m, c); relief(m, 0.22); addHeight(m, blur(H, n, 0.6), rho, 0.8); for (let i = 0; i < m.o.length; i++) m.o[i] = clamp(m.o[i], 0.34, 0.95); return m;
}
async function roofGravel(n, rho) {
  const c = [143, 138, 128], s1 = await prep('gravel_concrete_02', px(1.9, rho), c, { flat: 36, k: 0.85, sd: 0.26, sat: 0.4 }), s2 = await prep('floor_pebbles_01', px(1.7, rho), c, { flat: 36, k: 0.85, sd: 0.27, sat: 0.4 }), s3 = await prep('Gravel035', px(1.6, rho), c, { flat: 36, k: 0.85, sd: 0.27, sat: 0.4 });
  const m = synth([s2, s3], n, { cell: 150, seed: 141, sharpness: 7, hk: 0.4 }), b = synth(s1, n, { cell: 180, seed: 144, sharpness: 6 }), f = equalise(fbm(n, 9, 4, 142)), k = plane(n); for (let i = 0; i < k.length; i++) k[i] = smooth(0.6, 0.95, f[i]) * 0.8; blend(m, b, k);
  flatten(m, 40, 0.82, 0.92); const g = equalise(fbm(n, 11, 5, 143)); stain(m, map(g, (v) => smooth(0.7, 1, v)), [110, 108, 90], 0.16); tone(m, fbm(n, 7, 4, 145), 0.05); grade(m, c, { sd: 0.27, sat: 0.9 }); relief(flattenRelief(m, 40, 0.6), 0.36); return setRough(m, 0.93, 0.03, 0.78, 1);
}
async function roofTar(n, rho) {
  const c = [70, 69, 69], A = await prep('tarred_gravel', px(3, rho), c, { flat: 40, k: 0.85, sd: 0.13, sat: 0.3, wave: 20 }), B = await prep('asphalt_track', px(2.6, rho), c, { flat: 40, sd: 0.13, sat: 0.3 }), big = [A, B].map((q, i) => synth(q, n, { cell: 190, seed: 150 + i, sharpness: 6 })), r = rng(151), K = 8, s = n / K, rects = [];
  for (let k = 0; k < K; k++) { const y0 = r() * n, cut = n * r.range(0.35, 0.65); rects.push({ x: k * s, y: y0, w: s, h: cut, scan: 1, gain: 1 + r.gauss() * 0.03 }, { x: k * s, y: y0 + cut, w: s, h: n - cut, scan: r() < 0.2 ? 0 : 1, gain: 1 + r.gauss() * 0.03 }); }       // torch-on sheets, 1 m wide, lengthwise seams along V
  const { m, id } = pave(n, rects, big, 152, { orient: [0, 2], gain: 0, warm: 0.006, warp: 0, even: true }), wob = fbm(n, 24, 3, 153), H = plane(n), seam = plane(n); void id;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const i = y * n + x, u = mod(x + wob[i] * 1.6, s), lap = u < 0.1 * rho ? 1 : 0; seam[i] = Math.exp(-(((u - 0.1 * rho) / 2.2) ** 2)) * clamp(0.75 + wob[i]) + 0.35 * lap * clamp(0.5 + wob[i]); H[i] = 0.004 * (1 - smooth(0.1 * rho - 1.4, 0.1 * rho + 1.4, u)); }
  for (const q of rects) for (let x = 0; x < s; x++) for (let e = -3; e <= 3; e++) { const i = mod(Math.round(q.y) + e + Math.round(wob[mod(Math.round(q.x) + x, n)] * 3), n) * n + mod(Math.round(q.x) + x, n); seam[i] = Math.max(seam[i], 1 - Math.abs(e) / 3.5); }
  const pond = equalise(fbm(n, 7, 5, 154)), wear = equalise(fbm(n, 14, 5, 155)); flatten(m, 200, 0.4); stain(m, map(pond, (v) => smooth(0.55, 1, v)), [106, 102, 94], 0.17); stain(m, map(wear, (v) => smooth(0.7, 1, v)), [96, 94, 90], 0.16); grade(m, c, { sat: 0.9 }); stain(m, seam, [38, 38, 40], 0.75); grade(m, c);
  relief(flattenRelief(m, 20, 0.8), 0.14); addHeight(m, blur(H, n, 0.8), rho, 0.9); setRough(m, 0.88, 0.04, 0.7, 1); for (let i = 0; i < seam.length; i++) m.o[i] = mix(m.o[i], 0.58, seam[i] * 0.85); return m;
}

export const RECIPES = {
  asphalt: { metres: 5, bake: asphalt }, asphalt_worn: { metres: 5, bake: asphaltWorn }, asphalt_patched: { metres: 7, bake: asphaltPatched }, asphalt_fine: { metres: 4, bake: asphaltFine },
  concrete: { metres: 5, bake: concrete }, concrete_slabs: { metres: 6, bake: concreteSlabs }, sidewalk: { metres: 5, bake: sidewalk }, pavers: { metres: 4, bake: pavers }, cobble: { metres: 5.4, bake: cobble },
  grass: { metres: 5, bake: grass }, grass_dry: { metres: 5, bake: grassDry }, dirt: { metres: 5, bake: dirt }, gravel: { metres: 4, bake: gravel }, sand: { metres: 6, bake: sand }, rock: { metres: 8, bake: rock }, cliff: { metres: 10, bake: cliff }, forest: { metres: 5, bake: forest }, field: { metres: 6, bake: field },
  planks: { metres: 4, bake: planks }, metal_plate: { metres: 4, bake: metalPlate }, roof_gravel: { metres: 5, bake: roofGravel }, roof_tar: { metres: 8, bake: roofTar },
};
void KEYS; void clone; void mul;
