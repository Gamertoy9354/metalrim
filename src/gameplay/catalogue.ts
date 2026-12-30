// Everything that can be bought: cars, performance stages, engine swaps, rims, body parts, finishes, lights, smoke ...
// Pure data plus lookups. An item is named by its key "<kind>:<id>" ("rim:mesh-9", "finish:candy"); per-car items carry the car
// ("perf:kaido-s14:engine:3", "swap:kaido-s14:v12"). Those keys are also what the profile stores as owned (save.p.parts).
import type { CarClass, CarConfig, CarSpec, EngineType, PaintFinish } from '../core/contracts/vehicle.ts';
import { hashStr } from '../core/rng.ts';
import { nice, PERF_BASE, PERF_STAGE } from './economy.ts';

export type ItemKind = 'car' | 'perf' | 'swap' | 'finish' | 'rim' | 'tyre' | 'kit' | 'under' | 'head' | 'smoke' | 'flame' | 'fx' | 'horn' | 'plate' | 'livery';
export interface Item { key: string; kind: ItemKind; id: string; name: string; price: number; level: number }

/* ------------------------------------------------ cars ------------------------------------------------ */
export interface CarItem extends Item { cls: CarClass; starter: boolean; wave: 1 | 2 }           // wave 2 = second lineup (docs/CARS.md 2b), offered as soon as its spec exists
const car = (id: string, name: string, cls: CarClass, price: number, level: number, wave: 1 | 2 = 1): CarItem => ({ key: 'car:' + id, kind: 'car', id, name, cls, price, level, wave, starter: level === 1 && wave === 1 });
export const CAR_ITEMS: Record<string, CarItem> = Object.fromEntries([
  car('senko-mika', 'Senko Mika', 'D', 28500, 1), car('hoshino-hachi', 'Hoshino Hachi', 'D', 34000, 1), car('takeda-shuriken', 'Takeda Shuriken R', 'C', 43000, 1),
  car('kaido-s14', 'Kaido Sylph S14', 'C', 52000, 2), car('senko-savant', 'Senko Savant', 'C', 58000, 3), car('brandt-e3', 'Brandt E3 Evo', 'C', 66000, 4), car('silbern-berg', 'Silbern Bergwagen', 'C', 74000, 5),
  car('kaido-280', 'Kaido Fairline 280 Wide', 'B', 88000, 6), car('silbern-wolf', 'Silbern A-Wolf', 'B', 98000, 7), car('brandt-kontra', 'Brandt Kontra 36', 'B', 110000, 8), car('kaido-kage', 'Kaido Kage Z', 'B', 125000, 9),
  car('senko-rs7', 'Senko RS-VII', 'B', 142000, 10), car('kaido-kenji', "Kaido Kenji GT '73", 'B', 160000, 11), car('kessler-dread', 'Kessler Dreadnought', 'B', 180000, 12), car('silbern-flugel', 'Silbern Flugel 300', 'B', 200000, 13),
  car('ironhorse-brute', 'Ironhorse Brute', 'A', 220000, 14), car('bullhorn-marauder', 'Bullhorn Marauder R/T', 'A', 245000, 15), car('kaido-zeta', 'Kaido Zeta Proto', 'A', 270000, 16), car('reinhardt-witwe', 'Reinhardt Witwe Turbo', 'A', 300000, 17),
  car('kaido-gt32', 'Kaido GT-32 Kaiju', 'A', 330000, 18), car('takeda-aurora', 'Takeda Aurora NS', 'A', 360000, 19), car('kaido-gt34', 'Kaido GT-34 Raijin', 'A', 390000, 20),
  car('dominion-manta', 'Dominion Manta C7', 'S', 430000, 21), car('tempesta-galvano', 'Tempesta Galvano', 'S', 530000, 23), car('corsini-ardente', 'Corsini Ardente', 'S', 640000, 25), car('ashdown-vortex', 'Ashdown Vortex 220', 'S', 750000, 27),
  car('volkner-gto', 'Volkner GTO-90', 'S', 870000, 29), car('corsini-p4', 'Corsini P4 Prototipo', 'S', 990000, 31),
  car('tempesta-contra', 'Tempesta Contra LP', 'X', 1150000, 34), car('nyx-goblin', 'Nyx Goblin V12', 'X', 1300000, 37), car('axiom-ion', 'Axiom Ion', 'X', 1500000, 40), car('axiom-monolith', 'Axiom Monolith', 'X', 1800000, 43),
  // second lineup
  car('volkner-bubble', 'Volkner Bubble', 'D', 24000, 1, 2), car('nordvik-brick', 'Nordvik 240 Brick', 'D', 36000, 2, 2), car('kaido-s13', 'Kaido Sylph S13', 'C', 47000, 2, 2), car('takeda-kunai', 'Takeda Kunai R', 'C', 49000, 3, 2),
  car('lanza-rallye', 'Lanza Rallye HF', 'C', 70000, 5, 2), car('bullhorn-crusher', 'Bullhorn Crusher', 'C', 92000, 8, 2), car('hoshino-strider', 'Hoshino Strider V', 'B', 115000, 9, 2), car('raiden-nine', 'Raiden Nine R', 'B', 150000, 10, 2),
  car('lanza-strada', 'Lanza Strada S', 'B', 185000, 12, 2), car('ashdown-sovereign', 'Ashdown Sovereign', 'B', 215000, 14, 2), car('brandt-zwei', 'Brandt Zwei CS', 'A', 240000, 15, 2), car('bullhorn-ratrod', 'Bullhorn Rat Rod', 'A', 260000, 16, 2),
  car('corsini-trento', 'Corsini Trento', 'A', 320000, 18, 2), car('hoshino-regent', 'Hoshino Regent RZ', 'A', 375000, 19, 2), car('silbern-gts', 'Silbern GT-S', 'S', 480000, 22, 2), car('tempesta-demonio', 'Tempesta Demonio SV', 'S', 700000, 26, 2),
  car('ironhorse-silhouette', 'Ironhorse Silhouette 5', 'S', 810000, 28, 2), car('alfieri-sei', 'Alfieri Sei C', 'S', 930000, 30, 2), car('tempesta-fulmine', 'Tempesta Fulmine', 'X', 1650000, 42, 2), car('nordvik-regnar', 'Nordvik Regnar', 'X', 2000000, 46, 2),
].map((c) => [c.id, c]));
const CLASS_LEVEL: Record<CarClass, number> = { D: 1, C: 3, B: 8, A: 16, S: 24, X: 36 };
/** Works for cars that are not in the table, too, as long as a spec is given. */
export function carItem(id: string, spec?: Pick<CarSpec, 'name' | 'cls' | 'price'>): CarItem {
  return CAR_ITEMS[id] ?? { key: 'car:' + id, kind: 'car', id, name: spec?.name ?? id, cls: spec?.cls ?? 'C', price: spec?.price || 60000, level: CLASS_LEVEL[spec?.cls ?? 'C'], starter: false, wave: 2 };
}
export const STARTERS: readonly string[] = Object.values(CAR_ITEMS).filter((c) => c.starter).map((c) => c.id);

