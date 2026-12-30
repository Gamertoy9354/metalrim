// Levels 1-50: how much rep they take, what they are called and what each of them opens up. Derived from the catalogue, so a new part
// or a changed level shows up in the level-up screen by itself. Pure data and functions.
import type { CarClass } from '../core/contracts/vehicle.ts';
import type { DistrictKind } from '../core/contracts/world.ts';
import { CAR_ITEMS, FINISHES, FLAMES, KIT_SERIES, PERF_LINES, RIM_SERIES, SWAPS, TYRES, UNDER } from './catalogue.ts';
import { currentMap } from '../world/core/maps.ts';
import { CLASSES, levelBonus, tierOfClass } from './economy.ts';

export const MAX_LEVEL = 50;
/* ------------------------------------------------ rep curve ------------------------------------------------ */
/** Rep needed for the first level-up, and how the total grows from there (total(L) = first x (L-1)^growth). */
export const REP = { first: 100, growth: 2.1 } as const;
const TOTAL: number[] = Array.from({ length: MAX_LEVEL + 1 }, (_, l) => (l < 2 ? 0 : Math.round((REP.first * Math.pow(l - 1, REP.growth)) / 10) * 10));
/** Total rep at which a level begins. */
export const repForLevel = (level: number): number => TOTAL[Math.max(1, Math.min(MAX_LEVEL, level | 0))];
export function levelForRep(rep: number): number { let l = 1; while (l < MAX_LEVEL && rep >= TOTAL[l + 1]) l++; return l; }
/** Progress inside the current level, 0..1. */
export const levelProgress = (rep: number): number => { const l = levelForRep(rep); return l >= MAX_LEVEL ? 1 : (rep - TOTAL[l]) / (TOTAL[l + 1] - TOTAL[l]); };

/* ------------------------------------------------ ranks ------------------------------------------------ */
const RANKS: readonly [level: number, name: string][] = [
  [1, 'Learner'], [2, 'Night Shift'], [4, 'Street Regular'], [7, 'Lane Splitter'], [10, 'Slide Artist'], [13, 'Neon Runner'], [16, 'Foundry Made'], [19, 'Pass Keeper'], [22, 'Loop Closer'], [25, 'Harbor Boss'],
  [28, 'Uncaught'], [31, 'Rim Runner'], [34, 'City Legend'], [37, 'Kurogane Blood'], [40, 'Black Metal'], [43, 'City Owner'], [46, 'Myth'], [50, 'Metalrim'],
];
export interface Rank { name: string; step: number; steps: number; from: number }               // step 1..steps inside the rank
export function rankOf(level: number): Rank {
  let i = 0; while (i + 1 < RANKS.length && level >= RANKS[i + 1][0]) i++; const from = RANKS[i][0], next = i + 1 < RANKS.length ? RANKS[i + 1][0] : MAX_LEVEL + 1; return { name: RANKS[i][1], step: Math.min(level, MAX_LEVEL) - from + 1, steps: next - from, from };
}
export const RANK_NAMES: readonly string[] = RANKS.map((r) => r[1]);

/* ------------------------------------------------ events ------------------------------------------------ */
/** Level at which events of class D, C, B, A, S, X open. */
export const EVENT_TIER_LEVEL: readonly number[] = [1, 3, 7, 14, 21, 33];
/** Level at which the events of a district appear on the map. Driving there is always allowed. */
export const DISTRICT_LEVEL: Record<DistrictKind, number> = { industrial: 1, midtown: 1, park: 1, neon: 2, harbor: 3, core: 4, beach: 5, mountain: 6, suburb: 8, airfield: 9, forest: 11, town: 13, farmland: 13, circuit: 15, wild: 1 };
const ISLAND_NAME: Record<DistrictKind, string> = { industrial: 'Old Foundry', midtown: 'Midtown', park: 'Ashford Park', neon: 'Neon Ward', harbor: 'Harbor Nine', core: 'The Core', beach: 'Palm Strand', mountain: 'Kurogane Pass', suburb: 'Cedar Heights and Eastlake', airfield: 'Vulcan Field', forest: 'Northwood', town: 'Millbrook', farmland: 'Goldfields', circuit: 'Obsidian Ring', wild: 'The Rim' };
const CITY_NAME: Record<DistrictKind, string> = { ...ISLAND_NAME, industrial: 'South of Market', midtown: 'Mission and Nob Hill', park: 'Golden Gate Park', neon: 'Chinatown', harbor: 'Embarcadero and Dogpatch', core: 'Financial District', beach: "Fisherman's Wharf", mountain: 'Twin Peaks', suburb: 'Castro and Pacific Heights', forest: 'The Presidio', wild: 'San Francisco', airfield: '', town: '', farmland: '', circuit: '' }; // '' = not on this map
const DISTRICT_NAME = currentMap.id === 'sf' ? CITY_NAME : ISLAND_NAME;
export const eventLevel = (cls: string | undefined, district?: DistrictKind): number => Math.max(EVENT_TIER_LEVEL[tierOfClass(cls)], district ? DISTRICT_LEVEL[district] ?? 1 : 1);

