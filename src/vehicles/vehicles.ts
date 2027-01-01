// System 'vehicles': the cars with the full simulation (player, rivals, police): input, simulation, visuals, lamps, damage, reset.
import { Quaternion, Vector3 } from 'three';
import type { Group } from 'three';
import type { Game } from '../core/contracts/game.ts';
import type { SpawnPose, Vehicle, VehiclesApi } from '../core/contracts/systems.ts';
import type { AssistSettings, CarConfig, CarSpec, DriverInput, ImpactInfo, VehicleParams, VehicleState } from '../core/contracts/vehicle.ts';
import { glow } from '../fx/glow.ts';
import { type CarBody, type PhysicsWorld } from '../physics/world.ts';
import { CarSim } from '../physics/car.ts';
import { SURFACES } from '../core/surfaces.ts';
import { G, setHeadlights } from '../render/globals.ts';
import { derive, isOffroad, specOf } from './derive.ts';
import { CarVisual } from './visual/car.ts';

let nextId = 1; const _a = new Vector3(), _b = new Vector3();
export class Car implements Vehicle {
  readonly id = nextId++; readonly kind: 'player' | 'rival' | 'police'; spec: CarSpec; config: CarConfig; params: VehicleParams; state: VehicleState; input: DriverInput; assists: AssistSettings; object: Group; readonly visual: CarVisual; readonly sim: CarSim; readonly body: CarBody; readonly prev = new Vector3(); readonly prevQ = new Quaternion(); lamp = { x: 0.6, y: 0.65, z: 2 }; signal = 0; lights: 0 | 1 | 2 = 0; braking = 0; sys: VehicleSystem;
  constructor(sys: VehicleSystem, kind: Car['kind'], spec: CarSpec, config: CarConfig, visual: CarVisual) {
    this.sys = sys; this.kind = kind; this.spec = spec; this.config = config; this.visual = visual; this.params = derive(spec, config, visual.sidecar); this.sim = new CarSim(this.params); this.sim.offroad = isOffroad(config); this.state = this.sim.state; this.input = this.sim.input; this.assists = this.sim.assists; this.object = visual.object; this.sim.id = this.id; visual.riseOf = (i) => this.sim.rise(i); const h = visual.sidecar.head[0]; if (h) this.lamp = { x: Math.abs(h[0]!), y: h[1]!, z: h[2]! };
    this.body = { sim: this.sim, id: this.id, kind, heft: kind === 'player' ? 1.5 : kind === 'police' ? 1.25 : 1, last: 0, lastDv: 0, onImpact: (i) => this.hit(i) };
    visual.damage.onPart = (panel, at) => { _a.copy(at).applyMatrix4(this.object.matrixWorld); sys.game.events.emit('partOff', { panel, pos: _a, vel: this.state.vel }); };
  }
  async setConfig(c: CarConfig): Promise<void> { this.config = c; this.params = derive(this.spec, c, this.visual.sidecar); this.sim.setParams(this.params); this.sim.offroad = isOffroad(c); await this.visual.setConfig(c, 'all'); }
  teleport(pos: Vector3, yaw: number, speed = 0): void { this.sim.place(pos, yaw, speed, this.sys.game.world?.ground); this.prev.copy(this.state.pos); this.prevQ.copy(this.state.quat); if (this.kind === 'player') this.sys.game.events.emit('reset', { pos: this.state.pos, yaw }); }
  applyImpulse(p: Vector3, j: Vector3): void { this.sim.impulse(p.x, p.y, p.z, j.x, j.y, j.z); }
  hit(i: ImpactInfo): void {
    const mode = this.sys.game.settings.v.damage; if (mode === 'off') return; if (i.against !== 'ground' || i.dv > 3) this.visual.damage.hit(i); if (mode === 'visual' || i.dv < 3) return; const d = this.state.damage, k = (i.dv - 2.5) * 0.006 * (this.kind === 'player' ? 0.7 : 1.2); d.body = Math.min(1, d.body + k * 1.5); if (i.local.z > 0.8) d.engine = Math.min(0.8, d.engine + k); if (Math.abs(i.localDir.x) > 0.5 && i.dv > 7) d.steer = Math.max(-0.6, Math.min(0.6, d.steer + Math.sign(i.localDir.x) * k)); d.susp = Math.min(1, d.susp + k * 0.5);
  }
  repair(): void { const d = this.state.damage; d.body = d.engine = d.steer = d.susp = 0; for (const w of this.state.wheels) w.detached = false; this.state.engineOn = true; this.visual.damage.repair(); void this.visual.setConfig(this.config, 'kit'); }
  dispose(): void { this.sys.despawn(this); }
}
export class VehicleSystem implements VehiclesApi {
  readonly name = 'vehicles'; readonly list: Car[] = []; game!: Game; private phys!: PhysicsWorld; private t = 0; private wetFx = 0; private turn = 0; private sink = 0; /** Extra drag factor for the slipstream, written by scoring. */ draft = 1; lightsOn: 'auto' | 'on' | 'high' | 'off' = 'auto'; private readonly ev = { shift: { gear: 1, up: true, rpm: 0 }, back: { strength: 0 }, blow: { strength: 0 }, land: { speed: 0, airTime: 0, hard: 0 }, nitro: { on: false } }; private nos = false; private airV = 0; private feel = 0; private quiet = 0; private perched = 0; private goodT = 0; private readonly good = { x: 0, y: 0, z: 0, yaw: 0, set: false };
  init(game: Game): void { this.game = game; this.phys = game.get<PhysicsWorld>('physics')!; game.scene.add(glow.object()); game.events.on('rumble', (e) => { this.quiet = e.ms / 1000; }); game.events.on('carChanged', () => { this.good.set = false; }); }
  private async make(kind: Car['kind'], config: CarConfig, at: SpawnPose): Promise<Car> { const spec = specOf(config.carId), v = await CarVisual.create(spec, config), c = new Car(this, kind, spec, config, v); this.list.push(c); this.phys.addCar(c.body); this.game.scene.add(c.object); c.teleport(at.pos, at.yaw, at.speed ?? 0); c.object.position.copy(c.state.pos); c.object.quaternion.copy(c.state.quat); return c; }
  async spawnPlayer(config: CarConfig, at: SpawnPose): Promise<Car> { const old = this.game.player as Car | null, c = await this.make('player', config, at); this.game.player = c; if (old) this.despawn(old); this.game.events.emit('carChanged', { carId: config.carId }); return c; }
  async changePlayerCar(config: CarConfig): Promise<Car> { const p = this.game.player; return this.spawnPlayer(config, { pos: p ? p.state.pos.clone() : new Vector3(), yaw: p?.state.yaw ?? 0, speed: p ? Math.max(0, p.state.vLong) : 0 }); }
  spawn(kind: 'rival' | 'police', config: CarConfig, at: SpawnPose): Promise<Car> { return this.make(kind, config, at); }
  despawn(v: Vehicle): void { const i = this.list.indexOf(v as Car); if (i < 0) return; const c = this.list[i]!; this.list.splice(i, 1); this.phys.removeCar(c.sim); c.visual.dispose(); if (this.game.player === c) this.game.player = null; }
  resetToRoad(v?: Vehicle, keep = 0): void { const c = (v ?? this.game.player) as Car | null, w = this.game.world; if (!c || !w) return; const s = w.roads.safeSpot(c.state.pos.x, c.state.pos.z, c.state.yaw, Math.max(1, c.state.pos.y)); c.teleport(_a.set(s.x, s.y, s.z), s.yaw, keep); if (c.kind === 'player') this.game.events.emit('repaired', { how: 'reset' }); }

