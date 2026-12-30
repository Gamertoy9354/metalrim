// Shared helpers of the engine-sound tools: WAV files, FFT, loudness, spectrogram pictures. No dependencies except sharp (PNG text + encoding).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/* ------------------------------------------------ WAV ------------------------------------------------ */
export function writeWav(path, channels, fs) {
  const n = channels[0].length, c = channels.length, b = Buffer.alloc(44 + n * c * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + n * c * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(c, 22); b.writeUInt32LE(fs, 24); b.writeUInt32LE(fs * c * 2, 28); b.writeUInt16LE(c * 2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * c * 2, 40);
  for (let i = 0, o = 44; i < n; i++) for (let k = 0; k < c; k++, o += 2) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(channels[k][i] * 32767))), o);
  mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, b);
}
/** 16/24/32-bit PCM or float WAV -> { fs, channels: Float32Array[] } */
export function readWav(path) {
  const b = readFileSync(path); let o = 12, fmt = null; while (o < b.length - 8) { const id = b.toString('latin1', o, o + 4), len = b.readUInt32LE(o + 4), at = o + 8; if (id === 'fmt ') fmt = { tag: b.readUInt16LE(at), c: b.readUInt16LE(at + 2), fs: b.readUInt32LE(at + 4), bits: b.readUInt16LE(at + 14) }; else if (id === 'data') { const { c, bits, tag, fs } = fmt, by = bits / 8, n = Math.floor(Math.min(len, b.length - at) / by / c), ch = Array.from({ length: c }, () => new Float32Array(n)); for (let i = 0, p = at; i < n; i++) for (let k = 0; k < c; k++, p += by) ch[k][i] = tag === 3 ? b.readFloatLE(p) : bits === 16 ? b.readInt16LE(p) / 32768 : bits === 24 ? b.readIntLE(p, 3) / 8388608 : b.readInt32LE(p) / 2147483648; return { fs, channels: ch }; } o = at + len + (len & 1); }
  throw new Error('no audio data in ' + path);
}

