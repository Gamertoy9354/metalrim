// System 'camera'. Chase views with speed, slide and impact feel, on-board views, cinematic road-side cuts, orbit, crash and photo.
import { Matrix4, Quaternion, Vector3 } from 'three';
import type { PerspectiveCamera } from 'three';
import type { Game } from '../core/contracts/game.ts';
import type { CameraApi, CameraMode } from '../core/contracts/systems.ts';
import type { RenderPipeline } from '../render/pipeline.ts';
import type { Solid } from '../world/core/obstacles.ts';
import type { Car } from '../vehicles/vehicles.ts';

const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v), damp = (r: number, dt: number): number => 1 - Math.exp(-r * dt), sm = (a: number, b: number, v: number): number => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const CYCLE: CameraMode[] = ['chase', 'far', 'hood', 'bumper', 'cockpit'];
type Shot = { pos: Vector3; target: Vector3; fov: number; roll: number };
const _d = new Vector3(), _u = new Vector3(), _q = new Quaternion(), _m = new Matrix4(), near: Solid[] = [], UP = new Vector3(0, 1, 0);
export class CameraSystem implements CameraApi {
  readonly name = 'camera'; mode: CameraMode = 'chase'; private game!: Game; private cam!: PerspectiveCamera; private shot: Shot = { pos: new Vector3(), target: new Vector3(), fov: 62, roll: 0 }; private from: Shot = { pos: new Vector3(), target: new Vector3(), fov: 62, roll: 0 }; private blend = 0; private blendT = 0;
  private yaw = 0; private dist = 5.6; private height = 1.6; private roll = 0; private fov = 62; private trauma = 0; private kickV = 0; private kickT = 0; private time = 0; private look = 0; private lookY = 0; private cut = true; private fn: ((s: Shot, dt: number, t: number) => void) | null = null; private fnT = 0; private prevMode: CameraMode = 'chase'; private vis: Car | null = null;
  private cine = { until: 0, kind: 0, pos: new Vector3(), side: 1 }; /** orbit and photo: angles, distance, height, field of view; the UI may write to them */ readonly orbit = { yaw: 2.4, pitch: 0.16, dist: 6.4, fov: 42, x: 0, y: 0.6, z: 0, roll: 0, auto: 0.12 }; private smG = new Vector3(); private boost = 0; private eyeY = 0; private lean = 0;
  init(game: Game): void {
    this.game = game; this.cam = game.camera; const E = game.events; E.on('impact', (e) => { if (e.id === game.player?.id) this.shake(clamp((e.info.dv - 0.8) * 0.055, 0, 0.9), 400); }); E.on('land', (e) => this.shake(e.hard * 0.8, 300)); E.on('shake', (e) => { const k = e.pos ? 1 / (1 + e.pos.distanceToSquared(this.cam.position) / 900) : 1; this.shake(e.strength * k, e.ms); }); E.on('reset', () => { this.cut = true; }); E.on('carChanged', () => { this.cut = true; }); E.on('nitro', (e) => { if (e.on) this.kick(7, 260); });
  }
  set(mode: CameraMode, ms = 450): void { if (mode === this.mode) return; this.start(ms); this.mode = mode; this.cine.until = 0; if (CYCLE.includes(mode)) this.prevMode = mode; this.game.events.emit('camera', { mode }); if (mode === 'photo' || mode === 'orbit') { const p = this.game.player; if (p) this.orbit.yaw = Math.atan2(this.cam.position.x - p.state.rPos.x, this.cam.position.z - p.state.rPos.z); } }
  cycle(): void { const i = CYCLE.indexOf(this.mode); const m = CYCLE[(i + 1) % CYCLE.length]!; this.set(m, 0); this.cut = true; (this.game.settings.v as any).camera = m; }
  shake(s: number, _ms: number): void { this.trauma = Math.min(1, Math.max(this.trauma, s * this.game.settings.v.shake)); }
  kick(f: number, ms: number): void { this.kickV = f; this.kickT = ms / 1000; }
  script(fn: (c: Shot, dt: number, t: number) => void, ms = 500): void { this.start(ms); this.fn = fn; this.fnT = 0; }
  release(ms = 500): void { if (ms > 0) this.start(ms); else { this.cut = true; this.blend = 0; } this.fn = null; if (this.mode === 'crash') this.mode = this.prevMode; }
  private start(ms: number): void { this.from.pos.copy(this.shot.pos); this.from.target.copy(this.shot.target); this.from.fov = this.shot.fov; this.from.roll = this.shot.roll; this.blend = ms / 1000; this.blendT = 0; if (ms <= 0) this.cut = true; }
  private floor(p: Vector3, y: number, min: number): void { const g = this.game.world?.ground; if (g) p.y = Math.max(p.y, g.height(p.x, p.z, y + 2.5) + min); }
  /** Pulls the camera in when a building stands between it and the car. */
  private clear(from: Vector3, to: Vector3): void {
    const S = (this.game.world as any)?.solids; if (!S) return; const n = S.near(to.x, to.z, 1.5, near); let t = 1; for (let i = 0; i < n; i++) { const s = near[i]!; if (s.kind !== 0 || s.y1 < to.y) continue; const c = Math.cos(s.yaw), q = Math.sin(s.yaw), lx = (x: number, z: number): number => (x - s.x) * c - (z - s.z) * q, lz = (x: number, z: number): number => (x - s.x) * q + (z - s.z) * c, ax = lx(from.x, from.z), az = lz(from.x, from.z), bx = lx(to.x, to.z), bz = lz(to.x, to.z), hx = s.a + 0.35, hz = s.b + 0.35; let lo = 0, hi = 1; for (const [a, b, h] of [[ax, bx, hx], [az, bz, hz]] as const) { const d = b - a; if (Math.abs(d) < 1e-5) { if (Math.abs(a) > h) hi = -1; continue; } const t0 = (-h - a) / d, t1 = (h - a) / d; lo = Math.max(lo, Math.min(t0, t1)); hi = Math.min(hi, Math.max(t0, t1)); } if (hi > lo && lo > 0) t = Math.min(t, lo); }
    if (t < 1) { const y = to.y; to.lerpVectors(from, to, Math.max(0.15, t)); to.y = Math.max(to.y, y - 0.3); }
  }
  lateUpdate(dt: number, real: number): void {
    const g = this.game, p = g.player as Car | null, S = this.shot, step = g.paused ? real : dt; this.time += real; if (!p && !this.fn) return; if (p && this.vis !== p) { this.vis = p; this.cut = true; }
    if (this.fn) { this.fnT += real; this.fn(S, real, this.fnT); } else if (p) this.frame(p, step, real);
    if (this.mode !== 'photo' && this.mode !== 'orbit' && !this.fn) { if (this.kickT > 0) this.kickT -= real; else this.kickV *= Math.exp(-real * 5); }
    this.trauma = Math.max(0, this.trauma - real * 1.5); const c = this.cam; let pos = S.pos, tgt = S.target, fov = S.fov + (this.fn ? 0 : this.kickV), roll = S.roll;
    if (this.blend > 0) { this.blendT += real / this.blend; const k = sm(0, 1, this.blendT); if (this.blendT >= 1) this.blend = 0; else { pos = _d.lerpVectors(this.from.pos, S.pos, k); tgt = _u.lerpVectors(this.from.target, S.target, k); fov = this.from.fov + (fov - this.from.fov) * k; roll = this.from.roll + (roll - this.from.roll) * k; } }
    c.position.copy(pos); _m.lookAt(pos, tgt, UP); c.quaternion.setFromRotationMatrix(_m); const T = this.trauma * this.trauma, t = this.time * 31, sh = T * 0.075; _q.set(Math.sin(t * 1.3) * sh, Math.sin(t * 1.7 + 2) * sh, Math.sin(t * 1.1 + 4) * sh * 1.3 + Math.sin(-roll / 2), 1).normalize(); c.quaternion.multiply(_q);
    const v = 2 * Math.atan(Math.tan((fov * Math.PI) / 360) / Math.max(1, Math.min(1.25, 1.78 / Math.max(0.8, c.aspect)))) * (180 / Math.PI); void v; const f = Math.min(108,fov * (c.aspect < 1.2 ? 1.25 : 1) * (this.fn || g.mode === 'title' || this.mode === 'photo' ? 1 : g.settings.v.fov)); if (Math.abs(c.fov - f) > 0.01) { c.fov = f; c.updateProjectionMatrix(); } c.updateMatrixWorld();
    const pipe = g.get<RenderPipeline>('render') as any; if (this.cut) { pipe?.composite?.resetEye?.(); this.cut = false; } if (pipe?.accent) { const s = p?.state; pipe.accent.blur = s && !this.fn && (g.mode === 'drive' || g.mode === 'event') ? clamp(sm(38, 95, s.speed) * 0.62 + (s.nitroOn ? 0.3 : 0), 0, 0.85) : 0; }
  }
  private frame(p: Car, dt: number, real: number): void {
    const s = p.state, S = this.shot, g = this.game, L = g.input.look, m = this.mode, side = p.visual.sidecar, onboard = m === 'hood' || m === 'bumper' || m === 'cockpit' || m === 'wheel'; p.visual.setInterior(m === 'cockpit'); const drive = g.mode === 'drive' || g.mode === 'event' || g.mode === 'crash'; const back = drive && g.input.held('lookBack');
    const lk = (drive ? L.x : 0) * 1.9 + (back ? Math.PI : 0); this.look += (lk - this.look) * (back || Math.abs(this.look - lk) > 2.5 ? 1 : damp(9, real)); this.lookY += ((drive ? L.y : 0) - this.lookY) * damp(9, real);
    if (m === 'photo' || m === 'orbit' || m === 'top') { const o = this.orbit; if (m === 'orbit') o.yaw += real * o.auto; const cp = Math.cos(o.pitch), d = m === 'top' ? 40 : o.dist; S.target.set(s.rPos.x + o.x, s.rPos.y + o.y, s.rPos.z + o.z); if (m === 'top') { S.pos.set(s.rPos.x, s.rPos.y + 46, s.rPos.z - 14); } else S.pos.set(S.target.x + Math.sin(o.yaw) * cp * d, S.target.y + Math.sin(o.pitch) * d, S.target.z + Math.cos(o.yaw) * cp * d); this.floor(S.pos, s.rPos.y, 0.15); S.fov = o.fov; S.roll = o.roll; return; }
    if (m === 'cinematic') return this.cinema(p, dt); const sp = s.speed;
    if (onboard) {
      const o = m === 'cockpit' ? side.eye : m === 'hood' ? side.hoodCam : m === 'bumper' ? side.bumperCam : [side.wheels[0]![0]! + 0.75, 0.55, side.wheels[0]![2]! + 1.3]; this.smG.x += (clamp(s.gLat, -2, 2) - this.smG.x) * damp(7, real); this.smG.z += (clamp(s.gLong, -2, 2) - this.smG.z) * damp(7, real); const gk = m === 'cockpit' ? 0.03 : 0;
      S.pos.set(o[0]! - this.smG.x * gk, o[1]!, o[2]! - this.smG.z * gk).applyQuaternion(s.rQuat).add(s.rPos); const a = this.look - s.steer * (m === 'cockpit' ? 0.16 : 0.05) - clamp(s.slipAngle, -0.6, 0.6) * 0.45; if (m === 'wheel') _d.set(-0.35, -0.12, -1); else _d.set(Math.sin(a), -0.045 + this.lookY * 0.3, Math.cos(a)); _d.applyQuaternion(s.rQuat); S.target.copy(S.pos).addScaledVector(_d, 10); S.fov = (m === 'cockpit' ? 66 : 70) + sm(10, 90, sp) * 14; S.roll = -Math.atan2(s.left.y, 1) * 0.75; return;
    }
    // chase: hangs behind the direction of travel, swings out in slides, sinks and widens with speed
    const far = m === 'far', len = side.box.half[2]! * 2, base = (far ? 7.6 : 5.1) + (len - 4.4) * 0.8, travel = sp > 4 && s.vLong > -2 ? Math.atan2(s.vel.x, s.vel.z) : s.yaw; let want = s.yaw; if (sp > 4) { const d = Math.atan2(Math.sin(travel - s.yaw), Math.cos(travel - s.yaw)); want = s.yaw + clamp(d, -1.3, 1.3) * 0.62 * sm(4, 12, sp); } if (s.vLong < -3 && s.throttle > 0.3) want = s.yaw + Math.PI * 0;
    if (this.cut) { this.yaw = want; this.dist = base; this.fov = 60; this.roll = 0; this.boost = 0; this.eyeY = s.rPos.y; this.lean = 0; }
    // The head turns a little into the corner, and the eye does not copy every bump: the body is seen to move on its springs.
    this.lean += (clamp(s.yawRate, -0.9, 0.9) * 0.16 * sm(5, 18, sp) * (s.drifting ? 0.3 : 1) - this.lean) * damp(3.2, dt); this.eyeY += s.vel.y * dt; this.eyeY += (s.rPos.y - this.eyeY) * damp(s.grounded ? 9 : 5, dt); this.eyeY = s.rPos.y + clamp(this.eyeY - s.rPos.y, -0.35, 0.35); let e = want - this.yaw; e = Math.atan2(Math.sin(e), Math.cos(e)); this.yaw += e * damp(3.4 + Math.min(4.5, sp * 0.12), dt);
    this.boost += ((s.nitroOn ? 1 : 0) - this.boost) * damp(s.nitroOn ? 6 : 2.5, dt); this.dist += (base + clamp(s.gLong, -1.2, 1.4) * 0.42 + this.boost * 0.5 + sm(20, 90, sp) * 0.35 - this.dist) * damp(5, dt); this.height += ((far ? 2.15 : 1.5) + (side.bounds.max[1]! - 1.3) * 0.9 - sm(20, 90, sp) * 0.2 - this.height) * damp(4, dt);
    const a = this.yaw + this.look, gaze = a + this.lean, x = Math.sin(a), z = Math.cos(a), pitch = clamp(s.fwd.y, -0.5, 0.5) * (s.grounded ? 0.75 : 0.15); S.pos.set(s.rPos.x - x * this.dist, this.eyeY + this.height - pitch * this.dist * 0.9 + this.lookY * 1.6, s.rPos.z - z * this.dist); this.floor(S.pos, s.rPos.y, 0.55); _u.set(s.rPos.x, s.rPos.y + 1.1, s.rPos.z); this.clear(_u, S.pos);
    S.target.set(s.rPos.x + Math.sin(gaze) * 3.2, this.eyeY + 1.0 + pitch * 2.2 + (side.bounds.max[1]! - 1.3) * 0.5, s.rPos.z + Math.cos(gaze) * 3.2); this.fov += (58 + sm(8, 95, sp) * 24 + this.boost * 6 - this.fov) * damp(4, dt); S.fov = this.fov; this.roll += (clamp(s.gLat, -1.5, 1.5) * -0.012 - clamp(s.slipAngle, -0.8, 0.8) * 0.035 - this.roll) * damp(4, dt); S.roll = this.roll; if (s.wheels[0]!.surface > 6 && s.grounded) this.trauma = Math.max(this.trauma, Math.min(0.22, sp * 0.008)); if (sp > 32 && s.grounded) this.trauma = Math.max(this.trauma, sm(32, 105, sp) * 0.24);
  }
  private cinema(p: Car, dt: number): void {
    if (this.game.mode === 'title' && this.game.get('ui')) {
      // Track the front quarter and leave room on the left for the title menu.
      const s = p.state, shot = this.shot, t = this.time * 0.23;
      const side = 2.9 + 0.45 * Math.sin(t), front = 4.2 + 0.45 * Math.cos(t);
      shot.pos.set(side, 1.02 + 0.27 * Math.sin(t), front).applyQuaternion(s.rQuat).add(s.rPos);
      this.floor(shot.pos, s.rPos.y, 0.45);
      shot.target.copy(s.rPos);
      shot.target.y += 0.65;
      this.clear(shot.target, shot.pos);
      const offset = this.cam.aspect > 1 ? 0.21 : 0;
      shot.target.x -= (shot.pos.z - s.rPos.z) * offset;
      shot.target.z += (shot.pos.x - s.rPos.x) * offset;
      shot.fov = 46;
      shot.roll = 0;
      return;
    }
    const s = p.state, S = this.shot, c = this.cine; c.until -= dt; const d = S.pos.distanceTo(s.rPos); if (c.until <= 0 || (c.kind === 0 && d > 75)) { c.until = 5 + Math.random() * 4; c.kind = Math.floor(Math.random() * 4); c.side = Math.random() < 0.5 ? -1 : 1; this.cut = true; if (c.kind === 0) { const a = 14 + s.speed * 2; c.pos.copy(s.rPos).addScaledVector(s.fwd, a).addScaledVector(s.left, c.side * (4.5 + Math.random() * 3)); c.pos.y += 0.6 + Math.random() * 2.4; this.floor(c.pos, s.rPos.y, 0.7); } }
    const t = c.until; if (c.kind === 0) { S.pos.copy(c.pos); S.target.copy(s.rPos); S.target.y += 0.6; S.fov = clamp(2.3 * Math.atan(3.2 / Math.max(4, d)) * 57.3, 14, 60); S.roll = 0; return; } const k = c.side, o = c.kind === 1 ? [k * 2.6, 0.75, 3.6 - t * 0.12] : c.kind === 2 ? [k * (3.4 + t * 0.15), 1.5, -4.6] : [k * 1.7, 0.42, -2.6 + t * 0.1]; S.pos.set(o[0]!, o[1]!, o[2]!).applyQuaternion(s.rQuat).add(s.rPos); this.floor(S.pos, s.rPos.y, 0.3); S.target.copy(s.rPos).addScaledVector(s.fwd, c.kind === 3 ? 4 : 0.4); S.target.y += 0.65; S.fov = c.kind === 3 ? 62 : 44; S.roll = 0;
  }
}
