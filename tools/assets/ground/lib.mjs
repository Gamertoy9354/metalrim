// Small tileable-texture toolkit used by the ground, noise and decal bakes. Everything works on square, wrap-around Float32 planes, so whatever goes in
// tileable comes out tileable. A material ("Mat") is { n, r,g,b (linear albedo), s,t (surface slopes dh/dx to the right, dh/dy downwards in the image), o (roughness), h (relative height) }.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import sharp from 'sharp';
sharp.concurrency(2); sharp.cache(false);

export const RAW = 'assets-src/ground/raw', BUILD = 'assets-src/ground/build';
export const toLin = new Float32Array(256); for (let i = 0; i < 256; i++) { const c = i / 255; toLin[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
export const lin = (c8) => { const c = c8 / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };                                     // sRGB 0..255 -> linear 0..1
export const srgb = (l) => (l <= 0 ? 0 : l >= 1 ? 255 : (l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055) * 255);                          // linear 0..1 -> sRGB 0..255
export const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const mix = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
export const mod = (a, n) => ((a % n) + n) % n;
export const plane = (n, v = 0) => { const p = new Float32Array(n * n); if (v) p.fill(v); return p; };
export function rng(seed) { let a = (seed ^ 0x9e3779b9) >>> 0; const f = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; f.range = (x, y) => x + (y - x) * f(); f.int = (k) => Math.floor(f() * k); f.gauss = () => { const u = f() || 1e-6; return Math.sqrt(-2 * Math.log(u)) * Math.cos(6.283185307 * f()); }; f.pick = (l) => l[Math.floor(f() * l.length)]; return f; }

/* ------------------------------------------------ resampling and blurs (wrap-around) ------------------------------------------------ */
const kernel = (x) => { x = Math.abs(x); if (x >= 2) return 0; if (x < 1e-6) return 1; const p = Math.PI * x; return (2 * Math.sin(p) * Math.sin(p / 2)) / (p * p); }; // Lanczos-2
/** Resize one w x h plane to dw x dh. Wraps at the borders unless wrap = false. */
export function resample(src, w, h, dw, dh, wrap = true) {
  const pass = (inp, len, lines, out) => {   // resizes along x, writes transposed
    const ratio = len / out, sc = Math.max(1, ratio), sup = 2 * sc, k = Math.ceil(sup * 2) + 1, wt = new Float32Array(out * k), ix = new Int32Array(out * k), res = new Float32Array(out * lines);
    for (let i = 0; i < out; i++) { const c = (i + 0.5) * ratio - 0.5, a = Math.ceil(c - sup); let sum = 0; for (let j = 0; j < k; j++) { const v = kernel((a + j - c) / sc); wt[i * k + j] = v; sum += v; ix[i * k + j] = wrap ? mod(a + j, len) : clamp(a + j, 0, len - 1); } for (let j = 0; j < k; j++) wt[i * k + j] /= sum; }
    for (let y = 0; y < lines; y++) { const o = y * len; for (let i = 0; i < out; i++) { let v = 0; for (let j = i * k, e = j + k; j < e; j++) v += wt[j] * inp[o + ix[j]]; res[i * lines + y] = v; } }
    return res;
  };
  if (w === dw && h === dh) return new Float32Array(src);
  return pass(pass(src, w, h, dw), h, dw, dh);
}
/** Gaussian blur (three box passes, or a direct kernel for small radii), wrap-around. */
export function blur(p, n, sigma) {
  if (sigma < 0.3) return new Float32Array(p);
  let a = new Float32Array(p), b = new Float32Array(n * n);
  if (sigma < 2.5) {
    const r = Math.ceil(sigma * 3), k = []; let s = 0; for (let i = -r; i <= r; i++) { const v = Math.exp((-i * i) / (2 * sigma * sigma)); k.push(v); s += v; } for (let i = 0; i < k.length; i++) k[i] /= s;
    for (let pass = 0; pass < 2; pass++) { for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { let v = 0; const o = y * n; for (let j = -r; j <= r; j++) { let q = x + j; if (q < 0) q += n; else if (q >= n) q -= n; v += k[j + r] * a[o + q]; } b[x * n + y] = v; } [a, b] = [b, a]; }
    return a;
  }
  const ideal = Math.sqrt((12 * sigma * sigma) / 3 + 1); let lo = Math.floor(ideal); if (lo % 2 === 0) lo--; const m = Math.round((12 * sigma * sigma - 3 * lo * lo - 12 * lo - 9) / (-4 * lo - 4));
  for (let axis = 0; axis < 2; axis++) for (let i = 0; i < 3; i++) {
    const r = ((i < m ? lo : lo + 2) - 1) >> 1, inv = 1 / (2 * r + 1);
    for (let y = 0; y < n; y++) { const o = y * n; let s = 0; for (let j = -r; j <= r; j++) s += a[o + mod(j, n)]; for (let x = 0; x < n; x++) { b[o + x] = s * inv; s += a[o + ((x + r + 1) % n)] - a[o + mod(x - r, n)]; } }
    if (i === 2) { for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) a[x * n + y] = b[y * n + x]; } else [a, b] = [b, a];
  }
  return a;
}
export function stats(p) { let m = 0; for (let i = 0; i < p.length; i++) m += p[i]; m /= p.length; let v = 0, lo = Infinity, hi = -Infinity; for (let i = 0; i < p.length; i++) { const d = p[i] - m; v += d * d; if (p[i] < lo) lo = p[i]; if (p[i] > hi) hi = p[i]; } return { mean: m, sd: Math.sqrt(v / p.length), lo, hi }; }
/** Zero mean, unit variance copy. */
export function normalise(p) { const s = stats(p), q = new Float32Array(p.length), k = 1 / (s.sd || 1); for (let i = 0; i < p.length; i++) q[i] = (p[i] - s.mean) * k; return q; }
/** Replace every value by its rank: the result is uniformly distributed in 0..1, which makes thresholds behave as area fractions. */
export function equalise(p) { let lo = Infinity, hi = -Infinity; for (const v of p) { if (v < lo) lo = v; if (v > hi) hi = v; } const B = 65536, c = new Uint32Array(B + 1), k = (B - 1) / (hi - lo || 1), q = new Float32Array(p.length); for (let i = 0; i < p.length; i++) c[((p[i] - lo) * k) | 0]++; let s = 0; for (let i = 0; i < B; i++) { const t = c[i]; c[i] = s + t / 2; s += t; } for (let i = 0; i < p.length; i++) q[i] = c[((p[i] - lo) * k) | 0] / p.length; return q; }

/* ------------------------------------------------ tileable noise ------------------------------------------------ */
/** Gradient noise with `freq` periods across the tile (freqY for stretched noise), summed over octaves; roughly -1..1. */
export function fbm(n, freq, oct = 4, seed = 1, gain = 0.5, freqY = freq, ridged = false) {
  const out = new Float32Array(n * n); let amp = 1, tot = 0, fx = freq, fy = freqY;
  for (let o = 0; o < oct; o++) {
    const r = rng(seed * 7919 + o * 104729), gx = new Float32Array(fx * fy), gy = new Float32Array(fx * fy); for (let i = 0; i < gx.length; i++) { const a = r() * 6.283185307; gx[i] = Math.cos(a); gy[i] = Math.sin(a); }
    for (let y = 0; y < n; y++) {
      const v = (y * fy) / n, j0 = Math.floor(v), fv = v - j0, j1 = (j0 + 1) % fy, wv = fv * fv * fv * (fv * (fv * 6 - 15) + 10);
      for (let x = 0; x < n; x++) {
        const u = (x * fx) / n, i0 = Math.floor(u), fu = u - i0, i1 = (i0 + 1) % fx, wu = fu * fu * fu * (fu * (fu * 6 - 15) + 10), a = j0 * fx + i0, b = j0 * fx + i1, c = j1 * fx + i0, d = j1 * fx + i1;
        const n00 = gx[a] * fu + gy[a] * fv, n10 = gx[b] * (fu - 1) + gy[b] * fv, n01 = gx[c] * fu + gy[c] * (fv - 1), n11 = gx[d] * (fu - 1) + gy[d] * (fv - 1), p = n00 + (n10 - n00) * wu; let q = (p + (n01 + (n11 - n01) * wu - p) * wv) * 1.45;
        if (ridged) q = 1 - 2 * Math.abs(q); out[y * n + x] += q * amp;
      }
    }
    tot += amp; amp *= gain; fx *= 2; fy *= 2; if (Math.max(fx, fy) > n / 2) break;
  }
  for (let i = 0; i < out.length; i++) out[i] /= tot; return out;
}
/** Cellular noise on a jittered cells x cells grid. Returns distance to the nearest point (d1), second nearest (d2) in cell units and the cell id. */
export function worley(n, cells, seed = 1, jitter = 0.9, cellsY = cells, warp = null, warpAmp = 0) {
  const r = rng(seed), px = new Float32Array(cells * cellsY), py = new Float32Array(cells * cellsY); for (let i = 0; i < px.length; i++) { px[i] = 0.5 + (r() - 0.5) * jitter; py[i] = 0.5 + (r() - 0.5) * jitter; }
  const d1 = new Float32Array(n * n), d2 = new Float32Array(n * n), id = new Int32Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, u = (x * cells) / n + (warp ? warp[i] * warpAmp : 0), v = (y * cellsY) / n + (warp ? warp[(i + ((n * n) >> 1) + (n >> 1)) % (n * n)] * warpAmp : 0), cx = Math.floor(u), cy = Math.floor(v); let a = 9, b = 9, k = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const q = mod(cy + dy, cellsY) * cells + mod(cx + dx, cells), ex = cx + dx + px[q] - u, ey = cy + dy + py[q] - v, d = ex * ex + ey * ey; if (d < a) { b = a; a = d; k = q; } else if (d < b) b = d; }
    d1[i] = Math.sqrt(a); d2[i] = Math.sqrt(b); id[i] = k;
  }
  return { d1, d2, id };
}

