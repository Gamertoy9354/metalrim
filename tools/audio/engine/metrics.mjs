// Measurements that stand in for ears. Everything works on plain sample arrays, so real recordings and synthetic renders go through the same code.
import { blackmanHarris, db, fft, hann, loudness, spectrum } from './lib.mjs';

export const OCTAVES = [31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export function basics(L, R, fs) { let pk = 0, s = 0, dc = 0, bad = 0; const n = L.length; for (let i = 0; i < n; i++) { const a = L[i], b = R[i]; if (!Number.isFinite(a + b)) { bad++; continue; } pk = Math.max(pk, Math.abs(a), Math.abs(b)); s += a * a + b * b; dc += a + b; } const rms = Math.sqrt(s / n / 2), l = loudness([L, R], fs); return { peak: db(pk), rms: db(rms), crest: db(pk) - db(rms), dc: dc / n / 2, bad, lufs: l.integrated, lufsMax: l.max, series: l.series }; }

/** Power-averaged spectrum over a stretch of signal. */
export function averageSpectrum(x, fs, from, to, N = 8192, win = hann(N)) { const p = new Float64Array(N / 2); let c = 0; for (let i = Math.round(from * fs); i + N <= to * fs && i + N <= x.length; i += N / 2) { const m = spectrum(x, i, N, win); for (let k = 0; k < N / 2; k++) p[k] += m[k] * m[k]; c++; } for (let k = 0; k < N / 2; k++) p[k] /= Math.max(1, c); return p; }
/** Octave-band levels in dB relative to the total. */
export function octaves(x, fs, from, to) { const N = 8192, p = averageSpectrum(x, fs, from, to, N); let tot = 0; const o = OCTAVES.map(() => 0); for (let k = 1; k < N / 2; k++) { const f = (k * fs) / N; tot += p[k]; const i = OCTAVES.findIndex((c) => f >= c / Math.SQRT2 && f < c * Math.SQRT2); if (i >= 0) o[i] += p[k]; } return o.map((v) => 10 * Math.log10(Math.max(1e-12, v / tot))); }
/** Spectral centroid in Hz (power weighted is dominated by the bass, so magnitude weighted, 40 Hz - 16 kHz). */
export function centroid(x, fs, from, to) { const N = 4096, p = averageSpectrum(x, fs, from, to, N); let a = 0, b = 0; for (let k = 1; k < N / 2; k++) { const f = (k * fs) / N; if (f < 40 || f > 16000) continue; const m = Math.sqrt(p[k]); a += m * f; b += m; } return a / b; }

/** Resample to a constant number of samples per crank revolution, so that engine orders stand still. rpmAt(t) in rpm. */
export function toAngle(x, fs, rpmAt, from, to, perRev = 256) { const out = []; let ph = 0, next = 0, i0 = Math.max(4, Math.round(from * fs)), i1 = Math.min(x.length - 5, Math.round(to * fs)); for (let i = i0; i < i1; i++) { const d = (rpmAt(i / fs) / 60 / fs) * perRev; if (d <= 0) continue; while (next < ph + d) { const f = (next - ph) / d, a = x[i - 1], b = x[i], c = x[i + 1], e = x[i + 2]; out.push(b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - e + f * (3 * (b - c) + e - a)))); next += 1; } ph += d; } return Float64Array.from(out); }
/** Order spectrum: amplitude per order with a resolution of 1/revs. */
export function orderSpectrum(x, fs, rpmAt, from, to, revs = 16, perRev = 256) { const a = toAngle(x, fs, rpmAt, from, to, perRev), N = revs * perRev, p = new Float64Array(N / 2), w = hann(N); let c = 0; for (let i = 0; i + N <= a.length; i += N / 2) { const m = spectrum(a, i, N, w); for (let k = 0; k < N / 2; k++) p[k] += m[k] * m[k]; c++; } for (let k = 0; k < N / 2; k++) p[k] = Math.sqrt(p[k] / Math.max(1, c)); return { amp: p, revs, frames: c, at: (o) => { const k = Math.round(o * revs); let v = 0; for (let j = k - 1; j <= k + 1; j++) v += (p[j] ?? 0) ** 2; return Math.sqrt(v / 1.5); } }; }
/** The strongest orders on a grid (0.5 for four-strokes, 1/3 for rotaries), dB relative to the strongest. */
export function topOrders(spec, step = 0.5, max = 16, count = 10) { const l = []; for (let o = step; o <= max + 1e-6; o += step) l.push([o, spec.at(o)]); const top = Math.max(...l.map((v) => v[1])); return l.map(([o, v]) => ({ order: +o.toFixed(2), db: db(v / top) })).sort((a, b) => b.db - a.db).slice(0, count); }
/** Energy on the order grid against energy between the orders, in dB, within an order range. */
export function toneToNoise(spec, step = 0.5, lo = 0.5, hi = 12) { let on = 0, off = 0, no = 0; const R = spec.revs, g = step * R; for (let k = Math.round(lo * R); k <= hi * R; k++) { const d = Math.abs(k / g - Math.round(k / g)) * g; const e = spec.amp[k] ** 2; if (d <= 1.01) on += e; else if (d >= 2) { off += e; no++; } } const per = off / Math.max(1, no); const n = Math.round((hi - lo) / step) * 3; return 10 * Math.log10(Math.max(1e-12, on - per * n) / Math.max(1e-15, per * (hi - lo) * R)); }

