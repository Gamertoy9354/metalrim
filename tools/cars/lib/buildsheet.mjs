// Contact sheet of a finished car, drawn in software (no browser, no lock): node tools/cars/build.mjs <id> --sheet
import { resolve } from 'node:path';
import { ROOT } from './load.mjs';
import { readCar } from './glb.mjs';
import { Sheet } from './sheet.mjs';
import { PANEL_COLOURS, SLOT_COLOURS, hexToLinear } from './format.mjs';

const P = hexToLinear('#b01010');
export const LOOK = { paint: [...P, 0], paint2: [0.02, 0.02, 0.024, 0], glass: [0.012, 0.016, 0.018, 3], lens: [0.5, 0.52, 0.55, 3], trim: [0.018, 0.018, 0.02, 2], under: [0.012, 0.012, 0.012, 2], interior: [0.035, 0.034, 0.036, 2], chrome: [0.8, 0.81, 0.83, 1], metal: [0.22, 0.22, 0.23, 1], carbon: [0.03, 0.03, 0.034, 0], lampHead: [0.85, 0.87, 0.9, 1], lampTail: [0.42, 0.008, 0.008, 4], lampInd: [0.7, 0.22, 0.01, 4], lampRev: [0.7, 0.7, 0.72, 4], plate: [0.7, 0.7, 0.68, 2], tex: [0.4, 0.4, 0.4, 2], wheelRim: [0.42, 0.43, 0.45, 1], wheelTyre: [0.02, 0.02, 0.02, 2], wheelDisc: [0.4, 0.4, 0.41, 1], wheelCaliper: [0.5, 0.05, 0.02, 0] };
export const lookOf = (slot) => LOOK[slot.replace(/^(wheel.*)R$/, '$1')] ?? LOOK.trim;

export async function buildSheet(id, dir) {
  const file = resolve(dir, id + '.glb'), car = await readCar(file, 0, { wheels: true }), far = await readCar(file, 1, { wheels: true }), far2 = await readCar(file, 2, { wheels: true }), W = 1800, w = 450, h = 262, sheet = new Sheet(W, h * 4, 2), box = { min: car.min, max: car.max }, slots = Object.fromEntries(Object.entries(SLOT_COLOURS).map(([k, v]) => [k, hexToLinear(v)])), panels = Object.fromEntries(Object.entries(PANEL_COLOURS).map(([k, v]) => [k, hexToLinear(v)]));
  const paint = (m) => (f) => lookOf(m.faceInfo.slot[f]), slot = (f) => slots[car.faceInfo.slot[f]] ?? [1, 0, 1], panel = (f) => panels[car.faceInfo.panel[f]] ?? [1, 0, 1];
  const T = [[car, 'front34', 'paint', paint(car), 'paint'], [car, 'rear34', 'paint', paint(car), 'paint'], [car, 'front34', 'zebra', null, 'zebra: stripes must run on without kinks'], [car, 'rear34', 'zebra', null, 'zebra'], [car, 'front', 'paint', paint(car), 'front'], [car, 'rear', 'paint', paint(car), 'rear'], [car, 'left', 'paint', paint(car), 'left'], [car, 'top', 'paint', paint(car), 'top'], [car, 'front34', 'clay', slot, 'slots'], [car, 'rear34', 'clay', slot, 'slots'], [car, 'front34', 'clay', panel, 'panels (grey = shell)'], [car, 'rear34', 'clay', panel, 'panels'], [car, 'front34r', 'ao', null, 'ambient occlusion'], [car, 'under34', 'clay', slot, 'under'], [far, 'front34', 'paint', paint(far), `LOD1 ${far.idx.length / 3} (all four wheels counted)`], [far2, 'front34', 'paint', paint(far2), `LOD2 ${far2.idx.length / 3} (all four wheels counted)`]];
  T.forEach(([mesh, view, mode, colour, title], i) => sheet.tile({ x: (i % 4) * w, y: (i / 4 | 0) * h, w, h, mesh, view, box, mode, colour: colour ?? (() => [0.45, 0.46, 0.48]), title })); return sheet.save(resolve(ROOT, `shots/cars/${id}-build.jpg`));
}
