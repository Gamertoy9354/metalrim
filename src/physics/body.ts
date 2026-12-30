// Rigid box: pose, velocity, impulses, contact of its eight corners with the ground. Cars add suspension and tyres (car.ts); wrecks and debris use it as it is.
// p is the centre of mass. Local axes: +X left, +Y up, +Z forward.
import { Quaternion, Vector3 } from 'three';
import type { GroundHit, GroundSampler } from '../core/contracts/world.ts';

export const G = 9.81;
export class RigidBox {
  readonly p = new Vector3(); readonly q = new Quaternion(); readonly v = new Vector3(); readonly w = new Vector3();
  mass = 1000; im = 1e-3; ix = 1; iy = 1; iz = 1;                      // inertia about the local axes
  hx = 0.9; hy = 0.55; hz = 2.2; cx = 0; cy = 0; cz = 0;               // box half size and centre relative to the centre of mass
  // rotation matrix, columns = left, up, forward
  lx = 1; ly = 0; lz = 0; ux = 0; uy = 1; uz = 0; fx = 0; fy = 0; fz = 1;
  Fx = 0; Fy = 0; Fz = 0; Tx = 0; Ty = 0; Tz = 0;
  /** Ground plane below the centre, refreshed by ground contact code. */
  readonly plane: GroundHit = { hit: false, y: 0, nx: 0, ny: 1, nz: 0, surface: 0 };
  /** Hardest ground contact of this step: impulse and point (world). */
  gj = 0; gx = 0; gy = 0; gz = 0; gs = 0;
  id = -1; group = 0; asleep = false;
  kx = 0; ky = 0; kz = 0;                                              // scratch for angular maths

  setMass(m: number, hx: number, hy: number, hz: number): void { this.mass = m; this.im = 1 / m; this.hx = hx; this.hy = hy; this.hz = hz; const k = m / 3; this.ix = k * (hy * hy + hz * hz) * 0.8; this.iy = k * (hx * hx + hz * hz) * 0.82; this.iz = k * (hx * hx + hy * hy) * 0.95; }
  axes(): void {
    const { x, y, z, w } = this.q; const xx = x * x, yy = y * y, zz = z * z, xy = x * y, xz = x * z, yz = y * z, wx = w * x, wy = w * y, wz = w * z;
    this.lx = 1 - 2 * (yy + zz); this.ly = 2 * (xy + wz); this.lz = 2 * (xz - wy); this.ux = 2 * (xy - wz); this.uy = 1 - 2 * (xx + zz); this.uz = 2 * (yz + wx); this.fx = 2 * (xz + wy); this.fy = 2 * (yz - wx); this.fz = 1 - 2 * (xx + yy);
  }
  /** k = I^-1 * t (world) */
  angular(tx: number, ty: number, tz: number): void {
    const a = (tx * this.lx + ty * this.ly + tz * this.lz) / this.ix, b = (tx * this.ux + ty * this.uy + tz * this.uz) / this.iy, c = (tx * this.fx + ty * this.fy + tz * this.fz) / this.iz;
    this.kx = a * this.lx + b * this.ux + c * this.fx; this.ky = a * this.ly + b * this.uy + c * this.fy; this.kz = a * this.lz + b * this.uz + c * this.fz;
  }
  impulse(px: number, py: number, pz: number, jx: number, jy: number, jz: number): void {
    const rx = px - this.p.x, ry = py - this.p.y, rz = pz - this.p.z; this.v.x += jx * this.im; this.v.y += jy * this.im; this.v.z += jz * this.im;
    this.angular(ry * jz - rz * jy, rz * jx - rx * jz, rx * jy - ry * jx); this.w.x += this.kx; this.w.y += this.ky; this.w.z += this.kz;
  }
  force(px: number, py: number, pz: number, fx: number, fy: number, fz: number): void {
    const rx = px - this.p.x, ry = py - this.p.y, rz = pz - this.p.z; this.Fx += fx; this.Fy += fy; this.Fz += fz; this.Tx += ry * fz - rz * fy; this.Ty += rz * fx - rx * fz; this.Tz += rx * fy - ry * fx;
  }
  /** 1 / effective mass at a point along a unit direction */
  invMassAt(px: number, py: number, pz: number, nx: number, ny: number, nz: number): number {
    const rx = px - this.p.x, ry = py - this.p.y, rz = pz - this.p.z, cx = ry * nz - rz * ny, cy = rz * nx - rx * nz, cz = rx * ny - ry * nx; this.angular(cx, cy, cz); return this.im + this.kx * cx + this.ky * cy + this.kz * cz;
  }
  velX(py: number, pz: number): number { return this.v.x + this.w.y * (pz - this.p.z) - this.w.z * (py - this.p.y); }
  velY(px: number, pz: number): number { return this.v.y + this.w.z * (px - this.p.x) - this.w.x * (pz - this.p.z); }
  velZ(px: number, py: number): number { return this.v.z + this.w.x * (py - this.p.y) - this.w.y * (px - this.p.x); }