/* ------------------------------------------------ materials ------------------------------------------------ */
export const mat = (n) => ({ n, r: plane(n), g: plane(n), b: plane(n), s: plane(n), t: plane(n), o: plane(n), h: plane(n) });
export const KEYS = ['r', 'g', 'b', 's', 't', 'o', 'h'];
async function raw8(f, ch) { const { data, info } = await sharp(f).toColourspace('srgb').removeAlpha().raw().toBuffer({ resolveWithObject: true }); return { data, w: info.width, h: info.height, c: info.channels, ch }; }
/** Load a downloaded scan (see fetch.mjs) and resize it to size x size px. ao = exponent of the ambient occlusion multiplied into the albedo. */
export async function loadScan(id, size, { ao = 1, normal = 1 } = {}) {
  const dir = `${RAW}/${id}`, file = (k) => [`${dir}/${k}.jpg`, `${dir}/${k}.png`].find(existsSync), m = mat(size);
  const c = await raw8(file('color')), N0 = c.w, H0 = c.h, aoF = file('ao'); let a = null; if (aoF && ao > 0) { a = await raw8(aoF); if (a.w !== N0) a = null; }
  const tmp = new Float32Array(N0 * H0); const cc = [m.r, m.g, m.b]; const keys = ['r', 'g', 'b'];
  for (let k = 0; k < 3; k++) { for (let i = 0; i < tmp.length; i++) { let v = toLin[c.data[i * c.c + k]]; if (a) v *= (a.data[i * a.c] / 255) ** ao; tmp[i] = v; } m[keys[k]] = resample(tmp, N0, H0, size, size); for (let i = 0; i < m[keys[k]].length; i++) if (m[keys[k]][i] < 0.0005) m[keys[k]][i] = 0.0005; }
  const nf = file('normal'); if (nf) { const q = await raw8(nf), S = new Float32Array(q.w * q.h), T = new Float32Array(q.w * q.h); for (let i = 0; i < S.length; i++) { const x = q.data[i * q.c] / 127.5 - 1, y = q.data[i * q.c + 1] / 127.5 - 1, z = Math.max(0.12, q.data[i * q.c + 2] / 127.5 - 1); S[i] = (-x / z) * normal; T[i] = (y / z) * normal; } m.s = resample(S, q.w, q.h, size, size); m.t = resample(T, q.w, q.h, size, size); }
  const one = async (k, dst) => { const f = file(k); if (!f) return false; const q = await raw8(f), P = new Float32Array(q.w * q.h); for (let i = 0; i < P.length; i++) P[i] = q.data[i * q.c] / 255; m[dst] = resample(P, q.w, q.h, size, size); return true; };
  if (!(await one('rough', 'o'))) m.o.fill(0.85); if (!(await one('height', 'h'))) m.h = luminance(m);
  return m;
}
export const info = (id) => JSON.parse(readFileSync(`${RAW}/${id}/info.json`, 'utf8'));
export function luminance(m) { const l = new Float32Array(m.r.length); for (let i = 0; i < l.length; i++) l[i] = 0.2126 * m.r[i] + 0.7152 * m.g[i] + 0.0722 * m.b[i]; return l; }
export function clone(m) { const q = { n: m.n }; for (const k of KEYS) q[k] = new Float32Array(m[k]); return q; }

