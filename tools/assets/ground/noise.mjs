// node tools/assets/ground/noise.mjs     - public/assets/world/noise.webp: 512 x 512, tileable, three independent greyscale helpers for the ground shader.
//   R  large soft blotches, evenly distributed 0..1 (every value equally frequent): macro brightness, wear, dust, layer blending. Suggested size 60-90 m.
//   G  fine grain with hairline cracks: 0.5 = neutral, below 0.25 = crack, above 0.75 = pale speck. Suggested size 6-9 m.
//   B  puddle depth order: water covers the places where B > 1 - level. Half of the ground is below 0.23, 28 % above 0.5, 9 % above 0.8. Suggested size 28-40 m.
import { mkdirSync } from 'node:fs';
import sharp from 'sharp';
import { blur, clamp, crackNet, equalise, fbm, mod, normalise, plane, rng, smooth, worley } from './lib.mjs';
const n = 512, OUT = 'public/assets/world'; mkdirSync(OUT, { recursive: true });
/** Displaces a field by two noise fields: turns round blobs into tongues, bays and islands. */
const warp = (p, u, v, amp) => { const q = plane(n); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const i = y * n + x, X = x + u[i] * amp, Y = y + v[i] * amp, x0 = Math.floor(X), y0 = Math.floor(Y), fx = X - x0, fy = Y - y0, a = mod(y0, n) * n, b = mod(y0 + 1, n) * n, c = mod(x0, n), d = mod(x0 + 1, n); q[i] = (p[a + c] * (1 - fx) + p[a + d] * fx) * (1 - fy) + (p[b + c] * (1 - fx) + p[b + d] * fx) * fy; } return q; };
/** Removes what is left of the largest wave, so that the tile has no light and dark half. */
const level = (p, sigma, k) => { const b = blur(p, n, sigma), q = plane(n); for (let i = 0; i < q.length; i++) q[i] = p[i] - b[i] * k; return q; };
const R = equalise(level(warp(fbm(n, 5, 5, 201, 0.52), fbm(n, 6, 3, 202), fbm(n, 6, 3, 203), 26), 70, 0.9));

const grain = normalise(fbm(n, 90, 3, 211, 0.75)), mid = normalise(fbm(n, 18, 4, 212, 0.6)), c1 = crackNet(n, 5, 213, 1.5, 0.55), c2 = crackNet(n, 13, 214, 1.0, 0.5), keep = equalise(fbm(n, 5, 3, 215)), keep2 = equalise(fbm(n, 7, 3, 216)), G = plane(n), r = rng(217);
for (let i = 0; i < G.length; i++) { const k = Math.max(c1[i] * smooth(0.25, 0.6, keep[i]), c2[i] * smooth(0.62, 0.8, keep2[i]) * 0.9), speck = r() < 0.004 ? 0.3 : 0; G[i] = clamp(clamp(0.5 + grain[i] * 0.075 + mid[i] * 0.05 + speck, 0.27, 0.95) * (1 - k) + 0.04 * k); }

// Puddles: broad shallow basins, deeper where the ground has settled, frayed rims, a few small satellites next to the big ones.
const basin = normalise(level(warp(fbm(n, 8, 4, 221, 0.42), fbm(n, 9, 4, 222), fbm(n, 9, 4, 223), 26), 60, 0.85)), W = worley(n, 13, 224, 0.95, 13, fbm(n, 20, 3, 225), 0.35), rim = normalise(fbm(n, 34, 2, 226, 0.5)), F = plane(n);
for (let i = 0; i < F.length; i++) F[i] = basin[i] + 0.55 * Math.exp(-((W.d1[i] / 0.42) ** 2)) + rim[i] * 0.05; const B = equalise(blur(F, n, 1.6)); for (let i = 0; i < B.length; i++) B[i] = B[i] ** 2.1;

const d = Buffer.allocUnsafe(n * n * 3), dr = rng(3); for (let i = 0; i < n * n; i++) { d[i * 3] = clamp(Math.round(R[i] * 255 + dr() - 0.5), 0, 255); d[i * 3 + 1] = clamp(Math.round(G[i] * 255), 0, 255); d[i * 3 + 2] = clamp(Math.round(B[i] * 255), 0, 255); }
const raw = { raw: { width: n, height: n, channels: 3 } }, info = await sharp(d, raw).webp({ nearLossless: true, quality: 40, effort: 6 }).toFile(`${OUT}/noise.webp`); console.log('noise.webp', (info.size / 1024).toFixed(0), 'KB');
// contact picture: channels, 2 x 2 tiles of the puddles at three water levels
const grey = (f) => { const b = Buffer.allocUnsafe(n * n * 3); for (let i = 0; i < n * n; i++) { const v = clamp(Math.round(f(i) * 255), 0, 255); b[i * 3] = b[i * 3 + 1] = b[i * 3 + 2] = v; } return b; };
const dec = await sharp(`${OUT}/noise.webp`).raw().toBuffer(), at = (k) => (i) => dec[i * 3 + k] / 255, tiles = [grey(at(0)), grey(at(1)), grey(at(2)), ...[0.3, 0.5, 0.75].map((lv) => grey((i) => { const w = smooth(1 - lv, 1 - lv + 0.05, dec[i * 3 + 2] / 255); return 0.55 * (1 - w) + 0.12 * w; }))];
await sharp({ create: { width: n * 3, height: n * 2, channels: 3, background: '#000' } }).composite(tiles.map((b, i) => ({ input: b, raw: raw.raw, left: (i % 3) * n, top: Math.floor(i / 3) * n }))).jpeg({ quality: 88 }).toFile('shots/ground-noise.jpg');
