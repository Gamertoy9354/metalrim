// What every system offers to the others. One interface per system; the class in the module `implements` it, everybody
// else types against this file and looks the system up with game.get<TrafficApi>('traffic'). Every consumer must cope with a
// system being absent (labs, partial builds): use optional chaining.
//
// Boot order (src/main.ts): render, environment, physics, world, vehicles, traffic, police, crash, score, nitro, activities,
// gps, progress, fx, audio, camera, garage, ui, flow. File and class names are listed in SYSTEMS in src/main.ts.
import type { Camera, Group, Object3D, Scene, Vector3 } from 'three';
import type { GameSystem, TrafficCarView, VehicleHandle } from './game.ts';
import type { CarConfig, CarSpec, ImpactInfo, VehicleState } from './vehicle.ts';
import type { Poi, Route } from './world.ts';

/* ------------------------------------------------ cars ------------------------------------------------ */
/** public/assets/cars/<id>.json, written by tools/cars/build.mjs (docs/CARS.md). */
export interface CarSidecar {
  id: string; bounds: { min: number[]; max: number[] }; wheels: number[][];
  wheel: { radiusF: number; radiusR: number; widthF: number; widthR: number; rimRadius: number };
  arch: { radiusF: number; radiusR: number; gap: number };
  head: number[][]; tail: number[][]; ind: { F: number[][]; R: number[][] }; exhaust: number[][];
  plateF?: { pos: number[]; rot: number[]; size: number[] }; plateR?: { pos: number[]; rot: number[]; size: number[] };
  mount: Record<string, any>; eye: number[]; hoodCam: number[]; bumperCam: number[]; box: { half: number[]; centre: number[] };
  tris?: Record<string, number>; source?: Record<string, string>;
}
export interface CarLamps { head: 0 | 1 | 2; tail: boolean; brake: number; reverse: boolean; left: boolean; right: boolean } // head: off / low / high; left, right = indicator currently lit
/** What part of a CarConfig changed, so that the visual only rebuilds what it must. */
export type ConfigPart = 'all' | 'paint' | 'livery' | 'wheels' | 'stance' | 'kit' | 'glass' | 'lights' | 'plate' | 'fx' | 'perf' | 'tune';

export interface CarDamageApi {
  /** Dent, scratch, crack, bend, tear off. Position and direction come from info.local / info.localDir. */
  hit(info: ImpactInfo): void;
  /** Light scraping along a surface (per frame while it lasts). */
  scrape(local: Vector3, dir: Vector3, amount: number): void;
  repair(): void;
  readonly level: number;                                // 0 pristine .. 1 wreck
  readonly detached: readonly string[];                  // panel names that are gone
}
/** The car you see. Built by src/vehicles/visual/car.ts from the processed model + CarConfig; used by player, rivals, police, garage, photo mode, replays. */
export interface CarVisualApi {
  readonly object: Group;                                // origin = car origin (ground level, centre between the wheels)
  readonly spec: CarSpec; readonly config: CarConfig; readonly sidecar: CarSidecar;
  readonly lamps: CarLamps;                              // write to it, applied in update()
  readonly damage: CarDamageApi;
  setConfig(c: CarConfig, part?: ConfigPart): Promise<void>;
  /** Poses wheels, suspension, steering, lamps, disc glow. state = null: static display (garage) at configured ride height. */
  update(state: VehicleState | null, dt: number): void;
  setLod(lod: 0 | 1 | 2): void;
  /** World positions of the exhaust tips; returns how many were written. */
  exhausts(out: Vector3[]): number;
  setInterior(on: boolean): void;                        // hood/cockpit cameras hide what would block the view
  dispose(): void;
}
export interface Vehicle extends VehicleHandle { readonly visual: CarVisualApi }
export interface SpawnPose { pos: Vector3; yaw: number; speed?: number }
export interface VehiclesApi extends GameSystem {
  readonly list: readonly Vehicle[];                     // every fully simulated car (player, rivals, police)
  spawnPlayer(config: CarConfig, at: SpawnPose): Promise<Vehicle>;
  /** Replace the player's car on the spot; keeps pose, camera and lights. */
  changePlayerCar(config: CarConfig): Promise<Vehicle>;
  spawn(kind: 'rival' | 'police', config: CarConfig, at: SpawnPose): Promise<Vehicle>;
  despawn(v: Vehicle): void;
  /** Upright on the nearest sensible lane, facing the way it was going, keeping some speed. */
  resetToRoad(v?: Vehicle, keepSpeed?: number): void;
}