const ORIENT = [[1, 0, 0, 1], [0, -1, 1, 0], [-1, 0, 0, -1], [0, 1, -1, 0], [-1, 0, 0, 1], [1, 0, 0, -1], [0, 1, 1, 0], [0, -1, -1, 0]];
/** Example-based synthesis: grows an n x n tileable material from smaller scans by scattering overlapping patches (random offset, 90 degree turns, mirrors) on a torus and
 *  letting the highest stones win in the overlaps, so the joins follow the grain and no two parts of the tile look alike.
 *  cell = patch spacing in px, rot: 8 = all orientations, 2 = mirror along x only (directional materials), hk = how much relief decides the overlap, sharpness = overlap hardness. */
export function synth(scans, n, { cell = 200, seed = 1, rot = 8, hk = 0.35, sharpness = 7, jitter = 0.5, reach = 1.2 } = {}) {
  if (!Array.isArray(scans)) scans = [scans]; const hs = scans.map((q) => normalise(q.h)), r = rng(seed), G = Math.max(2, Math.round(n / cell)), sp = n / G, R = Math.ceil(sp * reach), out = mat(n), W = plane(n);
  for (let gy = 0; gy < G; gy++) for (let gx = 0; gx < G; gx++) {
    const si = scans.length > 1 ? r.int(scans.length) : 0, src = scans[si], H = hs[si], m = src.n, cx = Math.round((gx + 0.5 + (r() - 0.5) * jitter + (gy & 1) * 0.5) * sp), cy = Math.round((gy + 0.5 + (r() - 0.5) * jitter) * sp), ox = r.int(m), oy = r.int(m), M = ORIENT[rot === 8 ? r.int(8) : rot === 2 ? (r() < 0.5 ? 0 : 4) : rot === 4 ? r.pick([0, 2, 4, 5]) : 0], [a, b, c, d] = M, iR = 1 / (R * R);
    for (let dy = -R; dy <= R; dy++) { const Y = mod(cy + dy, n) * n; for (let dx = -R; dx <= R; dx++) {
      const q = (dx * dx + dy * dy) * iR; if (q >= 1) continue; const f = (1 - q) * (1 - q), si2 = mod(oy + c * dx + d * dy, m) * m + mod(ox + a * dx + b * dy, m), hh = H[si2], w = Math.exp(sharpness * (Math.log(f + 1e-9) + hk * (hh > 2.5 ? 2.5 : hh < -2.5 ? -2.5 : hh))), i = Y + mod(cx + dx, n), S = src.s[si2], T = src.t[si2];
      W[i] += w; out.r[i] += w * src.r[si2]; out.g[i] += w * src.g[si2]; out.b[i] += w * src.b[si2]; out.o[i] += w * src.o[si2]; out.h[i] += w * src.h[si2]; out.s[i] += w * (a * S + c * T); out.t[i] += w * (b * S + d * T);
    } }
  }
  for (let i = 0; i < W.length; i++) { const k = 1 / (W[i] || 1); for (const q of KEYS) out[q][i] *= k; }
  return out;
}
/** Remove large-scale brightness and colour differences: k = 1 removes everything larger than sigma px, 0 nothing. */
export function flatten(m, sigma, k = 0.75, kChroma = k) {
  const L = luminance(m), lo = blur(L, m.n, sigma), ml = stats(L).mean;
  for (const c of ['r', 'g', 'b']) { const p = m[c], b = blur(p, m.n, sigma), mc = stats(p).mean; for (let i = 0; i < p.length; i++) { const gl = (ml / Math.max(lo[i], 1e-4)) ** k, ratio = b[i] / Math.max(lo[i], 1e-4), gc = (mc / ml / Math.max(ratio, 1e-4)) ** kChroma; p[i] *= gl * gc; } }
  const oB = blur(m.o, m.n, sigma), om = stats(m.o).mean; for (let i = 0; i < m.o.length; i++) m.o[i] -= (oB[i] - om) * k; const hB = blur(m.h, m.n, sigma), hm = stats(m.h).mean; for (let i = 0; i < m.h.length; i++) m.h[i] -= (hB[i] - hm) * k; return m;
}
/** Grade towards a mean colour (sRGB 0..255 triple). contrast multiplies log-luminance deviation (or give sd to set it), sat multiplies colour deviation, extremes are softly limited to +-lim sigma. */
export function grade(m, rgb, { contrast = 1, sd = 0, sat = 1, lim = 2.8 } = {}) {
  const L = luminance(m), len = L.length, l = new Float32Array(len); for (let i = 0; i < len; i++) l[i] = Math.log(Math.max(L[i], 1e-4)); const st = stats(l), kc = sd ? sd / (st.sd || 1) : contrast, T = rgb.map(lin), tl = 0.2126 * T[0] + 0.7152 * T[1] + 0.0722 * T[2], P = [m.r, m.g, m.b], mean = P.map((p) => stats(p).mean), ml = 0.2126 * mean[0] + 0.7152 * mean[1] + 0.0722 * mean[2], sdOut = st.sd * kc;
  for (let i = 0; i < len; i++) { let e = (l[i] - st.mean) * kc; const x = e / (sdOut * lim || 1); e = sdOut * lim * Math.tanh(x); const g = tl * Math.exp(e); for (let c = 0; c < 3; c++) { const dev = P[c][i] / Math.max(L[i], 1e-4) / (mean[c] / ml); P[c][i] = g * (T[c] / tl) * dev ** sat; } }
  for (let c = 0; c < 3; c++) { const k = T[c] / stats(P[c]).mean; for (let i = 0; i < len; i++) P[c][i] = clamp(P[c][i] * k, 0.0015, 0.95); }
  return m;
}
/** Set the strength of the relief: RMS slope of the whole tile. */
export function relief(m, rms) { let v = 0; for (let i = 0; i < m.s.length; i++) v += m.s[i] * m.s[i] + m.t[i] * m.t[i]; const k = rms / Math.sqrt(v / m.s.length / 1 || 1e-9); for (let i = 0; i < m.s.length; i++) { m.s[i] *= k; m.t[i] *= k; } return m; }
export function reliefOf(m) { let v = 0; for (let i = 0; i < m.s.length; i++) v += m.s[i] * m.s[i] + m.t[i] * m.t[i]; return Math.sqrt(v / m.s.length); }
/** Add a height field given in metres (rho = px per metre) to the relief. */
export function addHeight(m, H, rho, k = 1) { const n = m.n; for (let y = 0; y < n; y++) { const u = mod(y - 1, n) * n, d = ((y + 1) % n) * n, o = y * n; for (let x = 0; x < n; x++) { const i = o + x; m.s[i] += (H[o + ((x + 1) % n)] - H[o + (x ? x - 1 : n - 1)]) * 0.5 * rho * k; m.t[i] += (H[d + x] - H[u + x]) * 0.5 * rho * k; } } return m; }
/** Roughness to a mean and spread, limited to lo..hi. */
export function setRough(m, mean, sd, lo = 0.3, hi = 1) { const q = normalise(m.o); for (let i = 0; i < q.length; i++) m.o[i] = clamp(mean + clamp(q[i], -3, 3) * sd, lo, hi); return m; }
/** Cavity shading from a height field: darkens hollows, brightens nothing. radius in px. */
export function cavity(m, H, radius, strength) { const b = blur(H, m.n, radius), sd = stats(H).sd || 1; for (let i = 0; i < H.length; i++) { const c = 1 - clamp(((b[i] - H[i]) / sd) * strength, 0, 0.85); m.r[i] *= c; m.g[i] *= c; m.b[i] *= c; } return m; }
/** Blend material q over m with a 0..1 mask. */
export function blend(m, q, mask, k = 1) { for (let i = 0; i < mask.length; i++) { const a = clamp(mask[i] * k); if (a <= 0) continue; for (const c of KEYS) m[c][i] += (q[c][i] - m[c][i]) * a; } return m; }
/** Mean colour of the tile as sRGB triple. */
export const meanSrgb = (m) => [m.r, m.g, m.b].map((p) => Math.round(srgb(stats(p).mean)));