  fixedUpdate(): void {
    const g = this.game, p = g.player as Car | null, wet = G.wet.value; for (const c of this.list) { c.prev.copy(c.state.pos); c.prevQ.copy(c.state.quat); c.sim.wet = wet; }
    if (!p) return; const d = g.input.drive, i = p.input, a = p.assists, s = g.settings.v; const o = g.input.override; if (o || g.mode === 'drive' || g.mode === 'event') { i.steer = d.steer; i.throttle = d.throttle; i.brake = d.brake; i.handbrake = d.handbrake; i.clutch = d.clutch; i.nitro = d.nitro; p.sim.digital = !d.analog; p.sim.sens = s.steerSens; } else { i.steer = i.throttle = 0; i.brake = g.mode === 'crash' ? 0 : 0.5; i.handbrake = 0; i.nitro = false; }
    a.mode = s.driving; a.abs = s.abs; a.tcs = s.tcs; a.esc = s.esc; a.counterSteer = s.counterSteer; a.autoGear = s.autoGear || g.mode==='title' || !!o; p.sim.dragScale = this.draft;
  }
  postStep(dt: number): void {
    const g = this.game, E = g.events, e = this.ev; for (const c of this.list) if (c.state.pos.y < -1.2 && (c.kind === 'player' ? (this.sink += dt) > 1.1 : true)) { this.sink = 0; if (c.kind === 'player') { this.resetToRoad(c, 0); } else c.sim.v.set(0, 0, 0); }
    const p = g.player as Car | null; if (!p) return; const m = p.sim, s = p.state; this.guard(p, dt); if (s.pos.y < 0.2 && s.pos.y > -3 && s.pos.y < -0.25) { const k = Math.max(0, 1 - dt * 2.5); m.v.multiplyScalar(k); }
    if (m.didShift) { e.shift.gear = s.gear; e.shift.up = m.didShift > 0; e.shift.rpm = s.rpm; m.didShift = 0; E.emit('shift', e.shift); } if (m.didBlow) { e.blow.strength = m.didBlow; E.emit('blowoff', e.blow); m.didBlow = 0; } if (m.didPop) { e.back.strength = m.didPop; E.emit('backfire', e.back); m.didPop = 0; }
    if (s.airTime > 0) { if (this.airV === 0 && s.airTime > 0.2) E.emit('airborne', { speed: s.speed }); this.airV = Math.min(this.airV, s.vel.y); } if (m.landed) { const v = -this.airV; e.land.speed = v; e.land.airTime = m.landed; e.land.hard = Math.min(1, Math.max(0, (v - 2) / 12)); E.emit('land', e.land); m.landed = 0; } if (s.airTime === 0) this.airV = 0;
    if (s.nitroOn !== this.nos) { this.nos = e.nitro.on = s.nitroOn; E.emit('nitro', e.nitro); if (!this.nos && s.nitro < 0.01) E.emit('nitroEmpty', {}); }
    for (const c of this.list) if (c !== p) { c.sim.didShift = c.sim.didBlow = c.sim.didPop = c.sim.landed = 0; }
  }
  /** Last resort for the player's car: broken numbers, endless falls and cars left hanging on something go back to the road. */
  private guard(c: Car, dt: number): void {
    const g = this.game, s = c.state, q = this.good; if (!(g.mode === 'drive' || g.mode === 'event' || g.mode === 'title')) return;
    if (!Number.isFinite(s.pos.x + s.pos.y + s.pos.z + s.vel.x + s.vel.y + s.vel.z + s.quat.x + s.quat.w + s.angVel.y)) { console.warn('Car state was not finite; restored'); if (q.set) { c.sim.w.set(0, 0, 0); c.teleport(_a.set(q.x, q.y, q.z), q.yaw, 0); } return; }
    if (s.grounded === 4 && s.up.y > 0.8 && (this.goodT += dt) > 0.5) { this.goodT = 0; q.x = s.pos.x; q.y = s.pos.y; q.z = s.pos.z; q.yaw = s.yaw; q.set = true; }
    this.perched = s.speed < 1 && s.grounded < 3 && !s.upside && (c.input.throttle > 0.3 || c.input.brake > 0.3 || s.up.y < 0.7) ? this.perched + dt : 0;
    if (s.airTime > 7 || this.perched > 2.5) { this.perched = 0; this.resetToRoad(c, 0); }
  }
  /** What the hands feel through a controller: sliding tyres, ABS, rough ground and hard suspension hits. */
  private hands(c: Car, real: number): void {
    const g = this.game, s = c.state, W = s.wheels; if ((this.quiet -= real) > 0 || (this.feel -= real) > 0 || g.input.device !== 'gamepad' || g.paused || !(g.mode === 'drive' || g.mode === 'event') || s.speed < 2) return; this.feel = 0.08;
    const front = Math.max(W[0]!.slip, W[1]!.slip), rear = Math.max(W[2]!.slip, W[3]!.slip), rough = s.grounded ? Math.min(1, Math.max(...W.map((w) => SURFACES[w.surface]!.bump)) * 30) * Math.min(1, s.speed / 18) : 0, hit = Math.max(...W.map((w) => w.compression)) > 0.93 ? 0.5 : 0;
    const low = Math.min(1, rough * 0.55 + hit + Math.max(0, rear - 1.1) * 0.12), high = Math.min(0.7, Math.max(0, front - 0.85) * 0.28 + (s.brake > 0.3 && Math.min(W[0]!.slipRatio, W[1]!.slipRatio) < -0.1 ? 0.25 : 0) + s.engineLoad * Math.min(1, s.rpm / c.params.engine.redline) * 0.05);
    if (low + high > 0.06) g.input.rumble(low, high, 110);
  }
  update(dt: number, real: number): void {
    const g = this.game, al = Math.max(0, Math.min(1, (g as any).alpha ?? 1)), cam = g.camera.position, night = G.night.value; this.t += dt; void this.wetFx;
    for (const c of this.list) {
      const s = c.state, v = c.visual, L = v.lamps; s.rPos.lerpVectors(c.prev, s.pos, al); s.rQuat.slerpQuaternions(c.prevQ, s.quat, al); c.object.position.copy(s.rPos); c.object.quaternion.copy(s.rQuat); const d2 = s.rPos.distanceToSquared(cam), pl = c === g.player;
      const want = pl ? this.lightsOn : 'auto', on = want === 'off' ? 0 : want === 'high' ? 2 : want === 'on' || night > 0.12 || G.wet.value > 0.5 ? 1 : 0; L.head = on as 0 | 1 | 2; L.tail = on > 0; L.brake += ((s.brake > 0.08 && s.gear >= 0 ? 1 : 0) - L.brake) * Math.min(1, real * 22); L.reverse = s.gear < 0; const bl = this.t % 0.8 < 0.42; L.left = bl && (c.signal === 1 || c.signal === 2); L.right = bl && (c.signal === -1 || c.signal === 2);
      if (!pl || g.mode !== 'garage') v.setLod(pl ? (g.quality.p.carLod as 0 | 1) : d2 < 400 && g.quality.p.carLod === 0 ? 0 : d2 < 3600 ? 1 : 2); v.object.visible = d2 < 640000; if (!v.object.visible) continue; v.update(s, dt); c.object.updateMatrixWorld(true);
      const S = v.sidecar, m = c.object.matrixWorld, hc = v.u.uHeadCol!.value; const facing = _b.copy(cam).sub(s.rPos).normalize().dot(s.fwd); const n0 = (0.25 + night * 0.75) * Math.min(1, 0.12 + d2 / 1600);
      if (on && facing > -0.05) for (const h of S.head) { _a.set(h[0]!, h[1]!, h[2]! + 0.05).applyMatrix4(m); const k = Math.pow(Math.max(0, facing), 1.5) * (on === 2 ? 2.2 : 1.3) * n0 + 0.1; glow.add(_a.x, _a.y, _a.z, hc.r * k, hc.g * k, hc.b * k, 0.22 + 0.55 * Math.max(0, facing)); }
      if (facing < 0.25 && (on || L.brake > 0.1)) for (const h of S.tail) { _a.set(h[0]!, h[1]!, h[2]! - 0.05).applyMatrix4(m); const k = ((on ? 0.25 : 0) + L.brake * 0.6) * (0.35 + 0.65 * night); glow.add(_a.x, _a.y, _a.z, k, k * 0.03, k * 0.02, 0.13 + 0.12 * L.brake); }
    }
    const p = g.player as Car | null; if (p) this.hands(p, real); if (p && g.mode !== 'garage') { const L = p.visual.lamps; setHeadlights(L.head ? p.object : null, p.lamp, L.head ? 1.25 : 0, L.head === 2 ? 1.4 : 0); } else if (g.mode !== 'garage') setHeadlights(null);
    // Cache edge-triggered shifts for the next physics step. CarSim consumes each once.
    if(p&&g.input.context==='drive'&&!g.settings.v.autoGear){
      if(g.input.pressed('shiftUp'))p.input.shiftUp=true;
      if(g.input.pressed('shiftDown'))p.input.shiftDown=true;
    }
    if (g.input.pressed('lights') && (g.mode === 'drive' || g.mode === 'event')) { this.lightsOn = this.lightsOn === 'auto' ? 'high' : this.lightsOn === 'high' ? 'off' : 'auto'; }
  }
  lateUpdate(): void { glow.flush(); void this.turn; }
}
