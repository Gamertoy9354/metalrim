// The car simulation. Rigid body on four sprung wheels, combined-slip tyres, engine + clutch + gearbox + limited-slip differentials, driver aids.
// The wheel spin is solved implicitly together with the engine inertia, so launches, lock-ups, burnouts and clutch kicks stay stable at 240 Hz.
// Runs without three.js objects from the outside and without the browser: tools/physics/bench.mjs tests it in Node.
import { Quaternion, Vector3 } from 'three';
import type { AssistSettings, DriverInput, VehicleParams, VehicleState, WheelState } from '../core/contracts/vehicle.ts';
import type { GroundHit, GroundSampler } from '../core/contracts/world.ts';
import { SURFACES } from '../core/surfaces.ts';
import { G, RigidBox } from './body.ts';

const TAU = Math.PI * 2, RPM = 60 / TAU, SUB = 2;
const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v), sat = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a: number, b: number, v: number): number => { const t = sat((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const F = (): Float64Array => new Float64Array(4);

export const newInput = (): DriverInput => ({ steer: 0, throttle: 0, brake: 0, handbrake: 0, clutch: 0, nitro: false, shiftUp: false, shiftDown: false });
export const defaultAssists = (): AssistSettings => ({ mode: 'arcade', abs: true, tcs: 0.6, esc: 0.35, counterSteer: 0.75, autoGear: true, steerSpeedLimit: 0.9 });
const newWheel = (): WheelState => ({ grounded: false, surface: 0, contact: new Vector3(), normal: new Vector3(0, 1, 0), hub: new Vector3(), compression: 0, steer: 0, camber: 0, spin: 0, omega: 0, load: 0, slipRatio: 0, slipAngle: 0, slip: 0, slide: 0, fx: 0, fy: 0, temp: 0, brake: 0, detached: false });
export const newState = (): VehicleState => ({
  pos: new Vector3(), quat: new Quaternion(), rPos: new Vector3(), rQuat: new Quaternion(), vel: new Vector3(), angVel: new Vector3(), fwd: new Vector3(0, 0, 1), left: new Vector3(1, 0, 0), up: new Vector3(0, 1, 0),
  speed: 0, vLong: 0, vLat: 0, yawRate: 0, yaw: 0, gLong: 0, gLat: 0, gVert: 0, rpm: 0, gear: 1, shifting: 0, throttle: 0, brake: 0, handbrake: 0, clutch: 1, steer: 0, boost: 0, limiter: false, engineLoad: 0, wheels: [newWheel(), newWheel(), newWheel(), newWheel()],
  slipAngle: 0, drifting: false, driftTime: 0, grounded: 4, airTime: 0, upside: false, nitro: 0.5, nitroOn: false, engineOn: true, damage: { body: 0, engine: 0, steer: 0, susp: 0 },
});

export class CarSim extends RigidBox {
  params!: VehicleParams; readonly state = newState(); input: DriverInput = newInput(); assists: AssistSettings = defaultAssists();
  /** Set from outside every step: road wetness 0..1, drag multiplier (slipstream), extra power factor (catch-up of rivals), offroad tyres. */
  /** True when steering and pedals come from keys: they are then moved like hands and feet would, instead of jumping. sens = steering speed setting. */
  digital = false; sens = 1;
  wet = 0; dragScale = 1; powerScale = 1; offroad = false;
  /** One-shot flags for sound and effects, cleared by the reader. */
  didShift = 0; didBlow = 0; didPop = 0; landed = 0;
  private cgy = 0.5; private cgz = 0;
  private readonly k = F(); private readonly c = F(); private readonly x0 = F(); private readonly n0 = F(); private readonly R = F(); private readonly iw = F(); private readonly u = F();
  private readonly gp: GroundHit[] = [0, 1, 2, 3].map(() => ({ hit: false, y: 0, nx: 0, ny: 1, nz: 0, surface: 0 as const }));
  private readonly gX = F(); private readonly gZ = F(); private readonly gY = F(); private readonly gV = F(); private readonly x = F(); private readonly N = F(); private readonly om = F(); private readonly abs = F();
  private readonly cxw = F(); private readonly cyw = F(); private readonly czw = F(); private readonly vx = F(); private readonly vy = F(); private readonly dirX = F(); private readonly dirY = F(); private readonly dirZ = F(); private readonly latX = F(); private readonly latY = F(); private readonly latZ = F();
  private readonly fx0 = F(); private readonly fy0 = F(); private readonly dF = F(); private readonly a = F(); private readonly b = F(); private readonly xb = F(); private readonly xu = F(); private readonly muN = F(); private readonly kap = F(); private readonly sl = F(); private readonly raise = F(); private readonly gyr = F(); private readonly lag = F(); private readonly probe: GroundHit = { hit: false, y: 0, nx: 0, ny: 1, nz: 0, surface: 0 };
  private we = 90; private locked = false; private shiftT = 0; private shiftLen = 0.2; private sinceShift = 1; private cut = 0; private steerF = 0; private thr = 0; private brk = 0; private rev = 0; private limT = 0; private tc = 1; private air = 0; private pvx = 0; private pvy = 0; private pvz = 0; private engaged = 1; private intent = 0; private upshift = false; private fresh = true; private maxT = 400;

  constructor(p: VehicleParams) { super(); this.setParams(p); }
  setParams(p: VehicleParams): void {
    this.params = p; const s = p.susp; this.cgy = p.cgHeight; this.cgz = (p.weightF - 0.5) * p.wheelbase; const [hx, hy, hz] = p.halfExtents; this.setMass(p.mass, hx, hy, hz);
    // Yaw and pitch inertia from the masses over the axles (k² = a·b); an engine between them makes a car quicker to turn than one in the nose or tail.
    const spread = p.layout === 'MR' || p.layout === 'M4' ? 0.9 : p.layout === 'RR' || p.layout === 'R4' ? 1 : 1.04; this.iy = p.mass * p.weightF * (1 - p.weightF) * p.wheelbase * p.wheelbase * spread; this.ix = this.iy * 0.94;
    this.cx = p.boxCentre[0]; this.cy = p.boxCentre[1] - this.cgy; this.cz = p.boxCentre[2] - this.cgz;
    for (let i = 0; i < 4; i++) {
      const f = i < 2, m = (p.mass * (f ? p.weightF : 1 - p.weightF)) / 2, w = TAU * (f ? s.freqF : s.freqR); this.n0[i] = m * G; this.k[i] = m * w * w; this.c[i] = 2 * s.damp * m * w; this.x0[i] = (m * G) / this.k[i]!;
      const r = (this.R[i] = f ? p.tyre.radiusF : p.tyre.radiusR), wd = f ? p.tyre.widthF : p.tyre.widthR; this.iw[i] = 0.75 * (14 + 60 * wd) * (r / 0.32) * r * r; 
      const cf = p.diff.centre ?? 0.4; this.u[i] = p.drive === 'RWD' ? (f ? 0 : 0.5) : p.drive === 'FWD' ? (f ? 0.5 : 0) : (f ? cf : 1 - cf) / 2;
    }
    this.maxT = 0; for (const c of p.engine.curve) this.maxT = Math.max(this.maxT, c[1]);
  }
  private torque(rpm: number): number { const c = this.params.engine.curve; if (rpm <= c[0]![0]) return c[0]![1] * Math.max(0.4, rpm / Math.max(1, c[0]![0])); for (let i = 1; i < c.length; i++) if (rpm <= c[i]![0]) { const a = c[i - 1]!, b = c[i]!, t = (rpm - a[0]) / (b[0] - a[0]); return a[1] + (b[1] - a[1]) * t; } return c[c.length - 1]![1] * 0.8; }
  ratio(gear: number): number { const g = this.params.gearbox; return gear > 0 ? g.ratios[Math.min(gear, g.ratios.length) - 1]! * g.final : gear < 0 ? -g.reverse * g.final : 0; }

  /** pos = ground point under the car centre */
  place(pos: Vector3, yaw: number, speed: number, ground?: GroundSampler): void {
    const s = this.state; this.q.set(0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)); this.axes();
    if (ground && ground.sample(pos.x, pos.z, pos.y + 1, this.plane, 3)) { const g = this.plane, fy = -(g.nx * this.fx + g.nz * this.fz) / g.ny, pitch = Math.atan(fy); const q2 = new Quaternion(-Math.sin(pitch / 2), 0, 0, Math.cos(pitch / 2)); this.q.multiply(q2); this.axes(); }
    this.p.set(pos.x + this.ux * this.cgy + this.fx * this.cgz, pos.y + this.uy * this.cgy + this.fy * this.cgz, pos.z + this.uz * this.cgy + this.fz * this.cgz);
    this.v.set(this.fx * speed, this.fy * speed, this.fz * speed); this.w.set(0, 0, 0); for (let i = 0; i < 4; i++) { this.om[i] = speed / this.R[i]!; this.abs[i] = 1; this.lag[i] = 0; s.wheels[i]!.temp = 0; }
    s.gear = 1; if (speed > 3) while (s.gear < this.params.gearbox.ratios.length && (speed / this.R[2]!) * this.ratio(s.gear) * RPM > this.params.engine.redline * 0.7) s.gear++;
    this.we = Math.max(this.params.engine.idle / RPM, (speed / this.R[2]!) * this.ratio(s.gear)); this.locked = false; this.shiftT = 0; this.sinceShift = 1; this.fresh = true; this.steerF = 0; this.air = 0; this.intent = 0; this.pvx = this.v.x; this.pvy = this.v.y; this.pvz = this.v.z; this.asleep = false;
    s.drifting = false; s.driftTime = 0; s.airTime = 0; this.finish(1 / 120); s.gLong = s.gLat = 0; s.rPos.copy(s.pos); s.rQuat.copy(s.quat);
  }
  shift(d: number): void { const s = this.state, n = this.params.gearbox.ratios.length, g = clamp(s.gear + d, -1, n); if (g === s.gear || this.shiftT > 0) return; const to = g === 0 ? (d > 0 ? 1 : -1) : g; if ((to === -1 && s.vLong > 3)||(s.gear<0&&to>0&&s.vLong< -3)) return;
    const rpm=Math.abs(s.vLong)/this.R[2]!*this.ratio(to)*RPM;
    if(to>0&&d<0&&rpm>this.params.engine.redline*1.04)return;
    s.gear = to; this.shiftT = this.shiftLen = this.params.gearbox.kind === 'single' ? 0.02 : this.params.gearbox.shift; this.sinceShift = 0; this.locked = false; this.didShift = d; this.upshift = d > 0; if (d > 0 && this.thr > 0.7 && s.rpm > this.params.engine.redline * 0.8) this.didPop = Math.max(this.didPop, 0.6); }

  private controls(dt: number): void {
    const s = this.state, i = this.input, A = this.assists, e = this.params.engine; let t = sat(i.throttle), b = sat(i.brake); const v = s.vLong, ev = e.type === 'EV';
    if (A.autoGear) {
      if (s.gear >= 0) { if (b > 0.1 && t < 0.1 && v < 0.8 && s.speed < 2.5) { if ((this.rev += dt) > 0.12) { s.gear = -1; this.locked = false; } } else this.rev = 0; }
      else { if (t > 0.1 && v > -1.5) { s.gear = 1; this.locked = false; this.rev = 0; } const x = t; t = b; b = x; if (v < -16) t *= 0.2; }
    }
    if (!s.engineOn) t = 0;
    const key = this.digital; this.thr += clamp(t - this.thr, -dt * 12, dt * (key ? 4.5 : 9)); this.brk += clamp(b - this.brk, -dt * 14, dt * (key ? 5 : 10));
    // Hands: about 0.15 s to full lock in town, a little calmer on the motorway, quickest when letting go or catching a slide.
    const st = clamp(i.steer, -1, 1), back = Math.abs(st) < Math.abs(this.steerF) || st * this.steerF < 0, catching = st * s.slipAngle > 0 && Math.abs(s.slipAngle) > 0.1, rate = (!key ? 12 - 3 * smooth(20, 70, s.speed) : catching || back ? 11 : 7.5 + 2.5 * Math.exp(-s.speed / 25)) * this.sens; this.steerF += clamp(st - this.steerF, -rate * dt, rate * dt);
    this.sinceShift += dt; if (i.shiftUp) { this.shift(1); i.shiftUp = false; } if (i.shiftDown) { this.shift(-1); i.shiftDown = false; }
    if (this.shiftT > 0) this.shiftT -= dt;
    // automatic box: thinks in road speed, so wheelspin and slides do not make it hunt
    if (A.autoGear && s.gear > 0 && this.shiftT <= 0 && s.grounded > 1 && !ev) {
      const n = this.params.gearbox.ratios.length, r = this.R[2]!, slide = Math.abs(s.slipAngle) > 0.18 && s.speed > 6, road = (Math.max(v, 0) / r) * RPM, now = road * this.ratio(s.gear), wheel = s.rpm;
      if (wheel > e.redline * 0.985) this.limT += dt; else this.limT = Math.max(0, this.limT - dt * 2);
      const up = slide ? this.limT > 0.3 : now > e.redline * (0.62 + 0.36 * this.thr) && this.thr > 0.05;
      if (s.gear < n && this.sinceShift > 0.35 && (up || (!slide && this.limT > 0.5)) && s.handbrake < 0.5) { this.shift(1); this.limT = 0; }
      else if (s.gear > 1 && this.sinceShift > (slide ? 0.5 : 0.3)) { const low = road * this.ratio(s.gear - 1), lowS = ((s.speed / r) * RPM) * this.ratio(s.gear - 1); if (slide ? lowS < e.redline * 0.62 && this.thr > 0.5 : low < e.redline * (0.36 + 0.42 * this.thr * this.thr + (this.brk > 0.3 ? 0.2 : 0))) this.shift(-1); }
    }
  }

  step(dt: number, ground: GroundSampler): void {
    const s = this.state, P = this.params; this.controls(dt);
    // ground under each wheel, once per step
    const sp = Math.hypot(this.v.x, this.v.z);
    for (let i = 0; i < 4; i++) {
      const w = P.wheelPos[i]!, a = w[0], b = w[1] - this.cgy, c = w[2] - this.cgz, x = this.p.x + this.lx * a + this.ux * b + this.fx * c, y = this.p.y + this.ly * a + this.uy * b + this.fy * c, z = this.p.z + this.lz * a + this.uz * b + this.fz * c, g = this.gp[i]!;
      if (!ground.sample(x, z, y + 0.1, g, 0.06)) { if (!ground.sample(x, z, y + 1.2, g, 1.5)) { g.hit = false; continue; } if (this.bank(x, y, z, g, ground)) { this.gyr[i] = 0; this.gY[i] = g.y; this.gX[i] = x; this.gZ[i] = z; continue; } }
      const f = SURFACES[g.surface]!; let h = g.y; if (f.bump) { const q = f.bumpFreq * 3.1; h += f.bump * (Math.sin(x * q) * Math.cos(z * q * 1.13) + 0.5 * Math.sin((x - z) * q * 2.3)); }
      const old = this.gY[i]! + (this.fresh ? h - this.gY[i]! : 0) + -(g.nx * (x - this.gX[i]!) + g.nz * (z - this.gZ[i]!)) / g.ny * (this.fresh ? 0 : 1), lim = Math.max(1.6, sp * 0.45) * dt, d = h - old; const nh = d > lim ? old + lim : d < -0.6 ? h : d < -lim * 3 ? old - lim * 3 : h;
      this.gyr[i] = this.fresh ? 0 : clamp((nh - old) / dt, -3, 3); this.gY[i] = nh; this.gX[i] = x; this.gZ[i] = z;
    }
    this.fresh = false;
    for (let n = 0; n < SUB; n++) this.sub(dt / SUB);
    // body against the ground: only when it can touch
    let low = this.uy < 0.86; for (let i = 0; i < 4; i++) if (this.x[i]! > this.x0[i]! + P.susp.travel) low = true; this.gj = 0;
    if (low || this.air > 0.1) { ground.sample(this.p.x, this.p.z, this.p.y, this.plane, 1.2); this.corners(0.45, 0.18, dt); this.floor(); }
    if (this.bankDv > this.gj * this.im) { this.gj = this.bankDv * this.mass; this.gs = 0; } this.bankDv = 0;
  }
  private bankDv = 0;
  /** Ground far above a wheel while the car itself stands lower is a wall or a steep bank: it stops the wheel instead of lifting the car on top. */
  private bank(x: number, y: number, z: number, g: GroundHit, ground: GroundSampler): boolean {
    const c = this.probe; if (!ground.sample(this.p.x, this.p.z, this.p.y, c, 0.5)) return false; const own = c.y - (c.nx * (x - this.p.x) + c.nz * (z - this.p.z)) / c.ny; if (g.y - own < 0.55 || own > y + 0.5) return false;
    g.hit = true; g.y = own; g.nx = c.nx; g.ny = c.ny; g.nz = c.nz; g.surface = c.surface;
    let nx = this.p.x - x, nz = this.p.z - z; const l = Math.hypot(nx, nz) || 1; nx /= l; nz /= l; const vn = this.velX(y, z) * nx + this.velZ(x, y) * nz; this.p.x += nx * 0.012; this.p.z += nz * 0.012;
    if (vn < 0) { const j = (-1.1 * vn) / this.invMassAt(x, y, z, nx, 0, nz) * 0.8; this.impulse(x, this.p.y, z, nx * j, 0, nz * j); const dv = j * this.im; if (dv > this.bankDv) { this.bankDv = dv; this.gx = x; this.gy = y; this.gz = z; } } return true;
  }
  /** The middle of the car never goes below the ground, however hard the landing. */
  private floor(): void {
    const g = this.plane, v = this.v; if (!g.hit || this.p.y > g.y + 0.12) return; this.p.y = g.y + 0.12; const vn = v.x * g.nx + v.y * g.ny + v.z * g.nz; if (vn < 0) { v.x -= g.nx * vn; v.y -= g.ny * vn; v.z -= g.nz * vn; }
  }

  private sub(h: number): void {
    const P = this.params, s = this.state, A = this.assists, e = P.engine, ev = e.type === 'EV', v = this.v, tyre = P.tyre, inp = this.input; let grounded = 0;
    const vl = v.x * this.fx + v.y * this.fy + v.z * this.fz, vs = v.x * this.lx + v.y * this.ly + v.z * this.lz, speed = v.length(), yawR = this.w.x * this.ux + this.w.y * this.uy + this.w.z * this.uz;
    const beta = speed > 2.5 ? Math.atan2(-vs, Math.abs(vl)) : 0;                                  // + = nose left of travel
    const arc = A.mode === 'arcade' ? 1 : A.mode === 'street' ? 0.55 : 0, wetK = this.wet;
    // ---- steering
    const latA = tyre.mu * G * 1.2, geo = Math.atan((P.wheelbase * latA) / Math.max(speed * speed, 1)) + (this.digital ? 0.105 : 0.13), lim = P.steer.lock + (Math.min(P.steer.lock, geo) - P.steer.lock) * (this.digital ? 1 : A.steerSpeedLimit);
    let d = -this.steerF * lim; const cs = A.counterSteer * (A.mode === 'sim' ? 0.5 : 1) * smooth(4, 9, speed) * (vl > 0 ? 1 : 0) * smooth(0.1, 0.24, Math.abs(beta)); // up to 6 degrees is ordinary cornering
    if (cs > 0) { const fv = Math.atan2(vs + yawR * (P.wheelbase * 0.5 - this.cgz), Math.max(vl, 1)); d += cs * fv; }
    d = clamp(d + s.damage.steer * 0.05, -P.steer.lock, P.steer.lock); s.steer = -d / P.steer.lock;
    // ---- suspension
    const kArbF = this.k[0]! * P.susp.arbF, kArbR = this.k[2]! * P.susp.arbR;
    for (let i = 0; i < 4; i++) {
      const g = this.gp[i]!, w = P.wheelPos[i]!, a = w[0], b = w[1] - this.cgy, c = w[2] - this.cgz, x = this.p.x + this.lx * a + this.ux * b + this.fx * c, y = this.p.y + this.ly * a + this.uy * b + this.fy * c, z = this.p.z + this.lz * a + this.uz * b + this.fz * c;
      const un = this.ux * g.nx + this.uy * g.ny + this.uz * g.nz; this.x[i] = 0; this.N[i] = 0; if (!g.hit || un < 0.3 || s.wheels[i]!.detached) { s.wheels[i]!.grounded = false; continue; }
      const t = ((x - this.gX[i]!) * g.nx + (y - this.gY[i]!) * g.ny + (z - this.gZ[i]!) * g.nz) / un, comp = this.x0[i]! + this.R[i]! - t; this.cxw[i] = x - this.ux * t; this.cyw[i] = y - this.uy * t; this.czw[i] = z - this.uz * t; this.x[i] = comp;
    }
    for (let i = 0; i < 4; i++) {
      const g = this.gp[i]!, ws = s.wheels[i]!, x = this.x[i]!; ws.grounded = x > 0; if (x <= 0) continue; grounded++;
      const px = this.cxw[i]!, py = this.cyw[i]!, pz = this.czw[i]!, vX = this.velX(py, pz), vY = this.velY(px, pz), vZ = this.velZ(px, py), cd = -(vX * g.nx + vY * g.ny + vZ * g.nz) + this.gyr[i]! * g.ny, o = this.x[i ^ 1]!, max = this.x0[i]! + P.susp.travel;
      let f = this.k[i]! * x + this.c[i]! * cd * (cd > 0 ? 0.85 : 1.2) + (i < 2 ? kArbF : kArbR) * (x - Math.max(0, o)); if (x > max) f += this.k[i]! * 7 * (x - max) + this.c[i]! * Math.max(0, cd) * 1.5;
      f = clamp(f, 0, this.n0[i]! * 7); this.N[i] = f; this.force(px, py, pz, g.nx * f, g.ny * f, g.nz * f);
      // wheel frame
      const del = i < 2 ? d * (1 + (i === 0 ? 1 : -1) * d * 0.22) : 0, ca = Math.cos(del), sa = Math.sin(del); let ax = this.fx * ca + this.lx * sa, ay = this.fy * ca + this.ly * sa, az = this.fz * ca + this.lz * sa; const dn = ax * g.nx + ay * g.ny + az * g.nz; ax -= dn * g.nx; ay -= dn * g.ny; az -= dn * g.nz; const il = 1 / (Math.hypot(ax, ay, az) || 1); ax *= il; ay *= il; az *= il;
      const bx = g.ny * az - g.nz * ay, by = g.nz * ax - g.nx * az, bz = g.nx * ay - g.ny * ax; this.dirX[i] = ax; this.dirY[i] = ay; this.dirZ[i] = az; this.latX[i] = bx; this.latY[i] = by; this.latZ[i] = bz; ws.steer = del;
      this.vx[i] = vX * ax + vY * ay + vZ * az; this.vy[i] = vX * bx + vY * by + vZ * bz;
    }
    // ---- tyres
    // A slide is held only when the driver asks for one: handbrake, clutch kick, power, or an angle that is already large.
    const spin = s.gear > 0 && this.thr > 0.7 && P.drive !== 'FWD' ? Math.max(this.kap[2]!, this.kap[3]!) : 0; if (inp.handbrake > 0.3 || inp.clutch > 0.5 || (spin > 0.22 && Math.abs(beta) > 0.1 && Math.abs(inp.steer) > 0.1) || Math.abs(beta) > 0.42) this.intent = 1; else if (Math.abs(beta) < 0.09 || this.thr < 0.1 || Math.abs(inp.steer) < 0.1) this.intent = Math.max(0, this.intent - h * 1.6);
    const drift = Math.abs(beta) > 0.17 && speed > 6 && this.intent > 0.3;
    for (let i = 0; i < 4; i++) {
      const ws = s.wheels[i]!, N = this.N[i]!, R = this.R[i]!, om = this.om[i]!; this.fx0[i] = this.fy0[i] = this.dF[i] = this.muN[i] = this.kap[i] = this.sl[i] = 0; if (!ws.grounded || N <= 0) { this.lag[i] = 0; ws.slip = 0; ws.slide = 0; ws.fx = ws.fy = 0; continue; }
      const f = SURFACES[this.gp[i]!.surface]!, wide = i < 2 ? tyre.widthF : tyre.widthR, loose = f.falloff * (this.offroad ? 0.5 : 1), grip = (f.grip + (f.gripWet - f.grip) * wetK) * (this.offroad && f.falloff > 0.3 ? 1.35 : 1);
      const ls = clamp(1.09 - 0.09 * (N / this.n0[i]!), 0.66, 1.07) * (i >= 2 ? 1.035 : 1), hot = 1 - 0.05 * sat(ws.temp - 1.1), mu = tyre.mu * grip * ls * hot * Math.pow(wide / 0.235, 0.1) * (i >= 2 && inp.handbrake > 0.3 ? 1 - 0.2 * arc : 1);
      const vx = this.vx[i]!, vy = this.vy[i]!, V = Math.max(Math.abs(vx), 2), kp = 0.1 * (1 + 1.6 * loose), ap = 0.135 * (1 + 1.4 * loose) * (1 + 0.15 * wetK), kap = (om * R - vx) / V, ta0 = -vy / V; this.lag[i] += (ta0 - this.lag[i]!) * Math.min(1, h * (Math.abs(vx) / (0.42 + 0.3 * loose) + 90 * (1 - smooth(2, 7, Math.abs(vx))))); const ta = this.lag[i]!; let sx = kap / kp, sy = ta / ap; const q = Math.hypot(sx, sy);
      const tail = (i < 2 ? 0.86 : 0.83 + 0.05 * arc) + (0.97 - 0.86) * loose, D = q < 1 ? q * (1.5 - 0.5 * q * q) : tail + (1 - tail) / (1 + ((q - 1) * (q - 1)) / 5), muN = mu * N; let E = q > 1e-4 ? D / q : 1.5;
      if (q > 1) { const b = Math.min(1, (q - 1) / 3), m = (kp + ap) / 2; sx = kap / (kp + (m - kp) * b); sy = ta / (ap + (m - ap) * b); E = D / Math.hypot(sx, sy); }
      this.muN[i] = muN; this.fx0[i] = muN * E * sx; this.fy0[i] = muN * E * sy; this.dF[i] = Math.abs(kap) > 1e-3 ? (this.fx0[i]! / kap) * (R / V) : (muN * 1.5 * R) / (kp * V); this.kap[i] = kap; this.sl[i] = q; ws.slip = q; ws.slipRatio = kap; ws.slipAngle = Math.atan(ta); ws.slide = q > 0.9 ? Math.hypot(om * R - vx, vy) : 0; ws.surface = this.gp[i]!.surface;
    }
    // ---- engine
    const rat = this.ratio(s.gear), u = this.u, om = this.om; let wd = 0; for (let i = 0; i < 4; i++) wd += u[i]! * om[i]!;
    const rpm = this.we * RPM, idle = e.idle / RPM; let slipMax = 0; for (let i = 0; i < 4; i++) if (u[i]! > 0) slipMax = Math.max(slipMax, this.kap[i]!);
    const calm = arc > 0 && Math.abs(inp.steer) < 0.1 ? 1 - 0.6 * smooth(0.04, 0.1, Math.abs(beta)) : 1, allow = (0.09 + (1 - A.tcs) * (0.34 - 0.14 * Math.min(1, Math.abs(this.steerF)))) * calm; if (A.tcs > 0 && slipMax > allow && !drift && inp.handbrake < 0.3 && speed > 3 && s.gear > 0) this.tc = Math.max(0.35, this.tc - h * 7 * A.tcs); else this.tc = Math.min(1, this.tc + h * 5);
    const shifting = this.shiftT > 0, thr = shifting ? 0 : this.thr * this.tc; let power = this.powerScale * (1 - 0.45 * s.damage.engine);
    if (e.boost) { const bo = e.boost, target = bo.kind === 'super' ? sat(rpm / e.redline) * this.thr : this.thr * sat(Math.pow(rpm / bo.spool, 1.4)), lag = Math.max(0.03, bo.lag); s.boost += (target - s.boost) * Math.min(1, h / (target > s.boost ? lag : 0.09)); power *= 1 - bo.share + bo.share * s.boost; if (bo.kind !== 'super' && s.boost > 0.45 && this.thr < 0.3 && inp.throttle < 0.3 && !this.didBlow) this.didBlow = s.boost; } else s.boost = 0;
    if (rpm > e.limiter && this.cut <= 0) { this.cut = 0.045; if (s.gear > 0 && this.thr > 0.8) this.didPop = Math.max(this.didPop, 0.25); } if (this.cut > 0) this.cut -= h;
    const fire = this.cut > 0 ? 0 : 1; let Te = this.torque(rpm) * thr * fire * power - (1 - thr * fire) * e.brakeNm * (ev ? 0.5 : 0.25 + 0.75 * (rpm / Math.max(1, e.redline))); if (!ev && this.we < idle * 1.05) Te += (idle * 1.05 - this.we) * e.inertia * 60 + e.brakeNm * 0.3; if (!s.engineOn && !ev) Te -= 40;
    // ---- clutch
    const open = shifting || s.gear === 0 || inp.clutch > 0.5 || (inp.handbrake > 0.5 && P.drive !== 'FWD' && speed > 2), dwe = this.we - rat * wd, cap = this.maxT * 1.9; let Tc = 0, J = 0;
    if (ev) { this.locked = !open || s.gear !== 0; } else if (open) this.locked = false;
    else if (this.locked) { if (Math.abs(rat * wd) < idle * 0.8 || rat * wd < 0) this.locked = false; } else if (Math.abs(dwe) < 12 && rat * wd > idle * 0.85) { this.locked = true; }
    let axleT = 0; const oldWd = wd;
    if (this.locked) { J = e.inertia * rat * rat; axleT = rat * Te; } else if (!open) { const eng = clamp((rpm - e.idle * 1.02) / (e.idle * 0.9 + 200), 0, 1); this.engaged = rat * wd > idle * 0.85 ? 1 : eng; Tc = cap * this.engaged * clamp(dwe / 14, -1, 1); axleT = rat * Tc; }
    // ---- wheel spin, implicit, with differentials
    for (let i = 0; i < 4; i++) { const R = this.R[i]!; this.a[i] = this.iw[i]! + h * R * this.dF[i]!; this.b[i] = h * (u[i]! * axleT - R * this.fx0[i]! - (s.wheels[i]!.grounded ? this.N[i]! * R * (0.012 + SURFACES[s.wheels[i]!.surface]!.rolling) * clamp(om[i]!, -1, 1) : 0)); }
    if (P.drive === 'AWD') { const c = clamp((om[2]! + om[3]! - om[0]! - om[1]!) * 40, -450, 450); this.b[0]! += h * c * 0.5; this.b[1]! += h * c * 0.5; this.b[2]! -= h * c * 0.5; this.b[3]! -= h * c * 0.5; }
    let sb = 0, su = 0;
    for (let ax = 0; ax < 4; ax += 2) {
      const i = ax, j = ax + 1, dw = om[i]! - om[j]!, share = u[i]! + u[j]!, lock = axleT >= 0 ? P.diff.accel : P.diff.decel, capL = share <= 0 ? 0 : P.diff.kind === 'open' ? 5 : P.diff.kind === 'locked' ? 4000 : 60 + lock * Math.abs(axleT) * share * 0.9, c = share <= 0 ? 0 : h * Math.min(P.diff.kind === 'locked' ? 4000 : 500, capL / Math.max(0.05, Math.abs(dw)));
      const a1 = this.a[i]!, a2 = this.a[j]!, det = a1 * a2 + c * (a1 + a2), b1 = this.b[i]! - c * dw, b2 = this.b[j]! + c * dw; this.xb[i] = ((a2 + c) * b1 + c * b2) / det; this.xb[j] = (c * b1 + (a1 + c) * b2) / det; this.xu[i] = ((a2 + c) * u[i]! + c * u[j]!) / det; this.xu[j] = (c * u[i]! + (a1 + c) * u[j]!) / det;
      sb += u[i]! * this.xb[i]! + u[j]! * this.xb[j]!; su += u[i]! * this.xu[i]! + u[j]! * this.xu[j]!;
    }
    const corr = (J * sb) / (1 + J * su), bt = P.brakes.torque * this.brk, hb = inp.handbrake > 0.05 ? inp.handbrake * P.mass * G * 0.55 * tyre.mu * this.R[2]! : 0;
    for (let i = 0; i < 4; i++) {
      const f = i < 2, old = om[i]!; let nw = old + this.xb[i]! - corr * this.xu[i]!;
      if (A.abs && this.brk > 0.05 && speed > 4 && this.kap[i]! < -0.13) this.abs[i] = Math.max(0.15, this.abs[i]! - h * 14); else this.abs[i] = Math.min(1, this.abs[i]! + h * 7);
      const T = (bt * (f ? P.brakes.bias : 1 - P.brakes.bias)) / 2 * (A.abs ? this.abs[i]! : 1) + (f ? 0 : hb); if (T > 0) { const m = (h * T) / this.a[i]!; nw = Math.abs(nw) <= m ? 0 : nw - Math.sign(nw) * m; }
      const ws = s.wheels[i]!; om[i] = nw; ws.omega = nw; if (!ws.grounded) continue;
      const mN = this.muN[i]!; let fy = this.fy0[i]!, fx = this.fx0[i]! + this.dF[i]! * (nw - old); const m2 = Math.sqrt(Math.max(0, mN * mN - fy * fy)); fx = clamp(fx, -Math.max(m2, mN * 0.05), Math.max(m2, mN * 0.05)); ws.fx = fx; ws.fy = fy;
      const rs = 0.16 * this.cgy, ax = this.dirX[i]! * fx + this.latX[i]! * fy, ay = this.dirY[i]! * fx + this.latY[i]! * fy, az = this.dirZ[i]! * fx + this.latZ[i]! * fy; this.force(this.cxw[i]! + this.ux * rs, this.cyw[i]! + this.uy * rs, this.czw[i]! + this.uz * rs, ax, ay, az);
    }
    wd = 0; for (let i = 0; i < 4; i++) wd += u[i]! * om[i]!;
    if (this.locked) { const need = Te - (e.inertia * rat * (wd - oldWd)) / h; if (!ev && Math.abs(need) > cap * 1.4) this.locked = false; this.we = Math.max(0, rat * wd); if (ev) this.we = Math.abs(rat * wd); }
    else if (shifting) { const to = clamp(rat * wd * (this.upshift && this.thr > 0.8 && P.gearbox.kind !== 'auto' ? 1.07 : 1), idle, (e.limiter * 0.99) / RPM); this.we += (to - this.we) * Math.min(1, h * 22); } else { this.we = clamp(this.we + (h * (Te - Tc)) / e.inertia, 0, (e.limiter * 1.02) / RPM); }
    s.engineLoad += ((shifting ? 0 : this.thr) * fire - s.engineLoad) * Math.min(1, h * 18); s.limiter = this.cut > 0; s.clutch = open ? 0 : this.locked ? 1 : this.engaged;
    // ---- air
    const q = 0.6 * speed * speed; if (speed > 0.5) { const f = (-q * P.aero.cdA * this.dragScale) / speed; this.Fx += v.x * f; this.Fy += v.y * f; this.Fz += v.z * f; const side = -0.6 * speed * vs * 1.5; this.Fx += this.lx * side; this.Fz += this.lz * side; }
    if (grounded && vl > 5) { const ql = 0.6 * vl * vl, fz = P.wheelPos[0]![2] - this.cgz, rz = P.wheelPos[2]![2] - this.cgz, a = -ql * P.aero.clAF, b = -ql * P.aero.clAR; this.force(this.p.x + this.fx * fz, this.p.y + this.fy * fz, this.p.z + this.fz * fz, this.ux * a, this.uy * a, this.uz * a); this.force(this.p.x + this.fx * rz, this.p.y + this.fy * rz, this.p.z + this.fz * rz, this.ux * b, this.uy * b, this.uz * b); }
    // ---- nitro
    const nos = inp.nitro && s.nitro > 0.002 && this.thr > 0.2 && s.gear > 0 && s.engineOn; if (nos) { s.nitro = Math.max(0, s.nitro - h / P.nitro.capacity); if (grounded) { const f = P.nitro.force * (0.55 + 0.45 * grounded / 4); this.Fx += this.fx * f; this.Fy += this.fy * f * 0.3; this.Fz += this.fz * f; } } else if (s.nitro < 1) s.nitro = Math.min(1, s.nitro + h * P.nitro.regen); s.nitroOn = nos;
    // ---- driver aids that act on the body
    if (grounded >= 3 && speed > 5) {
      let ayaw = 0;       const side = (this.fy0[0]! + this.fy0[1]! + this.fy0[2]! + this.fy0[3]!) * this.im, pathRate = side / Math.max(speed, 6);
      if (drift && arc > 0 && vl > 3 && (this.thr > 0.15 || inp.handbrake > 0.3)) {                // hold the slide where the driver points it
        const want = -this.steerF * 0.66 * (0.6 + 0.4 * this.thr), err = want - beta; ayaw = arc * (clamp(err, -0.7, 0.7) * 9 - (yawR - pathRate) * 4.2);
        let loss = 0; for (let i = 0; i < 4; i++) { const ws = s.wheels[i]!; loss -= (this.dirX[i]! * ws.fx + this.latX[i]! * ws.fy) * v.x + (this.dirZ[i]! * ws.fx + this.latZ[i]! * ws.fy) * v.z; } loss = Math.max(0, (loss * this.im) / speed);
        const push = arc * this.thr * (loss * 0.62 + 1.4 * Math.min(1, Math.abs(beta) * 2.2)) * smooth(75, 45, speed); this.Fx += (v.x / speed) * push * P.mass; this.Fz += (v.z / speed) * push * P.mass;
      } else if (A.esc > 0 && inp.handbrake < 0.3) { const firm = A.mode === 'arcade' ? 3.2 : A.mode === 'street' ? 2.4 : 1; ayaw = -A.esc * firm * (clamp(beta, -0.5, 0.5) * 6 * smooth(0.085, 0.18, Math.abs(beta)) + (yawR - pathRate) * 2.2 * smooth(0.075, 0.16, Math.abs(beta))) - arc * (yawR - pathRate) * 1.5; }
      // The body follows the hands: turn-in and straightening up come with the wheel, not half a second later. Never in a slide or in Sim, never more turn once the inner wheels go light, and straightening only with the wheel let go.
      if (arc > 0 && !drift && inp.handbrake < 0.3 && vl > 4) { const most = (tyre.mu * G * 0.95) / speed, ref = clamp((-this.steerF * lim * speed) / (P.wheelbase * (1 + speed * speed * 0.0022)), -most, most); const NL = this.N[0]! + this.N[2]!, NR = this.N[1]! + this.N[3]!, more = (ref - yawR) * yawR > 0, stay = more ? smooth(0.1, 0.45, (2 * Math.min(NL, NR)) / (NL + NR + 1)) : Math.abs(inp.steer) < 0.02 ? 1 - smooth(0.08, 0.3, Math.abs(this.steerF)) : 0; ayaw += clamp((ref - yawR) * 5.5 * Math.sqrt(arc), -3, 3) * stay * smooth(4, 10, vl) * (1 - smooth(0.14, 0.26, Math.abs(beta))); }
      if (inp.handbrake > 0.3 && arc > 0 && vl > 5 && Math.abs(beta) < 0.9) ayaw += -this.steerF * 2.6 * arc;
      const T = ayaw * this.iy; this.Tx += this.ux * T; this.Ty += this.uy * T; this.Tz += this.uz * T;
    }
    if (grounded) { this.air = 0; } else {
      this.air += h; if (arc > 0) { const w = this.w, dmp = 1.1 * arc, rx = this.uz, rz = -this.ux; this.Tx += (rx * 2.2 * arc - w.x * dmp) * this.ix; this.Tz += (rz * 2.2 * arc - w.z * dmp) * this.iz; this.Ty += (-this.steerF * 0.9 * arc - w.y * 0.5) * this.iy; }
    }
    // parked: no creeping
    if (speed < 0.35 && this.thr < 0.05 && grounded === 4 && (this.brk > 0.05 || inp.handbrake > 0.1 || s.gear > 0)) { const g = Math.max(0, 1 - h * (25 + 900 * (1 - speed / 0.35))); v.x *= g; v.z *= g; this.w.multiplyScalar(g); }
    s.grounded = grounded; this.integrate(h);
    for (let i = 0; i < 4; i++) { const ws = s.wheels[i]!; ws.spin += om[i]! * h; ws.load = this.N[i]!; const heat = ws.slide * ws.load * 2.2e-6 * (0.6 + 0.4 * this.muN[i]! / Math.max(1, ws.load)); ws.temp = Math.max(0, ws.temp + (heat * 9 - (ws.temp * ws.temp * 0.12 + 0.02)) * h); const bt2 = this.brk * Math.abs(om[i]!) * (i < 2 ? 0.0036 : 0.0022); ws.brake = clamp(ws.brake + (bt2 - ws.brake * (0.14 + Math.abs(om[i]!) * 0.001)) * h, 0, 1); }
  }

  /** After the collisions: publish everything the others read. */
  finish(dt: number): void {
    const s = this.state, P = this.params, v = this.v;
    s.pos.set(this.p.x - this.ux * this.cgy - this.fx * this.cgz, this.p.y - this.uy * this.cgy - this.fy * this.cgz, this.p.z - this.uz * this.cgy - this.fz * this.cgz); s.quat.copy(this.q); s.vel.copy(v); s.angVel.copy(this.w); s.fwd.set(this.fx, this.fy, this.fz); s.left.set(this.lx, this.ly, this.lz); s.up.set(this.ux, this.uy, this.uz);
    s.speed = v.length(); s.vLong = v.dot(s.fwd); s.vLat = v.dot(s.left); s.yawRate = this.w.dot(s.up); s.yaw = Math.atan2(this.fx, this.fz); s.upside = this.uy < 0.25;
    const ax = (v.x - this.pvx) / dt, ay = (v.y - this.pvy) / dt, az = (v.z - this.pvz) / dt, k = Math.min(1, dt * 9); this.pvx = v.x; this.pvy = v.y; this.pvz = v.z;
    s.gLong += (clamp((ax * this.fx + ay * this.fy + az * this.fz) / G, -6, 6) - s.gLong) * k; s.gLat += (clamp((ax * this.lx + ay * this.ly + az * this.lz) / G, -6, 6) - s.gLat) * k; s.gVert += (clamp(ay / G + 1, -6, 8) - s.gVert) * k;
    s.rpm = P.engine.type === 'EV' ? Math.abs(this.we * RPM) : this.we * RPM; s.shifting = this.shiftT > 0 ? 1 - this.shiftT / this.shiftLen : 0; s.throttle = this.thr; s.brake = this.brk; s.handbrake = this.input.handbrake;
    s.slipAngle = s.speed > 3 && s.vLong > -1 ? Math.atan2(-s.vLat, Math.max(0.1, s.vLong)) : 0;
    const a = Math.abs(s.slipAngle), on = s.grounded >= 2 && s.speed > (s.drifting ? 5 : 7) && a > (s.drifting ? 0.12 : 0.2) && a < 2 && (s.wheels[2]!.slip > 0.9 || s.wheels[3]!.slip > 0.9); s.drifting = on; s.driftTime = on ? s.driftTime + dt : 0;
    if (s.grounded === 0) s.airTime += dt; else { if (s.airTime > 0.25) this.landed = s.airTime; s.airTime = 0; }
    for (let i = 0; i < 4; i++) {
      const w = P.wheelPos[i]!, ws = s.wheels[i]!, max = this.x0[i]! + P.susp.travel, rise = clamp(this.x[i]! > 0 ? this.x[i]! : 0, 0, max) - this.x0[i]!, a1 = w[0], b1 = w[1] - this.cgy + rise, c1 = w[2] - this.cgz;
      ws.compression = (rise + this.x0[i]!) / max; ws.hub.set(this.p.x + this.lx * a1 + this.ux * b1 + this.fx * c1, this.p.y + this.ly * a1 + this.uy * b1 + this.fy * c1, this.p.z + this.lz * a1 + this.uz * b1 + this.fz * c1);
      const g = this.gp[i]!; ws.normal.set(g.nx, g.ny, g.nz); if (ws.grounded) ws.contact.set(this.cxw[i]!, this.cyw[i]!, this.czw[i]!); else ws.contact.copy(ws.hub);
    }
  }
  /** Suspension offset of a wheel against static ride height, for the visuals. */
  rise(i: number): number { return this.state.wheels[i]!.compression * (this.x0[i]! + this.params.susp.travel) - this.x0[i]!; }
}
