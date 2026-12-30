// Drawing kit for the road decal atlas: canvases measured in metres, noise fields shared by all decals, worn road paint, rectangle packer, colour bleeding.
// Canvas: y runs DOWN in pixels, "up" in the picture is the driving direction. r,g,b linear, a = coverage, s = dh/dx (right), t = dh/dy (down), o = roughness.
import sharp from 'sharp';
import { clamp, crackNet, equalise, fbm, flatten, lin, loadScan, mix, mod, normalise, plane, rng, smooth, worley } from './lib.mjs';
export const SS = 2;                                                                                // everything is drawn at twice the final resolution
export const canvas = (wm, hm, rho) => { const w = Math.round(wm * rho), h = Math.round(hm * rho), W = w * SS, H = h * SS, f = () => new Float32Array(W * H); return { w, h, W, H, wm, hm, rho, R: rho * SS, r: f(), g: f(), b: f(), a: f(), s: f(), t: f(), o: f().fill(0.9) }; };

/* ------------------------------------------------ noise fields: tiles of 1024 px that are sampled in metres ------------------------------------------------ */
const FN = 1024; export const at = (f, x, y) => { const u = x * f.k, v = y * f.k, x0 = Math.floor(u), y0 = Math.floor(v), a = u - x0, b = v - y0, X = x0 & 1023, X1 = (x0 + 1) & 1023, Y = (y0 & 1023) << 10, Y1 = ((y0 + 1) & 1023) << 10, p = f.p; return (p[Y + X] * (1 - a) + p[Y + X1] * a) * (1 - b) + (p[Y1 + X] * (1 - a) + p[Y1 + X1] * a) * b; };
const near = (f, x, y) => f.p[((Math.floor(y * f.k) & 1023) << 10) + (Math.floor(x * f.k) & 1023)];
const field = (p, metres) => ({ p, k: FN / metres });
export async function fields() {
  const asp = await loadScan('Asphalt020L@2k', FN); flatten(asp, 30, 0.95); const H = normalise(asp.h), sl = (p) => { const q = normalise(p); for (let i = 0; i < q.length; i++) q[i] *= 0.15; return q; };
  const cells = worley(FN, 56, 31, 0.95, 56, fbm(FN, 30, 3, 32), 0.5), cd = plane(FN); for (let i = 0; i < cd.length; i++) cd[i] = cells.d2[i] - cells.d1[i];
  return {
    stone: field(H, 4.6), as: field(sl(asp.s), 4.6), at: field(sl(asp.t), 4.6),                      // aggregate: height, slopes
    fine: field(normalise(fbm(FN, 300, 2, 41, 0.7)), 4), mid: field(normalise(fbm(FN, 40, 4, 42, 0.55)), 6), big: field(equalise(fbm(FN, 9, 5, 43, 0.52)), 9), soft: field(normalise(fbm(FN, 6, 4, 44, 0.5)), 8),
    streak: field(normalise(fbm(FN, 170, 4, 45, 0.62, 4)), 4), run: field(normalise(fbm(FN, 60, 3, 46, 0.6, 3)), 5), chip: { p: cells.id, k: FN / 5, near: true }, chipEdge: field(cd, 5), net: field(crackNet(FN, 7, 47, 1.7, 0.4), 5), net2: field(crackNet(FN, 22, 48, 1.2, 0.4), 5),
  };
}

