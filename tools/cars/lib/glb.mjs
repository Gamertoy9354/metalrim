// Writes and reads the processed "MRCar v1" GLB. Own writer instead of a library, because precision matters on car paint:
//   POSITION  float32 metres, meshopt exponential filter with 17 bit fixed point (0.03 mm) - so nodes need no dequantisation transform
//   NORMAL    int16 octahedral filter, 14 bit (LOD0) / 12 bit      COLOR_0  uint8 x4 grey ambient occlusion      TEXCOORD_0  uint16 normalised
// Every LOD shares one buffer view per attribute; compression is EXT_meshopt_compression, quantisation is KHR_mesh_quantization.
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { readFileSync, writeFileSync } from 'node:fs';
import { SLOT_COLOURS, hexToLinear } from './format.mjs';

const pad4 = (n) => (n + 3) & ~3;

/**
 * lods: [{ name:'LOD0', nodes:[{ name:'paint@hood', slot:'paint', pos:Float32Array, nrm:Float32Array, ao:Float32Array(0..1), uv:Float32Array|null, idx:Uint32Array }] }]
 * atlas: { data:Uint8Array, mime, alpha } | null (base colour for slot "tex")
 */
export async function writeCar(file, { lods, atlas = null, extras = {} }) {
  await MeshoptEncoder.ready; const json = { asset: { version: '2.0', generator: 'METALRIM tools/cars/build.mjs' }, extensionsUsed: ['EXT_meshopt_compression', 'KHR_mesh_quantization'], extensionsRequired: ['EXT_meshopt_compression', 'KHR_mesh_quantization'], scene: 0, scenes: [{ name: 'car', nodes: [], extras }], nodes: [], meshes: [], materials: [], accessors: [], bufferViews: [], buffers: [{ byteLength: 0 }, { byteLength: 0, extensions: { EXT_meshopt_compression: { fallback: true } } }] };
  const chunks = []; let size = 0, raw = 0; const put = (u8) => { const o = size; chunks.push(u8); size += u8.length; const p = pad4(size) - size; if (p) { chunks.push(new Uint8Array(p)); size += p; } return o; };
  const view = (data, count, stride, mode, filter, target) => { const u8 = new Uint8Array(data.buffer, data.byteOffset, data.byteLength), enc = MeshoptEncoder.encodeGltfBuffer(u8, count, stride, mode); const o = put(enc), v = { buffer: 1, byteOffset: raw, byteLength: count * stride, target, extensions: { EXT_meshopt_compression: { buffer: 0, byteOffset: o, byteLength: enc.length, byteStride: stride, count, mode, ...(filter ? { filter } : {}) } } }; if (mode === 'ATTRIBUTES') v.byteStride = stride; raw += pad4(count * stride); json.bufferViews.push(v); return json.bufferViews.length - 1; };
  const mats = new Map(), material = (slot) => { if (mats.has(slot)) return mats.get(slot); const c = hexToLinear(SLOT_COLOURS[slot] ?? '#888888').map((v) => +v.toFixed(3)), m = { name: slot, pbrMetallicRoughness: { baseColorFactor: [...c, slot === 'glass' || slot === 'lens' ? 0.35 : 1], metallicFactor: /chrome|metal|Rim|Disc/.test(slot) ? 0.9 : 0, roughnessFactor: /under|trim|interior|Tyre/.test(slot) ? 0.8 : 0.3 } }; if (slot === 'glass' || slot === 'lens') m.alphaMode = 'BLEND'; if (slot === 'tex' && atlas) { m.pbrMetallicRoughness.baseColorFactor = [1, 1, 1, 1]; m.pbrMetallicRoughness.baseColorTexture = { index: 0 }; m.pbrMetallicRoughness.roughnessFactor = 0.6; if (atlas.alpha) { m.alphaMode = 'MASK'; m.alphaCutoff = 0.5; } } json.materials.push(m); mats.set(slot, json.materials.length - 1); return json.materials.length - 1; };
  lods.forEach((lod, li) => {
    const nodes = lod.nodes.filter((n) => n.idx.length).map((n) => optimise(n)), nv = nodes.reduce((t, n) => t + n.pos.length / 3, 0), nt = nodes.reduce((t, n) => t + (n.uv ? n.pos.length / 3 : 0), 0), wide = nodes.some((n) => n.pos.length / 3 > 65535), ni = nodes.reduce((t, n) => t + n.idx.length, 0);
    const P = new Float32Array(nv * 3), N4 = new Float32Array(nv * 4), C = new Uint8Array(nv * 4), U = new Uint16Array(nt * 2), I = wide ? new Uint32Array(ni) : new Uint16Array(ni); let v = 0, u = 0, i = 0;
    for (const n of nodes) { const c = n.pos.length / 3; n.v = v; n.u = u; n.i = i; P.set(n.pos, v * 3); for (let k = 0; k < c; k++) { N4[(v + k) * 4] = n.nrm[k * 3]; N4[(v + k) * 4 + 1] = n.nrm[k * 3 + 1]; N4[(v + k) * 4 + 2] = n.nrm[k * 3 + 2]; const a = Math.round(Math.max(0, Math.min(1, n.ao ? n.ao[k] : 1)) * 255); C[(v + k) * 4] = C[(v + k) * 4 + 1] = C[(v + k) * 4 + 2] = a; C[(v + k) * 4 + 3] = 255; } if (n.uv) { for (let k = 0; k < c * 2; k++) U[u * 2 + k] = Math.round(Math.max(0, Math.min(1, n.uv[k])) * 65535); u += c; } I.set(n.idx, i); v += c; i += n.idx.length; }
    const vp = view(MeshoptEncoder.encodeFilterExp(P, nv, 12, 17, 'SharedComponent'), nv, 12, 'ATTRIBUTES', 'EXPONENTIAL', 34962), vn = view(MeshoptEncoder.encodeFilterOct(N4, nv, 8, li === 0 ? 14 : 12), nv, 8, 'ATTRIBUTES', 'OCTAHEDRAL', 34962), vc = view(C, nv, 4, 'ATTRIBUTES', null, 34962), vu = nt ? view(U, nt, 4, 'ATTRIBUTES', null, 34962) : -1, is = wide ? 4 : 2, vi = view(I, ni, is, 'TRIANGLES', null, 34963);
    const root = { name: lod.name, children: [] }; json.nodes.push(root); json.scenes[0].nodes.push(json.nodes.length - 1); const acc = (o) => { json.accessors.push(o); return json.accessors.length - 1; };
    for (const n of nodes) {
      const c = n.pos.length / 3, min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9]; for (let k = 0; k < c; k++) for (let a = 0; a < 3; a++) { const x = n.pos[k * 3 + a]; if (x < min[a]) min[a] = x; if (x > max[a]) max[a] = x; }
      const at = { POSITION: acc({ bufferView: vp, byteOffset: n.v * 12, componentType: 5126, count: c, type: 'VEC3', min: min.map(Math.fround), max: max.map(Math.fround) }), NORMAL: acc({ bufferView: vn, byteOffset: n.v * 8, componentType: 5122, normalized: true, count: c, type: 'VEC3' }), COLOR_0: acc({ bufferView: vc, byteOffset: n.v * 4, componentType: 5121, normalized: true, count: c, type: 'VEC4' }) };
      if (n.uv) at.TEXCOORD_0 = acc({ bufferView: vu, byteOffset: n.u * 4, componentType: 5123, normalized: true, count: c, type: 'VEC2' });
      json.meshes.push({ name: n.name, primitives: [{ attributes: at, indices: acc({ bufferView: vi, byteOffset: n.i * is, componentType: wide ? 5125 : 5123, count: n.idx.length, type: 'SCALAR' }), material: material(n.slot) }] }); json.nodes.push({ name: n.name, mesh: json.meshes.length - 1, extras: { slot: n.name.split('@')[0], panel: n.name.split('@')[1] ?? '' } }); root.children.push(json.nodes.length - 1);
    }
  });
  if (atlas) { const o = put(atlas.data); json.bufferViews.push({ buffer: 0, byteOffset: o, byteLength: atlas.data.length }); json.images = [{ name: 'atlas', mimeType: atlas.mime, bufferView: json.bufferViews.length - 1 }]; json.samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }]; if (atlas.mime === 'image/webp') { json.textures = [{ sampler: 0, extensions: { EXT_texture_webp: { source: 0 } } }]; json.extensionsUsed.push('EXT_texture_webp'); json.extensionsRequired.push('EXT_texture_webp'); } else json.textures = [{ sampler: 0, source: 0 }]; }
  json.buffers[0].byteLength = size; json.buffers[1].byteLength = raw; let js = Buffer.from(JSON.stringify(json)); if (js.length % 4) js = Buffer.concat([js, Buffer.alloc(4 - js.length % 4, 32)]);
  const bin = Buffer.concat(chunks), head = Buffer.alloc(20), bh = Buffer.alloc(8); head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + js.length + 8 + bin.length, 8); head.writeUInt32LE(js.length, 12); head.writeUInt32LE(0x4e4f534a, 16); bh.writeUInt32LE(bin.length, 0); bh.writeUInt32LE(0x004e4942, 4);
  const all = Buffer.concat([head, js, bh, bin]); writeFileSync(file, all); return { bytes: all.length, jsonBytes: js.length };
}

