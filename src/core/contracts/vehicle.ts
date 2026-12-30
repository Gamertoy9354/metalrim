// Vehicle contracts: what a car IS (CarSpec), how the owner has built it (CarConfig), what physics consumes
// (VehicleParams), and the live state every other system reads (VehicleState).
//
// AXES. Vehicle local space follows glTF: +Z = forward, +Y = up, +X = the car's LEFT side.
// Yaw psi rotates about +Y: forward = (sin psi, 0, cos psi), psi = atan2(fx, fz). Positive yaw = turning LEFT.
// Wheel order everywhere: 0 = front-left, 1 = front-right, 2 = rear-left, 3 = rear-right.
// The model origin (and VehicleState.pos) is on the ground plane, centred between the four wheels at static ride height.
import type { Quaternion, Vector3 } from 'three';
import type { SurfaceId } from '../surfaces.ts';

export type DriveType = 'RWD' | 'AWD' | 'FWD';
export type EngineLayout = 'FR' | 'MR' | 'RR' | 'FF' | 'F4' | 'M4' | 'R4';      // where the engine sits + driven axle(s)
export type CarClass = 'D' | 'C' | 'B' | 'A' | 'S' | 'X';
export type EngineType = 'I3' | 'I4' | 'I5' | 'I6' | 'F4' | 'F6' | 'V6' | 'V8X' | 'V8F' | 'V10' | 'V12' | 'W16' | 'R2' | 'R3' | 'EV'; // V8X = cross-plane burble, V8F = flat-plane scream, R = rotary

/** Voice of the engine. All 0..1 unless noted. Consumed by audio/engine. */
export interface EngineSoundSpec {
  loud: number;        // overall exhaust loudness
  raw: number;         // 0 = heavily muffled, 1 = straight pipe
  bass: number;        // low-end body weight
  rasp: number;        // high-frequency edge
  intake: number;      // induction roar on throttle
  turbo: number;       // spool whistle level
  whine: number;       // supercharger / straight-cut gear whine
  bov: 'none' | 'psh' | 'flutter';
  pops: number;        // overrun crackle likelihood
  pitch: number;       // multiplier around 1
}

export interface EngineSpec {
  type: EngineType;
  litres: number;
  idle: number; redline: number; limiter: number;          // rpm
  curve: [rpm: number, nm: number][];                      // full-throttle crank torque incl. full boost, stock
  inertia: number;                                         // kg m^2 (crank + flywheel)
  brakeNm: number;                                         // engine braking torque at redline, closed throttle
  boost?: { kind: 'turbo' | 'twin' | 'super'; bar: number; spool: number; lag: number; share: number }; // spool = rpm for full boost, lag = s, share = fraction of torque that needs boost
  sound: EngineSoundSpec;
}

export interface GearboxSpec { ratios: number[]; reverse: number; final: number; shift: number; kind: 'manual' | 'sequential' | 'dct' | 'auto' | 'single' } // shift = seconds

export interface CarSpec {
  id: string;                    // also the model file name: /assets/cars/<id>.glb + <id>.json
  name: string;                  // fictional model name, e.g. "Kaze GT-34"
  maker: string;                 // fictional brand
  year: number;
  cls: CarClass;
  price: number;                 // in-game cash
  blurb: string;                 // one punchy sentence for the dealership
  tags: string[];                // 'jdm' | 'euro' | 'muscle' | 'super' | 'hyper' | 'classic' | 'suv' | 'race' | 'concept' | 'drift'
  drive: DriveType; layout: EngineLayout;
  mass: number;                  // kg with driver
  weightF: number;               // static front weight fraction
  cgHeight: number;              // m
  wheelbase: number; trackF: number; trackR: number;       // m (must agree with the model sidecar)
  tyre: { radiusF: number; radiusR: number; widthF: number; widthR: number; mu: number }; // m, m, m, m, peak friction
  brakes: { torque: number; bias: number };                // total Nm at full pedal, front share
  aero: { cdA: number; clAF: number; clAR: number };       // m^2: drag area, downforce area front/rear (positive = down)
  steer: { lock: number; ratio: number };                  // max road-wheel angle in rad, feel multiplier
  susp: { freqF: number; freqR: number; damp: number; arbF: number; arbR: number; travel: number }; // Hz, Hz, ratio, Nm/rad-ish scale, scale, m
  diff: { kind: 'open' | 'lsd' | 'locked'; accel: number; decel: number; centre?: number };         // lock 0..1; centre = front torque share for AWD
  engine: EngineSpec;
  gearbox: GearboxSpec;
  paint: string;                 // default PaintPreset id or hex
}

