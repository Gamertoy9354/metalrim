// World contracts. The island is 8192 x 8192 m, centred on (0,0). +X = east, +Z = south (north = -Z), sea level y = 0.
// Everything static is split into 256 m chunks (32 x 32). WorldData is generated OFFLINE (tools/world/build.mjs, code in
// src/world/gen) and shipped as one compact file; chunk geometry is built from it AT RUNTIME inside a Web Worker by
// "chunk layers" (roads, terrain, buildings, props, vegetation, lights, landmarks ...), each owned by one module.
import type { Quaternion, Vector3 } from 'three';
import type { SurfaceId } from '../surfaces.ts';
import type { RNG } from '../rng.ts';

export const WORLD = { size: 8192, half: 4096, chunk: 256, n: 32, sea: 0 } as const;
export const chunkOf = (v: number): number => Math.floor((v + WORLD.half) / WORLD.chunk);      // world coord -> chunk index
export const chunkMin = (c: number): number => c * WORLD.chunk - WORLD.half;                   // chunk index -> world coord of its min edge

/* ------------------------------------------------ roads ------------------------------------------------
 * Traffic drives on the RIGHT. For an edge a->b with unit direction f = (fx, fz):
 *   left  = ( fz, -fx )      lateral offset s is POSITIVE TO THE LEFT of the edge direction (same as the car frame).
 *   Forward lanes (a->b) therefore have s < 0, backward lanes s > 0.                                                  */
export type RoadClass = 'highway' | 'ramp' | 'avenue' | 'street' | 'lane' | 'suburb' | 'country' | 'mountain' | 'dirt' | 'track' | 'runway' | 'pier';
export type BarrierKind = 'none' | 'rail' | 'jersey' | 'wall' | 'fence' | 'cable' | 'stone' | 'tyre';
export type LampKind = 'none' | 'city' | 'neon' | 'highway' | 'town' | 'park' | 'flood';
export interface RoadProfile {
  id: number; cls: RoadClass; name: string;
  lanesF: number; lanesB: number; laneW: number;       // lane counts a->b / b->a, metres
  median: number; medianKind: 'none' | 'paint' | 'curb' | 'barrier' | 'planted';
  shoulderL: number; shoulderR: number;                // paved strip outside the outer lane line
  parking: number;                                     // width of a kerbside parking strip per side (0 = none)
  wL: number; wR: number;                              // centreline -> paved edge (kerb face) on each side
  walkL: number; walkR: number;                        // pavement (sidewalk) width beyond the kerb, 0 = none
  kerb: number;                                        // kerb height in m, 0 = flush
  barrierL: BarrierKind; barrierR: BarrierKind;
  surface: SurfaceId; layer: string;                   // physics surface + ground texture layer name
  marking: 'none' | 'city' | 'highway' | 'country' | 'track' | 'runway' | 'old';
  limit: number;                                       // km/h
  lamps: LampKind; lampGap: number;                    // m between lamps on one side
}
export type RoadStructure = 'ground' | 'elevated' | 'bridge' | 'tunnel' | 'cutting';
export interface RoadEdge {
  id: number; a: number; b: number;                    // node ids
  profile: number; name: string; structure: RoadStructure;
  n: number;                                           // number of samples
  pts: Float32Array;                                   // n * 3: centreline x,y,z - smooth, ~4..8 m apart, from node a to node b
  cum: Float32Array;                                   // n: distance from a in metres
  bank: Float32Array;                                  // n: superelevation in rad (+ = left side raised)
  len: number;
  trimA: number; trimB: number;                        // metres at each end that belong to the junction polygon, not to the edge strip
  oneway: boolean;
}
export interface RoadNode {
  id: number; x: number; y: number; z: number;
  edges: { edge: number; end: 0 | 1; ang: number }[];  // sorted by angle; end 0 = the edge starts here
  control: 'none' | 'signal' | 'stop' | 'merge' | 'roundabout';
  poly: Float32Array;                                  // junction outline x,z,... (counter-clockwise from above), empty for simple joints
  corners: Float32Array[];                             // kerb-corner polylines x,z,... (one per gap between neighbouring edges)
}

/* ------------------------------------------------ land use ------------------------------------------------ */
export type DistrictKind = 'core' | 'neon' | 'midtown' | 'industrial' | 'harbor' | 'beach' | 'suburb' | 'park' | 'town' | 'farmland' | 'forest' | 'mountain' | 'airfield' | 'circuit' | 'wild';
export interface District { id: string; name: string; kind: DistrictKind; poly: Float32Array; x: number; z: number; blurb: string } // x,z = label position
export const BIOME = { sea: 0, beach: 1, grass: 2, dryGrass: 3, forest: 4, pine: 5, farmland: 6, rock: 7, scree: 8, urban: 9, suburb: 10, gravelYard: 11, field2: 12, lakebed: 13 } as const;
export interface Lot { id: number; district: number; poly: Float32Array; y: number; kind: 'building' | 'park' | 'plaza' | 'parking' | 'yard' | 'garden' | 'construction' | 'sport'; edge: number; side: 1 | -1 } // edge/side = road it fronts
export interface BuildingDef { x: number; y: number; z: number; yaw: number; w: number; d: number; h: number; style: number; seed: number; flags: number; lot: number } // y = ground at the entrance; footprint is w (local X) x d (local Z), front faces local +Z
export interface Landmark { id: string; type: string; name: string; x: number; y: number; z: number; yaw: number; scale: number; params: Record<string, number | string | number[]> }
export interface Poi { id: string; kind: 'garage' | 'gas' | 'dealer' | 'race' | 'drift' | 'time' | 'drag' | 'speedtrap' | 'jump' | 'speedzone' | 'smash' | 'rim' | 'view' | 'spawn' | 'police'; name: string; x: number; y: number; z: number; yaw: number; params: Record<string, number | string | number[]> }

