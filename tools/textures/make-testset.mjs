// node tools/textures/make-testset.mjs      - builds the texture lab's own test set in assets-src/textures/ (never shipped).
// Real CC0 scans (whatever tools/assets/ground/fetch.mjs has downloaded) in the final two-picture layout, plus synthetic worst cases for block compression:
// sky-coloured glass gradients, nearly flat plaster, a window facade with masks and an alpha-tested leaf atlas. Layout and manifest are the ones of ARCHITECTURE section 7.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
sharp.concurrency(2); sharp.cache(false);
const OUT = 'assets-src/textures', RAW = 'assets-src/ground/raw', N = 1024; mkdirSync(`${OUT}/test`, { recursive: true });
const clamp = (v, a = 0, b = 255) => (v < a ? a : v > b ? b : v);
let s = 7; const rnd = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
/** Tileable value noise, 0..1, summed over octaves. */
function fbm(freq, oct, seed) { s = seed * 7919; const out = new Float32Array(N * N); let amp = 1, tot = 0; for (let o = 0; o < oct; o++, freq *= 2, amp *= 0.5) { const g = Float32Array.from({ length: freq * freq }, rnd), k = freq / N; for (let y = 0; y < N; y++) { const v = y * k, j = v | 0, fv = v - j, wv = fv * fv * (3 - 2 * fv), a = j * freq, b = ((j + 1) % freq) * freq; for (let x = 0; x < N; x++) { const u = x * k, i = u | 0, fu = u - i, wu = fu * fu * (3 - 2 * fu), i1 = (i + 1) % freq, p = g[a + i] + (g[a + i1] - g[a + i]) * wu, q = g[b + i] + (g[b + i1] - g[b + i]) * wu; out[y * N + x] += (p + (q - p) * wv) * amp; } } tot += amp; } for (let i = 0; i < out.length; i++) out[i] /= tot; return out; }
const save = (buf, ch, f, lossless) => sharp(buf, { raw: { width: N, height: N, channels: ch } }).webp(lossless ? { lossless: true, effort: 2 } : { quality: 92, effort: 3, smartSubsample: true }).toFile(`${OUT}/test/${f}.webp`);
/** Normals from a height field in pixels. */
const normals = (H, rough) => { const d = Buffer.alloc(N * N * 3); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const i = y * N + x, sx = (H[y * N + ((x + 1) & 1023)] - H[y * N + ((x + 1023) & 1023)]) / 2, sy = (H[((y + 1) & 1023) * N + x] - H[((y + 1023) & 1023) * N + x]) / 2, k = 1 / Math.hypot(1, sx, sy); d[i * 3] = Math.round((-sx * k * 0.5 + 0.5) * 255); d[i * 3 + 1] = Math.round((sy * k * 0.5 + 0.5) * 255); d[i * 3 + 2] = clamp(Math.round(rough(i, x, y) * 255)); } return d; };
const layers = [];