/* ------------------------------------------------ deals: small permanent advantages ------------------------------------------------ */
export interface Deal { id: string; level: number; name: string; what: string; events?: number; repair?: number; fine?: number; parts?: number; resale?: number } // events: + share of event cash; repair, fine, parts: price factors; resale: share of the value
export const DEALS: readonly Deal[] = [
  { id: 'tyres', level: 12, name: 'Sponsor: Kurogane Tyre Works', what: '5 % more cash from events', events: 0.05 }, { id: 'gascard', level: 19, name: 'Fuel card', what: 'Free repairs at every gas station', repair: 0 },
  { id: 'oil', level: 27, name: 'Sponsor: Rim City Oil', what: '5 % more cash from events', events: 0.05 }, { id: 'lawyer', level: 36, name: 'A very good lawyer', what: 'Fines cut in half', fine: 0.5 }, { id: 'radio', level: 38, name: 'Sponsor: Nightline Radio', what: '5 % more cash from events', events: 0.05 },
  { id: 'workshop', level: 44, name: 'Workshop of your own', what: 'Performance parts and engines cost 15 % less', parts: 0.85 },
  { id: 'dealer', level: 41, name: 'Friends at the dealership', what: 'Used cars sell for 75 % of their value', resale: 0.75 }, { id: 'axiom', level: 46, name: 'Sponsor: Axiom Energy', what: '5 % more cash from events', events: 0.05 },
  { id: 'cargo', level: 47, name: 'Sponsor: Iron Bay Shipping', what: '5 % more cash from events', events: 0.05 }, { id: 'plates', level: 48, name: 'Black plates', what: 'Fines cut in half, again', fine: 0.5 }, { id: 'keys', level: 49, name: 'Keys to the city', what: '5 % more cash from events', events: 0.05 },
  { id: 'metalrim', level: 50, name: 'Metalrim', what: 'The streets know your name: 10 % more cash from events', events: 0.1 },
];

/* ------------------------------------------------ what a level opens ------------------------------------------------ */
export interface Unlock { kind: 'car' | 'part' | 'event' | 'district'; id: string; label: string }
export interface Extra { kind: Unlock['kind']; id: string; label: string; level: number }
const groups = (): Extra[] => [
  ...PERF_LINES.flatMap((l) => l.levels.map((level, i) => ({ kind: 'part' as const, id: `perf:${l.id}:${i + 1}`, label: `${l.name} stage ${i + 1}`, level }))),
  ...Object.values(SWAPS).map((s) => ({ kind: 'part' as const, id: s.key, label: `Engine swap: ${s.name}`, level: s.level })), ...Object.entries(FINISHES).map(([id, f]) => ({ kind: 'part' as const, id: 'finish:' + id, label: `${f.name} paint`, level: f.level })),
  ...RIM_SERIES.map((s) => ({ kind: 'part' as const, id: 'rims:' + s.id, label: `${s.name} rims`, level: s.level })), ...KIT_SERIES.map((s) => ({ kind: 'part' as const, id: 'kits:' + s.id, label: s.id === 'wide' ? 'Wide-body kits' : `${s.name} body parts`, level: s.level })),
  ...Object.entries(TYRES).map(([id, t]) => ({ kind: 'part' as const, id: 'tyre:' + id, label: t.name, level: t.level })), ...Object.entries(UNDER).map(([id, u]) => ({ kind: 'part' as const, id: 'under:' + id, label: id === 'solid' ? u.name : `Under-glow: ${u.name.toLowerCase()}`, level: u.level })),
  { kind: 'part' as const, id: 'fx:flames', label: FLAMES.name, level: FLAMES.level }, ...DEALS.map((d) => ({ kind: 'part' as const, id: 'deal:' + d.id, label: d.name, level: d.level })),
  ...EVENT_TIER_LEVEL.map((level, i) => ({ kind: 'event' as const, id: 'tier:' + CLASSES[i], label: `Class ${CLASSES[i]} events`, level })), ...(Object.keys(DISTRICT_LEVEL) as DistrictKind[]).filter((k) => k !== 'wild' && DISTRICT_NAME[k]).map((k) => ({ kind: 'district' as const, id: k, label: DISTRICT_NAME[k], level: DISTRICT_LEVEL[k] })),
];
const byLevel: Unlock[][] = Array.from({ length: MAX_LEVEL + 1 }, () => []);
for (const g of groups()) if (g.level > 1) byLevel[g.level].push({ kind: g.kind, id: g.id, label: g.label });
/** Everything that opens at exactly this level, cars first. `cars` = ids that are really in the game (default: the 32 of the first lineup). */
export function unlocksAt(level: number, cars?: ReadonlySet<string>): Unlock[] {
  const out: Unlock[] = []; for (const c of Object.values(CAR_ITEMS)) if (c.level === level && level > 1 && (cars ? cars.has(c.id) : c.wave === 1)) out.push({ kind: 'car', id: c.id, label: c.name }); return out.concat(byLevel[level] ?? []);
}
/** Short lines for the level-up screen. Performance stages are folded together so that a level never turns into a price list. */
export function unlockLabels(level: number, cars?: ReadonlySet<string>): string[] {
  const all = unlocksAt(level, cars), perf = all.filter((u) => u.id.startsWith('perf:')), rest = all.filter((u) => !u.id.startsWith('perf:')).map((u) => (u.kind === 'district' ? `${u.label} events` : u.label));
  for (let s = 1; s <= 4; s++) { const lines = perf.filter((u) => u.id.endsWith(':' + s)).map((u) => u.id.split(':')[1]!.replace('diff', 'differential')); if (lines.length) rest.push(`Stage ${s}: ${lines.join(', ')}`); }
  rest.push(`Bonus ${levelBonus(level).toLocaleString('en-US')} CR`); return rest;
}
export const classForLevel = (level: number): CarClass => { let t = 0; while (t + 1 < CLASSES.length && level >= EVENT_TIER_LEVEL[t + 1]) t++; return CLASSES[t]; };
