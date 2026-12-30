// Cost of the scoring and nitro systems per physics step with 64 cars around the player, and the garbage they leave (by allocation site,
// from V8's sampling heap profiler, so that the bench itself does not count).      node tools/gameplay/bench.mjs
import { Session } from 'node:inspector/promises';
import { DT, FakeGame, FakeTraffic, makeCar } from './lib.mjs';
import { ScoreSystem } from '../../src/gameplay/scoring.ts';
import { NitroSystem } from '../../src/gameplay/nitro.ts';

const CARS = 64, LANE = 3.4;
async function scene(dense) {
  const game = new FakeGame(), traffic = new FakeTraffic(), car = makeCar(); game.player = car; car.input.nitro = false; car.state.nitro = 0.5; game.byName.set('traffic', traffic); game.byName.set('vehicles', { name: 'vehicles', list: [car] });
  // 4 lanes per direction around the player; `dense` squeezes them so that many cars are within a few metres all the time (worst case)
  const span = dense ? 90 : 320, z0 = [], v0 = []; for (let i = 0; i < CARS; i++) { const lane = i % 8, on = lane > 3, v = traffic.add(() => [0, 0, 0, 0, 0]); v.pos.x = (lane - 3.5) * (dense ? 2.9 : LANE); v.yaw = on ? Math.PI : 0; z0.push((Math.floor(i / 8) / (CARS / 8)) * span * 2 - span + lane * 7); v0.push(on ? -(18 + lane) : 18 + lane * 2); v.vel.set(0, 0, v0[i]); }
  let t = 0, px = 0, pz = 0; const s = car.state; s.vel.set(0, 0, 0);
  const move = () => { // weaving at 200 km/h
    t += DT; const a = 0.10 * Math.sin(t * 1.3), v = 55; px += Math.sin(a) * v * DT; pz += Math.cos(a) * v * DT; s.pos.x = px; s.pos.z = pz; s.yaw = a; s.fwd.x = Math.sin(a); s.fwd.z = Math.cos(a); s.left.x = s.fwd.z; s.left.z = -s.fwd.x; s.vel.x = s.fwd.x * v; s.vel.z = s.fwd.z * v; s.vLong = v; s.speed = v; s.yawRate = 0.13 * Math.cos(t * 1.3); s.slipAngle = 0;
    for (let i = 0; i < CARS; i++) { const c = traffic.views[i]; let z = z0[i] + v0[i] * DT; const d = z - pz; if (d > span) z -= span * 2; else if (d < -span) z += span * 2; z0[i] = z; c.pos.z = z; }
  };
  const score = new ScoreSystem(), nitro = new NitroSystem(); await game.add(score); await game.add(nitro); let tricks = 0; game.events.on('score', () => { tricks++; });
  return { move, rules: () => { nitro.fixedUpdate(DT); score.postStep(DT); }, tricks: () => tricks };
}
async function garbage(run, steps) { // bytes allocated below run(), split into the rules (our files and the built-ins they call) and the bench
  const ses = new Session(); ses.connect(); await ses.post('HeapProfiler.startSampling', { samplingInterval: 512, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true }); for (let i = 0; i < steps; i++) run();
  const { profile } = await ses.post('HeapProfiler.stopSampling'); ses.disconnect(); let ours = 0; const walk = (n, inside) => { const here = inside || /src\/gameplay\//.test(n.callFrame.url); if (here) ours += n.selfSize; for (const c of n.children) walk(c, here); }; walk(profile.head, false); return ours / steps;
}
const N = 60000, rows = [];
for (const [name, dense] of [['motorway, 64 cars within 320 m', false], ['worst case, 64 cars within 90 m', true]]) {
  const s = await scene(dense), full = () => { s.move(); s.rules(); }; for (let i = 0; i < 40000; i++) full();                                                         // warm up
  const time = (f) => { const t0 = performance.now(); for (let i = 0; i < N; i++) f(); return (performance.now() - t0) / N; }, all = time(full), base = time(s.move);
  const each = []; for (let i = 0; i < 40000; i++) { s.move(); const t0 = performance.now(); s.rules(); each.push(performance.now() - t0); } each.sort((a, b) => a - b); const n0 = s.tricks(), M = 150000, bytes = await garbage(full, M), tricks = s.tricks() - n0;
  rows.push({ scene: name, 'us per step': +((all - base) * 1000).toFixed(1), 'median us': +(each[20000] * 1000).toFixed(1), '99 % below us': +(each[39600] * 1000).toFixed(1), 'bytes per step': +bytes.toFixed(1), 'tricks per minute': Math.round((tricks / (M * DT)) * 60) });
}
console.table(rows); const bad = rows.some((r) => r['us per step'] > 50); console.log(bad ? 'OVER BUDGET (50 us per step)' : 'within budget (50 us per step)'); process.exit(bad ? 1 : 0);