/* ------------------------------------------------ performance: 12 lines x 4 stages ------------------------------------------------ */
export type PerfId = Exclude<keyof CarConfig['perf'], 'swap'>;
export interface PerfLine { id: PerfId; name: string; what: string; weight: number; levels: readonly [number, number, number, number]; stages: readonly [string, string, string, string]; ev?: { name: string; stages: readonly [string, string, string, string] } } // weight = price factor
const line = (id: PerfId, name: string, what: string, weight: number, levels: PerfLine['levels'], stages: string, ev?: [string, string]): PerfLine =>
  ({ id, name, what, weight, levels, stages: stages.split('|') as unknown as PerfLine['stages'], ev: ev && { name: ev[0], stages: ev[1].split('|') as unknown as PerfLine['stages'] } });
export const PERF_LINES: readonly PerfLine[] = [
  line('engine', 'Engine', 'More torque everywhere', 1.6, [1, 5, 14, 29], 'Street map|Cams and head work|Forged bottom end|Race block', ['Motors', 'Street map|Rewound stators|Oil-cooled rotors|Race motors']),
  line('turbo', 'Forced induction', 'A bigger punch, a little later', 1.5, [2, 7, 17, 33], 'Low-pressure kit|Street turbo|Ball-bearing twin scroll|Very big turbo', ['Boost converter', '400 volt inverter|600 volt inverter|800 volt inverter|Silicon carbide stack']),
  line('intake', 'Intake', 'Breathes better, sounds better', 0.7, [1, 3, 11, 25], 'Panel filter|Cold air box|Ported plenum|Individual throttles', ['Battery cooling', 'Bigger radiator|Twin pumps|Refrigerant loop|Immersion cooling']),
  line('exhaust', 'Exhaust', 'Top-end power and noise', 0.8, [1, 3, 11, 24], 'Rear silencer|Cat-back system|Headers and mid pipe|Straight-through titanium', ['Sound and power stage', 'Sport tone|Track tone|Overboost stage|Full discharge']),
  line('gearbox', 'Gearbox', 'Faster shifts, closer ratios', 1.1, [2, 6, 15, 31], 'Short shifter|Close-ratio set|Dog box|Sequential', ['Reduction gear', 'Polished gears|Short final drive|Straight-cut gears|Two-speed race unit']),
  line('clutch', 'Clutch and flywheel', 'Revs up quicker, holds more torque', 0.6, [2, 5, 13, 27], 'Sport clutch|Light flywheel|Twin plate|Carbon triple plate', ['Torque control', 'Sharper pedal map|Faster controller|Vectoring|Race controller']),
  line('tyres', 'Tyre compound', 'Grip, in every direction', 1.2, [1, 4, 12, 28], 'Fresh rubber|Soft street compound|Track compound|Qualifying compound'),
  line('brakes', 'Brakes', 'Later is faster', 0.9, [1, 4, 12, 26], 'Sport pads|Slotted discs|Six-piston kit|Carbon ceramic'),
  line('suspension', 'Suspension', 'Flatter, calmer, more precise', 1, [1, 4, 13, 30], 'Lowering springs|Adjustable coilovers|Track geometry|Race dampers'),
  line('weight', 'Weight reduction', 'Helps everything except comfort', 1.3, [2, 8, 18, 35], 'Remove the clutter|Bucket seats, thin glass|Composite panels|Bare carbon shell'),
  line('nitro', 'Nitro', 'Longer burn, harder push, faster refill', 1, [1, 6, 16, 32], 'Single bottle|Twin bottles|Direct port|Purge and heater', ['Supercapacitor', 'Small bank|Double bank|Fast charger|Race bank']),
  line('diff', 'Differential', 'Puts the power down, holds the slide', 0.8, [2, 6, 15, 29], 'One-way plate pack|Limited slip|Two-way race diff|Electronic race diff'),
];
const LINE = new Map<string, PerfLine>(PERF_LINES.map((l) => [l.id, l]));
export const perfLine = (id: string): PerfLine => LINE.get(id) ?? PERF_LINES[0];
export const perfPrice = (id: string, stage: number, cls: CarClass): number => (stage < 1 ? 0 : nice(PERF_BASE[cls] * PERF_STAGE[Math.min(stage, 4) - 1] * perfLine(id).weight));

