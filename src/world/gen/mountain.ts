// Mt. Kurogane: the pass with its hairpins, the road around the crater rim, the tunnel through the crater wall, the lakeside loop and the long way down to the cape.
import { alignment, joinLines, lineFrom, poseAt, resample, subLine, type Line } from './geom.ts';
import type { Net, RPath } from './net.ts';
import { rimRadius, shoreRadius, VOLCANO } from './terrain.ts';
import type { Tracer } from './trace.ts';
import { Track } from './macro.ts';

const ring = (r: (a: number) => number, step = 5): Line => { const xs: number[] = [], zs: number[] = [], n = Math.round((2 * Math.PI * r(0)) / step); for (let i = 0; i < n; i++) { const a = (i / n) * 2 * Math.PI, q = r(a); xs.push(VOLCANO.x + Math.cos(a) * q); zs.push(VOLCANO.z + Math.sin(a) * q); } return resample(lineFrom(xs, zs, true), 4); };
const at = (r: number, a: number): [number, number] => [VOLCANO.x + Math.cos(a) * r, VOLCANO.z + Math.sin(a) * r];
const polar = (x: number, z: number): [number, number] => [Math.hypot(x - VOLCANO.x, z - VOLCANO.z), Math.atan2(z - VOLCANO.z, x - VOLCANO.x)];
export const PASS_START: [number, number] = [-700, -900];
export interface Mountain { pass: RPath; rim: RPath; lake: RPath; tunnel: RPath; descent: RPath; hairpins: [number, number][] }

export function layMountain(net: Net, tr: Tracer, foot: readonly [number, number]): Mountain {
  const crest = (a: number): number => rimRadius(a) + 7, rimLine = ring(crest), onRim = (x: number, z: number): boolean => { const [r, a] = polar(x, z); return r < crest(a) + 36; };
  // ---- Kurogane Pass: nine hairpins on the south-east flank
  const legs = [250, 270, 400, 300, 400, 340, 420, 300, 400].map((len, i) => ({ len, grade: 0.083 + 0.006 * Math.sin(i * 2.1), r: 11 + (i % 3) }));
  const up = tr.serpentine(PASS_START[0], PASS_START[1], [...legs, { len: 900, grade: 0.09, r: 12 }], false, onRim, [-0.93, -0.36]);
  const join = (l: Line, back: number): Line => { // let the climbing road run into the rim road at a comfortable angle
    const e = poseAt(l, l.len), k = poseAt(l, l.len - 40), [, a] = polar(e.x, e.z), t = Math.cos(a) * e.dz - Math.sin(a) * e.dx > 0 ? 1 : -1, a2 = a + (t * back) / crest(a); return joinLines(subLine(l, 0, l.len - 40), alignment([[k.x, k.z], [e.x, e.z, 60], [...at(crest(a2) + 25, a2), 15], [...at(crest(a2), a2)]], { step: 2.5, ease: 8 })); };
  const pass = net.road('Kurogane Pass', 'touge', join(up.line, 40), { tag: 'mountain' }), rim = net.road('Crater Rim Road', 'rimRoad', rimLine, { tag: 'mountain' });
  const lake = net.road('Crater Lake Road', 'countryLane', ring((a) => shoreRadius(a) + 33), { tag: 'mountain' });
  // ---- tunnel through the crater wall, from the leg of the pass that is about as high as the lake
  let sT = 0, best = 1e9; for (let s = 200; s < pass.line.len - 300; s += 4) { const p = poseAt(pass.line, s), y = tr.height(p.x, p.z), [r] = polar(p.x, p.z), e = Math.abs(y - 384) + (r < 700 ? 200 : 0); if (e < best && !up.hairpins.some((h) => Math.hypot(h[0] - p.x, h[1] - p.z) < 70)) { best = e; sT = s; } }
  const m = poseAt(pass.line, sT), [r0, a0] = polar(m.x, m.z), lr = shoreRadius(a0) + 33;
  const tunnel = net.road('Crater Tunnel', 'hillTunnel', alignment([[m.x, m.z], [...at(r0 - 46, a0), 60], [...at(lr + 60, a0 + 0.05), 90], [...at(lr, a0 + 0.05)]], { step: 3, ease: 20 }), { tag: 'mountain' }), yT = tr.height(m.x, m.z); tunnel.y = new Track([[0, yT], [30, yT - 1.6], [tunnel.line.len - 40, VOLCANO.lake + 4.6], [tunnel.line.len, VOLCANO.lake + 3.4]]);
  // ---- the way down to the cape: long legs for speed
  const down = tr.serpentine(foot[0], foot[1], [{ len: 1130, grade: 0.074, r: 17 }, { len: 1240, grade: 0.078, r: 16 }, { len: 1180, grade: 0.08, r: 17 }, { len: 2400, grade: 0.082, r: 16 }], false, onRim, [0.35, -0.94]);
  const descent = net.road('Cape Descent', 'touge', join(down.line, 40), { tag: 'mountain' });
  return { pass, rim, lake, tunnel, descent, hairpins: [...up.hairpins, ...down.hairpins] };
}