/* ------------------------------------------------ traffic, police, crashes ------------------------------------------------ */
export interface TrafficApi extends GameSystem {
  readonly views: readonly TrafficCarView[];             // active civil cars incl. wrecks; array length = active count
  density: number;                                       // multiplier set by activities (1 = normal, 0 = empty roads)
  /** Remove cars around a point (race grid, teleport). */
  clear(x: number, z: number, radius: number): void;
  /** Populate the surroundings at once after a warp, so that the player never sees cars popping in. */
  seed(): void;
  alert(kind: 'siren' | 'horn' | 'crash', pos: Vector3, radius: number): void;   // drivers make way / panic / brake
  blast(pos: Vector3, radius: number, dv: number): number;                        // explosion: wrecks everything in range, returns how many
  wreck(id: number, impulse?: Vector3, point?: Vector3): void;
}
export interface PoliceApi extends GameSystem {
  readonly heat: number;                                 // 0..5
  readonly state: 'idle' | 'pursuit' | 'search';
  readonly units: readonly Vehicle[];
  readonly search: { x: number; z: number; radius: number; left: number };        // last known position, seconds left
  crime(points: number, reason: string, pos?: Vector3): void;                     // ram, speeding past a cop, hit and run ...
  begin(heat: number): void; end(how: 'evaded' | 'busted' | 'cancel'): void;
}
export interface CrashApi extends GameSystem {
  readonly active: boolean;                              // crash moment running
  readonly breaker: number;                              // crashbreaker charge 0..1
  skip(): void;
}

/* ------------------------------------------------ activities + navigation ------------------------------------------------ */
export interface ActivityInfo {
  id: string; kind: 'circuit' | 'sprint' | 'drift' | 'time' | 'drag' | 'speedtrap' | 'speedzone' | 'jump' | 'delivery' | 'pursuit' | 'prologue';
  name: string; blurb: string; poi: Poi; cls: string; distance: number; laps: number; medals: [number, number, number]; unit: 'time' | 'score' | 'kmh' | 'm';
  minLevel: number; reward: number; best: number; medal: 0 | 1 | 2 | 3;
}
export interface ActivityLive {
  id: string; phase: 'intro' | 'countdown' | 'run' | 'done'; time: number; lap: number; laps: number; place: number; field: number;
  score: number; progress: number; nextDist: number; split: number; label: string;
  standings: { name: string; gap: number; you: boolean; car: string }[];
}
export interface ActivitiesApi extends GameSystem {
  readonly all: readonly ActivityInfo[];
  readonly offer: ActivityInfo | null;                   // the player is standing at / driving through its start
  readonly live: ActivityLive | null;
  start(id: string): Promise<void>; restart(): Promise<void>; cancel(): void;
  prologue(): Promise<void>;                             // first ride of a new player
}
export interface GpsApi extends GameSystem {
  readonly target: { x: number; z: number; label: string; poi?: Poi } | null;
  readonly route: Route | null; readonly remaining: number;      // metres left along the route
  readonly turn: { dist: number; kind: 'straight' | 'left' | 'right' | 'sharpLeft' | 'sharpRight' | 'exit' | 'uturn' | 'arrive'; name: string } | null;
  set(x: number, z: number, label: string, poi?: Poi): void; clear(): void;
}

