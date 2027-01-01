// How does the car feel under keyboard hands? node tools/physics/feel.mjs [mode] [ids...]   mode = arcade | street | sim
// t90 = time to 90 % of the cornering force after pressing a key, over = yaw overshoot, roll/pitch in degrees, b = slide angle in degrees.
import { Vector3 } from 'three';
import { ALL_CARS } from '../../src/vehicles/specs.ts'; import { defaultConfig } from '../../src/vehicles/config.ts'; import { derive } from '../../src/vehicles/derive.ts'; import { CarSim } from '../../src/physics/car.ts';
const A = process.argv.slice(2), mode = ['arcade', 'street', 'sim'].includes(A[0]) ? A.shift() : 'arcade', dt = 1 / 120, D = 180 / Math.PI;
const ids = A.length ? A : ['hoshino-hachi', 'senko-mika', 'kaido-s14', 'kaido-gt34', 'bullhorn-marauder', 'reinhardt-witwe', 'takeda-aurora', 'dominion-manta', 'nyx-goblin'];
const plane = (h, nx = 0, nz = 0) => ({ sample: (x, z, y, o) => { const q = h(x, z), l = 1 / Math.hypot(nx, 1, nz); o.hit = true; o.y = q; o.nx = nx * l; o.ny = l; o.nz = nz * l; o.surface = 0; return true; }, height: h });
const flat = plane(() => 0), kerb = plane((x) => (x < -4 ? 0.15 : 0)), hill = plane((x, z) => z * 0.22, 0, -0.22), crest = { sample: (x, z, y, o) => { const t = z < 30 ? 0 : z < 60 ? -(z - 30) * 0.2 : -6; o.hit = true; o.y = t; const g = z > 30 && z < 60 ? 0.2 : 0, l = 1 / Math.hypot(1, g); o.nx = 0; o.ny = l; o.nz = g * l; o.surface = 0; return true; } };
const f = (v, d = 1, w = 6) => (Number.isFinite(v) ? v.toFixed(d) : String(v)).padStart(w);
const mk = (id, v = 0, g = flat, y = 0) => { const c = new CarSim(derive(ALL_CARS[id], defaultConfig(ALL_CARS[id]))); c.assists.mode = mode; c.digital = true; c.place(new Vector3(0, y, 0), 0, v, y ? undefined : g); return c; };
const run = (c, t, fn, g = flat) => { for (let i = 0; i < t / dt; i++) { if (fn(c, i * dt) === false) return; c.step(dt, g); c.finish(dt); if (!Number.isFinite(c.p.x + c.v.x + c.w.y)) throw new Error('NaN'); } };
const hold = (c, v) => { c.input.throttle = Math.max(0.03, Math.min(1, 0.25 + (v - c.state.speed) * 0.35)); }, roll = (c) => Math.asin(Math.max(-1, Math.min(1, c.ly))) * D, pitch = (c) => Math.asin(Math.max(-1, Math.min(1, c.fy))) * D, beta = (c) => c.state.slipAngle * D;
console.log(mode.padEnd(18), '| key at 100: t90  over  roll  b | tap 0.1 s at 140: yaw/s  aside | slalom b | lift b | power b spin | brake pitch rebound | brake+turn b | kerb up b | crest up b | hill creep | flick 130 up');
for (const id of ids) {
  let c = mk(id, 28); let y90 = 0, hist = [], r = 0, b = 0; run(c, 1, (c) => hold(c, 28)); run(c, 3, (c) => { hold(c, 28); c.input.steer = 1; hist.push(-c.state.yawRate * c.state.speed / 9.81); r = Math.max(r, Math.abs(roll(c))); b = Math.max(b, Math.abs(beta(c))); }); const ss = hist.slice(-60).reduce((a, v) => a + v, 0) / 60, t90 = hist.findIndex((v) => v > 0.9 * ss) * dt, over = (Math.max(...hist) / ss - 1) * 100; const s1 = `${f(t90, 2)} ${f(over, 0, 4)}% ${f(r)} ${f(b, 0, 3)}`;
  c = mk(id, 39); let w = 0; run(c, 0.5, (c) => hold(c, 39)); const x0 = c.p.x; run(c, 1.5, (c, t) => { hold(c, 39); c.input.steer = t < 0.1 ? 1 : 0; w = Math.max(w, Math.abs(c.state.yawRate) * D); }); const s2 = `${f(w)} ${f(Math.abs(c.p.x - x0))}`;
  c = mk(id, 28); b = 0; run(c, 5, (c, t) => { hold(c, 28); c.input.steer = Math.floor(t / 0.65) & 1 ? 1 : -1; b = Math.max(b, Math.abs(beta(c))); }); const s3 = f(b, 0, 4);
  c = mk(id, 25); b = 0; run(c, 5, (c, t) => { c.input.steer = 1; if (t < 2.5) hold(c, 25); else { c.input.throttle = 0; b = Math.max(b, Math.abs(beta(c))); } }); const s4 = f(b, 0, 4);
  c = mk(id, 12); b = 0; let spin = 0; run(c, 3.5, (c) => { c.input.steer = 1; c.input.throttle = 1; b = Math.max(b, Math.abs(beta(c))); if (c.state.vLong < 0) spin = 1; }); const s5 = `${f(b, 0, 4)} ${spin ? 'SPIN' : '  - '}`;
  c = mk(id, 28); let p = 0, reb = 0, st = 0; run(c, 8, (c) => { c.input.brake = 1; p = Math.min(p, pitch(c)); if (c.state.speed < 0.5) { c.input.brake = st < 0.9 ? 1 : 0; reb = Math.max(reb, pitch(c)); if ((st += dt) > 1) return false; } }); const s6 = `${f(p)} ${f(reb)}`;
  c = mk(id, 30); b = 0; run(c, 2.5, (c, t) => { c.input.steer = 0.6; c.input.brake = t > 0.6 ? 1 : 0; if (c.state.speed > 4) b = Math.max(b, Math.abs(beta(c))); }); const s7 = f(b, 0, 4);
  c = mk(id, 20, kerb); let up = 1; b = 0; run(c, 4, (c, t) => { c.input.steer = t < 0.35 ? 1 : 0; hold(c, 20); up = Math.min(up, c.uy); b = Math.max(b, Math.abs(beta(c))); }, kerb); const s8 = `${f(up, 2, 5)} ${f(b, 0, 3)}`;
  c = mk(id, 30, crest); up = 1; b = 0; run(c, 4, (c) => { hold(c, 30); up = Math.min(up, c.uy); b = Math.max(b, Math.abs(beta(c))); }, crest); const s9 = `${f(up, 2, 5)} ${f(b, 0, 3)}`;
  c = mk(id, 0, hill); const z0 = c.p.z; run(c, 5, () => {}, hill); const s10 = f(c.p.z - z0, 2);
  c = mk(id, 36); up = 1; run(c, 4, (c, t) => { c.input.steer = Math.floor(t / 0.45) & 1 ? 1 : -1; c.input.handbrake = t > 1 && t < 1.4 ? 1 : 0; up = Math.min(up, c.uy); }); const s11 = f(up, 2, 5);
  console.log(id.padEnd(18), '|       ', s1, '|                 ', s2, '|   ', s3, '| ', s4, '|   ', s5, '|    ', s6, '  |       ', s7, '|', s8, ' |', s9, '  |   ', s10, '|', s11);
}