for (const [name, id, metres] of [['asphalt', 'Asphalt020L', 5], ['concrete', 'brushed_concrete', 4], ['pavers', 'PavingStones109', 3], ['grass', 'Grass001', 3], ['gravel', 'Gravel035', 3], ['rock', 'Rock050', 4], ['planks', 'Planks029L', 3], ['plate', 'DiamondPlate009', 2]]) {
  const f = (k) => [`${RAW}/${id}/${k}.jpg`, `${RAW}/${id}/${k}.png`].find(existsSync); if (!f('color') || !f('normal')) { console.log('skipped, scan not there yet:', id); continue; }
  const get = async (k) => (f(k) ? sharp(f(k)).resize(N, N, { fit: 'fill' }).toColourspace('srgb').removeAlpha().raw().toBuffer() : null), [c, n, r, a] = await Promise.all(['color', 'normal', 'rough', 'ao'].map(get));
  let R = 0, G = 0, B = 0; for (let i = 0; i < N * N * 3; i += 3) { const k = a ? 0.35 + (0.65 * a[i]) / 255 : 1; c[i] *= k; c[i + 1] *= k; c[i + 2] *= k; R += c[i]; G += c[i + 1]; B += c[i + 2]; n[i + 2] = r ? r[i] : 200; }
  await save(c, 3, name + '_c', false); await save(n, 3, name + '_n', true); layers.push({ name, metres, avg: [R, G, B].map((v) => Math.round(v / (N * N))) }); console.log(name);
}
const soft = fbm(3, 5, 3), fine = fbm(128, 3, 5), cloud = fbm(2, 6, 9);
const synth = async (name, metres, extra, pixel, height, rough, mask) => {
  const c = Buffer.alloc(N * N * 3), m = Buffer.alloc(N * N * 3), H = new Float32Array(N * N); let sum = [0, 0, 0];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const i = y * N + x, q = pixel(i, x, y); for (let k = 0; k < 3; k++) { const v = clamp(q[k] + rnd() - 0.5); c[i * 3 + k] = Math.round(v); sum[k] += v; } H[i] = height(i, x, y); const z = mask(i, x, y); m[i * 3] = z[0] * 255; m[i * 3 + 1] = z[1] * 255; m[i * 3 + 2] = z[2] * 255; }
  await save(c, 3, name + '_c', true); await save(normals(H, rough), 3, name + '_n', true); await save(m, 3, name + '_m', true); layers.push({ name, metres, ...extra, avg: sum.map((v) => Math.round(v / (N * N))) }); console.log(name);
};
// sky-coloured glass: the smoothest thing in the game, one pane per tile
await synth('glass_sky', 12, { tall: 12, cols: 1, rows: 1 }, (i, x, y) => { const t = y / N, c = clamp((cloud[i] - 0.45) * 2.2, 0, 1) * 0.35; return [mixd(38, 128, t) + c * 90, mixd(74, 158, t) + c * 74, mixd(116, 186, t) + c * 52]; }, () => 0, (i) => 0.06 + soft[i] * 0.03, () => [1, 1, 0]);
await synth('plaster', 6, { tall: 6, cols: 1, rows: 1 }, (i) => { const k = 0.94 + soft[i] * 0.1 + (fine[i] - 0.5) * 0.05; return [214 * k, 196 * k, 168 * k]; }, (i) => fine[i] * 1.5, (i) => 0.82 + (soft[i] - 0.5) * 0.15, () => [0, 0, 0]);
const pane = (x, y) => { const u = (x / 256) % 1, v = (y / 256) % 1; return u > 0.2 && u < 0.8 && v > 0.16 && v < 0.8 ? (Math.abs(u - 0.5) < 0.02 || Math.abs(v - 0.42) < 0.015 ? 2 : 1) : 0; };
await synth('windows', 14, { tall: 14, cols: 4, rows: 4 }, (i, x, y) => { const p = pane(x, y), v = (y / 256) % 1; if (p === 1) return [40 + 70 * v, 54 + 78 * v, 70 + 84 * v]; if (p === 2) return [205, 205, 200]; const k = 0.9 + soft[i] * 0.16 + (fine[i] - 0.5) * 0.12; return [168 * k, 108 * k, 82 * k]; },
  (i, x, y) => { const p = pane(x, y); return p === 1 ? -6 : p === 2 ? -3 : fine[i] * 2; }, (i, x, y) => (pane(x, y) === 1 ? 0.07 : pane(x, y) === 2 ? 0.4 : 0.86), (i, x, y) => { const p = pane(x, y); return [p === 1 ? 1 : 0, p === 1 && x % 256 > 90 ? 1 : 0, p === 2 ? 1 : 0]; });
function mixd(a, b, t) { return a + (b - a) * (0.5 - 0.5 * Math.cos(t * 2 * Math.PI)); }
writeFileSync(`${OUT}/test.json`, JSON.stringify({ size: N, layers }, null, 1));
// 2 x 2 leaf cards with different density: this is what alpha-coverage preservation must survive
s = 99; const svg = []; for (let c = 0; c < 4; c++) { const ox = (c & 1) * 512, oy = (c >> 1) * 512, count = [260, 120, 700, 60][c], size = [20, 26, 8, 40][c]; svg.push(`<svg x="${ox}" y="${oy}" width="512" height="512">`); for (let i = 0; i < count; i++) { const a = rnd() * 360, r = Math.sqrt(rnd()) * 225, t = rnd() * 6.283, x = 256 + r * Math.cos(t), y = 256 + r * Math.sin(t), g = 70 + rnd() * 90; svg.push(`<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${a.toFixed(0)})"><ellipse rx="${size}" ry="${(size * 0.34).toFixed(1)}" fill="rgb(${(g * 0.55) | 0},${g | 0},${(g * 0.28) | 0})"/><path d="M${-size} 0H${size}" stroke="rgb(${(g * 0.8) | 0},${(g * 1.25) | 0},${(g * 0.5) | 0})" stroke-width="1.4"/></g>`); } svg.push('</svg>'); }
await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024">${svg.join('')}</svg>`)).webp({ quality: 90, alphaQuality: 100 }).toFile(`${OUT}/leaves.webp`); console.log('leaves');