/** Roughness: envelope modulation between 15 and 300 Hz in critical bands, weighted towards 70 Hz (after Daniel & Weber, uncalibrated; 1 = fully modulated). */
export function roughness(x, fs, from, to) {
  const a = Math.round(from * fs), n = Math.min(x.length - a, Math.round((to - from) * fs)); const N = 16384; if (n < N) return NaN; const bands = [100, 200, 300, 400, 510, 630, 770, 920, 1080, 1270, 1480, 1720, 2000, 2320, 2700, 3150, 3700, 4400, 5300, 6400]; let sum = 0, wsum = 0;
  for (let i = a; i + N <= a + n; i += N) {
    const re = new Float64Array(N), im = new Float64Array(N), w = hann(N); for (let k = 0; k < N; k++) re[k] = x[i + k] * w[k]; fft(re, im);
    for (let b = 0; b < bands.length - 1; b++) { const k0 = Math.floor((bands[b] * N) / fs), k1 = Math.floor((bands[b + 1] * 1.05 * N) / fs), r = new Float64Array(N), m = new Float64Array(N); let e = 0; for (let k = k0; k < k1; k++) { r[k] = re[k] * 2; m[k] = -im[k] * 2; e += re[k] ** 2 + im[k] ** 2; } fft(r, m); const env = new Float64Array(N), z = new Float64Array(N); let mean = 0, wm = 0; for (let k = 0; k < N; k++) { env[k] = Math.hypot(r[k], m[k]) / N; mean += env[k]; wm += w[k]; } for (let k = 0; k < N; k++) env[k] = env[k] - (mean / wm) * w[k]; fft(env, z); let mod = 0; for (let k = 1; k < N / 2; k++) { const f = (k * fs) / N; if (f < 12 || f > 400) continue; const g = (f / 70) * Math.exp(1 - f / 70); mod += (env[k] ** 2 + z[k] ** 2) * g * g; } const depth = Math.min(1, (2 * Math.sqrt(mod)) / mean), wt = Math.sqrt(e); sum += depth * wt; wsum += wt; }
  }
  return sum / wsum;
}

/** Aliasing: with all randomness off, anything between the orders is a fold-back (or a click). Returns dB relative to the total. */
export function offGrid(x, fs, rpm, revsPerCycle, from = 0.5, N = 65536) { const m = spectrum(x, Math.round(from * fs), N, blackmanHarris(N)), f0 = rpm / 60 / revsPerCycle, bin = fs / N; let on = 0, off = 0, worst = 0, wf = 0; for (let k = 8; k < N / 2; k++) { const f = k * bin, d = Math.abs(f / f0 - Math.round(f / f0)) * f0; if (d <= 5 * bin) on += m[k] ** 2; else { off += m[k] ** 2; if (m[k] > worst) { worst = m[k]; wf = f; } } } const peak = Math.max(...m); return { ratio: 10 * Math.log10(off / on), worst: db(worst / peak), worstHz: wf }; }

