// Reads a raw GLB into one flat "soup": a single vertex pool plus per-face arrays, with every node transform, skin and
// mirrored matrix already baked. Everything after this file only ever sees plain typed arrays.
//
//   soup = { pos:Float64Array(nv*3), nrm:Float32Array(nv*3), uv:Float32Array(nv*2), idx:Uint32Array(nf*3),
//            facePart:Uint16Array(nf), faceComp:Uint32Array(nf), parts:[], comps:[], materials:[], images:[] }
//   part = { id:'p3', node:'body / hood / Object_7', name:'Object_7', mat:2, first, count, hasNormals, hasUv, origin:[x,y,z] (node pivot) }
//   comp = { id:'p3.12', part:3, faces, min:[3], max:[3], centre:[3], area }        (connected island inside a part)
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
export const RAW = resolve(ROOT, 'assets-src/cars/raw');
export const CONFIGS = resolve(ROOT, 'tools/cars/configs');

/** Accepts a uid prefix, a folder or a .glb path; returns { file, info }. */
export function findSource(ref) {
  if (!ref) throw new Error('No source given (uid prefix or path to a .glb)');
  if (/\.glb$/i.test(ref)) { const f = resolve(ROOT, ref); if (!existsSync(f)) throw new Error('No such file: ' + f); return { file: f, info: readInfo(dirname(f)) }; }
  const dir = existsSync(RAW) ? readdirSync(RAW).find((d) => d.startsWith(ref)) : null;
  if (!dir) throw new Error(`Source "${ref}" is not in assets-src/cars/raw. Fetch it first: node tools/assets/fetch-objaverse.mjs ${ref}`);
  return { file: resolve(RAW, dir, 'model.glb'), info: readInfo(resolve(RAW, dir)) };
}
const readInfo = (dir) => { const f = resolve(dir, 'info.json'); return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null; };

const mul = (a, b) => { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o; };
const det3 = (m) => m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
/** Inverse transpose of the upper 3x3 (column-major result, 9 numbers). */
function normalMatrix(m) {
  const d = det3(m) || 1e-30, [a, b, c, , e, f, g, , i, j, k] = m;
  return [(f * k - g * j) / d, (g * i - e * k) / d, (e * j - f * i) / d, (c * j - b * k) / d, (a * k - c * i) / d, (b * i - a * j) / d, (b * g - c * f) / d, (c * e - a * g) / d, (a * f - b * e) / d];
}

function describeMaterial(m, texIndex) {
  const o = { name: 'none', color: [0.8, 0.8, 0.8, 1], metallic: 0, roughness: 0.6, emissive: [0, 0, 0], alphaMode: 'OPAQUE', cutoff: 0.5, doubleSided: false, transmission: 0, baseTex: -1, emissiveTex: -1, normalTex: -1, sgTex: -1, mrTex: -1, texCoord: 0, uvTransform: null };
  if (!m) return o;
  o.name = m.getName() || 'unnamed'; o.color = [...m.getBaseColorFactor()]; o.metallic = m.getMetallicFactor(); o.roughness = m.getRoughnessFactor(); o.emissive = [...m.getEmissiveFactor()];
  o.alphaMode = m.getAlphaMode(); o.cutoff = m.getAlphaCutoff(); o.doubleSided = m.getDoubleSided();
  const slot = (t) => (t ? texIndex.get(t) ?? -1 : -1);
  o.baseTex = slot(m.getBaseColorTexture()); o.emissiveTex = slot(m.getEmissiveTexture()); o.normalTex = slot(m.getNormalTexture()); o.mrTex = slot(m.getMetallicRoughnessTexture());
  let info = m.getBaseColorTextureInfo();
  const sg = m.getExtension('KHR_materials_pbrSpecularGlossiness');
  if (sg) { o.color = [...sg.getDiffuseFactor()]; o.baseTex = slot(sg.getDiffuseTexture()); info = sg.getDiffuseTextureInfo() ?? info; o.sgTex = slot(sg.getSpecularGlossinessTexture()); const s = sg.getSpecularFactor(); o.metallic = Math.max(...s) > 0.35 ? 0.8 : 0; o.roughness = 1 - sg.getGlossinessFactor(); }
  const tr = m.getExtension('KHR_materials_transmission'); if (tr) o.transmission = tr.getTransmissionFactor();
  if (info) { o.texCoord = info.getTexCoord(); const x = info.getExtension?.('KHR_texture_transform'); if (x) o.uvTransform = { offset: x.getOffset(), scale: x.getScale(), rotation: x.getRotation() }; }
  return o;
}

