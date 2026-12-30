// Drifts, spins, jumps, speed, mayhem: synthetic drives, exact counts.
import { DT, eq, note, ok, rig, test } from './lib.mjs';
import { driftRate } from '../../src/gameplay/tricks.ts';
const DEG = Math.PI / 180;
/** Drive described by speed v(t), turn rate of the path w(t), drift angle b(t) (+ = nose left of travel) and extras x(t). Integrated once, then looked up. */
export function drive(T, { v = () => 20, w = () => 0, b = () => 0, extra, x = 0, z = 0, dir = 0 }) {
  const out = []; let th = dir; for (let i = 0; i <= Math.ceil(T / DT) + 2; i++) { const t = i * DT, s = v(t); out.push([x, z, th + b(t), Math.sin(th) * s, Math.cos(th) * s, extra?.(t) ?? {}]); x += Math.sin(th) * s * DT; z += Math.cos(th) * s * DT; th += w(t) * DT; }
  return (t) => out[Math.min(out.length - 1, Math.round(t / DT))];
}
/** 0 -> 1 -> 0 with soft flanks: rises at a, falls at b. */
const hold = (t, a, b, r = 0.35) => Math.max(0, Math.min(1, (t - a) / r, (b - t) / r));
const kinds = (r) => r.of('score').map((e) => e.kind).join(' ');
const hit = (r, o) => r.game.events.emit('impact', { id: r.car.id, info: { point: r.car.state.pos, normal: r.car.state.left, local: { x: 0.9, y: 0.4, z: 0, ...o.local }, localDir: r.car.state.left, impulse: 1000, dv: 1, speed: 1, slide: 10, against: 'barrier', otherId: -1, ...o, local: { x: 0.9, y: 0.4, z: 0, ...o.local } } });
/** Runs one drive to its end and lets the chain bank. */
const run = async (T, d, each) => { const r = await rig(); r.path = drive(T, d); r.run(T, each); r.rest(); return r; };

