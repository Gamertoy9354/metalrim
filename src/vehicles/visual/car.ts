// The car you see: model + configuration -> meshes, lamps, wheels, dents, loose panels. Implements CarVisualApi.
import { BufferAttribute, BufferGeometry, CanvasTexture, Color, DataTexture, Euler, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, Mesh, Quaternion, SRGBColorSpace, Vector3, Vector4 } from 'three';
import type { Texture } from 'three';
import { assets } from '../../core/assets.ts';
import type { CarDamageApi, CarLamps, CarSidecar, CarVisualApi, ConfigPart } from '../../core/contracts/systems.ts';
import type { CarConfig, CarSpec, ImpactInfo, PaintFinish, VehicleState } from '../../core/contracts/vehicle.ts';
import { castShadow } from '../../render/shadows.ts';
import { type CarGeometry, convert, PANELS } from './geometry.ts';
import { buildKit } from './parts.ts';
import { drawLivery } from './livery.ts';
import { buildWheel, rimDef } from './rims.ts';
import { blobMaterial, type CarMaterials, carMaterials, type CarUniforms, carUniforms, DENTS, glowMaterial } from './shader.ts';

const FIN: Record<PaintFinish, [kind: number, rough: number, metal: number, coat: number, flake: number]> = { gloss: [0, 0.45, 0, 1, 0], metallic: [1, 0.36, 0.55, 1, 0.8], pearl: [2, 0.38, 0.35, 1, 0.5], candy: [3, 0.28, 0.7, 1, 0.5], chameleon: [4, 0.32, 0.65, 1, 0.6], satin: [5, 0.4, 0.35, 0.15, 0], matte: [6, 0.72, 0.05, 0, 0], chrome: [7, 0.07, 1, 0, 0], brushed: [8, 0.34, 0.95, 0.1, 0], carbon: [9, 0.35, 0.1, 1, 0], rust: [10, 0.6, 0.3, 0.3, 0] };
const LAMP: Record<string, string> = { white: '#fff2dc', xenon: '#dcebff', blue: '#6fa8ff', yellow: '#ffc93c', purple: '#b06cff', green: '#74ff9a', red: '#ff5a4a', pink: '#ff7ac8' };
const LETTER: Record<string, string> = { white: '#e8e8e4', yellow: '#f2c400', red: '#d01818' };
export const lampColor = (id: string): string => LAMP[id] ?? (id.startsWith('#') ? id : LAMP.white!);
let blank: DataTexture | null = null; const getBlank = (): DataTexture => { if (!blank) { blank = new DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1); blank.needsUpdate = true; } return blank; };
const flat = new BufferGeometry(); flat.setAttribute('position', new BufferAttribute(new Float32Array([-1, 0, -1, -1, 0, 1, 1, 0, 1, 1, 0, -1]), 3)); flat.setIndex([0, 1, 2, 0, 2, 3]);
interface Model { side: CarSidecar; lods: (CarGeometry | null)[]; root: Group }
const models = new Map<string, Promise<Model>>();
export function loadModel(id: string): Promise<Model> { let m = models.get(id); if (!m) { m = Promise.all([assets.glb(`assets/cars/${id}.glb`), fetch(new URL(`assets/cars/${id}.json`, document.baseURI)).then((r) => r.json())]).then(([g, side]) => ({ side: side as CarSidecar, lods: [null, null, null], root: g.scene as unknown as Group })); models.set(id, m); m.catch(() => models.delete(id)); } return m; }
const geo = (m: Model, l: 0 | 1 | 2): CarGeometry => (m.lods[l] ??= convert(m.root, l));

