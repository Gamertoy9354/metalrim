// Sun and moon shadows.
//
// Moving and static casters live in different maps, so that the expensive part (the city) is never redrawn every frame:
//   near    moving things only (cars, people, debris). Redrawn every frame, +-38 m at LOW .. +-70 m at ULTRA around a point ahead of the camera.
//   mid     the static world within ~+-90 m, crisp (~9 cm per texel even at LOW)           \  cached. A refresh is drawn into a spare tile, a few
//   far     big static masses within +-420 m                                               /  thousand triangles per frame, then cross-faded in.
// The shader takes the darker of near and world, so static shadows keep one resolution right through the near border.
//
// Nothing casts by default. Declare it once per object (or group):
//   castShadow(carGroup, 'dynamic');  castShadow(buildings, 'static');  castShadow(lampPosts, 'small');
// Static casters that appear, vanish or change later: shadows.markDirty() - chunk streaming does this once per batch.
import {
  DepthTexture, DoubleSide, GreaterEqualCompare, LessEqualCompare, LinearFilter, Matrix3, Matrix4, OrthographicCamera, ShaderMaterial, UnsignedShortType, Vector3, WebGLRenderTarget,
  type Camera, type Material, type Object3D, type Scene, type Texture, type WebGLRenderer,
} from 'three';
import type { QualityPreset } from '../core/contracts/game.ts';
import { G, LAYER } from './globals.ts';

/* ------------------------------------------------ casters ------------------------------------------------ */
/** dynamic: moves; near map. static: buildings, bridges, terrain; cached mid + far maps. small: lamp posts, trees, fences; cached mid map only. none: no shadow.
 *  'near' = dynamic, 'far' = static and 'both' = static are accepted as synonyms. */
export type Caster = 'dynamic' | 'static' | 'small' | 'none' | 'near' | 'far' | 'both';
const BIT = { near: 1 << LAYER.shadowNear, mid: 1 << LAYER.shadowMid, far: 1 << LAYER.shadowFar }, ALL_BITS = BIT.near | BIT.mid | BIT.far;
const MASK: Record<Caster, number> = { dynamic: BIT.near, near: BIT.near, static: BIT.mid | BIT.far, far: BIT.mid | BIT.far, both: BIT.mid | BIT.far, small: BIT.mid, none: 0 };
/** Declare how an object casts. Applies to all descendants unless deep = false.
 *  proxy: the object is only a stand-in for the shadow maps (a few boxes instead of 40 000 triangles) and never drawn itself - the cheapest way to shade a city.
 *  material: depth material for this object, needed when a hand-written shader moves vertices or cuts holes (see cutoutDepth and the mr_caster_vertex chunk). */
export function castShadow(object: Object3D, kind: Caster, o: { deep?: boolean; proxy?: boolean; material?: Material } = {}): void {
  const one = (x: Object3D): void => {
    x.layers.mask = ((o.proxy ? 0 : x.layers.mask) & ~ALL_BITS) | MASK[kind];
    if (o.material) (x as any).customDepthMaterial = o.material;
  };
  if (o.deep === false) one(object); else object.traverse(one);
}

