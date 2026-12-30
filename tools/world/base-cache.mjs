// The untouched landscape (coast, volcano, erosion) takes a few seconds; it only changes when its own sources change. Kept in the system temp folder.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lineFrom } from '../../src/world/gen/geom.ts';
import { LINK, LOOP, R5E, R5W, R7, RIM } from '../../src/world/gen/macro.ts';
import { buildBaseTerrain } from '../../src/world/gen/terrain.ts';

const SRC = ['world/gen/terrain.ts', 'world/gen/erosion.ts', 'world/gen/macro.ts', 'world/gen/geom.ts', 'core/noise.ts', 'core/rng.ts'].map((f) => new URL(`../../src/${f}`, import.meta.url));
export const SHELVES = [RIM, R5E, R7, R5W, LINK, LOOP];
export function baseTerrain({ fresh = false, log = () => {} } = {}) {
  const key = createHash('sha1'); for (const f of SRC) key.update(readFileSync(f)); const dir = join(tmpdir(), 'metalrim-world'), file = join(dir, `base-${key.digest('hex').slice(0, 12)}.bin`);
  if (!fresh && existsSync(file)) {
    const b = readFileSync(file), a = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)), n = a[0], N = n * n; let p = 8; const take = (m) => { const r = a.slice(p, p + m); p += m; return r; };
    const h = take(N), sd = take(N), kind = take(N), flow = take(N), cn = a[1], cx = take(cn), cz = take(cn), coastKind = take(cn), mn = a[2], mx = take(mn), mz = take(mn); log('  landscape from cache');
    return { h, sd, kind, flow, coast: lineFrom(cx, cz, true), coastKind, mirror: lineFrom(mx, mz, true) };
  }
  const t = buildBaseTerrain(SHELVES, log); mkdirSync(dir, { recursive: true });
  const head = new Float32Array(8); head[0] = Math.sqrt(t.h.length); head[1] = t.coast.n; head[2] = t.mirror.n; const parts = [head, t.h, t.sd, t.kind, t.flow, Float32Array.from(t.coast.x), Float32Array.from(t.coast.z), t.coastKind, Float32Array.from(t.mirror.x), Float32Array.from(t.mirror.z)];
  writeFileSync(file, Buffer.concat(parts.map((q) => Buffer.from(q.buffer, q.byteOffset, q.byteLength)))); return { ...t, coast: lineFrom(Float32Array.from(t.coast.x), Float32Array.from(t.coast.z), true), mirror: lineFrom(Float32Array.from(t.mirror.x), Float32Array.from(t.mirror.z), true) };
}
