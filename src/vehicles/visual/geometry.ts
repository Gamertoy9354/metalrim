// Turns a processed car model into few draw calls: one opaque body, one glass mesh, one wheel (drawn four times). Slot (= material) and panel travel per vertex.
import { BufferAttribute, BufferGeometry, Vector3 } from 'three';
import type { Mesh, Object3D } from 'three';

export const SLOT = { paint: 0, paint2: 1, trim: 2, chrome: 3, metal: 4, carbon: 5, under: 6, interior: 7, lampHead: 8, lampTail: 9, lampInd: 10, lampRev: 11, plate: 12, tex: 13, rim: 14, tyre: 15, disc: 16, caliper: 17, lip: 18, bolt: 19, glass: 20, lens: 21, glow: 22 } as const;
const WHEEL: Record<string, number> = { wheelRim: SLOT.rim, wheelTyre: SLOT.tyre, wheelDisc: SLOT.disc, wheelCaliper: SLOT.caliper };
export const PANELS = ['', 'hood', 'trunk', 'bumperF', 'bumperR', 'doorL', 'doorR', 'fenderL', 'fenderR', 'mirrorL', 'mirrorR', 'wing', 'skirtL', 'skirtR', 'roof'] as const;

/** Growing vertex buffers; used by the model converter, the rim and the body-kit generators. */
export class Shell {
  p: number[] = []; n: number[] = []; d: number[] = []; t: number[] = []; i: number[] = []; slot = 0; panel = 0; ao = 1;
  get count(): number { return this.p.length / 3; }
  v(x: number, y: number, z: number, nx: number, ny: number, nz: number, u = 0, w = 0): number { const l = Math.hypot(nx, ny, nz) || 1; this.p.push(x, y, z); this.n.push((nx / l) * 127, (ny / l) * 127, (nz / l) * 127, 0); this.d.push(this.slot, this.panel, this.ao * 255, 0); this.t.push(u, w); return this.count - 1; }
  tri(a: number, b: number, c: number): void { this.i.push(a, b, c); }
  /** Flat quad, corners counter-clockwise seen from outside. */
  quad(a: number[], b: number[], c: number[], e: number[]): void {
    const ux = b[0]! - a[0]!, uy = b[1]! - a[1]!, uz = b[2]! - a[2]!, vx = e[0]! - a[0]!, vy = e[1]! - a[1]!, vz = e[2]! - a[2]!, nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const i = this.v(a[0]!, a[1]!, a[2]!, nx, ny, nz); this.v(b[0]!, b[1]!, b[2]!, nx, ny, nz); this.v(c[0]!, c[1]!, c[2]!, nx, ny, nz); this.v(e[0]!, e[1]!, e[2]!, nx, ny, nz); this.i.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }
  /** Loft through rings of equal length (each ring counter-clockwise when looking against the direction of travel); smooth or faceted. */
  loft(rings: number[][][], closed = true, caps = true): void {
    const m = rings[0]!.length; for (let r = 0; r < rings.length - 1; r++) for (let k = 0; k < (closed ? m : m - 1); k++) { const a = rings[r]!, b = rings[r + 1]!, q = (k + 1) % m; this.quad(a[k]!, a[q]!, b[q]!, b[k]!); }
    if (caps) { const f = rings[0]!, l = rings[rings.length - 1]!; for (let k = 1; k < m - 1; k++) { this.quad(f[0]!, f[k + 1]!, f[k]!, f[k]!); this.quad(l[0]!, l[k]!, l[k + 1]!, l[k + 1]!); } }
  }
  /** Averages normals of coincident corners from vertex `from` on, unless they meet at more than the given angle. */
  smooth(from = 0, angle = 40): void {
    const lim = Math.cos((angle * Math.PI) / 180), map = new Map<string, number[]>(), N = this.n.slice(from * 4); for (let i = from; i < this.count; i++) { const k = `${Math.round(this.p[i * 3]! * 2000)},${Math.round(this.p[i * 3 + 1]! * 2000)},${Math.round(this.p[i * 3 + 2]! * 2000)},${this.d[i * 4]}`; let l = map.get(k); if (!l) map.set(k, (l = [])); l.push(i); }
    for (const l of map.values()) for (const i of l) { let x = 0, y = 0, z = 0; const o = (i - from) * 4; for (const j of l) { const q = (j - from) * 4; if ((N[o]! * N[q]! + N[o + 1]! * N[q + 1]! + N[o + 2]! * N[q + 2]!) / 16129 > lim) { x += N[q]!; y += N[q + 1]!; z += N[q + 2]!; } } const m = Math.hypot(x, y, z) || 1; this.n[i * 4] = (x / m) * 127; this.n[i * 4 + 1] = (y / m) * 127; this.n[i * 4 + 2] = (z / m) * 127; }
  }
  box(cx: number, cy: number, cz: number, hx: number, hy: number, hz: number): void { const r = (z: number): number[][] => [[cx - hx, cy - hy, z], [cx + hx, cy - hy, z], [cx + hx, cy + hy, z], [cx - hx, cy + hy, z]]; this.loft([r(cz - hz), r(cz + hz)]); }
  build(): BufferGeometry {
    const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(new Float32Array(this.p), 3)); g.setAttribute('nrm', new BufferAttribute(new Int8Array(this.n), 4, true)); g.setAttribute('dat', new BufferAttribute(new Uint8Array(this.d), 4)); g.setAttribute('uv', new BufferAttribute(new Float32Array(this.t), 2));
    g.setIndex(new BufferAttribute(this.count > 65535 ? new Uint32Array(this.i) : new Uint16Array(this.i), 1)); g.computeBoundingSphere(); return g;
  }
}
const _p = new Vector3(), _n = new Vector3();
function take(s: Shell, m: Mesh, slot: number, panel: number): void {
  const g = m.geometry, P = g.getAttribute('position'), N = g.getAttribute('normal'), C = g.getAttribute('color'), U = g.getAttribute('uv'), I = g.getIndex(), base = s.count; m.updateWorldMatrix(true, false); s.slot = slot; s.panel = panel;
  for (let i = 0; i < P.count; i++) { _p.fromBufferAttribute(P as BufferAttribute, i).applyMatrix4(m.matrixWorld); _n.fromBufferAttribute(N as BufferAttribute, i).transformDirection(m.matrixWorld); s.ao = C ? C.getX(i) : 1; s.v(_p.x, _p.y, _p.z, _n.x, _n.y, _n.z, U ? U.getX(i) : 0, U ? U.getY(i) : 0); }
  s.ao = 1; if (I) for (let i = 0; i < I.count; i++) s.i.push(base + I.getX(i)); else for (let i = 0; i < P.count; i++) s.i.push(base + i);
}
export interface CarGeometry { body: BufferGeometry; glass: BufferGeometry | null; wheel: BufferGeometry }
export function convert(root: Object3D, lod: 0 | 1 | 2): CarGeometry {
  const src = root.getObjectByName(`LOD${lod}`) ?? root, body = new Shell(), glass = new Shell(), wheel = new Shell();
  src.traverse((o) => {
    const m = o as Mesh; if (!m.isMesh) return; const slot = String(m.userData.slot ?? m.name.split('@')[0]), panel = Math.max(0, PANELS.indexOf((m.userData.panel ?? '') as any));
    if (slot in WHEEL) take(wheel, m, WHEEL[slot]!, 0); else if (slot === 'glass' || slot === 'lens') take(glass, m, SLOT[slot], panel); else take(body, m, (SLOT as any)[slot] ?? SLOT.trim, panel);
  });
  return { body: body.build(), glass: glass.count ? glass.build() : null, wheel: wheel.build() };
}