/* ------------------------------------------------ presentation ------------------------------------------------ */
export interface FxApi extends GameSystem {
  /** kind: tyre smoke, burnout, engine smoke, steam, dust ... colour linear 0..1 */
  puff(kind: 'tyre' | 'engine' | 'steam' | 'dust' | 'fire' | 'nitro' | 'splash' | 'exhaust', x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, alpha: number, r?: number, g?: number, b?: number): void;
  sparks(pos: Vector3, dir: Vector3, count: number, speed: number, heat?: number): void;
  shards(kind: 'glass' | 'metal' | 'plastic' | 'wood' | 'leaves' | 'concrete' | 'paper', pos: Vector3, vel: Vector3, count: number, color?: number): void;
  explosion(pos: Vector3, size: number): void;
  /** Short-lived light: uses one of the dynamic point lights + a glow. */
  flash(pos: Vector3, r: number, g: number, b: number, radius: number, ms: number): void;
  /** Called by vehicles per wheel per fixed step or frame: lays rubber, handles surface dust and smoke by itself. */
  wheel(key: number, x: number, y: number, z: number, nx: number, ny: number, nz: number, width: number, intensity: number, surface: number): void;
}
export interface SoundOptions { pos?: Vector3; gain?: number; pitch?: number; delay?: number; bus?: 'sfx' | 'ui' | 'engine' | 'ambience' | 'music'; dopplerVel?: Vector3 }
export interface SoundLoop { gain: number; pitch: number; pos: Vector3 | null; stop(fade?: number): void }
export interface AudioApi extends GameSystem {
  readonly ready: boolean;
  unlock(): Promise<void>;                               // from a user gesture
  play(name: string, o?: SoundOptions): void;            // names from /assets/audio/sfx.json; random variation
  loop(name: string, o?: SoundOptions): SoundLoop;
  duck(amount: number, ms: number): void;                // crash moment, menus
  readonly radio: { station: string; track: { title: string; artist: string } | null; beat: number; energy: number; next(): void; setStation(id: string): void; stations: readonly { id: string; name: string }[] }; // beat: 0..1 phase, energy 0..1
}
export type CameraMode = 'chase' | 'far' | 'hood' | 'bumper' | 'cockpit' | 'wheel' | 'cinematic' | 'top' | 'orbit' | 'crash' | 'photo' | 'scripted';
export interface CameraApi extends GameSystem {
  readonly mode: CameraMode;
  set(mode: CameraMode, blendMs?: number): void; cycle(): void;
  shake(strength: number, ms: number): void;             // trauma 0..1
  kick(fov: number, ms: number): void;                   // short FOV punch (nitro, launch)
  /** Another module drives the camera (garage, crash moment, intro flights) until release(). */
  script(fn: (cam: { pos: Vector3; target: Vector3; fov: number; roll: number }, dt: number, t: number) => void, blendMs?: number): void;
  release(blendMs?: number): void;
}
export type ScreenName = 'title' | 'pause' | 'settings' | 'map' | 'garage' | 'dealer' | 'photo' | 'results' | 'credits' | 'starter' | 'stats' | 'controls' | 'none' | 'events' | 'audio' | 'world' | 'tuning' | 'graphics' | 'crowds' | 'assists';
export interface UiApi extends GameSystem {
  readonly screen: ScreenName;
  open(screen: ScreenName, params?: Record<string, unknown>): void; back(): void;
  toast(text: string, sub?: string, icon?: string, ms?: number): void;
  fade(to: 0 | 1, ms: number): Promise<void>;            // black curtain for warps
  confirm(title: string, text: string, ok?: string, cancel?: string): Promise<boolean>;
  hud: { visible: boolean };
}
/** The 3D garage: own scene, own camera moves. The UI screens drive it. */
export interface GarageApi extends GameSystem {
  readonly open: boolean; readonly car: CarVisualApi | null;
  enter(): Promise<void>; leave(): Promise<void>;
  show(config: CarConfig, part?: ConfigPart): Promise<void>;                      // live preview of an edited config
  focus(area: 'car' | 'front' | 'rear' | 'side' | 'wheels' | 'wheelF' | 'interior' | 'engine' | 'roof' | 'exhaust' | 'lights' | 'plate' | 'hood' | 'wing' | 'top'): void;
  turntable: boolean; lights: 'work' | 'neon' | 'studio' | 'sunset';
}

/** Owns the transitions between title, driving, garage, photo mode and pause (src/gameplay/flow.ts). The UI only calls these. */
export interface FlowApi extends GameSystem {
  title(): Promise<void>;                                // attract mode: the car cruises by itself behind the menu
  drive(): Promise<void>;                                // from the title: prologue for a new player, otherwise continue where the player left
  garage(section?: string): Promise<void>; leaveGarage(): Promise<void>;
  photo(on: boolean): void; pause(on: boolean): void;
  /** Black-curtain warp: loads the destination, places the car, fills the traffic, fades back in. */
  warp(x: number, z: number, heading?: number, label?: string): Promise<void>;
}

/** Optional hook a system may offer the render pipeline to draw another scene instead of game.scene (garage, results podium). */
export interface SceneOverride { scene: Scene; camera: Camera; root?: Object3D }
