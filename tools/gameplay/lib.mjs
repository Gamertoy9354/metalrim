// Headless rig for the gameplay logic: a game without renderer or physics, cars and traffic that follow given trajectories, an event log, a mini test runner.
import { Quaternion, Vector3 } from 'three';
import { EventBus } from '../../src/core/events.ts';
import { SaveSystem, freshProfile } from '../../src/core/save.ts';
import { Settings, DEFAULTS } from '../../src/core/settings.ts';
import { ScoreSystem } from '../../src/gameplay/scoring.ts';

export const DT = 1 / 120;
const wrap = (a) => { a = (a + Math.PI) % (Math.PI * 2); if (a < 0) a += Math.PI * 2; return a - Math.PI; };

export class FakeGame {
  events = new EventBus(); save = new SaveSystem(); settings = new Settings(); mode = 'drive'; player = null; world = null; time = 0; paused = false; systems = []; byName = new Map();
  constructor() { this.settings.v = { ...DEFAULTS }; this.save.p = freshProfile(); this.save.touch = () => { this.save.touched = (this.save.touched ?? 0) + 1; }; }
  get(name) { return this.byName.get(name); }
  async add(s) { await s.init?.(this); this.systems.push(s); this.byName.set(s.name, s); return s; }
  step(dt = DT) { for (const s of this.systems) s.fixedUpdate?.(dt); this.move?.(dt); for (const s of this.systems) s.postStep?.(dt); this.time += dt; }
  frame(dt = 1 / 60) { for (const s of this.systems) s.update?.(dt, dt); }
}

let nextId = 1;
/** A car with a complete VehicleState, but without any physics: put() places it. */
export function makeCar(o = {}) {
  const v = () => new Vector3(), half = o.half ?? [0.9, 0.62, 2.2];
  const wheels = Array.from({ length: 4 }, () => ({ grounded: true, surface: 0, contact: v(), normal: new Vector3(0, 1, 0), hub: v(), compression: 0.4, steer: 0, camber: 0, spin: 0, omega: 0, load: 3000, slipRatio: 0, slipAngle: 0, slip: 0, slide: 0, fx: 0, fy: 0, temp: 0, brake: 0, detached: false }));
  const car = {
    id: o.id ?? nextId++, kind: o.kind ?? 'player', spec: { id: o.car ?? 'kaido-s14', name: 'Test', cls: o.cls ?? 'C', price: 52000 }, config: null, params: { halfExtents: half, boxCentre: o.centre ?? [0, 0.7, 0], nitro: { capacity: 5, force: 3000, regen: 0.02 } },
    state: { pos: v(), quat: new Quaternion(), rPos: v(), rQuat: new Quaternion(), vel: v(), angVel: v(), fwd: new Vector3(0, 0, 1), left: new Vector3(1, 0, 0), up: new Vector3(0, 1, 0), speed: 0, vLong: 0, vLat: 0, yawRate: 0, yaw: 0, gLong: 0, gLat: 0, gVert: 1, rpm: 3000, gear: 3, shifting: 0, throttle: 0.5, brake: 0, handbrake: 0, clutch: 0, steer: 0, boost: 0, limiter: false, engineLoad: 0.5, wheels, slipAngle: 0, drifting: false, driftTime: 0, grounded: 4, airTime: 0, upside: false, nitro: 0, nitroOn: false, engineOn: true, damage: { body: 0, engine: 0, steer: 0, susp: 0 } },
    input: { steer: 0, throttle: 0, brake: 0, handbrake: 0, clutch: 0, nitro: false, shiftUp: false, shiftDown: false }, assists: {}, teleport() {}, repair() {}, dispose() {},
  };
  return car;
}
/** Pose and velocity (vx, vz in m/s; vy optional). Everything derived from them is filled in the way the simulation would. */
export function put(car, x, z, yaw, vx = 0, vz = 0, o = {}) {
  const s = car.state, old = s.yaw; s.pos.set(x, o.y ?? 0, z); s.vel.set(vx, o.vy ?? 0, vz); s.yaw = wrap(yaw); const f = [Math.sin(yaw), Math.cos(yaw)];
  s.fwd.set(f[0], 0, f[1]); s.left.set(f[1], 0, -f[0]); s.up.set(0, 1, 0); if (o.roll) { s.left.set(f[1] * Math.cos(o.roll), Math.sin(o.roll), -f[0] * Math.cos(o.roll)); s.up.set(-f[1] * Math.sin(o.roll), Math.cos(o.roll), f[0] * Math.sin(o.roll)); }
  s.quat.setFromAxisAngle(new Vector3(0, 1, 0), yaw); s.rPos.copy(s.pos); s.rQuat.copy(s.quat); s.speed = Math.hypot(vx, vz, o.vy ?? 0); s.vLong = vx * f[0] + vz * f[1]; s.vLat = vx * f[1] - vz * f[0];
  s.yawRate = o.yawRate ?? wrap(yaw - old) / DT; s.angVel.set(0, s.yawRate, 0); s.slipAngle = s.speed > 0.5 ? wrap(yaw - Math.atan2(vx, vz)) : 0; const g = o.grounded ?? 4; s.grounded = typeof g === 'number' ? g : g.filter(Boolean).length;
  for (let i = 0; i < 4; i++) { s.wheels[i].grounded = typeof g === 'number' ? i < g : g[i]; s.wheels[i].slide = o.slide ?? Math.abs(s.vLat); }
  s.airTime = s.grounded === 0 ? s.airTime + DT : 0; s.upside = s.up.y < 0; return car;
}