/* ------------------------------------------------ encoding ------------------------------------------------ */
export function albedo8(m) { const n = m.r.length, d = Buffer.allocUnsafe(n * 3), r = rng(5); for (let i = 0; i < n; i++) { const e = r() - 0.5; d[i * 3] = clamp(Math.round(srgb(m.r[i]) + e), 0, 255); d[i * 3 + 1] = clamp(Math.round(srgb(m.g[i]) + e), 0, 255); d[i * 3 + 2] = clamp(Math.round(srgb(m.b[i]) + e), 0, 255); } return d; }
/** R,G = normal XY (G up = towards the top edge of the image), B = roughness. */
export function normal8(m) { const n = m.s.length, d = Buffer.allocUnsafe(n * 3); for (let i = 0; i < n; i++) { const s = m.s[i], t = m.t[i], k = 1 / Math.sqrt(1 + s * s + t * t); d[i * 3] = Math.round(128 - s * k * 127); d[i * 3 + 1] = Math.round(128 + t * k * 127); d[i * 3 + 2] = clamp(Math.round(m.o[i] * 255), 0, 255); } return d; }
export async function saveMat(m, name) { mkdirSync(BUILD, { recursive: true }); const o = { raw: { width: m.n, height: m.n, channels: 3 } }; await sharp(albedo8(m), o).png({ compressionLevel: 4 }).toFile(`${BUILD}/${name}_c.png`); await sharp(normal8(m), o).png({ compressionLevel: 4 }).toFile(`${BUILD}/${name}_n.png`); }
/** Halve a material correctly: linear light for the albedo, averaged slopes for the relief, lost relief turned into roughness. */
export function half(m) {
  const n = m.n, k = n >> 1, q = mat(k); for (const c of KEYS) q[c] = c === 'h' ? new Float32Array(k * k) : resample(m[c], n, n, k, k);
  const v0 = plane(n); for (let i = 0; i < v0.length; i++) v0[i] = m.s[i] ** 2 + m.t[i] ** 2; const v1 = resample(v0, n, n, k, k); for (let i = 0; i < v1.length; i++) { const lost = Math.max(0, v1[i] - q.s[i] ** 2 - q.t[i] ** 2), a = q.o[i] ** 2; q.o[i] = clamp(Math.sqrt(Math.sqrt(a * a + Math.min(0.18, lost * 0.5))), 0, 1); for (const c of ['r', 'g', 'b']) if (q[c][i] < 0.0015) q[c][i] = 0.0015; }
  return q;
}
/** Remove broad undulation from the relief (keeps grain and joints, drops the slow waves that show up as patches in low sun). */
export function flattenRelief(m, sigma, k = 0.85) { for (const c of ['s', 't']) { const b = blur(m[c], m.n, sigma), p = m[c]; for (let i = 0; i < p.length; i++) p[i] -= b[i] * k; } return m; }

