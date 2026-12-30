// node tools/cars/build.mjs <id> [--fast] [--out dir] [--sheet]   - raw model + tools/cars/configs/<id>.json -> public/assets/cars/<id>.glb + .json
//   --fast   quarter AO quality (for quick checks of rules and panels)      --sheet   also write shots/cars/<id>-build.jpg (software contact sheet: paint, zebra, slots, panels, LODs)
//   --raw    leave normals and tessellation of the source alone (to see what the surface repair changes)
// The guide with every config key is docs/modules/car-pipeline.md.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { MeshoptSimplifier } from 'meshoptimizer';
import { CONFIGS, ROOT, findSource, loadModel, measureComps } from './lib/load.mjs';
import { applyFrame, straightenWheels } from './lib/frame.mjs';
import { Textures, applyRules, makeNear, matchAny, sampleColours } from './lib/rules.mjs';
import { Mesh, SLOT_NAMES, buildNormals, meshFromSoup, orient, slotId } from './lib/mesh.mjs';
import { BVH } from './lib/bvh.mjs';
import { segmentPanels } from './lib/panels.mjs';
import { centreWheel, classifyWheel, farShade, farWells, farWheel, makeBrakes, wheelMembers } from './lib/wheels.mjs';
import { Probe, makeSidecar, measureArch, panelBounds, round3 } from './lib/sidecar.mjs';
import { buildCabin, buildPlates, buildStructure, keepOffWheels, measureCabin } from './lib/structure.mjs';
import { bakeAO } from './lib/ao.mjs';
import { joinV, reduce, faceForward, regroup, toNodes, toVertices, withIdx } from './lib/lod.mjs';
import { fitNormals, refine, thin } from './lib/surface.mjs';
import { buildAtlas } from './lib/atlas.mjs';
import { writeCar } from './lib/glb.mjs';
import { BUDGET, LIMIT, PANELS } from './lib/format.mjs';

const args = process.argv.slice(2), id = args.find((a) => !a.startsWith('--')), flag = (k) => args.includes('--' + k), opt = (k, d) => { const i = args.indexOf('--' + k); return i < 0 ? d : args[i + 1]; };
if (!id) { console.log('usage: node tools/cars/build.mjs <id> [--fast] [--out dir] [--sheet]'); process.exit(1); }
const cfgFile = resolve(CONFIGS, id + '.json'); if (!existsSync(cfgFile)) { console.error(`No config ${cfgFile}. Start with: node tools/cars/draft.mjs ${id} --source <uid> --wheelbase <m>`); process.exit(1); }
const cfg = JSON.parse(readFileSync(cfgFile, 'utf8')), T0 = performance.now(); let t1 = T0; const timing = []; const step = (n) => { const t = performance.now(); timing.push(`${n} ${((t - t1) / 1000).toFixed(1)}`); t1 = t; }; const say = (...a) => console.log(...a), warn = (m) => { warnings.push(m); }, warnings = [];
await MeshoptSimplifier.ready;

/* 1. source -> car space ------------------------------------------------------------------------------------------- */
const { file, info } = findSource(cfg.source), s = await loadModel(file), rep = {}; if (s.removed.dup > s.facePart.length * 0.05) say(`  ${s.removed.dup} duplicate faces removed`);
const { hubs, scale } = applyFrame(s, cfg.frame); applyMoves(s, cfg.moves ?? []); { const t = cfg.wheels?.straighten === false ? [] : straightenWheels(s, hubs); if (t.some((v) => v > 0)) say(`  steered or cambered wheels straightened by ${t.map((v) => v.toFixed(1)).join(' / ')} degrees (FL FR RL RR)`); } step('load');