export function plateTexture(text: string, style: string): Texture {
  const c = document.createElement('canvas'); c.width = 256; c.height = 128; const g = c.getContext('2d')!; const S: Record<string, [string, string, string]> = { default: ['#f3f1ea', '#1d5c3a', '#1d5c3a'], black: ['#111214', '#e8b84a', '#e8b84a'], yellow: ['#f2c21a', '#151515', '#151515'], neon: ['#0b0716', '#ff3fa4', '#35e0ff'], euro: ['#f4f4f2', '#101010', '#1b46a8'], blue: ['#0d2c6b', '#f2f2f2', '#f2f2f2'] }; const [bg, fg, top] = S[style] ?? S.default!;
  g.fillStyle = bg; g.fillRect(0, 0, 256, 128); g.strokeStyle = top; g.lineWidth = 6; g.strokeRect(6, 6, 244, 116); g.fillStyle = top; g.textAlign = 'center'; g.font = '600 22px Arial, sans-serif'; g.fillText('RIM CITY', 128, 34); g.fillStyle = fg; g.font = '700 66px "Arial Narrow", Arial, sans-serif'; g.fillText(text.toUpperCase().slice(0, 9), 128, 101, 226); const t = new CanvasTexture(c); t.colorSpace = SRGBColorSpace; t.flipY = false; t.anisotropy = 4; return t;
}

