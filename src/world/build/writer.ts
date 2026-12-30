// Growable vertex writer for the shared 32-byte format: pos f32x3 · normal i8x4 (w = sub-chunk id for far tiles) · uv f32x2 · colour u8x4 (a = AO) · data u8x4.
export interface MeshOut { pos: Float32Array; uv: Float32Array; nrm: Uint8Array; col: Uint8Array; dat: Uint8Array; idx: Uint16Array | Uint32Array; nv: number; ni: number; min: number[]; max: number[] }
export class Mesh {
  nv = 0; ni = 0; private cap = 2048; private icap = 6144; private buf = new ArrayBuffer(2048 * 32); private f = new Float32Array(this.buf); private i8 = new Int8Array(this.buf); private u8 = new Uint8Array(this.buf); private ib = new Uint32Array(6144);
  private c = [255, 255, 255, 255]; private d = [0, 0, 0, 0]; sub = 0; ox = 0; oz = 0; min = [1e9, 1e9, 1e9]; max = [-1e9, -1e9, -1e9];
  tint(r: number, g: number, b: number, ao = 1): this { const c = this.c; c[0] = r * 255; c[1] = g * 255; c[2] = b * 255; c[3] = ao * 255; for (let i = 0; i < 4; i++) c[i] = c[i] < 0 ? 0 : c[i] > 255 ? 255 : c[i]; return this; }
  hex(h: number, k = 1, ao = 1): this { return this.tint((((h >> 16) & 255) / 255) * k, (((h >> 8) & 255) / 255) * k, ((h & 255) / 255) * k, ao); }
  ao(a: number): this { this.c[3] = a * 255; return this; }
  data(a: number, b = 0, c = 0, d = 0): this { this.d[0] = a; this.d[1] = b; this.d[2] = c; this.d[3] = d; return this; }
  v(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, w: number): number {
    if (this.nv === this.cap) { this.cap *= 2; const n = new ArrayBuffer(this.cap * 32); new Uint8Array(n).set(this.u8); this.buf = n; this.f = new Float32Array(n); this.i8 = new Int8Array(n); this.u8 = new Uint8Array(n); }
    const i = this.nv++, o = i * 8, b = i * 32; x -= this.ox; z -= this.oz; const f = this.f; f[o] = x; f[o + 1] = y; f[o + 2] = z; f[o + 4] = u; f[o + 5] = w; const n = this.i8; n[b + 12] = nx * 127; n[b + 13] = ny * 127; n[b + 14] = nz * 127; n[b + 15] = this.sub;
    const q = this.u8, c = this.c, d = this.d; q[b + 24] = c[0]; q[b + 25] = c[1]; q[b + 26] = c[2]; q[b + 27] = c[3]; q[b + 28] = d[0]; q[b + 29] = d[1]; q[b + 30] = d[2]; q[b + 31] = d[3];
    const m = this.min, M = this.max; if (x < m[0]) m[0] = x; if (y < m[1]) m[1] = y; if (z < m[2]) m[2] = z; if (x > M[0]) M[0] = x; if (y > M[1]) M[1] = y; if (z > M[2]) M[2] = z; return i;
  }
  tri(a: number, b: number, c: number): void { if (this.ni + 3 > this.icap) { this.icap *= 2; const n = new Uint32Array(this.icap); n.set(this.ib); this.ib = n; } this.ib[this.ni++] = a; this.ib[this.ni++] = b; this.ib[this.ni++] = c; }
  quad(a: number, b: number, c: number, d: number): void { this.tri(a, b, c); this.tri(a, c, d); }
  /** Flat quad from four corners (counter-clockwise seen from the front). uv: (0,0) (u,0) (u,v) (0,v) + offsets. */
  face(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, dx: number, dy: number, dz: number, u0 = 0, v0 = 0, u1 = 1, v1 = 1): void {
    const e = bx - ax, g = by - ay, h = bz - az, p = dx - ax, q = dy - ay, r = dz - az; let nx = g * r - h * q, ny = h * p - e * r, nz = e * q - g * p; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    this.quad(this.v(ax, ay, az, nx, ny, nz, u0, v0), this.v(bx, by, bz, nx, ny, nz, u1, v0), this.v(cx, cy, cz, nx, ny, nz, u1, v1), this.v(dx, dy, dz, nx, ny, nz, u0, v1));
  }
  /** Box standing at y, centre (x,z), turned by yaw. sides: bit 0 top, 1 bottom, 2 walls. */
  box(x: number, y: number, z: number, yaw: number, w: number, h: number, d: number, faces = 5): void {
    const c = Math.cos(yaw), s = Math.sin(yaw), a = w / 2, b = d / 2, X = (u: number, v: number): number => x + u * c + v * s, Z = (u: number, v: number): number => z - u * s + v * c, t = y + h;
    if (faces & 4) { const q: [number, number, number, number][] = [[-a, b, a, b], [a, b, a, -b], [a, -b, -a, -b], [-a, -b, -a, b]]; for (let i = 0; i < 4; i++) { const [p0, p1, p2, p3] = q[i], L = i & 1 ? d : w; this.face(X(p0, p1), y, Z(p0, p1), X(p2, p3), y, Z(p2, p3), X(p2, p3), t, Z(p2, p3), X(p0, p1), t, Z(p0, p1), 0, 0, L, h); } }
    if (faces & 1) this.face(X(-a, b), t, Z(-a, b), X(a, b), t, Z(a, b), X(a, -b), t, Z(a, -b), X(-a, -b), t, Z(-a, -b), 0, 0, w, d);
    if (faces & 2) this.face(X(-a, -b), y, Z(-a, -b), X(a, -b), y, Z(a, -b), X(a, b), y, Z(a, b), X(-a, b), y, Z(-a, b), 0, 0, w, d);
  }
  /** Tube between two points. */
  tube(ax: number, ay: number, az: number, bx: number, by: number, bz: number, r0: number, r1: number, n = 6): void {
    let dx = bx - ax, dy = by - ay, dz = bz - az; const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l; let ux = Math.abs(dy) > 0.9 ? 1 : 0, uy = ux ? 0 : 1, uz = 0; let px = uy * dz - uz * dy, py = uz * dx - ux * dz, pz = ux * dy - uy * dx; const m = Math.hypot(px, py, pz); px /= m; py /= m; pz /= m; const qx = dy * pz - dz * py, qy = dz * px - dx * pz, qz = dx * py - dy * px; let p0 = -1, p1 = -1;
    for (let i = 0; i <= n; i++) { const a = (i / n) * 6.28318, c = Math.cos(a), s = Math.sin(a), nx = px * c + qx * s, ny = py * c + qy * s, nz = pz * c + qz * s, a0 = this.v(ax + nx * r0, ay + ny * r0, az + nz * r0, nx, ny, nz, i / n, 0), a1 = this.v(bx + nx * r1, by + ny * r1, bz + nz * r1, nx, ny, nz, i / n, l); if (i) this.quad(p0, a0, a1, p1); p0 = a0; p1 = a1; }
  }
  out(): MeshOut | null {
    if (!this.ni) return null; const n = this.nv, pos = new Float32Array(n * 3), uv = new Float32Array(n * 2), nrm = new Uint8Array(n * 4), col = new Uint8Array(n * 4), dat = new Uint8Array(n * 4), f = this.f, w = new Uint32Array(this.buf), N = new Uint32Array(nrm.buffer), C = new Uint32Array(col.buffer), D = new Uint32Array(dat.buffer);
    for (let i = 0, o = 0; i < n; i++, o += 8) { pos[i * 3] = f[o]; pos[i * 3 + 1] = f[o + 1]; pos[i * 3 + 2] = f[o + 2]; N[i] = w[o + 3]; uv[i * 2] = f[o + 4]; uv[i * 2 + 1] = f[o + 5]; C[i] = w[o + 6]; D[i] = w[o + 7]; }
    return { pos, uv, nrm, col, dat, idx: n < 65536 ? Uint16Array.from(this.ib.subarray(0, this.ni)) : this.ib.slice(0, this.ni), nv: n, ni: this.ni, min: this.min, max: this.max };
  }
}
