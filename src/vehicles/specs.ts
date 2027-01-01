// The line-up: chassis data for every car. Engines, gearboxes and voices are shared with the audio reference table. A car is offered as soon as its
// model has been processed (src/vehicles/models.ts is written by tools/cars/index.mjs).
import type { CarClass, CarSpec, DriveType, EngineLayout, EngineSoundSpec, EngineSpec, EngineType, GearboxSpec } from '../core/contracts/vehicle.ts';
import { REFERENCE } from '../audio/engine/reference-specs.ts';
import { CAR_ITEMS } from '../gameplay/catalogue.ts';
import { MODELS } from './models.ts';

const snd = (loud: number, raw: number, bass: number, rasp: number, intake: number, turbo: number, whine: number, bov: EngineSoundSpec['bov'], pops: number): EngineSoundSpec => ({ loud, raw, bass, rasp, intake, turbo, whine, bov, pops, pitch: 1 });
const eng = (type: EngineType, litres: number, idle: number, redline: number, limiter: number, nm: number, inertia: number, sound: EngineSoundSpec, boost?: EngineSpec['boost']): EngineSpec =>
  ({ type, litres, idle, redline, limiter, curve: [[idle, nm * 0.55], [redline * 0.35, nm * 0.88], [redline * 0.6, nm], [redline * 0.85, nm * 0.93], [redline, nm * 0.78]], inertia, brakeNm: nm * 0.22, boost, sound });
const box = (kind: GearboxSpec['kind'], final: number, ...ratios: number[]): GearboxSpec => ({ ratios, reverse: 3.2, final, shift: kind === 'manual' ? 0.24 : kind === 'auto' ? 0.18 : 0.07, kind });
const EXTRA: Record<string, { engine: EngineSpec; gearbox: GearboxSpec; tyre: { radiusR: number } }> = {
  'volkner-bubble': { engine: eng('F4', 1.6, 800, 5600, 5900, 145, 0.16, snd(0.45, 0.4, 0.5, 0.35, 0.35, 0, 0, 'none', 0.2)), gearbox: box('manual', 4.1, 3.8, 2.06, 1.32, 0.96), tyre: { radiusR: 0.32 } },
  'nordvik-brick': { engine: eng('I4', 2.3, 850, 6500, 6800, 330, 0.17, snd(0.5, 0.45, 0.5, 0.4, 0.35, 0.7, 0, 'psh', 0.4), { kind: 'turbo', bar: 1, spool: 3000, lag: 0.5, share: 0.5 }), gearbox: box('manual', 3.73, 3.71, 2.16, 1.37, 1, 0.82), tyre: { radiusR: 0.32 } },
  'kaido-s13': { engine: eng('I4', 2, 850, 7200, 7500, 300, 0.14, snd(0.6, 0.55, 0.45, 0.55, 0.4, 0.6, 0, 'flutter', 0.5), { kind: 'turbo', bar: 0.9, spool: 3000, lag: 0.4, share: 0.45 }), gearbox: box('manual', 3.9, 3.32, 1.9, 1.31, 1, 0.76), tyre: { radiusR: 0.31 } },
  'bullhorn-crusher': { engine: eng('V8X', 8.8, 700, 5800, 6000, 980, 0.45, snd(1, 0.95, 1, 0.55, 0.6, 0, 0.8, 'none', 0.6), { kind: 'super', bar: 0.7, spool: 1500, lag: 0.02, share: 0.35 }), gearbox: box('auto', 5.8, 2.48, 1.48, 1, 0.75), tyre: { radiusR: 0.8 } },
  'ashdown-sovereign': { engine: eng('V12', 6.6, 600, 6000, 6200, 860, 0.4, snd(0.35, 0.15, 0.7, 0.15, 0.2, 0.15, 0, 'none', 0), { kind: 'twin', bar: 0.8, spool: 1700, lag: 0.25, share: 0.4 }), gearbox: box('auto', 3.1, 4.7, 3.13, 2.1, 1.67, 1.28, 1, 0.84, 0.67), tyre: { radiusR: 0.39 } },
  'brandt-zwei': { engine: eng('I6', 3, 800, 7300, 7600, 550, 0.17, snd(0.75, 0.6, 0.5, 0.65, 0.35, 0.45, 0, 'psh', 0.9), { kind: 'twin', bar: 1.2, spool: 2400, lag: 0.22, share: 0.45 }), gearbox: box('dct', 3.46, 4.8, 2.59, 1.7, 1.28, 1, 0.84, 0.67), tyre: { radiusR: 0.34 } },
  'alfieri-sei': { engine: eng('V6', 3, 800, 7600, 7900, 700, 0.17, snd(0.85, 0.7, 0.45, 0.8, 0.45, 0.55, 0, 'psh', 0.85), { kind: 'twin', bar: 1.5, spool: 2800, lag: 0.25, share: 0.5 }), gearbox: box('dct', 3.3, 3.6, 2.4, 1.72, 1.32, 1.04, 0.84, 0.66), tyre: { radiusR: 0.36 } },
  'nordvik-regnar': { engine: eng('V8F', 5, 900, 8250, 8500, 1370, 0.18, snd(1, 0.9, 0.6, 0.85, 0.5, 0.8, 0.2, 'flutter', 0.9), { kind: 'twin', bar: 1.8, spool: 3800, lag: 0.4, share: 0.55 }), gearbox: box('dct', 2.73, 2.9, 1.9, 1.45, 1.17, 0.98, 0.82, 0.68), tyre: { radiusR: 0.37 } },
};