const _m = new Matrix4(), _q = new Quaternion(), _e = new Euler(), _p = new Vector3(), _s = new Vector3(), _c = new Color();
class Damage implements CarDamageApi {
  level = 0; readonly detached: string[] = []; private n = 0; private health: number[] = new Array(PANELS.length).fill(1); private u: CarUniforms; private side: CarSidecar; onPart: ((panel: string, at: Vector3) => void) | null = null;
  constructor(u: CarUniforms, side: CarSidecar) {
    this.u = u; this.side = side; const b = side.bounds, P = u.uPivot!.value as Vector3[], w = b.max[0]!, f = b.max[2]!, r = b.min[2]!, h = side.mount.hood?.pos ?? [0, 0.9, f * 0.65], hl = (side.mount.hood?.size?.[1] ?? 1.1) / 2;
    P[1]!.set(0, h[1] + 0.05, h[2] - hl); P[2]!.set(0, 0.95, r + 0.75); P[3]!.set(0, 0.35, f - 0.55); P[4]!.set(0, 0.35, r + 0.55); P[5]!.set(w * 0.92, 0.6, 0.75); P[6]!.set(-w * 0.92, 0.6, 0.75); P[7]!.set(w * 0.85, 0.7, f * 0.6); P[8]!.set(-w * 0.85, 0.7, f * 0.6); P[9]!.set(w, 0.95, 0.4); P[10]!.set(-w, 0.95, 0.4); P[11]!.set(0, 0.95, r + 0.3); P[12]!.set(w * 0.9, 0.3, 0); P[13]!.set(-w * 0.9, 0.3, 0); P[14]!.set(0, 1.2, 0);
  }
  private panelAt(p: Vector3, d: Vector3): number { const b = this.side.bounds, f = b.max[2]!, r = b.min[2]!, w = b.max[0]!; if (p.z > f - 0.55 && Math.abs(d.z) > 0.4) return p.y > 0.75 ? 1 : 3; if (p.z < r + 0.55 && Math.abs(d.z) > 0.4) return p.y > 0.8 ? 2 : 4; const L = p.x > 0; if (p.z > 0.75) return L ? 7 : 8; if (p.z > -0.55 && Math.abs(p.x) > w * 0.5) return p.y < 0.4 ? (L ? 12 : 13) : L ? 5 : 6; return p.z < -0.55 ? 4 : 14; }
  hit(i: ImpactInfo): void {
    const dv = i.dv; if (dv < 1.2) return; const b = this.side.bounds, u = this.u, depth = Math.min(0.42, 0.018 * Math.pow(dv, 1.12)), rad = Math.min(1.35, 0.42 + dv * 0.045), n = u.uDent!.value as Vector4[], D = u.uDentD!.value as Vector3[];
    _p.set(Math.max(b.min[0]!, Math.min(b.max[0]!, i.local.x)), Math.max(0.25, Math.min(1, i.local.y + 0.05)), Math.max(b.min[2]!, Math.min(b.max[2]!, i.local.z))); let k = -1; for (let j = 0; j < this.n; j++) if (Math.hypot(n[j]!.x - _p.x, n[j]!.y - _p.y, n[j]!.z - _p.z) < rad * 0.45) { k = j; break; }
    if (k >= 0) { D[k]!.addScaledVector(i.localDir, depth * 0.55).clampLength(0, 0.5); n[k]!.w = Math.min(1.5, Math.max(n[k]!.w, rad)); } else { if (this.n < DENTS) k = this.n++; else { k = 0; for (let j = 1; j < DENTS; j++) if (D[j]!.lengthSq() < D[k]!.lengthSq()) k = j; } n[k]!.set(_p.x, _p.y, _p.z, rad); D[k]!.copy(i.localDir).multiplyScalar(depth); } u.uDents!.value = this.n;
    this.level = Math.min(1, this.level + dv * 0.011); if (dv > 7) u.uCrack!.value = Math.min(1, u.uCrack!.value + (dv - 5) * 0.035); this.panel(this.panelAt(_p, i.localDir), dv); if (dv > 9) { const m = _p.x > 0 ? 9 : 10; if (Math.abs(i.localDir.x) > 0.5 || dv > 16) this.panel(m, dv * 2); if (_p.z > 1) this.panel(1, dv * 0.6); }
  }
  private panel(k: number, dv: number): void {
    if (k <= 0 || this.health[k]! <= 0) return; this.health[k]! -= dv * 0.028; const v = (this.u.uPanel!.value as Vector4[])[k]!, w = Math.max(0, 1 - this.health[k]!); const sgn = k === 1 ? -1 : k === 5 ? 1 : k === 6 ? -1 : k === 2 ? 1 : k === 3 ? 1 : -1;
    if (this.health[k]! <= 0 && k !== 14 && k !== 7 && k !== 8) { v.w = 99; this.detached.push(PANELS[k]!); this.onPart?.(PANELS[k]!, (this.u.uPivot!.value as Vector3[])[k]!); return; } if (w > 0.35) v.w = sgn * (w - 0.35) * (k === 1 || k === 2 ? 0.7 : k === 5 || k === 6 ? 0.6 : 0.16); if (k === 3 || k === 4) v.y = -w * 0.05;
  }
  scrape(local: Vector3, dir: Vector3, amount: number): void { if (this.n < DENTS - 5 || amount > 0.02) this.hit({ local, localDir: dir, dv: 1.3 } as ImpactInfo); }
  repair(): void { this.n = 0; this.level = 0; this.u.uDents!.value = 0; this.u.uCrack!.value = 0; this.health.fill(1); for (const p of this.u.uPanel!.value as Vector4[]) p.set(0, 0, 0, 0); this.detached.length = 0; }
}

