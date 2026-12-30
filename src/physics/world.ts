// System 'physics': steps the cars and loose bodies, collides them with the static world (Obstacles) and with each other.
// Collisions are solved in the horizontal plane (oriented rectangles) with the impulse applied at the real contact height, which is what makes cars spin and roll.
import { Vector3 } from 'three';
import type { Game, GameSystem } from '../core/contracts/game.ts';
import type { ImpactInfo } from '../core/contracts/vehicle.ts';
import type { GroundSampler } from '../core/contracts/world.ts';
import type { Obstacles, Solid } from '../world/core/obstacles.ts';
import { RigidBox } from './body.ts';
import type { CarSim } from './car.ts';

type Against = ImpactInfo['against'];
/** Traffic cars, wrecks, big debris. kin = moved by its owner until somebody hits it. The origin is the centre of mass, the box stands on the ground. */
export class LooseBody extends RigidBox {
  kin = true; kind: Against = 'traffic'; still = 0; age = 0; friction = 0.55; touching = 0;
  /** Called when something hits it hard enough; a kinematic body has just become dynamic when woke is true. */
  onHit: ((info: ImpactInfo, by: RigidBox, woke: boolean) => void) | null = null;
}
export interface CarBody { sim: CarSim; id: number; kind: 'player' | 'rival' | 'police'; heft: number; last: number; lastDv: number; onImpact: ((i: ImpactInfo) => void) | null }
export const newInfo = (): ImpactInfo => ({ point: new Vector3(), normal: new Vector3(), local: new Vector3(), localDir: new Vector3(), impulse: 0, dv: 0, speed: 0, slide: 0, against: 'world', otherId: -1 });

const near: Solid[] = [];
export class PhysicsWorld implements GameSystem {
  readonly name = 'physics'; readonly cars: CarBody[] = []; readonly loose: LooseBody[] = []; time = 0;
  /** Lamp posts and signals break off above this closing speed (m/s). */
  breakSpeed = 5; onBreak: ((s: Solid, vx: number, vz: number, speed: number) => void) | null = null;
  private game!: Game; private readonly info = newInfo(); private readonly other = newInfo(); private readonly best = newInfo(); private bestDv = 0;
  // result of the last rectangle test
  private nx = 0; private nz = 0; private depth = 0; private px = 0; private pz = 0;
  private readonly scrape = { id: 0, point: new Vector3(), normal: new Vector3(), speed: 0, against: 'world' as Against }; private readonly ev = { id: 0, info: this.info };
  private readonly prop = { type: '', pos: new Vector3(), speed: 0, mass: 0 };

  init(game: Game): void { this.game = game; }
  addCar(c: CarBody): void { this.cars.push(c); }
  removeCar(sim: CarSim): void { const i = this.cars.findIndex((c) => c.sim === sim); if (i >= 0) this.cars.splice(i, 1); }
  addLoose(b: LooseBody): void { this.loose.push(b); }
  removeLoose(b: LooseBody): void { const i = this.loose.indexOf(b); if (i >= 0) { this.loose[i] = this.loose[this.loose.length - 1]!; this.loose.pop(); } }
  private get ground(): GroundSampler | null { return this.game.world?.ground ?? null; }
  private get solids(): Obstacles | undefined { return (this.game.world as any)?.solids; }

