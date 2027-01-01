// System 'traffic': the other people on the road. Kinematic lane followers until somebody hits them, then free rigid bodies.
import { BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh, Matrix4, Object3D, Quaternion, Vector3 } from 'three';
import type { Game, TrafficCarView } from '../core/contracts/game.ts';
import type { TrafficApi } from '../core/contracts/systems.ts';
import type { ImpactInfo } from '../core/contracts/vehicle.ts';
import type { RoadHit } from '../core/contracts/world.ts';
import { glow } from '../fx/glow.ts';
import type { RigidBox } from '../physics/body.ts';
import { LooseBody, type PhysicsWorld } from '../physics/world.ts';
import { G } from '../render/globals.ts';
import { castShadow } from '../render/shadows.ts';
import { armsOf, signalState } from '../world/core/features.ts';
import type { RoadNetwork } from '../world/roads/network.ts';
import { StreetIndex, type StreetSpace } from '../world/core/streets.ts';
import { edgeAt } from '../world/core/features.ts';
import { lanesOf, type Pose, Walker } from '../world/roads/walker.ts';
import { centreZ, loadTraffic, trafficModels, type TrafficModel } from './models.ts';
import { blobsMaterial, trafficMaterial } from './shader.ts';

const MAX = 140, PARK = 200, /** seconds a car takes to appear */ APPEAR = 0.8, sm = (a: number, b: number, v: number): number => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }, clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v), pose = (): Pose => ({ x: 0, y: 0, z: 0, fx: 0, fz: 1 });
const P = pose(), Q = pose(), P2 = pose(), _m = new Matrix4(), _q = new Quaternion(), _s = new Vector3(1, 1, 1), _p = new Vector3(), _c = new Color(), _z = new Matrix4().makeScale(0, 0, 0);
let ids = 1000;
export class TrafficCar implements TrafficCarView {
  space?:StreetSpace;
  id = ids++; pos = new Vector3(); vel = new Vector3(); yaw = 0; half: [number, number, number]; model: number; wrecked = false; kind: TrafficCarView['kind']; readonly m: TrafficModel; readonly body = new LooseBody(); readonly walk: Walker; v = 0; acc = 0; want = 14; pace = 1; color = new Color(); spin = 0; signal = 0; think = 0; brake = 0; scare = 0; dent = [0, 0, 0, 0, 0, 0, 0, 0]; dents = 0; damage = 0; hazard = false; seen = 0; /** 0 = not there yet, 1 = fully visible */ vis = 1; age = 0; stuck = 0; hornT = 0; /** last car that touched it */ by = -1; smoke = 0; pitch = 0; gy = 0; prev = new Vector3(); prevQ = new Quaternion();
  constructor(model: number, m: TrafficModel, net: RoadNetwork) { this.model = model; this.m = m; this.half = m.half; this.kind = m.kind; this.walk = new Walker(net); const b = this.body; b.setMass(m.mass, m.half[0], m.half[1], m.half[2]); b.id = this.id; b.kind = 'traffic'; }
}
export class TrafficSystem implements TrafficApi {
  private parking!:StreetIndex;
  private spots=new Set<StreetSpace>();
  private parkTimer=0;
  /** Parking spaces in range whose fate is settled: taken or free until the player has left, so none is ever filled in front of the player. */
  private decided=new Set<StreetSpace>();
  private parkX=1e9;private parkZ=1e9;
  private sedans:number[]=[];
  readonly name = 'traffic'; readonly views: TrafficCar[] = []; density = 1; private game!: Game; private net!: RoadNetwork; private phys!: PhysicsWorld; private models = trafficModels(); private meshes: { mesh: InstancedMesh; col: InstancedBufferAttribute; lamp: InstancedBufferAttribute; fx: InstancedBufferAttribute; d1: InstancedBufferAttribute; d2: InstancedBufferAttribute; n: number }[][] = []; private blobs!: InstancedMesh; private sig = new Map<number, number>(); private hit: RoadHit = { edge: 0, dist: 0, along: 0, lateral: 0, x: 0, y: 0, z: 0, heading: 0, onRoad: false }; private pool: TrafficCar[][] = []; private spawnT = 0; private t = 0; private total = 0; private horn = { id: 0, on: true };
  async init(game: Game): Promise<void> {
    await loadTraffic();
    this.game = game; this.phys = game.get<PhysicsWorld>('physics')!; this.net = game.world!.roads as unknown as RoadNetwork; const I = this.net.I, arms = armsOf(I); for (const n of I.nodes) { if (n.c !== 1) continue; const l = arms.get(n.id) ?? [], ref = l[0]; if (!ref) continue; for (const a of l) this.sig.set(a.e * 2 + a.end, n.id * 2 + (Math.abs(a.fx * ref.fx + a.fz * ref.fz) > 0.7 ? 0 : 1)); }
    this.parking=new StreetIndex(I,true);
    this.sedans=this.models.map((m,i)=>m.kind==='civil'&&m.weight>0&&m.half[2]<2.6?i:-1).filter(i=>i>=0);
    game.settings.onChange(k=>{
      if(k==='traffic'||k==='parked'){
        this.parkTimer=0;this.spawnT=0;this.parkX=1e9;
        if(k==='traffic'&&game.player)this.seed();
      }
    });
    game.quality.onChange(()=>{this.parkTimer=0;this.parkX=1e9;});
    const mat = trafficMaterial(); for (const m of this.models) { this.pool.push([]); this.total += m.weight; const row: (typeof this.meshes)[number] = []; m.lods.forEach((g0, l) => { const g = new BufferGeometry(); for (const k of ['position', 'nrm', 'dat']) g.setAttribute(k, g0.getAttribute(k)); g.setIndex(g0.getIndex()); const at = (name: string): InstancedBufferAttribute => { const a = new InstancedBufferAttribute(new Float32Array(MAX * 4), 4); a.setUsage(DynamicDrawUsage); g.setAttribute(name, a); return a; }; const q = { col: at('iCol'), lamp: at('iLamp'), fx: at('iFx'), d1: at('iDent'), d2: at('iDent2') }; const mesh = new InstancedMesh(g, mat, MAX); mesh.frustumCulled = false; mesh.instanceMatrix.setUsage(DynamicDrawUsage); mesh.count = 0; mesh.name = `traffic ${m.id} ${l}`; if (l === 0) castShadow(mesh, 'dynamic'); game.scene.add(mesh); row.push({ mesh, ...q, n: 0 }); }); this.meshes.push(row); }
    const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(new Float32Array([-1, 0, -1, -1, 0, 1, 1, 0, 1, 1, 0, -1]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]); this.blobs = new InstancedMesh(g, blobsMaterial(), MAX); this.blobs.frustumCulled = false; this.blobs.renderOrder = 1; game.scene.add(this.blobs); void Object3D;
    game.events.on('reset', (e) => this.clear(e.pos.x, e.pos.z, 14));
  }
  private get target(): number { const g = this.game, u = (g.world as any)?.urban ?? 0.5, h = (g.get('environment') as any)?.hour ?? 12, rush = h > 6.5 && h < 21 ? 1 : h > 23 || h < 5 ? 0.55 : 0.8; return Math.min(76, Math.round(g.quality.p.traffic * this.density * ((g.settings.v as any).traffic ?? 1) * (0.5 + 0.5 * u) * rush)); }
  private take(k: number): TrafficCar { const c = this.pool[k]!.pop() ?? new TrafficCar(k, this.models[k]!, this.net); c.wrecked = false; c.v = 0; c.acc = 0; c.scare = 0; c.dent.fill(0); c.dents = 0; c.damage = 0; c.hazard = false; c.age = 0; c.stuck = 0; c.signal = 0; c.by = -1; c.smoke = 0; c.brake = 0; c.vis = 0; const b = c.body; b.kin = true; b.asleep = false; b.still = 0; b.w.set(0, 0, 0); return c; }
  private drop(i: number): void { const c = this.views[i]!; if(c.space){this.spots.delete(c.space);c.space=undefined;}this.phys.removeLoose(c.body); this.views[i] = this.views[this.views.length - 1]!; this.views.pop(); this.pool[c.model]!.push(c); }
  clear(x: number, z: number, r: number): void { for (let i = this.views.length - 1; i >= 0; i--) { const c = this.views[i]!; if ((c.pos.x - x) ** 2 + (c.pos.z - z) ** 2 < r * r) this.drop(i); } }
  seed(): void { const p = this.game.player?.state.pos ?? this.game.camera.position, n = this.target; for (let k = 0; k < n * 6 && this.views.length-this.spots.size < n; k++) if (this.spawn(p, 26, 340, true)) this.views[this.views.length - 1]!.vis = 1; }
  /** Could the player see something appear or vanish here? */
  private inView(x: number, z: number, near = 210): boolean { const c = this.game.camera, e = c.matrixWorld.elements, dx = x - c.position.x, dz = z - c.position.z, f = -(dx * e[8]! + dz * e[10]!), s = Math.abs(dx * e[0]! + dz * e[2]!); return f > -8 && f < near && s < 12 + Math.max(0, f) * 1.25; }
  private populate(p:Vector3){
    const g=this.game,limit=Math.round(Math.min(56,g.quality.p.parked*.6*g.settings.v.parked*this.density));
    let moving=this.views.length-this.spots.size;
    const target=this.target;
    for(let i=this.views.length-1;i>=0;i--){
      const c=this.views[i];
      if(c.space){
        if(this.spots.size>limit || c.pos.distanceToSquared(p)>(PARK+12)**2)this.drop(i);
      }else if(moving>target && (target===0 || !this.inView(c.pos.x,c.pos.z) && c.pos.distanceToSquared(p)>45**2)){
        this.drop(i);moving--;
      }
    }
    if(!this.sedans.length)return;
    // After a jump to another place everything is settled at once; otherwise only what comes into range, far away.
    const fresh=(p.x-this.parkX)**2+(p.z-this.parkZ)**2>70**2;this.parkX=p.x;this.parkZ=p.z;
    if(fresh)this.decided=new Set(this.spots);
    const I=this.net.I,near=this.parking.nearby(p.x,p.z,PARK),share=limit/Math.max(1,near.length);
    for(const o of this.decided)if((p.x-o.x)**2+(p.z-o.z)**2>(PARK+12)**2&&!this.spots.has(o))this.decided.delete(o);
    for(const o of near){
      if(this.decided.has(o))continue;this.decided.add(o);
      if(this.spots.size>=limit||o.seed/65535>share||(p.x-o.x)**2+(p.z-o.z)**2<14**2)continue;
      const {x,y,z,fx,fz}=edgeAt(I,o.edge,o.at,o.lateral);
      if(this.views.some(c=>(c.pos.x-x)**2+(c.pos.z-z)**2<5.6**2))continue;
      const c=this.take(this.sedans[o.seed%this.sedans.length]),b=c.body;
      this.spots.add(o);c.space=o;if(fresh)c.vis=1;c.pitch=0;c.spin=0;
      c.color.set(c.m.colors[(o.seed>>3)%c.m.colors.length]);
      const dir=o.side>0&&I.profiles[I.ep[o.edge]].lanesB?-1:1;
      c.pos.set(x,g.world!.ground.height(x,z,y+1),z);c.yaw=Math.atan2(fx*dir,fz*dir);
      c.vel.setScalar(0);b.v.setScalar(0);b.q.setFromAxisAngle(_p.set(0,1,0),c.yaw);b.axes();
      const cz=centreZ(c.m);
      b.p.set(x+b.fx*cz,c.pos.y+c.half[1],z+b.fz*cz);c.prev.copy(b.p);c.prevQ.copy(b.q);
      b.onHit=(i,by,woke)=>this.onHit(c,i,by,woke);
      this.views.push(c);this.phys.addLoose(b);
    }
  }
  private spawn(p: Vector3, r0: number, r1: number, any: boolean): boolean {
    const cam = this.game.camera, pl = this.game.player, ahead = pl && pl.state.speed > 12 && Math.random() < 0.72 ? Math.atan2(pl.state.vel.x, pl.state.vel.z) + (Math.random() - 0.5) * 1.5 : Math.random() * 6.283, r = r0 + (r1 - r0) * Math.sqrt(Math.random()), x = p.x + Math.sin(ahead) * r, z = p.z + Math.cos(ahead) * r, h = this.hit; if (!this.net.nearest(x, z, 55, h, undefined)) return false; const I = this.net.I, prof = I.profiles[I.ep[h.edge]!]!; if (prof.cls === 'pier' || prof.cls === 'runway' || prof.cls === 'track') return false; const L = lanesOf(I, h.edge), nf = L.f.length, nb = L.b.length; if (nf + nb < 2 && Math.random() < 0.6) return false; let l = Math.floor(Math.random() * (nf + nb)); const dir = l < nf ? 1 : -1; if (dir < 0) l -= nf;
    let w = Math.random() * this.total, k = 0; while (k < this.models.length - 1 && (w -= this.models[k]!.weight) > 0) k++; const m = this.models[k]!; if (m.half[2] > 4 && prof.laneW < 3.1) return false; const c = this.take(k); c.walk.start(h.edge, dir, l, h.along); c.walk.pose(0, P); const dx = P.x - p.x, dz = P.z - p.z, d = Math.hypot(dx, dz);
    if (d < r0 || (!any && this.inView(P.x, P.z)) || (!any && d < 150 && (P.x - cam.position.x) * cam.matrixWorld.elements[8]! + (P.z - cam.position.z) * cam.matrixWorld.elements[10]! < 0) || this.views.some((o) => (o.pos.x - P.x) ** 2 + (o.pos.z - P.z) ** 2 < (o.half[2] + m.half[2] + 7) ** 2)) { this.pool[k]!.push(c); return false; }
    c.pace = (0.82 + Math.random() * 0.34) * m.fast; c.color.set(m.colors[Math.floor(Math.random() * m.colors.length)]!); c.v = c.walk.limit * c.pace * 0.8; if (c.walk.toEnd < 40) c.v *= 0.5; c.gy = 0; this.kin(c, 0); c.prev.copy(c.body.p); c.prevQ.copy(c.body.q); c.body.onHit = (i, by, woke) => this.onHit(c, i, by, woke); this.views.push(c); this.phys.addLoose(c.body); return true;
  }
  /** Writes the pose of a lane follower into its body. */
  private kin(c: TrafficCar, dt: number): void {
    const b = c.body, w = c.walk; w.pose(0, P); const f = w.pose(c.half[2] * 0.7, P2); const dy = f ? (P2.y - P.y) / (c.half[2] * 0.7) : 0; c.pitch += (Math.atan(dy) - c.pitch) * (dt ? Math.min(1, dt * 8) : 1); const yaw = Math.atan2(P.fx, P.fz) + clamp(w.offTarget - w.off, -1, 1) * 0.045 * Math.min(1, c.v * 0.2); const cz = centreZ(c.m), cp = Math.cos(c.pitch), sp = Math.sin(c.pitch), fx = Math.sin(yaw) * cp, fz = Math.cos(yaw) * cp; _q.set(-Math.sin(c.pitch / 2), 0, 0, Math.cos(c.pitch / 2)); b.q.set(0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)).multiply(_q); b.axes(); const nod = clamp(c.acc, -5, 3) * 0; void nod;
    b.p.set(P.x + fx * cz, P.y + sp * cz + c.half[1], P.z + fz * cz); b.v.set(fx * c.v, sp * c.v, fz * c.v); b.w.set(0, 0, 0); c.pos.set(P.x, P.y, P.z); c.vel.copy(b.v); c.yaw = yaw;
  }
  private onHit(c: TrafficCar, i: ImpactInfo, by: RigidBox, woke: boolean): void {
    const pl = this.game.player; if (pl && by.id === pl.id) c.by = by.id; c.damage += i.dv; const k = Math.min(0.75, i.dv * 0.032); if (i.dv > 1) { const j = c.dents++ % 2, o = j * 4, d = c.dent; const z = i.local.z + centreZ(c.m); d[o] = i.local.x; d[o + 1] = z; d[o + 2] = clamp((d[o + 2] ?? 0) * 0.4 + i.localDir.x * k, -0.8, 0.8); d[o + 3] = clamp((d[o + 3] ?? 0) * 0.4 + i.localDir.z * k, -0.9, 0.9); }
    const was = c.wrecked; if (woke) c.age = 0; if (c.damage > 4.5 && !was) { c.wrecked = true; c.hazard = Math.random() < 0.6; c.smoke = c.damage > 11 ? 1 : 0.4; if (c.by >= 0) this.game.events.emit('takedown', { otherId: c.id, kind: c.kind === 'police' ? 'police' : 'traffic', pos: c.pos, speed: i.speed }); this.alert('crash', c.pos, 60); } else if (was && i.dv > 6) c.smoke = 1;
    if (c.damage > 2 && i.dv > 3) this.game.events.emit('shake', { strength: 0.02, ms: 100, pos: c.pos });
  }
  wreck(id: number, j?: Vector3, at?: Vector3): void { const c = this.views.find((v) => v.id === id); if (!c) return; const b = c.body; b.kin = false; b.asleep = false; b.still = 0; c.wrecked = true; c.damage = 20; c.smoke = 1; if (j) b.impulse(at?.x ?? b.p.x, at?.y ?? b.p.y - 0.4, at?.z ?? b.p.z, j.x, j.y, j.z); }
  blast(pos: Vector3, r: number, dv: number): number { let n = 0; for (const c of this.views) { const dx = c.pos.x - pos.x, dz = c.pos.z - pos.z, d = Math.hypot(dx, dz) || 1; if (d > r) continue; const k = c.m.mass * dv * (1 - (d / r) * 0.7); _p.set((dx / d) * k, k * 0.75, (dz / d) * k); this.wreck(c.id, _p, new Vector3(c.pos.x - (dx / d) * 1.2, c.pos.y + 0.2, c.pos.z - (dz / d) * 1.2)); n++; } return n; }
  alert(kind: 'siren' | 'horn' | 'crash', pos: Vector3, r: number): void { for (const c of this.views) if (!c.wrecked && c.pos.distanceToSquared(pos) < r * r) { if (kind === 'crash') { c.scare = Math.max(c.scare, 2 + Math.random() * 2); } else { const s = this.game.player?.state; const ahead = s ? (c.pos.x - pos.x) * s.fwd.x + (c.pos.z - pos.z) * s.fwd.z : 1; if (ahead > 0) c.walk.offTarget = -0.9; c.think = Math.max(c.think, 0); } } }

  private decide(c: TrafficCar, dt: number): void {
    const w = c.walk, v = c.v, lim = w.limit * c.pace; let a = 1.6 * (1 - Math.pow(v / Math.max(2, lim), 4)); const see = 12 + v * 2.2; const bend = w.safeSpeed(Math.min(70, see), 3.2, 2.6, P, Q); if (v > bend) a = Math.min(a, (bend - v) * 1.2);
    // signals and junctions
    const L = w.leg, end = L.dir > 0 ? 1 : 0, te = w.toEnd; if (te > 0 && te < see) { const s = this.sig.get(L.e * 2 + end); if (s !== undefined) { const st = signalState(s >> 1, s & 1, G.time.value); if (st === 2 || (st === 1 && te > v * 1.1)) { const d = Math.max(0.3, te - 1.6); a = Math.min(a, (-v * v) / (2 * d) - (d < 2 ? 1 : 0)); } } else if (w.n > 1 && L.gap > 7 && w.net_speed(1) >= w.limit && te < 26) a = Math.min(a, (7 - v) * 0.6); }
    // whoever is in front, along the own path
    const fx = Math.sin(c.yaw), fz = Math.cos(c.yaw); let gap = 1e9, vl = 0, who: TrafficCar | null = null; const test = (x: number, z: number, vx: number, vz: number, hl: number, hw: number, o: TrafficCar | null): void => { const dx = x - c.pos.x, dz = z - c.pos.z, al = dx * fx + dz * fz; if (al < 0.5 || al > see + 12 || al > gap + 8) return; const lat = Math.abs(dx * fz - dz * fx); if (lat > 3 + al * 0.45) return; if (w.pose(al, P2) || al < te + 4) { const ex = x - P2.x, ez = z - P2.z, off = Math.abs(ex * P2.fz - ez * P2.fx); if (off > c.half[0] + hw + 0.25) return; const g = al - c.half[2] - hl; if (g < gap) { gap = g; vl = vx * P2.fx + vz * P2.fz; who = o; } } };
    for (const o of this.views) if (o !== c && Math.abs(o.pos.y - c.pos.y) < 4) test(o.pos.x, o.pos.z, o.vel.x, o.vel.z, o.half[2], o.half[0], o); const list = (this.game.get('vehicles') as any)?.list as any[] | undefined; let player = false; if (list) for (const q of list) if (Math.abs(q.state.pos.y - c.pos.y) < 4) { const g = gap; test(q.state.pos.x, q.state.pos.z, q.state.vel.x, q.state.vel.z, 2.2, 0.95, null); if (gap < g) player = true; }
    if (gap < 1e8) { const T = 1.15, s0 = 2.2, dv = v - vl, s = Math.max(0.3, s0 + v * T + (v * dv) / (2 * Math.sqrt(1.8 * 3))); a = Math.min(a, 1.8 * (1 - (v / Math.max(2, lim)) ** 4 - (s / Math.max(0.4, gap)) ** 2)); if (vl < -4 && gap < 14 + v * 1.8) { w.offTarget = -Math.min(1.5, 0.9 + v * 0.03); if (c.hornT <= 0) { c.hornT = 2 + Math.random() * 2; this.horn.id = c.id; this.game.events.emit('horn', this.horn); } a = Math.min(a, -4); } }
    if (w.offTarget !== 0 && gap > 60 && Math.random() < dt * 0.5) w.offTarget = 0;
    // overtaking
    if (w.lanes > 1 && gap < 14 + v * 1.4 && vl < lim * 0.75 && vl > -1 && te > 45 && c.signal === 0 && v > 4 && Math.random() < dt * 1.6) { const d = w.leg.lane > 0 && Math.random() < 0.6 ? 1 : -1; const lw = 3.4 * d; let ok = true; for (const o of this.views) if (o !== c) { const dx = o.pos.x - c.pos.x, dz = o.pos.z - c.pos.z, al = dx * fx + dz * fz, la = dx * fz - dz * fx; if (Math.abs(la - lw) < 1.8 && al > -14 - Math.max(0, (o.v - v) * 2) && al < 16) { ok = false; break; } } const s = this.game.player?.state; if (ok && s) { const dx = s.pos.x - c.pos.x, dz = s.pos.z - c.pos.z, al = dx * fx + dz * fz, la = dx * fz - dz * fx; if (Math.abs(la - lw) < 2.2 && al > -30 - Math.max(0, (s.speed - v) * 1.2) && al < 12) ok = false; } if (ok && w.change(d as 1 | -1)) c.signal = d; }
    if (c.signal !== 0 && Math.abs(w.off - w.offTarget) < 0.3) { c.signal = 0; } if (c.signal === 0 && w.n > 1 && te < 30 && te > 0) { w.pose(te - 0.1, P); w.pose(te + w.leg.gap, P2); const cr = P.fz * P2.fx - P.fx * P2.fz; if (Math.abs(cr) > 0.5) c.signal = cr > 0 ? 1 : -1; }
    if (c.scare > 0) { c.scare -= dt; a = Math.min(a, -3.5); } if (player && gap < 3 && v < 1) { if ((c.stuck += dt) > 2.5 && c.hornT <= 0) { c.hornT = 3 + Math.random() * 5; this.horn.id = c.id; this.game.events.emit('horn', this.horn); } } else c.stuck = 0; void who; c.acc = clamp(a, -8, 2.6);
  }
  fixedUpdate(dt: number): void {
    this.t += dt; const g = this.game; for (let i = 0; i < this.views.length; i++) {
      const c = this.views[i]!, b = c.body; c.prev.copy(b.p); c.prevQ.copy(b.q); c.hornT -= dt; if(c.space && b.kin)continue; if (b.kin) { if ((c.think -= dt) <= 0) { c.think += 0.1; this.decide(c, 0.1); } c.v = Math.max(0, c.v + c.acc * dt); c.brake += ((c.acc < -1 || c.v < 0.3 ? 1 : 0) - c.brake) * Math.min(1, dt * 12); c.spin += (c.v / c.m.wheel[2]) * dt; c.walk.glide(dt, c.v); if (!c.walk.advance(c.v * dt)) c.age = 1e6; this.kin(c, dt); } else { c.age += dt; }
    } void g;
  }
  postStep(): void {
    for (const c of this.views) { const b = c.body; if (b.kin) continue; const cz = centreZ(c.m), hy = c.half[1]; c.pos.set(b.p.x - b.ux * hy - b.fx * cz, b.p.y - b.uy * hy - b.fy * cz, b.p.z - b.uz * hy - b.fz * cz); c.vel.copy(b.v); c.yaw = Math.atan2(b.fx, b.fz); c.v = b.v.length(); if (!b.asleep) { const fl = b.v.x * b.fx + b.v.z * b.fz; c.spin += (fl / c.m.wheel[2]) / 120; } c.brake = 1;
      // light contact: pull yourself together and drive on
      if (!c.space && !c.wrecked && c.age > 1.4 && b.uy > 0.95 && c.v < 6 && Math.random() < 0.02 && this.net.nearest(c.pos.x, c.pos.z, 12, this.hit, c.pos.y)) { const h = this.hit, dir = Math.cos(h.heading - c.yaw) < 0 ? -1 : 1, L = lanesOf(this.net.I, h.edge), set = dir > 0 ? L.f : L.b; if (!set.length || Math.abs(Math.cos(h.heading - c.yaw)) < 0.8) { c.wrecked = true; c.hazard = true; continue; } let k = 0; for (let i = 1; i < set.length; i++) if (Math.abs(set[i]! - h.lateral) < Math.abs(set[k]! - h.lateral)) k = i; c.walk.start(h.edge, dir as 1 | -1, k, h.along); c.walk.off = (h.lateral - set[k]!) * dir; c.walk.offTarget = 0; c.v = Math.max(0, b.v.x * b.fx + b.v.z * b.fz); b.kin = true; c.damage *= 0.6; } }
  }
  update(dt: number): void {
    const g = this.game, p = g.player?.state.rPos ?? g.camera.position, cam = g.camera.position, al = clamp((g as any).alpha ?? 1, 0, 1), night = G.night.value, lights = night > 0.1 || G.wet.value > 0.5, far = Math.min(480, g.quality.p.viewDist * 0.5 + 120), ce = g.camera.matrixWorld.elements;
    for (let i = this.views.length - 1; i >= 0; i--) { const c = this.views[i]!, d = Math.hypot(c.pos.x - p.x, c.pos.z - p.z), dot = (c.pos.x - cam.x) * -ce[8]! + (c.pos.z - cam.z) * -ce[10]!; if (d > far || c.age > 9e5 || c.pos.y < -3 || (d > 190 && dot < -20 && !c.space) || (!c.body.kin && c.age > 14 && d > 70 && dot < 0) || (!c.body.kin && c.age > 45 && d > 110 && !this.inView(c.pos.x, c.pos.z))) this.drop(i); }
    if((this.parkTimer-=dt)<=0){this.parkTimer=.3;this.populate(p);}
    if ((this.spawnT -= dt) <= 0 && dt > 0) {
      this.spawnT=.12;
      if(this.views.length-this.spots.size<this.target)for(let k=0;k<3;k++)if(this.spawn(p,95,Math.min(360,far-40),false))break;
    }
    for (const r of this.meshes) for (const q of r) q.n = 0; let nb = 0; const blink = this.t % 0.8 < 0.42 ? 1 : 0;
    for (const c of this.views) {
      const b = c.body; _p.lerpVectors(c.prev, b.p, al); _q.slerpQuaternions(c.prevQ, b.q, al); _m.compose(_p, _q, _s); const e = _m.elements, cz = centreZ(c.m), hy = c.half[1]; e[12] -= e[4]! * hy + e[8]! * cz; e[13] -= e[5]! * hy + e[9]! * cz; e[14] -= e[6]! * hy + e[10]! * cz; const dx = e[12]! - cam.x, dy = e[13]! - cam.y, dz = e[14]! - cam.z, d2 = dx * dx + dy * dy + dz * dz, front = -(dx * ce[8]! + dy * ce[9]! + dz * ce[10]!); if (front < -14) continue;
      const q = this.meshes[c.model]![d2 < 3600 ? 0 : 1]!, i = q.n++; q.mesh.setMatrixAt(i, _m); const cl = c.color; c.vis = Math.min(1, c.vis + dt / APPEAR); const pd = Math.hypot(c.pos.x - p.x, c.pos.z - p.z), edge = c.space ? PARK : far, seen = Math.min(c.vis, 1 - sm(edge - 40, edge - 3, pd)); q.col.setXYZW(i, cl.r, cl.g, cl.b, 1 - seen); const off = !!c.space || c.wrecked && c.damage > 9, L = off ? 0 : lights ? 1 : 0, br = off ? 0 : (L ? 0.8 : 0) + c.brake * 4, hz = c.hazard ? blink : 0; q.lamp.setXYZW(i, L, br, c.signal > 0 ? blink : hz, c.signal < 0 ? blink : hz); q.fx.setXYZW(i, c.spin % 6.2832, c.m.wheel[0], c.m.wheel[1], c.m.wheel[2]); const D = c.dent; q.d1.setXYZW(i, D[0]!, D[1]!, D[2]!, D[3]!); q.d2.setXYZW(i, D[4]!, D[5]!, D[6]!, D[7]!);
      if (d2 < 14000 && e[5]! > 0.8) { const w = c.half[0] + 0.6, l = c.half[2] + 0.6; _m.elements[0] = e[0]! * w; _m.elements[1] = e[1]! * w; _m.elements[2] = e[2]! * w; const ex = e[12]! + e[8]! * cz, ey = e[13]! + e[9]! * cz + 0.03, ez = e[14]! + e[10]! * cz; e[8]! *= l; e[9]! *= l; e[10]! *= l; e[12] = ex; e[13] = ey; e[14] = ez; this.blobs.setMatrixAt(nb++, _m); _m.compose(_p, _q, _s); }
      if (!off && (L || c.brake > 0.2)) { const dl = Math.sqrt(d2) || 1, f = -(dx * e[8]! + dy * e[9]! + dz * e[10]!) / dl / (Math.hypot(e[8]!, e[9]!, e[10]!) || 1), M = f > 0 ? c.m.head : c.m.tail; if (f > 0 ? L : true) { const yy = M[1] - hy, zz = M[2] - cz + (f > 0 ? 0.06 : -0.06), k = f > 0 ? Math.pow(f, 1.4) * (0.3 + night) * Math.min(1, 0.12 + d2 / 1600) * 1.2 : (0.22 * L + 0.42 * c.brake) * (0.4 + 0.6 * night); for (const s of [-1, 1]) { _z.elements[0] = 0; const x = _p.x + b.lx * s * M[0] + b.ux * yy + b.fx * zz, y = _p.y + b.ly * s * M[0] + b.uy * yy + b.fy * zz, z = _p.z + b.lz * s * M[0] + b.uz * yy + b.fz * zz; if (f > 0) glow.add(x, y, z, k, k * 0.93, k * 0.8, 0.3 + 0.4 * f + Math.min(1.2, dl * 0.004)); else glow.add(x, y, z, k, k * 0.03, k * 0.02, 0.16 + Math.min(0.9, dl * 0.0035)); } } }
    }
    for (const r of this.meshes) for (const q of r) { q.mesh.count = q.n; q.mesh.visible = q.n > 0; if (!q.n) continue; q.mesh.instanceMatrix.needsUpdate = true; q.mesh.instanceMatrix.clearUpdateRanges(); q.mesh.instanceMatrix.addUpdateRange(0, q.n * 16); for (const a of [q.col, q.lamp, q.fx, q.d1, q.d2]) { a.clearUpdateRanges(); a.addUpdateRange(0, q.n * 4); a.needsUpdate = true; } } this.blobs.count = nb; this.blobs.visible = nb > 0; this.blobs.instanceMatrix.needsUpdate = true;
  }
}