export class CarVisual implements CarVisualApi {
  readonly object = new Group(); config: CarConfig; readonly sidecar: CarSidecar; readonly lamps: CarLamps = { head: 0, tail: false, brake: 0, reverse: false, left: false, right: false }; readonly damage: Damage; readonly u: CarUniforms; readonly mats: CarMaterials;
  private model: Model; private lod: 0 | 1 | 2 = 0; private body: Mesh; private glass: Mesh; private wheels!: InstancedMesh; private spin!: InstancedBufferAttribute; private kit: Mesh | null = null; private shadow: Mesh; private blob: Mesh; private glow: Mesh; private blobU = { uSize: { value: new Vector4() }, uDark: { value: 0.75 } }; private glowU = { uSize: { value: new Vector4() }, uGlow: { value: new Color(0, 0, 0) } }; private own: BufferGeometry[] = []; private t = 0; private plate: Texture | null = null; private livery: Texture | null = null; private inside = false; private wf = { w: [1, 1], r: [0.33, 0.33] };
  readonly spec: CarSpec; brakeHeat = [0, 0, 0, 0]; beat = 0;
  private constructor(spec: CarSpec, config: CarConfig, model: Model) {
    this.spec = spec; this.config = config; this.model = model; this.sidecar = model.side; this.u = carUniforms(getBlank()); this.mats = carMaterials(this.u); this.damage = new Damage(this.u, model.side); const g = geo(model, 0), s = model.side;
    this.body = new Mesh(g.body, this.mats.body); this.glass = new Mesh(g.glass ?? new BufferGeometry(), this.mats.glass); this.glass.renderOrder = 3; this.object.add(this.body, this.glass); const b = s.bounds, hx = b.max[0]!, hz = (b.max[2]! - b.min[2]!) / 2, cz = (b.max[2]! + b.min[2]!) / 2; this.u.uBox!.value.set(hx, b.max[1]!, Math.max(b.max[2]!, -b.min[2]!), 0);
    this.shadow = new Mesh(geo(model, 2).body, this.mats.body); this.object.add(this.shadow); castShadow(this.shadow, 'dynamic', { proxy: true });
    this.blobU.uSize.value.set(hx, hz, 0, 0); this.glowU.uSize.value.set(hx, hz, 0, 0); this.blob = new Mesh(flat, blobMaterial(this.blobU)); this.blob.scale.set(hx + 0.7, 1, hz + 0.7); this.blob.position.set(0, 0.025, cz); this.blob.renderOrder = 1; this.glow = new Mesh(flat, glowMaterial(this.glowU)); this.glow.scale.set(hx + 1.6, 1, hz + 1.6); this.glow.position.set(0, 0.03, cz); this.glow.renderOrder = 2; this.glow.visible = false; this.object.add(this.blob, this.glow);
    for (const m of [this.blob, this.glow]) { const k = m.scale; const p = new Float32Array(12); const a = flat.getAttribute('position'); for (let i = 0; i < 4; i++) { p[i * 3] = a.getX(i) * k.x; p[i * 3 + 2] = a.getZ(i) * k.z; } const q = new BufferGeometry(); q.setAttribute('position', new BufferAttribute(p, 3)); q.setIndex([0, 1, 2, 0, 2, 3]); m.geometry = q; m.scale.set(1, 1, 1); this.own.push(q); }
  }
  static async create(spec: CarSpec, config: CarConfig): Promise<CarVisual> { const v = new CarVisual(spec, config, await loadModel(spec.id)); await v.setConfig(config, 'all'); return v; }

