// Voices. buildModel() turns "what the car is" (EngineSpec), "what the owner did to it" (upgrades) and "what it should sound like" (the tables below)
// into the physical EngineModel the synthesizer runs on.
//
//   BASE        neutral four-stroke
//   TYPE_TONE   what every engine of a family shares: pipework, valve timing, irregularity
//   CAR_TONE    one entry per car: the details a fan listens for
//
// Lengths are metres, frequencies hertz, angles crank degrees. Everything not listed falls back one level.
import type { CarConfig, CarSpec, EngineSpec, EngineType } from '../../core/contracts/vehicle.ts';
import { DEFAULT_LAYOUT, LAYOUTS, type LayoutName } from './layouts.ts';
import { LEVELS } from './levels.ts';
import type { EngineModel, EvModel } from './model.ts';

export interface Tone {
  layout: LayoutName;
  /* gas exchange */ evo: number; exDur: number; exFlank: number; ivo: number; inDur: number; cr: number; valve: number; pipeZ: number; burn: number;
  /* irregularity */ spread: number; cvIdle: number; cvLoad: number; lope: number; cold: number;
  /* pipework */ prim: number; uneven: number[]; second: number[]; mid: number; tail: number; yColl: number; yMid: number; turbine: number; cross: number;
  /* muffler */ ch1: number; ch2: number; neck: number; box: number;      // box = area ratio of the stock muffler
  steep: number; turb: number; turbHz: number; jet: number; hot: number; mouthHz: number; asym: number;
  /* tone */ bassHz: number; bassDb: number; bodyHz: number; bodyDb: number; bodyQ: number; edgeHz: number; edgeDb: number; edgeQ: number; airDb: number;
  /* intake */ itb: number; runner: number; plenumHz: number; plenumQ: number; duct: number; induction: number;
  /* mechanics */ tickHz: [number, number, number]; tick: number; knock: number; knockHz: number; chainOrder: number; chain: number; fanOrder: number; fan: number;
  /* forced */ turboHz: number; spool: number; surge: number; gate: number; antiLag: number; scOrder: number; scLobes: number;
  /* gears */ straight: number; diffWhine: number;
  /* behaviour */ hardCut: number; crankRpm: number; crankTime: number; starterHz: number; cabin: number; boomHz: number; cam: number;
  /* levels in dB relative to the family default */ exhaustDb: number; intakeDb: number; mechDb: number; forcedDb: number;
  ev: EvModel | null;
}

const BASE: Tone = {
  layout: 'i4', evo: 130, exDur: 248, exFlank: 0.35, ivo: 346, inDur: 242, cr: 10, valve: 1, pipeZ: 1, burn: 3.3,
  spread: 0.05, cvIdle: 0.16, cvLoad: 0.035, lope: 0, cold: 0.2,
  prim: 0.45, uneven: [], second: [0.5], mid: 1.7, tail: 0.55, yColl: 2, yMid: 2.4, turbine: 0, cross: 0,
  ch1: 0.42, ch2: 0.27, neck: 0.1, box: 7,
  steep: 0.55, turb: 0.036, turbHz: 900, jet: 0.1, hot: 1, mouthHz: 3000, asym: 0.09,
  bassHz: 130, bassDb: 0, bodyHz: 220, bodyDb: 0, bodyQ: 0.9, edgeHz: 2400, edgeDb: 0, edgeQ: 0.8, airDb: 0,
  itb: 0, runner: 0.36, plenumHz: 125, plenumQ: 1.8, duct: 0.55, induction: 0.1,
  tickHz: [2300, 4100, 7200], tick: 0.4, knock: 0.1, knockHz: 1250, chainOrder: 21, chain: 0.01, fanOrder: 9, fan: 0,
  turboHz: 0, spool: 0.5, surge: 0, gate: 0, antiLag: 0, scOrder: 0, scLobes: 4,
  straight: 0, diffWhine: 0.1,
  hardCut: 0.7, crankRpm: 230, crankTime: 0.65, starterHz: 460, cabin: 0.55, boomHz: 78, cam: 0,
  exhaustDb: 0, intakeDb: 0, mechDb: 0, forcedDb: 0, ev: null,
};
const TURBO = { turbine: 0.75, prim: 0.2, second: [0.7], yColl: 2.6, turboHz: 7200, surge: 0.25, burn: 3.1 } satisfies Partial<Tone>;

