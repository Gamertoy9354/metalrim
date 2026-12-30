// node tools/assets/ground/preview.mjs <out.jpg> [--sun elevation,azimuth] [--wet 0..1] name[:metres] ...
// CPU-lit look at baked materials (assets-src/ground/build/<name>_c.png + _n.png), no browser needed. Per layer: 1:1 crop, 4 x 4 tiles from above, driver's view.
import sharp from 'sharp';
import { existsSync, readFileSync } from 'node:fs';
import { BUILD, clamp, mod, toLin, srgb } from './lib.mjs';
const argv = process.argv.slice(2), out = argv.shift(); let elev = 38, azim = 35, wet = 0; const names = [];
for (let i = 0; i < argv.length; i++) { if (argv[i] === '--sun') [elev, azim] = argv[++i].split(',').map(Number); else if (argv[i] === '--wet') wet = Number(argv[++i]); else names.push(argv[i]); }
let metresOf = {}; try { for (const l of JSON.parse(readFileSync('public/assets/world/ground.json', 'utf8')).layers) metresOf[l.name] = l.metres; } catch { /* first run */ }
const E = (elev * Math.PI) / 180, A = (azim * Math.PI) / 180, SUN = [Math.cos(E) * Math.sin(A), Math.sin(E), Math.cos(E) * Math.cos(A)];   // x right, y up, z towards the viewer
const aces = (x) => clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14));
function mips(p, n) { const L = [{ n, p }]; while (n > 4) { const k = n >> 1, q = new Float32Array(k * k * 6), s = L[L.length - 1].p; for (let y = 0; y < k; y++) for (let x = 0; x < k; x++) for (let c = 0; c < 6; c++) q[(y * k + x) * 6 + c] = (s[(y * 2 * n + x * 2) * 6 + c] + s[(y * 2 * n + x * 2 + 1) * 6 + c] + s[((y * 2 + 1) * n + x * 2) * 6 + c] + s[((y * 2 + 1) * n + x * 2 + 1) * 6 + c]) / 4; L.push({ n: k, p: q }); n = k; } return L; }
function sample(L, l, u, v, o) { const m = L[clamp(l | 0, 0, L.length - 1)], n = m.n, x = u * n - 0.5, y = v * n - 0.5, x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, a = mod(y0, n) * n, b = mod(y0 + 1, n) * n, c = mod(x0, n), d = mod(x0 + 1, n); for (let k = 0; k < 6; k++) o[k] += (m.p[(a + c) * 6 + k] * (1 - fx) + m.p[(a + d) * 6 + k] * fx) * (1 - fy) + (m.p[(b + c) * 6 + k] * (1 - fx) + m.p[(b + d) * 6 + k] * fx) * fy; }
/** o = albedo rgb, slopes s,t, roughness; view = unit vector to the eye. Returns display rgb. */
function shade(o, V, dst, at, dist = 0) {
  const k = 1 / Math.hypot(1, o[3], o[4]), N = [-o[3] * k, k, -o[4] * k]; let R = o[5]; const alb = [o[0], o[1], o[2]]; if (wet) { R = R * (1 - 0.7 * wet) + 0.06 * wet; for (let c = 0; c < 3; c++) alb[c] *= 1 - 0.45 * wet; }
  const nl = Math.max(0, N[0] * SUN[0] + N[1] * SUN[1] + N[2] * SUN[2]), H = [V[0] + SUN[0], V[1] + SUN[1], V[2] + SUN[2]], hl = 1 / Math.hypot(...H), nh = Math.max(0, (N[0] * H[0] + N[1] * H[1] + N[2] * H[2]) * hl), vh = Math.max(0, (V[0] * H[0] + V[1] * H[1] + V[2] * H[2]) * hl), nv = Math.max(0.05, N[0] * V[0] + N[1] * V[1] + N[2] * V[2]);
  const a = R * R, a2 = a * a, D = a2 / (Math.PI * ((nh * nh) * (a2 - 1) + 1) ** 2), F = 0.04 + 0.96 * (1 - vh) ** 5, kk = (R + 1) ** 2 / 8, G = (nl / (nl * (1 - kk) + kk)) * (nv / (nv * (1 - kk) + kk)), spec = nl > 0 ? (D * F * G) / (4 * nl * nv + 1e-4) : 0;
  const sky = [0.56, 0.62, 0.70], up = 0.5 + 0.5 * N[1], Fa = 0.04 + (Math.max(1 - R, 0.04) - 0.04) * (1 - nv) ** 5; const fog = 1 - Math.exp(-dist / 900), S = [3.15, 3.0, 2.78];
  for (let c = 0; c < 3; c++) { const L = (alb[c] / Math.PI + spec) * nl * S[c] + alb[c] * sky[c] * up * 0.75 + sky[c] * Fa * 0.9; dst[at + c] = srgb(aces((L * (1 - fog) + [0.62, 0.7, 0.8][c] * fog) * 0.62)); }
}
const rows = [], S = 330, PW = 760, LH = 20;
for (const spec of names) {
  const [name, mm] = spec.split(':'); if (!existsSync(`${BUILD}/${name}_c.png`)) { console.log('missing', name); continue; }
  const metres = Number(mm || metresOf[name] || 5), c = await sharp(`${BUILD}/${name}_c.png`).raw().toBuffer({ resolveWithObject: true }), nn = await sharp(`${BUILD}/${name}_n.png`).raw().toBuffer(), n = c.info.width, p = new Float32Array(n * n * 6); let mr = [0, 0, 0];
  for (let i = 0; i < n * n; i++) { for (let k = 0; k < 3; k++) { p[i * 6 + k] = toLin[c.data[i * 3 + k]]; mr[k] += p[i * 6 + k]; } const x = nn[i * 3] / 127.5 - 1, y = nn[i * 3 + 1] / 127.5 - 1, z = Math.sqrt(Math.max(0.02, 1 - x * x - y * y)); p[i * 6 + 3] = -x / z; p[i * 6 + 4] = y / z; p[i * 6 + 5] = nn[i * 3 + 2] / 255; }
  const L = mips(p, n), W = S * 2 + PW + 8, buf = Buffer.alloc(W * (S + LH) * 3, 17), o = new Float32Array(6);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { o.fill(0); sample(L, 0, (x + 340.5) / n, (y + 340.5) / n, o); shade(o, [0, 1, 0], buf, (y * W + x) * 3); }
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { o.fill(0); sample(L, Math.log2((4 * n) / S), (x / S) * 4, (y / S) * 4, o); shade(o, [0, 1, 0], buf, (y * W + x + S + 4) * 3); }
  const eye = 1.35, f = PW / 2 / Math.tan((34 * Math.PI) / 180), hor = S * 0.2, TAPS = 8;
  for (let y = 0; y < S; y++) for (let x = 0; x < PW; x++) {
    const at = (y * W + x + 2 * S + 8) * 3, dy = (y + 0.5 - hor) / f, dx = (x + 0.5 - PW / 2) / f; if (dy <= 0.002) { const g = clamp(1 + dy * 3); buf[at] = 150 + 40 * g; buf[at + 1] = 178 + 30 * g; buf[at + 2] = 208 + 16 * g; continue; }
    const t = eye / dy, X = dx * t, Z = t, fx = t / f, fz = (t * t) / (f * eye), lod = Math.log2(Math.max(fx, 0.0001) * (n / metres)), tap = Math.min(TAPS, Math.max(1, Math.ceil(fz / fx))), l2 = fz / fx > TAPS ? lod + Math.log2(fz / fx / TAPS) : lod; o.fill(0);
    for (let k = 0; k < tap; k++) sample(L, Math.max(0, Math.round(l2)), X / metres + 0.31, -(Z + fz * ((k + 0.5) / tap - 0.5)) / metres + 0.17, o); for (let k = 0; k < 6; k++) o[k] /= tap; const vl = Math.hypot(X, eye, Z); shade(o, [-X / vl, eye / vl, Z / vl], buf, at, vl);
  }
  const label = `${name}  ${metres} m  ${Math.round(n / metres)} px/m  mean sRGB ${mr.map((v) => Math.round(srgb(v / (n * n)))).join(',')}      1:1 crop | 4 x 4 tiles (${metres * 4} m) | eye 1.35 m`;
  rows.push(await sharp(buf, { raw: { width: W, height: S + LH, channels: 3 } }).composite([{ input: Buffer.from(`<svg width="${W}" height="${LH}"><text x="5" y="14" font-family="Arial" font-size="12" fill="#ffd84a">${label}</text></svg>`), left: 0, top: S }]).png().toBuffer());
}
const W = S * 2 + PW + 8; await sharp({ create: { width: W, height: rows.length * (S + LH), channels: 3, background: '#111' } }).composite(rows.map((r, i) => ({ input: r, left: 0, top: i * (S + LH) }))).jpeg({ quality: 88 }).toFile(out); console.log(out, W, 'x', rows.length * (S + LH));