test('one clean drift: start, end, points, tidy exit', async () => {
  const r = await run(7, { v: () => 20, w: () => 0.35, b: (t) => 35 * DEG * hold(t, 1, 5) }); eq(r.count('driftStart'), 1, 'start'); eq(r.count('driftEnd'), 1, 'end'); eq(kinds(r), 'drift cleanExit', 'popups'); const e = r.of('driftEnd')[0]; eq(e.crashed, false, 'crashed');
  ok(Math.abs(e.maxAngle / DEG - 35) < 0.5, 'angle ' + e.maxAngle / DEG); ok(e.time > 3.3 && e.time < 4.1, 'time ' + e.time); note(`4 s at 35 deg and 72 km/h: ${e.score} points`); ok(r.count('drift') > 25 && r.count('drift') < 60, 'live events at about 10 Hz: ' + r.count('drift'));
  const fast = await run(7, { v: () => 40, w: () => 0.3, b: (t) => 50 * DEG * hold(t, 1, 5) }); ok(fast.of('driftEnd')[0].score > 2 * e.score, 'faster and wider pays more: ' + fast.of('driftEnd')[0].score); note(`4 s at 50 deg and 144 km/h: ${fast.of('driftEnd')[0].score} points`);
});
test('normal cornering is no drift, neither is a wobble or a slide at walking pace', async () => {
  for (const d of [{ v: () => 40, w: () => 0.3, b: () => 7 * DEG }, { v: () => 30, b: (t) => 12 * DEG * Math.sin(t * 5) }, { v: () => 6, b: () => 40 * DEG }, { v: () => 30, b: (t) => 25 * DEG * hold(t, 1, 1.18, 0.05) }]) { const r = await run(6, d); eq(r.count('driftStart') + r.count('score'), 0, JSON.stringify(kinds(r))); }
});
test('left-right-left links into one drift', async () => {
  const seq = (t) => { const k = Math.floor(t / 1.6), f = (t % 1.6) / 0.45; const s = k % 2 ? -1 : 1; return t < 1 ? 0 : s * Math.min(1, f) - s * Math.max(0, 1 - f) * (k > 0 ? 1 : 0); };
  const r = await run(9.5, { v: () => 24, b: (t) => 36 * DEG * (t < 0.6 || t > 8 ? 0 : seq(t)) }); eq(r.count('driftStart'), 1, 'drifts'); eq(r.count('score', 'link'), 4, 'links: ' + kinds(r)); eq(r.count('score', 'drift'), 1, 'drift popup');
  const same = await run(7, { v: () => 24, w: () => 0.3, b: (t) => 36 * DEG * hold(t, 0.6, 6) }); ok(r.of('driftEnd')[0].score > same.of('driftEnd')[0].score, 'links pay');
});
test('a short straight keeps the drift alive, a long one ends it', async () => {
  const two = (gap) => run(6 + gap, { v: () => 22, w: () => 0.2, b: (t) => 33 * DEG * (hold(t, 0.5, 2.5, 0.2) + hold(t, 2.5 + gap, 4.5 + gap, 0.2)) }); eq((await two(0.4)).count('driftStart'), 1, '0.4 s'); eq((await two(1.2)).count('driftStart'), 2, '1.2 s');
});
test('drifting past a barrier: the tail may kiss it, the nose may not', async () => {
  const d = { v: () => 25, w: () => 0.25, b: (t) => 38 * DEG * hold(t, 0.8, 6) }; let mult = 0;
  const tail = await run(7.5, d, () => {}); const times = [2, 2.2, 2.4, 4]; const r = await rig(); r.path = drive(7.5, d); let i = 0; r.run(7.5, (t) => { if (i < times.length && t >= times[i]) { i++; const m = r.score.chain.mult; hit(r, { dv: 1.6, local: { z: -2 } }); if (r.score.chain.mult < m) mult++; } }); r.rest();
  eq(r.count('score', 'wallTap'), 2, 'wall taps (three contacts in half a second are one)'); eq(mult, 0, 'multiplier lost'); eq(r.count('driftEnd'), 1, 'drift goes on'); ok(r.of('comboBank')[0].points > tail.of('comboBank')[0].points, 'worth more than without');
  const n = await rig(); n.path = drive(7.5, d); let done = false, before = 0, after = 0; n.run(7.5, (t) => { if (!done && t > 3) { done = true; before = n.score.chain.mult; hit(n, { dv: 2.4, local: { z: 2 } }); after = n.score.chain.mult; } }); n.rest(); eq(n.count('score', 'wallTap'), 0, 'nose first'); ok(after < before, `nose costs multiplier: ${before} -> ${after}`); eq(n.count('comboLost'), 0, 'but not the chain');
  const s = await rig(); s.path = drive(7.5, d); s.run(7.5, (t, k) => { if (t > 2 && t < 4 && k % 6 === 0) { const p = s.car.state; s.game.events.emit('scrape', { id: s.car.id, point: { x: p.pos.x - p.fwd.x * 2, y: 0.4, z: p.pos.z - p.fwd.z * 2 }, normal: p.left, speed: 20, against: 'barrier' }); } }); ok(s.count('score', 'wallTap') === 2, 'two seconds of rubbing: ' + s.count('score', 'wallTap'));
});
test('a crash in the middle of a drift: everything is gone, exactly once', async () => {
  const d = { v: () => 25, w: () => 0.25, b: (t) => 38 * DEG * hold(t, 0.8, 6) }; let done = false; const r = await rig(); r.path = drive(3.01, d); r.run(3, (t) => { if (!done && t > 2.9) { done = true; hit(r, { dv: 14, local: { z: 2 } }); r.game.events.emit('crash', { id: r.car.id, info: null, severity: 1 }); } });
  eq(r.count('comboLost'), 1, 'lost'); ok(r.of('comboLost')[0].points > 1.5 * driftRate(38 * DEG, 25), 'value of the loss ' + r.of('comboLost')[0].points); eq(r.count('driftEnd'), 1, 'drift ended'); eq(r.of('driftEnd')[0].score, 0, 'score'); eq(r.of('driftEnd')[0].crashed, true, 'crashed'); r.rest(); eq(r.count('comboBank'), 0, 'nothing to bank'); eq(r.count('score', 'drift'), 0, 'no popup');
});
test('repeated drifts: the running value already contains the anti-farming, nothing drops when the drift is over', async () => {
  const d = { v: () => 45, w: () => 0, b: (t) => 40 * DEG * [1, 4, 7, 10, 13].reduce((a, t0) => a + hold(t, t0, t0 + 1.8), 0) }, r = await rig(); r.path = drive(17, d); let before = 0, checked = 0;
  r.game.events.on('driftEnd', () => { before = r.score.chain.points + r.score.chain.live; }); r.game.events.on('score', (e) => { if (e.kind !== 'drift') return; const c = r.score.chain, now = c.points; checked++; ok(Math.abs(now - before) <= 6, `drift ${checked}: ${before.toFixed(0)} -> ${now}`); });
  r.run(16.9); ok(checked === 5, checked + ' drifts'); const pay = r.of('score', 'drift').map((e) => e.points); ok(pay[4] < 0.95 * pay[0] && pay[4] > 0.5 * pay[0], 'worth less, but not worthless: ' + pay.join(', '));
});
test('being knocked sideways is not a drift', async () => {
  const r = await rig(); let sent = false; r.path = drive(5, { v: () => 25, b: (t) => 30 * DEG * hold(t, 2, 2.55, 0.05) }); r.run(5, (t) => { if (!sent && t > 1.98) { sent = true; hit(r, { dv: 3, against: 'traffic', otherId: 5 }); } }); eq(r.count('driftStart'), 0, 'drift');
});
test('spinning out ends the drift and pays less', async () => {
  const r = await run(5, { v: (t) => 25 - 4 * Math.max(0, t - 2), b: (t) => (t < 1 ? 0 : t < 2.2 ? 40 * DEG * Math.min(1, (t - 1) / 0.3) : (40 + 220 * Math.min(1, (t - 2.2) / 1.2)) * DEG) }); eq(r.count('driftEnd'), 1, 'end'); const full = await run(5, { v: () => 25, b: (t) => 40 * DEG * hold(t, 1, 2.6, 0.3) }); ok(r.of('driftEnd')[0].score < 0.75 * full.of('driftEnd')[0].score, `${r.of('driftEnd')[0].score} against ${full.of('driftEnd')[0].score}`);
});

