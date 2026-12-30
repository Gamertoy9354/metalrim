// EngineModel = everything EngineSynth needs to know about one engine, in physical units. Plain numbers and arrays only, so it can be
// posted to the AudioWorklet as it is. Built by profiles.ts from an EngineSpec + upgrades; nobody else should need to write one by hand.
import type { EngineType } from '../../core/contracts/vehicle.ts';
import type { Layout } from './layouts.ts';

export interface EngineModel {
  id: string; type: EngineType; layout: Layout; seed: number;
  idle: number; redline: number; limiter: number;
  pitch: number;            // time scale of the whole engine (EngineSoundSpec.pitch)

  /* gas exchange */
  evo: number; exDur: number;   // exhaust valve opening (deg after firing TDC) and duration (deg)
  exFlank: number;              // 0 = lazy cam, 1 = the port is torn open (race cam, rotary port)
  ivo: number; inDur: number;   // intake valve
  cr: number;                   // compression ratio
  valve: number;                // 1/s: how fast an open valve empties the cylinder
  zp: number;                   // s: pressure (atm) in a primary per cylinder volume and second
  boost: number;                // bar above ambient at VehicleState.boost = 1
  burn: number;                 // cylinder pressure at valve opening per atm of charge, minus what a motored cylinder has

  /* irregularity */
  spread: number;               // fixed difference between cylinders
  cvIdle: number; cvLoad: number; // cycle-to-cycle variation at idle / full load
  lope: number;                 // big-cam or bridge-port idle: misfires and a hunting crank
  cold: number;                 // 0..1 lumpiness while cranking and catching (classics)

  /* exhaust pipework (metres; admittances relative to one primary) */
  primary: number[]; second: number[]; mid: number; tail: number;
  yColl: number; yMid: number;
  turbine: number;              // 0 = none .. 1 = big turbine in the way
  cross: number;                // 0 = separate exhaust lines .. 1 = X-pipe
  area1: number; ch1: number; neck: number; area2: number; ch2: number; // muffler chambers: area ratio, length
  soakHz: number; soak: number; // packing: low-pass corner and gain per pass
  lossHz: number; loss: number; // wall losses per pipe pass
  steep: number;                // wave steepening (0 = linear acoustics, 1 = shock fronts at full load)
  mouthHz: number;              // radiation corner of the tail pipe
  near: number;                 // how much of the flow itself is heard (body), against its rate of change (edge)
  turb: number; turbHz: number; jet: number; // turbulence at the valve (level, corner) and at the tail pipe
  asym: number;                 // the right-hand exhaust line is this much longer than the left one
  hot: number;                  // exhaust gas temperature multiplier

  /* tone of the finished exhaust */
  bassHz: number; bassDb: number; bodyHz: number; bodyDb: number; bodyQ: number; edgeHz: number; edgeDb: number; edgeQ: number; airDb: number;

  /* intake */
  itb: number;                  // 1 = individual throttles, 0 = plenum and one throttle
  runner: number; plenumHz: number; plenumQ: number; duct: number; induction: number; // m, Hz, -, m, turbulence

  /* mechanics */
  tickHz: [number, number, number]; tick: number; knock: number; knockHz: number;
  chainOrder: number; chain: number; fanOrder: number; fan: number;

  /* forced induction */
  turboHz: number; spool: number; bov: 0 | 1 | 2; bovGain: number; surge: number; gate: number; antiLag: number; // shaft whistle at full speed, s, none/psh/flutter
  scOrder: number; scLobes: number;

  /* transmission */
  teeth: number[]; ratios: number[]; reverse: number; final: number; wheelRadius: number; pinion: number; straight: number; diffWhine: number;

  /* behaviour */
  pops: number; hardCut: number; // overrun fuel, limiter: 0 = soft, 1 = full ignition cut
  cam: number;                  // rpm where a second cam profile takes over (0 = none)
  crankRpm: number; crankTime: number; starterHz: number;
  cabin: number;                // sound insulation 0 = bare race shell, 1 = limousine
  boomHz: number;

  /* bus levels (linear) */
  ref: number;                  // level the rider sees at full load and 75 % revs (0 = rider off)
  exhaust: number; intake: number; mech: number; forced: number; gear: number; master: number;

  /* electric */
  ev: EvModel | null;
}

export interface EvModel {
  poles: number;                // pole pairs
  gear1: number; gear2: number; // orders of the two gear meshes
  carrier: number;              // inverter switching frequency (Hz) while asynchronous
  whine: number; inverter: number; layer: number; sub: number; // levels
  root: number;                 // synthetic layer: Hz at standstill
  chord: [number, number, number]; formant: number;
}

/** What the synth is told, once per frame or more often. All values are smoothed inside. */
export interface EngineInput {
  rpm: number; throttle: number; load: number; boost: number;
  speed: number;                // m/s, signed along the car
  gear: number; shifting: number; clutch: number;
  limiter: number; nitro: number; damage: number;
  interior: number;             // 0 = outside, 1 = in the cabin
  gain: number; doppler: number; distance: number;
  side: number;                 // -1..1: the car's nose points to the listener's left / right
  facing: number;               // -1 = listener behind the car, +1 = in front
}
export const defaultInput = (): EngineInput => ({ rpm: 0, throttle: 0, load: 0, boost: 0, speed: 0, gear: 0, shifting: 0, clutch: 0, limiter: 0, nitro: 0, damage: 0, interior: 0, gain: 1, doppler: 1, distance: 6, side: 0, facing: -1 });

/** The same fields in the order the worklet exposes them as AudioParams, with their defaults. */
export const INPUTS = Object.entries(defaultInput()) as readonly [keyof EngineInput, number][];

/** Rare things travel as messages, everything continuous as AudioParams. */
export type ToWorklet =
  | { t: 'model'; m: EngineModel } | { t: 'start' } | { t: 'stop' } | { t: 'run' } | { t: 'dispose' }
  | { t: 'bang'; v: number } | { t: 'blowoff'; v: number }
  | { t: 'autoPops'; v: boolean } | { t: 'chaos'; v: number } | { t: 'trim'; k: 'exhaust' | 'intake' | 'mech' | 'forced' | 'gear'; v: number }
  | { t: 'gauges'; v: boolean };
export interface WorkletOptions { model: EngineModel; lite: boolean; seed: number; running: boolean; steady: boolean; autoPops: boolean }
export interface Gauges { rpm: number; shaft: number; level: number; phase: string; bangs: number }
