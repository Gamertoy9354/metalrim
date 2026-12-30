// node tools/cars/look.mjs <id | uid-prefix | file.glb> [options]        - instant pictures without a browser and without the heavy lock.
//   --built            look at the finished public/assets/cars/<id>.glb instead of the source       --lod 0|1|2     --file x.glb = another finished file
//   --views a,b,..     front34 front34r rear34 rear34r left right front rear top under high low under34   (default: front34,rear34,left,top,front,rear)
//   --mode m           clay | paint (studio, with materials when --built; --paint #hex) | zebra | mat | comp | slot | panel | ao | facing | normal | src (material colour) | tex (material x texture colour per triangle)
//   --hi "p0.3,p5.*,mat:Glass*,node:*door*,slot:trim,panel:hood"   highlight (x-ray) on a grey car        --only / --hide  same syntax
//   --at x,y,z --zoom 4    look at a point (metres in car space)       --grid   metric grid on the axis views      --wire   triangle edges
//   --labels 40        write component ids on the 40 biggest visible components          --size 1560x1000 --out shots/cars/x.jpg
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { CONFIGS, ROOT, findSource, loadModel } from './lib/load.mjs';
import { applyFrame, findFront, findWheels, frameFromWheels } from './lib/frame.mjs';
import { labelColour } from './lib/raster.mjs';
import { Sheet } from './lib/sheet.mjs';
import { Textures, sampleColours, selector } from './lib/rules.mjs';
import { PANEL_COLOURS, SLOT_COLOURS, hexToLinear } from './lib/format.mjs';
import { LOOK, lookOf } from './lib/buildsheet.mjs';

const a = process.argv.slice(2), id = a[0], opt = (k, d) => { const i = a.indexOf('--' + k); return i < 0 ? d : a[i + 1] === undefined || a[i + 1].startsWith('--') ? true : a[i + 1]; };
if (!id) { console.log(readFileSync(new URL(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).join('\n')); process.exit(1); }
const t0 = performance.now(), mode = opt('mode', 'clay'), [W, H] = String(opt('size', '1560x1000')).split('x').map(Number);
let mesh, colour, faces;
const slotCol = Object.fromEntries(Object.entries(SLOT_COLOURS).map(([k, v]) => [k, hexToLinear(v)])), panelCol = Object.fromEntries(Object.entries(PANEL_COLOURS).map(([k, v]) => [k, hexToLinear(v)]));
if (opt('built', false) || opt('file', false)) {
  const { readCar } = await import('./lib/glb.mjs'), car = await readCar(resolve(ROOT, opt('file', `public/assets/cars/${id}.glb`)), Number(opt('lod', 0)), { wheels: true }); mesh = car; faces = car.faceInfo; // { slot, panel, comp }
} else {
  const cfgFile = resolve(CONFIGS, id + '.json'), cfg = existsSync(cfgFile) ? JSON.parse(readFileSync(cfgFile, 'utf8')) : null, s = await loadModel(findSource(cfg ? cfg.source : id).file); let fr = cfg?.frame;
  if (!fr) { const w = findWheels(s); fr = w ? { ...frameFromWheels(s, w, findFront(s, w)), wheelbase: Number(opt('wheelbase', 2.6)), _wheels: w } : null; if (!fr) console.log('no wheels found: showing source units'); }
  if (fr) applyFrame(s, fr); mesh = { pos: s.pos, nrm: s.nrm, idx: s.idx, soup: s };
}
const s = mesh.soup, nf = mesh.idx.length / 3, view = (k) => { const v = opt(k, null); return v ? selector(String(v), mesh) : null; }, hi = view('hi'), only = view('only'), hide = view('hide');
const box = { min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9] }; { const seen = s ? s.comps.filter((c) => !/shadow|ground/i.test(s.materials[s.parts[c.part].mat].name)) : [{ min: mesh.min, max: mesh.max }]; for (const c of seen) for (let k = 0; k < 3; k++) { box.min[k] = Math.min(box.min[k], c.min[k]); box.max[k] = Math.max(box.max[k], c.max[k]); } }
LOOK.paint = [...hexToLinear(opt('paint', '#b01010')), 0]; const grey = [0.42, 0.44, 0.46], partMat = s ? s.parts.map((p) => s.materials[p.mat]) : null;
colour = hi ? () => grey : mode === 'mat' ? (f) => labelColour(s.parts[s.facePart[f]].mat) : mode === 'comp' ? (f) => labelColour(s ? s.faceComp[f] : faces.comp[f]) : mode === 'slot' ? (f) => slotCol[faces.slot[f]] ?? slotCol['?'] : mode === 'panel' ? (f) => panelCol[faces.panel[f]] ?? [1, 0, 1] : mode === 'src' ? (f) => partMat[s.facePart[f]].color : mode === 'paint' ? (f) => (faces ? lookOf(faces.slot[f]) : LOOK.paint) : () => grey;
if (mode === 'tex' && s) { await sampleColours(s, new Textures(s)); const c = s.faceColour, l = (v) => Math.pow(v, 2.2); colour = (f) => [l(c[f * 4]) + 0.01, l(c[f * 4 + 1]) + 0.01, l(c[f * 4 + 2]) + 0.01]; }
const views = String(opt('views', 'front34,rear34,left,top,front,rear')).split(','), cols = Number(opt('cols', views.length === 1 ? 1 : views.length <= 4 ? 2 : 3)), rows = Math.ceil(views.length / cols), at = opt('at', null), sheet = new Sheet(W, H, 2), tw = W / cols | 0, th = H / rows | 0;
const sel = only || hide ? (f) => (!only || only(f)) && (!hide || !hide(f)) : s ? (f) => !/shadow|ground/i.test(partMat[s.facePart[f]].name) : null, nLab = Number(opt('labels', 0)), look = at ? String(at).split(',').map(Number) : null;
views.forEach((v, i) => {
  const labels = nLab && s ? s.comps.filter((c) => !sel || sel(c.list[0])).filter((c) => !hi || hi(c.list[0])).slice().sort((p, q) => q.area - p.area).slice(0, nLab).map((c) => ({ p: c.centre, text: c.id, colour: [0, 0, 0], dot: true, dy: -6 })) : [];
  sheet.tile({ x: (i % cols) * tw, y: (i / cols | 0) * th, w: tw, h: th, mesh, view: v, box, zoom: Number(opt('zoom', 1)), look, mode: ['paint', 'zebra', 'ao', 'facing', 'normal'].includes(mode) ? mode : 'clay', colour, sel, hi: hi ? (f) => (hi(f) ? [0.85, 0.05, 0.02] : null) : null, wire: !!opt('wire', false), grid: !!opt('grid', false) && ['left', 'right', 'front', 'rear', 'top', 'under'].includes(v), labels, title: v });
});
const out = resolve(ROOT, String(opt('out', `shots/cars/${id}-look.jpg`))); await sheet.save(out);
if (hi && s) { const n = new Map(); for (let f = 0; f < nf; f++) if (hi(f)) { const c = s.comps[s.faceComp[f]]; n.set(c, (n.get(c) || 0) + 1); } for (const [c, k] of [...n].slice(0, 30)) console.log(c.id.padEnd(8), String(k).padStart(6), 'faces', partMat[c.part].name.slice(0, 22).padEnd(22), 'centre', c.centre.map((v) => v.toFixed(3)).join(' '), 'size', c.max.map((v, i) => (v - c.min[i]).toFixed(3)).join(' ')); }
console.log(out, '|', nf, 'faces |', (performance.now() - t0) | 0, 'ms');