/* ------------------------------------------------ rasterising ------------------------------------------------ */
/** SVG shapes -> coverage 0..1 on the canvas. origin 'c': x = 0 in the middle, y = 0 at the bottom edge, y up, unit metres. origin 'tl': pixels of a w x h metre sheet, y down. */
export async function raster(c, inner, origin = 'c') { const R = c.R, tf = origin === 'c' ? `translate(${c.W / 2} ${c.H}) scale(${R} ${-R})` : `scale(${R})`; const { data, info } = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${c.W}" height="${c.H}"><rect width="100%" height="100%" fill="#000"/><g transform="${tf}" fill="#fff" stroke="none">${inner}</g></svg>`)).greyscale().raw().toBuffer({ resolveWithObject: true }); const m = new Float32Array(c.W * c.H), n = info.channels; for (let i = 0; i < m.length; i++) m[i] = data[i * n] / 255; return m; }
export function blurRect(p, w, h, sigma) {
  if (sigma < 0.3) return p; const r = Math.ceil(sigma * 2.6), k = new Float32Array(r * 2 + 1); let s = 0; for (let i = -r; i <= r; i++) s += k[i + r] = Math.exp((-i * i) / (2 * sigma * sigma)); for (let i = 0; i < k.length; i++) k[i] /= s;
  const q = new Float32Array(p.length), o = new Float32Array(p.length); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let v = 0; for (let i = -r; i <= r; i++) { const X = x + i; v += p[y * w + (X < 0 ? 0 : X >= w ? w - 1 : X)] * k[i + r]; } q[y * w + x] = v; }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let v = 0; for (let i = -r; i <= r; i++) { const Y = y + i; v += q[(Y < 0 ? 0 : Y >= h ? h - 1 : Y) * w + x] * k[i + r]; } o[y * w + x] = v; } return o;
}
/** Puts one layer over pixel i. */
export function over(c, i, r, g, b, a, s = 0, t = 0, o = 0.9) { if (a <= 0.002) return; if (a > 1) a = 1; const A = c.a[i], n = a + A * (1 - a), k = a / n; c.r[i] += (r - c.r[i]) * k; c.g[i] += (g - c.g[i]) * k; c.b[i] += (b - c.b[i]) * k; c.s[i] += (s - c.s[i]) * k; c.t[i] += (t - c.t[i]) * k; c.o[i] += (o - c.o[i]) * k; c.a[i] = n; }
/** Adds the slopes of a height field in metres (k exaggerates). */
export function relief(c, H, k = 1) { const { W, H: hh, R } = c; for (let y = 0; y < hh; y++) for (let x = 0; x < W; x++) { const i = y * W + x, l = x ? i - 1 : i, r = x < W - 1 ? i + 1 : i, u = y ? i - W : i, d = y < hh - 1 ? i + W : i; c.s[i] += (H[r] - H[l]) * 0.5 * R * k; c.t[i] += (H[d] - H[u]) * 0.5 * R * k; } }

/* ------------------------------------------------ road paint ------------------------------------------------ */
export const WHITE = [203, 200, 191], YELLOW = [208, 154, 46], RED = [150, 48, 38], BLUE = [48, 80, 124], BLACK = [30, 30, 32];
/** Thermoplastic paint on asphalt: chipped edges, stones that wear through, flakes that broke off along cracks, tyre dirt in driving direction, bevelled rim.
 *  wear 0 = fresh .. 1 = almost gone. dirt 0..1. streak = tyre marks over the paint. */
