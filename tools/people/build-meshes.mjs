// node tools/people/build-meshes.mjs [regexp of person ids] - avatar -> three low-poly levels with their own texture cells, written to assets-src/people/work/people/<id>.
// About 10 s per person; tools/people/build.mjs runs everything in portions through the shared lock.
import { mkdirSync } from 'node:fs';
import { PEOPLE } from './cast.mjs';
import { Bvh } from './lib/bvh.mjs';
import { load, save, WORK } from './lib/io.mjs';
import { addCap, addHelmet, badge, buildPose, closeFingers, dropTriangles, loadRaw, PAINT } from './lib/parts.mjs';
import { skin, vertexNormals } from './lib/raster.mjs';
import { classify, repair, toByte } from './lib/regions.mjs';
import { buildShell, compact } from './lib/shell.mjs';
import { simplify } from './lib/simplify.mjs';
import { B, BONES, makeSkeleton, matrices, reduceFrame, solve } from './lib/skeleton.mjs';
import { source } from './lib/source.mjs';
import { bake, bleed, regionLight, sharpen } from './lib/bake.mjs';
import { flattenSafe, pack, segment } from './lib/unwrap.mjs';
import { norm } from './lib/math.mjs';

/** Texture cell of each level in texels, triangle targets. */
export const CELL = [[224, 192], [112, 96], [56, 48]], TARGET = [1500, 420, 104];
const HANDS = /^(hand|fing|tip|thumb)/, FEET = /^(foot|toe)/;
const PART = BONES.map((n) => (n === 'head' ? 0 : HANDS.test(n) ? (n.endsWith('L') ? 3 : 4) : /^(arm|fore)/.test(n) ? (n.endsWith('L') ? 5 : 6) : /^(thigh|calf)/.test(n) ? (n.endsWith('L') ? 7 : 8) : FEET.test(n) ? (n.endsWith('L') ? 9 : 10) : 1));
const PART_FAR = PART.map((p) => ({ 3: 5, 4: 6, 9: 7, 10: 8 })[p] ?? p);
const REGION = BONES.map((n) => { const r = /L$/.test(n) ? 0 : 1; return n === 'head' || n === 'neck' ? 0 : /^thigh/.test(n) ? 2 + r : /^calf/.test(n) ? 4 + r : FEET.test(n) ? 6 + r : /^arm/.test(n) ? 8 + r : /^fore/.test(n) || HANDS.test(n) ? 10 + r : 1; });
const DENSITY = [{ 0: 1.75, 1: 1.05, 3: 1, 4: 1, 5: 0.9, 6: 0.9, 7: 0.82, 8: 0.82, 9: 0.85, 10: 0.85 }, { 0: 1.5, 1: 1.05, 3: 0.95, 4: 0.95, 5: 0.92, 6: 0.92, 7: 0.88, 8: 0.88, 9: 0.9, 10: 0.9 }, { 0: 1.3 }];
let posesCache = null;
const testPoses = () => posesCache ??= [['m_sit_chair_idle_neutral_01', 10], ['m_run_slow_01', 4], ['m_run_slow_01', 15], ['m_walk_neutral_02', 6], ['m_walk_neutral_02', 22], ['m_wave_02', 80], ['m_cell_phone_talk_01', 300], ['m_crouch_idle', 5]].map(([c, f]) => reduceFrame(load(`${WORK}/clips/${c}`), f, makeSkeleton(c[0])));