/** Vertex cache + fetch order (also compresses best). */
function optimise(n) {
  const [remap, count] = MeshoptEncoder.reorderMesh(n.idx.slice(), true, true), idx = new Uint32Array(n.idx.length); for (let i = 0; i < idx.length; i++) idx[i] = remap[n.idx[i]];
  const move = (a, w) => { if (!a) return null; const o = new Float32Array(count * w); for (let v = 0; v < remap.length; v++) { const t = remap[v]; if (t === 0xffffffff) continue; for (let k = 0; k < w; k++) o[t * w + k] = a[v * w + k]; } return o; };
  return { ...n, idx, pos: move(n.pos, 3), nrm: move(n.nrm, 3), ao: move(n.ao, 1), uv: move(n.uv, 2) };
}

/** Raw access: { json, nodes(lodName) -> [{ name, pos, nrm, ao, uv, idx }] }. Used by validate and look. */
export async function openCar(file) {
  await MeshoptDecoder.ready; const b = readFileSync(file); if (b.readUInt32LE(0) !== 0x46546c67) throw new Error('Not a GLB: ' + file); const jl = b.readUInt32LE(12), json = JSON.parse(b.subarray(20, 20 + jl).toString()), bin = b.subarray(20 + jl + 8), cache = new Map();
  const view = (i) => { if (cache.has(i)) return cache.get(i); const v = json.bufferViews[i], e = v.extensions?.EXT_meshopt_compression; let out; if (e) { out = new Uint8Array(e.count * e.byteStride); MeshoptDecoder.decodeGltfBuffer(out, e.count, e.byteStride, new Uint8Array(bin.buffer, bin.byteOffset + (e.byteOffset ?? 0), e.byteLength), e.mode, e.filter); } else out = new Uint8Array(bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength)); cache.set(i, out); return out; };
  const get = (i) => { const a = json.accessors[i], u = view(a.bufferView), v = json.bufferViews[a.bufferView], w = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type], bytes = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }[a.componentType], stride = v.byteStride ?? w * bytes, d = new DataView(u.buffer, u.byteOffset + (a.byteOffset ?? 0)), k = a.normalized ? { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 }[a.componentType] : 1, o = a.type === 'SCALAR' ? new Uint32Array(a.count) : new Float32Array(a.count * w), rd = { 5120: (p) => d.getInt8(p), 5121: (p) => d.getUint8(p), 5122: (p) => d.getInt16(p, true), 5123: (p) => d.getUint16(p, true), 5125: (p) => d.getUint32(p, true), 5126: (p) => d.getFloat32(p, true) }[a.componentType]; for (let n = 0; n < a.count; n++) for (let c = 0; c < w; c++) o[n * w + c] = rd(n * stride + c * bytes) / k; return o; };
  const lods = json.scenes[json.scene ?? 0].nodes.map((i) => json.nodes[i]);
  return { json, bytes: b.length, lods: lods.map((r) => r.name), nodes: (name) => { const r = lods.find((l) => l.name === name); if (!r) return null; return (r.children ?? []).map((i) => { const n = json.nodes[i], p = json.meshes[n.mesh].primitives[0], c = get(p.attributes.COLOR_0), ao = new Float32Array(c.length / 4); for (let k = 0; k < ao.length; k++) ao[k] = c[k * 4]; return { name: n.name, node: n, prims: json.meshes[n.mesh].primitives.length, pos: get(p.attributes.POSITION), nrm: get(p.attributes.NORMAL), ao, uv: p.attributes.TEXCOORD_0 !== undefined ? get(p.attributes.TEXCOORD_0) : null, idx: get(p.indices) }; }); } };
}