export interface WorldData {
  version: number; seed: number;
  terrain: { n: number; cell: number; h: Float32Array; biome: Uint8Array };      // (n x n) samples, row-major [iz * n + ix], world = i * cell - half
  profiles: RoadProfile[]; nodes: RoadNode[]; edges: RoadEdge[];
  districts: District[]; districtMap: { n: number; cell: number; id: Uint8Array };
  lots: Lot[]; buildings: BuildingDef[]; landmarks: Landmark[]; pois: Poi[];
  /** Spatial index, chunk (cz * 32 + cx) -> ids of everything touching that chunk. */
  index: { edges: Uint32Array[]; nodes: Uint32Array[]; lots: Uint32Array[]; buildings: Uint32Array[]; landmarks: Uint32Array[] };
}

/* ------------------------------------------------ chunk building (worker side) ------------------------------------------------ */
export type Lod = 0 | 1 | 2;                            // 0 = full detail (near), 1 = simplified (mid), 2 = skyline silhouette (far)
export type WorldMat = 'ground' | 'decal' | 'building' | 'prop' | 'foliage' | 'neon' | 'glass' | 'water';

/** Appends vertices of the shared 32-byte world vertex format:
 *  position f32x3 (relative to the chunk origin x0,z0; y absolute) · normal i8x4 · uv f32x2 (METRES unless a material says otherwise)
 *  · color u8x4 (rgb tint, a = baked ambient occlusion) · data u8x4 (layer, p1, p2, p3 - meaning defined by the material) */
export interface MeshWriter {
  readonly count: number;                              // vertices so far
  v(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, vv: number): number;   // uses the current tint/data, returns the index
  tint(r: number, g: number, b: number, ao?: number): this;      // 0..1
  data(layer: number, p1?: number, p2?: number, p3?: number): this; // 0..255
  tri(a: number, b: number, c: number): void;          // counter-clockwise = front
  quad(a: number, b: number, c: number, d: number): void; // ccw a,b,c,d
}
export type ColliderKind = 'building' | 'barrier' | 'pole' | 'tree' | 'rock' | 'prop' | 'landmark';
export interface ChunkSink {
  mesh(mat: WorldMat): MeshWriter;
  /** Instanced object from the prop / tree catalogue. World coordinates. */
  inst(type: string, x: number, y: number, z: number, yaw: number, scale?: number, tint?: number, variant?: number): void;
  /** Static light: feeds glow sprites, wet-road streaks and the world light map. Colour linear 0..n, radius in m. aim = yaw of a directed lamp. */
  light(x: number, y: number, z: number, r: number, g: number, b: number, radius: number, kind: 'street' | 'neon' | 'shop' | 'flood' | 'beacon' | 'window' | 'signal', aim?: number): void;
  /** Static colliders, world coordinates. */
  box(cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, yaw: number, kind: ColliderKind): void;
  cyl(x: number, y: number, z: number, radius: number, height: number, kind: ColliderKind): void;
  /** Vertical wall strip (barriers, tunnel walls, retaining walls): polyline x,y,z,... with y = foot. */
  wall(pts: ArrayLike<number>, height: number, kind: ColliderKind): void;
  /** Drivable triangle (world coordinates, up-facing). Feeds the GroundSampler and the physics ground. LOD 0 only. */
  ground(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, surface: SurfaceId): void;
}
export interface BuildCtx {
  data: WorldData; cx: number; cz: number; x0: number; z0: number;   // chunk indices + world position of its min corner
  lod: Lod; detail: number;                            // detail 0..3 from the quality preset
  rng: RNG;                                            // seeded per chunk + layer: same chunk -> same result
  out: ChunkSink;
  /** Final ground height incl. road shaping (roads win over terrain). Safe to call anywhere on the island. */
  height(x: number, z: number): number;
}
/** One module = one layer. Register in src/world/layers.ts. Must be pure: no DOM, no three.js objects, no Math.random. */
export interface ChunkLayer { name: string; lods: readonly Lod[]; build(ctx: BuildCtx): void }

/* ------------------------------------------------ runtime (main thread) ------------------------------------------------ */
export interface GroundHit { hit: boolean; y: number; nx: number; ny: number; nz: number; surface: SurfaceId }
export interface GroundSampler {
  /** Highest drivable surface at (x,z) that is not above yRef + step (default 1.2 m). Works for bridges and tunnels. Allocation-free. */
  sample(x: number, z: number, yRef: number, out: GroundHit, step?: number): boolean;
  /** Quick height, falls back to terrain when the chunk is not loaded. */
  height(x: number, z: number, yRef?: number): number;
}

export interface LaneRef { id: number }                 // opaque; see src/world/roads/network.ts
export interface RoadHit { edge: number; dist: number; along: number; lateral: number; x: number; y: number; z: number; heading: number; onRoad: boolean } // along = metres from a; lateral + = left; heading = yaw of a->b there
export interface Route { junctions?: number[]; pts: Float32Array; cum: Float32Array; len: number; edges: { edge: number; dir: 1 | -1 }[] }  // pts x,y,z,...
export interface RoadNetworkApi {
  nearest(x: number, z: number, maxDist: number, out: RoadHit, y?: number): boolean;
  /** Pose in the middle of a proper driving lane near a point, heading as close as possible to `heading`. */
  safeSpot(x: number, z: number, heading?: number, y?: number): { x: number; y: number; z: number; yaw: number };
  route(fromX: number, fromZ: number, toX: number, toZ: number, heading?: number): Route | null;
}

export interface BrokenProp { type: string; pos: Vector3; quat: Quaternion; mass: number; index: number }