/* ------------------------------------------------ drawing helpers ------------------------------------------------ */
/** Signed distance (px, negative inside) to a set of round strokes. strokes = [[ [x,y,r], ... ], ...]. wrap = tileable canvas. */
export function strokeField(w, h, strokes, reach = 12, wrap = false) {
  const D = new Float32Array(w * h).fill(1e3);
  for (const pts of strokes) for (let i = 0; i + 1 < pts.length; i++) {
    const [x0, y0, r0] = pts[i], [x1, y1, r1] = pts[i + 1], R = Math.max(r0, r1) + reach, dx = x1 - x0, dy = y1 - y0, L = dx * dx + dy * dy || 1e-6;
    for (let y = Math.floor(Math.min(y0, y1) - R); y <= Math.max(y0, y1) + R; y++) { let Y = y; if (wrap) Y = mod(y, h); else if (y < 0 || y >= h) continue; for (let x = Math.floor(Math.min(x0, x1) - R); x <= Math.max(x0, x1) + R; x++) { let X = x; if (wrap) X = mod(x, w); else if (x < 0 || x >= w) continue; const t = clamp(((x - x0) * dx + (y - y0) * dy) / L), d = Math.hypot(x - x0 - t * dx, y - y0 - t * dy) - (r0 + (r1 - r0) * t), k = Y * w + X; if (d < D[k]) D[k] = d; } }
  }
  return D;
}
/** A natural crack: a wandering line with branches. Returns strokes for strokeField. */
export function crackPath(r, x, y, ang, len, { step = 7, wander = 0.34, width = 1.1, taper = 1, branch = 0.05, depth = 2, home = 0.06 } = {}) {
  const out = [], pts = [[x, y, width]], n = Math.max(2, Math.round(len / step)); let a = ang;
  for (let i = 1; i <= n; i++) {
    a += (r() - 0.5) * 2 * wander + (ang - a) * home; if (r() < 0.12) a += (r() - 0.5) * 1.5; const s = step * (0.5 + r()); x += Math.cos(a) * s; y += Math.sin(a) * s;
    pts.push([x, y, Math.max(0.12, width * (1 - taper * (i / n) ** 1.4) * (0.55 + 0.9 * r()))]);
    if (depth > 0 && r() < branch) out.push(...crackPath(r, x, y, a + (r() < 0.5 ? -1 : 1) * (0.5 + r() * 0.8), len * (0.15 + r() * 0.35), { step, wander, width: width * 0.62, taper: 1, branch, depth: depth - 1, home }));
  }
  out.push(pts); return out;
}
/** Thin crack network from warped cell borders: 1 on the crack, 0 elsewhere. widthPx = full width. The border distance is divided by its gradient, so lines keep their width and never form blobs. */
export function crackNet(n, cells, seed, widthPx, warpAmp = 0.35) {
  const W = fbm(n, cells * 2, 3, seed + 77), c = worley(n, cells, seed, 0.95, cells, W, warpAmp), px = n / cells, vary = fbm(n, 9, 3, seed + 5), E = plane(n), q = plane(n); for (let i = 0; i < E.length; i++) E[i] = (c.d2[i] - c.d1[i]) * px;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const i = y * n + x, gx = Math.max(Math.abs(E[y * n + ((x + 1) % n)] - E[i]), Math.abs(E[i] - E[y * n + mod(x - 1, n)])), gy = Math.max(Math.abs(E[((y + 1) % n) * n + x] - E[i]), Math.abs(E[i] - E[mod(y - 1, n) * n + x])), g = Math.hypot(gx, gy), w = Math.max(0.25, widthPx * (1 + vary[i] * 1.2)); q[i] = (1 - smooth(w * 0.35, w * 0.35 + 1.1, E[i] / Math.max(g, 0.05))) * smooth(0.25, 0.8, g); }
  return q;
}

/** How much large-scale pattern a tile has (what makes repetition visible from the air): deviation in % of brightness and of colour after a blur of 1/64 tile. */
export function blotch(m) { const s = m.n / 64, L = luminance(m), a = blur(L, m.n, s), r = blur(m.r, m.n, s), b = blur(m.b, m.n, s), A = stats(a), q = new Float32Array(a.length), w = new Float32Array(a.length); for (let i = 0; i < a.length; i++) { q[i] = r[i] / a[i]; w[i] = b[i] / a[i]; } const R = stats(q), B = stats(w); return [100 * A.sd / A.mean, 100 * Math.hypot(R.sd / R.mean, B.sd / B.mean)]; }