/* ------------------------------------------------ FFT ------------------------------------------------ */
const plans = new Map();
function plan(n) { let p = plans.get(n); if (p) return p; const c = new Float64Array(n / 2), s = new Float64Array(n / 2), r = new Uint32Array(n); for (let i = 0; i < n / 2; i++) { c[i] = Math.cos((2 * Math.PI * i) / n); s[i] = Math.sin((2 * Math.PI * i) / n); } const bits = Math.log2(n); for (let i = 0; i < n; i++) { let x = i, y = 0; for (let k = 0; k < bits; k++) { y = (y << 1) | (x & 1); x >>= 1; } r[i] = y; } plans.set(n, (p = { c, s, r })); return p; }
export function fft(re, im) {
  const n = re.length, { c, s, r } = plan(n); for (let i = 0; i < n; i++) { const j = r[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let len = 2; len <= n; len <<= 1) { const h = len >> 1, st = n / len; for (let i = 0; i < n; i += len) for (let k = 0, t = 0; k < h; k++, t += st) { const a = i + k, b = a + h, xr = re[b] * c[t] + im[b] * s[t], xi = im[b] * c[t] - re[b] * s[t]; re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi; } }
}
export const hann = (n) => Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
/** Four-term Blackman-Harris: side lobes below -92 dB, needed to see aliasing next to loud orders. */
export const blackmanHarris = (n) => Float64Array.from({ length: n }, (_, i) => { const a = (2 * Math.PI * i) / n; return 0.35875 - 0.48829 * Math.cos(a) + 0.14128 * Math.cos(2 * a) - 0.01168 * Math.cos(3 * a); });
/** Amplitude spectrum (a full-scale sine reads 1.0) of n samples starting at `from`. */
export function spectrum(x, from, n, win = hann(n)) { const re = new Float64Array(n), im = new Float64Array(n); let g = 0; for (let i = 0; i < n; i++) { re[i] = (x[from + i] ?? 0) * win[i]; g += win[i]; } fft(re, im); const m = new Float64Array(n / 2); for (let i = 0; i < n / 2; i++) m[i] = (2 * Math.hypot(re[i], im[i])) / g; return m; }
export const db = (v) => 20 * Math.log10(Math.max(1e-9, v));
export const mono = (ch) => (ch.length === 1 ? ch[0] : Float32Array.from(ch[0], (v, i) => 0.5 * (v + ch[1][i])));

/* ------------------------------------------------ loudness (ITU-R BS.1770, ungated short-term list + gated integral) ------------------------------------------------ */
export function loudness(channels, fs) {
  const f1 = (hz, q, g) => { const K = Math.tan((Math.PI * hz) / fs), V = Math.pow(10, g / 20), Vb = Math.pow(V, 0.4996667741545416), a0 = 1 + K / q + K * K; return [(V + (Vb * K) / q + K * K) / a0, (2 * (K * K - V)) / a0, (V - (Vb * K) / q + K * K) / a0, (2 * (K * K - 1)) / a0, (1 - K / q + K * K) / a0]; };
  const f2 = (hz, q) => { const K = Math.tan((Math.PI * hz) / fs), a0 = 1 + K / q + K * K; return [1, -2, 1, (2 * (K * K - 1)) / a0, (1 - K / q + K * K) / a0]; };
  const A = f1(1681.974450955533, 0.7071752369554196, 3.999843853973347), B = f2(38.13547087602444, 0.5003270373238773), hop = Math.round(0.1 * fs), n = channels[0].length, pow = new Float64Array(Math.ceil(n / hop));
  for (const x of channels) { let a = 0, b = 0, c = 0, d = 0; for (let i = 0; i < n; i++) { const u = x[i], v = A[0] * u + a; a = A[1] * u - A[3] * v + b; b = A[2] * u - A[4] * v; const w = B[0] * v + c; c = B[1] * v - B[3] * w + d; d = B[2] * v - B[4] * w; pow[(i / hop) | 0] += (w * w) / hop; } }
  const blocks = []; for (let i = 0; i + 4 <= pow.length; i++) blocks.push((pow[i] + pow[i + 1] + pow[i + 2] + pow[i + 3]) / 4); const L = (p) => -0.691 + 10 * Math.log10(Math.max(1e-12, p)); const mean = (l) => l.reduce((a, b) => a + b, 0) / Math.max(1, l.length); const g1 = blocks.filter((p) => L(p) > -70), rel = L(mean(g1)) - 10, g2 = g1.filter((p) => L(p) > rel);
  return { integrated: L(mean(g2)), max: L(Math.max(1e-12, ...blocks)), series: blocks.map(L) };
}

/* ------------------------------------------------ pictures ------------------------------------------------ */
const MAP = [[0, 0, 4], [28, 16, 68], [79, 18, 123], [129, 37, 129], [181, 54, 122], [229, 80, 100], [251, 135, 97], [254, 194, 135], [252, 253, 191]];
export function colour(t) { t = Math.max(0, Math.min(1, t)) * (MAP.length - 1); const i = Math.min(MAP.length - 2, Math.floor(t)), f = t - i; return MAP[i].map((v, k) => v + (MAP[i + 1][k] - v) * f); }
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
/**
 * Draw one or more spectrograms under each other into a PNG.
 * panels: [{ title, x: samples, fs, fmax?, log?, size?, range?, top?, rpm?: (t)=>rpm }]
 */
export async function spectrogramSheet(path, panels, o = {}) {
  const sharp = (await import('sharp')).default, cols = o.cols ?? 1, W = o.width ?? 1280, PW = Math.floor(W / cols), H = o.height ?? 230, L = 46, T = 20, B = 18, rows = Math.ceil(panels.length / cols), full = Buffer.alloc(W * H * rows * 3, 16); let svg = '';
  panels.forEach((p, k) => {
    const ox = (k % cols) * PW, oy = Math.floor(k / cols) * H, w = PW - L - 8, h = H - T - B, N = p.size ?? 4096, fmax = p.fmax ?? 8000, fmin = p.fmin ?? 30, range = p.range ?? 75, win = hann(N), cache = []; let top = p.top ?? -Infinity; const auto = p.top === undefined;
    for (let i = 0; i < w; i++) { const c = Math.round((i / (w - 1)) * (p.x.length - 1) - N / 2); const m = spectrum(p.x, c, N, win); const col = new Float64Array(h); for (let y = 0; y < h; y++) { const u0 = 1 - (y + 1) / h, u1 = 1 - y / h, f = (u) => (p.log ? fmin * Math.pow(fmax / fmin, u) : u * fmax), b0 = (f(u0) * N) / p.fs, b1 = (f(u1) * N) / p.fs; let v = 0; if (b1 - b0 < 1) { const b = (b0 + b1) / 2, j = Math.floor(b), g = b - j; v = (m[j] ?? 0) * (1 - g) + (m[j + 1] ?? 0) * g; } else for (let j = Math.floor(b0); j <= b1; j++) v = Math.max(v, m[j] ?? 0); if (p.tilt) v *= Math.pow(f((u0 + u1) / 2) / 1000, p.tilt / 6.02); col[y] = db(v); if (auto && col[y] > top) top = col[y]; } cache.push(col); }
    for (let i = 0; i < w; i++) for (let y = 0; y < h; y++) { const c = colour((cache[i][y] - top + range) / range), q = ((oy + T + y) * W + ox + L + i) * 3; full[q] = c[0]; full[q + 1] = c[1]; full[q + 2] = c[2]; }
    const t = (x, y, s, a = 'start', c = '#ddd', z = 11) => { svg += `<text x="${x}" y="${y}" fill="${c}" font-family="Arial" font-size="${z}" text-anchor="${a}">${esc(s)}</text>`; };
    t(ox + L, oy + 14, p.title, 'start', '#fff', 12); const fs = p.log ? [50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000] : Array.from({ length: 6 }, (_, i) => Math.round((fmax * i) / 5)); for (const f of fs) { if (f > fmax || (p.log && f < fmin)) continue; const u = p.log ? Math.log(f / fmin) / Math.log(fmax / fmin) : f / fmax, y = oy + T + h * (1 - u); t(ox + L - 4, y + 4, f >= 1000 ? f / 1000 + 'k' : f, 'end', '#aaa', 10); svg += `<line x1="${ox + L - 3}" x2="${ox + L}" y1="${y}" y2="${y}" stroke="#888"/>`; }
    const dur = p.x.length / p.fs; for (let i = 0; i <= 8; i++) { const s = (dur * i) / 8; t(ox + L + (w * i) / 8, oy + H - 5, p.rpm ? `${Math.round(p.rpm(s))}` : s.toFixed(1) + 's', 'middle', '#aaa', 10); }
  });
  mkdirSync(dirname(path), { recursive: true }); await sharp(full, { raw: { width: W, height: H * rows, channels: 3 } }).composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H * rows}">${svg}</svg>`) }]).png().toFile(path); return path;
}
/** Simple line chart: series = [{ name, points: [[x,y]..], colour }] */
export async function lineChart(path, charts, o = {}) {
  const sharp = (await import('sharp')).default, cols = o.cols ?? 2, W = o.width ?? 1280, PW = W / cols, H = o.height ?? 260, rows = Math.ceil(charts.length / cols); const hue = ['#5ec8f2', '#ff9f43', '#7bd88f', '#ff6b8b', '#c79bff', '#ffd966', '#4dd0b5', '#f2f2f2']; let svg = `<rect width="${W}" height="${H * rows}" fill="#14161a"/>`;
  charts.forEach((c, k) => {
    const ox = (k % cols) * PW + 46, oy = Math.floor(k / cols) * H + 24, w = PW - 60, h = H - 48; const xs = c.series.flatMap((s) => s.points.map((p) => p[0])), ys = c.series.flatMap((s) => s.points.map((p) => p[1])); const x0 = c.x0 ?? Math.min(...xs), x1 = c.x1 ?? Math.max(...xs), y0 = c.y0 ?? Math.min(...ys), y1 = c.y1 ?? Math.max(...ys); const X = (v) => ox + (w * (c.logx ? Math.log(v / x0) / Math.log(x1 / x0) : (v - x0) / (x1 - x0 || 1))), Y = (v) => oy + h * (1 - (Math.max(y0, Math.min(y1, v)) - y0) / (y1 - y0 || 1));
    svg += `<text x="${ox}" y="${oy - 9}" fill="#fff" font-family="Arial" font-size="12">${esc(c.title)}</text><rect x="${ox}" y="${oy}" width="${w}" height="${h}" fill="none" stroke="#444"/>`;
    for (let i = 0; i <= 4; i++) { const v = y0 + ((y1 - y0) * i) / 4; svg += `<text x="${ox - 4}" y="${Y(v) + 4}" fill="#aaa" font-family="Arial" font-size="10" text-anchor="end">${+v.toPrecision(3)}</text><line x1="${ox}" x2="${ox + w}" y1="${Y(v)}" y2="${Y(v)}" stroke="#2a2d33"/>`; }
    const tx = c.logx ? [31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000].filter((v) => v >= x0 && v <= x1) : Array.from({ length: 6 }, (_, i) => x0 + ((x1 - x0) * i) / 5); for (const v of tx) svg += `<text x="${X(v)}" y="${oy + h + 13}" fill="#aaa" font-family="Arial" font-size="10" text-anchor="middle">${v >= 1000 ? +(v / 1000).toPrecision(3) + 'k' : +v.toPrecision(3)}</text>`;
    c.series.forEach((s, i) => { const col = s.colour ?? hue[i % hue.length]; svg += `<polyline fill="none" stroke="${col}" stroke-width="1.6" points="${s.points.map((p) => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join(' ')}"/><text x="${ox + w - 6}" y="${oy + 14 + i * 13}" fill="${col}" font-family="Arial" font-size="11" text-anchor="end">${esc(s.name)}</text>`; });
  });
  mkdirSync(dirname(path), { recursive: true }); await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H * rows}">${svg}</svg>`)).png().toFile(path); return path;
}

/* ------------------------------------------------ command line ------------------------------------------------ */
export function args(argv = process.argv.slice(2)) { const o = { _: [] }; for (let i = 0; i < argv.length; i++) { const k = argv[i]; if (k.startsWith('--')) { const v = argv[i + 1]; if (v === undefined || v.startsWith('--')) o[k.slice(2)] = true; else { o[k.slice(2)] = v; i++; } } else o._.push(k); } return o; }