export class FakeTraffic {
  name = 'traffic'; views = []; paths = [];
  /** path(t) -> [x, z, yaw, vx, vz, y?] */
  add(path, o = {}) { const v = { id: o.id ?? this.views.length + 100, pos: new Vector3(), vel: new Vector3(), yaw: 0, half: o.half ?? [0.9, 0.7, 2.25], model: 0, wrecked: !!o.wrecked, kind: o.kind ?? 'civil' }; this.views.push(v); this.paths.push(path); return v; }
  at(t) { for (let i = 0; i < this.views.length; i++) { const p = this.paths[i](t), v = this.views[i]; v.pos.set(p[0], p[5] ?? 0, p[1]); v.yaw = p[2]; v.vel.set(p[3], 0, p[4]); } }
}
/** Straight motion: position (x, z) at t = 0, heading in rad, speed along it. */
export const line = (x, z, yaw, v, y = 0) => { const vx = Math.sin(yaw) * v, vz = Math.cos(yaw) * v; return (t) => [x + vx * t, z + vz * t, yaw, vx, vz, y]; };

/** A complete configuration with nothing in it that costs money. */
export const stockConfig = (carId, o = {}) => ({
  carId, paint: { color: '#c0c4c8', color2: '#333', finish: 'metallic', flake: 0.5, coat: 1, secondary: '#111', secondaryFinish: 'gloss' },
  wheels: { rim: 'stock', rimColor: '#999', rimFinish: 'metallic', lipColor: '#ccc', diaF: 17, diaR: 17, widthF: 1, widthR: 1, tyre: 'street', lettering: 'none', caliper: '#a00', bolts: 'steel' },
  stance: { rideF: 0, rideR: 0, camberF: 0, camberR: 0, offsetF: 0, offsetR: 0, rake: 0 },
  kit: { front: 'stock', skirts: 'stock', rear: 'stock', wing: 'stock', hood: 'stock', roof: 'stock', fenders: 'stock', canards: 'stock', exhaust: 'stock', mirrors: 'stock' },
  glass: { tint: 0.2, color: '#000' }, lights: { head: 'stock', tailSmoke: 0, under: null, underMode: 'solid' }, livery: [], plate: { text: 'RIM 001', style: 'stock' },
  fx: { smoke: 'white', nitro: 'blue', flames: false }, horn: 'stock',
  perf: { engine: 0, intake: 0, exhaust: 0, turbo: 0, gearbox: 0, clutch: 0, tyres: 0, brakes: 0, suspension: 0, weight: 0, nitro: 0, diff: 0, swap: null },
  tune: { final: 0, spread: 0, diffAccel: 0, diffDecel: 0, arbF: 0, arbR: 0, springF: 0, springR: 0, damp: 0, brakeBias: 0, aeroF: 0, aeroR: 0, lock: 0, pressure: 0 }, ...o,
});