  step(dt: number): void {
    const g = this.ground; if (!g) return; this.time += dt; const cars = this.cars, loose = this.loose, S = this.solids;
    for (const c of cars) {
      const b = c.sim; b.step(dt, g); this.bestDv = 0; if (b.gj > 0) { const dv = b.gj * b.im; if (dv > 0.5) this.note(c, b.gx, b.gy, b.gz, b.plane.nx, b.plane.ny, b.plane.nz, b.gj, dv, b.gs, 'ground', -1); }
      if (S) this.statics(b, S, c); this.flush(c);
    }
    for (const b of loose) {
      if (b.kin) continue; b.age += dt; if (b.asleep) continue; b.sampleGround(g, 2); b.touching = b.corners(b.friction, 0.25, dt);
      const v2 = b.v.lengthSq() + b.w.lengthSq(); if (b.touching >= 3) { const k = Math.max(0, 1 - dt * 0.7); b.v.x *= k; b.v.z *= k; b.w.multiplyScalar(k); } if (v2 < 0.12 && b.touching >= 3) { if ((b.still += dt) > 0.6) { b.asleep = true; b.v.set(0, 0, 0); b.w.set(0, 0, 0); continue; } } else b.still = 0;
      b.integrate(dt); if (S && b.v.lengthSq() > 1) this.statics(b, S, null);
    }
    for (let i = 0; i < cars.length; i++) {
      const A = cars[i]!, a = A.sim; for (let j = i + 1; j < cars.length; j++) this.pair(a, cars[j]!.sim, A, cars[j]!, null);
      for (const b of loose) this.pair(a, b, A, null, b);
    }
    for (let i = 0; i < loose.length; i++) { const a = loose[i]!; if (a.kin || a.asleep) continue; for (let j = 0; j < loose.length; j++) { const b = loose[j]!; if (i === j || (!b.kin && !b.asleep && j < i)) continue; this.pair(a, b, null, null, b, a); } }
    for (const c of cars) { this.flush(c); c.sim.finish(dt); }
  }

  /* ---------------------------------------------- contacts ---------------------------------------------- */
  private fill(o: ImpactInfo, b: RigidBox, x: number, y: number, z: number, nx: number, ny: number, nz: number, j: number, slide: number, speed: number, against: Against, id: number): void {
    o.point.set(x, y, z); o.normal.set(nx, ny, nz); const rx = x - b.p.x, ry = y - b.p.y, rz = z - b.p.z; o.local.set(rx * b.lx + ry * b.ly + rz * b.lz, rx * b.ux + ry * b.uy + rz * b.uz, rx * b.fx + ry * b.fy + rz * b.fz); o.localDir.set(nx * b.lx + ny * b.ly + nz * b.lz, nx * b.ux + ny * b.uy + nz * b.uz, nx * b.fx + ny * b.fy + nz * b.fz);
    o.impulse = j; o.dv = j * b.im; o.slide = slide; o.speed = speed; o.against = against; o.otherId = id;
  }
  private note(c: CarBody, x: number, y: number, z: number, nx: number, ny: number, nz: number, j: number, speed: number, slide: number, against: Against, id: number): void {
    const dv = j * c.sim.im; if (dv > this.bestDv) { this.bestDv = dv; this.fill(this.best, c.sim, x, y, z, nx, ny, nz, j, slide, speed, against, id); this.toOrigin(c, this.best); }
    if (slide > 2.5 && against !== 'ground') { const s = this.scrape; s.id = c.id; s.point.set(x, y, z); s.normal.set(nx, ny, nz); s.speed = slide; s.against = against; this.game.events.emit('scrape', s); }
  }
  /** local points are relative to the car origin (ground level), like the model */
  private toOrigin(c: CarBody, o: ImpactInfo): void { const P = c.sim.params; o.local.y += P.cgHeight; o.local.z += (P.weightF - 0.5) * P.wheelbase; }
  private flush(c: CarBody): void {
    const dv = this.bestDv; this.bestDv = 0; if (dv < 0.3) return; if (this.time - c.last < 0.09 && dv < c.lastDv * 1.4) return; c.last = this.time; c.lastDv = dv; const I = this.info, b = this.best;
    I.point.copy(b.point); I.normal.copy(b.normal); I.local.copy(b.local); I.localDir.copy(b.localDir); I.impulse = b.impulse; I.dv = b.dv; I.speed = b.speed; I.slide = b.slide; I.against = b.against; I.otherId = b.otherId; c.onImpact?.(I); this.ev.id = c.id; this.game.events.emit('impact', this.ev);
  }

