// Four kinds of players driving for simulated hours through the REAL scoring and progression systems: chains, anti-farming, soft caps, medals,
// unlocks and purchases are the code of the game. Only the driving is assumed: how often which trick, bump, crash or event happens.
import { FakeGame, makeCar, stockConfig } from './lib.mjs';
import { RNG } from '../../src/core/rng.ts';
import { ScoreSystem } from '../../src/gameplay/scoring.ts';
import { driftMult, driftRate, passPoints, POINTS, threadPoints, TRICKS as T } from '../../src/gameplay/tricks.ts';
import { ProgressSystem } from '../../src/gameplay/progression.ts';
import { CAR_ITEMS, PERF_LINES } from '../../src/gameplay/catalogue.ts';
import { ACTIVITY, COLLECT, tierOfClass } from '../../src/gameplay/economy.ts';
import { EVENT_TIER_LEVEL } from '../../src/gameplay/unlocks.ts';

/* Rates are per minute of driving. near = passes close enough to count, tight = share of them that is a close shave or a thread, slide = average
   length of a drift in seconds, slip = slipstreams, pass = clean overtakes, event = share of the time spent in events, upgrade = share of the income
   that goes into parts, kinds = taste in events. skill 0..1 decides about medals, landings, drift angles and how close a pass is. */
export const PLAYERS = {
  casual: {
    starter: 'senko-mika', skill: 0.4, event: 0.42, near: 5, tight: 0.25, drift: 1.6, slide: 2.2, smash: 3, slip: 0.4, air: 0.2, pass: 9, bump: 1.6, crash: 0.8, find: 0.25, chase: 0.03, upgrade: 0.2,
    kinds: { circuit: 2, sprint: 2, drift: 1, time: 0.5, drag: 1, speedtrap: 1.5, speedzone: 1, jump: 1, delivery: 1, pursuit: 0.4, weave: 0.5, meet: 0.3 },
  },
  drifter: {
    starter: 'hoshino-hachi', skill: 0.55, event: 0.45, near: 3, tight: 0.3, drift: 4.8, slide: 3.4, smash: 1.5, slip: 0.2, air: 0.2, pass: 6, bump: 1.2, crash: 0.5, find: 0.15, chase: 0.02, upgrade: 0.25,
    kinds: { circuit: 0.5, sprint: 0.7, drift: 5, time: 2, drag: 0.3, speedtrap: 0.5, speedzone: 0.5, jump: 0.5, delivery: 0.3, pursuit: 0.2, weave: 0.5, meet: 0.5 },
  },
  racer: {
    starter: 'takeda-shuriken', skill: 0.55, event: 0.6, near: 6.5, tight: 0.33, drift: 1.2, slide: 1.8, smash: 0.8, slip: 1.2, air: 0.15, pass: 14, bump: 0.8, crash: 0.4, find: 0.08, chase: 0.03, upgrade: 0.25,
    kinds: { circuit: 4, sprint: 4, drift: 0.4, time: 1.5, drag: 1.5, speedtrap: 1, speedzone: 1, jump: 0.3, delivery: 0.8, pursuit: 0.8, weave: 0.8, meet: 0.2 },
  },
  explorer: {
    starter: 'senko-mika', skill: 0.5, event: 0.28, near: 4, tight: 0.25, drift: 1.2, slide: 2, smash: 4, slip: 0.3, air: 0.7, pass: 7, bump: 1, crash: 0.5, find: 0.7, chase: 0.02, upgrade: 0.2,
    kinds: { circuit: 0.8, sprint: 1, drift: 0.5, time: 0.5, drag: 0.5, speedtrap: 3, speedzone: 2, jump: 3, delivery: 2, pursuit: 0.3, weave: 0.5, meet: 1 },
  },
};
/** The far ends of the scale: how wrong can the assumptions above be before the pacing breaks? */
export const EXTREMES = {
  beginner: {
    starter: 'senko-mika', skill: 0.15, event: 0.4, near: 2.5, tight: 0.15, drift: 0.8, slide: 1.6, smash: 3.5, slip: 0.15, air: 0.15, pass: 6, bump: 2.6, crash: 1.4, find: 0.2, chase: 0.02, upgrade: 0.2,
    kinds: { circuit: 2, sprint: 2, drift: 1, time: 0.5, drag: 1, speedtrap: 1.5, speedzone: 1, jump: 1, delivery: 1, pursuit: 0.2, weave: 0.3, meet: 0.5 },
  },
  expert: {
    starter: 'takeda-shuriken', skill: 0.9, event: 0.5, near: 10, tight: 0.45, drift: 4, slide: 3.5, smash: 1, slip: 1.5, air: 0.3, pass: 16, bump: 0.5, crash: 0.25, find: 0.2, chase: 0.05, upgrade: 0.3,
    kinds: { circuit: 3, sprint: 3, drift: 2, time: 2, drag: 1, speedtrap: 1, speedzone: 1, jump: 0.5, delivery: 0.5, pursuit: 1, weave: 2, meet: 0.2 },
  },
};
const SPEED = [30, 34, 38, 43, 50, 57];                                                              // average speed while roaming, m/s, by class of the best car
const EVENTS = { circuit: 4, sprint: 5, drift: 6, time: 5, drag: 2, speedtrap: 14, speedzone: 8, jump: 16, delivery: 6, pursuit: 3, weave: 2, meet: 1 }; // how many of each the island has
const QUIET_EVENTS = new Set(['drag', 'meet', 'jump']), LINEUP = Object.values(CAR_ITEMS).filter((c) => c.wave === 1).sort((a, b) => a.price - b.price);
export const HOURS = [0.25, 0.5, 1, 2, 3, 4, 6, 8, 10, 12, 14, 16, 18];