/** Game + score system + traffic, with a log of everything that was emitted. */
export async function rig(o = {}) {
  const game = new FakeGame(), traffic = new FakeTraffic(), car = makeCar(o.car), log = []; game.player = car; game.byName.set('traffic', traffic); game.byName.set('vehicles', { name: 'vehicles', list: [car] });
  for (const k of ['nearMiss', 'thread', 'driftStart', 'driftEnd', 'slipstream', 'score', 'combo', 'comboBank', 'comboLost', 'slowmo', 'shake', 'rumble', 'cash', 'rep', 'levelUp', 'unlock', 'collect', 'toast', 'takedown', 'drift']) game.events.on(k, (e) => log.push({ k, t: game.time, ...e }));
  const score = await game.add(new ScoreSystem()); let t = 0, path = o.path ?? (() => [0, 0, 0, 0, 0]);
  const r = {
    game, traffic, car, score, log, get t() { return t; }, set path(p) { path = p; }, traj: null,
    of: (k, kind) => log.filter((e) => e.k === k && (kind === undefined || e.kind === kind)), count: (k, kind) => r.of(k, kind).length,
    run(seconds, each) { const n = Math.round(seconds / DT); for (let i = 0; i < n; i++) { t += DT; const p = path(t); put(car, p[0], p[1], p[2], p[3], p[4], p[5] ?? {}); traffic.at(t); each?.(t, i); game.step(); } return r; },
    /** Lets the chain run out. */
    rest(seconds = 5) { const p = path(t); path = () => [p[0], p[1], p[2], 0, 0]; r.run(seconds); return r; },
  };
  game.move = null; return r;
}

/* ---- brute-force reference: distance of two rectangles from their edges ---- */
const corners = (x, z, yaw, hw, hl) => { const s = Math.sin(yaw), c = Math.cos(yaw); return [[hw, hl], [-hw, hl], [-hw, -hl], [hw, -hl]].map(([a, b]) => [x + a * c + b * s, z - a * s + b * c]); };
const segPoint = (p, a, b) => { const dx = b[0] - a[0], dz = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz))); return Math.hypot(a[0] + dx * t - p[0], a[1] + dz * t - p[1]); };
const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
const inside = (p, q) => { let pos = 0, neg = 0; for (let i = 0; i < 4; i++) { const c = cross(q[i], q[(i + 1) % 4], p); if (c > 0) pos++; else if (c < 0) neg++; } return pos === 0 || neg === 0; };
export function rectGap(a, b) {
  const A = corners(...a), B = corners(...b); for (const p of A) if (inside(p, B)) return 0; for (const p of B) if (inside(p, A)) return 0;
  let d = Infinity; for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { const a0 = A[i], a1 = A[(i + 1) % 4], b0 = B[j], b1 = B[(j + 1) % 4]; if (cross(a0, a1, b0) * cross(a0, a1, b1) < 0 && cross(b0, b1, a0) * cross(b0, b1, a1) < 0) return 0; d = Math.min(d, segPoint(a0, b0, b1), segPoint(b0, a0, a1)); }
  return d;
}

/* ---- mini test runner ---- */
export const results = { passed: 0, failed: 0, notes: [] };
const tests = [];
export const test = (name, fn) => tests.push([name, fn]);
export function eq(actual, expected, what = '') { if (actual !== expected) throw new Error(`${what || 'value'}: expected ${expected}, got ${actual}`); }
export function near(actual, expected, tol, what = '') { if (!(Math.abs(actual - expected) <= tol)) throw new Error(`${what || 'value'}: expected ${expected} +- ${tol}, got ${actual}`); }
export function ok(cond, what) { if (!cond) throw new Error(what); }
export const note = (s) => results.notes.push(s);
export async function runAll(filter = '') {
  for (const [name, fn] of tests) { if (filter && !name.includes(filter)) continue; try { await fn(); results.passed++; if (filter) console.log('ok   ' + name); } catch (e) { results.failed++; console.log(`FAIL ${name}\n     ${e.stack?.split('\n').slice(0, 3).join('\n     ')}`); } }
  return results;
}