/* ------------------------------------------------ customisation ------------------------------------------------ */
export type PaintFinish = 'gloss' | 'metallic' | 'pearl' | 'candy' | 'chameleon' | 'satin' | 'matte' | 'chrome' | 'brushed' | 'carbon' | 'rust';
export interface PaintConfig { color: string; color2: string; finish: PaintFinish; flake: number; coat: number; secondary: string; secondaryFinish: PaintFinish } // color2 = flip/pearl colour; secondary = two-tone / trim-panel colour
export interface LiveryLayer { kind: 'stripe' | 'shape' | 'text' | 'number' | 'graphic'; side: 'left' | 'right' | 'both' | 'top' | 'front' | 'rear'; asset: string; color: string; x: number; y: number; scale: number; rot: number; skew: number; alpha: number; mirror: boolean }
export interface CarConfig {
  carId: string;
  paint: PaintConfig;
  wheels: { rim: string; rimColor: string; rimFinish: PaintFinish; lipColor: string; diaF: number; diaR: number; widthF: number; widthR: number; tyre: 'street' | 'sport' | 'semi' | 'drift' | 'offroad'; lettering: 'none' | 'white' | 'yellow' | 'red'; caliper: string; bolts: string }; // dia in inches, width multiplier 0.8..1.5; rim 'stock' keeps the model's own wheel
  stance: { rideF: number; rideR: number; camberF: number; camberR: number; offsetF: number; offsetR: number; rake: number }; // metres (+ = higher), radians (- = tucked in at the top), metres (+ = poke)
  kit: { front: string; skirts: string; rear: string; wing: string; hood: string; roof: string; fenders: string; canards: string; exhaust: string; mirrors: string }; // part ids, 'stock' = none
  glass: { tint: number; color: string };
  lights: { head: string; tailSmoke: number; under: string | null; underMode: 'solid' | 'pulse' | 'chase' | 'rainbow' | 'beat' };
  livery: LiveryLayer[];
  plate: { text: string; style: string };
  fx: { smoke: string; nitro: string; flames: boolean };
  horn: string;
  perf: { engine: number; intake: number; exhaust: number; turbo: number; gearbox: number; clutch: number; tyres: number; brakes: number; suspension: number; weight: number; nitro: number; diff: number; swap: string | null }; // upgrade levels 0..4; swap = engine id
  tune: { final: number; spread: number; diffAccel: number; diffDecel: number; arbF: number; arbR: number; springF: number; springR: number; damp: number; brakeBias: number; aeroF: number; aeroR: number; lock: number; pressure: number }; // all are -1..1 offsets around the stock value
}

/* ------------------------------------------------ simulation ------------------------------------------------ */
/** Fully derived numbers the simulation runs on. Built by vehicles/derive.ts from CarSpec + CarConfig. */
export interface VehicleParams extends Omit<CarSpec, 'price' | 'blurb' | 'tags' | 'paint' | 'cls'> {
  halfExtents: [number, number, number];   // chassis collision box half size (x = half width, y, z = half length)
  boxCentre: [number, number, number];     // chassis box centre relative to the model origin
  wheelPos: [number, number, number][];    // 4 wheel hub centres at static ride height, local space
  nitro: { capacity: number; force: number; regen: number };  // seconds of boost, extra N at the wheels, passive refill per s
  pi: number;                              // performance index 100..999 for UI and match-making
}