/** Clicks: jumps in the waveform. The eighth difference is blind to everything an engine does below 8 kHz and shouts at a step; a hit must stick out of the local texture. */
export function clicks(x, fs, limit = 16) { const n = x.length, W = Math.round(fs * 0.01), c = new Float64Array(n), K = [1, -8, 28, -56, 70, -56, 28, -8, 1]; for (let i = 4; i < n - 4; i++) { let v = 0; for (let k = 0; k < 9; k++) v += K[k] * x[i - 4 + k]; c[i] = Math.abs(v); } const hits = []; let e = 0; for (let i = 4; i < n; i++) { e += c[i] - (i > W ? c[i - W] : 0); const j = i + 12; if (i > W && j < n && c[j] > limit * (e / W) + 0.02 && (!hits.length || j - hits[hits.length - 1] > W)) hits.push(j); } return hits.map((i) => i / fs); }

/** Cycle-to-cycle variation: standard deviation / mean of the level of successive engine cycles. */
export function cycleCv(x, fs, rpmAt, revs, from, to) { const lv = []; let e = 0, n = 0, ph = 0; for (let i = Math.round(from * fs); i < Math.min(x.length, to * fs); i++) { e += x[i] * x[i]; n++; ph += rpmAt(i / fs) / 60 / fs / revs; if (ph >= 1) { ph -= 1; lv.push(Math.sqrt(e / n)); e = 0; n = 0; } } if (lv.length < 4) return NaN; const m = lv.reduce((a, b) => a + b, 0) / lv.length; return Math.sqrt(lv.reduce((a, b) => a + (b - m) ** 2, 0) / lv.length) / m; }

/** Engine speed from sound alone, for recordings: harmonic sum per frame, best smooth path through time (Viterbi). Returns rpmAt(t). */
export function trackRpm(x, fs, perRev, lo, hi, o = {}) {
  const N = o.size ?? 8192, hop = o.hop ?? 2048, win = hann(N), step = 1.006, F = Math.ceil(Math.log(hi / lo) / Math.log(step)), frames = Math.max(1, Math.floor((x.length - N) / hop) + 1), score = [], H = 8;
  for (let t = 0; t < frames; t++) {
    const m = spectrum(x, t * hop, N, win), top = Math.max(1e-9, ...m.subarray(2, Math.round((3000 * N) / fs))), g = (hz) => { const b = (hz * N) / fs, i = Math.floor(b), f = b - i; return Math.max(-55, db(((m[i] ?? 0) * (1 - f) + (m[i + 1] ?? 0) * f) / top)) + 55; }, s = new Float64Array(F);
    for (let k = 0; k < F; k++) { const f0 = ((lo * step ** k) / 60) * perRev; let v = 0, w = 0; for (let h = 1; h <= H; h++) { const c = 1 / Math.sqrt(h); v += c * (g(h * f0) - 0.5 * (g((h - 0.37) * f0) + g((h + 0.37) * f0))); w += c; } s[k] = v / w; } score.push(s);
  }
  const cost = [score[0]], from = []; for (let t = 1; t < frames; t++) { const a = cost[t - 1], c = new Float64Array(F), b = new Int16Array(F); for (let k = 0; k < F; k++) { let best = -1e9, at = k; for (let j = Math.max(0, k - 14); j <= Math.min(F - 1, k + 14); j++) { const v = a[j] - 0.25 * Math.abs(j - k); if (v > best) { best = v; at = j; } } c[k] = best + score[t][k]; b[k] = at; } cost.push(c); from.push(b); }
  let k = cost[frames - 1].indexOf(Math.max(...cost[frames - 1])); const path = new Float64Array(frames); for (let t = frames - 1; t >= 0; t--) { path[t] = lo * step ** k; if (t) k = from[t - 1][k]; }
  // refine: the grid is 0.6 % wide, the third harmonic group tells the rest
  for (let t = 0; t < frames; t++) { const m = spectrum(x, t * hop, N, win); let best = -1, r0 = path[t]; for (let d = -4; d <= 4; d++) { const r = path[t] * (1 + d * 0.0012), f0 = (r / 60) * perRev; let v = 0; for (let h = 1; h <= 6; h++) { const b = (h * f0 * N) / fs, i = Math.floor(b), f = b - i; v += Math.sqrt((m[i] ?? 0) * (1 - f) + (m[i + 1] ?? 0) * f); } if (v > best) { best = v; r0 = r; } } path[t] = r0; }
  return (time) => { const u = (time * fs - N / 2) / hop, i = Math.max(0, Math.min(frames - 1, Math.floor(u))), j = Math.min(frames - 1, i + 1), f = Math.max(0, Math.min(1, u - i)); return path[i] + (path[j] - path[i]) * f; };
}
