// The reduced skeleton of the game (30 bones instead of 80) and everything that converts Rocketbox data to it.
//
// Rocketbox avatars come with two rest skeletons (all men share one, all women the other) and every animation file uses exactly these, so one set of
// skinning matrices per sex fits every person. A pose is stored as: position of the pelvis + the orientation of every bone in the world. Orientations are
// independent of the body, therefore a clip that was recorded with a man also plays on a woman and vice versa.
import { load, WORK } from './io.mjs';
import { at3, at4, cross, mad, mix, norm, qavg, qbasis, qinv, qmul, qrot, qslerp, sub, add, mul, qnorm } from './math.mjs';

/** name, parent, source bones whose skin weights go to it */
const DEF = [
  ['pelvis', -1, ['Pelvis']], ['spine', 0, ['Spine']], ['spine1', 1, ['Spine1']], ['spine2', 2, ['Spine2']], ['neck', 3, ['Neck']], ['head', 4, ['Head']],
  ['clavL', 3, ['L Clavicle']], ['armL', 6, ['L UpperArm']], ['foreL', 7, ['L Forearm']], ['handL', 8, ['L Hand']], ['fingL', 9, ['L Finger1', 'L Finger2', 'L Finger3', 'L Finger4']], ['tipL', 10, ['L Finger11', 'L Finger12', 'L Finger21', 'L Finger22', 'L Finger31', 'L Finger32', 'L Finger41', 'L Finger42']], ['thumbL', 9, ['L Finger0', 'L Finger01', 'L Finger02']],
  ['clavR', 3, ['R Clavicle']], ['armR', 13, ['R UpperArm']], ['foreR', 14, ['R Forearm']], ['handR', 15, ['R Hand']], ['fingR', 16, ['R Finger1', 'R Finger2', 'R Finger3', 'R Finger4']], ['tipR', 17, ['R Finger11', 'R Finger12', 'R Finger21', 'R Finger22', 'R Finger31', 'R Finger32', 'R Finger41', 'R Finger42']], ['thumbR', 16, ['R Finger0', 'R Finger01', 'R Finger02']],
  ['thighL', 0, ['L Thigh']], ['calfL', 20, ['L Calf']], ['footL', 21, ['L Foot']], ['toeL', 22, ['L Toe0']],
  ['thighR', 0, ['R Thigh']], ['calfR', 24, ['R Calf']], ['footR', 25, ['R Foot']], ['toeR', 26, ['R Toe0']],
  ['propR', 16, []], ['propL', 9, []],
];
export const BONES = DEF.map((d) => d[0]), PARENT = DEF.map((d) => d[1]), NB = BONES.length;
export const B = Object.fromEntries(BONES.map((n, i) => [n, i]));
/** Bones whose rotation is stored in a clip; the prop bones follow the hands unless a clip moves them. */
export const NROT = 28;
const sourceOf = new Map(); DEF.forEach((d, i) => d[2].forEach((s) => sourceOf.set(s, i)));
/** Reduced bone of a Rocketbox bone (face bones belong to the head). */
export const reducedBone = (name) => sourceOf.get(name) ?? B.head;

const side = (s) => ({ hand: `${s} Hand`, base: [1, 2, 3, 4].map((k) => `${s} Finger${k}`), mid: [1, 2, 3, 4].map((k) => `${s} Finger${k}1`), end: [1, 2, 3, 4].map((k) => `${s} Finger${k}2`), thumb: [`${s} Finger0`, `${s} Finger01`, `${s} Finger02`] });
const HAND = { L: side('L'), R: side('R') };
const average = (list) => mul(list.reduce(add, [0, 0, 0]), 1 / list.length);

/** Rest skeleton of one sex: world position and orientation of every reduced bone plus the offset in the frame of its parent. */
export function makeSkeleton(sex) {
  const a = load(`${WORK}/avatars/${sex === 'm' ? 'Male_Adult_01' : 'Female_Adult_01'}`), id = (n) => a.bones.indexOf(n), P = (n) => at3(a.jointPos, id(n)), R = (n) => qnorm(at4(a.jointRot, id(n)));
  const pos = [], rot = [];
  DEF.forEach(([name], i) => {
    const s = name.endsWith('L') ? 'L' : name.endsWith('R') ? 'R' : '', h = s && HAND[s];
    if (/^fing/.test(name)) { pos[i] = average(h.base.map(P)); rot[i] = R(h.base[1]); }
    else if (/^tip/.test(name)) { pos[i] = average(h.mid.map(P)); rot[i] = R(h.mid[1]); }
    else if (/^thumb/.test(name)) { pos[i] = P(h.thumb[0]); rot[i] = R(h.thumb[0]); }
    else if (/^prop/.test(name)) {
      // Grip frame: the place where a stick runs through the closed fist. Y = along the stick, out at the thumb; X = from the wrist to the fingers; Z = X x Y.
      const hand = P(h.hand), knuckles = average(h.base.map(P)), x = norm(sub(knuckles, hand)), up0 = norm(sub(P(h.base[0]), P(h.base[3]))), z = norm(cross(x, up0)), y = cross(z, x);
      const palm = s === 'R' ? mul(z, 1) : mul(z, -1);                                 // both palms look away from the back of the hand
      pos[i] = mad(mad(mix(hand, knuckles, 0.92), palm, 0.032), x, 0.008); rot[i] = qbasis(x, y, z);
    } else { const src = DEF[i][2][0]; pos[i] = P(src); rot[i] = R(src); }
  });
  const off = pos.map((p, i) => (PARENT[i] < 0 ? p : qrot(qinv(rot[PARENT[i]]), sub(p, pos[PARENT[i]])))), local = rot.map((r, i) => (PARENT[i] < 0 ? r : qmul(qinv(rot[PARENT[i]]), r)));
  // The lowest spine joint sits between pelvis and spine: Biped turns its offset with both. Splitting it halves the error to < 5 mm.
  const spineOff = qrot(qinv(rot[1]), sub(pos[1], pos[0]));
  return { sex, pos, rot, off, local, spineOff, leg: pos[B.thighL][1] };
}