/** Flat view of one LOD for the software renderer, wheels placed on all four hubs. */
export async function readCar(file, lod = 0, { wheels = true } = {}) {
  const car = await openCar(file), side = JSON.parse(readFileSync(file.replace(/\.glb$/, '.json'), 'utf8')), list = []; const nodes = car.nodes('LOD' + lod);
  for (const n of nodes) {
    if (!n.name.startsWith('wheel')) { list.push({ n, at: null }); continue; } if (!wheels) { list.push({ n, at: [0, 0, 0], k: [1, 1, 1] }); continue; }
    const rear = n.name.endsWith('R'), hasRear = nodes.some((q) => q.name === n.name + 'R'); side.wheels.forEach((h, i) => { if (rear ? i < 2 : i >= 2 && hasRear) return; const s = i % 2 ? -1 : 1, kr = i >= 2 && !rear ? side.wheel.radiusR / side.wheel.radiusF : 1, kw = i >= 2 && !rear ? side.wheel.widthR / side.wheel.widthF : 1; list.push({ n, at: h, k: [s * kw, kr, kr] }); });
  }
  const nv = list.reduce((t, l) => t + l.n.pos.length / 3, 0), ni = list.reduce((t, l) => t + l.n.idx.length, 0), pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3), ao = new Float32Array(nv), uv = new Float32Array(nv * 2), idx = new Uint32Array(ni), nf = ni / 3, info = { slot: new Array(nf), panel: new Array(nf), comp: new Uint32Array(nf) }; let v = 0, i = 0, ci = 0;
  for (const { n, at, k } of list) { const c = n.pos.length / 3, [slot, panel = ''] = n.name.split('@'); for (let q = 0; q < c; q++) for (let a = 0; a < 3; a++) { pos[(v + q) * 3 + a] = at ? n.pos[q * 3 + a] * k[a] + at[a] : n.pos[q * 3 + a]; nrm[(v + q) * 3 + a] = n.nrm[q * 3 + a] * (at ? Math.sign(k[a]) : 1); } ao.set(n.ao, v); if (n.uv) uv.set(n.uv, v * 2); const mir = at && k[0] < 0; for (let q = 0; q < n.idx.length; q += 3) { idx[i + q] = v + n.idx[q]; idx[i + q + 1] = v + n.idx[q + (mir ? 2 : 1)]; idx[i + q + 2] = v + n.idx[q + (mir ? 1 : 2)]; const f = (i + q) / 3; info.slot[f] = slot; info.panel[f] = panel; info.comp[f] = ci; } v += c; i += n.idx.length; ci++; }
  const min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9]; for (let q = 0; q < pos.length; q++) { min[q % 3] = Math.min(min[q % 3], pos[q]); max[q % 3] = Math.max(max[q % 3], pos[q]); } return { pos, nrm, ao, uv, idx, faceInfo: info, min, max, side, car };
}