const TYPE_TONE: Record<EngineType, Partial<Tone>> = {
  I3: { layout: 'i3', prim: 0.35, spread: 0.07 },
  I4: { layout: 'i4tri' },
  I5: { layout: 'i5', prim: 0.4, uneven: [0.12, 0.04, 0, 0.04, 0.12], spread: 0.08 },
  I6: { layout: 'i6', prim: 0.46, spread: 0.045 },
  F4: { layout: 'f4', prim: 0.32, second: [0.35, 1.25], spread: 0.09, tickHz: [1900, 3500, 6100], bassDb: 2 },
  F6: { layout: 'f6', prim: 0.36, second: [0.45], mid: 0.8, cross: 0.4, spread: 0.06, fanOrder: 18, fan: 0.03 },
  V6: { layout: 'v6', prim: 0.38, second: [0.8], cross: 0.7, spread: 0.06 },
  V8X: { layout: 'v8cross', prim: 0.62, second: [0.5], mid: 2.1, cross: 0.35, spread: 0.07, cvIdle: 0.2, exFlank: 0.28, bassHz: 110, bassDb: 2, tickHz: [1700, 3200, 5600], boomHz: 62, fanOrder: 7, fan: 0.012 },
  V8F: { layout: 'v8flat', prim: 0.5, second: [0.4], mid: 1.2, cross: 0.25, spread: 0.045, exFlank: 0.55, steep: 0.8 },
  V10: { layout: 'v10', prim: 0.5, second: [0.35], mid: 1.2, cross: 0.35, spread: 0.05, exFlank: 0.5, steep: 0.75 },
  V12: { layout: 'v12', prim: 0.46, second: [0.5], mid: 1.2, cross: 0.3, spread: 0.045, exFlank: 0.5, steep: 0.75 },
  W16: { layout: 'w16', prim: 0.22, second: [0.6], mid: 1.3, cross: 0.6, turbine: 0.7, turboHz: 5600, surge: 0.36, spread: 0.05, cvLoad: 0.018, jet: 0.06, bassDb: 2 },
  R2: { layout: 'r2', evo: 195, exDur: 393, exFlank: 0.92, ivo: 520, inDur: 380, cr: 9, prim: 0.38, second: [0.5], mid: 1.9, spread: 0.07, cvIdle: 0.34, cvLoad: 0.05, lope: 0.5, steep: 0.95, turb: 0.05, tick: 0.12, knock: 0.05, valve: 1.25, burn: 3.6 },
  R3: { layout: 'r3', evo: 188, exDur: 410, exFlank: 1, ivo: 500, inDur: 420, cr: 10, prim: 0.5, second: [0.45], mid: 1.1, spread: 0.05, cvIdle: 0.36, cvLoad: 0.04, lope: 0.75, steep: 1, turb: 0.05, itb: 1, runner: 0.24, tick: 0.1, knock: 0.05, valve: 1.3, burn: 3.6 },
  EV: { crankTime: 0.35, starterHz: 0, cabin: 0.4, boomHz: 60, diffWhine: 0, ev: { poles: 4, gear1: 29, gear2: 8.7, carrier: 7600, whine: 1, inverter: 1, layer: 1, sub: 1, root: 55, chord: [1, 1.5, 2], formant: 2600 } },
};