/* 2. rules, wheels -------------------------------------------------------------------------------------------------- */
const tex = new Textures(s); await sampleColours(s, tex); const rules = cfg.rules ?? [], res = applyRules(s, rules, makeNear(s));
res.hits.forEach((n, i) => { if (n === 0) warn(`rule ${i} matches nothing: ${JSON.stringify(rules[i])}`); });
const wc = cfg.wheels ?? {}, member = wheelMembers(s, hubs, wc), drop = (f) => res.drop[f] === 1, wheelSlot = (x) => typeof x === 'string' && x.startsWith('wheel');
s.comps.forEach((c, i) => { const r = res.slot[c.list[0]]; if (member[i] >= 0 && r && !wheelSlot(r) && matchAny(wc.notWheel, c, s)) member[i] = -1; if (member[i] < 0 && wheelSlot(r)) { let b = 0, bd = 9; hubs.forEach((h, k) => { const d = Math.hypot(...h.c.map((v, a) => v - c.centre[a])); if (d < bd) { bd = d; b = k; } }); member[i] = b; } });
const unassigned = new Map(); for (let f = 0; f < s.facePart.length; f++) if (!res.slot[f] && !drop(f) && member[s.faceComp[f]] < 0) { const n = s.materials[s.parts[s.facePart[f]].mat].name; unassigned.set(n, (unassigned.get(n) || 0) + 1); res.slot[f] = 'trim'; } for (const [n, c] of unassigned) warn(`${c} faces of material "${n}" have no slot (treated as trim)`);
let body = meshFromSoup(s, (f) => !drop(f) && member[s.faceComp[f]] < 0, (f) => (wheelSlot(res.slot[f]) ? 'trim' : res.slot[f]), (f) => res.panel[f], { crease: (f) => { const n = res.normals[f]; return n === undefined ? (cfg.normals === 'keep' ? -2 : typeof cfg.normals === 'number' ? cfg.normals : -1) : n === 'keep' ? -2 : n === 'flat' ? 0 : n === 'smooth' ? 180 : n; }, protect: (f) => res.protect[f] });
const wheelSrc = pickWheel(); step('rules');

/* 3. surface repair ------------------------------------------------------------------------------------------------- */
{ const occl = Mesh.merge([body, ...wheelSrc.all]); const flips = new Set(); for (let f = 0; f < s.facePart.length; f++) if (res.flip[f]) flips.add(s.faceComp[f]); orient(body, new BVH(occl.pts, occl.tri), rep, flips.size ? (f) => flips.has(body.comp[f]) : null, !!cfg.surface?.trust); }
buildNormals(body, cfg.crease ?? 38, rep); const sourceTris = body.n, TEX = slotId('tex'), work = cfg.workTris ?? 150000;
if (body.n > work) { body = thin(body, (f) => body.slot[f] !== TEX, { error: 4e-5, target: work }); say(`  heavy source thinned: ${sourceTris} -> ${body.n} triangles`); } step('normals');

/* 4. panels ---------------------------------------------------------------------------------------------------------- */
const panelRep = segmentPanels(body, cfg.panels ?? [], say); if (!flag('raw')) { const n0 = body.n; body = thin(body, (f) => body.slot[f] !== TEX, { error: 4e-5 }); if (body.n < n0 * 0.97) say(`  thinned without visible loss: ${n0} -> ${body.n} triangles`); } const pb = {}; for (const p of PANELS.slice(1)) { const b = panelBounds(body, p); if (b) pb[p] = b; } step('panels');

/* 5. everything the source does not have -------------------------------------------------------------------------------- */
const wheel = wheelSrc.info, C = measureCabin(body, hubs, cfg.cabin), sc = cfg.structure ?? {}, extra = []; let area = 0; { const { A } = body.faceGeo(), i = slotId('interior'); for (let f = 0; f < body.n; f++) if (body.slot[f] === i) area += A[f]; }
if (sc.interior === true || (sc.interior ?? 'auto') === 'auto' && area < 1.5) { const cab = buildCabin(body, C, { mid: (sc.at ?? 'front') !== 'front', hasDoors: !!(pb.doorL && pb.doorR), cage: !!sc.cage, seats: sc.seats ?? 2 }).meshes; cab.forEach((m) => keepOffWheels(m, hubs, wheel)); extra.push(...cab); say(`  interior generated (source has ${area.toFixed(1)} m2)`); }
if (sc.bays !== false) { const st = buildStructure(body, hubs, wheel, C, { at: 'front', ...sc }, pb); extra.push(...st.meshes); st.notes.forEach((n) => say('  ' + n)); }
const pl = buildPlates(body, cfg.plates ?? {}, pb); if (pl.mesh) extra.push(pl.mesh); pl.notes.forEach(warn); const extraTris = extra.reduce((t, m) => t + m.n, 0); step('structure');