const VERTEX = /* glsl */`
#include <common>
#include <batching_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <mr_globals>
#ifdef MR_CUTOUT
uniform mat3 cutTransform; varying vec2 vCut;
#endif
void main() {
	#include <batching_vertex>
	#include <skinbase_vertex>
	#include <morphinstance_vertex>
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <skinning_vertex>
	vec4 p = vec4( transformed, 1.0 );
	#ifdef USE_BATCHING
	p = batchingMatrix * p;
	#endif
	#ifdef USE_INSTANCING
	p = instanceMatrix * p;
	#endif
	vec3 mrWorld = ( modelMatrix * p ).xyz;
	#include <mr_caster_vertex>
	#ifdef MR_CUTOUT
	vCut = ( cutTransform * vec3( uv, 1.0 ) ).xy;
	#endif
}`;
const FRAGMENT = /* glsl */`
#ifdef MR_CUTOUT
uniform sampler2D cutMap; uniform float cutAlpha; varying vec2 vCut;
void main() { if ( texture2D( cutMap, vCut ).a < cutAlpha ) discard; }
#else
void main() {}
#endif`;
/** Slope offset in the map; together with the normal offset in the shader this keeps lit surfaces clean without lifting shadows off their feet. */
const RASTER = { side: DoubleSide, colorWrite: false, polygonOffset: true, polygonOffsetFactor: 1.6, polygonOffsetUnits: 2 } as const;
export const solidDepth = new ShaderMaterial({ name: 'MetalRim depth', vertexShader: VERTEX, fragmentShader: FRAGMENT, ...RASTER });
/** Depth material that cuts holes with the alpha of a texture. Built-in materials with alphaTest + map get theirs automatically. */
export function cutoutDepth(map: Texture, alphaTest = 0.5): ShaderMaterial {
  return new ShaderMaterial({ name: 'MetalRim depth cutout', vertexShader: VERTEX, fragmentShader: FRAGMENT, defines: { MR_CUTOUT: 1 }, uniforms: { cutMap: { value: map }, cutAlpha: { value: alphaTest }, cutTransform: { value: map.matrix ?? new Matrix3() } }, ...RASTER });
}
const cutouts = new WeakMap<Material, Material>();
function depthMaterial(object: any, material: any): Material {
  const own = object.customDepthMaterial ?? material.userData.depthMaterial; if (own) return own;
  if (!(material.alphaTest > 0)) return solidDepth;
  let c = cutouts.get(material); if (c) return c;
  const map = material.map ?? material.alphaMap; c = map ? cutoutDepth(map, material.alphaTest) : solidDepth; cutouts.set(material, c); return c;
}

/* ------------------------------------------------ placement ------------------------------------------------ */
const X_AXIS = new Vector3(1, 0, 0), UP = new Vector3(0, 1, 0), DEPTH_CLAMP = 0x864f, RAD = Math.PI / 180;
/** Where a map looks from: an orthonormal light basis, a texel-aligned centre and the depth range that receivers use. */
class Placement {
  readonly X = new Vector3(1, 0, 0); readonly Y = new Vector3(0, 0, -1); readonly S = new Vector3(0, 1, 0); readonly focus = new Vector3();
  hx = 1; hy = 1; cx = 0; cy = 0; d0 = 0; d1 = 1; ox = 0; oy = 0; valid = false;
  /** Depth 0..1 along the light = d * kz + oz, from d0 up to the near side of the map. */
  kz = 1; oz = 0;
  /** half: metres covered to each side. rise: how high above the focus things matter (low sun: the map gets flatter and sharper). relief: ground height variation inside the map. */
  place(dir: Vector3, focus: Vector3, half: number, rise: number, relief: number, size: number, maxRange: number, prev: Placement | null): void {
    // Keep the texel grid still while the sun creeps: the grid point under the focus carries its phase over to the new basis.
    let fx = 0, fy = 0; const keep = prev !== null && prev.valid;
    if (keep) { const p = prev!, tx = 2 * p.hx / size, ty = 2 * p.hy / size; fx = (focus.dot(p.X) - p.ox) / tx; fy = (focus.dot(p.Y) - p.oy) / ty; fx -= Math.floor(fx); fy -= Math.floor(fy); }
    this.S.copy(dir); this.X.crossVectors(Math.abs(dir.y) > 0.9995 ? X_AXIS : UP, dir).normalize(); this.Y.crossVectors(dir, this.X);
    const sin = Math.max(0.03, dir.y), cos = Math.sqrt(Math.max(0, 1 - dir.y * dir.y)), step = half / 8;
    this.hx = half; this.hy = Math.min(half, Math.ceil((half * sin + rise * cos) / step) * step);
    const tx = 2 * this.hx / size, ty = 2 * this.hy / size, px = focus.dot(this.X), py = focus.dot(this.Y);
    this.ox = keep ? px - fx * tx : 0; this.oy = keep ? py - fy * ty : 0;
    this.cx = this.ox + Math.round((px - this.ox) / tx) * tx; this.cy = this.oy + Math.round((py - this.oy) / ty) * ty;
    const mid = focus.dot(this.S), range = Math.min(maxRange, this.hy * cos / sin + relief); this.d0 = mid - range; this.d1 = mid + range; this.focus.copy(focus); this.valid = true;
  }
  /** top = distance along the light that maps onto the near side. Reversed depth: near 1, far 0. */
  depth(top: number, reversed: boolean): void { const i = 1 / (top - this.d0); this.kz = reversed ? i : -i; this.oz = reversed ? -this.d0 * i : top * i; }
  copy(p: Placement): void { this.X.copy(p.X); this.Y.copy(p.Y); this.S.copy(p.S); this.focus.copy(p.focus); this.hx = p.hx; this.hy = p.hy; this.cx = p.cx; this.cy = p.cy; this.kz = p.kz; this.oz = p.oz; this.d0 = p.d0; this.d1 = p.d1; this.ox = p.ox; this.oy = p.oy; this.valid = p.valid; }
}
interface Tile { x: number; y: number }
interface MapTarget { texture: DepthTexture; target: WebGLRenderTarget; fbo: WebGLFramebuffer; w: number; h: number }

