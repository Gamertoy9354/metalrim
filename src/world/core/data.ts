// The island file (public/assets/world/map/world.bin, written by tools/world/build.mjs) as typed arrays. Used by the game and by the chunk worker.
import { PROFILES } from '../gen/profiles.ts';
import type { RoadEdge, RoadProfile } from '../../core/contracts/world.ts';

export const TN = 1025, CELL = 8, HALF = 4096;
export interface MapNode { id: number; x: number; y: number; z: number; c: number; p: [number, number]; k: number[]; r?: number; i?: unknown }
export interface MapPoi { id: string; kind: string; name: string; x: number; y: number; z: number; yaw: number }
export interface MapDistrict { id: string; name: string; kind: string; x: number; z: number; poly: number[] }
/** A mark of the city that gets its own model: x, z, ground height, turn, half sizes and height where the data has them. */
export interface Landmark { type: string; x?: number; z?: number; y?: number; yaw?: number; w?: number; d?: number; h?: number; path?: number; towers?: number[][] }
/** A race course baked into the map: pts = x, y, z, half width per point. */
export interface MapEvent { id: string; title: string; kind: string; rivals: number; closed: boolean; len: number; gold: number; pts: number[] }
export interface Island {
  /** Set on maps of real cities. */ city?: string; marks: Landmark[]; events?: MapEvent[];
  buffer: ArrayBuffer; h: Int16Array; biome: Uint8Array; dmap: Uint8Array;
  names: string[]; nodes: MapNode[]; nodeOf: Map<number, MapNode>; aprons: number[][]; openings: number[][]; pois: MapPoi[]; districts: MapDistrict[]; tower: number[];
  /** Edges: columns. pts = x,y,z per sample, st = 0 ground / 1 elevated / 2 tunnel per sample, cum = metres from the start of the edge, tx/tz = smooth unit direction. */
  ne: number; ea: Int32Array; eb: Int32Array; ep: Int32Array; en: Int32Array; es: Int32Array; ec: Int32Array; path: Int32Array; trimA: Float32Array; trimB: Float32Array; len: Float32Array;
  pts: Float32Array; st: Uint8Array; cum: Float32Array; tx: Float32Array; tz: Float32Array; poly: Float32Array;
  bld: Float32Array; bldS: Uint8Array; nb: number; tree: Int16Array; nt: number;
  profiles: readonly RoadProfile[];
}
export async function fetchIsland(url: string, onProgress?: (f: number) => void): Promise<ArrayBuffer> {
  const r = await fetch(url); if (!r.ok) throw new Error(`Island file: ${r.status}`); onProgress?.(0.3); const raw = new Uint8Array(await r.arrayBuffer()); onProgress?.(0.7);
  if (raw[0] !== 0x1f || raw[1] !== 0x8b) return raw.buffer as ArrayBuffer;                // some servers unpack .bin by themselves
  return new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
export function parseIsland(buffer: ArrayBuffer): Island {
  const dv = new DataView(buffer), hl = dv.getUint32(4, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, hl))), h0 = (8 + hl + 7) & ~7;
  const T: Record<string, any> = { Int16Array, Uint8Array, Int32Array, Float32Array }, a: Record<string, any> = {}; for (const [k, v] of Object.entries(head.arrays as Record<string, [string, number, number]>)) a[k] = new T[v[0]](buffer, h0 + v[1], v[2]);
  const ne = a.eI.length / 7, col = (c: number): Int32Array => { const o = new Int32Array(ne); for (let i = 0; i < ne; i++) o[i] = a.eI[i * 7 + c]; return o; }, np = a.pts.length / 3;
  const I: Island = { city: head.city, marks: head.marks ?? [], events: head.events, buffer, h: a.h, biome: a.biome, dmap: a.dmap, names: head.names, nodes: head.nodes, nodeOf: new Map(), aprons: head.aprons, openings: head.openings, pois: head.pois, districts: head.districts, tower: head.tower, ne, ea: col(0), eb: col(1), ep: col(2), en: col(3), es: col(4), ec: col(5), path: col(6), trimA: new Float32Array(ne), trimB: new Float32Array(ne), len: new Float32Array(ne), pts: a.pts, st: a.st, cum: new Float32Array(np), tx: new Float32Array(np), tz: new Float32Array(np), poly: a.poly, bld: a.bld, bldS: a.bldS, nb: a.bld.length / 8, tree: a.tree, nt: a.tree.length / 4, profiles: PROFILES as unknown as RoadProfile[] };
  for (const n of I.nodes) I.nodeOf.set(n.id, n);
  const P = I.pts, first = new Map<number, number>(); for (let e = 0; e < ne; e++) if (!first.has(I.path[e])) first.set(I.path[e], e);
  for (let e = 0; e < ne; e++) {
    I.trimA[e] = a.eF[e * 2]; I.trimB[e] = a.eF[e * 2 + 1]; const s = I.es[e], n = I.ec[e]; let c = 0; for (let i = 0; i < n; i++) { const k = s + i; if (i) c += Math.hypot(P[k * 3] - P[k * 3 - 3], P[k * 3 + 2] - P[k * 3 - 1]); I.cum[k] = c; } I.len[e] = c;
    if (I.trimA[e] + I.trimB[e] > c - 0.5) { const f = Math.max(0, c - 0.5) / (I.trimA[e] + I.trimB[e]); I.trimA[e] *= f; I.trimB[e] *= f; }
    const same = (o: number, at: number, k: number): number => (o >= 0 && o < ne && I.path[o] === I.path[e] && Math.abs(P[at * 3] - P[k * 3]) + Math.abs(P[at * 3 + 2] - P[k * 3 + 2]) < 0.05 ? at : -1);
    for (let i = 0; i < n; i++) { const k = s + i; let p = k - 1, q = k + 1;
      if (i === 0) { let o = same(e - 1, e > 0 ? I.es[e - 1] + I.ec[e - 1] - 1 : 0, k), src = o >= 0 ? o : -1; if (src < 0) { let l = e; while (l + 1 < ne && I.path[l + 1] === I.path[e]) l++; if (first.get(I.path[e]) === e && l > e) { o = same(l, I.es[l] + I.ec[l] - 1, k); src = o; } } p = src >= 0 ? src - 1 : k; }
      if (i === n - 1) { let o = e + 1 < ne ? same(e + 1, I.es[e + 1], k) : -1; if (o < 0) { const f = first.get(I.path[e])!; if (f !== e) o = same(f, I.es[f], k); } q = o >= 0 ? o + 1 : k; }
      let ax = P[k * 3] - P[p * 3], az = P[k * 3 + 2] - P[p * 3 + 2], bx = P[q * 3] - P[k * 3], bz = P[q * 3 + 2] - P[k * 3 + 2]; const la = Math.hypot(ax, az), lb = Math.hypot(bx, bz); if (la > 1e-6) { ax /= la; az /= la; } if (lb > 1e-6) { bx /= lb; bz /= lb; } let x = ax + bx, z = az + bz; const l = Math.hypot(x, z) || 1; I.tx[k] = x / l; I.tz[k] = z / l; }
  }
  // A flat intersection can sit 30–50 cm above a sloped carriageway at the
  // trim line. Ease the highway samples into the deck for both render and physics.
  // Keep the packed source immutable when multiple readers share an island buffer.
  I.pts=P.slice();
  for(let e=0;e<ne;e++){
    if(I.profiles[I.ep[e]].cls!=='highway')continue;
    const a=I.nodeOf.get(I.ea[e]),b=I.nodeOf.get(I.eb[e]),len=I.len[e];
    const left=a&&a.p[1]>=3?I.trimA[e]:0,right=b&&b.p[1]>=3?I.trimB[e]:0;
    if(!left&&!right)continue;
    const span=len-left-right;
    if(span<10)continue;
    const short=left>0&&right>0&&span<56&&Math.abs(a!.y-b!.y)<span*.075;
    for(let j=I.es[e];j<I.es[e]+I.ec[e];j++){
      const d=I.cum[j],k=j*3+1;
      if(short){
        const f=Math.max(0,Math.min(1,(d-left)/span));
        I.pts[k]=a!.y+(b!.y-a!.y)*f*f*(3-2*f);
      }else{
        const start=left>0&&(!right||d-left<len-d-right);
        const target=start?a!.y:b!.y;
        const u=Math.max(0,Math.min(1,((start?d-left:len-d-right)-4)/Math.min(50,span*.45)));
        if(u<1)I.pts[k]=target+(P[k]-target)*u*u*(3-2*u);
      }
    }
  }
  return I;
}
/** Public road records for gameplay. Keep the packed world samples shared with the simulation. */
export function roadEdges(I: Island): RoadEdge[] {
  const bank = new Float32Array(I.cum.length); // The island format has no bank angle samples.
  return Array.from({ length: I.ne }, (_, id) => {
    const start = I.es[id], n = I.ec[id], end = start + n, profile = I.ep[id];
    const structure = I.st[start + (n >> 1)];
    return {
      id, a: I.ea[id], b: I.eb[id], profile, name: I.names[I.en[id]], n,
      structure: structure === 2 ? 'tunnel' : structure === 1 ? 'elevated' : 'ground',
      pts: I.pts.subarray(start * 3, end * 3), cum: I.cum.subarray(start, end), bank: bank.subarray(start, end),
      len: I.len[id], trimA: I.trimA[id], trimB: I.trimB[id], oneway: I.profiles[profile].lanesB === 0,
    };
  });
}

/** Plain terrain height (8 m grid, bilinear). */
export function gridH(I: Island, x: number, z: number): number {
  let u = (x + HALF) / CELL, v = (z + HALF) / CELL; u = u < 0 ? 0 : u > TN - 1.001 ? TN - 1.001 : u; v = v < 0 ? 0 : v > TN - 1.001 ? TN - 1.001 : v; const i = u | 0, j = v | 0, k = j * TN + i, f = u - i, g = v - j, h = I.h;
  return ((h[k] * (1 - f) + h[k + 1] * f) * (1 - g) + (h[k + TN] * (1 - f) + h[k + TN + 1] * f) * g) * 0.02;
}
export const biomeAt = (I: Island, x: number, z: number): number => I.biome[Math.max(0, Math.min(TN - 1, Math.round((z + HALF) / CELL))) * TN + Math.max(0, Math.min(TN - 1, Math.round((x + HALF) / CELL)))];
export const districtIndex = (I: Island, x: number, z: number): number => I.dmap[Math.max(0, Math.min(512, Math.round((z + HALF) / 16))) * 513 + Math.max(0, Math.min(512, Math.round((x + HALF) / 16)))];