/* 6. paint surfaces: true normals, curved subdivision with the free triangles, normals again ------------------------------------- */
const budget = { ...BUDGET, ...(cfg.budget ?? {}) }, su = cfg.surface ?? {}, shiny = new Set(['paint', 'paint2', 'carbon', 'glass', 'lens'].map(slotId)), isShiny = (f) => shiny.has(body.slot[f]) && body.crease[f] !== -2;
if (su.normals !== false && !flag('raw')) fitNormals(body, isShiny, { ...su.normals, calm: 0 });
const SPLIT = { paint: 1, paint2: 1, carbon: 1, glass: 0.7, lens: 0.45, chrome: 0.35, trim: 0.35, lampHead: 0.2, lampTail: 0.3, lampInd: 0.2, lampRev: 0.2, metal: 0.25 }, splitWeight = SLOT_NAMES.map((n) => SPLIT[n] ?? 0);
if (su.refine !== false && !flag('raw')) { const maxFaces = Math.max(body.n, budget.lod0 - extraTris - Math.min(wheelSrc.mesh.n, wc.tris ?? 7500) - 200); const n0 = body.n; body = refine(body, (f, m) => splitWeight[m.slot[f]], { maxFaces, ...su.refine }, rep); if (body.n > n0) say(`  curved surfaces refined: ${n0} -> ${body.n} triangles`); }
if (su.normals !== false && !flag('raw')) fitNormals(body, isShiny, su.normals ?? {});
const full = Mesh.merge([body, ...extra]); step('surface');