export async function buildPerson(p) {
  let a = await source(p.src); const raw = loadRaw(p.src), sk = makeSkeleton(p.sex), pose = buildPose(sk), rest = { ...sk, pos: solve(sk, pose), rot: pose.rot };
  a.textures = a.textures.slice(); const body = a.materials.findIndex((m) => /_body$/i.test(m)); for (const f of p.fix ?? []) a.textures[body] = repair(a.textures[body], [f]); if (p.paint === 'police') a.textures[body] = badge(a.textures[body], [[0.154, 0.522, 0.03], [0.856, 0.522, 0.03]]);
  a = closeFingers(a, raw); const { masks } = classify(p, a); if (p.drop) a = dropTriangles(a, (t) => p.drop.test(a.materials[a.mat[t]])); if (p.cap) a = addCap(a, await source(p.cap), p.capLift ?? 0.004); if (p.helmet) a = addHelmet(a); for (const [m, x] of Object.entries(a.extraMasks ?? {})) masks[m] = x;
  const posed = skin(a.pos, a.normal, a.bi, a.bw, matrices(sk, pose)), glasses = a.materials.map((m) => /glasses/i.test(m)), cards = a.materials.map((m) => /opacity/i.test(m)), T = a.tri.length / 3;
  // hair cards count only where they are opaque, eyelashes and glasses do not shape the skin
  const alpha = (t) => { const x = a.textures[a.mat[t]]; if (x?.channels !== 4) return 1; let s = 0; for (const [b1, b2] of [[0.33, 0.33], [0.6, 0.2], [0.2, 0.6], [0.2, 0.2]]) { const u = a.uv[t * 6] * (1 - b1 - b2) + a.uv[t * 6 + 2] * b1 + a.uv[t * 6 + 4] * b2, v = a.uv[t * 6 + 1] * (1 - b1 - b2) + a.uv[t * 6 + 3] * b1 + a.uv[t * 6 + 5] * b2, X = Math.floor((u - Math.floor(u)) * x.width), Y = Math.min(x.height - 1, Math.floor((1 - (v - Math.floor(v))) * x.height)); s += x.data[(Y * x.width + X) * 4 + 3] / 1020; } return s; };
  const eye = p.sex === 'm' ? [0.033, 1.69, 0.09] : [0.033, 1.62, 0.055], lash = (t) => { for (let k = 0; k < 3; k++) { const i = a.tri[t * 3 + k] * 3; if (Math.hypot(Math.abs(posed.pos[i]) - eye[0], posed.pos[i + 1] - eye[1], (posed.pos[i + 2] - eye[2]) * 0.6) > 0.034) return false; } return true; };
  const keep = []; for (let t = 0; t < T; t++) if (!glasses[a.mat[t]] && !(cards[a.mat[t]] && (alpha(t) < 0.45 || lash(t)))) keep.push(t); const soup = new Uint32Array(keep.length * 3); keep.forEach((t, i) => { for (let k = 0; k < 3; k++) soup[i * 3 + k] = a.tri[t * 3 + k]; }); const isCard = (t) => (cards[a.mat[keep[t]]] ? 1 : 0);
  const hairy = keep.some((t) => cards[a.mat[t]]);
  const weigh = (sh, passes) => { const V = sh.pos.length / 3, W = new Float32Array(V * 28); for (let v = 0; v < V; v++) { const t = sh.src[v] * 3; for (let k = 0; k < 3; k++) for (let j = 0; j < 3; j++) { const i = soup[t + k] * 3 + j; W[v * 28 + a.bi[i]] += a.bw[i] * sh.bary[v * 3 + k]; } }
    for (let it = 0; it < passes; it++) { const C = Float32Array.from(W), n = new Float32Array(V).fill(1); for (let t = 0; t < sh.tri.length; t += 3) for (let k = 0; k < 3; k++) { const x = sh.tri[t + k], y = sh.tri[t + (k + 1) % 3]; for (let b = 0; b < 28; b++) C[x * 28 + b] += W[y * 28 + b]; n[x]++; } for (let v = 0; v < V; v++) for (let b = 0; b < 28; b++) W[v * 28 + b] = C[v * 28 + b] / n[v]; }
    sh.W = W; sh.bi = new Uint8Array(V * 3); sh.bw = new Float32Array(V * 3); for (let v = 0; v < V; v++) top3(W, v, sh.bi, sh.bw, v, 3); return sh; };
  const fine = weigh(compact(buildShell(posed.pos, soup, { soft: isCard, grow: 0.007 })), 3), coarse = weigh(compact(buildShell(posed.pos, soup, { h: 0.011, iso: 0.013, soft: () => 1, keepSoft: 0.002, grow: hairy ? 0.006 : 0, card: isCard })), 4);
  const MP = testPoses().map((q) => matrices(rest, q)), regions = (sh) => Uint8Array.from({ length: sh.pos.length / 3 }, (_, v) => REGION[sh.bi[v * 3]]), factor = (sh, head, hand, foot) => Float32Array.from({ length: sh.pos.length / 3 }, (_, v) => { const n = BONES[sh.bi[v * 3]]; return n === 'head' ? head : HANDS.test(n) ? hand : FEET.test(n) ? foot : 1; });
  const L0 = simplify(fine, { targets: [p.triangles ?? TARGET[0]], region: regions(fine), poses: MP, scale: () => factor(fine, 6, 4, 1.5) }), L12 = simplify(coarse, { targets: [TARGET[1], TARGET[2]], region: regions(coarse), poses: MP, scale: (s) => factor(coarse, [4, 2.5][s], [2, 0.7][s], 1.2), floors: (s) => (s === 1 ? [14, 11, 3, 3, 3, 3, 4, 4, 3, 3, 4, 4] : [30, 30, 10, 10, 9, 9, 9, 9, 8, 8, 12, 12]), power: (s) => [0.2, 0.6][s] });
  const bvh = new Bvh(posed.pos, a.tri), bones = Array.from({ length: T }, (_, t) => { let b = 0, w = -1; for (let k = 0; k < 3; k++) { const i = a.tri[t * 3 + k] * 3; if (a.bw[i] > w) { w = a.bw[i]; b = a.bi[i]; } } return BONES[b]; }), src = { bvh, uv: a.uv, mat: a.mat, textures: a.textures, masks, materials: a.materials, bones, sex: p.sex, person: p }, shade = new Bvh(coarse.pos, coarse.tri), out = [], info = [];
  for (const [i, l] of [...L0, ...L12].entries()) {
    const sh = i ? coarse : fine, tree = i ? shade : new Bvh(fine.pos, fine.tri), n = l.pos.length / 3; l.normal = vertexNormals(l.pos, l.tri); l.bi = new Uint8Array(n * 3); l.bw = new Float32Array(n * 3); l.ao = new Float32Array(n);
    for (let v = 0; v < n; v++) { tree.closest(l.pos[v * 3], l.pos[v * 3 + 1], l.pos[v * 3 + 2]); const t = tree.hit * 3, w = new Float32Array(28); for (let k = 0; k < 3; k++) for (let b = 0; b < 28; b++) w[b] += sh.W[sh.tri[t + k] * 28 + b] * tree.out[3 + k]; top3(w, 0, l.bi, l.bw, v, [3, 2, 2][i]); l.ao[v] = occlusion(shade, l.pos.subarray(v * 3, v * 3 + 3), l.normal.subarray(v * 3, v * 3 + 3)); }
    // far level: the head is a box around the skull, half way back onto the surface makes it round again
    if (i === 2) for (let v = 0; v < n; v++) if (REGION[l.bi[v * 3]] === 0 && tree.closest(l.pos[v * 3], l.pos[v * 3 + 1], l.pos[v * 3 + 2]) >= 0) for (let k = 0; k < 3; k++) l.pos[v * 3 + k] += (tree.out[k] - l.pos[v * 3 + k]) * 0.65;
    const partOf = Int32Array.from({ length: n }, (_, v) => (i === 2 ? PART_FAR : PART)[l.bi[v * 3]]), palms = {}; for (const h of [3, 4]) palms[h] = flatAxis(l, partOf, h); const seg = segment(l, partOf, (q) => (palms[q] ? palms[q] : q === 9 || q === 10 ? [0, 0.86, 0.5] : [0, 0, 1]), i === 2 ? 3 : 5);
    const charts = seg.list.flatMap((tris) => { const part = partOf[l.tri[tris[0] * 3]]; return flattenSafe(l, tris, seg.normals, seg.area).map((c) => ({ ...c, part })); }), [W, H] = CELL[i], pk = pack(charts, W, H, (c) => DENSITY[i][charts[c].part] ?? 1, i === 0 ? 2 : 1.5);
    // vertices are split where the charts meet
    const key = new Map(), pos = [], uv = [], bi = [], bw = [], ao = [], tri = [], px = new Float32Array(l.tri.length * 2), order = []; charts.forEach((c, ci) => c.tris.forEach((t, j) => { for (let k = 0; k < 3; k++) { const v = l.tri[t * 3 + k], q = c.tri[j * 3 + k], x = c.px[q * 2], y = c.px[q * 2 + 1], id = ci * 65536 + v; px[t * 6 + k * 2] = x; px[t * 6 + k * 2 + 1] = y; if (!key.has(id)) { key.set(id, pos.length / 3); pos.push(...l.pos.subarray(v * 3, v * 3 + 3)); uv.push(x, y); bi.push(...l.bi.subarray(v * 3, v * 3 + 3)); bw.push(...l.bw.subarray(v * 3, v * 3 + 3)); ao.push(l.ao[v]); } order.push(key.get(id)); } })); tri.push(...order);
    const cell = bleed(sharpen(bake({ pos: l.pos, normal: l.normal, tri: l.tri, px }, src, W, H, { reach: [0.022, 0.035, 0.06][i], samples: [3, 4, 5][i], paint: PAINT[p.paint] ?? null }), [0.35, 0.3, 0.2][i]));
    info.push({ triangles: tri.length / 3, vertices: pos.length / 3, charts: charts.length, stretch: +(charts.reduce((s, c) => s + c.stretch * c.tris.length, 0) / (tri.length / 3)).toFixed(3), flipped: charts.reduce((s, c) => s + c.flipped, 0), density: +pk.density.toFixed(1), fill: +pk.fill.toFixed(3), missed: +cell.missed.toFixed(3), light: regionLight(cell).map((v) => +v.toFixed(4)) });
    out.push({ pos, uv, bi, bw, ao, tri, cell });
  }
  mkdirSync(`${WORK}/people`, { recursive: true }); const arrays = {}; out.forEach((o, i) => { const [W, H] = CELL[i], im = Uint8Array.from(o.cell.rgb, (v) => toByte(v)), mk = Uint8Array.from(o.cell.mask, (v) => Math.round(255 * Math.min(1, Math.max(0, v)))); Object.assign(arrays, { [`pos${i}`]: Float32Array.from(o.pos), [`uv${i}`]: Float32Array.from(o.uv), [`bi${i}`]: Uint8Array.from(o.bi), [`bw${i}`]: Float32Array.from(o.bw), [`ao${i}`]: Float32Array.from(o.ao), [`tri${i}`]: Uint32Array.from(o.tri), [`rgb${i}`]: im, [`mask${i}`]: mk }); });
  save(`${WORK}/people/${p.id}`, { id: p.id, sex: p.sex, cell: CELL, info }, arrays); return info;
}
function top3(W, r, bi, bw, v, count) { let s = 0; const used = []; for (let k = 0; k < count; k++) { let b = -1, w = 0.02; for (let i = 0; i < 28; i++) if (W[r * 28 + i] > w && !used.includes(i)) { w = W[r * 28 + i]; b = i; } if (b < 0) break; used.push(b); bi[v * 3 + k] = b; bw[v * 3 + k] = w; s += w; } for (let k = 0; k < 3; k++) bw[v * 3 + k] = k < used.length ? bw[v * 3 + k] / (s || 1) : 0; }
function occlusion(tree, p, n) { let s = 0, w = 0; for (let i = 0; i < 40; i++) { const y = 1 - 2 * (i + 0.5) / 40, r = Math.sqrt(1 - y * y), a = i * 2.39996, d = [Math.cos(a) * r, y, Math.sin(a) * r], c = d[0] * n[0] + d[1] * n[1] + d[2] * n[2]; if (c < 0.08) continue; w += c; const t = tree.ray(p[0] + n[0] * 0.02, p[1] + n[1] * 0.02, p[2] + n[2] * 0.02, d[0], d[1], d[2], 0, 0.5); if (t < 0) s += c; else s += c * Math.min(1, tree.out[0] / 0.5) ** 0.7; } return w ? s / w : 1; }
/** Direction in which a hand is thinnest. */
function flatAxis(l, partOf, part) { const p = []; for (let v = 0; v < partOf.length; v++) if (partOf[v] === part) p.push([l.pos[v * 3], l.pos[v * 3 + 1], l.pos[v * 3 + 2]]); if (p.length < 4) return [0, 0, 1]; const m = [0, 1, 2].map((k) => p.reduce((s, q) => s + q[k], 0) / p.length); let best = [0, 0, 1], bv = 1e9; for (let i = 0; i < 200; i++) { const y = (i + 0.5) / 200, r = Math.sqrt(1 - y * y), a = i * 2.39996, d = norm([Math.cos(a) * r, y, Math.sin(a) * r]), s = p.reduce((t, q) => t + ((q[0] - m[0]) * d[0] + (q[1] - m[1]) * d[1] + (q[2] - m[2]) * d[2]) ** 2, 0); if (s < bv) { bv = s; best = d; } } return best; }

if (process.argv[1]?.replaceAll('\\', '/').endsWith('build-meshes.mjs')) for (const p of PEOPLE.filter((q) => new RegExp(process.argv[2] ?? '.').test(q.id))) { const t0 = Date.now(), info = await buildPerson(p); console.log(p.id, ((Date.now() - t0) / 1000).toFixed(1) + ' s', info.map((i) => `${i.triangles}t ${i.vertices}v ${i.charts}c stretch ${i.stretch} flip ${i.flipped} px/m ${i.density} fill ${i.fill} miss ${i.missed} light ${i.light}`).join(' | ')); }