  integrate(dt: number): void {
    const v = this.v, w = this.w, q = this.q; v.x += this.Fx * this.im * dt; v.y += (this.Fy * this.im - G) * dt; v.z += this.Fz * this.im * dt;
    this.angular(this.Tx, this.Ty, this.Tz); w.x += this.kx * dt; w.y += this.ky * dt; w.z += this.kz * dt; const wl = w.length(); if (wl > 14) w.multiplyScalar(14 / wl);
    this.p.x += v.x * dt; this.p.y += v.y * dt; this.p.z += v.z * dt;
    const h = dt * 0.5, x = q.x, y = q.y, z = q.z, s = q.w; q.x += h * (w.x * s + w.y * z - w.z * y); q.y += h * (w.y * s + w.z * x - w.x * z); q.z += h * (w.z * s + w.x * y - w.y * x); q.w -= h * (w.x * x + w.y * y + w.z * z); q.normalize(); this.axes();
    this.Fx = this.Fy = this.Fz = this.Tx = this.Ty = this.Tz = 0;
  }

  /** Corners against the plane under the centre. mu = sliding friction. Returns the number of touching corners. */
  corners(mu: number, bounce: number, dt: number): number {
    const g = this.plane; this.gj = 0; if (!g.hit) return 0; const n = this.p; let touching = 0, push = 0;
    const cx = n.x + this.lx * this.cx + this.ux * this.cy + this.fx * this.cz, cy = n.y + this.ly * this.cx + this.uy * this.cy + this.fy * this.cz, cz = n.z + this.lz * this.cx + this.uz * this.cy + this.fz * this.cz;
    const ox = n.x, oz = n.z;
    for (let i = 0; i < 8; i++) {
      const a = (i & 1 ? 1 : -1) * this.hx * 0.92, b = (i & 2 ? 1 : -1) * this.hy, c = (i & 4 ? 1 : -1) * this.hz * 0.94;
      const x = cx + this.lx * a + this.ux * b + this.fx * c, y = cy + this.ly * a + this.uy * b + this.fy * c, z = cz + this.lz * a + this.uz * b + this.fz * c;
      const d = (x - ox) * g.nx + (y - g.y) * g.ny + (z - oz) * g.nz; if (d > 0) continue; touching++; if (d < push) push = d;
      const vx = this.velX(y, z), vy = this.velY(x, z), vz = this.velZ(x, y), vn = vx * g.nx + vy * g.ny + vz * g.nz; if (vn > 0.02) continue;
      const jn = (-(1 + (vn < -1.5 ? bounce : 0)) * vn) / this.invMassAt(x, y, z, g.nx, g.ny, g.nz) * 0.7;
      let tx = vx - vn * g.nx, ty = vy - vn * g.ny, tz = vz - vn * g.nz; const tl = Math.hypot(tx, ty, tz); let jt = 0;
      if (tl > 0.01) { tx /= tl; ty /= tl; tz /= tl; jt = Math.min(mu * (jn + this.mass * G * dt * 0.12), (tl / this.invMassAt(x, y, z, tx, ty, tz)) * 0.7); }
      this.impulse(x, y, z, g.nx * jn - tx * jt, g.ny * jn - ty * jt, g.nz * jn - tz * jt); if (jn > this.gj) { this.gj = jn; this.gx = x; this.gy = y; this.gz = z; this.gs = tl; }
    }
    if (push < -0.01) { this.p.x -= g.nx * (push + 0.01) * 0.35; this.p.y -= g.ny * (push + 0.01) * 0.35; this.p.z -= g.nz * (push + 0.01) * 0.35; }
    return touching;
  }
  sampleGround(g: GroundSampler, up = 1.5): void { g.sample(this.p.x, this.p.z, this.p.y, this.plane, up); }
}