export async function loadModel(file) {
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const doc = await io.read(file), root = doc.getRoot(), scene = root.getDefaultScene() || root.listScenes()[0];
  const texIndex = new Map(), images = [];
  for (const t of root.listTextures()) { texIndex.set(t, images.length); images.push({ name: t.getName() || t.getURI() || 'tex' + images.length, mime: t.getMimeType(), data: t.getImage(), size: t.getSize() }); }
  const mats = [null, ...root.listMaterials()], materials = mats.map((m) => describeMaterial(m, texIndex)), matOf = new Map(mats.map((m, i) => [m, i]));

  const jobs = []; let nv = 0, nfMax = 0;
  scene.traverse((n) => { const mesh = n.getMesh(); if (!mesh) return; for (const pr of mesh.listPrimitives()) { const p = pr.getAttribute('POSITION'); if (!p || pr.getMode() < 4) continue; const ic = pr.getIndices()?.getCount() ?? p.getCount(); jobs.push({ n, pr, ic }); nv += p.getCount(); nfMax += pr.getMode() === 4 ? ic / 3 | 0 : Math.max(0, ic - 2); } });
  const pos = new Float64Array(nv * 3), nrm = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), idx = new Uint32Array(nfMax * 3), facePart = new Uint16Array(nfMax), parts = [];
  let v0 = 0, nf = 0;
  for (const { n, pr } of jobs) {
    const P = pr.getAttribute('POSITION'), N = pr.getAttribute('NORMAL'), mat = matOf.get(pr.getMaterial()) ?? 0, T = pr.getAttribute('TEXCOORD_' + materials[mat].texCoord) || pr.getAttribute('TEXCOORD_0');
    const W = n.getWorldMatrix(), skin = n.getSkin(), J = skin && pr.getAttribute('JOINTS_0'), We = skin && pr.getAttribute('WEIGHTS_0');
    let bones = null; if (J && We) { const ib = skin.getInverseBindMatrices(); bones = skin.listJoints().map((j, i) => mul(j.getWorldMatrix(), ib ? ib.getElement(i, []) : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])); }
    const e = [], j4 = [], w4 = [], M = bones ? new Array(16) : W, NM0 = normalMatrix(W), flip = (bones ? det3(bones[0]) : det3(W)) < 0, xf = materials[mat].uvTransform, cr = xf ? Math.cos(xf.rotation) : 1, sr = xf ? Math.sin(xf.rotation) : 0;
    for (let i = 0; i < P.getCount(); i++) {
      let NM = NM0;
      if (bones) { J.getElement(i, j4); We.getElement(i, w4); M.fill(0); let s = 0; for (let k = 0; k < 4; k++) { const w = w4[k]; if (!w) continue; s += w; const b = bones[j4[k]]; for (let q = 0; q < 16; q++) M[q] += b[q] * w; } if (s > 0) for (let q = 0; q < 16; q++) M[q] /= s; NM = normalMatrix(M); }
      P.getElement(i, e); const o = (v0 + i) * 3, [x, y, z] = e;
      pos[o] = M[0] * x + M[4] * y + M[8] * z + M[12]; pos[o + 1] = M[1] * x + M[5] * y + M[9] * z + M[13]; pos[o + 2] = M[2] * x + M[6] * y + M[10] * z + M[14];
      if (N) { N.getElement(i, e); const a = NM[0] * e[0] + NM[3] * e[1] + NM[6] * e[2], b = NM[1] * e[0] + NM[4] * e[1] + NM[7] * e[2], c = NM[2] * e[0] + NM[5] * e[1] + NM[8] * e[2], l = Math.hypot(a, b, c) || 1; nrm[o] = a / l; nrm[o + 1] = b / l; nrm[o + 2] = c / l; }
      if (T) { T.getElement(i, e); let u = e[0], v = e[1]; if (xf) { const su = u * xf.scale[0], sv = v * xf.scale[1]; u = cr * su + sr * sv + xf.offset[0]; v = -sr * su + cr * sv + xf.offset[1]; } uv[(v0 + i) * 2] = u; uv[(v0 + i) * 2 + 1] = v; }
    }
    const I = pr.getIndices(), at = I ? (i) => I.getScalar(i) : (i) => i, ic = I ? I.getCount() : P.getCount(), mode = pr.getMode(), first = nf, id = parts.length;
    const add = (a, b, c) => { if (a === b || b === c || a === c) return; const o = nf * 3; idx[o] = v0 + a; idx[o + 1] = v0 + (flip ? c : b); idx[o + 2] = v0 + (flip ? b : c); facePart[nf++] = id; };
    if (mode === 4) for (let i = 0; i + 2 < ic; i += 3) add(at(i), at(i + 1), at(i + 2));
    else if (mode === 5) for (let i = 0; i + 2 < ic; i++) (i & 1 ? add(at(i + 1), at(i), at(i + 2)) : add(at(i), at(i + 1), at(i + 2)));
    else for (let i = 1; i + 1 < ic; i++) add(at(0), at(i), at(i + 1));
    const path = []; for (let q = n; q && path.length < 5; q = q.getParentNode()) path.unshift(q.getName() || '?');
    parts.push({ id: 'p' + id, node: path.join(' / '), name: n.getName() || '?', mat, first, count: nf - first, hasNormals: !!N, hasUv: !!T, origin: [W[12], W[13], W[14]] });
    v0 += P.getCount();
  }
  for (const { pr } of jobs) for (const x of [pr.getIndices(), ...pr.listAttributes()]) if (x) x.setArray(null); // the decoded buffers are not needed any more
  const soup = { file, pos, nrm, uv, idx: idx.subarray(0, nf * 3), facePart: facePart.subarray(0, nf), parts, materials, images };
  cleanFaces(soup); findComponents(soup); return soup;
}

