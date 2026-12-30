// The Game object ties the systems together. Every system gets it in init() and may use the parts it needs.
// Systems are optional at runtime (`game.audio?.…`) so labs and partial builds work.
import type { Group, PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three';
import type { EventBus } from '../events.ts';
import type { AssistSettings, CarConfig, CarSpec, DriverInput, ImpactInfo, VehicleParams, VehicleState } from './vehicle.ts';
import type { GroundSampler, RoadNetworkApi, WorldData } from './world.ts';

/** Lifecycle. Order per rendered frame: input -> N x (fixedUpdate -> physics.step -> postStep) -> update -> lateUpdate -> render. */
export interface GameSystem {
  readonly name: string;
  init?(game: Game): void | Promise<void>;
  /** 120 Hz, game time. Apply forces here. */
  fixedUpdate?(dt: number): void;
  /** Right after the physics step: read results, emit contact events. */
  postStep?(dt: number): void;
  /** Once per frame. dt = game-time seconds (0 while paused, scaled in slow motion), real = wall-clock seconds. */
  update?(dt: number, real: number): void;
  /** After every update: cameras, HUD, anything that must see final poses. */
  lateUpdate?(dt: number, real: number): void;
  dispose?(): void;
}

export type GameMode = 'boot' | 'title' | 'drive' | 'garage' | 'photo' | 'pause' | 'event' | 'crash';

/* ---- quality ---- */
export type PresetName = 'low' | 'medium' | 'high' | 'ultra' | 'realistic';
export interface QualityPreset {
  name: PresetName;
  scaleMin: number; scaleMax: number; dprMax: number;   // dynamic resolution window
  msaa: 0 | 2 | 4; fxaa: boolean;
  shadowNear: number; shadowFar: number; shadowTaps: 1 | 4 | 8; shadowFarEvery: number; // map sizes in px; far cascade refresh in frames
  texSize: 512 | 1024; aniso: number;                   // world texture arrays
  viewDist: number; lod0: number; lod1: number;         // metres: fog/far plane, full-detail radius, simplified radius
  detail: 0 | 1 | 2 | 3;                                // chunk builder detail
  propDist: number; foliage: number; grass: boolean;    // metres, density multiplier
  traffic: number; parked: number; pedestrians: number; // max active counts
  particles: number; softParticles: boolean; debris: number; skids: number; // multiplier, -, max dynamic bits, skid segments
  probe: 0 | 64 | 128 | 256; probeFaces: number;        // reflection probe size (0 = sky only), faces updated per frame
  ssr: boolean; ao: boolean; dof: boolean; godrays: boolean; motionBlur: 0 | 1 | 2; // 1 = radial, 2 = camera reprojection
  bloomMips: number; lensFx: boolean; grain: boolean;
  interiors: boolean; parallax: boolean; volumetrics: boolean; clouds: 0 | 1 | 2; rain: number;
  carLod: 0 | 1;                                        // LOD used for the player car while driving
}

/* ---- systems as seen by the others ---- */
export interface VehicleHandle {                         // player, rivals, police: everything with the full simulation
  readonly id: number; readonly kind: 'player' | 'rival' | 'police';
  spec: CarSpec; config: CarConfig; params: VehicleParams;
  state: VehicleState; input: DriverInput; assists: AssistSettings;
  /** Root of the visual car; positioned from state.rPos/rQuat. */
  object: Group;
  setConfig(c: CarConfig): Promise<void>;                // re-derives params + rebuilds visuals
  teleport(pos: Vector3, yaw: number, speed?: number): void;
  applyImpulse(point: Vector3, impulse: Vector3): void;  // world space
  hit(info: ImpactInfo): void;                           // visual + mechanical damage
  repair(): void;
  dispose(): void;
}

export interface TrafficCarView { id: number; pos: Vector3; vel: Vector3; yaw: number; half: [number, number, number]; model: number; wrecked: boolean; kind: 'civil' | 'police' | 'bus' | 'truck' }

export interface Game {
  readonly events: EventBus;
  readonly scene: Scene; readonly camera: PerspectiveCamera;
  mode: GameMode;
  time: number;                                          // game seconds since start
  timeScale: number;                                     // current slow-mo factor (read only; request changes with the slowmo event)
  paused: boolean;
  settings: import('../settings.ts').Settings;
  quality: import('../quality.ts').Quality;
  input: import('../input.ts').InputSystem;
  save: import('../save.ts').SaveSystem;
  player: VehicleHandle | null;
  world: WorldApi | null;
  get<T extends GameSystem = GameSystem>(name: string): T | undefined;   // look up any system by name
  add(system: GameSystem): Promise<void>;
  gl: WebGLRenderer;
}

export interface WorldApi extends GameSystem {
  data: WorldData;
  ground: GroundSampler;
  roads: RoadNetworkApi;
  /** Load everything around a point (full detail) and resolve when it can be driven on. */
  warp(x: number, z: number, onProgress?: (f: number) => void): Promise<void>;
  districtAt(x: number, z: number): number;              // index into data.districts, 255 = none
  loadedRadius: number;
}