/** A cached cascade: two tiles, one on screen, one being redrawn. */
class Cached {
  readonly tiles: [Tile, Tile] = [{ x: 0, y: 0 }, { x: 0, y: 0 }]; readonly shown = new Placement(); readonly next = new Placement(); readonly drawn = new Set<number>();
  front = 0; size = 1024; half = 90; push = 50; rise = 40; relief = 40; maxRange = 600; angle = 0.25; every = 10; reach = 1000; slot: number; oldSlot: number; layer: number; busy = false; dirty = true; since = 1e9; fade = 1;
  constructor(slot: number, oldSlot: number, layer: number) { this.slot = slot; this.oldSlot = oldSlot; this.layer = layer; }
}

const _focus = new Vector3(), _dir = new Vector3(), _fwd = new Vector3(), _m = new Matrix4();
const triangles = (o: any, g: any): number => (g.index ? g.index.count : g.attributes.position?.count ?? 0) / 3 * (o.isInstancedMesh ? o.count : 1);

export class SunShadows {
  /** Off: nothing is drawn, everything is lit. */
  enabled = true;
  /** Numbers of the last frame, for the statistics overlay. */
  readonly stats = { near: 0, world: 0, refreshes: 0 };
  /** Triangles of static casters drawn per frame while a refresh is running (Infinity = all at once). */
  budget = 60000;
  private renderer: WebGLRenderer; private reversed: boolean; private clamp: boolean; private cam = new OrthographicCamera(-1, 1, 1, -1, -1, 1);
  private nearMap: MapTarget | null = null; private worldMap: MapTarget | null = null; private nearSize = 0; private nearHalf = 38; private near = new Placement(); private key = '';
  private mid = new Cached(1, 3, LAYER.shadowMid); private far = new Cached(2, 4, LAYER.shadowFar); private cached = [this.mid, this.far];
  private push: ((...a: any[]) => void) | null = null; private job: Cached | null = null; private left = 0; private tris = 0; private lastId = -1; private lastTaken = false; private count = 0;

  constructor(renderer: WebGLRenderer) {
    this.renderer = renderer; this.reversed = renderer.state.buffers.depth.getReversed(); this.clamp = !!renderer.getContext().getExtension('EXT_depth_clamp');
    this.cam.matrixAutoUpdate = this.cam.matrixWorldAutoUpdate = false; (this.cam as any)._reversedDepth = this.reversed;
    for (let i = 0; i < 5; i++) this.close(i);
  }

