// Nitro: filling, perfect boost windows, overdrive, force hand-shake. The little simulation below follows the contract (it owns state.nitro).
import { DT, eq, line, near, note, ok, rig, test } from './lib.mjs';
import { NITRO, NitroSystem } from '../../src/gameplay/nitro.ts';
import { TRICKS as T } from '../../src/gameplay/tricks.ts';

const make = async (tank = 0.6, capacity = 5) => {
  const r = await rig({ car: { cls: 'C' } }); const p = r.car.params.nitro; p.capacity = capacity; p.force = 3000; p.regen = 0; r.car.state.nitro = tank; let push = 0; r.force = [];
  await r.game.add({ name: 'sim', fixedUpdate(dt) { const s = r.car.state; s.nitroOn = r.car.input.nitro && s.nitro > 0; if (s.nitroOn) { s.nitro = Math.max(0, s.nitro - dt / p.capacity); push += p.force * dt; r.force.push(p.force); } else s.nitro = Math.min(1, s.nitro + p.regen * dt); } });
  r.nitro = await r.game.add(new NitroSystem()); r.path = line(0, 0, 0, 30); r.key = (on, s) => { r.car.input.nitro = on; r.run(s); return r; }; r.push = () => push; r.key(false, 0.05); return r;
};
test('a plain burst: normal force, normal drain, force restored', async () => {
  const r = await make(0.6); r.key(true, 1); near(r.car.state.nitro, 0.4, 0.01, 'tank after 1 s'); eq(Math.max(...r.force), 3000, 'force'); r.key(false, 1); eq(r.car.params.nitro.force, 3000, 'restored'); eq(r.nitro.stage, 0, 'stage'); eq(r.count('score'), 0, 'no trick');
});
test('perfect boost: right after the burst, second and third stage, then it is over', async () => {
  const r = await make(0.9); r.key(true, 1); r.key(false, 0.15); ok(r.nitro.window > 0.3, 'window open ' + r.nitro.window); r.key(true, 0.4); eq(r.nitro.stage, 2, 'second stage'); near(r.car.params.nitro.force, 3000 * NITRO.power[2], 10, 'stronger'); r.key(true, 0.62); eq(r.nitro.window, 1, 'window opens before the end'); r.key(false, 0.1); r.key(true, 0.5); eq(r.nitro.stage, 3, 'third stage'); near(r.car.params.nitro.force, 3000 * NITRO.power[3], 10, 'stronger still'); r.key(true, 1.2); eq(r.nitro.stage, 1, 'burns on as a normal boost'); eq(r.nitro.window, 0, 'nothing after the third'); r.key(false, 0.1); r.key(true, 0.1); eq(r.nitro.stage, 1, 'starts again from the bottom'); eq(r.count('score', 'perfectBoost'), 2, 'two popups'); r.key(false, 1); eq(r.car.params.nitro.force, 3000, 'restored');
});
test('missed windows and hammering', async () => {
  const late = await make(0.9); late.key(true, 1); late.key(false, 0.5); late.key(true, 0.2); eq(late.nitro.stage, 1, 'too late'); const short = await make(0.9); short.key(true, 0.5); short.key(false, 0.1); short.key(true, 0.2); eq(short.nitro.stage, 1, 'burst too short'); const early = await make(0.9); early.key(true, 1); early.key(false, 0.1); early.key(true, 0.4); early.key(false, 0.1); early.key(true, 0.1); eq(early.nitro.stage, 1, 'second stage cut off too early');
  const ham = await make(1); ham.nitro.over = 0; for (let i = 0; i < 40; i++) { ham.key(true, 0.1); ham.key(false, 0.1); } eq(ham.nitro.perfects, 0, 'hammering the key');
});
test('the last drop: an empty tank still lights the next stage', async () => {
  const r = await make(0.25); r.key(true, 1.3); eq(r.car.state.nitro, 0, 'empty'); ok(r.nitro.window > 0, 'window'); r.key(false, 0.08); r.key(true, 0.9); eq(r.nitro.stage, 2, 'stage 2'); ok(r.car.state.nitroOn, 'really burning'); r.key(true, 0.4); eq(r.nitro.stage === 1 || r.nitro.stage === 0, true, 'and then it is gone');
});
test('held key through a timed stage: a press in the window still counts', async () => {
  const r = await make(0.9); r.key(true, 0.9); r.key(false, 0.1); r.key(true, 1.3); eq(r.nitro.stage, 1, 'stage 2 has run out'); ok(r.nitro.window > 0, 'window still open'); r.key(false, 0.05); r.key(true, 0.1); eq(r.nitro.stage, 3, 'third stage');
});
test('tricks fill the tank, the surplus builds pressure, the next press is an overdrive', async () => {
  const r = await make(0.5); r.score.award(T.takedown, 500); r.run(0.5); near(r.car.state.nitro, 0.5 + T.takedown.nitro, 0.01, 'takedown'); r.nitro.addNitro(0.6); r.run(1); eq(r.car.state.nitro, 1, 'full'); ok(r.nitro.over > 0.15, 'pressure ' + r.nitro.over); ok(r.nitro.armed, 'armed');
  r.key(true, 0.5); ok(r.nitro.overdrive, 'overdrive'); ok(r.car.params.nitro.force > 3000 * 1.34, 'force ' + r.car.params.nitro.force); eq(r.count('score', 'overdrive'), 1, 'popup'); eq(r.nitro.over, 0, 'pressure used'); r.key(true, 3); eq(r.nitro.overdrive, false, 'over'); near(r.car.params.nitro.force, 3000, 1, 'normal again');
});
test('drifting fills steadily, a crash and another car reset everything', async () => {
  const r = await make(0); r.score.liveQuality[T.drift.index] = 1; r.score.livePoints[T.drift.index] = 100; r.run(4); near(r.car.state.nitro, 4 * T.drift.run.nitro, 0.01, 'four seconds of drift'); r.car.state.nitro = 1; r.key(true, 0.3); r.game.events.emit('crash', { id: r.car.id, info: null, severity: 1 }); eq(r.car.params.nitro.force, 3000, 'force after a crash'); eq(r.nitro.stage, 0, 'stage');
  r.key(false, 0.1); r.key(true, 0.4); r.car.params.nitro = { capacity: 6, force: 5000, regen: 0 }; r.run(0.1); r.key(false, 1); eq(r.car.params.nitro.force, 5000, 'new parameters keep their own force');
});
test('how much the skill is worth', async () => {
  const plain = await make(0.9), good = await make(0.9); plain.key(true, 6); good.key(true, 1); good.key(false, 0.1); good.key(true, 1.1); good.key(false, 0.1); good.key(true, 1.5); good.key(true, 2.2); note(`90 % tank: held ${(plain.push() / 3000).toFixed(1)} s x force, with two perfect boosts ${(good.push() / 3000).toFixed(1)}`); ok(good.push() > 1.2 * plain.push(), 'perfect boosts pay');
});
