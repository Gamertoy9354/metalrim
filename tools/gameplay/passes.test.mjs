// Near misses, close shaves, threading, oncoming, overtakes, slipstream: exact counts on synthetic trajectories.
import { DT, eq, line, near, note, ok, rectGap, rig, test } from './lib.mjs';
import { RNG } from '../../src/core/rng.ts';

const PW = 0.9, PL = 2.2, OW = 0.9;                                               // half sizes used by the rig
const popups = (r) => r.of('score').filter((e) => e.kind !== 'milestone' && e.kind !== 'flatOut');   // the speed marks (200 km/h ...) are not the subject here
/** Player drives along +z at v; the other car is placed so that the bodies pass each other with the given gap on the given side. */
const pass = async (gap, v, vo, { side = 1, start = 60, phase = 0, half, y = 0, yaw } = {}) => {
  const r = await rig(); r.path = line(0, 0, 0, v); const rel = v - vo, w = half ? half[0] : OW; r.traffic.add(line(side * (PW + w + gap), Math.sign(rel) * start + phase * Math.abs(rel) * DT, yaw ?? (vo < 0 ? Math.PI : 0), Math.abs(vo), y), { half }); r.run((start * 2) / Math.abs(rel)); return r;
};

test('parallel pass: one event per pass, right type, right gap, any sub-frame phase', async () => {
  let worst = 0, n = 0;
  for (const gap of [0.03, 0.1, 0.2, 0.44, 0.46, 0.8, 1.08]) for (const [v, vo] of [[50, 25], [70, 20], [110, 20], [40, -20], [90, -40]]) for (const phase of [0, 0.31, 0.5, 0.77]) for (const side of [1, -1]) {
    const r = await pass(gap, v, vo, { phase, side }), e = r.of('nearMiss'); eq(e.length, 1, `nearMiss gap ${gap} v ${v}/${vo} phase ${phase}`); worst = Math.max(worst, Math.abs(e[0].gap - gap)); n++;
    eq(e[0].side, side, 'side'); eq(e[0].oncoming, vo < 0, 'oncoming'); near(e[0].relSpeed, Math.abs(v - vo), 1e-6, 'relSpeed'); eq(popups(r).length, 1, 'one popup'); eq(popups(r)[0].kind, vo < 0 ? 'oncoming' : gap < 0.45 ? 'closeShave' : 'nearMiss', 'kind');
  }
  ok(worst < 0.002, `gap error ${worst}`); note(`parallel passes: ${n} cases, largest gap error ${(worst * 1000).toFixed(3)} mm`);
});
test('parallel pass: nothing outside the rules', async () => {
  for (const [gap, v, vo, why] of [[1.12, 60, 20, 'too wide'], [1.5, 60, -20, 'too wide'], [0.3, 40, 26, 'relative speed 14 m/s'], [0.3, 30, 29, 'side by side'], [0.3, 8, -20, 'player crawling'], [0.3, 0, -25, 'player parked']]) { const r = await pass(gap, v, vo); eq(r.count('nearMiss'), 0, why); eq(popups(r).length, 0, why + ' (score)'); }
});
test('fires at the closest point, not late', async () => {
  const r = await pass(0.5, 60, 20), e = r.of('nearMiss')[0]; near(e.t, 60 / 40, 0.06, 'time of the event');
  const o = await rig(); o.path = line(0, 0, 0, 40); o.traffic.add(line(PW + PL + 0.4, 80, -Math.PI / 2, 0), {}); o.run(3); const c = o.of('nearMiss'); eq(c.length, 1, 'car standing across'); ok(c[0].t < 80 / 40 + 0.1, 'late: ' + c[0].t);
});
test('against brute force: random crossings, angles and turning cars', async () => {
  const rng = new RNG(7); let hits = 0, misses = 0, worst = 0, contacts = 0; const N = 2500; let swings = 0;
  for (let i = 0; i < N; i++) {
    const v = rng.range(12, 100), vo = rng.range(0, 45), yaw = rng.range(-Math.PI, Math.PI), half = [rng.range(0.8, 1.25), 0.8, rng.range(1.8, 6)], turn = rng.range(-0.25, 0.25), T = 1.2 + rng.range(0, DT);
    // aim: at time T the other centre is `off` to the side of the player and `along` ahead
    const off = rng.range(-6, 6), along = rng.range(-3, 3), ox = (t) => { const s = t - T; return [off + Math.sin(yaw) * vo * s, v * T + along + Math.cos(yaw) * vo * s, yaw + turn * s, Math.sin(yaw) * vo, Math.cos(yaw) * vo]; };
    const rel = Math.hypot(Math.sin(yaw) * vo, Math.cos(yaw) * vo - v);
    const r = await rig(); r.path = line(0, 0, 0, v); r.traffic.add(ox, { half }); r.run(2.4);
    // reference: sampled at 480 Hz, every local minimum refined by ternary search
    const at = (t) => { const o = ox(t); return rectGap([0, v * t, 0, PW, PL], [o[0], o[1], o[2], half[0], half[2]]); }, mins = []; let g = Infinity, p2 = Infinity, p1 = Infinity;
    for (let t = 0.6; t < 2.0; t += 1 / 480) { const d = at(t); if (p1 <= p2 && p1 <= d) { let a = t - 2 / 480, b = t; for (let k = 0; k < 24; k++) { const m = a + (b - a) / 3, q = b - (b - a) / 3; if (at(m) < at(q)) b = q; else a = m; } mins.push(at((a + b) / 2)); } p2 = p1; p1 = d; g = Math.min(g, d); } g = Math.min(g, ...mins);
    const e = r.of('nearMiss'); if (g === 0) { contacts++; eq(e.length, 0, `case ${i}: contact must not count`); continue; }
    const borderline = Math.abs(g - 1.1) < 0.01 || Math.abs(rel - 15) < 0.01; if (borderline) continue;
    const want = g < 1.1 && rel > 15 ? 1 : 0; ok(e.length <= 1, `case ${i}: double count`); if (e.length !== want) throw new Error(`case ${i}: gap ${g.toFixed(3)} rel ${rel.toFixed(1)} v ${v.toFixed(1)}/${vo.toFixed(1)} yaw ${yaw.toFixed(2)}: expected ${want}, got ${e.length}`);
    if (want) { hits++; worst = Math.max(worst, Math.min(...mins.map((m) => Math.abs(e[0].gap - m)))); if (Math.abs(e[0].gap - g) > 0.01) swings++; } else misses++;
  }
  ok(worst < 0.012, `gap error ${worst}`); ok(swings <= 3, `${swings} passes measured at the wrong minimum`); note(`random passes against brute force: ${N} (${hits} near misses, ${misses} clean, ${contacts} contacts), every one counted correctly, largest gap error ${(worst * 1000).toFixed(1)} mm, ${swings} long vehicle(s) that swung closer a second time`);
});
test('threading: both sides within 0.35 s, once, and only when it is tight', async () => {
  const run = async (gl, gr, delay, v = 60, vo = 20) => { const r = await rig(); r.path = line(0, 0, 0, v); r.traffic.add(line(PW + OW + gl, 60, 0, vo)); r.traffic.add(line(-(PW + OW + gr), 60 + delay * (v - vo), 0, vo)); r.run(3.5); return r; };
  for (const d of [0, 0.1, 0.2, 0.33]) { const r = await run(0.5, 0.6, d); eq(r.count('thread'), 1, `delay ${d}`); eq(r.count('nearMiss'), 2, 'both near misses are reported'); eq(r.count('score', 'thread'), 1, 'thread popup'); eq(popups(r).length, 2, 'near miss + thread'); near(r.of('thread')[0].gap, 1.1, 0.003, 'total gap'); }
  for (const d of [0.37, 0.6]) eq((await run(0.5, 0.6, d)).count('thread'), 0, `delay ${d}`);
  eq((await run(1.65, 1.65, 0)).count('thread'), 0, 'two cars in the outer lanes'); eq((await run(1.3, 1.4, 0)).count('thread'), 1, 'narrow but no near miss'); eq((await run(0.4, 2.1, 0)).count('thread'), 0, 'one side open');
  const same = await rig(); same.path = line(0, 0, 0, 60); for (const z of [60, 66]) same.traffic.add(line(PW + OW + 0.6, z, 0, 20)); same.run(3); eq(same.count('thread'), 0, 'two cars on the same side'); eq(same.count('nearMiss'), 2, 'two cars on the same side count one by one');
  // three pairs in a row: every pair once
  const three = await rig(); three.path = line(0, 0, 0, 60); for (let i = 0; i < 3; i++) for (const s of [1, -1]) three.traffic.add(line(s * (PW + OW + 0.7), 60 + i * 30 + (s > 0 ? 0 : 3), 0, 20)); three.run(5); eq(three.count('thread'), 3, 'three gates'); eq(three.count('nearMiss'), 6, 'six cars');
});
test('parked in a queue with traffic rushing by: silence', async () => {
  const r = await rig(); r.path = () => [0, 0, 0, 0, 0]; r.traffic.add(() => [0, 5.4, 0, 0, 0]); r.traffic.add(() => [0, -5.3, 0, 0, 0]); r.traffic.add(() => [-2.6, 0.5, 0, 0, 0]);
  for (let i = 0; i < 40; i++) { r.traffic.add(line(PW + OW + 0.5, 100 + i * 26, Math.PI, 26)); r.traffic.add(line(-(PW + OW + 0.6) - 2.7, -120 - i * 30, 0, 30)); }
  r.run(40); eq(r.count('nearMiss') + r.count('score') + r.count('thread'), 0, 'events while parked');
});
test('stop and go in a queue: silence', async () => {
  const r = await rig(); let z = 0; const v = (t) => Math.max(0, 6 * Math.sin(t * 0.8)); const cars = [5.6, -5.6, 11.2]; const pos = []; for (let i = 0; i <= 120 * 62; i++) { pos.push(z); z += v(i * DT) * DT; } const at = (t) => pos[Math.min(pos.length - 1, Math.round(t / DT))];
  r.path = (t) => [0, at(t), 0, 0, v(t)]; for (const c of cars) r.traffic.add((t) => [0, at(Math.max(0, t - (c > 0 ? 0 : 0.3))) + c, 0, 0, v(t)]); for (const c of [0, 6, -6]) r.traffic.add((t) => [2.9, at(Math.max(0, t - 0.5)) * 0.9 + c, 0, 0, v(t - 0.5)]);
  r.run(60); eq(r.log.filter((e) => e.k === 'score' || e.k === 'nearMiss').length, 0, 'events in stop and go');
});
test('blasting past a standing queue: every car exactly once', async () => {
  const r = await rig(); r.path = line(0, 0, 0, 33); for (let i = 0; i < 12; i++) r.traffic.add(line(PW + OW + 0.8, 60 + i * 6.2, 0, 0)); r.run(5); eq(r.count('nearMiss'), 12, 'near misses');
});
test('a long truck is one near miss, a yo-yo with the same car within 1.5 s too', async () => {
  const truck = await pass(0.7, 60, 22, { half: [1.25, 1.6, 6.5], start: 80 }); eq(truck.count('nearMiss'), 1, 'truck');
  // sine-shaped relative motion: passes the same car every `period / 2` seconds at up to 40 m/s
  for (const [half, want] of [[0.9, 3], [1.7, 5]]) { const r = await rig(); r.path = line(0, 0, 0, 60); const A = (40 * half) / Math.PI; r.traffic.add((t) => [PW + OW + 0.6, 60 * t + A * Math.cos((Math.PI * t) / half), 0, 0, 60 - ((A * Math.PI) / half) * Math.sin((Math.PI * t) / half)]); r.run(half * 5); eq(r.count('nearMiss'), want, `same car every ${half} s, five passes`); }
});
test('contact spoils the pass; a scratch reported by the physics does, too', async () => {
  const r = await pass(-0.05, 60, 20); eq(r.count('nearMiss'), 0, 'overlap'); eq(popups(r).length, 0, 'overlap popup');
  const q = await rig(); q.path = line(0, 0, 0, 60); const v = q.traffic.add(line(PW + OW + 0.02, 60, 0, 20)); let sent = false; q.run(3, (t) => { if (!sent && t > 1.5) { sent = true; q.game.events.emit('impact', { id: q.car.id, info: { point: v.pos, normal: v.pos, local: { x: 0.9, y: 0.5, z: 1 }, localDir: v.pos, impulse: 900, dv: 0.6, speed: 1, slide: 40, against: 'traffic', otherId: v.id } }); } }); eq(q.count('nearMiss'), 0, 'mirror contact');
});
test('other decks, teleports and recycled ids', async () => {
  for (const y of [5, 7, -6]) { const r = await pass(0.4, 60, 20, { y }); eq(r.count('nearMiss'), 0, `car ${y} m above`); } eq((await pass(0.4, 60, 20, { y: 0.8 })).count('nearMiss'), 1, 'small height difference on a slope');
  const r = await rig(); r.path = line(0, 0, 0, 50); r.traffic.add((t) => (Math.floor(t / 0.25) % 2 ? [PW + OW + 0.5, 50 * t + 3, 0, 0, 25] : [PW + OW + 0.5, 50 * t - 3, 0, 0, 25])); r.run(4); eq(r.count('nearMiss'), 0, 'respawning car');
  const p = await rig(); p.path = (t) => [0, 50 * t + (Math.floor(t) % 2) * 300, 0, 0, 50]; for (let i = 0; i < 40; i++) p.traffic.add(line(PW + OW + 0.6, 2 + i * 50, 0, 0)); p.run(0.98); const before = p.count('nearMiss'); p.run(0.06); eq(p.count('nearMiss'), before, 'player teleport');
});
test('traffic list that shrinks, grows and changes order', async () => {
  const r = await rig(); r.path = line(0, 0, 0, 55); const cars = []; for (let i = 0; i < 20; i++) cars.push(r.traffic.add(line((i % 2 ? 1 : -1) * (PW + OW + 0.7), 60 + i * 22, 0, 20), { id: 500 + i }));
  const at = r.traffic.at.bind(r.traffic); let n = 0; r.traffic.at = (t) => { at(t); n++; const order = r.traffic.views, paths = r.traffic.paths; if (order.length > 1) { const k = n % order.length; order.push(order.splice(k, 1)[0]); paths.push(paths.splice(k, 1)[0]); } }; r.run(16); eq(r.count('nearMiss'), 20, 'near misses with a shuffled list');
});
test('rivals count like traffic, the player itself never', async () => {
  const { makeCar, put } = await import('./lib.mjs'); const r = await rig(), rival = makeCar({ kind: 'rival', id: 77 }), list = [r.car, rival]; r.game.byName.set('vehicles', { name: 'vehicles', list }); r.path = line(0, 0, 0, 70); r.run(4, (t) => put(rival, 1.8 + 0.6, 60 + 45 * t, 0, 0, 45)); eq(r.count('nearMiss'), 1, 'near miss'); eq(r.of('nearMiss')[0].otherId, 77, 'id');
  const w = await rig(), other = makeCar({ kind: 'rival', id: 78 }); w.game.byName.set('vehicles', { name: 'vehicles', list: [w.car, other] }); w.path = line(0, 0, 0, 60); w.run(5, (t) => put(other, 4.6, 40 + 50 * t, 0, 0, 50)); eq(w.count('score', 'rivalPass'), 1, 'rival passed');
});
test('clean overtakes: counted all, announced now and then', async () => {
  const r = await rig(); r.path = line(0, 0, 0, 45); for (let i = 0; i < 12; i++) r.traffic.add(line(3.6, 40 + i * 14, 0, 30)); r.run(14); eq(r.count('score', 'overtake'), 3, 'popups (3, 5, 10)'); eq(r.count('nearMiss'), 0, 'no near miss'); r.rest(); const b = r.of('comboBank'); eq(b.length, 1, 'one chain'); eq(b[0].count, 10, 'the first two start nothing');
  const few = await rig(); few.path = line(0, 0, 0, 45); for (let i = 0; i < 2; i++) few.traffic.add(line(3.6, 40 + i * 14, 0, 30)); few.run(10); eq(few.count('score') + few.count('combo'), 0, 'passing two cars is just driving');
  const back = await rig(); back.path = line(0, 0, 0, 30); for (let i = 0; i < 5; i++) back.traffic.add(line(3.6, -40 - i * 25, 0, 45)); back.run(14); eq(back.count('score'), 0, 'being overtaken is no achievement');
});
test('slipstream builds up, ends, and the slingshot follows', async () => {
  const r = await rig(); r.path = (t) => (t < 4 ? [0, 50 * t, 0, 0, 50] : [Math.min(3.2, (t - 4) * 4), 200 + 70 * (t - 4), 0, 0, 70]); r.traffic.add(line(0, 14, 0, 50)); let top = 0; r.run(7, () => { top = Math.max(top, r.score.slipstream); }); r.rest();
  ok(top > 0.6, 'amount ' + top); const on = r.of('slipstream').filter((e, i, a) => i === 0 || e.on !== a[i - 1].on); eq(on.map((e) => +e.on).join(''), '10', 'on, then off'); eq(r.count('score', 'slipstream'), 1, 'slipstream popup'); eq(r.count('score', 'slingshot'), 1, 'slingshot popup'); eq(r.score.slipstream, 0, 'gone');
  const side = await rig(); side.path = line(0, 0, 0, 50); side.traffic.add(line(3.5, 14, 0, 50)); side.run(4); eq(side.count('slipstream'), 0, 'next lane'); const slow = await rig(); slow.path = line(0, 0, 0, 24); slow.traffic.add(line(0, 12, 0, 24)); slow.run(4); eq(slow.count('slipstream'), 0, 'below 100 km/h');
});
test('scenery events: skims, and a car on the other side makes a thread', async () => {
  const r = await rig(); r.path = line(0, 0, 0, 45); r.traffic.add(line(PW + OW + 0.5, 45, 0, 0)); const send = (side) => r.game.events.emit('nearMiss', { gap: 0.4, speed: 45, relSpeed: 45, oncoming: false, otherId: -1, side, what: 'pole' });
  let a = false, b = false; r.run(4, (t) => { if (!a && t > 0.3) { a = true; send(1); } if (!b && t > 1.1) { b = true; send(-1); } }); eq(r.count('score', 'skim'), 1, 'pole alone'); eq(r.count('score', 'thread'), 1, 'pole and car'); ok(/POLE|LAMP|POST/.test(r.of('score', 'skim')[0].label), 'label ' + r.of('score', 'skim')[0].label);
});