/** World orientations of all reduced bones for one frame of a dumped clip. */
export function reduceFrame(c, f, sk) {
  const n = c.bones.length, id = c._id ??= Object.fromEntries(c.bones.map((b, i) => [b, i])), rest = c._rest ??= restOf(sk.sex);
  const Rt = (b) => qnorm(at4(c.rot, f * n + id[b])), rot = new Array(NB);
  DEF.forEach(([name, , src], i) => { if (i < NROT && !/^(fing|tip|thumb)/.test(name)) rot[i] = Rt(src[0]); });
  for (const s of ['L', 'R']) {
    const h = HAND[s], hb = rest.rot(h.hand), Ht = qmul(Rt(h.hand), qinv(hb)), rel = (b) => qmul(qinv(Ht), qmul(Rt(b), qinv(rest.rot(b))));
    rot[B['fing' + s]] = qmul(qmul(Ht, qavg(h.base.map(rel))), sk.rot[B['fing' + s]]);
    rot[B['tip' + s]] = qmul(qmul(Ht, qslerp(qavg(h.mid.map(rel)), qavg(h.end.map(rel)), 0.4)), sk.rot[B['tip' + s]]);
    rot[B['thumb' + s]] = qmul(qmul(Ht, qslerp(rel(h.thumb[0]), rel(h.thumb[1]), 0.45)), sk.rot[B['thumb' + s]]);
  }
  followProps(rot, sk);
  return { root: at3(c.pos, f * n + id.Pelvis), rot };
}
export function followProps(rot, sk) { rot[B.propR] = qmul(rot[B.handR], sk.local[B.propR]); rot[B.propL] = qmul(rot[B.handL], sk.local[B.propL]); return rot; }
const rests = {}; const restOf = (sex) => rests[sex] ??= (() => { const a = load(`${WORK}/avatars/${sex === 'm' ? 'Male_Adult_01' : 'Female_Adult_01'}`), id = Object.fromEntries(a.bones.map((b, i) => [b, i])); return { rot: (b) => qnorm(at4(a.jointRot, id[b])), pos: (b) => at3(a.jointPos, id[b]) }; })();

/** Joint positions of a pose. prop: optional positions of the prop bones in the world. */
export function solve(sk, pose) {
  const p = new Array(NB); p[0] = pose.root;
  for (let i = 1; i < NB; i++) {
    const par = PARENT[i];
    if (i === B.spine) p[i] = add(p[0], mix(qrot(pose.rot[0], sk.off[1]), qrot(pose.rot[1], sk.spineOff), 0.5));
    else p[i] = add(p[par], qrot(pose.rot[par], sk.off[i]));
  }
  if (pose.prop) for (const k of ['propR', 'propL']) if (pose.prop[k]) p[B[k]] = pose.prop[k];
  return p;
}
/** 3 x 4 row-major skinning matrices (bind space -> posed) of all bones. Prop bones have the identity as bind matrix: props are modelled in the grip frame. */
export function matrices(sk, pose, out = new Float32Array(NB * 12), o = 0) {
  const p = solve(sk, pose);
  for (let i = 0; i < NB; i++, o += 12) {
    const prop = i >= NROT, q = prop ? pose.rot[i] : qmul(pose.rot[i], qinv(sk.rot[i])), [x, y, z, w] = qnorm(q), b = prop ? [0, 0, 0] : sk.pos[i], t = p[i];
    const m = [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y), 2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x), 2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)];
    for (let r = 0; r < 3; r++) { out[o + r * 4] = m[r * 3]; out[o + r * 4 + 1] = m[r * 3 + 1]; out[o + r * 4 + 2] = m[r * 3 + 2]; out[o + r * 4 + 3] = t[r] - (m[r * 3] * b[0] + m[r * 3 + 1] * b[1] + m[r * 3 + 2] * b[2]); }
  }
  return out;
}
export const bindPose = (sk) => ({ root: sk.pos[0], rot: sk.rot.map((q) => q) });
/** Reduce 4 source influences to at most 3 reduced ones. */
export function reduceWeights(names, idx, wgt, v) {
  const m = new Map(); for (let k = 0; k < 4; k++) { const w = wgt[v * 4 + k]; if (w > 0) { const b = reducedBone(names[idx[v * 4 + k]]); m.set(b, (m.get(b) ?? 0) + w); } }
  const l = [...m].sort((a, b) => b[1] - a[1]).slice(0, 3), s = l.reduce((x, y) => x + y[1], 0) || 1; return l.map(([b, w]) => [b, w / s]);
}