  private statics(b: RigidBox, S: Obstacles, c: CarBody | null): void {
    const r = Math.hypot(b.hx, b.hz) + 0.6, n = S.near(b.p.x, b.p.z, r, near), low = b.p.y - Math.max(0.35, b.hy * 0.7), high = b.p.y + b.hy + 0.2;
    for (let i = 0; i < n; i++) {
      const s = near[i]!; if (s.down || s.y0 > high || s.y1 < low) continue; const cy = Math.max(b.p.y - 0.22, Math.min(b.p.y + 0.2, (Math.max(s.y0, low) + Math.min(s.y1, high)) / 2));
      if (s.kind === 0 || s.kind === 5) { if (this.rects(b, s.x, s.z, Math.sin(s.yaw), Math.cos(s.yaw), s.a, s.b)) this.solve(b, c, this.px, cy, this.pz, this.nx, this.nz, this.depth, 'world', 0.3); }
      else if (s.kind === 1) this.wall(b, s, c, cy);
      else if (this.disc(b, s.x, s.z, s.a)) {
        const vn = -(b.velX(cy, this.pz) * this.nx + b.velZ(this.px, cy) * this.nz);
        if (s.kind !== 2 && vn > this.breakSpeed) {
          s.down = true; const j = Math.min(vn, 2.2) * Math.min(b.mass, 1800) * 0.55; b.impulse(this.px, cy, this.pz, this.nx * j, 0, this.nz * j); const p = this.prop; p.type = s.kind === 3 ? 'lamp' : 'signal'; p.pos.set(s.x, s.y0 + 0.5, s.z); p.speed = vn; p.mass = 120; this.onBreak?.(s, b.v.x, b.v.z, vn); if (c) { this.note(c, this.px, cy, this.pz, this.nx, 0, this.nz, j, vn, 0, 'prop', s.id); this.game.events.emit('propHit', p); } continue;
        }
        this.solve(b, c, this.px, cy, this.pz, this.nx, this.nz, this.depth, 'world', 0.35);
      }
    }
  }
  private wall(b: RigidBox, s: Solid, c: CarBody | null, cy: number): void {
    const dx = s.a - s.x, dz = s.b - s.z, L = Math.hypot(dx, dz) || 1, ex = dx / L, ez = dz / L; const side = (b.p.x - s.x) * s.nx + (b.p.z - s.z) * s.nz; if (side < -0.4 || side > 6) return;
    const cx = b.p.x + b.fx * b.cz, cz = b.p.z + b.fz * b.cz, wide = b.hx * Math.hypot(b.lx, b.lz) + b.hy * Math.hypot(b.ux, b.uz) * 0.6, k = Math.hypot(b.lx, b.lz) || 1, lx = b.lx / k, lz = b.lz / k;
    for (let i = 0; i < 4; i++) {
      const q = i & 1 ? wide : -wide, h = i & 2 ? b.hz : -b.hz, x = cx + lx * q + b.fx * h, z = cz + lz * q + b.fz * h, d = (x - s.x) * s.nx + (z - s.z) * s.nz; if (d >= 0 || d < -2.4) continue; const t = (x - s.x) * ex + (z - s.z) * ez; if (t < 0 || t >= L) continue;
      this.solve(b, c, x, cy, z, s.nx, s.nz, -d, 'barrier', 0.12);
    }
  }
  /** Impulse against something immovable. */
  private solve(b: RigidBox, c: CarBody | null, x: number, y: number, z: number, nx: number, nz: number, depth: number, against: Against, mu: number): void {
    b.p.x += nx * depth * 0.8; b.p.z += nz * depth * 0.8; const vx = b.velX(y, z), vy = b.velY(x, z), vz = b.velZ(x, y), vn = vx * nx + vz * nz; if (vn >= 0) return;
    const j = (-(1 + (vn < -2 ? 0.22 : 0)) * vn) / b.invMassAt(x, y, z, nx, 0, nz); const tx = vx - vn * nx, tz = vz - vn * nz, tl = Math.hypot(tx, vy * 0.5, tz); let jt = 0; if (tl > 0.05) jt = Math.min(mu * j, (tl / b.invMassAt(x, y, z, tx / tl, 0, tz / tl)) * 0.8);
    const i = tl > 0.05 ? jt / tl : 0; b.impulse(x, y, z, nx * j - tx * i, -vy * 0.5 * i, nz * j - tz * i); if (c) this.note(c, x, y, z, nx, 0, nz, j, -vn, tl, against, -1);
  }