/* id, maker, year, layout, drive, mass, front share, cg height, wheelbase, track f, track r, tyre width f, r, cdA, downforce f, r, lock (deg), suspension Hz, tags, sentence */
type Row = [string, string, number, EngineLayout, DriveType, number, number, number, number, number, number, number, number, number, number, number, number, number, string, string];
const ROWS: Row[] = [
  ['hoshino-hachi', 'Hoshino', 1986, 'FR', 'RWD', 1010, 0.53, 0.47, 2.4, 1.36, 1.35, 0.195, 0.195, 0.6, 0.05, 0.05, 45, 2, 'jdm drift classic', 'Weighs nothing, wants everything sideways, and the mountain already knows its name.'],
  ['senko-mika', 'Senko', 1990, 'FR', 'RWD', 1040, 0.51, 0.45, 2.27, 1.41, 1.42, 0.195, 0.195, 0.62, 0.03, 0.04, 40, 1.9, 'jdm classic', 'The friendliest rear-wheel drive on the island. Momentum is free.'],
  ['takeda-shuriken', 'Takeda', 1997, 'FF', 'FWD', 1140, 0.62, 0.47, 2.57, 1.48, 1.47, 0.215, 0.205, 0.62, 0.08, 0.12, 36, 2.1, 'jdm', 'Screams to nine thousand and pulls itself out of corners by the nose.'],
  ['kaido-s14', 'Kaido', 1996, 'FR', 'RWD', 1270, 0.54, 0.47, 2.53, 1.48, 1.47, 0.225, 0.235, 0.62, 0.07, 0.1, 50, 2, 'jdm drift', 'Turbo four, long wheelbase, endless steering angle. The drift school on wheels.'],
  ['senko-savant', 'Senko', 1989, 'FR', 'RWD', 1250, 0.5, 0.45, 2.43, 1.45, 1.44, 0.215, 0.225, 0.58, 0.05, 0.08, 45, 2, 'jdm drift', 'Rotary brain, pop-up eyes, terrible influence.'],
  ['brandt-e3', 'Brandt', 1988, 'FR', 'RWD', 1220, 0.51, 0.47, 2.57, 1.42, 1.43, 0.215, 0.215, 0.62, 0.08, 0.12, 42, 2.1, 'euro classic', 'Box arches, individual throttles, and a chassis that finishes your sentences.'],
  ['senko-rs7', 'Senko', 1995, 'FR', 'RWD', 1270, 0.5, 0.43, 2.43, 1.47, 1.47, 0.235, 0.255, 0.56, 0.1, 0.16, 45, 2.2, 'jdm drift', 'Two rotors, two turbos and not one straight line on the body.'],
  ['kaido-280', 'Kaido', 1977, 'FR', 'RWD', 1220, 0.52, 0.46, 2.3, 1.5, 1.52, 0.245, 0.275, 0.68, 0.08, 0.14, 45, 2.1, 'jdm classic drift', 'Bolt-on arches, triple-carb howl, zero apologies.'],
  ['kaido-kenji', 'Kaido', 1973, 'FR', 'RWD', 1150, 0.54, 0.48, 2.61, 1.42, 1.4, 0.215, 0.235, 0.66, 0.05, 0.08, 42, 2, 'jdm classic', 'The rarest of the old guard. Handle like a museum piece, drive like it is stolen.'],
  ['kaido-kage', 'Kaido', 1994, 'FR', 'RWD', 1530, 0.55, 0.46, 2.45, 1.5, 1.54, 0.225, 0.265, 0.6, 0.08, 0.12, 40, 2, 'jdm', 'Twin-turbo grand tourer that hides its muscles under smooth glass.'],
  ['brandt-kontra', 'Brandt', 1997, 'FR', 'RWD', 1400, 0.51, 0.45, 2.7, 1.5, 1.52, 0.235, 0.265, 0.62, 0.1, 0.14, 48, 2.2, 'euro drift', 'Low, wide and tuned for angle. Straight six for a soundtrack.'],
  ['silbern-flugel', 'Silbern', 1955, 'FR', 'RWD', 1290, 0.5, 0.48, 2.4, 1.4, 1.44, 0.195, 0.205, 0.66, 0.02, 0.02, 38, 1.7, 'euro classic', 'The doors open to the sky. So do the wallets.'],
  ['silbern-wolf', 'Silbern', 2016, 'FF', 'AWD', 1560, 0.59, 0.5, 2.7, 1.55, 1.55, 0.235, 0.235, 0.7, 0.08, 0.12, 36, 2.1, 'euro', 'A hot hatch with the manners of a hand grenade.'],
  ['silbern-berg', 'Silbern', 2015, 'FR', 'AWD', 2550, 0.52, 0.78, 2.85, 1.55, 1.55, 0.275, 0.275, 1.6, 0, 0, 36, 1.6, 'euro suv', 'Two and a half tonnes of brick with side pipes. Traffic moves over.'],
  ['kaido-gt32', 'Kaido', 1993, 'FR', 'AWD', 1480, 0.58, 0.47, 2.61, 1.49, 1.49, 0.245, 0.245, 0.66, 0.1, 0.16, 42, 2.2, 'jdm drift', 'The monster that ended a racing series.'],
  ['kaido-gt34', 'Kaido', 2000, 'FR', 'AWD', 1560, 0.56, 0.47, 2.665, 1.5, 1.49, 0.262, 0.272, 0.68, 0.14, 0.22, 44, 2.2, 'jdm drift', 'Raijin, god of thunder. Six cylinders, two turbos, all four wheels on fire.'],
  ['kaido-zeta', 'Kaido', 2021, 'FR', 'RWD', 1540, 0.56, 0.46, 2.55, 1.55, 1.57, 0.255, 0.275, 0.62, 0.1, 0.14, 44, 2.2, 'jdm drift', 'Fifty years of coupe history compressed into one long bonnet.'],
  ['takeda-aurora', 'Takeda', 1997, 'MR', 'RWD', 1370, 0.42, 0.43, 2.53, 1.51, 1.53, 0.215, 0.255, 0.58, 0.08, 0.12, 38, 2.2, 'jdm super', 'The supercar that starts every morning. Balance you can feel in your fingertips.'],
  ['reinhardt-witwe', 'Reinhardt', 1984, 'RR', 'RWD', 1340, 0.39, 0.47, 2.27, 1.43, 1.5, 0.225, 0.275, 0.68, 0.06, 0.16, 40, 2.1, 'euro classic', 'All the weight in the back, all the boost at once. It is called the Widow for a reason.'],
  ['bullhorn-marauder', 'Bullhorn', 1970, 'FR', 'RWD', 1780, 0.57, 0.52, 2.79, 1.52, 1.54, 0.245, 0.295, 0.85, 0.02, 0.05, 40, 1.7, 'muscle classic', 'Seven litres of thunder and a rumour of brakes.'],
  ['ironhorse-brute', 'Ironhorse', 2018, 'FR', 'RWD', 1940, 0.57, 0.52, 2.95, 1.63, 1.63, 0.305, 0.315, 0.88, 0.05, 0.1, 40, 1.9, 'muscle', 'Supercharged, wide-hipped, and allergic to tyres.'],
  ['kessler-dread', 'Kessler', 2019, 'FR', 'AWD', 3900, 0.52, 0.85, 3.4, 1.8, 1.8, 0.335, 0.335, 1.9, 0, 0, 34, 1.5, 'suv', 'Armour plate, ten cylinders. Other cars are merely suggestions.'],
  ['corsini-ardente', 'Corsini', 1986, 'MR', 'RWD', 1600, 0.41, 0.45, 2.55, 1.52, 1.66, 0.225, 0.275, 0.68, 0.06, 0.12, 36, 2, 'euro super classic', 'Side strakes, white suits, midnight highways.'],
  ['tempesta-galvano', 'Tempesta', 2008, 'MR', 'AWD', 1510, 0.43, 0.42, 2.56, 1.62, 1.6, 0.245, 0.305, 0.68, 0.16, 0.3, 38, 2.4, 'euro super', 'Ten cylinders that sound like a fight between angels.'],
  ['ashdown-vortex', 'Ashdown', 1992, 'MR', 'RWD', 1520, 0.43, 0.42, 2.64, 1.71, 1.59, 0.255, 0.345, 0.66, 0.2, 0.35, 34, 2.3, 'euro super', 'Once the fastest thing on four wheels. It has not forgotten.'],
  ['dominion-manta', 'Dominion', 2016, 'FR', 'RWD', 1530, 0.5, 0.44, 2.71, 1.6, 1.57, 0.285, 0.335, 0.66, 0.16, 0.26, 42, 2.3, 'muscle super drift', 'American answer, seven gears, no question asked.'],
  ['corsini-p4', 'Corsini', 1967, 'MR', 'RWD', 890, 0.42, 0.38, 2.4, 1.49, 1.45, 0.265, 0.315, 0.55, 0.14, 0.2, 36, 2.4, 'euro classic race', 'The most beautiful race car ever drawn, and the loudest thing in any tunnel.'],
  ['volkner-gto', 'Volkner', 1989, 'F4', 'AWD', 1240, 0.55, 0.42, 2.55, 1.66, 1.63, 0.335, 0.335, 0.8, 0.35, 0.6, 36, 2.8, 'euro race', 'Five cylinders, seven hundred horsepower, flames as standard.'],
  ['tempesta-contra', 'Tempesta', 2022, 'MR', 'AWD', 1700, 0.43, 0.42, 2.7, 1.72, 1.65, 0.255, 0.355, 0.7, 0.25, 0.4, 38, 2.5, 'euro hyper', 'The poster came back, with electricity.'],
  ['nyx-goblin', 'Nyx', 2024, 'MR', 'RWD', 1150, 0.42, 0.38, 2.65, 1.67, 1.63, 0.285, 0.345, 0.66, 0.5, 0.8, 38, 2.9, 'hyper race', 'A street-legal argument with physics.'],
  ['axiom-monolith', 'Axiom', 2031, 'M4', 'AWD', 1950, 0.48, 0.4, 2.8, 1.7, 1.7, 0.295, 0.335, 0.6, 0.35, 0.5, 38, 2.6, 'concept hyper', 'One solid block of tomorrow. Silent until it moves.'],
  ['axiom-ion', 'Axiom', 2030, 'M4', 'AWD', 1650, 0.48, 0.38, 2.75, 1.68, 1.68, 0.275, 0.325, 0.55, 0.3, 0.45, 38, 2.6, 'concept hyper', 'Accelerates like an edited video.'],
  ['hoshino-regent', 'Hoshino', 1996, 'FR', 'RWD', 1510, 0.53, 0.46, 2.55, 1.52, 1.53, 0.245, 0.285, 0.64, 0.1, 0.18, 46, 2.2, 'jdm drift', 'Iron-block royalty. Boost first, consequences later.'],
  ['hoshino-strider', 'Hoshino', 1998, 'FR', 'RWD', 1460, 0.55, 0.48, 2.73, 1.5, 1.49, 0.235, 0.265, 0.66, 0.07, 0.1, 52, 2.1, 'jdm drift', 'Four doors, one turbo, ridiculous angle.'],
  ['raiden-nine', 'Raiden', 2006, 'F4', 'AWD', 1410, 0.6, 0.48, 2.63, 1.52, 1.52, 0.245, 0.245, 0.7, 0.12, 0.2, 40, 2.3, 'jdm', 'Rally homework done at illegal speed.'],
  ['takeda-kunai', 'Takeda', 1998, 'FF', 'FWD', 1070, 0.62, 0.48, 2.62, 1.48, 1.48, 0.205, 0.195, 0.62, 0.06, 0.08, 36, 2.1, 'jdm', 'Tiny, angry, always at the limiter.'],
  ['lanza-rallye', 'Lanza', 1991, 'F4', 'AWD', 1240, 0.59, 0.5, 2.48, 1.49, 1.49, 0.225, 0.225, 0.72, 0.06, 0.1, 40, 2.1, 'euro classic', 'Six world titles in a shopping-car suit.'],
  ['lanza-strada', 'Lanza', 1974, 'MR', 'RWD', 980, 0.41, 0.45, 2.18, 1.43, 1.46, 0.205, 0.265, 0.6, 0.08, 0.1, 42, 2.1, 'euro classic drift', 'Shorter than a bad idea and twice as quick.'],
  ['ironhorse-silhouette', 'Ironhorse', 1981, 'FR', 'RWD', 860, 0.52, 0.4, 2.56, 1.6, 1.62, 0.285, 0.365, 0.75, 0.35, 0.55, 40, 2.8, 'race euro', 'A racing car wearing a coupe as a costume.'],
  ['tempesta-fulmine', 'Tempesta', 2020, 'MR', 'AWD', 1650, 0.43, 0.42, 2.7, 1.72, 1.68, 0.265, 0.365, 0.7, 0.3, 0.5, 38, 2.6, 'euro hyper', 'Lightning with number plates.'],
  ['corsini-trento', 'Corsini', 1992, 'MR', 'RWD', 1450, 0.42, 0.45, 2.45, 1.5, 1.58, 0.215, 0.265, 0.62, 0.06, 0.1, 38, 2.1, 'euro super', 'Open gate, flat plane, warm evening.'],
  ['tempesta-demonio', 'Tempesta', 1996, 'MR', 'RWD', 1600, 0.41, 0.44, 2.65, 1.54, 1.65, 0.235, 0.335, 0.7, 0.18, 0.35, 36, 2.2, 'euro super', 'The nineties in purple, at full throttle.'],
  ['silbern-gts', 'Silbern', 2017, 'FR', 'RWD', 1640, 0.47, 0.45, 2.63, 1.68, 1.65, 0.265, 0.305, 0.7, 0.18, 0.3, 42, 2.4, 'euro super drift', 'You sit on the rear axle and the bonnet arrives first.'],
  ['bullhorn-ratrod', 'Bullhorn', 1934, 'FR', 'RWD', 1150, 0.5, 0.55, 2.85, 1.5, 1.55, 0.185, 0.345, 0.95, 0, 0, 42, 1.7, 'muscle classic', 'Rust outside, blower outside, driver barely inside.'],
  ['bullhorn-crusher', 'Bullhorn', 1972, 'FR', 'AWD', 4200, 0.52, 1.25, 3.4, 2.4, 2.4, 0.6, 0.6, 3, 0, 0, 34, 1.25, 'muscle suv', 'Traffic jam? What traffic jam?'],
  ['volkner-bubble', 'Volkner', 1967, 'RR', 'RWD', 860, 0.42, 0.52, 2.4, 1.31, 1.35, 0.175, 0.185, 0.72, 0, 0, 42, 1.8, 'euro classic', 'Round, cheerful and far quicker than it has any right to be.'],
  ['nordvik-regnar', 'Nordvik', 2015, 'MR', 'RWD', 1360, 0.44, 0.39, 2.66, 1.7, 1.65, 0.275, 0.345, 0.6, 0.45, 0.75, 38, 2.8, 'hyper', 'One horsepower for every kilogram. Hold on to something.'],
  ['brandt-zwei', 'Brandt', 2020, 'FR', 'RWD', 1550, 0.52, 0.46, 2.69, 1.6, 1.6, 0.265, 0.285, 0.7, 0.12, 0.2, 44, 2.3, 'euro drift', 'Short, square and permanently in a bad mood.'],
  ['alfieri-sei', 'Alfieri', 2023, 'FR', 'RWD', 1500, 0.5, 0.42, 2.7, 1.65, 1.67, 0.265, 0.325, 0.6, 0.2, 0.35, 42, 2.4, 'euro super concept', 'Sculpture first, seven hundred horsepower a close second.'],
  ['kaido-s13', 'Kaido', 1991, 'FR', 'RWD', 1210, 0.53, 0.47, 2.47, 1.47, 1.46, 0.215, 0.225, 0.62, 0.06, 0.08, 52, 2, 'jdm drift', 'Everybody learned to slide in one of these.'],
  ['ashdown-sovereign', 'Ashdown', 2014, 'FR', 'RWD', 2470, 0.51, 0.58, 3.3, 1.62, 1.66, 0.255, 0.285, 0.95, 0, 0, 40, 1.4, 'euro', 'Twelve cylinders whispering while you leave long black lines.'],
  ['nordvik-brick', 'Nordvik', 1987, 'FR', 'RWD', 1370, 0.54, 0.52, 2.64, 1.45, 1.42, 0.215, 0.235, 0.76, 0, 0, 48, 1.8, 'euro drift', 'A family box with a turbo secret.'],
];
const MU: Record<CarClass, number> = { D: 1.02, C: 1.08, B: 1.14, A: 1.22, S: 1.32, X: 1.45 };
const PAINT: Record<string, string> = {
  'kaido-gt34': '#1c4fd8', 'nyx-goblin': '#3a0f5c', 'hoshino-hachi': '#f2f2ee', 'senko-mika': '#b8141c', 'takeda-shuriken': '#f4f4f0', 'kaido-s14': '#2b2f36', 'senko-savant': '#d8dade', 'brandt-e3': '#c01018', 'senko-rs7': '#f2c200', 'kaido-280': '#e86a10',
  'kaido-kenji': '#c9ccd0', 'kaido-kage': '#5b0d18', 'brandt-kontra': '#e0c010', 'silbern-flugel': '#c9cdd0', 'silbern-wolf': '#4a4f55', 'silbern-berg': '#111214', 'kaido-gt32': '#4a4f58', 'kaido-zeta': '#f0b400', 'takeda-aurora': '#d01016', 'reinhardt-witwe': '#101113',
  'bullhorn-marauder': '#5a1d8a', 'ironhorse-brute': '#d84a08', 'kessler-dread': '#3c4038', 'corsini-ardente': '#c80f14', 'tempesta-galvano': '#7ac010', 'ashdown-vortex': '#b8bec6', 'dominion-manta': '#1040b0', 'corsini-p4': '#b80c10', 'volkner-gto': '#e8e8e4',
  'tempesta-contra': '#e8ebee', 'axiom-monolith': '#20242a', 'axiom-ion': '#d8dde4', 'hoshino-regent': '#e06a00', 'hoshino-strider': '#e9e7df', 'raiden-nine': '#c8141a', 'takeda-kunai': '#f0c000', 'lanza-rallye': '#b01418', 'lanza-strada': '#e2520c',
  'ironhorse-silhouette': '#e8a400', 'tempesta-fulmine': '#1c5c34', 'corsini-trento': '#c01014', 'tempesta-demonio': '#4c1290', 'silbern-gts': '#9aa2aa', 'bullhorn-ratrod': '#4a2c1c', 'bullhorn-crusher': '#1450a0', 'volkner-bubble': '#7fb8b0', 'nordvik-regnar': '#23272c',
  'brandt-zwei': '#1a62b8', 'alfieri-sei': '#8a0c12', 'kaido-s13': '#c4222a', 'ashdown-sovereign': '#14161c', 'nordvik-brick': '#6a1f1c',
};
/** Electric motors: full torque from standstill, constant power later. */
const ev = (e: EngineSpec): EngineSpec => { const nm = Math.max(...e.curve.map((c) => c[1])), r = e.redline; return { ...e, curve: [[0, nm], [r * 0.33, nm], [r * 0.5, nm * 0.68], [r * 0.75, nm * 0.45], [r, nm * 0.33]] }; };
function make(r: Row): CarSpec {
  const [id, maker, year, layout, drive, mass, weightF, cgHeight, wheelbase, trackF, trackR, wF, wR, cdA, clF, clR, lock, hz, tags, blurb] = r, item = CAR_ITEMS[id]!, ref = REFERENCE[id] ?? EXTRA[id]!, radius = ref.tyre.radiusR, race = tags.includes('race') ? 0.12 : 0;
  const mu = MU[item.cls] + race, power = drive === 'FWD' ? 0.35 : 0.5;
  return { id, name: item.name, maker, year, cls: item.cls, price: item.price, blurb, tags: tags.split(' '), drive, layout, mass, weightF, cgHeight, wheelbase, trackF, trackR,
    tyre: { radiusF: radius, radiusR: radius, widthF: wF, widthR: wR, mu }, brakes: { torque: mass * 9.81 * mu * radius * 1.25, bias: 0.5 + weightF * 0.27 }, aero: { cdA: cdA * 0.92, clAF: clF * 2.2, clAR: clR * 2.2 },
    steer: { lock: (lock * Math.PI) / 180, ratio: 1 }, susp: { freqF: hz * 0.79, freqR: hz * 0.84, damp: 0.4 + race, arbF: 0.36, arbR: drive === 'FWD' ? 0.5 : 0.2, travel: tags.includes('suv') ? 0.17 : 0.1 },
    diff: { kind: 'lsd', accel: power, decel: 0.3, centre: drive === 'AWD' ? (layout === 'FR' ? 0.32 : layout === 'MR' || layout === 'M4' ? 0.34 : 0.45) : undefined }, engine: ref.engine.type === 'EV' ? ev(ref.engine) : ref.engine, gearbox: ref.engine.type === 'EV' ? { ...ref.gearbox, final: ref.gearbox.final * 0.68 } : ref.gearbox, paint: PAINT[id] ?? '#b01020' };
}
/** Every car we have numbers for, with or without a finished model. */
export const ALL_CARS: Record<string, CarSpec> = Object.fromEntries(ROWS.map((r) => [r[0], make(r)]));
/** The cars that can be driven. */
export const CARS: Record<string, CarSpec> = Object.fromEntries(MODELS.filter((id) => ALL_CARS[id]).map((id) => [id, ALL_CARS[id]!]));