/* 7. LOD0, ambient occlusion --------------------------------------------------------------------------------------------- */
const atlas = await buildAtlas(full, s, tex, cfg.atlas ?? {}); let W0 = toVertices(wheelSrc.mesh); { const t = wc.tris ?? 7500; if (W0.idx.length / 3 > t) W0 = withIdx(W0, reduce(W0, t, { normalWeight: 0.012 }).idx); }
let V0 = toVertices(full); const bodyBudget = budget.lod0 - W0.idx.length / 3; if (V0.idx.length / 3 > bodyBudget) { const r = reduce(V0, bodyBudget, { lockPanels: true, normalWeight: cfg.normalWeight ?? 0.04 }); say(`  LOD0 reduced ${V0.idx.length / 3} -> ${r.idx.length / 3} triangles, error ${(r.error * 1000).toFixed(2)} mm`); V0 = withIdx(V0, r.idx); } { const r = faceForward(V0), w = faceForward(W0); V0 = r.V; W0 = w.V; if (r.fixed + w.fixed) say(`  ${r.fixed + w.fixed} faces shaded with their own normal`); } step('lod0');
const clear = new Set(['glass', 'lens'].map(slotId)), lids = new Set(['hood', 'trunk', 'bumperF', 'bumperR'].map((p) => PANELS.indexOf(p))), occluders = (skip) => { const list = []; for (let f = 0; f < V0.idx.length; f += 3) { const g = V0.group[V0.idx[f]]; if (!clear.has(g >> 5) && !(skip && skip(g))) list.push(V0.idx[f], V0.idx[f + 1], V0.idx[f + 2]); } const wv = W0.pos.length / 3, nv = V0.pos.length / 3, pos = new Float32Array((nv + wv * 4) * 3), idx = new Uint32Array(list.length + W0.idx.length * 4); pos.set(V0.pos); idx.set(list); let o = list.length; hubs.forEach((h, k) => { const g = k % 2 ? -1 : 1, r = k < 2 ? 1 : wheel.radiusR / wheel.radiusF, w = k < 2 ? 1 : wheel.widthR / wheel.widthF, b = nv + wv * k; for (let v = 0; v < wv; v++) { pos[(b + v) * 3] = W0.pos[v * 3] * g * w + h.c[0]; pos[(b + v) * 3 + 1] = W0.pos[v * 3 + 1] * r + h.c[1]; pos[(b + v) * 3 + 2] = W0.pos[v * 3 + 2] * r + h.c[2]; } for (const i of W0.idx) idx[o++] = b + i; }); return new BVH(pos, idx); };
{ const b = full.bounds(), rays = flag('fast') ? 24 : 96, r = bakeAO(V0, occluders(), { range: 1.5, ground: { half: [b.max[0], b.max[2]] }, rays }); V0.ao = r.ao; V0.open = r.open;
  // mechanics behind the lids are only ever seen with the lid gone: mix in a bake without lids, and lift both cabin and bay a little for the light that bounces around inside
  const inner = slotId('interior'), bay = (v) => (V0.tag[v] & 1) === 1; if (V0.tag.some((t) => t & 1)) { const o = bakeAO(V0, occluders((g) => lids.has(g & 31)), { range: 0.9, rays: 32, only: bay }); for (let v = 0; v < V0.ao.length; v++) if (bay(v)) V0.ao[v] = V0.ao[v] * 0.35 + Math.min(1, 0.08 + 0.92 * Math.pow(o.ao[v], 0.8)) * 0.65; } for (let v = 0; v < V0.ao.length; v++) if (V0.group[v] >> 5 === inner) V0.ao[v] = 0.06 + 0.94 * Math.pow(V0.ao[v], 0.72);
  const w = bakeAO(W0, new BVH(W0.pos, W0.idx), { range: 0.3, rays, reach: 1 }); W0.ao = w.ao; } step('ao');

/* 8. LOD1, LOD2 ------------------------------------------------------------------------------------------------------------ */
const keepPanel = new Set(['hood', 'bumperF', 'bumperR'].map((p) => PANELS.indexOf(p))), hid = (a, b, c) => V0.open[a] + V0.open[b] + V0.open[c] === 0;
const W1 = lodWheel(W0, wc.tris1 ?? 1100), V1src = regroup(V0, (g) => (g & ~31) | (keepPanel.has(g & 31) ? g & 31 : 0), (a, b, c) => !(V0.tag[a] & 1) && !hid(a, b, c)), V1 = withIdx(V1src, reduce(V1src, budget.lod1 - W1.idx.length / 3, { normalWeight: 0.02, permissive: true, maxError: 0.05 }).idx);
const far = { paint: 'paint', paint2: 'paint', carbon: 'trim', chrome: 'trim', metal: 'trim', trim: 'trim', under: 'trim', interior: 'trim', tex: 'trim', plate: 'trim', lens: 'glass', glass: 'glass', lampHead: 'lampHead', lampRev: 'lampHead', lampTail: 'lampTail', lampInd: 'lampHead' }; const farId = SLOT_NAMES.map((n) => (far[n] ? slotId(far[n]) << 5 : -1));
const W2 = toVertices(farWheel(wheel.radiusF, wheel.widthF, wheel.rimRadius, wheel.widthF / 2 - 0.01)); W2.ao = farShade(W2, wheel.widthF / 2 - 0.01); const seen = (a, b, c) => { const g = SLOT_NAMES[V1.group[a] >> 5], o = (V1.open[a] + V1.open[b] + V1.open[c]) / 3; return g !== 'interior' && g !== 'plate' && o > (g === 'paint' || g === 'glass' ? 0.03 : 0.17); }, V2src = regroup(V1, (g) => farId[g >> 5], seen), Wells = toVertices(farWells(hubs, wheel, { radiusF: measureArch(body, hubs[0], wheel.radiusF), radiusR: measureArch(body, hubs[2], wheel.radiusR) })), V2near = withIdx(V2src, reduce(V2src, budget.lod2 - (W2.idx.length + Wells.idx.length) / 3, { normalWeight: 0.006, aoWeight: 0.0005, permissive: true, single: true, maxError: 0.3 }).idx), V2 = joinV(V2near, { ...Wells, ao: new Float32Array(Wells.group.length).fill(0.04) }); step('lods');