export function paint(c, N, mask, { rgb = WHITE, wear = 0.4, dirt = 0.5, streak = 0.6, crack = 0.7, flake = 1, seed = 1, rough = 0.6, thick = 0.0022, tileX = 0, tileY = 0 } = {}) {
  const r = rng(seed * 7919 + 13), ox = r() * 90, oy = r() * 90, L = rgb.map(lin), { W, H, R } = c, B = blurRect(mask, W, H, 0.8), E = blurRect(mask, W, H, R * 0.014), T = new Float32Array(W * H);
  const wrapX = tileX ? c.wm : 0, wrapY = tileY ? c.hm : 0, blendIn = (f, x, y) => { let v = f(x + ox, y + oy); const bx = wrapX * 0.25, by = wrapY * 0.25; if (wrapX && x > wrapX - bx) { const k = smooth(wrapX - bx, wrapX, x); v = mix(v, f(x - wrapX + ox, y + oy), k); } if (wrapY && y > wrapY - by) { const k = smooth(wrapY - by, wrapY, y), g = (X) => f(X + ox, y - wrapY + oy); let u = g(x); if (wrapX && x > wrapX - bx) u = mix(u, g(x - wrapX), smooth(wrapX - bx, wrapX, x)); v = mix(v, u, k); } return v; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, m = B[i]; if (m < 0.02) continue; const X = x / R, Y = y / R, h = at(N.stone, X + ox, Y + oy), fine = at(N.fine, X + ox, Y + oy), big = blendIn((a, b) => at(N.big, a, b), X, Y), mid = blendIn((a, b) => at(N.mid, a, b), X, Y);
    const sf = at(N.soft, X + ox, Y + oy), rimW = 1 - smooth(0.55, 0.97, E[i]), w = wear * (0.3 + 1.15 * big + rimW * 0.55) + mid * 0.06, nt = at(N.net, X + ox, Y + oy), cr = nt * crack * smooth(-0.2, 0.9, sf + wear) * smooth(-0.9, 0.4, mid), chip = near(N.chip, X + ox, Y + oy), ce = at(N.chipEdge, X + ox, Y + oy);
    const edge = smooth(0.34, 0.66, m + (h * 0.055 + fine * 0.035 + mid * 0.05) * (0.6 + wear)), gone = flake * smooth(0, 0.06, (w - 0.44) * 1.1 + nt * 0.12 * wear - chip + clamp(0.1 - ce, 0, 0.1) * 0.8), abr = smooth(2.15 - 3.1 * w, 3.0 - 3.1 * w, h + fine * 0.35);
    const a = edge * (1 - gone) * (1 - abr * 0.92) * (1 - cr * 0.85); T[i] = a;
    const st = Math.max(0, at(N.streak, X + ox, Y + oy) * 0.8 + at(N.run, X + oy, Y + ox) * 0.75 - 0.45) * streak, d = clamp(dirt * (0.38 + 0.42 * big + 0.2 * mid + 0.14 * sf - h * 0.09 + rimW * 0.25)), k = Math.exp(h * 0.04 + fine * 0.03 + mid * 0.02 - st * 0.24) * (1 - d * 0.42);
    over(c, i, L[0] * k, L[1] * k * (1 - d * 0.02), L[2] * k * (1 - d * 0.09), a * 0.975, at(N.as, X + ox, Y + oy) * 0.55, at(N.at, X + ox, Y + oy) * 0.55, clamp(rough + fine * 0.03 + d * 0.12 - st * 0.08, 0.35, 0.95));
  }
  const Hm = blurRect(T, W, H, 0.7); for (let i = 0; i < Hm.length; i++) Hm[i] *= thick; relief(c, Hm, 1.4); return c;
}