  /** (Re)allocate for a quality preset. Cheap when nothing relevant changed. */
  configure(p: QualityPreset): void {
    const near = p.shadowNear, far = p.shadowFar, mid = Math.min(4096, p.shadowFar * 2, this.renderer.capabilities.maxTextureSize / 2), key = `${near}/${far}/${p.shadowTaps}`; if (key === this.key) return; this.key = key; this.free();
    const grow = near >= 4096 ? 3 : near >= 2048 ? 2 : near >= 1536 ? 1 : 0;
    this.nearSize = near; this.nearHalf = [38, 46, 56, 70][grow]!; this.nearMap = this.map(near, near); this.budget = grow === 0 ? 60000 : grow === 1 ? 160000 : Infinity;
    const m = this.mid, f = this.far; m.size = mid; m.half = [90, 100, 120, 140][grow]!; m.push = m.half * 0.6; m.rise = 45; m.relief = 45; m.maxRange = 700; m.angle = 0.2; m.every = 8;
    f.size = far; f.half = [420, 420, 480, 640][grow]!; f.push = f.half * 0.55; f.rise = 260; f.relief = 260; f.maxRange = 1700; f.angle = 0.6; f.every = p.shadowFarEvery;
    const col = Math.max(mid, far); this.worldMap = this.map(col * 2, mid + far);
    m.tiles[0].x = 0; m.tiles[1].x = col; m.tiles[0].y = m.tiles[1].y = 0; f.tiles[0].x = 0; f.tiles[1].x = col; f.tiles[0].y = f.tiles[1].y = mid;
    this.forget();
    G.shadowNearMap.value = this.nearMap.texture; G.shadowMap.value = this.worldMap.texture; G.shadowPx.value.set(1 / this.worldMap.w, 1 / this.worldMap.h, 1 / near, 0);
    // Wider filters reach further across a slope and need more distance from the surface (metres).
    const k = p.shadowTaps === 1 ? 0.95 : p.shadowTaps === 4 ? 1.35 : 1.9; G.shadowOffset.value.set(2 * this.nearHalf / near * k * 0.8, 2 * m.half / mid * k, 2 * f.half / far * k, 0);
  }

  /** Static casters changed: chunks streamed in or out, a lamp post was knocked over. The cached maps follow within a fraction of a second. */
  markDirty(which: 'all' | 'mid' | 'far' = 'all'): void { if (which !== 'far') this.mid.dirty = true; if (which !== 'mid') this.far.dirty = true; }

  private forget(): void { for (const c of this.cached) { c.shown.valid = c.busy = false; c.dirty = true; c.since = 1e9; c.fade = 1; } for (let i = 0; i < 5; i++) this.close(i); }

  /** Draw everything that is due this frame. ground = height of the ground below the camera. Matrices of the scene must be up to date. */
  render(scene: Scene, camera: Camera, ground: number, dt: number): void {
    const st = this.stats; st.near = st.world = 0;
    const c = G.sunColor.value, lit = Math.max(c.r, c.g, c.b) * G.shadowStrength.value, dir = _dir.copy(G.sunDir.value);
    if (!this.enabled || !this.nearMap || !this.worldMap || lit < 0.004 || dir.y < 0.015) { if (G.shadowOn.value) this.forget(); G.shadowOn.value = 0; return; }
    if (dir.y < 0.06) { dir.y = 0; dir.normalize().multiplyScalar(Math.sqrt(1 - 0.06 * 0.06)); dir.y = 0.06; }           // endless shadows at sunset: stop at 3.4 degrees
    G.shadowOn.value = 1;
    const r = this.renderer, gl = r.getContext() as WebGL2RenderingContext, auto = r.autoClear, sort = r.sortObjects, target = r.getRenderTarget(), world = scene.matrixWorldAutoUpdate, over = scene.overrideMaterial, bg = scene.background;
    r.autoClear = r.sortObjects = scene.matrixWorldAutoUpdate = false; scene.overrideMaterial = null; scene.background = null; if (this.clamp) gl.enable(DEPTH_CLAMP);

    // Moving casters.
    const near = this.near; this.focusAt(camera, ground, this.nearHalf * 0.7, _focus); near.place(dir, _focus, this.nearHalf, 9, 14, this.nearSize, 260, near); near.depth(near.d1 + (this.clamp ? 0 : 70), this.reversed);
    this.pass(scene, this.nearMap, 0, 0, this.nearSize, near, LAYER.shadowNear, 70, null, 0, true); this.open(0, near, this.nearMap, 0, 0, this.nearSize); st.near = this.count;

    // The static world: one refresh at a time, the mid cascade first.
    for (const m of this.cached) { m.since++; if (m.fade < 1) { m.fade = Math.min(1, m.fade + dt / 0.22); if (m.fade >= 1) this.close(m.oldSlot); } }
    for (const m of this.cached) {
      this.focusAt(camera, ground, m.push, _focus);
      const s = m.shown, moved = s.valid ? s.focus.distanceTo(_focus) : 1e9, turned = s.valid ? Math.acos(Math.min(1, s.S.dot(dir))) / RAD : 180, urgent = s.valid ? moved > m.half * 0.75 || turned > 4 : lit > 0.25;   // a rising moon may take its time
      if (!m.busy) {
        if (!urgent && m.fade < 1) continue;
        if (!(moved > m.half / 3 || turned > m.angle || (m.dirty && m.since >= m.every))) continue;
        m.next.place(dir, _focus, m.half, m.rise, m.relief, m.size, m.maxRange, s); m.reach = Math.min(1500, 340 / Math.max(0.12, dir.y)); m.next.depth(m.next.d1 + (this.clamp ? 0 : m.reach), this.reversed); m.busy = true; m.dirty = false; m.drawn.clear();
      }
      const t = m.tiles[1 - m.front]!, done = this.pass(scene, this.worldMap, t.x, t.y, m.size, m.next, m.layer, m.reach, m, urgent ? Infinity : this.budget, m.drawn.size === 0); st.world += this.count;
      if (done) {
        const old = m.tiles[m.front]!, blend = s.valid && !urgent; if (blend) this.open(m.oldSlot, s, this.worldMap, old.x, old.y, m.size); else this.close(m.oldSlot);
        m.fade = blend ? 0.001 : 1; m.front = 1 - m.front; s.copy(m.next); this.open(m.slot, s, this.worldMap, t.x, t.y, m.size); m.busy = false; m.since = 0; st.refreshes++;
      }
      if (!urgent) break;                                // spread the work: never two refreshes in one frame
    }
    G.shadowFade.value.set(this.mid.fade, this.far.fade);

    if (this.clamp) gl.disable(DEPTH_CLAMP); r.autoClear = auto; r.sortObjects = sort; scene.matrixWorldAutoUpdate = world; scene.overrideMaterial = over; scene.background = bg; r.setRenderTarget(target);
  }