/* 9. files -------------------------------------------------------------------------------------------------------------------- */
const outDir = resolve(ROOT, opt('out', 'public/assets/cars')); mkdirSync(outDir, { recursive: true }); const { side, notes } = makeSidecar({ ...cfg, id }, full, hubs, wheel, pl.plates, C, { exhaust: cfg.sidecar?.exhaust ? null : findExhaust() }); notes.forEach((n) => (/exhaust: no pipe/.test(n) && cfg.sidecar?.exhaust ? 0 : warn(n)));
const count = (V, W) => (V.idx.length + W.idx.length) / 3; side.tris = { lod0: count(V0, W0), lod1: count(V1, W1), lod2: count(V2, W2) }; side.source = { title: info?.name ?? cfg.source, author: info?.author ?? 'unknown', url: info?.url ?? '', license: info?.license ?? 'unknown' };
const rear = wheelSrc.rear ? toNodes(wheelSrc.rear.V).map((n) => ({ ...n, name: n.name + 'R', slot: n.slot })) : [];
const bytes = (await writeCar(resolve(outDir, id + '.glb'), { lods: [{ name: 'LOD0', nodes: [...toNodes(V0), ...toNodes(W0), ...rear] }, { name: 'LOD1', nodes: [...toNodes(V1), ...toNodes(W1)] }, { name: 'LOD2', nodes: [...toNodes(V2), ...toNodes(W2)] }], atlas })).bytes; writeFileSync(resolve(outDir, id + '.json'), formatJson(side)); step('write');

/* 10. report --------------------------------------------------------------------------------------------------------------------- */
say(`${id}: scale x${scale.toFixed(3)}, body ${side.bounds.max.map((v, i) => (v - side.bounds.min[i]).toFixed(2)).join(' x ')} m (w h l), wheels r ${wheel.radiusF}/${wheel.radiusR} w ${wheel.widthF}/${wheel.widthR}, source ${sourceTris} + generated ${extraTris} triangles`);
say(`  repair: ${rep.orient.flippedIslands}/${rep.orient.islands} islands turned, ${rep.orient.inconsistentFaces} faces rewound; normals rebuilt on ${rep.normals.recomputedIslands} islands, ${rep.normals.repairedFaces} faces fixed`);
say('  panels: ' + (Object.entries(panelRep).map(([p, e]) => `${p} ${e.faces}f ${e.area.toFixed(2)}m2 border ${Math.round(100 * e.gap / (e.gap + e.open || 1))}% on gaps`).join(' | ') || 'by rules only') ); const missing = PANELS.slice(1).filter((p) => !hasPanel(p)); if (missing.length) say('  panels without geometry: ' + missing.join(', '));
say(`  triangles LOD0 ${side.tris.lod0} (wheel ${W0.idx.length / 3})  LOD1 ${side.tris.lod1}  LOD2 ${side.tris.lod2}   file ${(bytes / 1e6).toFixed(2)} MB`); for (const w of warnings) say('  ! ' + w);
for (const k of ['lod0', 'lod1', 'lod2']) if (side.tris[k] > LIMIT[k]) say(`  ! ${k} over the limit of ${LIMIT[k]}`); say(`  ${((performance.now() - T0) / 1000).toFixed(1)} s (${timing.join(', ')}), ${Math.round(process.memoryUsage().rss / 1e6)} MB`);
if (flag('sheet')) { const { buildSheet } = await import('./lib/buildsheet.mjs'); say('  ' + await buildSheet(id, outDir)); }