  async setConfig(c: CarConfig, part: ConfigPart = 'all'): Promise<void> {
    this.config = c; const u = this.u, all = part === 'all', set = (f: PaintFinish, v: Vector4, flake: number, coat: number): number => { const q = FIN[f] ?? FIN.gloss; v.set(q[1], q[2], q[3] * coat, q[4] * flake * 1.4); return q[0]; };
    if (all || part === 'paint') { u.uPaint!.value.set(c.paint.color); u.uPaint2!.value.set(c.paint.color2); u.uSecond!.value.set(c.paint.secondary); u.uKind!.value = set(c.paint.finish, u.uFin!.value, c.paint.flake, c.paint.coat); u.uKind2!.value = set(c.paint.secondaryFinish, u.uFin2!.value, 0, 1); u.uFlip!.value = c.paint.finish === 'pearl' ? 1 : c.paint.finish === 'gloss' ? 0 : 0.35; }
    if (all || part === 'glass') { _c.set(c.glass.color); u.uGlass!.value.set(_c.r + 0.01, _c.g + 0.01, _c.b + 0.01, 0.35 + 0.6 * c.glass.tint); }
    if (all || part === 'lights') { u.uHeadCol!.value.set(lampColor(c.lights.head)); u.uTail!.value = c.lights.tailSmoke; }
    if (all || part === 'plate') { this.plate?.dispose(); this.plate = plateTexture(c.plate.text, c.plate.style); u.uPlate!.value = this.plate; }
    if (all || part === 'livery') { this.livery?.dispose(); this.livery = c.livery.length ? await drawLivery(c.livery, this.sidecar) : null; u.uLivery!.value = this.livery ?? getBlank(); u.uLiveryOn!.value = this.livery ? 1 : 0; }
    if (all || part === 'wheels' || part === 'stance') this.buildWheels(); if (all || part === 'kit') this.buildKit();
  }
  private buildWheels(): void {
    const c = this.config.wheels, W = this.sidecar.wheel, u = this.u, d = c.rim === 'stock' ? undefined : rimDef(c.rim), q = FIN[c.rimFinish] ?? FIN.metallic; u.uRim!.value.set(c.rimColor); u.uRimFin!.value.set(Math.max(0.12, q[1]), Math.max(0.3, q[2])); if (!d) { u.uRimFin!.value.set(0.28, 0.85); } u.uLip!.value.set(c.lipColor); u.uCal!.value.set(c.caliper); u.uBolt!.value.set(c.bolts); if (c.lettering !== 'none') { _c.set(LETTER[c.lettering] ?? '#ffffff'); u.uLetter!.value.set(_c.r, _c.g, _c.b, 1); } else u.uLetter!.value.w = 0;
    const custom = d || c.diaF !== 18; let g: BufferGeometry; const rim = custom ? Math.min(W.radiusF * 0.9, (W.rimRadius * c.diaF) / 18) : W.rimRadius; if (custom) { g = buildWheel(d ?? rimDef('kuro-6')!, W.radiusF, rim, W.widthF, this.lod); this.own.push(g); } else { g = geo(this.model, this.lod).wheel.clone(); this.own.push(g); }
    u.uTyreR!.value.set(rim, W.radiusF); this.spin = new InstancedBufferAttribute(new Float32Array(16), 4); g.setAttribute('aSpin', this.spin); if (this.wheels) { this.object.remove(this.wheels); this.own.splice(this.own.indexOf(this.wheels.geometry), 1); this.wheels.geometry.dispose(); this.wheels.dispose(); } this.wheels = new InstancedMesh(g, this.mats.wheel, 4); this.wheels.frustumCulled = false; this.object.add(this.wheels);
    this.wf.w = [c.widthF, (W.widthR / W.widthF) * c.widthR]; this.wf.r = [1, W.radiusR / W.radiusF]; this.pose(null);
  }
  private buildKit(): void { if (this.kit) { this.object.remove(this.kit); this.kit.geometry.dispose(); this.kit = null; } const g = buildKit(this.config, this.sidecar); if (g) { this.kit = new Mesh(g, this.mats.body); this.object.add(this.kit); } const fl = this.config.kit.wing !== 'stock' ? 99 : 0, P = this.u.uPanel!.value as Vector4[]; if (!this.damage.detached.includes('wing')) P[11]!.w = fl; }

