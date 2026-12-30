// node tools/cars/inspect.mjs <uid-prefix | path.glb> [--full]   - prints a compact structural report of a model.
import { NodeIO, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { readdirSync, existsSync } from 'node:fs';
let p = process.argv[2]; const full = process.argv.includes('--full');
if (!existsSync(p)) { const d = readdirSync('assets-src/cars/raw').find((x) => x.startsWith(p)); p = `assets-src/cars/raw/${d}/model.glb`; }
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(p); const root = doc.getRoot(); const scene = root.getDefaultScene() || root.listScenes()[0];
const f = (n) => (Math.abs(n) < 10 ? n.toFixed(2) : n.toFixed(0)); const b = getBounds(scene); let total = 0;
console.log(p, '\nscene size', b.max.map((v, i) => f(v - b.min[i])).join(' x '), 'min', b.min.map(f).join(','), 'max', b.max.map(f).join(','));
const hex = (c) => '#' + c.slice(0, 3).map((v) => Math.round(Math.pow(Math.max(0, Math.min(1, v)), 1 / 2.2) * 255).toString(16).padStart(2, '0')).join('');
const triOf = new Map(); const rows = [];
scene.traverse((n) => { const m = n.getMesh(); if (!m) return; const nb = getBounds(n); const w = n.getWorldMatrix(); const det = w[0] * (w[5] * w[10] - w[6] * w[9]) - w[1] * (w[4] * w[10] - w[6] * w[8]) + w[2] * (w[4] * w[9] - w[5] * w[8]);
  for (const pr of m.listPrimitives()) { const t = (pr.getIndices()?.getCount() ?? pr.getAttribute('POSITION').getCount()) / 3; total += t; const mat = pr.getMaterial(); triOf.set(mat, (triOf.get(mat) || 0) + t);
    let par = n.getParentNode(); const path = [n.getName()]; for (let i = 0; i < 2 && par; i++, par = par.getParentNode()) path.unshift(par.getName());
    rows.push(`${String(t | 0).padStart(7)}  ${(mat?.getName() || '-').slice(0, 26).padEnd(26)}  c(${nb.min.map((v, i) => f((v + nb.max[i]) / 2)).join(',')}) s(${nb.max.map((v, i) => f(v - nb.min[i])).join(',')})${det < 0 ? ' MIRRORED' : ''}  ${path.join(' / ').slice(-80)}`); } });
console.log('total tris', total | 0, '| meshes', rows.length, '| materials', root.listMaterials().length, '| textures', root.listTextures().map((t) => `${t.getName() || t.getURI() || 'tex'}:${(t.getSize() || []).join('x')}`).join(' ').slice(0, 600));
console.log('\nMATERIALS (tris, name, colour, metal, rough, alpha, emissive, maps)');
for (const m of root.listMaterials().sort((x, y) => (triOf.get(y) || 0) - (triOf.get(x) || 0))) console.log(String((triOf.get(m) || 0) | 0).padStart(7), (m.getName() || '-').slice(0, 30).padEnd(30), hex(m.getBaseColorFactor()), 'M' + m.getMetallicFactor().toFixed(2), 'R' + m.getRoughnessFactor().toFixed(2), m.getAlphaMode() + (m.getBaseColorFactor()[3] < 1 ? m.getBaseColorFactor()[3].toFixed(2) : ''), hex(m.getEmissiveFactor()), [m.getBaseColorTexture() && 'base', m.getNormalTexture() && 'nrm', m.getMetallicRoughnessTexture() && 'mr', m.getOcclusionTexture() && 'ao', m.getEmissiveTexture() && 'emi'].filter(Boolean).join('+'), m.listExtensions().map((e) => e.extensionName.replace('KHR_materials_', '')).join(','));
console.log('\nMESH NODES (tris, material, centre, size, path)'); rows.sort((x, y) => parseInt(y) - parseInt(x)); console.log(rows.slice(0, full ? 400 : 44).join('\n')); if (!full && rows.length > 44) console.log('...', rows.length - 44, 'more (--full)');
