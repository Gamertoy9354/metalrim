// Do streets meet their junctions level?  MAP=sf node tools/gameplay/junction-steps.mjs
// Drives every street end along its centre from 14 m outside the junction to the middle and records the steepest metre against the street's own grade there.
import { readFileSync } from 'node:fs'; import { gunzipSync } from 'node:zlib';
import { parseIsland } from '../../src/world/core/data.ts'; import { RoadIndex, IslandGround } from '../../src/world/core/surface.ts';
const raw = gunzipSync(readFileSync(`public/assets/world/map/${process.env.MAP === 'sf' ? 'sf' : 'world'}.bin`)), I = parseIsland(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length)), G = new IslandGround(new RoadIndex(I)), out = [];
for (let e = 0; e < I.ne; e++) for (const end of [0, 1]) {
  const n = I.ec[e], at = (k) => (end ? I.es[e] + n - 1 - k : I.es[e] + k) * 3, trim = end ? I.trimB[e] : I.trimA[e]; if (I.len[e] < 24 || trim < 1) continue;
  const line = []; let s = 0; for (let k = 0; k + 1 < n && s < trim + 14; k++) { const a = at(k), b = at(k + 1), l = Math.hypot(I.pts[b] - I.pts[a], I.pts[b + 2] - I.pts[a + 2]); for (let t = 0; t < l; t += 0.5) line.push([I.pts[a] + ((I.pts[b] - I.pts[a]) * t) / l, I.pts[a + 1] + ((I.pts[b + 1] - I.pts[a + 1]) * t) / l, I.pts[a + 2] + ((I.pts[b + 2] - I.pts[a + 2]) * t) / l]); s += l; }
  const h = line.map((p) => G.at(p[0], p[2], p[1] + 2.5)); let kink = 0, where = 0, gap = 0; for (let i = 4; i + 4 < h.length; i++) { const k = Math.abs((h[i + 4] - h[i]) / 2 - (h[i] - h[i - 4]) / 2); if (k > kink) { kink = k; where = i; } gap = Math.max(gap, Math.abs(h[i] - line[i][1])); }
  out.push({ e, end, kink, gap, trim, x: line[where]?.[0], z: line[where]?.[2] });
}
const q = (k, f) => { const v = out.map((o) => o[k]).sort((a, b) => a - b); return v[Math.floor(f * (v.length - 1))].toFixed(2); };
console.log(out.length, 'street ends. Change of grade within 4 m: median', q('kink', 0.5), 'p90', q('kink', 0.9), 'p99', q('kink', 0.99), 'max', q('kink', 1), '| above 0.15:', out.filter((o) => o.kink > 0.15).length, 'above 0.3:', out.filter((o) => o.kink > 0.3).length);
console.log('Surface off the street line, m: p90', q('gap', 0.9), 'p99', q('gap', 0.99), 'max', q('gap', 1), '| over 0.3 m:', out.filter((o) => o.gap > 0.3).length);
for (const o of out.sort((a, b) => b.kink - a.kink).slice(0, 8)) console.log(' ', o.e, o.end, I.names[I.en[o.e]], o.kink.toFixed(2), 'gap', o.gap.toFixed(2), 'trim', o.trim.toFixed(0), 'at', Math.round(o.x), Math.round(o.z));