export async function career(who, seed, { hours = 18, dt = 0.1 } = {}) {
  const P = PLAYERS[who] ?? EXTREMES[who], rng = new RNG(seed * 7919 + who.length), game = new FakeGame(); game.player = makeCar({ car: P.starter });
  const score = await game.add(new ScoreSystem()), progress = await game.add(new ProgressSystem()), p = game.save.p, emit = (k, e) => game.events.emit(k, e);
  const out = { who, mark: {}, levels: [], wall: 0, wallAt: 0, carGap: 0, stages: 0, points: 0, chains: 0, mult: 0, lost: 0, income: {}, rows: [], cars: [], end: 0 };
  let t = 0, news = 0, carAt = 0, fund = 0, visit = 0, rate = 40, earned = 0, mode = 'roam', until = 0, planned = 0, event = null, drift = null, slip = null, pause = 0, target = null;

  /* ---- bookkeeping: what counts as something new is a level, a car or a performance stage ---- */
  const fresh = () => { if (t - news > out.wall) { out.wall = t - news; out.wallAt = t; } news = t; }, once = (k) => { out.mark[k] ??= t; };
  game.events.on('cash', (e) => { if (e.delta > 0) { out.income[e.reason] = (out.income[e.reason] ?? 0) + e.delta; fund += e.delta * P.upgrade; earned += e.delta; } });
  game.events.on('levelUp', (e) => { fresh(); out.levels[e.level] = t; if (e.level === 50) once('level 50'); }); game.events.on('comboBank', (e) => { out.points += e.points; out.chains++; out.mult += e.mult; }); game.events.on('comboLost', () => { out.lost++; });

  /* ---- shopping ---- */
  const config = (id) => p.cars[id] ?? stockConfig(id), best = () => p.owned.reduce((a, c) => (CAR_ITEMS[c].price > CAR_ITEMS[a].price ? c : a), p.owned[0]);
  const tier = () => tierOfClass(CAR_ITEMS[best()]?.cls), open = () => LINEUP.filter((c) => !progress.owns(c.id) && progress.allowed(c.level));
  const buyCar = (id) => {
    if (!progress.buyCar(id).ok) return false; fresh(); if (out.cars.length) out.carGap = Math.max(out.carGap, t - carAt); carAt = t; out.cars.push([id, t]);
    if (out.cars.length === 2) once('second car'); once('class ' + CAR_ITEMS[id].cls); if (p.owned.length === LINEUP.length) once('all cars'); return true;
  };
  /** Cheapest stage of the best car first; the runners-up when that one is finished. */
  const upgrade = () => {
    let n = 0; for (const id of [...p.owned].sort((a, b) => CAR_ITEMS[b].price - CAR_ITEMS[a].price).slice(0, 3)) for (;;) {
      const c = structuredClone(config(id)), list = PERF_LINES.filter((l) => c.perf[l.id] < 4).map((l) => progress.perf(id, l.id, c.perf[l.id] + 1)).filter((q) => !q.locked).sort((a, b) => a.price - b.price);
      if (!list.length || list[0].price > Math.min(fund, p.cash)) break; c.perf[list[0].id]++; if (!progress.purchase(c).ok) break; fund -= list[0].price; n++; out.stages++; fresh(); once('first upgrade');
    }
    return n;
  };
  /** What to save for, decided once: the next class if it is close enough, else the best step up within reach, else the cheapest car that is missing. */
  const goal = () => {
    if (target && !progress.owns(target.id)) return target; const list = open(), own = CAR_ITEMS[best()], minutes = (c) => (c.price - p.cash) / rate / 60, patience = Math.min(40, 10 + t / 240);
    const next = list.find((c) => tierOfClass(c.cls) > tierOfClass(own.cls) && minutes(c) < patience); return target = next ?? list.filter((c) => c.price > own.price * 1.15 && minutes(c) < Math.min(25, patience)).pop() ?? list[0] ?? null;
  };
  const garage = () => {
    visit = t; const g = goal(); let n = g && g.price <= p.cash && buyCar(g.id) ? 1 : 0; for (const c of open()) if (c.price < rate * 240 && c.price < p.cash * 0.5 && buyCar(c.id)) n++;
    if (!open().length) fund = Math.max(fund, p.cash * 0.4); return n + upgrade();
  };

  /* ---- one tick of driving; f = how much of the usual rates applies ---- */
  let busy = 1, busyFor = 0;                                                                         // traffic and good roads come in stretches: 40 % of the time a lot happens, then little
  const near = (v) => {
    const q = Math.pow(rng.next(), 1.6 - P.skill), tight = rng.chance(P.tight), onto = rng.chance(0.14 + 0.1 * P.skill), rel = onto ? v + 17 : v * rng.range(0.4, 0.8), gap = tight ? 0.45 - 0.4 * q : 1.1 - 0.65 * q;
    if (tight && !onto && rng.chance(0.25)) score.award(T.thread, threadPoints(2.8 - 1.6 * q, rel, false), 1); else score.award(onto ? T.oncoming : tight ? T.closeShave : T.nearMiss, passPoints(gap, rel, onto), 0);
  };
  const drive = (f) => {
    if ((busyFor -= dt) <= 0) { busy = busy > 1 ? 0.25 : 2.1; busyFor = busy > 1 ? rng.range(12, 36) : rng.range(18, 54); }
    const v = SPEED[tier()], on = (perMinute) => rng.chance((perMinute * f * busy * dt) / 60);
    if (on(P.near)) near(v); if (on(P.pass) && score.chain.active) score.award(T.overtake, POINTS.overtake + 0.45 * v, 0, undefined, true);
    if (on(P.smash)) for (let i = rng.int(1, 4); i > 0; i--) score.award(T.smash, rng.range(10, 50), 0, undefined, i > 1);
    if (on(P.air)) { const a = rng.range(0.5, 1.6 + 0.2 * tier()); score.award(T.air, POINTS.air * a * a + POINTS.metre * v * a, 0); if (rng.chance(P.skill)) score.award(T.landing, POINTS.landing * (1 + a), 0); }
    if (!drift && on(P.drift)) drift = { left: P.slide * rng.range(0.5, 1.7), pts: 0, time: 0, links: 0, angle: rng.range(0.35, 0.65 + 0.3 * P.skill) }; if (!slip && on(P.slip)) slip = { left: rng.range(1.5, 5), pts: 0 };
    if (drift) {
      drift.left -= dt; drift.time += dt; drift.pts += driftRate(drift.angle, v * 0.65) * driftMult(drift.links, drift.time) * dt; score.livePoints[T.drift.index] = drift.pts; score.liveQuality[T.drift.index] = 0.7;
      if (drift.left <= 0) { score.award(T.drift, drift.pts, 0); if (rng.chance(P.skill) && drift.pts > 210) score.award(T.cleanExit, Math.min(340, drift.pts * 0.12), 0); drift = null; }
      else if (drift.time > 1.2 * (drift.links + 1) && rng.chance(P.skill * 0.5 * dt)) { drift.links++; score.award(T.link, POINTS.link + 25 * drift.links, 0); }
    }
    if (slip) {
      slip.left -= dt; slip.pts += POINTS.slipstream * 0.6 * v * 0.025 * dt; score.livePoints[T.slipstream.index] = slip.pts; score.liveQuality[T.slipstream.index] = 0.6;
      if (slip.left <= 0) { score.award(T.slipstream, slip.pts, 0); if (rng.chance(P.skill)) score.award(T.slingshot, POINTS.slingshot + 2 * v, 0); slip = null; }
    }
    if (on(P.bump)) emit('impact', { id: game.player.id, info: { point: null, normal: null, local: { x: 1, y: 0, z: 1 }, localDir: null, impulse: 0, dv: rng.range(1.5, 6), speed: 0, slide: 0, against: 'traffic', otherId: 1 } });
    if (rng.chance((P.crash * f * dt) / 60)) { emit('crash', { id: game.player.id, info: null, severity: 1 }); drift = slip = null; pause = 4; }
  };

  /* ---- events, finds, police ---- */
  const startEvent = () => {
    const kinds = Object.keys(P.kinds).filter((k) => k !== 'pursuit' || p.level >= 5), kind = rng.weighted(kinds, kinds.map((k) => P.kinds[k])), open = EVENT_TIER_LEVEL.filter((l) => p.level >= l).length - 1;
    event = { kind, id: `${kind}-${rng.int(1, EVENTS[kind])}`, tier: Math.min(open, tier()) }; mode = 'event'; until = t + ACTIVITY[kind].minutes * 60 * rng.range(0.85, 1.2);
  };
  const endEvent = () => {
    const gold = Math.max(0.08, Math.min(0.95, P.skill - 0.15 + 0.1 * (p.events[event.id]?.plays ?? 0))), r = rng.next(), medal = r < gold ? 3 : r < gold + (1 - gold) * 0.5 ? 2 : r < gold + (1 - gold) * 0.8 ? 1 : 0;
    const value = (ACTIVITY[event.kind].best === 'low' ? 200 - 20 * medal : 100 + 20 * medal) + rng.range(-5, 5), length = ACTIVITY[event.kind].minutes * 60;
    emit('activity', { state: 'finish', id: event.id, kind: event.kind, label: event.id, medal, tier: event.tier, value }); mode = 'roam'; pause = 12; planned = t + 12 + length * (1 / P.event - 1) * rng.range(0.6, 1.4);
  };
  const explore = () => {
    for (const kind of ['smash', 'rim', 'view']) { const total = COLLECT[kind].total, left = total - progress.found(kind); if (left > 0 && rng.chance((P.find * dt * total * (0.35 + (0.65 * left) / total)) / 60 / 74)) progress.collect(kind, total - left); }
    if (p.visited.length < 14 && rng.chance((0.5 * dt) / 60)) emit('district', { id: 'd' + p.visited.length, name: 'District', kind: 'core' });
    if (rng.chance((P.chase * dt) / 60)) { const heat = Math.min(5, 1 + Math.floor(rng.next() * (1.5 + p.level / 12))); emit('pursuit', { state: 'start', heat, units: 2 }); progress.update(120, 1); emit('pursuit', { state: rng.chance(0.45 + 0.45 * P.skill) ? 'evaded' : 'busted', heat, units: 0 }); pause = 5; }
  };

  /* ---- the prologue, the first car and its first part ---- */
  t = 100; emit('activity', { state: 'finish', id: 'prologue', kind: 'prologue', label: 'prologue', medal: 3 }); buyCar(P.starter); news = t; t += 40;
  const first = structuredClone(config(P.starter)), cheap = PERF_LINES.map((l) => progress.perf(P.starter, l.id, 1)).filter((q) => !q.locked && q.price <= p.cash).sort((a, b) => b.price - a.price)[0];
  if (cheap) { first.perf[cheap.id] = 1; progress.purchase(first); out.stages++; fresh(); once('first upgrade'); } fund = p.cash * 0.5; planned = t + 60;

  /* ---- and then years go by ---- */
  const report = HOURS.filter((h) => h <= hours), second = Math.round(1 / dt); let row = 0, step = 0;
  while (t < hours * 3600 && !(out.mark['all cars'] && out.mark['level 50'])) {
    t += dt; step++; if (step % second === 0) progress.update(1, 1); if (step % (60 * second) === 0) { rate += (earned / 60 - rate) * 0.09; earned = 0; }
    if (pause > 0) pause -= dt; else drive(mode === 'roam' ? 1 : event.kind === 'drift' ? 1.5 : QUIET_EVENTS.has(event.kind) ? 0.2 : 0.6); score.postStep(dt);
    if (mode === 'event') { if (t > until) endEvent(); } else {
      explore(); const g = goal(); if (t > planned) startEvent(); else if ((g && p.cash >= g.price) || t - visit > 540) { score.bank(); if (garage()) { pause = 0; t += rng.range(40, 80); } planned += 60; }
    }
    if (row < report.length && t >= report[row] * 3600) {
      out.rows.push({
        hours: report[row++], cars: p.owned.length, best: CAR_ITEMS[best()].cls, level: p.level, rank: progress.rank.name, cash: Math.round(p.cash / 1000) + 'k', spent: (p.stats.spent / 1e6).toFixed(2) + 'M',
        stages: out.stages, 'best chain': p.stats.bestCombo, gold: Object.values(p.events).filter((e) => e.medal === 3).length,
      });
    }
  }
  if (!(out.mark['all cars'] && out.mark['level 50'])) out.wall = Math.max(out.wall, t - news); const total = Object.values(out.income).reduce((a, b) => a + b, 0);
  return Object.assign(out, { end: t, level: p.level, rep: p.rep / (t / 3600), cash: total / (t / 3600), points: out.points / (t / 60) });
}