/** Car id -> voice. Real engines named in the comments are what was studied; they never appear in the game. */
export const CAR_TONE: Record<string, Partial<Tone>> = {
  // 1.6 twin cam on four throttles, long 4-2-1 header, one big straight-through can: light, reedy, and it howls past 5500
  'hoshino-hachi': { prim: 0.4, second: [0.42], mid: 2.0, box: 4, ch1: 0.5, ch2: 0.5, itb: 0.8, runner: 0.3, duct: 0.3, bodyHz: 480, bodyDb: 4, edgeHz: 1500, edgeDb: 5, intakeDb: 3, cabin: 0.25 },
  // small iron block, cast 4-1 manifold, soft little muffler: friendly burr
  'senko-mika': { layout: 'i4', prim: 0.3, mid: 1.8, box: 8, ch1: 0.36, bodyHz: 260, bodyDb: 3, edgeHz: 1900, edgeDb: 1, cabin: 0.3 },
  // 1.8 with a second cam lobe: civil below, metallic scream above 5800
  'takeda-shuriken': { layout: 'i4', prim: 0.72, mid: 1.9, box: 5, itb: 0.35, runner: 0.24, cam: 5800, exFlank: 0.6, bodyHz: 620, bodyDb: 4, edgeHz: 2600, edgeDb: 4, steep: 0.8, intakeDb: 2, tickHz: [2700, 4800, 8100] },
  'takeda-kunai': { layout: 'i4', prim: 0.66, mid: 1.8, box: 4, itb: 0.35, runner: 0.22, cam: 5900, exFlank: 0.62, bodyHz: 700, bodyDb: 4, edgeHz: 2900, edgeDb: 5, steep: 0.85, intakeDb: 2, tickHz: [2800, 5000, 8300] },
  // 2.0 turbo on a log manifold, three-inch pipe: hollow drone, hiss, chirp
  'kaido-s14': { ...TURBO, layout: 'i4', uneven: [0.1, 0, 0, 0.1], mid: 2.3, box: 3.4, bodyHz: 190, bodyDb: 4, edgeHz: 1400, edgeDb: 2, turboHz: 7600 },
  // two rotors, one turbo, side ports cut large: buzz saw with a stumbling idle
  'senko-savant': { ...TURBO, prim: 0.24, turbine: 0.6, mid: 2.2, box: 3, lope: 0.55, bodyHz: 240, bodyDb: 4, edgeHz: 1700, edgeDb: 4, turboHz: 6400 },
  'senko-rs7': { ...TURBO, prim: 0.2, turbine: 0.55, mid: 2.1, box: 2.4, lope: 0.8, bodyHz: 300, bodyDb: 4, edgeHz: 2100, edgeDb: 5, turboHz: 8200, surge: 0.32 },
  // 2.3 sixteen-valve homologation four with slide throttles: hard-edged, all intake
  'brandt-e3': { prim: 0.44, second: [0.5], mid: 1.8, box: 4, itb: 1, runner: 0.26, duct: 0.42, exFlank: 0.55, spread: 0.07, bodyHz: 340, bodyDb: 3, edgeHz: 1700, edgeDb: 5, steep: 0.75, intakeDb: 4, straight: 0.12, cabin: 0.35 },
  // 3.1 straight six, triple carburettors, 6-2-1 header and little else: brassy, dry
  'kaido-280': { prim: 0.5, second: [0.45], mid: 2.2, box: 2.6, itb: 1, runner: 0.28, duct: 0.2, exFlank: 0.45, lope: 0.12, bodyHz: 310, bodyDb: 4, edgeHz: 1300, edgeDb: 5, steep: 0.8, intakeDb: 4, tick: 0.5, cabin: 0.3, crankTime: 0.9, cold: 0.5 },
  'kaido-kenji': { prim: 0.56, second: [0.4], mid: 2.3, box: 3, itb: 1, runner: 0.24, duct: 0.2, exFlank: 0.55, lope: 0.1, bodyHz: 420, bodyDb: 4, edgeHz: 1800, edgeDb: 5, steep: 0.85, intakeDb: 4, tick: 0.6, cabin: 0.35, crankTime: 1, cold: 0.6 },
  // 3.0 V6, two turbos, long quiet exhaust: smooth, dark, a little growl
  'kaido-kage': { ...TURBO, second: [1.1, 1.35], mid: 2.2, box: 6, bodyHz: 170, bodyDb: 3, edgeHz: 1100, edgeDb: 1, turboHz: 8600, cabin: 0.65 },
  // 3.2 six with equal headers: tight metallic snarl, no slack
  'brandt-kontra': { prim: 0.5, second: [0.5], mid: 2.2, box: 3.6, itb: 0.5, runner: 0.33, exFlank: 0.55, bodyHz: 380, bodyDb: 4, edgeHz: 1900, edgeDb: 4, steep: 0.8, tickHz: [2500, 4400, 7600], tick: 0.55, intakeDb: 1 },
  // 1950s three litre with injection pump and dry sump: clatter, deep pipe, gears
  'silbern-flugel': { layout: 'i6', prim: 0.42, mid: 2.5, box: 5, exFlank: 0.2, spread: 0.09, cvIdle: 0.22, bodyHz: 160, bodyDb: 4, edgeHz: 900, edgeDb: 3, tick: 0.9, tickHz: [1500, 2900, 5000], chainOrder: 18, chain: 0.03, knock: 0.18, straight: 0.14, diffWhine: 0.4, cabin: 0.3, crankTime: 1.2, cold: 0.9, starterHz: 380, crankRpm: 180, hardCut: 0.2 },
  // 2.0 with a very large turbo and a flap in the exhaust: farts on every shift
  'silbern-wolf': { ...TURBO, layout: 'i4', mid: 2.3, box: 4, bodyHz: 210, bodyDb: 4, edgeHz: 1250, edgeDb: 3, turboHz: 7800, cabin: 0.7, crankTime: 0.45, hardCut: 0.9 },
  // tall box, big V8, pipes out of the sides in front of the rear wheels
  'silbern-berg': { prim: 0.5, mid: 1.3, tail: 0.3, box: 4.5, ch1: 0.6, cross: 0.2, bodyHz: 115, bodyDb: 5, bassDb: 4, edgeHz: 700, edgeDb: 2, boomHz: 52, cabin: 0.75, diffWhine: 0.25 },
  // 2.6 six, split manifold into two small turbos: a hollow howl with a whistle on top
  'kaido-gt32': { ...TURBO, prim: 0.24, uneven: [0.08, 0.03, 0, 0, 0.03, 0.08], second: [0.55, 0.75], mid: 2.4, box: 3, itb: 0.4, runner: 0.24, bodyHz: 330, bodyDb: 4, edgeHz: 1500, edgeDb: 4, steep: 0.7, turboHz: 8000, intakeDb: 1 },
  'kaido-gt34': { ...TURBO, prim: 0.26, uneven: [0.08, 0.03, 0, 0, 0.03, 0.08], second: [0.55, 0.7], mid: 2.4, box: 2.4, itb: 0.4, runner: 0.24, exFlank: 0.5, bodyHz: 380, bodyDb: 4, edgeHz: 1750, edgeDb: 5, steep: 0.8, turboHz: 7400, surge: 0.32, intakeDb: 1 },
  'kaido-zeta': { ...TURBO, second: [0.8, 0.9], mid: 2.2, box: 4, bodyHz: 230, bodyDb: 3, edgeHz: 1350, edgeDb: 3, turboHz: 8200, cabin: 0.65, crankTime: 0.45 },
  // 3.0 V6 behind the seats, high cam above 5800, short pipes: clean tenor
  'takeda-aurora': { prim: 0.5, second: [0.3], mid: 0.9, tail: 0.35, cross: 0.8, box: 4, itb: 0.5, runner: 0.27, cam: 5800, exFlank: 0.55, bodyHz: 520, bodyDb: 4, edgeHz: 2100, edgeDb: 3, steep: 0.75, intakeDb: 4, cabin: 0.45 },
  // air-cooled boxer, one big turbo, a fan the size of a dustbin: flat, dry bark
  'reinhardt-witwe': { ...TURBO, layout: 'f6turbo', prim: 0.3, second: [0.4, 1.1], mid: 0.7, tail: 0.3, box: 3.6, ch1: 0.5, spread: 0.08, bodyHz: 270, bodyDb: 5, edgeHz: 1150, edgeDb: 4, turboHz: 5200, spool: 0.9, fanOrder: 18.3, fan: 0.08, tick: 0.8, tickHz: [1800, 3300, 5700], chain: 0.03, chainOrder: 14, cabin: 0.4, crankTime: 0.8, cold: 0.4 },
  // seven litres, big cam, H-pipe, glass packs: loping idle, thunder
  'bullhorn-marauder': { prim: 0.8, second: [0.35], mid: 2.4, cross: 0.12, box: 3, ch1: 0.55, ch2: 0.5, lope: 0.42, spread: 0.1, cvIdle: 0.24, bodyHz: 125, bodyDb: 5, bassHz: 90, bassDb: 5, edgeHz: 850, edgeDb: 3, fan: 0.04, tick: 0.6, intakeDb: 2, itb: 0.4, runner: 0.24, duct: 0.25, cabin: 0.35, crankTime: 1.1, cold: 0.8, starterHz: 610, crankRpm: 190, hardCut: 0.3, diffWhine: 0.35 },
  // 6.2 under a screw compressor: the whine is the lead singer
  'ironhorse-brute': { prim: 0.62, mid: 2.1, cross: 0.4, box: 3, lope: 0.2, bodyHz: 140, bodyDb: 5, bassDb: 4, edgeHz: 1000, edgeDb: 3, scOrder: 2.36, scLobes: 4, crankTime: 0.55, hardCut: 0.8 },
  // truck V10 on shared crank pins: a heavy uneven hum
  'kessler-dread': { layout: 'v10odd', prim: 0.6, mid: 2.4, cross: 0.6, box: 6, exFlank: 0.2, steep: 0.4, bodyHz: 105, bodyDb: 5, bassDb: 4, edgeHz: 620, edgeDb: 1, cabin: 0.85, boomHz: 48, diffWhine: 0.35, fan: 0.03 },
  // twelve in a flat row, two big silencers side by side: silk turning into a wail
  'corsini-ardente': { layout: 'v12six', prim: 0.62, second: [0.3], mid: 1.0, tail: 0.35, box: 4.5, ch1: 0.55, cross: 0.1, bodyHz: 430, bodyDb: 4, edgeHz: 1500, edgeDb: 4, itb: 0.5, runner: 0.3, chain: 0.03, chainOrder: 24, cabin: 0.4, crankTime: 0.9, cold: 0.4, straight: 0.1 },
  // five litres, ten throttles, valves in the exhaust: hard, hollow, almost a race car
  'tempesta-galvano': { prim: 0.52, second: [0.3], mid: 0.9, tail: 0.3, box: 2.6, cross: 0.35, exFlank: 0.62, itb: 0.6, runner: 0.24, bodyHz: 560, bodyDb: 4, edgeHz: 2000, edgeDb: 5, steep: 0.9, intakeDb: 2, cabin: 0.45 },
  // race-bred V6 with uneven firing: coarse, angry, big whistles
  'ashdown-vortex': { ...TURBO, layout: 'v6odd', prim: 0.28, second: [0.5], mid: 1.1, tail: 0.35, box: 3, cross: 0.3, spread: 0.09, bodyHz: 260, bodyDb: 4, edgeHz: 1350, edgeDb: 4, steep: 0.8, turboHz: 6200, spool: 0.8, surge: 0.36, straight: 0.25, tick: 0.7, cabin: 0.4 },
  // modern small block, short stroke, valves open: crisp crackle
  'dominion-manta': { prim: 0.48, second: [0.45], mid: 2.3, cross: 0.55, box: 3, exFlank: 0.42, bodyHz: 180, bodyDb: 4, bassDb: 3, edgeHz: 1250, edgeDb: 4, steep: 0.7, lope: 0.08, cabin: 0.5, crankTime: 0.45 },
  // 1967 prototype: four litres, twelve trumpets, four pipes and no silencer at all
  'corsini-p4': { prim: 0.7, second: [0.9], mid: 0.6, tail: 0.2, box: 1.1, cross: 0, exFlank: 0.7, itb: 1, runner: 0.24, duct: 0.12, bodyHz: 640, bodyDb: 3, edgeHz: 2300, edgeDb: 5, steep: 1, turb: 0.045, intakeDb: 5, straight: 0.7, diffWhine: 0.4, tick: 0.8, chain: 0.05, chainOrder: 26, cabin: 0, crankTime: 1, cold: 0.7, hardCut: 0.3 },
  // five cylinders, enormous boost, pipe under the door: the warble, the whistle, the bangs
  'volkner-gto': { ...TURBO, layout: 'i5', prim: 0.34, uneven: [0.2, 0.08, 0, 0.06, 0.16], second: [0.45], turbine: 0.5, mid: 1.1, tail: 0.25, box: 1.3, exFlank: 0.65, spread: 0.11, bodyHz: 330, bodyDb: 5, edgeHz: 1450, edgeDb: 5, steep: 1, turboHz: 5600, spool: 0.9, surge: 0.4, gate: 1.4, antiLag: 1, straight: 0.8, diffWhine: 0.4, cabin: 0, hardCut: 1, tick: 0.6 },
  // 6.5 litres, 8500 rpm, one flap away from open headers, with an electric motor in the gearbox
  'tempesta-contra': { prim: 0.56, second: [0.35], mid: 0.9, tail: 0.3, box: 2.2, cross: 0.3, exFlank: 0.66, itb: 0.6, runner: 0.25, bodyHz: 500, bodyDb: 4, edgeHz: 1900, edgeDb: 5, steep: 0.95, intakeDb: 2, cabin: 0.45, hardCut: 1, straight: 0.2 },
  // no rules: grand-prix cams, pneumatic valves, 9500 rpm
  'nyx-goblin': { layout: 'v12six', prim: 0.44, second: [0.25], mid: 0.7, tail: 0.25, box: 1.5, cross: 0.05, exFlank: 0.85, itb: 1, runner: 0.18, duct: 0.35, valve: 1.15, bodyHz: 820, bodyDb: 4, edgeHz: 2700, edgeDb: 5, steep: 1, intakeDb: 3, straight: 0.45, cabin: 0.25, hardCut: 1, cvIdle: 0.26, lope: 0.18 },
  'axiom-monolith': { ev: { poles: 4, gear1: 29, gear2: 8.7, carrier: 6400, whine: 0.9, inverter: 0.8, layer: 1.15, sub: 1.3, root: 49, chord: [1, 1.4983, 1], formant: 2200 } },
  'axiom-ion': { ev: { poles: 3, gear1: 33, gear2: 11.3, carrier: 9200, whine: 1.15, inverter: 1.1, layer: 0.95, sub: 0.8, root: 73.4, chord: [1, 1.3348, 2], formant: 3800 } },

  /* second line-up */
  // 3.0 iron six, two turbos in sequence, titanium cannon: deep, then a siren
  'hoshino-regent': { ...TURBO, layout: 'i6', prim: 0.28, second: [0.5, 0.62], mid: 2.5, box: 2.4, exFlank: 0.42, bodyHz: 260, bodyDb: 5, edgeHz: 1250, edgeDb: 4, steep: 0.75, turboHz: 5800, spool: 0.8, surge: 0.4 },
  'hoshino-strider': { ...TURBO, layout: 'i6single', prim: 0.3, uneven: [0.14, 0.07, 0, 0, 0.07, 0.14], second: [0.6], mid: 2.5, box: 2.8, spread: 0.07, bodyHz: 230, bodyDb: 5, edgeHz: 1450, edgeDb: 4, turboHz: 6600, spool: 0.7, surge: 0.36 },
  'raiden-nine': { ...TURBO, layout: 'i4', uneven: [0.12, 0.02, 0, 0.1], prim: 0.26, mid: 2.2, box: 2.6, spread: 0.08, bodyHz: 240, bodyDb: 4, edgeHz: 1600, edgeDb: 5, turboHz: 7000, surge: 0.36, antiLag: 0.35, diffWhine: 0.25 },
  'lanza-rallye': { ...TURBO, layout: 'i4', uneven: [0.08, 0, 0, 0.08], mid: 1.9, box: 3.6, spread: 0.09, bodyHz: 200, bodyDb: 5, edgeHz: 1050, edgeDb: 4, turboHz: 6900, antiLag: 0.5, tick: 0.7, tickHz: [1700, 3100, 5400], straight: 0.2, diffWhine: 0.35, cabin: 0.35, crankTime: 0.8, cold: 0.4 },
  'lanza-strada': { layout: 'v6', prim: 0.42, second: [0.5], mid: 0.7, tail: 0.25, cross: 0.5, box: 2.6, itb: 1, runner: 0.22, duct: 0.16, exFlank: 0.6, spread: 0.08, bodyHz: 460, bodyDb: 4, edgeHz: 1600, edgeDb: 5, steep: 0.85, intakeDb: 5, tick: 0.8, chain: 0.04, chainOrder: 19, straight: 0.2, cabin: 0.2, crankTime: 1, cold: 0.6 },
  'ironhorse-silhouette': { ...TURBO, layout: 'i5', prim: 0.3, uneven: [0.18, 0.06, 0, 0.08, 0.14], turbine: 0.45, second: [0.4], mid: 0.8, tail: 0.2, box: 1.15, exFlank: 0.72, spread: 0.12, bodyHz: 390, bodyDb: 4, edgeHz: 1700, edgeDb: 6, steep: 1, turboHz: 6400, spool: 0.9, surge: 0.4, gate: 1.5, antiLag: 0.8, straight: 0.9, diffWhine: 0.4, cabin: 0, hardCut: 1 },
  'tempesta-fulmine': { prim: 0.58, second: [0.35], mid: 0.9, tail: 0.3, box: 1.9, cross: 0.35, exFlank: 0.7, itb: 0.6, runner: 0.24, bodyHz: 540, bodyDb: 4, edgeHz: 2100, edgeDb: 5, steep: 1, intakeDb: 3, cabin: 0.4, hardCut: 1, straight: 0.25 },
  // 3.4 flat-plane V8: two fours singing a fifth apart in time
  'corsini-trento': { prim: 0.5, second: [0.4], mid: 0.9, tail: 0.3, box: 3, cross: 0.3, itb: 0.5, runner: 0.28, bodyHz: 480, bodyDb: 4, edgeHz: 1800, edgeDb: 5, steep: 0.85, intakeDb: 2, cabin: 0.4, crankTime: 0.8, straight: 0.12 },
  'tempesta-demonio': { layout: 'v12', prim: 0.62, second: [0.45], mid: 1.0, tail: 0.35, box: 2.4, cross: 0.15, exFlank: 0.5, spread: 0.06, itb: 0.5, runner: 0.3, bodyHz: 350, bodyDb: 5, edgeHz: 1450, edgeDb: 5, steep: 0.85, chain: 0.04, chainOrder: 22, tick: 0.6, cabin: 0.35, crankTime: 1, cold: 0.5, straight: 0.15, diffWhine: 0.25 },
  // 4.0 with both turbos in the V: short hot pipes, thunder with a hard edge
  'silbern-gts': { ...TURBO, layout: 'v8cross', prim: 0.18, second: [0.55], turbine: 0.6, mid: 2.4, cross: 0.4, box: 2.6, bodyHz: 135, bodyDb: 5, bassDb: 4, edgeHz: 950, edgeDb: 4, steep: 0.75, turboHz: 7800, spool: 0.35, surge: 0.2, cabin: 0.55, crankTime: 0.45, hardCut: 0.9, boomHz: 58 },
  // eight open zoomies and a roots blower: no manners
  'bullhorn-ratrod': { prim: 0.85, second: [0.25], mid: 0.5, tail: 0.2, cross: 0, box: 1.05, lope: 0.6, spread: 0.13, cvIdle: 0.28, exFlank: 0.4, bodyHz: 120, bodyDb: 5, bassDb: 4, edgeHz: 900, edgeDb: 4, steep: 0.95, itb: 0.7, runner: 0.22, duct: 0.15, scOrder: 1.9, scLobes: 6, tick: 0.8, fan: 0.05, straight: 0.25, diffWhine: 0.5, cabin: 0, crankTime: 1.1, cold: 1, starterHz: 610, crankRpm: 180, hardCut: 0.2 },

  /* traffic (only ever heard as loops) */
  'traffic-compact': { layout: 'i4', prim: 0.28, box: 9, mechDb: 2 }, 'traffic-sedan': { layout: 'i4', prim: 0.3, box: 10 }, 'traffic-suv': { box: 9 }, 'traffic-pickup': { box: 7, bodyHz: 120, bodyDb: 4 },
  'traffic-van': { ...TURBO, layout: 'i4', cr: 17, box: 8, knock: 0.7, knockHz: 1500, tick: 0.6, burn: 2.5, bodyHz: 160, bodyDb: 3, mechDb: 5 },
  'traffic-truck': { ...TURBO, layout: 'i6single', cr: 17, box: 4, prim: 0.3, mid: 2.8, tail: 1.6, knock: 0.9, knockHz: 1050, tick: 0.5, burn: 2.5, bodyHz: 95, bodyDb: 5, bassDb: 4, turboHz: 5200, tickHz: [1200, 2500, 4300], mechDb: 6, fan: 0.12, fanOrder: 9 },
  'traffic-bus': { ...TURBO, layout: 'i6single', cr: 17, box: 6, prim: 0.3, mid: 2.6, tail: 1.2, knock: 0.7, knockHz: 1150, tick: 0.5, burn: 2.5, bodyHz: 105, bodyDb: 5, bassDb: 3, turboHz: 5600, tickHz: [1300, 2600, 4400], mechDb: 5, fan: 0.12, fanOrder: 9 },
  'traffic-ev': { ev: { poles: 4, gear1: 27, gear2: 8.1, carrier: 9000, whine: 0.8, inverter: 0.6, layer: 0.25, sub: 0.4, root: 65.4, chord: [1, 1.2599, 1], formant: 1500 } },
};