/* ------------------------------------------------ engine swaps ------------------------------------------------ */
export interface SwapItem extends Item { type: EngineType; litres: number }
const swap = (id: string, name: string, type: EngineType, litres: number, price: number, level: number): SwapItem => ({ key: 'swap:' + id, kind: 'swap', id, name, type, litres, price, level });
/** Ids for CarConfig.perf.swap. The vehicle module owns the engines themselves; ids it adds later are priced by swapItem() from their type. */
export const SWAPS: Record<string, SwapItem> = Object.fromEntries([
  swap('i4-na', 'Shrieker 2.2, four cylinders, 9,000 rpm', 'I4', 2.2, 9000, 4), swap('i4-turbo', 'Anvil 2.0 turbo four', 'I4', 2, 14000, 6), swap('r2-turbo', 'Hornet twin rotor turbo', 'R2', 1.3, 19000, 8), swap('i5-turbo', 'Quintet 2.5 turbo five', 'I5', 2.5, 28000, 10),
  swap('v8-cross', 'Thunderhead 5.7 V8', 'V8X', 5.7, 38000, 12), swap('v6-twin', 'Zeta 3.8 twin turbo V6', 'V6', 3.8, 50000, 14), swap('i6-twin', 'Kaiju 2.6 twin turbo straight six', 'I6', 2.6, 68000, 16), swap('f6-turbo', 'Witwe 3.6 turbo flat six', 'F6', 3.6, 90000, 19),
  swap('v8-super', 'Thunderhead 6.2 supercharged V8', 'V8X', 6.2, 115000, 21), swap('r3-turbo', 'Triple Hornet three rotor turbo', 'R3', 2, 130000, 23), swap('v8-flat', 'Scalpel 4.5 flat-plane V8', 'V8F', 4.5, 155000, 26), swap('v10', 'Decima 5.2 V10', 'V10', 5.2, 195000, 28),
  swap('v12', 'Dodici 6.5 V12', 'V12', 6.5, 270000, 33), swap('ev', 'Axiom twin motor pack', 'EV', 0, 340000, 39), swap('w16', 'Sedici 8.0 quad turbo W16', 'W16', 8, 480000, 45),
].map((s) => [s.id, s]));
const TYPE_SWAP: Record<EngineType, string> = { I3: 'i4-na', I4: 'i4-turbo', I5: 'i5-turbo', I6: 'i6-twin', F4: 'i4-turbo', F6: 'f6-turbo', V6: 'v6-twin', V8X: 'v8-cross', V8F: 'v8-flat', V10: 'v10', V12: 'v12', W16: 'w16', R2: 'r2-turbo', R3: 'r3-turbo', EV: 'ev' };
/** Unknown ids are matched by engine type, else by what the id says ("rb-i6-twin" -> straight six). */
export function swapItem(id: string, type?: EngineType, name?: string): SwapItem {
  const known = SWAPS[id]; if (known) return known;
  const guess = type ?? (Object.keys(TYPE_SWAP) as EngineType[]).sort((a, b) => b.length - a.length).find((t) => id.toLowerCase().includes(t.toLowerCase())) ?? 'I6', like = SWAPS[TYPE_SWAP[guess]];
  return { ...like, key: 'swap:' + id, id, name: name ?? id.replace(/[-_]/g, ' ') };
}

