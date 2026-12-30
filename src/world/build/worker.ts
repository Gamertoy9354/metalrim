// Chunk worker: receives the island once, then builds chunks (near / middle) and 1 km tiles (far) on request.
import { HALF, parseIsland, type Island } from '../core/data.ts';
import { Builder, tree, type Sinks } from './chunk.ts';
import { building, hiddenWalls } from './buildings.ts';
import { Mesh } from './writer.ts';
let I: Island, B: Builder; const bin: number[][] = [], tin: number[][] = [], post = (m: unknown, t: Transferable[] = []): void => (globalThis as any).postMessage(m, t);
const sinks = (ox: number, oz: number): Sinks => { const s = { land: new Mesh(), road: new Mesh(), prop: new Mesh(), build: new Mesh(), leaf: new Mesh() }; for (const m of Object.values(s)) { m.ox = ox; m.oz = oz; } return s; };
const reply = (key: number, s: Sinks, t0: number): void => { const o: Record<string, unknown> = {}, t: Transferable[] = []; for (const [k, m] of Object.entries(s)) { const r = (m as Mesh).out(); if (r) { o[k] = r; t.push(r.pos.buffer, r.uv.buffer, r.nrm.buffer, r.col.buffer, r.dat.buffer, r.idx.buffer); } } post({ type: 'chunk', key, meshes: o, ms: performance.now() - t0 }, t); };
globalThis.onmessage = (e: MessageEvent): void => {
  const d = e.data; if (d.type === 'init') { I = parseIsland(d.buffer); B = new Builder(I); hiddenWalls(I); for (let i = 0; i < 1024; i++) { bin.push([]); tin.push([]); } const c = (x: number, z: number): number => Math.max(0, Math.min(31, Math.floor((z + HALF) / 256))) * 32 + Math.max(0, Math.min(31, Math.floor((x + HALF) / 256))); for (let i = 0; i < I.nb; i++) bin[c(I.bld[i * 8], I.bld[i * 8 + 1])].push(i); for (let i = 0; i < I.nt; i++) tin[c(I.tree[i * 4] / 8, I.tree[i * 4 + 1] / 8)].push(i); post({ type: 'ready' }); return; }
  const t0 = performance.now(), { key, cx, cz, lod, foliage } = d; if (lod < 2) {
    const s = sinks(cx * 256 - HALF, cz * 256 - HALF), i = cz * 32 + cx; B.land(cx, cz, lod, s.land); B.roads(cx, cz, lod, s); B.furniture(cx, cz, lod, s); for (const b of bin[i]) building(s.build, I, b, lod); const keep = Math.min(1, foliage) * (lod ? 0.75 : 1); tin[i].forEach((t, n) => { if (((n * 0.618) % 1) > keep) return; const x = I.tree[t * 4] / 8, z = I.tree[t * 4 + 1] / 8; tree(s, x, B.G.height(x, z), z, I.tree[t * 4 + 2], I.tree[t * 4 + 3] / 140, t, lod); }); reply(key, s, t0); return; }
  const s = sinks(cx * 1024 - HALF, cz * 1024 - HALF); for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) { const x = cx * 4 + k, z = cz * 4 + j, i = z * 32 + x, sub = j * 4 + k; for (const m of Object.values(s)) (m as Mesh).sub = sub; B.land(x, z, 2, s.land); B.roads(x, z, 2, s); for (const b of bin[i]) if (I.bld[b * 8 + 5] > 5) building(s.build, I, b, 2, sub); for (const m of Object.values(s)) (m as Mesh).sub = sub; tin[i].forEach((t, n) => { if (n % (I.tree[t * 4 + 2] === 1 ? 4 : 5)) return; const X = I.tree[t * 4] / 8, Z = I.tree[t * 4 + 1] / 8; tree(s, X, B.G.height(X, Z) - 1, Z, I.tree[t * 4 + 2], (I.tree[t * 4 + 3] / 140) * 1.75, t, 2); }); }
  reply(key, s, t0);
};