/* ------------------------------------------------ finishing ------------------------------------------------ */
/** Averages the supersampled canvas in linear light, weighted by coverage. */
export function finish(c) { const { w, h, W } = c, n = w * h, q = { w, h }; for (const k of ['r', 'g', 'b', 'a', 's', 't', 'o']) q[k] = new Float32Array(n); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; let A = 0, v = [0, 0, 0, 0, 0, 0], u = [0, 0, 0, 0, 0, 0]; for (let e = 0; e < SS; e++) for (let f = 0; f < SS; f++) { const j = (y * SS + e) * W + x * SS + f, a = c.a[j], p = [c.r[j], c.g[j], c.b[j], c.s[j], c.t[j], c.o[j]]; A += a; for (let k = 0; k < 6; k++) { v[k] += p[k] * a; u[k] += p[k]; } } const d = A > 1e-4 ? 1 / A : 0, z = 1 / (SS * SS), g = (k) => (d ? v[k] * d : u[k] * z); q.r[i] = g(0); q.g[i] = g(1); q.b[i] = g(2); q.s[i] = g(3); q.t[i] = g(4); q.o[i] = g(5); q.a[i] = A * z; } return q; }
/** MaxRects, best short side fit, no rotation. items: { w, h } incl. padding. Returns false when something does not fit. */
const ORDERS = [(a, b) => Math.max(b.w, b.h) - Math.max(a.w, a.h) || b.w * b.h - a.w * a.h, (a, b) => b.w * b.h - a.w * a.h, (a, b) => b.w + b.h - a.w - a.h, (a, b) => b.h - a.h || b.w - a.w, (a, b) => b.w - a.w || b.h - a.h, (a, b) => Math.min(b.w, b.h) - Math.min(a.w, a.h) || Math.max(b.w, b.h) - Math.max(a.w, a.h)];
const FITS = [(f, i) => [Math.min(f.w - i.w, f.h - i.h), Math.max(f.w - i.w, f.h - i.h)], (f, i) => [f.w * f.h - i.w * i.h, Math.min(f.w - i.w, f.h - i.h)], (f, i) => [f.y + i.h, f.x], (f, i) => [f.x + i.w, f.y]];
export const pack = (items, S) => { const area = items.reduce((s, i) => s + i.w * i.h, 0); if (area > S * S * 0.985) return false; for (const o of ORDERS) for (const f of FITS) if (packOnce(items, S, o, f)) return true; return false; };
function packOnce(items, S, by, fit) {
  let free = [{ x: 0, y: 0, w: S, h: S }]; const order = [...items].sort(by);
  for (const it of order) {
    let best = null, bs = Infinity, bl = Infinity; for (const f of free) if (f.w >= it.w && f.h >= it.h) { const [s, l] = fit(f, it); if (s < bs || (s === bs && l < bl)) { best = f; bs = s; bl = l; } } if (!best) return false; it.x = best.x; it.y = best.y;
    const next = []; for (const f of free) { if (it.x >= f.x + f.w || it.x + it.w <= f.x || it.y >= f.y + f.h || it.y + it.h <= f.y) { next.push(f); continue; } if (it.x > f.x) next.push({ x: f.x, y: f.y, w: it.x - f.x, h: f.h }); if (it.x + it.w < f.x + f.w) next.push({ x: it.x + it.w, y: f.y, w: f.x + f.w - it.x - it.w, h: f.h }); if (it.y > f.y) next.push({ x: f.x, y: f.y, w: f.w, h: it.y - f.y }); if (it.y + it.h < f.y + f.h) next.push({ x: f.x, y: it.y + it.h, w: f.w, h: f.y + f.h - it.y - it.h }); }
    free = next.filter((a, i) => !next.some((b, j) => i !== j && a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h && (i > j || a.w * a.h < b.w * b.h)));
  } return true;
}
/** Fills see-through texels with the colour of the nearest visible ones (pull-push), so that filtering never finds a dark fringe. planes: arrays of S x S, a = coverage. */
export function bleed(planes, a, S) { const go = (P, w, n) => { if (n === 1) return; const m = n >> 1, Q = P.map(() => new Float32Array(m * m)), v = new Float32Array(m * m); for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) { let s = 0; const j = [y * 2 * n + x * 2, y * 2 * n + x * 2 + 1, (y * 2 + 1) * n + x * 2, (y * 2 + 1) * n + x * 2 + 1], o = y * m + x; for (const i of j) s += w[i]; if (s > 0) for (let k = 0; k < P.length; k++) { let t = 0; for (const i of j) t += P[k][i] * w[i]; Q[k][o] = t / s; } v[o] = Math.min(1, s); } go(Q, v, m); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const i = y * n + x, f = w[i]; if (f < 1) { const o = (y >> 1) * m + (x >> 1); for (let k = 0; k < P.length; k++) P[k][i] = P[k][i] * f + Q[k][o] * (1 - f); } } }; const w = new Float32Array(a.length); for (let i = 0; i < w.length; i++) w[i] = clamp(a[i] * 1.6); go(planes, w, S); }
export { near, mod };
