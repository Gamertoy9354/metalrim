// Everyday cars for the traffic, made from real models:  node tools/cars/traffic.mjs [--build [ids]]
//   --build   run the car pipeline (fast setting) for the t-* configs first: raw model -> assets-src/cars/traffic/<id>.glb
// Then every car is cut down to two light levels in the vertex format of src/traffic and packed into public/assets/cars/traffic.bin.
// File: gzip of  u32 length of the JSON, JSON (padded to 4), then per car and level: positions f32, normals i8x4, data u8x4, indices u16.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { MeshoptSimplifier } from 'meshoptimizer';
import { findSource } from './lib/load.mjs';
import { readCar } from './lib/glb.mjs';

const DIR = 'assets-src/cars/traffic', args = process.argv.slice(2), build = args.includes('--build'), only = args.filter((a) => !a.startsWith('--'));
const ids = readdirSync('tools/cars/configs').filter((f) => f.startsWith('t-')).map((f) => f.slice(0, -5)); mkdirSync(DIR, { recursive: true });
if (build) { for (const id of only.length ? only : ids) { const t = Date.now(), r = spawnSync(process.execPath, ['tools/cars/build.mjs', id, '--fast', '--out', DIR], { encoding: 'utf8', timeout: 240000 }); console.log(id, r.status === 0 ? 'built' : 'FAILED ' + (r.stderr || r.stdout).slice(-300), Math.round((Date.now() - t) / 1000) + ' s'); } if (args.includes('--no-pack')) process.exit(0); }