export interface Upgrades { engine: number; intake: number; exhaust: number; turbo: number; gearbox: number }
export const STOCK_UPGRADES: Upgrades = { engine: 0, intake: 0, exhaust: 0, turbo: 0, gearbox: 0 };
export const upgradesOf = (c?: Partial<CarConfig> | null): Upgrades => { const p = c?.perf; return p ? { engine: p.engine || 0, intake: p.intake || 0, exhaust: p.exhaust || 0, turbo: p.turbo || 0, gearbox: p.gearbox || 0 } : { ...STOCK_UPGRADES }; };

/** The parts of a CarSpec / VehicleParams the voice needs. Everything except `engine` is optional. */
export interface VoiceSource { id?: string; engine: EngineSpec; gearbox?: CarSpec['gearbox']; tyre?: { radiusR: number }; layout?: CarSpec['layout'] }

const sat = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const dB = (v: number): number => Math.pow(10, v / 20);
const hash = (s: string): number => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 1) || 1; };

/** Which table row a voice comes from: the car itself, or its engine family after a swap (and for unknown cars). */
export function voiceKey(id: string | undefined, type: EngineType, swapped = false): string {
  const car = id && !swapped ? CAR_TONE[id] : undefined; return car && (car.ev ? 'EV' : car.layout ? familyOf(car.layout) : type) === type ? id! : type;
}
/** Merge the tables for one car. With an engine swap the car's own pipework is dropped and the new family takes over. */
export function toneFor(id: string | undefined, type: EngineType, swapped = false): Tone {
  return { ...BASE, layout: type === 'EV' ? 'i4' : DEFAULT_LAYOUT[type], ...TYPE_TONE[type], ...CAR_TONE[voiceKey(id, type, swapped)] };
}
const FAMILY: [RegExp, EngineType][] = [[/^i3/, 'I3'], [/^i4/, 'I4'], [/^i5/, 'I5'], [/^i6/, 'I6'], [/^f4/, 'F4'], [/^f6/, 'F6'], [/^v6/, 'V6'], [/^v8c/, 'V8X'], [/^v8f/, 'V8F'], [/^v10/, 'V10'], [/^v12/, 'V12'], [/^w16/, 'W16'], [/^r2/, 'R2'], [/^r3/, 'R3']];
const familyOf = (l: LayoutName): EngineType => FAMILY.find(([r]) => r.test(l))![1];

