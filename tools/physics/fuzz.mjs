// Random abuse of every car: node tools/physics/fuzz.mjs [seconds per car]. Looks for broken numbers, runaway speed or spin, and cars sinking into the ground.
import { Vector3 } from 'three';
import { ALL_CARS } from '../../src/vehicles/specs.ts'; import { defaultConfig } from '../../src/vehicles/config.ts'; import { derive } from '../../src/vehicles/derive.ts'; import { CarSim } from '../../src/physics/car.ts';
const T = +(process.argv[2] ?? 60), dt = 1 / 120; let seed = 7; const R = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
// waves, a 15 cm kerb, a 22 % ramp with a steep back and changing surfaces
const ramp = (z) => (z < 110 ? 0 : z < 140 ? (z - 110) * 0.22 : z < 151 ? (151 - z) * 0.6 : 0);
const h = (x, z) => 1.2 * Math.sin(x * 0.05) * Math.sin(z * 0.04) + (((x % 40) + 40) % 40 > 30 ? 0.15 : 0) + ramp(((z % 160) + 160) % 160), E = 0.05;
const g = { height: h, sample: (x, z, y, o) => { const gx = (h(x + E, z) - h(x - E, z)) / (2 * E), gz = (h(x, z + E) - h(x, z - E)) / (2 * E), sx = Math.max(-0.6, Math.min(0.6, gx)), sz = Math.max(-0.6, Math.min(0.6, gz)), l = 1 / Math.hypot(sx, 1, sz); o.hit = true; o.y = h(x, z); o.nx = -sx * l; o.ny = l; o.nz = -sz * l; o.surface = Math.abs(Math.floor(x / 40)) % 5; return true; } };
let bad = 0; const rows = [];
for (const id of Object.keys(ALL_CARS)) {
  const p = derive(ALL_CARS[id], defaultConfig(ALL_CARS[id])), c = new CarSim(p), r = { id, v: 0, w: 0, sink: 0, over: 0, stuck: 0, nan: 0, up: 0 }; let still = 0, flipT = 0; const reset = () => { c.w.set(0, 0, 0); c.place(new Vector3(R() * 400, 0, R() * 400), R() * 6, R() * 60, g); still = flipT = 0; }; reset();
  for (let i = 0; i < T / dt; i++) {
    if (i % 1200 === 0) { c.assists.mode = ['arcade', 'street', 'sim'][Math.floor(R() * 3)]; c.assists.tcs = R(); c.assists.esc = R(); c.digital = R() < 0.6; }
    if (i % 30 === 0) { const I = c.input; I.steer = [-1, 0, 1, R() * 2 - 1][Math.floor(R() * 4)]; I.throttle = R() < 0.7 ? 1 : 0; I.brake = R() < 0.25 ? 1 : 0; I.handbrake = R() < 0.15 ? 1 : 0; I.clutch = R() < 0.05 ? 1 : 0; I.nitro = R() < 0.2; }
    if (R() < 0.0006) { c.v.x += (R() - 0.5) * 30; c.v.y += R() * 7; c.v.z += (R() - 0.5) * 30; c.w.x += (R() - 0.5) * 8; c.w.y += (R() - 0.5) * 8; c.w.z += (R() - 0.5) * 8; }   // a hard hit
    c.step(dt, g); c.finish(dt); const sp = c.v.length(), wm = c.w.length();
    if (!Number.isFinite(c.p.x + c.p.y + c.p.z + sp + wm + c.state.rpm + c.state.wheels.reduce((a, w) => a + w.omega + w.slip, 0))) { r.nan++; reset(); continue; }
    r.v = Math.max(r.v, sp); r.w = Math.max(r.w, wm); r.sink = Math.max(r.sink, h(c.p.x, c.p.z) - c.p.y);
    if (c.uy < 0.2 && sp < 3) { flipT += dt; if (flipT > 2.4) { r.up++; reset(); } } else flipT = 0;
    still = sp < 0.5 && c.input.throttle > 0.5 && !c.input.brake && !c.input.handbrake ? still + dt : 0; if (still > 4) { r.stuck++; reset(); }
  }
  const fail = r.nan || r.sink > 0.35 || r.v > 190 || r.stuck; if (fail) bad++; rows.push([id.padEnd(18), 'vmax', (r.v * 3.6).toFixed(0).padStart(4), 'spin', r.w.toFixed(1), 'deepest', r.sink.toFixed(2), 'flips', r.up, 'stuck', r.stuck, 'NaN', r.nan, fail ? '<-- BAD' : ''].join(' '));
}
console.log(rows.join('\n')); console.log(bad ? `${bad} cars failed` : `all ${rows.length} cars survived ${T} s each`); process.exitCode = bad ? 1 : 0;