/* ------------------------------------------------ paint, rims, tyres, body ------------------------------------------------ */
/** Colours are free, always. Finishes are bought once and then work on every car, on its trim and on its rims. */
export const FINISHES: Record<PaintFinish, { name: string; price: number; level: number }> = {
  gloss: { name: 'Gloss', price: 0, level: 1 }, metallic: { name: 'Metallic', price: 0, level: 1 }, satin: { name: 'Satin', price: 1400, level: 3 }, matte: { name: 'Matte', price: 1800, level: 4 }, rust: { name: 'Patina', price: 2200, level: 6 }, pearl: { name: 'Pearl', price: 3200, level: 8 },
  candy: { name: 'Candy', price: 4800, level: 11 }, brushed: { name: 'Brushed metal', price: 7000, level: 14 }, carbon: { name: 'Bare carbon', price: 14000, level: 18 }, chameleon: { name: 'Chameleon', price: 20000, level: 24 }, chrome: { name: 'Chrome', price: 32000, level: 30 },
};
export interface Series { id: string; name: string; price: number; level: number }
/** Rims and body parts come in series: the asset libraries can grow without anybody touching prices. */
export const RIM_SERIES: readonly Series[] = [
  { id: 'street', name: 'Street', price: 900, level: 1 }, { id: 'sport', name: 'Sport', price: 1900, level: 3 }, { id: 'track', name: 'Track', price: 4200, level: 9 }, { id: 'forged', name: 'Forged', price: 9500, level: 16 }, { id: 'show', name: 'Show', price: 16000, level: 22 }, { id: 'works', name: 'Works', price: 30000, level: 32 }, { id: 'crown', name: 'Crown', price: 75000, level: 42 },
];
export const KIT_SERIES: readonly Series[] = [ // price = factor on the base price of the slot
  { id: 'street', name: 'Street', price: 1, level: 1 }, { id: 'sport', name: 'Sport', price: 1.8, level: 5 }, { id: 'race', name: 'Race', price: 3.4, level: 13 }, { id: 'wide', name: 'Wide body', price: 6, level: 20 }, { id: 'works', name: 'Works', price: 10, level: 31 },
];
export const KIT_SLOTS: Record<keyof CarConfig['kit'], { name: string; price: number }> = {
  front: { name: 'Front bumper', price: 1500 }, skirts: { name: 'Side skirts', price: 1000 }, rear: { name: 'Rear diffuser', price: 1300 }, wing: { name: 'Rear wing', price: 1400 }, hood: { name: 'Hood', price: 1200 }, roof: { name: 'Roof', price: 1100 }, fenders: { name: 'Fenders', price: 2200 }, canards: { name: 'Canards', price: 500 }, exhaust: { name: 'Exhaust tips', price: 600 }, mirrors: { name: 'Mirrors', price: 400 },
};
export const TYRES: Record<CarConfig['wheels']['tyre'], { name: string; price: number; level: number }> = {
  street: { name: 'Street tyres', price: 0, level: 1 }, drift: { name: 'Drift tyres', price: 1600, level: 2 }, sport: { name: 'Sport tyres', price: 2400, level: 3 }, offroad: { name: 'All-terrain tyres', price: 2000, level: 5 }, semi: { name: 'Semi slicks', price: 9000, level: 12 },
};
/* lights and theatre: [price, level] of anything of that kind that is not the stock one, spread over a few levels by id */
const LOOSE: Record<'head' | 'smoke' | 'flame' | 'horn' | 'plate' | 'livery', { name: string; price: number; levels: readonly number[]; free: readonly string[] }> = {
  head: { name: 'Headlight colour', price: 600, levels: [1, 1, 5, 9], free: ['', 'stock', 'white', 'default'] }, smoke: { name: 'Smoke colour', price: 1200, levels: [2, 2, 7, 15], free: ['', 'stock', 'white', 'default'] },
  flame: { name: 'Nitro colour', price: 1800, levels: [5, 5, 10, 19], free: ['', 'stock', 'blue', 'default'] }, horn: { name: 'Horn', price: 700, levels: [1, 2, 6, 12], free: ['', 'stock', 'default'] },
  plate: { name: 'Plate style', price: 400, levels: [1, 3, 8, 16], free: ['', 'stock', 'default'] }, livery: { name: 'Design', price: 2500, levels: [1, 4, 10, 17, 25], free: ['', 'stock', 'none'] },
};
export const UNDER: Record<CarConfig['lights']['underMode'], { name: string; price: number; level: number }> = {
  solid: { name: 'Under-glow', price: 2500, level: 3 }, pulse: { name: 'Pulse mode', price: 1200, level: 7 }, chase: { name: 'Chase mode', price: 2200, level: 11 }, rainbow: { name: 'Rainbow mode', price: 4500, level: 17 }, beat: { name: 'Music mode', price: 6500, level: 22 },
};
export const FLAMES = { name: 'Exhaust flames', price: 3500, level: 4 } as const;

