// node tools/assets/ground/pack.mjs [name ...]     - encodes the baked PNGs (layers.mjs) into the shipped WebP files and writes public/assets/world/ground.json.
// Without names all layers are encoded. Quality is tuned per layer: [colour 1024, normal 1024, colour 512, normal 512]. Run through tools/heavy.mjs.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { RECIPES, N } from './recipes.mjs';
import { BUILD, albedo8, clamp, grade, half, luminance, mat, normal8, reliefOf, srgb, stats, toLin, meanSrgb } from './lib.mjs';
sharp.concurrency(2); sharp.cache(false);
const OUT = 'public/assets/world', DIR = `${OUT}/ground`, SMALL = `${DIR}/512`; mkdirSync(SMALL, { recursive: true });
/* The order is the layer index that vertices carry (data.x): never change it, only append. */
export const ORDER = ['asphalt', 'asphalt_worn', 'asphalt_patched', 'asphalt_fine', 'concrete', 'concrete_slabs', 'sidewalk', 'pavers', 'cobble', 'grass', 'grass_dry', 'dirt', 'gravel', 'sand', 'rock', 'cliff', 'forest', 'field', 'planks', 'metal_plate', 'roof_gravel', 'roof_tar'];
const Q = {
  asphalt: [82, 80, 93, 86], asphalt_worn: [82, 80, 92, 86], asphalt_patched: [82, 78, 92, 86], asphalt_fine: [84, 80, 93, 86], concrete: [84, 80, 93, 86], concrete_slabs: [84, 82, 93, 87], sidewalk: [86, 84, 94, 90], pavers: [82, 82, 89, 86], cobble: [80, 78, 86, 76],
  grass: [74, 58, 82, 62], grass_dry: [74, 58, 82, 62], dirt: [78, 66, 86, 72], gravel: [74, 60, 82, 66], sand: [84, 78, 92, 80], rock: [78, 68, 86, 74], cliff: [80, 66, 86, 68], forest: [74, 56, 81, 60], field: [74, 60, 82, 66], planks: [86, 86, 92, 90], metal_plate: [80, 78, 86, 78], roof_gravel: [74, 60, 82, 68], roof_tar: [84, 78, 93, 84],
};
/* wet: how much a soaked surface darkens (1 = porous). surface: key of src/core/surfaces.ts. turn: may be rotated or mirrored freely (no direction, no joints). */
const INFO = {
  asphalt: [0.8, 'asphalt', 1], asphalt_worn: [0.9, 'asphaltWorn', 1], asphalt_patched: [0.85, 'asphaltWorn', 0], asphalt_fine: [0.75, 'asphalt', 1], concrete: [0.9, 'concrete', 1], concrete_slabs: [0.9, 'concrete', 0], sidewalk: [0.9, 'sidewalk', 0], pavers: [0.85, 'cobble', 0], cobble: [0.6, 'cobble', 0],
  grass: [0.5, 'grass', 1], grass_dry: [0.6, 'grass', 1], dirt: [1, 'dirt', 1], gravel: [0.8, 'gravel', 1], sand: [1, 'sand', 1], rock: [0.7, 'rock', 1], cliff: [0.7, 'rock', 0], forest: [0.8, 'dirt', 1], field: [0.6, 'grass', 0], planks: [0.9, 'wood', 0], metal_plate: [0.05, 'metal', 0], roof_gravel: [0.8, 'gravel', 1], roof_tar: [0.35, 'asphalt', 0],
};
const load = async (name) => { const [c, q] = await Promise.all(['c', 'n'].map((k) => sharp(`${BUILD}/${name}_${k}.png`).raw().toBuffer())), m = mat(N); for (let i = 0; i < N * N; i++) { m.r[i] = toLin[c[i * 3]]; m.g[i] = toLin[c[i * 3 + 1]]; m.b[i] = toLin[c[i * 3 + 2]]; const x = (q[i * 3] - 128) / 127, y = (q[i * 3 + 1] - 128) / 127, z = Math.sqrt(Math.max(0.02, 1 - x * x - y * y)); m.s[i] = -x / z; m.t[i] = y / z; m.o[i] = q[i * 3 + 2] / 255; } return m; };
const spread = (m) => { const l = luminance(m); for (let i = 0; i < l.length; i++) l[i] = Math.log(l[i]); return stats(l).sd; };
/** Gives the half-size copy most of the contrast back that averaging took away. */
const punch = (h, m) => grade(h, [m.r, m.g, m.b].map((p) => srgb(stats(p).mean)), { contrast: clamp((spread(m) / spread(h)) ** 0.7, 1, 1.5), lim: 3.2 });
const enc = (buf, n, quality, file) => sharp(buf, { raw: { width: n, height: n, channels: 3 } }).webp({ quality, effort: 6, smartSubsample: true }).toFile(file);
const metaFile = `${BUILD}/meta.json`, meta = existsSync(metaFile) ? JSON.parse(readFileSync(metaFile, 'utf8')) : {}, want = process.argv.slice(2), kb = (f) => Math.round(statSync(f).size / 1024);
for (const name of want.length ? want : ORDER) {
  if (!existsSync(`${BUILD}/${name}_n.png`)) { console.log('not baked yet:', name); continue; }
  const t0 = performance.now(), m = await load(name), h = punch(half(m), m), q = Q[name], f = [`${DIR}/${name}_c.webp`, `${DIR}/${name}_n.webp`, `${SMALL}/${name}_c.webp`, `${SMALL}/${name}_n.webp`];
  await enc(albedo8(m), N, q[0], f[0]); await enc(normal8(m), N, q[1], f[1]); await enc(albedo8(h), N / 2, q[2], f[2]); await enc(normal8(h), N / 2, q[3], f[3]);
  const r3 = (v) => +v.toFixed(4); meta[name] = { avg: [m.r, m.g, m.b].map((p) => r3(stats(p).mean)), srgb: meanSrgb(m), rough: r3(stats(m.o).mean), bump: r3(reliefOf(m)) };
  console.log(name.padEnd(16), f.map(kb).map((v) => String(v).padStart(4)).join(' '), 'KB', ((performance.now() - t0) / 1000).toFixed(1) + ' s');
}
writeFileSync(metaFile, JSON.stringify(meta));
const layers = ORDER.map((name) => ({ name, metres: RECIPES[name].metres, ...(meta[name] || {}), wet: INFO[name][0], surface: INFO[name][1], turn: !!INFO[name][2] }));
writeFileSync(`${OUT}/ground.json`, `{ "size": ${N}, "color": "{name}_c.webp", "normal": "{name}_n.webp", "small": { "size": ${N / 2}, "dir": "ground/512" }, "noise": "noise.webp",\n  "layers": [\n${layers.map((l) => '    ' + JSON.stringify(l)).join(',\n')}\n  ] }\n`);
let a = 0, b = 0; for (const n of ORDER) for (const k of ['c', 'n']) { const p = `${DIR}/${n}_${k}.webp`, s = `${SMALL}/${n}_${k}.webp`; if (existsSync(p)) a += statSync(p).size; if (existsSync(s)) b += statSync(s).size; }
console.log(`1024 set ${(a / 1048576).toFixed(2)} MB (budget 9), 512 set ${(b / 1048576).toFixed(2)} MB (budget 2.6)`);