/** Drops zero-area faces and exact duplicates (many exports contain a second, reversed copy of every face for "double sided" looks). */
function cleanFaces(s) {
  const { pos, idx, facePart, parts } = s, nf = facePart.length, size = modelSize(s), q = 1e5 / size, seen = new Set(), keep = new Uint8Array(nf); s.size = size; let dup = 0, zero = 0;
  const key = (v) => { const o = v * 3; return Math.round(pos[o] * q) * 73856093 ^ Math.round(pos[o + 1] * q) * 19349663 ^ Math.round(pos[o + 2] * q) * 83492791; };
  const eps = (size * 1e-6) ** 2;
  for (let f = 0; f < nf; f++) {
    const a = idx[f * 3] * 3, b = idx[f * 3 + 1] * 3, c = idx[f * 3 + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2], vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; if (nx * nx + ny * ny + nz * nz < eps * eps) { zero++; continue; }
    const k = [key(a / 3), key(b / 3), key(c / 3)].sort((x, y) => x - y), h = `${facePart[f]}:${k[0]},${k[1]},${k[2]}`; if (seen.has(h)) { dup++; continue; } seen.add(h); keep[f] = 1;
  }
  let w = 0; for (let f = 0; f < nf; f++) if (keep[f]) { idx[w * 3] = idx[f * 3]; idx[w * 3 + 1] = idx[f * 3 + 1]; idx[w * 3 + 2] = idx[f * 3 + 2]; facePart[w++] = facePart[f]; }
  s.idx = idx.slice(0, w * 3); s.facePart = facePart.slice(0, w); for (const p of parts) { p.first = -1; p.count = 0; } for (let f = 0; f < w; f++) { const p = parts[s.facePart[f]]; if (p.first < 0) p.first = f; p.count++; }
  s.removed = { zero, dup };
}
export function modelSize(s) { const lo = [1e30, 1e30, 1e30], hi = [-1e30, -1e30, -1e30]; for (let f = 0; f < s.idx.length; f++) { const o = s.idx[f] * 3; for (let k = 0; k < 3; k++) { const v = s.pos[o + k]; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; } } return Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1; }

/** Welds by position: returns Uint32Array(nv) mapping every vertex to a representative. tol is absolute. */
export function weldMap(pos, nv, tol, group = null) {
  const map = new Uint32Array(nv), inv = 1 / tol, bits = Math.max(10, Math.min(23, Math.ceil(Math.log2(nv * 1.5 + 1)))), mask = (1 << bits) - 1, head = new Int32Array(mask + 1).fill(-1), next = new Int32Array(nv).fill(-1); // typed hash chains: 900 k triangle models must fit into little memory
  for (let i = 0; i < nv; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2], cx = Math.floor(x * inv), cy = Math.floor(y * inv), cz = Math.floor(z * inv), g = group ? group[i] : 0, ox = x * inv - cx < 0.5 ? -1 : 1, oy = y * inv - cy < 0.5 ? -1 : 1, oz = z * inv - cz < 0.5 ? -1 : 1; let hit = -1;
    for (let k = 0; k < 8 && hit < 0; k++) for (let j = head[hash(cx + (k & 1 ? ox : 0), cy + (k & 2 ? oy : 0), cz + (k & 4 ? oz : 0), g) & mask]; j >= 0; j = next[j]) { if (group && group[j] !== g) continue; const dx = pos[j * 3] - x, dy = pos[j * 3 + 1] - y, dz = pos[j * 3 + 2] - z; if (dx * dx + dy * dy + dz * dz <= tol * tol) { hit = j; break; } }
    if (hit >= 0) map[i] = hit; else { map[i] = i; const h = hash(cx, cy, cz, g) & mask; next[i] = head[h]; head[h] = i; }
  }
  return map;
}
const hash = (x, y, z, g) => { let h = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791) ^ Math.imul(g, 0x9e3779b1); h ^= h >>> 15; return Math.imul(h, 0x2c1b3c6d) ^ (h >>> 12); };