  /** b against an oriented rectangle (forward fx,fz). Fills nx,nz (towards b), depth and the contact point. */
  private rects(b: RigidBox, ox: number, oz: number, ofx: number, ofz: number, ohx: number, ohz: number): boolean {
    const kf = Math.hypot(b.fx, b.fz), flat = kf > 0.35, bfx = flat ? b.fx / kf : 0, bfz = flat ? b.fz / kf : 1, blx = bfz, blz = -bfx, roll = Math.abs(b.uy), hx = b.hx * roll + b.hy * (1 - roll), hz = b.hz * Math.max(0.35, kf), cx = b.p.x + bfx * b.cz, cz = b.p.z + bfz * b.cz, dx = cx - ox, dz = cz - oz, olx = ofz, olz = -ofx; let best = 1e9, nx = 0, nz = 0, mine = false;
    const a = Math.abs(bfx * ofx + bfz * ofz), s = Math.abs(bfx * olx + bfz * olz);
    let d = dx * ofx + dz * ofz, o = ohz + hz * a + hx * s - Math.abs(d); if (o <= 0) return false; best = o; nx = d < 0 ? -ofx : ofx; nz = d < 0 ? -ofz : ofz;
    d = dx * olx + dz * olz; o = ohx + hz * s + hx * a - Math.abs(d); if (o <= 0) return false; if (o < best) { best = o; nx = d < 0 ? -olx : olx; nz = d < 0 ? -olz : olz; }
    d = dx * bfx + dz * bfz; o = hz + ohz * a + ohx * s - Math.abs(d); if (o <= 0) return false; if (o < best - 0.02) { best = o; mine = true; nx = d < 0 ? -bfx : bfx; nz = d < 0 ? -bfz : bfz; }
    d = dx * blx + dz * blz; o = hx + ohz * s + ohx * a - Math.abs(d); if (o <= 0) return false; if (o < best - 0.02) { best = o; mine = true; nx = d < 0 ? -blx : blx; nz = d < 0 ? -blz : blz; }
    // contact point: average of the deepest corners of the rectangle that pokes into the other one
    let sx = 0, sz = 0, n = 0, m = 1e9; for (let pass = 0; pass < 2; pass++) for (let i = 0; i < 4; i++) {
      const u = i & 1 ? 1 : -1, w = i & 2 ? 1 : -1, x = mine ? ox + olx * ohx * u + ofx * ohz * w : cx + blx * hx * u + bfx * hz * w, z = mine ? oz + olz * ohx * u + ofz * ohz * w : cz + blz * hx * u + bfz * hz * w, q = (x * nx + z * nz) * (mine ? -1 : 1); if (!pass) m = Math.min(m, q); else if (q < m + 0.06) { sx += x; sz += z; n++; } }
    // keep the point within reach of the smaller side
    this.px = sx / n; this.pz = sz / n; const lim = hz + 0.1, tx = -nz, tz = nx, off = (this.px - cx) * tx + (this.pz - cz) * tz; if (Math.abs(off) > lim) { const k = off - Math.sign(off) * lim; this.px -= tx * k; this.pz -= tz * k; } this.nx = nx; this.nz = nz; this.depth = best; return true;
  }
  private disc(b: RigidBox, x: number, z: number, r: number): boolean {
    const k = Math.hypot(b.fx, b.fz) || 1, fx = b.fx / k, fz = b.fz / k, lx = fz, lz = -fx, dx = x - b.p.x - fx * b.cz, dz = z - b.p.z - fz * b.cz, a = dx * lx + dz * lz, c = dx * fx + dz * fz, qa = Math.max(-b.hx, Math.min(b.hx, a)), qc = Math.max(-b.hz, Math.min(b.hz, c)); let ea = a - qa, ec = c - qc; const d = Math.hypot(ea, ec); if (d >= r) return false;
    if (d > 1e-4) { ea /= -d; ec /= -d; this.depth = r - d; } else { const pa = b.hx - Math.abs(a), pc = b.hz - Math.abs(c); if (pa < pc) { ea = a > 0 ? -1 : 1; ec = 0; this.depth = pa + r; } else { ea = 0; ec = c > 0 ? -1 : 1; this.depth = pc + r; } }
    this.nx = lx * ea + fx * ec; this.nz = lz * ea + fz * ec; this.px = x; this.pz = z; return true;
  }

