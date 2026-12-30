// The binding vocabulary of the "MRCar v1" format (docs/CARS.md), shared by build, validate, draft and look.
export const SLOTS = ['paint', 'paint2', 'glass', 'lens', 'trim', 'chrome', 'metal', 'carbon', 'lampHead', 'lampTail', 'lampInd', 'lampRev', 'plate', 'under', 'interior', 'tex'];
export const PANELS = ['', 'hood', 'trunk', 'bumperF', 'bumperR', 'doorL', 'doorR', 'fenderL', 'fenderR', 'mirrorL', 'mirrorR', 'wing', 'skirtL', 'skirtR', 'roof'];
/** Wheel nodes. The ...R set only exists when the rear wheel is really a different design (see docs/modules/car-pipeline.md). */
export const WHEEL_SLOTS = ['wheelRim', 'wheelTyre', 'wheelDisc', 'wheelCaliper'];
export const WHEEL_SLOTS_R = WHEEL_SLOTS.map((s) => s + 'R');
export const LAMPS = ['lampHead', 'lampTail', 'lampInd', 'lampRev'];
export const BUDGET = { lod0: 72000, lod1: 13500, lod2: 2450 };
export const LIMIT = { lod0: 75000, lod1: 14000, lod2: 2500, bytes: 1.8e6 };

/** Panel names that exist once per side; rules may say "door*" and get doorL / doorR from the side of the car. */
export const SIDED = ['door', 'fender', 'mirror', 'skirt'];
export const sidePanel = (name, x) => (name.endsWith('*') ? name.slice(0, -1) + (x >= 0 ? 'L' : 'R') : name);
export const mirrorPanel = (name) => (/^(door|fender|mirror|skirt)L$/.test(name) ? name.slice(0, -1) + 'R' : /^(door|fender|mirror|skirt)R$/.test(name) ? name.slice(0, -1) + 'L' : name);

/** False colours used by every sheet and by the lab, so a colour always means the same slot / panel. */
export const SLOT_COLOURS = {
  paint: '#d8342c', paint2: '#f08a3c', glass: '#4aa8d8', lens: '#a8e4ff', trim: '#3c3f46', chrome: '#e8edf2', metal: '#8d949e', carbon: '#6b4fa0', lampHead: '#fff27a', lampTail: '#ff2a6d', lampInd: '#ffa51f', lampRev: '#b9ffd0', plate: '#ffffff', under: '#7a5a38', interior: '#3fae6a', tex: '#e25ae0',
  wheelRim: '#c9ced6', wheelTyre: '#26282c', wheelDisc: '#9a8f80', wheelCaliper: '#ffcf30', wheelRimR: '#c9ced6', wheelTyreR: '#26282c', wheelDiscR: '#9a8f80', wheelCaliperR: '#ffcf30', '?': '#ff00ff',
};
export const PANEL_COLOURS = { '': '#a9b0b8', hood: '#e4572e', trunk: '#2e86ab', bumperF: '#f3a712', bumperR: '#8e5ea2', doorL: '#3cba54', doorR: '#1f8a3b', fenderL: '#17c3b2', fenderR: '#0f8b8d', mirrorL: '#ff6fb5', mirrorR: '#c2457f', wing: '#5b5bd6', skirtL: '#c9d64b', skirtR: '#93a02c', roof: '#b07d4f' };
export const hexToLinear = (h) => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.pow(v / 255, 2.2)); };