/** Connected islands inside each part, ordered by triangle count, so ids are stable for a given source file. */
export function findComponents(s) {
  const nv = s.pos.length / 3, nf = s.facePart.length, vp = new Uint16Array(nv); for (let f = 0; f < nf * 3; f++) vp[s.idx[f]] = s.facePart[f / 3 | 0];
  const map = weldMap(s.pos, nv, s.size * 6e-6, vp), par = new Uint32Array(nv); for (let i = 0; i < nv; i++) par[i] = i;
  const find = (a) => { while (par[a] !== a) { par[a] = par[par[a]]; a = par[a]; } return a; };
  for (let f = 0; f < nf; f++) { const a = find(map[s.idx[f * 3]]), b = find(map[s.idx[f * 3 + 1]]); if (a !== b) par[b] = a; const c = find(map[s.idx[f * 3 + 2]]), d = find(a); if (c !== d) par[c] = d; }
  const by = new Map(), P = s.pos;
  for (let f = 0; f < nf; f++) {
    const r = find(map[s.idx[f * 3]]); let c = by.get(r); if (!c) { c = { part: s.facePart[f], list: [], min: [1e30, 1e30, 1e30], max: [-1e30, -1e30, -1e30], area: 0 }; by.set(r, c); } c.list.push(f);
    for (let k = 0; k < 3; k++) { const o = s.idx[f * 3 + k] * 3; for (let a = 0; a < 3; a++) { const v = P[o + a]; if (v < c.min[a]) c.min[a] = v; if (v > c.max[a]) c.max[a] = v; } }
    const a = s.idx[f * 3] * 3, b = s.idx[f * 3 + 1] * 3, d = s.idx[f * 3 + 2] * 3, ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[d] - P[a], vy = P[d + 1] - P[a + 1], vz = P[d + 2] - P[a + 2]; c.area += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
  }
  const comps = [...by.values()]; for (const c of comps) { c.faces = c.list.length; c.centre = c.min.map((v, i) => (v + c.max[i]) / 2); }
  comps.sort((a, b) => a.part - b.part || b.faces - a.faces || a.centre[0] - b.centre[0] || a.centre[2] - b.centre[2] || a.centre[1] - b.centre[1]);
  s.faceComp = new Uint32Array(nf); let last = -1, n = 0; comps.forEach((c, i) => { if (c.part !== last) { last = c.part; n = 0; } c.index = i; c.id = `${s.parts[c.part].id}.${n++}`; for (const f of c.list) s.faceComp[f] = i; }); s.comps = comps; return comps;
}

/** Applies { m:[9 numbers row-major], t:[3] } (any invertible matrix + offset) to positions and normals in place; fixes winding for reflections. */
export function transformSoup(s, m, t) {
  const { pos, nrm, idx } = s, d = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]), k = Math.cbrt(Math.abs(d)) || 1;
  const n = [m[4] * m[8] - m[5] * m[7], m[5] * m[6] - m[3] * m[8], m[3] * m[7] - m[4] * m[6], m[2] * m[7] - m[1] * m[8], m[0] * m[8] - m[2] * m[6], m[1] * m[6] - m[0] * m[7], m[1] * m[5] - m[2] * m[4], m[2] * m[3] - m[0] * m[5], m[0] * m[4] - m[1] * m[3]].map((v) => v / d);
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2], a = nrm[i], b = nrm[i + 1], c = nrm[i + 2];
    pos[i] = m[0] * x + m[1] * y + m[2] * z + t[0]; pos[i + 1] = m[3] * x + m[4] * y + m[5] * z + t[1]; pos[i + 2] = m[6] * x + m[7] * y + m[8] * z + t[2];
    const p = n[0] * a + n[1] * b + n[2] * c, q = n[3] * a + n[4] * b + n[5] * c, r = n[6] * a + n[7] * b + n[8] * c, l = Math.hypot(p, q, r) || 1; nrm[i] = p / l; nrm[i + 1] = q / l; nrm[i + 2] = r / l;
  }
  if (d < 0) for (let f = 0; f < idx.length; f += 3) { const q = idx[f + 1]; idx[f + 1] = idx[f + 2]; idx[f + 2] = q; }
  s.size *= k; measureComps(s, k * k); return s;
}
/** Refreshes the boxes of all components (after anything moved). */
export function measureComps(s, areaScale = 1) {
  const { pos, idx } = s;
  for (const c of s.comps) { const lo = [1e30, 1e30, 1e30], hi = [-1e30, -1e30, -1e30]; for (const f of c.list) for (let q = 0; q < 3; q++) { const o = idx[f * 3 + q] * 3; for (let a = 0; a < 3; a++) { if (pos[o + a] < lo[a]) lo[a] = pos[o + a]; if (pos[o + a] > hi[a]) hi[a] = pos[o + a]; } } c.min = lo; c.max = hi; c.centre = lo.map((v, a) => (v + hi[a]) / 2); c.area *= areaScale; }
}