  /** A point on the ground in front of the camera: the maps cover what is seen, not what lies behind. */
  private focusAt(camera: Camera, ground: number, push: number, out: Vector3): void {
    const e = camera.matrixWorld.elements, h = Math.max(0, e[13] - ground); _fwd.set(-e[8], -e[9], -e[10]); const flat = Math.hypot(_fwd.x, _fwd.z), reach = _fwd.y < -0.01 ? Math.min(push, h * flat / -_fwd.y) : push * Math.min(1, flat * 1.5), k = flat > 1e-4 ? reach / flat : 0;
    out.set(e[12] + _fwd.x * k, ground, e[14] + _fwd.z * k);
  }

  /** Draw one map. Returns true when every caster has been drawn (always, without a budget). */
  private pass(scene: Scene, map: MapTarget, x: number, y: number, size: number, p: Placement, layer: number, toward: number, job: Cached | null, budget: number, clear: boolean): boolean {
    const r = this.renderer, cam = this.cam, t = map.target, mid = (p.d0 + p.d1) / 2, half = (p.d1 - p.d0) / 2;
    cam.matrixWorld.makeBasis(p.X, p.Y, p.S).setPosition(p.X.x * p.cx + p.Y.x * p.cy + p.S.x * mid, p.X.y * p.cx + p.Y.y * p.cy + p.S.y * mid, p.X.z * p.cx + p.Y.z * p.cy + p.S.z * mid); cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    cam.left = -p.hx; cam.right = p.hx; cam.top = p.hy; cam.bottom = -p.hy; cam.near = -(half + toward); cam.far = half; cam.updateProjectionMatrix(); cam.layers.set(layer);
    // The matrix that places vertices: a tight depth range around the receivers. Casters nearer to the sun are clamped onto its near side.
    const kz = this.reversed ? p.kz : 2 * p.kz, oz = this.reversed ? p.oz : 2 * p.oz - 1;
    G.caster.value.copy(_m.set(p.X.x / p.hx, p.X.y / p.hx, p.X.z / p.hx, -p.cx / p.hx, p.Y.x / p.hy, p.Y.y / p.hy, p.Y.z / p.hy, -p.cy / p.hy, p.S.x * kz, p.S.y * kz, p.S.z * kz, oz, 0, 0, 0, 1));
    t.viewport.set(x, y, size, size); t.scissor.set(x, y, size, size); t.scissorTest = size !== map.w || size !== map.h; r.setRenderTarget(t); if (clear) { r.state.buffers.depth.setMask(true); r.clear(false, true, false); }
    const list = r.renderLists.get(scene, 0) as any; this.push = list.push; list.push = job ? this.pushSome : this.pushAll;
    this.job = job; this.left = 0; this.tris = budget; this.lastId = -1; this.count = 0;
    try { r.render(scene, cam); } finally { list.push = this.push; this.push = null; }
    return this.left === 0;
  }
  // Render-list hooks: replace every material by its depth-only counterpart, and for cached maps only let through what fits the budget.
  private pushAll = (object: any, geometry: any, material: any, order: number, z: number, group: any, camera: any): void => { this.count++; this.push!(object, geometry, depthMaterial(object, material), order, z, group, camera); };
  private pushSome = (object: any, geometry: any, material: any, order: number, z: number, group: any, camera: any): void => {
    if (object.id !== this.lastId) {
      this.lastId = object.id; const drawn = this.job!.drawn; this.lastTaken = false; if (drawn.has(object.id)) return;
      if (this.tris <= 0) { this.left++; return; }
      this.tris -= triangles(object, geometry); drawn.add(object.id); this.lastTaken = true;
    }
    if (this.lastTaken) this.pushAll(object, geometry, material, order, z, group, camera);
  };

