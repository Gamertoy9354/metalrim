// Balances the economy: typical players drive for simulated hours (careers.mjs) and must hit the targets of the design.
//   node tools/gameplay/economy-sim.mjs [--hours 20] [--seeds 3] [--player racer] [--verbose]        exit code 1 when a target is missed
import { career, EXTREMES, PLAYERS } from './careers.mjs';

const args = process.argv.slice(2), flag = (k) => args.includes('--' + k), value = (k, d) => (flag(k) ? args[args.indexOf('--' + k) + 1] : d);
const hours = Number(value('hours', 20)), seeds = Number(value('seeds', 3)), only = value('player', ''), verbose = flag('verbose') || !!only;
const MIN = 60, HOUR = 3600, started = performance.now(), problems = [];

const time = (s) => (s === undefined || s === Infinity ? '-' : s < HOUR ? `${(s / MIN).toFixed(1)} min` : `${(s / HOUR).toFixed(1)} h`);
const middle = (a) => { const v = [...a].sort((x, y) => x - y), n = v.length >> 1; return v.length % 2 ? v[n] : (v[n - 1] + v[n]) / 2; };
const mark = (runs, k) => middle(runs.map((r) => r.mark[k] ?? Infinity)), worst = (runs, k) => Math.max(...runs.map((r) => r[k])), done = (runs) => middle(runs.map((r) => Math.max(r.mark['all cars'] ?? Infinity, r.mark['level 50'] ?? Infinity)));
const check = (what, v, lo, hi) => { if (!(v >= lo && v <= hi)) problems.push(`${what} ${time(v)}, wanted ${time(lo)} to ${time(hi)}`); };

function detail(who, r) {
  const sum = Object.values(r.income).reduce((a, b) => a + b, 0), share = Object.entries(r.income).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${Math.round((100 * v) / sum)} %`);
  console.log(`\n${who}`); console.table(r.rows); console.log(`income: ${share.join(', ')}\ncars: ${r.cars.map(([id, t]) => `${id} ${time(t)}`).join(', ')}`);
}
async function play(players) {
  const all = {}; for (const who of Object.keys(players)) if (!only || only === who) { all[who] = []; for (let s = 1; s <= seeds; s++) all[who].push(await career(who, s, { hours, dt: 0.2 })); if (verbose) detail(who, all[who][0]); }
  return all;
}
const table = (all) => console.table(Object.fromEntries(Object.entries(all).map(([who, r]) => [who, {
  'first part': time(mark(r, 'first upgrade')), 'second car': time(mark(r, 'second car')), 'class B': time(mark(r, 'class B')), 'class A': time(mark(r, 'class A')), 'class S': time(mark(r, 'class S')), 'class X': time(mark(r, 'class X')),
  'level 50': time(mark(r, 'level 50')), '32 cars': time(mark(r, 'all cars')), 'longest wait: anything': time(worst(r, 'wall')), 'a car': time(worst(r, 'carGap')), 'points/min': Math.round(middle(r.map((x) => x.points))), 'cash/h': `${Math.round(middle(r.map((x) => x.cash)) / 1000)}k`,
}])));

const typical = await play(PLAYERS); console.log(`\nMedian of ${seeds} careers per player; waits are the worst case. "Anything" = level, performance stage or car.`); table(typical);
for (const [who, r] of Object.entries(typical)) {
  check(`${who}: first part`, mark(r, 'first upgrade'), 0, 3 * MIN); check(`${who}: second car`, mark(r, 'second car'), 0, 20 * MIN); check(`${who}: class S`, mark(r, 'class S'), 2.25 * HOUR, 4.25 * HOUR);
  check(`${who}: everything`, done(r), 11 * HOUR, 16 * HOUR); check(`${who}: longest wait`, worst(r, 'wall'), 0, 25 * MIN);
}
const runs = Object.values(typical);
if (runs.length > 1) {
  const s = middle(runs.map((r) => mark(r, 'class S'))), e = middle(runs.map(done)); console.log(`All typical players: class S after ${time(s)}, everything after ${time(e)}.`);
  check('all players: class S', s, 2.5 * HOUR, 3.5 * HOUR); check('all players: everything', e, 12 * HOUR, 15 * HOUR);
  const extremes = await play(EXTREMES); console.log('\nFor comparison, without targets: how much the assumptions about skill matter.'); table(extremes); for (const [who, r] of Object.entries(extremes)) check(`${who}: longest wait`, worst(r, 'wall'), 0, 25 * MIN);
}
console.log(problems.length ? `Targets missed:\n  ${problems.join('\n  ')}` : 'All targets met.', `(${((performance.now() - started) / 1000).toFixed(0)} s)`); process.exit(problems.length ? 1 : 0);