// slot numbers of src/vehicles/visual/geometry.ts; +32 tells the shader that the panel gaps are modelled
const SLOT = { paint: 32, paint2: 33, trim: 2, chrome: 3, metal: 4, carbon: 2, under: 6, lampHead: 8, lampTail: 9, lampInd: 10, lampRev: 8, plate: 12, tex: 2, wheelRim: 14, wheelTyre: 15, glass: 20, lens: 8, interior: -1, wheelDisc: -1, wheelCaliper: -1 };
await MeshoptSimplifier.ready;
function level(car, target, sign) {
  const { pos, nrm, ao, idx, faceInfo, side } = car, nv = pos.length / 3, slot = new Uint8Array(nv), wheel = new Uint8Array(nv), keep = [], rearAxle = (side.wheels[0][2] + side.wheels[2][2]) / 2;
  for (let f = 0; f < idx.length / 3; f++) { const name = faceInfo.slot[f].replace(/^(wheel[A-Z][a-z]+)R$/, '$1'); let s = SLOT[name] ?? 2; if (s < 0) continue; const v = [idx[f * 3], idx[f * 3 + 1], idx[f * 3 + 2]], z = pos[v[0] * 3 + 2]; if (name === 'lens' && z < 0) s = 9; for (const q of v) { slot[q] = s; wheel[q] = name.startsWith('wheel') ? (z > rearAxle ? 1 : 2) : 0; } keep.push(...v); }
  let ix = new Uint32Array(keep); const attr = new Float32Array(nv * 4); for (let v = 0; v < nv; v++) { attr.set(nrm.subarray(v * 3, v * 3 + 3), v * 4); attr[v * 4 + 3] = slot[v]; }
  let err = 0; if (ix.length / 3 > target) { for (const [E, flags] of [[0.02, ['Prune']], [0.05, ['Prune', 'Permissive']], [0.2, ['Prune', 'Permissive']]]) { const [r, e] = MeshoptSimplifier.simplifyWithAttributes(ix, pos, 3, attr, 4, [0.12, 0.12, 0.12, 1], null, target * 3, E, flags); ix = r; err = e; if (ix.length / 3 <= target * 1.1) break; } }
  // the reduction may take a corner from the neighbouring material: the material of a face is what most of its corners say, corners are split by it
  const map = new Map(), P = [], N = [], D = [], I = []; for (let f = 0; f < ix.length; f += 3) {
    const v = [ix[f], ix[f + 1], ix[f + 2]], own = slot[v[0]] === slot[v[1]] || slot[v[0]] === slot[v[2]] ? v[0] : slot[v[1]] === slot[v[2]] ? v[1] : v[0], S = slot[own], W = wheel[own];
    const e = [0, 1, 2].map((k) => pos[v[1] * 3 + k] - pos[v[0] * 3 + k]), g = [0, 1, 2].map((k) => pos[v[2] * 3 + k] - pos[v[0] * 3 + k]), G = [e[1] * g[2] - e[2] * g[1], e[2] * g[0] - e[0] * g[2], e[0] * g[1] - e[1] * g[0]], gl = Math.hypot(...G); if (gl < 1e-9) continue;
    for (const q of v) { const n0 = [nrm[q * 3], nrm[q * 3 + 1], nrm[q * 3 + 2]], l = Math.hypot(...n0) || 1, away = (n0[0] * G[0] + n0[1] * G[1] + n0[2] * G[2]) / (gl * l) < 0.2, m = away ? G.map((x) => x / gl) : n0.map((x) => x / l), key = q + ':' + S + ':' + W + (away ? ':' + f : ''); // a corner normal that turned away from its face takes the face's
      let n = map.get(key); if (n === undefined) { n = map.size; map.set(key, n); P.push(pos[q * 3], pos[q * 3 + 1], pos[q * 3 + 2]); N.push(...m.map((x) => Math.round(x * 127)), 0); D.push(S, 0, Math.round(ao[q] * 255), W); } I.push(n); }
  }
  if (sign) { let y = 0; for (let v = 0; v < nv; v++) if (Math.abs(pos[v * 3]) < 0.25 && Math.abs(pos[v * 3 + 2] + 0.1) < 0.35) y = Math.max(y, pos[v * 3 + 1]); // the lit roof sign of a taxi
    for (const [a, q] of [[0, 1], [0, -1], [1, 1], [2, 1], [2, -1]]) { const e = [0.3, 0.075, 0.09], b = (a + 1) % 3, c = (a + 2) % 3, o = P.length / 3; for (const [u, w] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const p = [0, y + 0.07, -0.1]; p[a] += q * e[a]; p[b] += u * e[b]; p[c] += w * e[c]; P.push(...p); const n = [0, 0, 0, 0]; n[a] = q * 127; N.push(...n); D.push(22, 0, 255, 0); } I.push(...(q > 0 ? [o, o + 1, o + 2, o, o + 2, o + 3] : [o, o + 2, o + 1, o, o + 3, o + 2])); } }
  if (P.length / 3 > 65535) throw new Error('too many vertices'); if (I.length % 2) I.push(0, 0, 0); return { P, N, D, I, err };
}
const cars = [], blobs = [], credits = []; let at = 0; const put = (typed) => { const b = Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength), o = at; blobs.push(b); at += b.length; if (at % 4) { const p = 4 - at % 4; blobs.push(Buffer.alloc(p)); at += p; } return o; };
for (const [id, as] of ids.flatMap((id) => (id === 't-taxi' ? [[id, 'taxi'], [id, 'sedan']] : [[id, id === 't-civic' ? 'hatch' : id.slice(2)]]))) {
  const file = `${DIR}/${id}.glb`; if (!existsSync(file)) { console.log(id, 'not built yet'); continue; }
  const car = await readCar(file, 1), s = car.side, lods = [level(car, 3200, as === 'taxi'), level(car, 700, as === 'taxi')].map((l) => ({ v: l.P.length / 3, i: l.I.length, pos: put(new Float32Array(l.P)), nrm: put(new Int8Array(l.N)), dat: put(new Uint8Array(l.D)), idx: put(new Uint16Array(l.I)), err: l.err }));
  const h = s.head[0], t = s.tail[0], b = s.bounds; cars.push({ id: as, half: [Math.max(b.max[0], -b.min[0]), (b.max[1] - b.min[1]) / 2, (b.max[2] - b.min[2]) / 2], wheel: [s.wheels[0][2], s.wheels[2][2], s.wheel.radiusF], head: [Math.abs(h[0]), h[1], b.max[2]], tail: [Math.abs(t[0]), t[1], b.min[2]], lods });
  const { info } = findSource(JSON.parse(readFileSync(`tools/cars/configs/${id}.json`)).source); if (!credits.some((c) => c.used_for === id)) credits.push({ used_for: id, title: info.name, author: info.author, license: info.license, url: info.url ?? info.viewerUrl }); console.log(as, lods.map((l) => `${l.i / 3} tris, ${l.v} verts, err ${l.err.toFixed(3)}`).join('  |  '), 'size', b.max.map((v, i) => (v - b.min[i]).toFixed(2)).join(' x '));
}
let json = Buffer.from(JSON.stringify(cars)); while (json.length % 4) json = Buffer.concat([json, Buffer.from(' ')]); const head = Buffer.alloc(4); head.writeUInt32LE(json.length); const out = gzipSync(Buffer.concat([head, json, ...blobs]), { level: 9 });
writeFileSync('public/assets/cars/traffic.bin', out); mkdirSync('docs/credits', { recursive: true }); writeFileSync('docs/credits/traffic.json', JSON.stringify(credits, null, 1) + '\n'); console.log(`traffic.bin ${cars.length} cars, ${(out.length / 1e6).toFixed(2)} MB`);