const jump = (T0, air, o = {}) => ({ v: () => o.v ?? 35, b: (t) => (o.b ?? 0) * DEG * hold(t, T0 + air - 0.3, T0 + air + 0.6, 0.1), extra: (t) => { const u = t - T0; if (u < 0 || u > air) return { grounded: u > 0 && o.slow && u < air + 0.3 ? 2 : 4 }; return { grounded: 0, y: 4.9 * u * (air - u), vy: 4.9 * (air - 2 * u), roll: o.roll ? (o.roll * DEG * u) / air : 0 }; } });
test('jumps: air time, perfect landing, hops and bad landings', async () => {
  const r = await run(5, jump(1, 1.5)); eq(kinds(r), 'air landing', 'clean jump'); eq((await run(4, jump(1, 0.3))).count('score'), 0, 'hop'); eq(kinds(await run(5, jump(1, 1.5, { slow: true }))), 'air', 'wheels one after the other'); eq(kinds(await run(5, jump(1, 1.5, { b: 25 }))).replace(' drift', ''), 'air', 'crooked');
  const roof = await run(5, { v: () => 20, extra: (t) => (t > 1 && t < 2 ? { grounded: 0, y: 3 } : { grounded: t < 1 ? 4 : 0, roll: t < 1 ? 0 : Math.PI, y: 0 }) }); eq(roof.count('score'), 0, 'on the roof');
  const big = await run(8, jump(1, 3)); ok(big.of('score')[0].points > 3 * r.of('score')[0].points, 'three seconds pay more'); note(`jumps: 1.5 s ${r.of('score')[0].points}, 3 s ${big.of('score')[0].points} points`);
});
test('barrel roll and flat spin', async () => {
  const go = async (set) => { const r = await rig(); r.path = drive(5, jump(1, 1.6, { v: 30 })); const step = r.game.step.bind(r.game); r.game.step = () => { const s = r.car.state; if (s.grounded === 0) set(s); step(); }; r.run(5); return r; };
  const roll = await go((s) => s.angVel.set(s.fwd.x, s.fwd.y, s.fwd.z).multiplyScalar((Math.PI * 2) / 1.6)); eq(roll.count('score', 'roll'), 1, 'roll: ' + kinds(roll)); const flat = await go((s) => s.angVel.set(0, 3.2, 0)); eq(flat.count('score', 'airSpin'), 1, 'spin: ' + kinds(flat)); eq(flat.count('score', 'roll') + flat.count('score', 'flip'), 0, 'only a spin');
});
test('two wheels', async () => {
  const lean = (a, b, deg) => ({ v: () => 20, extra: (t) => (t > a && t < b ? { grounded: [false, true, false, true], roll: deg * DEG } : {}) }); const r = await run(5, lean(1, 3, 28)); eq(kinds(r), 'twoWheels', 'two seconds'); eq((await run(4, lean(1, 1.5, 28))).count('score'), 0, 'half a second'); eq((await run(4, lean(1, 3, 6))).count('score'), 0, 'just a lifted wheel');
});
test('180, J-turn, 360, and a hairpin that is none of them', async () => {
  // handbrake turn: the car keeps sliding along its old path while the nose comes round, stops, and drives back
  const half = (t, a, d) => Math.max(0, Math.min(1, (t - a) / d)), ease = (x) => x * x * (3 - 2 * x);
  const u = await rig(); u.path = (t) => { const v = t < 1 ? 20 : Math.max(-14, 20 - 14 * (t - 1)); let z = t < 1 ? 20 * t : 20 + 20 * (t - 1) - 7 * (t - 1) ** 2; if (20 - 14 * (t - 1) < -14) { const t1 = 1 + 34 / 14; z = 20 + 20 * (t1 - 1) - 7 * (t1 - 1) ** 2 - 14 * (t - t1); } return [0, z, Math.PI * ease(half(t, 1, 1.1)), 0, v]; }; u.run(5); u.rest(); eq(u.count('score', 'spin180'), 1, 'handbrake turn: ' + kinds(u)); eq(u.count('score', 'jTurn') + u.count('score', 'spin360'), 0, 'nothing else');
  const j = await rig(); j.path = (t) => [0, -12 * t, Math.PI * ease(half(t, 1, 0.9)), 0, -12]; j.run(4); j.rest(); eq(j.count('score', 'jTurn'), 1, 'J-turn: ' + kinds(j)); eq(j.count('score', 'spin180'), 0, 'not a 180');
  const f = await rig(); f.path = (t) => [0, 30 * t, 2 * Math.PI * ease(half(t, 1, 1.5)), 0, 30]; f.run(4); f.rest(); eq(f.count('score', 'spin360'), 1, '360: ' + kinds(f));
  const h = await run(6, { v: () => 13, w: (t) => (t > 1 && t < 3 ? Math.PI / 2 : 0), b: (t) => 45 * DEG * hold(t, 0.8, 3, 0.3) }); eq(h.count('score', 'spin180') + h.count('score', 'jTurn') + h.count('score', 'spin360'), 0, 'drifted hairpin: ' + kinds(h));
});
test('donuts on the spot fade out', async () => {
  const r = await run(26, { v: (t) => (t > 0.5 && t < 25 ? 6 : 0.1), w: (t) => (t > 0.5 && t < 25 ? 2.6 : 0), b: (t) => 40 * DEG * hold(t, 0.5, 25) }); const d = r.of('score', 'donut'); ok(d.length >= 6, 'donuts ' + d.length); ok(d[0].points >= 100, 'first ' + d[0].points); const last = d.at(-1).points; ok(last < 0.2 * d[0].points, `last ${last} of ${d[0].points}`);
  const total = r.of('comboBank').reduce((a, e) => a + e.points, 0) / 25; note(`25 s of donuts on one spot: ${Math.round(total * 60)} points per minute`); const real = await run(26, { v: () => 24, w: (t) => 0.5 * Math.sin(t * 0.9), b: (t) => 36 * DEG * Math.sin(t * 0.9) }); const rt = real.of('comboBank').reduce((a, e) => a + e.points, 0) / 25; note(`25 s of linked drifting down a road: ${Math.round(rt * 60)} points per minute`); ok(rt > 4 * total, 'driving somewhere pays more');
});
test('burnout', async () => {
  const b = (T) => ({ v: () => 0.2, extra: (t) => (t > 1 && t < 1 + T ? { slide: 14 } : { slide: 0 }) }); const go = async (T, throttle = 1) => { const r = await rig(); r.car.state.throttle = throttle; r.path = drive(T + 2, b(T)); r.run(T + 2); r.rest(); return r; }; eq(kinds(await go(3)), 'burnout', 'three seconds'); eq((await go(1)).count('score'), 0, 'a spinning start'); eq((await go(3, 0)).count('score'), 0, 'without throttle');
});
test('speed marks once per approach, flat out fades', async () => {
  const v = (t) => (t < 20 ? 4.6 * t : t < 24 ? 92 : t < 30 ? 92 - 6 * (t - 24) : t < 36 ? 56 + 6 * (t - 30) : t < 60 ? 92 - 2.2 * (t - 36) : 40); const r = await rig(); r.path = drive(66, { v }); r.run(66); r.rest(); eq(r.of('score', 'milestone').map((e) => e.label).join(','), '200 KM/H,250 KM/H,300 KM/H CLUB,300 KM/H CLUB', 'marks');
  const f = await rig(); f.path = drive(60, { v: () => 64 }); f.run(60); f.rest(); const p = f.of('score', 'flatOut').map((e) => e.points); ok(p.length >= 2 && p.at(-1) < p[0], 'flat out ' + p); const minute = f.of('comboBank').reduce((a, e) => a + e.points, 0); note(`one minute with the throttle pinned on an empty road: ${minute} points`); ok(minute < 3500, 'holding one key is no career: ' + minute);
  const m = await rig(); m.game.settings.v.units = 'mph'; m.path = drive(12, { v: (t) => 5 * t }); m.run(12); eq(m.of('score', 'milestone')[0].label, '120 MPH', 'miles');
});
test('smash chains and takedowns', async () => {
  const r = await rig(); r.path = drive(20, { v: () => 20 }); let n = 0; r.run(8, (t) => { if (n < 12 && t > 1 + n * 0.3) { n++; r.game.events.emit('propHit', { type: 'cone', pos: r.car.state.pos, speed: 20, mass: 8 }); } }); r.rest(); eq(r.of('score', 'smash').map((e) => e.label.replace(/^[^S].*|^S[^M].*/, 'first')).slice(1).join(','), 'SMASH x3,SMASH x6,SMASH x10', 'popups'); eq(r.of('comboBank')[0].count, 12, 'all twelve count');
  const k = await rig(); k.path = drive(20, { v: () => 30 }); let m = 0; k.run(9, (t) => { if (m < 3 && t > 1 + m * 2) { m++; k.game.events.emit('takedown', { otherId: m, kind: 'traffic', pos: k.car.state.pos, speed: 25 }); } }); const e = k.of('score', 'takedown'); eq(e.length, 3, 'takedowns'); eq(e[1].label, 'DOUBLE TAKEDOWN', 'second'); eq(e[2].label, 'TRIPLE TAKEDOWN', 'third'); ok(e[2].points > e[0].points, 'worth more in a row');
  const p = await rig(); p.path = drive(9, { v: () => 30 }); let q = false; p.run(6, (t) => { if (!q && t > 1) { q = true; p.game.events.emit('pursuit', { state: 'evaded', heat: 3, units: 0 }); } }); eq(p.count('score', 'escape'), 1, 'escape');
});
test('wrong way: against the flow on a real road, not when the road is ours', async () => {
  const roadGame = async (lateral, dir, o = {}) => { const r = await rig(); r.game.world = { data: { edges: [{ id: 0, profile: 0, oneway: !!o.oneway }], profiles: [{ cls: o.cls ?? 'avenue', lanesF: 2, lanesB: o.oneway ? 0 : 2, median: 2 }] }, roads: { nearest: (x, z, d, out) => { Object.assign(out, { edge: 0, dist: 0, along: z, lateral: x, heading: 0, onRoad: true }); return true; } } }; if (o.traffic) for (let i = 0; i < 30; i++) r.traffic.add((t) => [lateral + 3.4, i * 60 - 25 * t, Math.PI, 0, -25]); r.path = drive(8, { v: () => 28, x: lateral, dir: dir > 0 ? 0 : Math.PI }); r.run(6); r.path = () => [lateral, 0, 0, 0, 0]; r.run(6); return r; };
  eq((await roadGame(4, 1)).count('score', 'wrongWay'), 1, 'left half, driving forward'); eq((await roadGame(-4, 1)).count('score', 'wrongWay'), 0, 'own half'); eq((await roadGame(-4, -1)).count('score', 'wrongWay'), 1, 'right half, driving back'); eq((await roadGame(0, -1, { oneway: true })).count('score', 'wrongWay'), 1, 'one-way street'); eq((await roadGame(4, 1, { cls: 'runway' })).count('score', 'wrongWay'), 0, 'runway');
  const a = (await roadGame(4, 1)).of('score', 'wrongWay')[0].points, b = (await roadGame(4, 1, { traffic: true })).of('score', 'wrongWay')[0].points; ok(b > 1.8 * a, `with oncoming traffic ${b}, empty road ${a}`);
});
