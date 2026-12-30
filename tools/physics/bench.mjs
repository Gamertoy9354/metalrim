// Headless driving tests on a flat plane: acceleration, top speed, braking, cornering grip, drift hold, reverse, drop. node tools/physics/bench.mjs [ids...]
import { Vector3 } from 'three';
import { ALL_CARS } from '../../src/vehicles/specs.ts'; import { defaultConfig } from '../../src/vehicles/config.ts'; import { derive } from '../../src/vehicles/derive.ts'; import { CarSim } from '../../src/physics/car.ts';
const flat = { sample: (x, z, y, o) => { o.hit = true; o.y = 0; o.nx = 0; o.ny = 1; o.nz = 0; o.surface = 0; return true; }, height: () => 0 }, dt = 1 / 120, deg = 180 / Math.PI;
const all = process.argv.slice(2), ids = all.length ? all : ['hoshino-hachi', 'takeda-shuriken', 'kaido-s14', 'kaido-gt34', 'bullhorn-marauder', 'reinhardt-witwe', 'silbern-berg', 'nyx-goblin', 'nordvik-regnar', 'axiom-ion', 'bullhorn-crusher'];
const f = (v, d = 1) => (v === null || Number.isNaN(v) ? 'NaN' : v.toFixed(d)).padStart(6);
console.log('car'.padEnd(20), '0-100  0-200   vmax  100-0m latG  | drift: angle min/max  speed  held  | hb-turn | drop');
for (const id of ids) {
  const mk = (v = 0, y = 0) => { const c = new CarSim(derive(ALL_CARS[id], defaultConfig(ALL_CARS[id]))); c.place(new Vector3(0, y, 0), 0, v); return c; }, run = (c, t, fn) => { for (let i = 0; i < t / dt; i++) { if (fn?.(c, i * dt) === false) return i * dt; c.step(dt, flat); c.finish(dt); if (!(c.p.x === c.p.x)) throw new Error(id + ' NaN'); } return null; };
  let c = mk(); run(c, 1); let t100 = null, t200 = null; run(c, 45, (c, t) => { c.input.throttle = 1; if (t100 === null && c.state.speed > 27.78) t100 = t; if (t200 === null && c.state.speed > 55.56) t200 = t; }); const vmax = c.state.speed * 3.6;
  c = mk(27.78); const z0 = c.p.z; run(c, 8, (c) => { c.input.brake = 1; return c.state.speed > 0.6; }); const stop = c.p.z - z0;
  c = mk(22); let g = 0; run(c, 5, (c, t) => { c.input.steer = 0.7; c.input.throttle = c.state.speed < 22 ? 0.6 : 0.1; if (t > 2.5) g = Math.max(g, Math.abs(c.state.gLat)); });
  c = mk(20); let mn = 99, mx = 0, held = 0, vs = 0; run(c, 9, (c, t) => { const i = c.input; i.throttle = 1; i.steer = -0.8; i.handbrake = t > 0.35 && t < 0.95 ? 1 : 0; const a = Math.abs(c.state.slipAngle) * deg; if (t > 2.5) { mn = Math.min(mn, a); mx = Math.max(mx, a); } if (c.state.drifting) held += dt; vs = c.state.speed * 3.6; });
  c = mk(22); run(c, 1.6, (c) => { c.input.handbrake = 1; c.input.steer = 1; }); const hb = Math.abs(Math.atan2(c.fx, c.fz)) * deg;
  c = mk(20, 3); run(c, 4); const drop = `${f(c.state.pos.y, 3)} up${f(c.uy, 2)}`;
  console.log(id.padEnd(20), f(t100), f(t200), f(vmax, 0), f(stop), f(g, 2), ' |', f(mn, 0), f(mx, 0), f(vs, 0), f(held), ' |', f(hb, 0), ' |', drop);
}