  private pose(s: VehicleState | null, dt = 0): void {
    const c = this.config, S = this.sidecar, st = c.stance; for (let i = 0; i < 4; i++) {
      const f = i < 2, L = (i & 1) === 0, w = S.wheels[i]!, ws = s?.wheels[i], off = f ? st.offsetF : st.offsetR, ride = f ? st.rideF : st.rideR, cam = (f ? st.camberF : st.camberR) + (ws?.camber ?? 0); const y = (ws ? this.rise(i, ws) : 0) + w[1]! + (s ? 0 : 0); void ride;
      _e.set(0, (ws?.steer ?? 0) + (L ? 0 : Math.PI), 0, 'YXZ'); _q.setFromEuler(_e); _m.makeRotationZ(L ? -cam : cam); const cq = new Quaternion().setFromRotationMatrix(_m); cq.multiply(_q); _p.set(w[0]! + (L ? off : -off), y, w[2]!); const k = this.wf.r[f ? 0 : 1]!; _s.set(this.wf.w[f ? 0 : 1]!, k, k); if (ws?.detached) _s.setScalar(0); _m.compose(_p, cq, _s); this.wheels.setMatrixAt(i, _m);
      const a = (ws?.spin ?? 0) % (Math.PI * 2); const om = Math.abs(ws?.omega ?? 0); this.brakeHeat[i] = Math.min(1, Math.max(0, this.brakeHeat[i]! + ((ws?.brake ?? 0) * Math.min(1, om / 130) * 0.55 - this.brakeHeat[i]! * (0.16 + om * 0.0012)) * dt)); this.spin.setXYZW(i, L ? a : -a, this.brakeHeat[i]!, ws?.omega ?? 0, 0);
    } this.wheels.instanceMatrix.needsUpdate = true; this.spin.needsUpdate = true;
  }
  /** set by the vehicle: suspension travel of a wheel in metres */
  riseOf: ((i: number) => number) | null = null;
  private rise(i: number, _ws: unknown): number { return this.riseOf ? this.riseOf(i) : 0; }

  update(s: VehicleState | null, dt: number): void {
    this.t += dt; const u = this.u, L = this.lamps, lw = u.uLamp!.value as Vector4; lw.set(L.head === 2 ? 1.6 : L.head ? 1 : 0, L.tail ? 1 : 0, L.brake, L.reverse ? 1 : 0); u.uTurn!.value.set(L.left ? 1 : 0, L.right ? 1 : 0); this.pose(s, dt); const st = this.config.stance, ride = (st.rideF + st.rideR) / 2, tilt = Math.atan2(st.rideR - st.rideF, Math.abs(this.sidecar.wheels[0]![2]! * 2)) + st.rake;
    for (const m of [this.body, this.glass, this.kit]) if (m) { m.position.y = ride; m.rotation.x = tilt; }
    const h = s ? Math.max(0, s.airTime > 0.05 ? 1 : 0) : 0; this.blob.visible = !h; const lt = this.config.lights; if (lt.under) { const t = this.t; _c.set(lt.under); let k = 1.1; if (lt.underMode === 'pulse') k = 0.35 + 0.9 * (0.5 + 0.5 * Math.sin(t * 3.2)); else if (lt.underMode === 'rainbow') _c.setHSL((t * 0.12) % 1, 1, 0.5); else if (lt.underMode === 'chase') k = 0.25 + 1.2 * (Math.sin(t * 9) > 0 ? 1 : 0.2); else if (lt.underMode === 'beat') k = 0.3 + 1.3 * this.beat; this.glowU.uGlow.value.copy(_c).multiplyScalar(k * 0.9); this.glow.visible = !h; } else this.glow.visible = false;
  }
  setLod(l: 0 | 1 | 2): void { if (l === this.lod) return; this.lod = l; const g = geo(this.model, l); this.body.geometry = g.body; if (g.glass) this.glass.geometry = g.glass; this.glass.visible = !!g.glass; if (this.kit) this.kit.visible = l < 2; this.buildWheels(); }
  exhausts(out: Vector3[]): number { const e = this.sidecar.exhaust, n = Math.min(out.length, e.length); for (let i = 0; i < n; i++) out[i]!.set(e[i]![0]!, e[i]![1]!, e[i]![2]! - 0.03).applyMatrix4(this.object.matrixWorld); return n; }
  setInterior(on: boolean): void { this.inside = on; this.u.uInside!.value = on ? 1 : 0; }
  studio(k: number): void { this.u.uStudio!.value = k; }
  dispose(): void { this.object.removeFromParent(); for (const g of this.own) g.dispose(); this.kit?.geometry.dispose(); this.plate?.dispose(); this.livery?.dispose(); this.mats.body.dispose(); this.mats.wheel.dispose(); this.mats.glass.dispose(); void this.inside; }
}
