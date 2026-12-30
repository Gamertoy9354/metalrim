// The chain: timer, multiplier, bank, loss, small touches, anti-farming, feedback limits, labels, extension point.
import { DT, eq, line, near, note, ok, rig, test } from './lib.mjs';
import { CHAIN, chainWindow } from '../../src/gameplay/scoring.ts';
import { TRICKS } from '../../src/gameplay/tricks.ts';
const T = TRICKS, go = async (v = 30) => { const r = await rig(); r.path = line(0, 0, 0, v); r.run(0.05); return r; };
const hit = (r, dv, o = {}) => r.game.events.emit('impact', { id: o.id ?? r.car.id, info: { point: r.car.state.pos, normal: r.car.state.left, local: { x: 0.9, y: 0.4, z: 1.5 }, localDir: r.car.state.left, impulse: dv * 1300, dv, speed: dv, slide: 5, against: 'barrier', otherId: -1, ...o } });

test('timer: 3.5 s after a single trick, then the bank', async () => {
  const r = await go(); r.score.award(T.nearMiss, 100, 0); eq(r.score.chain.mult, 1, 'first trick at x1'); const t0 = r.game.time; while (r.count('comboBank') === 0 && r.game.time < t0 + 10) r.run(DT); near(r.game.time - t0, 3.5, 0.03, 'length'); const b = r.of('comboBank')[0]; eq(b.points, 100, 'points'); ok(b.cash > 0 && b.rep > 0, 'pays'); eq(b.count, 1, 'count'); eq(r.of('combo').at(-1).points, 0, 'HUD is told that it is over'); eq(r.count('comboLost'), 0, 'lost');
  near(chainWindow(10), CHAIN.windowMin, 1e-9, 'window at x10'); const times = r.of('combo').map((e) => e.time); for (let i = 2; i < times.length - 1; i++) ok(times[i] <= times[i - 1] + 1e-9, 'time only falls');
});
test('multiplier grows, prefers variety, never passes x10; bank = points x multiplier', async () => {
  const mono = await go(), mix = await go(), list = [T.nearMiss, T.oncoming, T.thread, T.air, T.wallTap]; for (let i = 0; i < 5; i++) { mono.score.award(T.nearMiss, 100); mix.score.award(list[i], 100); } ok(mix.score.chain.mult > mono.score.chain.mult + 0.5, `${mix.score.chain.mult} against ${mono.score.chain.mult}`);
  for (let i = 0; i < 60; i++) { mix.score.award(list[i % 5], 100); mix.run(0.1); } near(mix.score.chain.mult, 10, 1e-9, 'cap'); const c = mix.score.chain, want = Math.round(c.points * c.mult); mix.run(4); eq(mix.of('comboBank')[0].points, want, 'bank'); eq(mix.of('comboBank')[0].mult, 10, 'final multiplier');
});
test('contacts: scratches are free, bumps cost multiplier, a wreck costs the chain', async () => {
  const start = async () => { const r = await go(); for (const t of [T.nearMiss, T.oncoming, T.thread, T.air, T.wallTap, T.nearMiss, T.oncoming, T.thread]) r.score.award(t, 100); return r; };
  const at = async (dv, o) => { const r = await start(), m = r.score.chain.mult; hit(r, dv, o); return [r.score.chain.mult / m, r.count('comboLost'), r]; };
  eq((await at(0.9))[0], 1, 'kiss'); eq((await at(3, { against: 'prop' }))[0], 1, 'props are there to be hit'); eq((await at(3.5, { against: 'ground' }))[0], 1, 'landing hard'); eq((await at(20, { id: 999 }))[0], 1, 'somebody else crashed'); const [soft] = await at(2), [mid, lost, r] = await at(6); ok(soft < 1 && soft > 0.85, 'soft bump keeps ' + soft); ok(mid < 0.75 && mid > 0.4, 'solid hit keeps ' + mid); eq(lost, 0, 'chain survives'); ok(r.score.chain.points > 0, 'points stay');
  eq((await at(9.5))[1], 1, 'wreck'); const two = await start(), m0 = two.score.chain.mult; hit(two, 3); const m1 = two.score.chain.mult; hit(two, 3); hit(two, 2.5); eq(two.score.chain.mult, m1, 'one accident, one penalty'); ok(m1 < m0, 'penalty'); two.run(0.6); hit(two, 3); ok(two.score.chain.mult < m1, 'the next accident counts again');
  const value = (await start()); const v = value.score.value; value.game.events.emit('crash', { id: value.car.id, info: null, severity: 1 }); eq(value.of('comboLost')[0].points, v, 'comboLost tells what it was worth'); eq(value.count('comboLost'), 1, 'once'); value.game.events.emit('crash', { id: value.car.id, info: null, severity: 1 }); eq(value.count('comboLost'), 1, 'still once');
});
test('busted and a reset on the roof lose the chain, a normal reset keeps it', async () => {
  const r = await go(); r.score.award(T.nearMiss, 100); r.game.events.emit('reset', { pos: r.car.state.pos, yaw: 0 }); eq(r.count('comboLost'), 0, 'reset'); r.game.events.emit('pursuit', { state: 'busted', heat: 2, units: 3 }); eq(r.count('comboLost'), 1, 'busted');
  const u = await go(); u.score.award(T.nearMiss, 100); u.car.state.upside = true; u.game.events.emit('reset', { pos: u.car.state.pos, yaw: 0 }); eq(u.count('comboLost'), 1, 'from the roof');
});
test('repetition pays less and less, a break restores it', async () => {
  const r = await go(); const paid = []; for (let i = 0; i < 40; i++) { paid.push(r.score.award(T.donut, 200)); r.run(0.3); } ok(paid[0] === 200 && paid[4] < 80 && paid.at(-1) === 0, 'donuts ' + paid.slice(0, 8)); const nm = []; for (let i = 0; i < 40; i++) { nm.push(r.score.award(T.nearMiss, 200)); r.run(0.8); } ok(nm.at(-1) >= 0.4 * 200 - 5 && nm.at(-1) < 160, `near misses in a row: ${nm[0]} ... ${nm.at(-1)}`);
  r.run(180); const fresh = r.score.award(T.donut, 200); ok(fresh >= 180, 'after three minutes ' + fresh); const s = await go(); let t = 0; while (t < 120) { s.score.award(T.donut, 200); s.run(0.8); t += 0.8; } ok(s.count('comboBank') >= 1, 'worn-out tricks cannot hold a chain for ever');
});
test('slow motion, shakes and rumble stay rare', async () => {
  const r = await go(); for (let i = 0; i < 100; i++) { r.score.award(T.closeShave, 100, 1); r.run(0.1); } const s = r.of('slowmo'); ok(s.length >= 3 && s.length <= 5, 'slow motion in 10 s: ' + s.length); eq(s[0].ms, 60, 'length'); ok(s[0].scale < 0.4, 'scale'); ok(r.count('shake') <= 21, 'shakes ' + r.count('shake')); eq(r.count('shake'), r.count('rumble'), 'rumbles go with shakes');
  const n = await go(); n.score.award(T.nearMiss, 100, 1); eq(n.count('slowmo'), 0, 'an ordinary near miss does not stop time');
});
test('garage and title bank the chain, pause freezes it, a crash suspends it', async () => {
  const r = await go(); r.score.award(T.nearMiss, 100); r.game.mode = 'pause'; r.game.frame(); r.run(5); near(r.score.chain.left, 3.5, 0.02, 'pause'); r.game.mode = 'garage'; r.game.frame(); eq(r.count('comboBank'), 1, 'garage'); eq(r.score.award(T.nearMiss, 100), 0, 'nothing counts in the garage'); r.game.mode = 'drive'; r.run(0.1); ok(r.score.award(T.nearMiss, 100) > 0, 'back on the road');
  const e = await go(); e.score.award(T.nearMiss, 100); e.game.mode = 'event'; e.run(0.1); eq(e.score.chain.active, true, 'an event starting does not end the chain'); const c = await go(); c.score.award(T.nearMiss, 100); c.game.mode = 'crash'; c.game.events.emit('crash', { id: c.car.id, info: null, severity: 1 }); eq(c.count('comboLost'), 1, 'crash'); c.score.award(T.takedown, 500); ok(c.score.chain.active, 'takedowns during the crash moment start a new chain');
});
test('live tricks: a running drift feeds the multiplier and holds the timer', async () => {
  const r = await go(); r.score.award(T.nearMiss, 100); r.score.livePoints[T.drift.index] = 500; r.score.liveQuality[T.drift.index] = 0.6; const m = r.score.chain.mult; const h = r.score.registerTrick({ id: 'surf', words: [['SURF']], run: { mult: 0.2, nitro: 0.05, hold: 1 } }); h.live(300, 1); r.run(4); ok(r.score.chain.active, 'still running'); ok(r.score.chain.mult > m + 0.7, 'multiplier ' + r.score.chain.mult); near(r.score.nitroFlow, 0.05 + 0.6 * T.drift.run.nitro, 1e-6, 'nitro flow'); eq(r.of('combo').at(-1).points, 100 + 500 + 300, 'combo event shows points including the running tricks');
  h.award(300, 1, 'SURF KING'); eq(r.of('score').at(-1).label, 'SURF KING', 'label'); eq(r.score.liveQuality[h.def.index], 0, 'ended');
});
test('registerTrick with a detector; replacing by id', async () => {
  const r = await go(); let n = 0; r.score.registerTrick({ id: 'honk', words: [['HONK HONK'], ['HOOONK']], step: 0.1 }, (f, h) => { if (++n === 10) h.award(50); if (n === 20) ok(f.speed > 29, 'frame'); }); r.run(0.5); eq(r.count('score', 'honk'), 1, 'popup'); const again = r.score.registerTrick({ id: 'honk', words: [['BEEP']] }); eq(again.def.index, r.score.trick('honk').index, 'same slot'); again.award(20); eq(r.of('score', 'honk').at(-1).label, 'BEEP', 'new words');
});
test('vocabulary: large, short, unique, and never twice in a row', async () => {
  const words = Object.values(T).flatMap((d) => d.words.flat()); ok(words.length > 180, 'size ' + words.length); eq(new Set(words).size, words.length, 'unique: ' + words.filter((w, i) => words.indexOf(w) !== i)); for (const w of words) { ok(w.length <= 24, 'too long: ' + w); ok(!/!/.test(w) && w === w.toUpperCase(), 'style: ' + w); } note(`${words.length} popup texts for ${Object.keys(T).length} tricks`);
  const r = await go(); for (let i = 0; i < 300; i++) r.score.award(T.nearMiss, 500, 0); const l = r.of('score').map((e) => e.label); for (let i = 1; i < l.length; i++) ok(l[i] !== l[i - 1], 'repeated ' + l[i]); ok(new Set(l).size === T.nearMiss.words[0].length, 'all of them come up');
});
test('records are kept', async () => {
  const r = await go(); r.score.award(T.nearMiss, 1000); r.score.award(T.thread, 1000); r.rest(5); eq(r.score.session.chain, r.of('comboBank')[0].points, 'chain'); eq(r.score.session.tricks, 2, 'tricks'); eq(r.score.bests.chain, r.score.session.chain, 'all-time');
});
