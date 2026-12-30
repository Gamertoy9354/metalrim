// Does the drawn ground match the ground the physics uses?  MAP=sf node tools/gameplay/ground-gap.mjs [x z]...
// Builds chunks like the worker does, looks down on a 1 m grid and compares the top surface with the physics height off the road. Centimetres, + = drawn above.
import { readFileSync } from 'node:fs'; import { gunzipSync } from 'node:zlib';
import { parseIsland, HALF } from '../../src/world/core/data.ts'; import { Builder } from '../../src/world/build/chunk.ts'; import { Mesh } from '../../src/world/build/writer.ts';
const raw = gunzipSync(readFileSync(`public/assets/world/map/${process.env.MAP === 'sf' ? 'sf' : 'world'}.bin`)), I = parseIsland(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length)), B = new Builder(I);
const a = process.argv.slice(2).map(Number), P = a.length ? Array.from({ length: a.length / 2 }, (_, i) => [a[i * 2], a[i * 2 + 1]]) : [[-943, 3895], [1218, -1308], [-2958, -888], [-2935, -1744], [1275, 3188]];
for (const [x, z] of P) for (const lod of [0, 1]) {
  const cx = Math.floor((x + HALF) / 256), cz = Math.floor((z + HALF) / 256), x0 = cx * 256 - HALF, z0 = cz * 256 - HALF, s = Object.fromEntries(['land', 'road', 'prop', 'build', 'leaf'].map((k) => [k, new Mesh()])); B.land(cx, cz, lod, s.land); B.roads(cx, cz, lod, s);
  const top = new Float32Array(256 * 256).fill(-1e9);
  for (const m of [s.land, s.road]) for (let t = 0; t < m.ni; t += 3) {
    const [A, C, D] = [0, 1, 2].map((k) => { const o = m.ib[t + k] * 8; return [m.f[o] - x0, m.f[o + 1], m.f[o + 2] - z0]; }), det = (C[2] - D[2]) * (A[0] - D[0]) + (D[0] - C[0]) * (A[2] - D[2]); if (Math.abs(det) < 1e-4) continue;
    for (let j = Math.max(0, Math.ceil(Math.min(A[2], C[2], D[2]) - 0.5)); j <= Math.min(255, Math.floor(Math.max(A[2], C[2], D[2]) - 0.5)); j++) for (let i = Math.max(0, Math.ceil(Math.min(A[0], C[0], D[0]) - 0.5)); i <= Math.min(255, Math.floor(Math.max(A[0], C[0], D[0]) - 0.5)); i++) { const u = ((C[2] - D[2]) * (i + 0.5 - D[0]) + (D[0] - C[0]) * (j + 0.5 - D[2])) / det, v = ((D[2] - A[2]) * (i + 0.5 - D[0]) + (A[0] - D[0]) * (j + 0.5 - D[2])) / det; if (u < 0 || v < 0 || u + v > 1) continue; const y = u * A[1] + v * C[1] + (1 - u - v) * D[1], q = j * 256 + i; if (y > top[q]) top[q] = y; }
  }
  const d = [], off = []; for (let j = 0; j < 256; j++) for (let i = 0; i < 256; i++) { const t = top[j * 256 + i]; if (t < -900) continue; const X = x0 + i + 0.5, Z = z0 + j + 0.5, y = B.G.at(X, Z, t + 4); if (y < -900 || B.G.lastEdge >= 0) continue; const e = t - y; d.push(e); off.push([e, X, Z]); }
  d.sort((p, q) => p - q); off.sort((p, q) => p[0] - q[0]); const q = (f) => Math.round((d[Math.floor(f * (d.length - 1))] ?? 0) * 100); console.log(`${x},${z} lod${lod}: ${d.length} points, p0.5 ${q(0.005)} p5 ${q(0.05)} p50 ${q(0.5)} p95 ${q(0.95)} p99.5 ${q(0.995)} | lowest ${off.slice(0, 1).map((w) => w.map((v) => +v.toFixed(2)).join(' '))} highest ${off.slice(-1).map((w) => w.map((v) => +v.toFixed(2)).join(' '))}`);
}