/* helpers ------------------------------------------------------------------------------------------------------------------------ */
function hasPanel(p) { const i = PANELS.indexOf(p); return full.panel.includes(i); }
/** moves: close open doors, lower suspension, shift parts. [{ node|mat|comp, rotate:{axis:'y',deg:-60}, pivot:'node'|[x,y,z], shift:[x,y,z], scale:1 }] in car space. */
function applyMoves(soup, moves) {
  for (const mv of moves) { const keys = [].concat(mv.node ?? [], mv.mat ?? [], mv.comp ?? [], mv.part ?? []); const verts = new Set(); let piv = mv.pivot; for (const c of soup.comps) { if (!matchAny(keys, c, soup)) continue; if (piv === 'node') piv = soup.parts[c.part].origin; for (const f of c.list) for (let k = 0; k < 3; k++) verts.add(soup.idx[f * 3 + k]); } if (!verts.size) { warn('move matches nothing: ' + JSON.stringify(mv)); continue; }
    const a = (mv.rotate?.deg ?? 0) * Math.PI / 180, ax = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }[mv.rotate?.axis] ?? mv.rotate?.axis ?? [0, 1, 0], l = Math.hypot(...ax), [x, y, z] = ax.map((v) => v / l), c = Math.cos(a), n = Math.sin(a), t = 1 - c, R = [t * x * x + c, t * x * y - n * z, t * x * z + n * y, t * x * y + n * z, t * y * y + c, t * y * z - n * x, t * x * z - n * y, t * y * z + n * x, t * z * z + c], o = Array.isArray(piv) ? piv : [0, 0, 0], sh = mv.shift ?? [0, 0, 0], k = mv.scale ?? 1;
    for (const v of verts) { const p = [0, 1, 2].map((i) => soup.pos[v * 3 + i] - o[i]), q = [0, 1, 2].map((i) => soup.nrm[v * 3 + i]); for (let i = 0; i < 3; i++) { soup.pos[v * 3 + i] = k * (R[i * 3] * p[0] + R[i * 3 + 1] * p[1] + R[i * 3 + 2] * p[2]) + o[i] + sh[i]; soup.nrm[v * 3 + i] = R[i * 3] * q[0] + R[i * 3 + 1] * q[1] + R[i * 3 + 2] * q[2]; } } } if (moves.length) measureComps(soup);
}
/** Selects, classifies and centres the wheel that represents all four. */
function pickWheel() {
  // The source mesh moves with frame.raise. Keep that pivot for extraction before
  // snapping the in-game hubs to their tyre radii, or the wheels orbit the axle.
  const sourceY = hubs.map(h => h.c[1]);
  const lists = [0, 1, 2, 3].map((h) => s.comps.filter((c, i) => member[i] === h && !drop(c.list[0]))), faces = lists.map((l) => l.reduce((t, c) => t + c.faces, 0)); if (Math.max(...faces) < 60) throw new Error('No wheel geometry found inside the wheel cylinders; check frame.hubs / frame.radius');
  const from = wc.from ? ['FL', 'FR', 'RL', 'RR'].indexOf(wc.from) : faces[0] >= faces[1] * 0.98 ? 0 : 1, tyreBox = (h) => { const cl = classifyWheel(s, lists[h], hubs[h]); let lo = 1e9, hi = -1e9, r = 0; for (const c of lists[h]) { if ((res.slot[c.list[0]] ?? cl.slots.get(c.index)) !== 'wheelTyre') continue; lo = Math.min(lo, c.min[0]); hi = Math.max(hi, c.max[0]); r = Math.max(r, (c.max[1] - c.min[1]) / 2, (c.max[2] - c.min[2]) / 2); } if (r > 0) { hubs[h].c[0] = (lo + hi) / 2; hubs[h].w = hi - lo; hubs[h].r = r; } return cl; };
  const cls = [0, 1, 2, 3].map(tyreBox); hubs.forEach((h) => { h.c[1] = h.r; }); for (const [a, b] of [[0, 1], [2, 3]]) { const x = (Math.abs(hubs[a].c[0]) + Math.abs(hubs[b].c[0])) / 2, z = (hubs[a].c[2] + hubs[b].c[2]) / 2, r = (hubs[a].r + hubs[b].r) / 2, w = (hubs[a].w + hubs[b].w) / 2; for (const h of [a, b]) hubs[h] = { ...hubs[h], c: [Math.sign(hubs[h].c[0]) * x, r, z], r, w }; }
  if (wc.width) [].concat(wc.width, wc.width).slice(0, 2).forEach((W, a) => { for (const h of [a * 2, a * 2 + 1]) { const g = Math.sign(hubs[h].c[0]), k = W / hubs[h].w, out = hubs[h].c[0] + g * hubs[h].w / 2; const vs = new Set(); for (const c of lists[h]) for (const f of c.list) for (let q = 0; q < 3; q++) vs.add(s.idx[f * 3 + q]); for (const v of vs) s.pos[v * 3] = out + (s.pos[v * 3] - out) * k; hubs[h].c[0] = out - g * W / 2; hubs[h].w = W; } }); // slimmer or wider tyre, outer face stays where it is
  const cut = (h) => { const cl = cls[h], set = new Set(lists[h].map((c) => c.index)), m = meshFromSoup(s, (f) => set.has(s.faceComp[f]) && !drop(f), (f) => { const r = res.slot[f]; return wheelSlot(r) ? r.replace(/R$/, '') : cl.slots.get(s.faceComp[f]); }, () => '', { crease: () => -1 });
    const [x, , z] = hubs[h].c;
    return centreWheel(m, { c: [x, sourceY[h], z] }, x < 0);
  };
  let w = cut(from); { const kit = Mesh.merge([w]); orient(w, new BVH(kit.pts, kit.tri), rep); } buildNormals(w, 40); const wt = wc.tris ?? 7500; if (w.n < wt * 0.8 && wc.refine !== false) { const n0 = w.n, rim = slotId('wheelRim'), tyre = slotId('wheelTyre'); w = refine(w, (f, m) => (m.slot[f] === rim ? 1 : m.slot[f] === tyre ? 0.8 : 0.2), { maxFaces: Math.round(wt * 0.8), tol: 2.5e-4, minEdge: 0.006 }); if (w.n > n0) say(`  wheel refined: ${n0} -> ${w.n} triangles`); } const rimR = wc.rimRadius ?? cls[from].rimRadius, has = (n) => w.slot.includes(slotId(n)), brakes = wc.brakes ?? 'auto'; if (brakes === 'generate') w = w.filter((f) => !/Disc|Caliper/.test(SLOT_NAMES[w.slot[f]])); const need = { disc: brakes !== false && (brakes === 'generate' || !has('wheelDisc')), caliper: brakes !== false && (brakes === 'generate' || !has('wheelCaliper')) };
  if (need.disc || need.caliper) { const x = wc.discX ?? discPlane(w, rimR); w = Mesh.merge([w, makeBrakes(rimR, x, { ...need, scale: wc.discScale ?? 0.8 })]); say(`  brakes generated: ${[need.disc && 'disc', need.caliper && 'caliper'].filter(Boolean).join(' + ')} at x ${x.toFixed(3)}`); }
  const info2 = round3({ radiusF: hubs[0].r, radiusR: hubs[2].r, widthF: hubs[0].w, widthR: hubs[2].w, rimRadius: rimR }); let rear2 = null; const same = Math.abs(faces[2] - faces[0]) <= faces[0] * 0.04; if (wc.rear === 'own' || (wc.rear === undefined && !same && faces[2] > 200)) { const r = cut(2); orient(r, new BVH(r.pts, r.tri), {}); buildNormals(r, 40); let V = toVertices(r); if (V.idx.length / 3 > 6000) V = withIdx(V, reduce(V, 6000, { normalWeight: 0.012 }).idx); V.ao = bakeAO(V, new BVH(V.pos, V.idx), { range: 0.3 }).ao; rear2 = { V }; info2.rimRadiusR = round3(cls[2].rimRadius); say('  rear wheel is a different design: wheelRimR / wheelTyreR / ... written'); }
  const all = [0, 1, 2, 3].map((h) => { const g = h % 2 ? -1 : 1, o = w.clone(), k = h < 2 ? 1 : hubs[2].r / hubs[0].r; for (let p = 0; p < o.np; p++) { o.pts[p * 3] = o.pts[p * 3] * g + hubs[h].c[0]; o.pts[p * 3 + 1] = o.pts[p * 3 + 1] * k + hubs[h].c[1]; o.pts[p * 3 + 2] = o.pts[p * 3 + 2] * k + hubs[h].c[2]; } if (g < 0) for (let f = 0; f < o.n; f++) o.flipFace(f); return o; }); return { mesh: w, info: info2, rear: rear2, all };
}
/** Free lateral position for a brake disc: just behind the spokes. */
function discPlane(w, rimR) { const rim = slotId('wheelRim'); let lo = 1e9; const { G } = w.faceGeo(); for (let f = 0; f < w.n; f++) { if (w.slot[f] !== rim) continue; for (let k = 0; k < 3; k++) { const p = w.tri[f * 3 + k] * 3, r = Math.hypot(w.pts[p + 1], w.pts[p + 2]); if (r > rimR * 0.35 && r < rimR * 0.78 && Math.abs(G[f * 3]) < 0.98) lo = Math.min(lo, w.pts[p]); } } return Math.min(0.02, (lo > 1 ? 0 : lo) - 0.055); }
function lodWheel(W, n) { const src = regroup(W, (g) => (/Caliper|Disc/.test(SLOT_NAMES[g >> 5]) ? g : g)); return withIdx(src, reduce(src, n, { normalWeight: 0.006, permissive: true, maxError: 0.05 }).idx); }
/** Round pipes at the lower rear end. */
function findExhaust() { const out = [], pr = new Probe(full, (q, p) => q !== 'interior' && p !== 'wing'), zR = pr.min[2]; for (const c of s.comps) { if (member[c.index] >= 0 || drop(c.list[0]) || !['metal', 'chrome', 'trim', 'carbon'].includes(res.slot[c.list[0]])) continue; const d = c.max.map((v, i) => v - c.min[i]); if (c.min[2] > zR + 0.42 || c.centre[1] > (c.min[2] < zR + 0.3 && Math.min(d[0], d[1]) > 0.06 && ['chrome', 'metal'].includes(res.slot[c.list[0]]) ? 0.95 : 0.62) || c.min[2] > -0.8 || d[0] < 0.035 || d[0] > 0.24 || d[1] > 0.24 || Math.abs(d[0] - d[1]) > 0.4 * Math.max(d[0], d[1])) continue; const p = [c.centre[0], c.centre[1], c.min[2]]; let y = 0, x = 0, n = 0; for (const f of c.list) for (let k = 0; k < 3; k++) { const o = s.idx[f * 3 + k] * 3; if (s.pos[o + 2] < c.min[2] + 0.03) { x += s.pos[o]; y += s.pos[o + 1]; n++; } } if (n) { p[0] = x / n; p[1] = y / n; } if (!out.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.05)) out.push(p); } return out.sort((a, b) => b[0] - a[0]).slice(0, 6); }
function formatJson(o) { return JSON.stringify(o, null, 1).replace(/\[\s+([^[\]{}]*?)\s+\]/g, (_, x) => '[' + x.replace(/\s*\n\s*/g, ' ') + ']').replace(/\[\s+(\[[^{}]*?\])\s+\]/g, (_, x) => '[' + x.replace(/\s*\n\s*/g, ' ') + ']') + '\n'; }