/* ------------------------------------------------ libraries from the asset pipeline ------------------------------------------------ */
/** What we read from rims.json / parts.json; every field but the id may be missing. */
interface RawPart { id?: string; name?: string; label?: string; slot?: string; type?: string; kind?: string; category?: string; series?: string; style?: string; tier?: number; price?: number; level?: number; material?: string; tags?: string[] }
interface LibraryItem { id: string; name: string; slot?: keyof CarConfig['kit']; series: string; price?: number; level?: number }
const RIMS = new Map<string, LibraryItem>(), PARTS = new Map<string, LibraryItem>();
const title = (id: string): string => id.replace(/[-_]+/g, ' ').replace(/\b[a-z]/g, (c) => c.toUpperCase());
const SERIES_HINT: [RegExp, string][] = [[/crown|gold|jewel/, 'crown'], [/works|carbon|one-?off|hyper/, 'works'], [/wide|flare|rocket|box/, 'wide'], [/show|vip|deep|dish|lux|classic/, 'show'], [/forged|gt\b|gt-/, 'forged'], [/race|track|motorsport|time-?attack|swan/, 'track'], [/sport|drift|mesh|split/, 'sport'], [/street|stock|oem|steel/, 'street']];
const seriesOf = (r: RawPart, id: string, list: readonly Series[]): string => {
  const direct = [r.series, r.category].find((s) => s && list.some((x) => x.id === s.toLowerCase())); if (direct) return direct.toLowerCase();
  if (typeof r.tier === 'number') return list[Math.max(0, Math.min(list.length - 1, Math.round(r.tier)))].id;
  const text = [id, r.name, r.category, r.series, r.style, r.material, ...(Array.isArray(r.tags) ? r.tags : [])].filter(Boolean).join(' ').toLowerCase();
  for (const [re, s] of SERIES_HINT) if (re.test(text)) { const hit = list.find((x) => x.id === s) ?? (s === 'track' ? list.find((x) => x.id === 'race') : undefined); if (hit) return hit.id; }
  return list[hashStr(id) % (list.length - 1)].id;                                                   // no hint at all: stable, but never the top series
};
const rows = (json: unknown): RawPart[] => {                                                         // array | { rims: [...] } | { items: [...] } | { wing: [...], hood: [...] } | { "<id>": {...} }
  if (Array.isArray(json)) return json.map((x) => (typeof x === 'string' ? { id: x } : (x as RawPart)));
  if (!json || typeof json !== 'object') return [];
  const o = json as Record<string, unknown>; for (const k of ['rims', 'parts', 'items', 'list']) if (o[k] && typeof o[k] === 'object') return rows(o[k]);
  return Object.entries(o).flatMap(([k, v]): RawPart[] => (Array.isArray(v) ? rows(v).map((r) => ({ ...r, slot: r.slot ?? k })) : v && typeof v === 'object' ? [{ id: k, ...(v as RawPart) }] : []));
};
const SLOT_ALIAS: Record<string, keyof CarConfig['kit']> = { bumper: 'front', bumperf: 'front', splitter: 'front', lip: 'front', skirt: 'skirts', side: 'skirts', diffuser: 'rear', bumperr: 'rear', spoiler: 'wing', bonnet: 'hood', scoop: 'hood', vent: 'hood', fender: 'fenders', flare: 'fenders', flares: 'fenders', canard: 'canards', tip: 'exhaust', tips: 'exhaust', mirror: 'mirrors' };
const slotOf = (r: RawPart): keyof CarConfig['kit'] | undefined => { for (const s of [r.slot, r.kind, r.type, r.category]) { const k = s?.toLowerCase(); if (!k) continue; if (k in KIT_SLOTS) return k as keyof CarConfig['kit']; if (SLOT_ALIAS[k]) return SLOT_ALIAS[k]; } return undefined; };
export function loadRims(json: unknown): number { RIMS.clear(); for (const r of rows(json)) if (r.id && r.id !== 'stock') RIMS.set(r.id, { id: r.id, name: r.name ?? r.label ?? title(r.id), series: seriesOf(r, r.id, RIM_SERIES), price: r.price, level: r.level }); return RIMS.size; }
export function loadParts(json: unknown): number { PARTS.clear(); for (const r of rows(json)) if (r.id && r.id !== 'stock') PARTS.set(r.id, { id: r.id, name: r.name ?? r.label ?? title(r.id), slot: slotOf(r), series: seriesOf(r, r.id, KIT_SERIES), price: r.price, level: r.level }); return PARTS.size; }
export const rimIds = (): string[] => [...RIMS.keys()];
export const partIds = (slot: keyof CarConfig['kit']): string[] => [...PARTS.values()].filter((p) => p.slot === slot).map((p) => p.id);

