// Puts the whole road network on paper: expressways first, then the arterials of the city, the country and mountain roads, the exits, and finally the small streets.
import { layExits, layExpress } from './express.ts';
import { layCity } from './city.ts';
import { layCountry } from './country.ts';
import { layMountain } from './mountain.ts';
import { LANTANA, layTowns } from './towns.ts';
import { StreetGrower } from './streets.ts';
import { Tracer } from './trace.ts';
import { nameStreets } from './names.ts';
import { freeTraps, roundabout, settleProfiles } from './prepare.ts';
import { DISTRICT_DEFS, WHOLE } from './zones.ts';
import type { Net } from './net.ts';
import { gridHeight, type BaseTerrain } from './terrain.ts';

/** Roundabouts: [x, z, outer radius, name]. */
const ROUND: [number, number, number, string][] = [[690, 2345, 42, 'Caldera Circus'], [-1612, 2056, 31, 'Harbour Gate'], [2990, 470, 21, 'Beacon Cross'], [1400, -2010, 21, 'Millers Cross']];

export function author(net: Net, base: BaseTerrain, stage = 'all'): void {
  net.ground = (x, z) => gridHeight(base.h, x, z); const ex = layExpress(net); if (stage === 'express') return;
  const city = layCity(net, ex), to = layTowns(net, ex, city), tr = new Tracer(base), co = layCountry(net, tr, ex), foot = co.cape.line;
  layMountain(net, tr, [foot.x[0], foot.z[0]]); net.resolve({ reach: 60, over: 45 }); net.tidy(25); net.square(); layExits(net, ex, city, co, to); 
  for (const [x, z, r, name] of ROUND) { roundabout(net, x, z, r, name); } if (stage === 'main') return;
  const grower = new StreetGrower(net); grower.keepOut.push(LANTANA, ...ROUND.map(([x, z, r]) => ({ x, z, r: r + 22 }))); grower.grow(DISTRICT_DEFS.filter((d) => d.style || ['park', 'suburb'].includes(d.kind)).map((d) => ({ poly: d.poly.flat(), style: d.style!, seed: d.id })).filter((z) => z.style), WHOLE, (f) => f.area > 1.2e6);
  nameStreets(net, DISTRICT_DEFS.filter((d) => d.style).map((d) => ({ poly: d.poly.flat(), names: d.style!.names })), net.paths.map((p) => p.name));
  settleProfiles(net); const t = freeTraps(net); if (t.left.length) net.note(`no way out: ${t.left.join(', ')}`); net.note(`one-way streets turned round ${t.flipped}, made two-way ${t.widened}`);
}
