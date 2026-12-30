// Drives a car along the roads: title screen, demo mode, tests, police patrols.
import type { Game, VehicleHandle } from '../../core/contracts/game.ts';
import type { DriverInput } from '../../core/contracts/vehicle.ts';
import type { RoadHit } from '../../core/contracts/world.ts';
import type { RoadNetwork } from './network.ts';
import { lanesOf, type Pose, Walker } from './walker.ts';
export class Autopilot {
  /** share of the grip it uses, top speed in m/s */ grip = 0.55; top = 45; readonly walker: Walker; private net: RoadNetwork; private on = false; private lost = 0; private hit: RoadHit = { edge: 0, dist: 0, along: 0, lateral: 0, x: 0, y: 0, z: 0, heading: 0, onRoad: false }; private p: Pose = { x: 0, y: 0, z: 0, fx: 0, fz: 1 }; private q: Pose = { x: 0, y: 0, z: 0, fx: 0, fz: 1 }; private stuck = 0; private back = 0;
  constructor(game: Game) { this.net = game.world!.roads as unknown as RoadNetwork; this.walker = new Walker(this.net); }
  roam(): void { this.on = false; }
  private find(car: VehicleHandle): boolean {
    const s = car.state, h = this.hit; if (!this.net.nearest(s.pos.x, s.pos.z, 60, h, s.pos.y)) return false; const L = lanesOf(this.net.I, h.edge), yaw = Math.atan2(this.net.I.tx[this.net.I.es[h.edge]!]!, this.net.I.tz[this.net.I.es[h.edge]!]!); void yaw; const dir = L.b.length && Math.cos(h.heading - s.yaw) < 0 ? -1 : 1, set = dir > 0 ? L.f : L.b; let b = 0; for (let i = 1; i < set.length; i++) if (Math.abs(set[i]! - h.lateral) < Math.abs(set[b]! - h.lateral)) b = i; this.walker.start(h.edge, dir as 1 | -1, b, h.along); this.on = true; this.lost = 0; return true;
  }
  update(car: VehicleHandle, dt: number, o: DriverInput): void {
    const s = car.state, w = this.walker, p = this.p, q = this.q; if (!this.on && !this.find(car)) { o.throttle = 0; o.brake = 0.4; o.steer = 0; return; } const v = Math.max(0, s.vLong);
    // keep the walker beside the car
    w.pose(0, p); const gap = (s.pos.x - p.x) * p.fx + (s.pos.z - p.z) * p.fz; if (gap > 0 && !w.advance(Math.min(gap, v * dt * 3 + 0.5))) this.on = false; if (Math.hypot(s.pos.x - p.x, s.pos.z - p.z) > 16) { if ((this.lost += dt) > 0.6) this.on = false; } else this.lost = 0;
    w.pose(5 + v * 0.55, q); const dx = q.x - s.pos.x, dz = q.z - s.pos.z, d = Math.hypot(dx, dz) || 1, al = (dx * s.left.x + dz * s.left.z) / d, fr = (dx * s.fwd.x + dz * s.fwd.z) / d, want = Math.atan2(2 * al * car.params.wheelbase, d) * 1.15; const lim = car.params.steer.lock * 0.5 + 0.02; o.steer = Math.max(-1, Math.min(1, -want / Math.min(lim, 0.1 + 9 / Math.max(9, v * v * 0.12)))); if (fr < 0) o.steer = -Math.sign(al || 1);
    const g = 9.81 * car.params.tyre.mu * this.grip, safe = Math.min(this.top, w.limit * 1.25, w.safeSpeed(12 + v * 2.4, g, g * 0.8, p, q)), e = safe - v; o.throttle = Math.max(0, Math.min(1, e * 0.35)); o.brake = e < -1 ? Math.min(1, -e * 0.16) : 0; o.handbrake = 0;
    if (s.speed < 1 && o.throttle > 0.2) { if ((this.stuck += dt) > 1.6) { this.back = 1.4; this.stuck = 0; } } else this.stuck = 0; if (this.back > 0) { this.back -= dt; o.throttle = 0; o.brake = 1; o.steer *= -1; if (this.back <= 0) this.on = false; }
  }
}