export interface DriverInput { steer: number; throttle: number; brake: number; handbrake: number; clutch: number; nitro: boolean; shiftUp: boolean; shiftDown: boolean } // steer: -1 = full LEFT, +1 = full RIGHT (driver's view). shift flags are edges, cleared by the sim.

export interface AssistSettings { mode: 'arcade' | 'street' | 'sim'; abs: boolean; tcs: number; esc: number; counterSteer: number; autoGear: boolean; steerSpeedLimit: number } // tcs, esc, counterSteer, steerSpeedLimit 0..1

export interface WheelState {
  grounded: boolean; surface: SurfaceId;
  contact: Vector3; normal: Vector3;       // world space
  hub: Vector3;                            // world space hub centre
  compression: number;                     // 0 = full droop .. 1 = bump stop
  steer: number;                           // rad about local +Y (+ = left)
  camber: number;                          // rad
  spin: number;                            // accumulated visual rotation (rad)
  omega: number;                           // rad/s
  load: number;                            // N
  slipRatio: number; slipAngle: number;    // -, rad
  slip: number;                            // combined normalised slip: 1 = grip peak, > 1 = sliding
  slide: number;                           // m/s of rubber moving over the ground at the contact patch
  fx: number; fy: number;                  // N in the wheel frame (x = forward, y = towards the car's left)
  temp: number;                            // 0 cold .. 1 working .. > 1.3 smoking
  brake: number;                           // 0..1 disc glow
  detached: boolean;                       // knocked off in a crash
}

export interface VehicleState {
  pos: Vector3; quat: Quaternion;          // latest physics pose (origin = ground-level centre of the car)
  rPos: Vector3; rQuat: Quaternion;        // interpolated render pose - use these for anything visual
  vel: Vector3; angVel: Vector3;           // world space, at the centre of mass
  fwd: Vector3; left: Vector3; up: Vector3;
  speed: number;                           // m/s, magnitude
  vLong: number; vLat: number;             // m/s in the car frame (+ = forward, + = left)
  yawRate: number; yaw: number;
  gLong: number; gLat: number; gVert: number; // smoothed, in g
  rpm: number; gear: number;               // gear: -1 reverse, 0 neutral, 1..n
  shifting: number;                        // 0..1 progress of a running shift, 0 = none
  throttle: number; brake: number; handbrake: number; clutch: number; steer: number; // what the sim is actually applying (steer -1..1, driver's view)
  boost: number;                           // 0..1 turbo pressure
  limiter: boolean;
  engineLoad: number;                      // 0..1 for audio
  wheels: WheelState[];
  slipAngle: number;                       // chassis drift angle in rad: signed angle between heading and velocity (+ = nose left of travel)
  drifting: boolean; driftTime: number;
  grounded: number;                        // number of wheels on the ground
  airTime: number; upside: boolean;
  nitro: number;                           // 0..1 tank
  nitroOn: boolean;
  engineOn: boolean;
  damage: { body: number; engine: number; steer: number; susp: number }; // 0..1
}

/** Impact information in both frames; produced by physics, consumed by damage, fx, audio, camera, scoring. */
export interface ImpactInfo {
  point: Vector3; normal: Vector3;         // world space, normal points away from the other object towards this vehicle
  local: Vector3; localDir: Vector3;       // contact point / push direction in the vehicle's local space
  impulse: number;                         // N s
  dv: number;                              // m/s: impulse / mass - the "how hard was that" number
  speed: number;                           // closing speed along the normal, m/s
  slide: number;                           // tangential speed, m/s (scrapes)
  against: 'world' | 'barrier' | 'traffic' | 'police' | 'rival' | 'prop' | 'ground';
  otherId: number;                         // vehicle/prop id or -1
}