  /** Publish a map to the shaders / take it away again (an impossible position: x = 2 lies outside of every map). */
  private open(slot: number, p: Placement, map: MapTarget, x: number, y: number, size: number): void {
    const a = G.shadowRows.value, o = slot * 12;
    a[o] = p.X.x / p.hx; a[o + 1] = p.X.y / p.hx; a[o + 2] = p.X.z / p.hx; a[o + 3] = -p.cx / p.hx; a[o + 4] = p.Y.x / p.hy; a[o + 5] = p.Y.y / p.hy; a[o + 6] = p.Y.z / p.hy; a[o + 7] = -p.cy / p.hy;
    a[o + 8] = p.S.x * p.kz; a[o + 9] = p.S.y * p.kz; a[o + 10] = p.S.z * p.kz; a[o + 11] = p.oz; G.shadowRects.value[slot]!.set((x + size / 2) / map.w, (y + size / 2) / map.h, size / 2 / map.w, size / 2 / map.h);
  }
  private close(slot: number): void { const a = G.shadowRows.value, o = slot * 12; a.fill(0, o, o + 12); a[o + 3] = 2; a[o + 7] = 2; }

  /** Depth-only framebuffer around a three.js DepthTexture (three itself always wants a colour attachment, which would cost half as much memory again). */
  private map(w: number, h: number): MapTarget {
    const r = this.renderer, gl = r.getContext() as WebGL2RenderingContext, texture = new DepthTexture(w, h, UnsignedShortType); texture.name = 'sun shadows'; texture.compareFunction = this.reversed ? GreaterEqualCompare : LessEqualCompare; texture.magFilter = texture.minFilter = LinearFilter; texture.needsUpdate = true; r.initTexture(texture);
    const target = new WebGLRenderTarget(w, h, { depthBuffer: false }), fbo = gl.createFramebuffer()!, before = r.getRenderTarget(); r.state.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, (r.properties.get(texture) as any).__webglTexture, 0); gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE); (r as any).setRenderTargetFramebuffer(target, fbo);
    r.setRenderTarget(target); r.state.buffers.depth.setMask(true); r.clear(false, true, false); r.setRenderTarget(before); return { texture, target, fbo, w, h };
  }
  private free(): void {
    const r = this.renderer, gl = r.getContext() as WebGL2RenderingContext; G.shadowNearMap.value = G.shadowMap.value = null; G.shadowOn.value = 0;
    for (const m of [this.nearMap, this.worldMap]) if (m) { r.setRenderTarget(null); gl.deleteFramebuffer(m.fbo); r.properties.remove(m.target); m.texture.dispose(); } this.nearMap = this.worldMap = null;
  }
  dispose(): void { this.free(); this.key = ''; }
}