/* ------------------------------------------------ lookup ------------------------------------------------ */
const FREE = (kind: ItemKind, id: string, name: string): Item => ({ key: `${kind}:${id}`, kind, id, name, price: 0, level: 1 });
const spread = (id: string, base: number, factor: number): number => nice(base * (1 + factor * ((hashStr(id + '$') % 1000) / 1000 - 0.5)));
/** Price tag of everything that is not a car, a performance stage or an engine. `slot` is needed for body parts that are not in the library. */
export function itemOf(kind: Exclude<ItemKind, 'car' | 'perf' | 'swap'>, id: string, slot?: keyof CarConfig['kit']): Item {
  const key = `${kind}:${id}`;
  switch (kind) {
    case 'finish': { const f = FINISHES[id as PaintFinish] ?? FINISHES.gloss; return { key, kind, id, name: f.name + ' paint', price: f.price, level: f.level }; }
    case 'tyre': { const t = TYRES[id as keyof typeof TYRES] ?? TYRES.street; return { key, kind, id, name: t.name, price: t.price, level: t.level }; }
    case 'under': { const u = UNDER[id as keyof typeof UNDER] ?? UNDER.solid; return { key, kind, id, name: u.name, price: u.price, level: u.level }; }
    case 'fx': return { key, kind, id, name: FLAMES.name, price: FLAMES.price, level: FLAMES.level };
    case 'rim': {
      if (id === 'stock' || !id) return FREE(kind, 'stock', 'Original rims');
      const r = RIMS.get(id), s = RIM_SERIES.find((x) => x.id === (r?.series ?? seriesOf({}, id, RIM_SERIES)))!; return { key, kind, id, name: `${r?.name ?? title(id)} rims`, price: r?.price ?? spread(id, s.price, 0.3), level: r?.level ?? s.level };
    }
    case 'kit': {
      if (id === 'stock' || id === 'none' || !id) return FREE(kind, 'stock', 'Original part');
      const p = PARTS.get(id), at = KIT_SLOTS[p?.slot ?? slot ?? 'front'], s = KIT_SERIES.find((x) => x.id === (p?.series ?? seriesOf({}, id, KIT_SERIES)))!; return { key, kind, id, name: p?.name ?? `${title(id)}`, price: p?.price ?? spread(id, at.price * s.price, 0.2), level: p?.level ?? s.level };
    }
    default: {
      const l = LOOSE[kind]; if (l.free.includes(id.toLowerCase())) return FREE(kind, id, l.name); const n = hashStr(id) % l.levels.length;
      return { key, kind, id, name: `${l.name} ${id.startsWith('#') ? id.toUpperCase() : title(id)}`, price: nice(l.price * (1 + 0.5 * n)), level: l.levels[n] };
    }
  }
}
export const perfItem = (carId: string, cls: CarClass, id: string, stage: number, electric = false): Item => {
  const l = perfLine(id), v = electric && l.ev ? l.ev : l; return { key: `perf:${carId}:${id}:${stage}`, kind: 'perf', id, name: stage > 0 ? `${v.name}, stage ${stage}: ${v.stages[Math.min(4, stage) - 1]}` : `${v.name}, standard`, price: perfPrice(id, stage, cls), level: stage > 0 ? l.levels[Math.min(4, stage) - 1] : 1 };
};
/** Everything a configuration uses, except the car itself and free sliders (stance, tint, tuning, sizes, texts and all colours). */
export function itemsOf(c: CarConfig, cls: CarClass, electric = false): Item[] {
  const out: Item[] = [], add = (i: Item): void => { if (i.price > 0 && !out.some((o) => o.key === i.key)) out.push(i); };
  for (const l of PERF_LINES) for (let s = 1; s <= Math.min(4, c.perf[l.id] | 0); s++) add(perfItem(c.carId, cls, l.id, s, electric));   // stages build on each other
  if (c.perf.swap) { const s = swapItem(c.perf.swap); add({ ...s, key: `swap:${c.carId}:${s.id}` }); }
  add(itemOf('finish', c.paint.finish)); add(itemOf('finish', c.paint.secondaryFinish)); add(itemOf('finish', c.wheels.rimFinish)); add(itemOf('rim', c.wheels.rim)); add(itemOf('tyre', c.wheels.tyre));
  for (const slot of Object.keys(KIT_SLOTS) as (keyof CarConfig['kit'])[]) add(itemOf('kit', c.kit[slot], slot));
  add(itemOf('head', c.lights.head)); if (c.lights.under) { add(itemOf('under', 'solid')); add(itemOf('under', c.lights.underMode)); }
  add(itemOf('smoke', c.fx.smoke)); add(itemOf('flame', c.fx.nitro)); if (c.fx.flames) add(itemOf('fx', 'flames')); add(itemOf('horn', c.horn)); add(itemOf('plate', c.plate.style));
  return out;
}