  private pair(a: RigidBox, b: RigidBox, A: CarBody | null, B: CarBody | null, L: LooseBody | null, La: LooseBody | null = null): void {
    const dx = a.p.x - b.p.x, dz = a.p.z - b.p.z, r = a.hz + b.hz + 1; if (dx * dx + dz * dz > r * r || Math.abs(a.p.y - b.p.y) > a.hy + b.hy) return;
    const k = Math.hypot(b.fx, b.fz) || 1, fx = b.fx / k, fz = b.fz / k, roll = Math.abs(b.uy); if (!this.rects(a, b.p.x + fx * b.cz, b.p.z + fz * b.cz, fx, fz, b.hx * roll + b.hy * (1 - roll), b.hz * Math.max(0.35, k))) return;
    const nx = this.nx, nz = this.nz, x = this.px, z = this.pz, y = Math.min(a.p.y, b.p.y) * 0.6 + Math.max(a.p.y, b.p.y) * 0.4; const rvx = a.velX(y, z) - b.velX(y, z), rvy = a.velY(x, z) - b.velY(x, z), rvz = a.velZ(x, y) - b.velZ(x, y), vn = rvx * nx + rvz * nz;
    let woke = false; if (L && (L.kin || L.asleep)) { if (vn > -0.35 && this.depth < 0.12) return; woke = L.kin; L.kin = false; L.asleep = false; L.still = 0; L.age = 0; }
    const ha = A?.heft ?? 1, hb = B?.heft ?? 1, ia = 1 / ha, ib = 1 / hb, wa = (a.im * ia) / (a.im * ia + b.im * ib), d = Math.max(0, this.depth - 0.01) * 0.6; a.p.x += nx * d * wa; a.p.z += nz * d * wa; b.p.x -= nx * d * (1 - wa); b.p.z -= nz * d * (1 - wa); if (vn >= 0 && !woke) return;
    const im = a.invMassAt(x, y, z, nx, 0, nz) * ia + b.invMassAt(x, y, z, nx, 0, nz) * ib, j = Math.max(0, (-(1 + (vn < -3 ? 0.2 : 0)) * vn) / im), tx = rvx - vn * nx, tz = rvz - vn * nz, tl = Math.hypot(tx, tz), jt = tl > 0.05 ? Math.min(0.28 * j, (tl / im) * 0.7) / tl : 0; const jx = nx * j - tx * jt, jz = nz * j - tz * jt, up = vn < -9 ? Math.min(0.34, (-vn - 9) * 0.014) * j : 0;
    a.impulse(x, y, z, jx * ia, up * 0.12 * ia, jz * ia); b.impulse(x, y - (L ? Math.min(0.35, b.hy * 0.45) : 0), z, -jx * ib, up * ib, -jz * ib); a.asleep = b.asleep = false;
    if (A) this.pairNote(A, x, y, z, nx, nz, j * ia, -vn, tl, L ? L.kind : B!.kind === 'player' ? 'rival' : (B!.kind as Against), L ? L.id : B!.id);
    if (B) this.pairNote(B, x, y, z, -nx, -nz, j * ib, -vn, tl, A ? (A.kind === 'player' ? 'rival' : (A.kind as Against)) : 'traffic', A ? A.id : -1);
    if (L?.onHit && (woke || j * b.im > 0.8)) { this.fill(this.other, b, x, y, z, -nx, 0, -nz, j, tl, -vn, A ? 'rival' : 'traffic', A ? A.id : (La?.id ?? -1)); L.onHit(this.other, a, woke); }
    if (La?.onHit && j * a.im > 0.8) { this.fill(this.other, a, x, y, z, nx, 0, nz, j, tl, -vn, 'traffic', L?.id ?? -1); La.onHit(this.other, b, false); }
  }
  private pairNote(c: CarBody, x: number, y: number, z: number, nx: number, nz: number, j: number, speed: number, slide: number, against: Against, id: number): void {
    this.bestDv = 0; this.note(c, x, y, z, nx, 0, nz, j, speed, slide, against, id); this.flush(c); this.bestDv = 0;
  }
}