/** Build the physical model for a car. `swapped` = the engine in `src` is not the one the car was born with. */
export function buildModel(src: VoiceSource, up: Upgrades = STOCK_UPGRADES, swapped = false): EngineModel {
  const e = src.engine, s = e.sound, t = toneFor(src.id, e.type, swapped), ev = e.type === 'EV';
  const turbo = !!e.boost && e.boost.kind !== 'super', kit = !turbo && !ev && up.turbo > 0, blown = e.boost?.kind === 'super';
  if ((turbo || kit) && t.turboHz === 0) Object.assign(t, { turbine: 0.6, turboHz: 6800, surge: 0.24 }); if (!turbo && !kit) { t.turboHz = 0; if (t.turbine > 0) Object.assign(t, { turbine: 0, prim: Math.max(t.prim, 0.42) }); } if (blown && t.scOrder === 0) t.scOrder = 2.3; if (!blown) t.scOrder = 0;
  // upgrades: louder, opener, angrier
  const raw = sat(s.raw + 0.17 * up.exhaust * (1 - 0.35 * s.raw)), loud = sat(s.loud + 0.07 * up.exhaust), rasp = sat(s.rasp + 0.05 * up.exhaust + 0.04 * up.engine), pops = sat(s.pops + 0.1 * up.exhaust + 0.05 * up.engine), intake = sat(s.intake + 0.16 * up.intake), whistle = sat(s.turbo + 0.15 * up.turbo + 0.05 * up.intake), lope = sat(t.lope + 0.07 * up.engine * (ev ? 0 : 1));
  const bov = !turbo && !kit ? 'none' : up.turbo >= 3 && s.bov !== 'none' ? 'flutter' : up.turbo >= 1 && s.bov === 'none' ? 'psh' : s.bov;
  const L = LAYOUTS[t.layout], ref = 7500 / Math.max(3500, e.redline), box = mix(t.box, 1.06, Math.pow(raw, 0.8)), yMid = t.yMid, race = src.gearbox?.kind === 'sequential';
  // Loudness is set, not hoped for: LEVELS holds what every bus measures at unity gain (full load, 75 % revs), so these are real LUFS targets.
  const lv = LEVELS[voiceKey(src.id, e.type, swapped)] ?? LEVELS[e.type] ?? [-20, -20, -20, -20, 0], E = -21.5 + 8.5 * loud + t.exhaustDb, closed = turbo || kit ? 8 : 0; // a compressor in the way muffles the induction
  const straight = Math.max(t.straight, blown || turbo ? 0 : 0.8 * s.whine, race ? 0.55 : 0, up.gearbox >= 4 ? 0.7 : up.gearbox >= 3 ? 0.4 : 0), quick = src.gearbox?.kind === 'dct' || race;
  return {
    id: src.id ?? e.type, type: e.type, layout: L as EngineModel['layout'], seed: hash((src.id ?? '') + e.type),
    idle: e.idle, redline: e.redline, limiter: e.limiter, pitch: s.pitch || 1,
    evo: t.evo, exDur: t.exDur, exFlank: sat(t.exFlank + 0.05 * up.engine), ivo: t.ivo, inDur: t.inDur, cr: t.cr,
    valve: (720 / ref) * t.valve, zp: 0.95e-3 * ref * t.pipeZ, boost: e.boost ? e.boost.bar * (1 + 0.12 * up.turbo) : kit ? 0.35 + 0.15 * up.turbo : 0, burn: t.burn,
    spread: t.spread, cvIdle: t.cvIdle, cvLoad: t.cvLoad, lope, cold: t.cold,
    primary: L.group.map((_, i) => t.prim + (t.uneven[i] ?? 0)), second: L.line.map((_, i) => t.second[i] ?? t.second[0]!), mid: t.mid, tail: t.tail, yColl: t.yColl, yMid, turbine: t.turbine * (1 - 0.08 * up.turbo), cross: t.cross,
    area1: yMid * box, ch1: t.ch1, neck: t.neck, area2: yMid * mix(1, box, 0.8), ch2: t.ch2, soakHz: 700 * Math.pow(13, Math.pow(raw, 1.5)), soak: mix(0.74, 0.98, raw), lossHz: mix(5200, 9000, raw), loss: mix(0.9, 0.955, raw),
    steep: t.steep * (0.45 + 0.75 * rasp), mouthHz: t.mouthHz, near: 0.015 + 0.04 * s.bass, turb: t.turb * (0.6 + 0.8 * rasp), turbHz: t.turbHz, jet: t.jet * (0.5 + 0.8 * raw), hot: t.hot, asym: t.asym,
    bassHz: t.bassHz, bassDb: t.bassDb - 2 + 6 * s.bass, bodyHz: t.bodyHz, bodyDb: t.bodyDb, bodyQ: t.bodyQ, edgeHz: t.edgeHz, edgeDb: t.edgeDb * (0.45 + 0.8 * rasp), edgeQ: t.edgeQ, airDb: t.airDb - 7 + 9 * rasp,
    itb: sat(t.itb + (up.intake >= 4 ? 0.35 : 0)), runner: t.runner, plenumHz: t.plenumHz, plenumQ: t.plenumQ, duct: mix(t.duct, 0.25, up.intake / 5), induction: t.induction * (0.7 + 0.6 * intake),
    tickHz: t.tickHz, tick: t.tick, knock: t.knock, knockHz: t.knockHz, chainOrder: t.chainOrder, chain: t.chain, fanOrder: t.fanOrder, fan: t.fan,
    turboHz: t.turboHz * (1 - 0.07 * up.turbo), spool: e.boost?.lag ?? t.spool, bov: bov === 'none' ? 0 : bov === 'psh' ? 1 : 2, bovGain: 0.35 + 0.65 * whistle, surge: t.surge, gate: t.gate + (up.turbo >= 4 ? 0.6 : 0), antiLag: t.antiLag, scOrder: t.scOrder, scLobes: t.scLobes,
    teeth: [15, 19, 22, 25, 27, 29, 31, 32], ratios: src.gearbox?.ratios ?? [3.4, 2.1, 1.5, 1.15, 0.93, 0.78], reverse: src.gearbox?.reverse ?? 3.3, final: src.gearbox?.final ?? 3.9, wheelRadius: src.tyre?.radiusR ?? 0.33, pinion: 11, straight, diffWhine: t.diffWhine,
    pops, hardCut: sat(t.hardCut + (quick ? 0.2 : 0)), cam: t.cam, crankRpm: t.crankRpm, crankTime: t.crankTime, starterHz: t.starterHz, cabin: t.cabin, boomHz: t.boomHz,
    ref: lv[4] < 0 ? dB(lv[4]) : 0, exhaust: dB(E - lv[0]), intake: dB(E - 19 + 17 * intake + t.intakeDb - closed - lv[1]), mech: dB(E - 27 + t.mechDb - lv[2]), forced: dB(E - (blown ? 22 - 20 * s.whine : 31 - 20 * whistle) + t.forcedDb - lv[3]), gear: dB(E + 14), master: 1,
    ev: ev ? (t.ev ?? TYPE_TONE.EV.ev!) : null,
  };
}
