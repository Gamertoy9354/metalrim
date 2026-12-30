// Loads a raw Rocketbox avatar (mesh dump + colour textures) in the form the previews and the bakers use.
import { existsSync, readdirSync } from 'node:fs';
import sharp from 'sharp';
import { load, RAW, WORK } from './io.mjs';
import { reduceWeights } from './skeleton.mjs';
const cache = new Map();
export async function readImage(file) { let r = cache.get(file); if (!r) { const { data, info } = await sharp(file).raw().toBuffer({ resolveWithObject: true }); r = { data, width: info.width, height: info.height, channels: info.channels }; cache.set(file, r); if (cache.size > 12) cache.delete(cache.keys().next().value); } return r; }
export async function source(name) {
  const a = load(`${WORK}/avatars/${name}`), dir = ['Adults', 'Professions'].map((d) => `${RAW}/Avatars/${d}/${name}/Textures`).find(existsSync), files = readdirSync(dir), n = a.pos.length / 3;
  const textures = []; for (const m of a.materials) { const key = m.split('_').pop().toLowerCase(), f = files.find((x) => x.toLowerCase() === `${m.toLowerCase()}_color.png`) ?? files.find((x) => new RegExp(`_${key}_(opacity_)?color(_a)?\\.png$`, 'i').test(x)); textures.push(f ? await readImage(`${dir}/${f}`) : null); if (!f) console.log('no texture for', name, m); }
  const bi = new Uint8Array(n * 3), bw = new Float32Array(n * 3); for (let v = 0; v < n; v++) reduceWeights(a.bones, a.boneIndex, a.boneWeight, v).forEach(([b, w], k) => { bi[v * 3 + k] = b; bw[v * 3 + k] = w; });
  // per-vertex normals from the per-corner ones
  const nor = new Float32Array(n * 3); for (let i = 0; i < a.tri.length; i++) for (let k = 0; k < 3; k++) nor[a.tri[i] * 3 + k] += a.normal[i * 3 + k]; for (let i = 0; i < n; i++) { const l = Math.hypot(nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2]) || 1; for (let k = 0; k < 3; k++) nor[i * 3 + k] /= l; }
  return { name, sex: /Female/.test(name) ? 'f' : 'm', materials: a.materials, textures, pos: a.pos, tri: a.tri, uv: a.uv, mat: a.mat, corner: a.normal, normal: nor, bi, bw, tex: (m) => textures[m], cutout: true };
}
