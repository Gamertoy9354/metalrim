// The render pipeline: owns the canvas, the WebGLRenderer and the order in which a frame is drawn.
//
//   shadow maps and other pre-passes  ->  scene (HDR, reversed 32-bit depth, optional MSAA)  ->  soft particles  ->  post effects  ->  bloom  ->  composite
//
// Dynamic resolution: all targets are allocated once for the largest scale of the preset; a frame only uses the lower left part of them. Changing the
// resolution therefore costs nothing and can follow the GPU load from second to second.
//
// Hooks for other modules (game.get<RenderPipeline>('render')):
//   addPrePass(draw, order)   draw something before the scene: light map (200), reflection probe (300). Shadows run at 100.
//   addPost(effect)           work on the HDR picture + depth before bloom: SSR, ambient occlusion, god rays, depth of field ...
//   look / accent             picture style / short-lived additions, see post/composite.ts
//   setScene(override)        draw the garage instead of the world
//   warmup(), capture()       compile everything before the first frame; PNG for photo mode
import {
  DepthTexture, DirectionalLight, FloatType, Frustum, HemisphereLight, InstancedMesh, LinearFilter, Matrix4, Mesh, NearestFilter, PlaneGeometry, RGBAFormat, RGBFormat, HalfFloatType, Scene, SRGBColorSpace, NoToneMapping, UnsignedInt101111Type, UnsignedIntType, Vector2,
  WebGLCoordinateSystem, WebGLRenderer, WebGLRenderTarget, type Camera, type Object3D, type PerspectiveCamera, type Texture,
} from 'three';
import type { Game, GameSystem, QualityPreset } from '../core/contracts/game.ts';
import type { SceneOverride } from '../core/contracts/systems.ts';
import type { GameCore } from '../core/game.ts';
import { perf } from '../core/perf.ts';
import { ensureGlobals, G, LAYER, points, setShaderConfig } from './globals.ts';
import { solidDepth, SunShadows } from './shadows.ts';
import { Bloom } from './post/bloom.ts';
import { Accent, Composite, Look } from './post/composite.ts';
import { hdrTarget, packedFloat, ScreenPass, screenCamera, screenScene, usePackedFloat } from './post/screen.ts';

export interface FrameContext { renderer: WebGLRenderer; scene: Scene; camera: Camera; dt: number; real: number; frame: number }
export type PrePass = (c: FrameContext) => void;

/** What a post effect gets. Only the lower left width x height pixels of color and depth are in use: sample at vUv * uv. */
export interface PostContext extends FrameContext {
  color: Texture; depth: Texture; output: WebGLRenderTarget;
  width: number; height: number; fullWidth: number; fullHeight: number; uv: Vector2;
  /** World -> clip of this and of the previous frame (motion blur, reprojection). */
  viewProjection: Matrix4; previousViewProjection: Matrix4; quality: QualityPreset; look: Look; accent: Accent;
}
export interface PostEffect {
  readonly name: string; order?: number;
  /** 'replace': read color, write the complete new picture to output. 'over': blend something on top of output; color is not readable then. */
  kind: 'replace' | 'over';
  active(c: PostContext): boolean; render(c: PostContext): void; resize?(fullWidth: number, fullHeight: number): void; passes?(): ScreenPass[]; dispose?(): void;
}
export type DebugView = '' | 'depth' | 'shadow-near' | 'shadow-world' | 'bloom';

const MAIN_LAYERS = 1 << LAYER.main | 1 << LAYER.noReflect | 1 << LAYER.noShadow, FX_LAYER = 1 << LAYER.fx, _viewProj = new Matrix4(), _size = new Vector2();
/** View frustum of a camera in world space, correct for the reversed depth range that the pipeline uses. For culling in update(). */
export function cameraFrustum(camera: Camera, out: Frustum): Frustum { _viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); return out.setFromProjectionMatrix(_viewProj, WebGLCoordinateSystem, (camera as any).reversedDepth === true); }

/* ------------------------------------------------ GPU timer ------------------------------------------------ */
type Section = 'shadow' | 'main' | 'post';
/** Non-blocking GPU stopwatch: results arrive a few frames later and are never waited for. */
class GpuTimer {
  readonly ms: Record<Section, number> = { shadow: 0, main: 0, post: 0 }; total = 0; available: boolean; fresh = false;
  private gl: WebGL2RenderingContext; private ext: any; private spare: WebGLQuery[] = []; private queue: { q: WebGLQuery; s: Section; f: number }[] = []; private open = false; private sum = 0; private frame = -1;
  constructor(gl: WebGL2RenderingContext) { this.gl = gl; this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2'); this.available = !!this.ext && (gl.getQuery(this.ext.TIME_ELAPSED_EXT, this.ext.QUERY_COUNTER_BITS_EXT) as unknown as number) > 0; }
  begin(s: Section, frame: number): void { if (!this.available || this.open || this.queue.length > 40) return; const e = { q: this.spare.pop() ?? this.gl.createQuery()!, s, f: frame }; this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, e.q); this.queue.push(e); this.open = true; }
  end(): void { if (this.open) { this.gl.endQuery(this.ext.TIME_ELAPSED_EXT); this.open = false; } }
  poll(): void {
    this.fresh = false; if (!this.available || !this.queue.length) return; const gl = this.gl, broken = gl.getParameter(this.ext.GPU_DISJOINT_EXT) as boolean;
    while (this.queue.length) {
      const e = this.queue[0]!; if (this.open && this.queue.length === 1) break; if (!broken && !gl.getQueryParameter(e.q, gl.QUERY_RESULT_AVAILABLE)) break; this.queue.shift(); this.spare.push(e.q); if (broken) continue;
      const ms = (gl.getQueryParameter(e.q, gl.QUERY_RESULT) as number) / 1e6; this.ms[e.s] += (ms - this.ms[e.s]) * 0.08;
      if (e.f !== this.frame) { if (this.frame >= 0) { this.total += (Math.min(this.sum, 200) - this.total) * (this.total ? 0.12 : 1); this.fresh = true; } this.frame = e.f; this.sum = 0; } this.sum += ms;
    }
  }
}

const VIEW = /* glsl */`
uniform sampler2D tColor; uniform sampler2D tDepth; uniform vec4 uRect; uniform int uMode;
#include <mr_pars_fragment>
float read(highp sampler2DShadow m, vec2 uv) { float lo = 0.0, hi = 1.0; for (int i = 0; i < 9; i++) { float k = (lo + hi) * 0.5, v = textureLod(m, vec3(uv, k), 0.0);
	#ifdef USE_REVERSED_DEPTH_BUFFER
	if (v > 0.5) hi = k; else lo = k;                     // the comparison is "reference >= stored"
	#else
	if (v > 0.5) lo = k; else hi = k;
	#endif
	} return (lo + hi) * 0.5; }
void main() {
	vec3 c = vec3(0.0); vec2 uv = min(vUv * uRect.xy, uRect.zw);
	if (uMode == 1) { float d = mrLinearDepth(textureLod(tDepth, uv, 0.0).r); c = vec3(fract(d * 0.1) * 0.15 + 0.85 * exp(-d * 0.004)); }
	else if (uMode == 2) c = vec3(read(mrShadowNear, vUv)); else if (uMode == 3) c = vec3(read(mrShadowStatic, vUv)); else c = pow(textureLod(tColor, vUv, 0.0).rgb, vec3(0.4545));
	gl_FragColor = vec4(c, 1.0);
}`;

export class RenderPipeline implements GameSystem {
  readonly name = 'render';
  readonly look = new Look(); readonly accent = new Accent();
  canvas!: HTMLCanvasElement; renderer!: WebGLRenderer; shadows!: SunShadows; bloom!: Bloom; composite!: Composite;
  /** Canvas pixels, largest internal pixels, internal pixels of the current frame, current resolution scale. */
  width = 0; height = 0; fullWidth = 0; fullHeight = 0; w = 0; h = 0; scale = 1;
  /** Camera of the last drawn frame. */
  readonly viewProjection = new Matrix4(); readonly previousViewProjection = new Matrix4(); readonly frustum = new Frustum();
  /** Another picture instead of the final one, for debugging. */
  view: DebugView = '';
  frame = 0; reversed = false; lost = false;
  private game!: GameCore; private hdr: WebGLRenderTarget | null = null; private fx: { target: WebGLRenderTarget; fbo: WebGLFramebuffer; copy: WebGLRenderTarget } | null = null; private over: { target: WebGLRenderTarget; fbo: WebGLFramebuffer } | null = null; private swap: [WebGLRenderTarget, WebGLRenderTarget] | null = null;
  private pre: { draw: PrePass; order: number }[] = []; private posts: PostEffect[] = []; private lights = new WeakMap<Scene, { sun: DirectionalLight; sky: HemisphereLight }>(); private used = new Accent();
  private override: SceneOverride | null = null; private lastScene: Scene | null = null; private ctx!: PostContext; private timer!: GpuTimer; private debug: ScreenPass | null = null; private observer: ResizeObserver | null = null; private stops: (() => void)[] = [];
  private stale = 0; private locked: number | null = null; private interval = 16.7; private since = 0; private calm = 0; private patience = 5; private trial = 0; private samples = 0; private hush = 0;

  init(game: Game): void {
    this.game = game as GameCore; const canvas = this.canvas = document.createElement('canvas'); canvas.id = 'view'; canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;outline:none';
    (document.getElementById('app') ?? document.body).appendChild(canvas);
    const gl = canvas.getContext('webgl2', { alpha: false, depth: false, stencil: false, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: false }); if (!gl) throw new Error('WebGL 2 is not available.');
    this.reversed = !!gl.getExtension('EXT_clip_control');      // reversed floating-point depth: no z-fighting between 0.12 m and 9 km
    const r = this.renderer = new WebGLRenderer({ canvas, context: gl, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance', reversedDepthBuffer: this.reversed });
    r.setPixelRatio(1); r.toneMapping = NoToneMapping; r.outputColorSpace = SRGBColorSpace; r.autoClear = false; r.shadowMap.enabled = false; r.info.autoReset = false; r.debug.checkShaderErrors = (import.meta as any).env?.DEV ?? true;
    game.gl = r; ensureGlobals(r); this.prepare(game.camera); usePackedFloat(this.canDrawPacked());
    this.timer = new GpuTimer(gl); this.shadows = new SunShadows(r); this.bloom = new Bloom(); this.composite = new Composite();
    this.addPrePass((c) => { const y = this.game.world?.ground?.height(G.camPos.value.x, G.camPos.value.z); this.shadows.render(c.scene, c.camera, y !== undefined && y > -1e3 && y < 1e4 ? y : 0, c.dt || c.real); }, 100);
    const s = game.settings, q = game.quality;
    this.stops.push(q.onChange(() => this.configure()), s.onChange((k, v) => { if (k === 'fpsCap') this.game.loop.fpsCap = v; else if (k === 'brightness') this.composite.brightness = v; })); this.composite.brightness = s.v.brightness;
    this.observer = new ResizeObserver(() => { this.stale ||= performance.now(); }); this.observer.observe(canvas);
    canvas.addEventListener('webglcontextlost', this.onLost); canvas.addEventListener('webglcontextrestored', () => location.reload());
    this.scale = q.p.name === 'low' ? Math.min(q.p.scaleMax, 0.9) : q.p.scaleMax; this.configure(); this.resize();
    this.ctx = { renderer: r, scene: game.scene, camera: game.camera, dt: 0, real: 0, frame: 0, color: this.hdr!.texture, depth: this.hdr!.depthTexture!, output: this.hdr!, width: 0, height: 0, fullWidth: 0, fullHeight: 0, uv: new Vector2(1, 1), viewProjection: this.viewProjection, previousViewProjection: this.previousViewProjection, quality: q.p, look: this.look, accent: this.used };
    (game as GameCore).renderFrame = (dt, real) => this.render(dt, real);
  }

  /* ------------------------------------------------ hooks ------------------------------------------------ */
  /** Draw something before the scene, every frame. Lower order runs first. Returns a function that removes it. */
  addPrePass(draw: PrePass, order = 500): () => void { const e = { draw, order }; this.pre.push(e); this.pre.sort((a, b) => a.order - b.order); return () => { this.pre = this.pre.filter((x) => x !== e); }; }
  addPost(effect: PostEffect): () => void { this.posts.push(effect); this.posts.sort((a, b) => (a.order ?? 0) - (b.order ?? 0)); if (this.fullWidth) effect.resize?.(this.fullWidth, this.fullHeight); return () => { this.posts = this.posts.filter((x) => x !== effect); effect.dispose?.(); }; }
  /** Draw another scene instead of the world, null = back to the world. The world stays as it is. Whoever overrides the scene also owns the values in G (sun, sky, fog) until it gives it back. */
  setScene(o: SceneOverride | null): void { this.override = o; if (o) this.prepare(o.camera); this.stale ||= 1; }
  get overridden(): boolean { return this.override !== null; }
  /** Pin the resolution scale (tests, benchmarks); null = automatic. */
  lockScale(s: number | null): void { this.locked = s; if (s !== null) this.scale = Math.min(s, this.game.quality.p.scaleMax); }
  /** GPU milliseconds per section, smoothed. All zero when the browser has no timer queries. */
  get gpu(): { shadow: number; main: number; post: number; total: number; available: boolean } { const t = this.timer; return { shadow: t.ms.shadow, main: t.ms.main, post: t.ms.post, total: t.total, available: t.available }; }

  private prepare(camera: Camera): void { camera.layers.mask = MAIN_LAYERS | FX_LAYER; const c = camera as any; if (c._reversedDepth !== this.reversed) { c._reversedDepth = this.reversed; c.updateProjectionMatrix?.(); } }
  /** The only two three.js lights. They carry G.sunColor and the sky colours into the built-in materials and must be the same in every pass. */
  private light(scene: Scene): { sun: DirectionalLight; sky: HemisphereLight } {
    let l = this.lights.get(scene); if (l) return l; const sun = new DirectionalLight(), sky = new HemisphereLight(); sun.name = 'MetalRim sun'; sky.name = 'MetalRim sky'; sun.layers.enableAll(); sky.layers.enableAll();
    scene.add(sun, sky); l = { sun, sky }; this.lights.set(scene, l); return l;
  }

  /* ------------------------------------------------ size and quality ------------------------------------------------ */
  private configure(): void {
    const p = this.game.quality.p; setShaderConfig(p.shadowTaps, p.softParticles); this.shadows.configure(p); this.composite.configure(p);
    if (this.locked === null) this.scale = Math.min(p.scaleMax, Math.max(p.scaleMin, this.scale)); this.patience = 5; this.stale ||= 1; this.hush = 40;
  }
  private resize(): void {
    const p = this.game.quality.p, box = this.canvas.parentElement!, dpr = Math.min(window.devicePixelRatio || 1, p.dprMax), w = Math.max(64, Math.round((box.clientWidth || innerWidth) * dpr)), h = Math.max(64, Math.round((box.clientHeight || innerHeight) * dpr)); this.stale = 0; this.hush = Math.max(this.hush, 20);
    if (w !== this.width || h !== this.height) { this.width = w; this.height = h; this.renderer.setSize(w, h, false); }
    for (const c of [this.game.camera, this.override?.camera as PerspectiveCamera | undefined]) if (c?.isPerspectiveCamera && Math.abs(c.aspect - w / h) > 1e-4) { c.aspect = w / h; c.updateProjectionMatrix(); }
    this.allocate(Math.round(w * p.scaleMax), Math.round(h * p.scaleMax), p);
  }
  private allocate(w: number, h: number, p: QualityPreset): void {
    const soft = p.softParticles, r = this.renderer;
    if (!this.hdr || this.hdr.width !== w || this.hdr.height !== h || this.hdr.samples !== p.msaa || !!this.fx !== soft) {
      this.free(); const packed = packedFloat(), depth = this.depth(w, h, 'scene depth');
      this.hdr = new WebGLRenderTarget(w, h, { format: packed ? RGBFormat : RGBAFormat, type: packed ? UnsignedInt101111Type : HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, generateMipmaps: false, samples: p.msaa, depthTexture: depth, depthBuffer: true, stencilBuffer: false });
      this.hdr.texture.name = 'scene'; r.initRenderTarget(this.hdr);
      if (soft) { const copy = new WebGLRenderTarget(w, h, { depthTexture: this.depth(w, h, 'scene depth copy'), depthBuffer: true }); copy.texture.name = 'unused'; r.initRenderTarget(copy); this.fx = { ...this.wrap(this.hdr, true), copy }; G.sceneDepth.value = copy.depthTexture; }
      this.fullWidth = w; this.fullHeight = h; for (const e of this.posts) e.resize?.(w, h);
    }
    this.bloom.configure(w, h, p.bloomMips, p.lensFx);
  }
  private depth(w: number, h: number, name: string): DepthTexture { const d = new DepthTexture(w, h, this.reversed ? FloatType : UnsignedIntType); d.minFilter = d.magFilter = NearestFilter; d.name = name; return d; }
  /** A second framebuffer around the (resolved) colour of a target, with or without its depth: for drawing on top of a finished picture. */
  private wrap(t: WebGLRenderTarget, depth: boolean): { target: WebGLRenderTarget; fbo: WebGLFramebuffer } {
    const r = this.renderer, gl = r.getContext() as WebGL2RenderingContext, fbo = gl.createFramebuffer()!, target = new WebGLRenderTarget(t.width, t.height, { depthBuffer: false }), id = (x: Texture): WebGLTexture => (r.properties.get(x) as any).__webglTexture;
    r.state.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, id(t.texture), 0); if (depth) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, id(t.depthTexture!), 0);
    (r as any).setRenderTargetFramebuffer(target, fbo); r.setRenderTarget(null); return { target, fbo };
  }
  private free(): void {
    const r = this.renderer, gl = r.getContext() as WebGL2RenderingContext; r.setRenderTarget(null); for (const x of [this.fx, this.over]) if (x) { gl.deleteFramebuffer(x.fbo); r.properties.remove(x.target); }
    if (this.fx) { this.fx.copy.depthTexture?.dispose(); this.fx.copy.dispose(); } G.sceneDepth.value = null; if (this.hdr) { this.hdr.depthTexture?.dispose(); this.hdr.dispose(); } for (const t of this.swap ?? []) t.dispose(); this.hdr = this.fx = this.over = this.swap = null;
  }
  private canDrawPacked(): boolean {
    const gl = this.renderer.getContext() as WebGL2RenderingContext; if (!gl.getExtension('EXT_color_buffer_float')) return false; const t = gl.createTexture(), f = gl.createFramebuffer(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R11F_G11F_B10F, 4, 4); gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE; gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.bindTexture(gl.TEXTURE_2D, null); gl.deleteFramebuffer(f); gl.deleteTexture(t); return ok;
  }

  /* ------------------------------------------------ dynamic resolution ------------------------------------------------ */
  // Down: only when frames are really late AND the GPU is the reason. Integrated GPUs lower their clock while they have time to spare, so a high reading alone
  // means nothing. Up: when the prediction leaves room, or as a careful trial after a calm while; a failed trial doubles the wait before the next one.
  private control(real: number): void {
    const p = this.game.quality.p, t = this.timer, target = 1000 / (this.game.loop.fpsCap || 60), ms = Math.min(real * 1000, target * 2.5); t.poll();
    if (this.hush > 0) { this.hush--; t.total = 0; this.interval = Math.min(target, 16.7); this.since = this.samples = 0; return; }       // photos, new sizes and fresh shaders say nothing about the usual load
    perf.gpu = t.total; this.interval += (ms - this.interval) * 0.06; this.since += real; this.samples++;
    if (this.locked !== null) { perf.scale = this.scale; return; }
    const late = this.interval > target * 1.07, g = t.available ? t.total : perf.cpu > target * 0.8 ? 0 : this.interval, bound = g > target * 0.8; this.calm = late ? 0 : this.calm + real;
    if (late && bound && this.since > 0.45 && this.samples > 30) {
      if (this.trial && this.since < 4) { this.patience = Math.min(90, this.patience * 2); this.scale = this.trial; this.trial = 0; this.since = 0; }
      else this.setScale(this.scale * Math.max(0.85, Math.min(0.96, Math.sqrt(target * 0.86 / g))));
    } else if (!late && this.scale < p.scaleMax) {
      const next = Math.min(p.scaleMax, this.scale + 0.05), k = next * next / (this.scale * this.scale), roomy = t.available && g * k < target * 0.78;
      if ((roomy && this.since > 1.5 && this.calm > 1.5) || (this.calm > this.patience && this.since > this.patience)) { this.trial = this.scale; this.setScale(next); } else if (this.since > 4) this.trial = 0;
    }
    perf.scale = this.scale;
  }
  private setScale(s: number): void { const p = this.game.quality.p; this.scale = Math.round(Math.min(p.scaleMax, Math.max(p.scaleMin, s)) * 100) / 100; this.since = 0; this.calm = 0; this.interval = Math.min(this.interval, 17); }

  /* ------------------------------------------------ a frame ------------------------------------------------ */
  private render(dt: number, real: number): void {
    if (this.lost) return; if (this.stale && (this.stale === 1 || performance.now() - this.stale > 140)) this.resize();
    this.control(real); this.frame++; const a = this.accent, u = this.used;
    u.blur = a.blur; u.aberration = a.aberration; u.vignette = a.vignette; u.exposure = a.exposure; u.saturation = a.saturation; u.contrast = a.contrast; u.temperature = a.temperature; u.bloom = a.bloom; u.grain = a.grain; u.fade = a.fade; u.flash = a.flash; u.fadeColor.copy(a.fadeColor); u.center.copy(a.center); u.clear.copy(a.clear); a.reset();
    if (this.game.quality.name === 'realistic') {
      u.saturation -= .135; u.contrast -= .075; u.aberration = 0;
      u.bloom -= .14; u.blur *= .42; u.vignette -= .08;
    }
    this.w = Math.max(16, Math.min(this.fullWidth, Math.round(this.fullWidth * this.scale / this.game.quality.p.scaleMax / 2) * 2)); this.h = Math.max(16, Math.min(this.fullHeight, Math.round(this.fullHeight * this.scale / this.game.quality.p.scaleMax / 2) * 2));
    this.draw(dt, real, null);
    const i = this.renderer.info; perf.draws = i.render.calls; perf.tris = i.render.triangles; perf.programs = i.programs?.length ?? 0; perf.geometries = i.memory.geometries; perf.textures = i.memory.textures;
  }

  private draw(dt: number, real: number, output: WebGLRenderTarget | null): void {
    const r = this.renderer, o = this.override, game = this.game, scene = o ? o.scene : game.scene, camera = o ? o.camera : game.camera, hdr = this.hdr!, c = this.ctx, w = this.w, h = this.h, t = this.timer, f = this.frame;
    r.info.reset(); G.time.value = game.time % 7200; G.frame.value = f % 4096; G.delta.value = dt;
    if (scene !== this.lastScene) { this.lastScene = scene; this.composite.resetEye(); this.shadows.markDirty(); this.prepare(camera); }
    const l = this.light(scene), auto = scene.matrixWorldAutoUpdate; l.sun.position.copy(G.sunDir.value); l.sun.color.copy(G.sunColor.value); l.sky.color.copy(G.skyColor.value); l.sky.groundColor.copy(G.groundColor.value);
    if (auto) scene.updateMatrixWorld(); if (camera.parent === null) camera.updateMatrixWorld(); scene.matrixWorldAutoUpdate = false;   // once per frame, not once per pass
    const e = camera.matrixWorld.elements; G.camPos.value.set(e[12], e[13], e[14]); this.previousViewProjection.copy(this.viewProjection); this.viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); if (f <= 1) this.previousViewProjection.copy(this.viewProjection); cameraFrustum(camera, this.frustum);
    points.resolve(G.camPos.value);
    c.scene = scene; c.camera = camera; c.dt = dt; c.real = real; c.frame = f; c.width = w; c.height = h; c.fullWidth = this.fullWidth; c.fullHeight = this.fullHeight; c.uv.set(w / this.fullWidth, h / this.fullHeight); c.depth = hdr.depthTexture!;

    t.begin('shadow', f); for (const p of this.pre) p.draw(c); t.end();

    // The scene. Clearing the whole target is free, clearing a part of it is not.
    t.begin('main', f); const soft = this.fx, mask = camera.layers.mask;
    hdr.viewport.set(0, 0, w, h); hdr.scissor.set(0, 0, w, h); hdr.scissorTest = false; r.setRenderTarget(hdr); r.setClearColor(G.fogColor.value, 1); r.clear(true, true, false); hdr.scissorTest = w < hdr.width || h < hdr.height; r.setRenderTarget(hdr);
    if (soft) camera.layers.mask = mask & ~FX_LAYER; r.render(scene, camera);
    if (soft) {
      // Particles go on top of the resolved picture. They test against its depth and read a copy of it.
      const gl = r.getContext() as WebGL2RenderingContext, x = soft.target, copy = (r.properties.get(soft.copy) as any).__webglFramebuffer; r.state.setScissorTest(false); r.state.bindFramebuffer(gl.READ_FRAMEBUFFER, soft.fbo); r.state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, copy);
      gl.blitFramebuffer(0, 0, hdr.width, hdr.height, 0, 0, hdr.width, hdr.height, gl.DEPTH_BUFFER_BIT, gl.NEAREST); r.state.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
      x.viewport.set(0, 0, w, h); x.scissor.set(0, 0, w, h); x.scissorTest = true; r.setRenderTarget(x); camera.layers.mask = FX_LAYER; r.render(scene, camera); camera.layers.mask = mask;
    }
    t.end();

    // Post effects. 'over' effects draw on the current picture, the others alternate between two spare targets.
    t.begin('post', f); let color: Texture = hdr.texture, at: WebGLRenderTarget | null = null, spare = 0;
    for (const p of this.posts) {
      c.color = color; if (!p.active(c)) continue;
      if (p.kind === 'over') c.output = at ?? (this.over ??= this.wrap(hdr, false)).target;
      else { const s = this.swap ??= [this.plain('post a'), this.plain('post b')]; c.output = s[spare]!; spare = 1 - spare; }
      c.output.viewport.set(0, 0, w, h); c.output.scissor.set(0, 0, w, h); c.output.scissorTest = false; p.render(c); if (p.kind === 'replace') { at = c.output; color = at.texture; }
    }
    const s = game.settings.v, k = this.look, lens = this.bloom.streakTexture !== null && k.streaks > 0;
    if (k.bloom + this.used.bloom > 0) this.bloom.render(r, color, hdr.width, hdr.height, w, h, k.exposure, k, lens);
    this.composite.render(r, { source: color, width: w, height: h, sourceWidth: hdr.width, sourceHeight: hdr.height, bloom: this.bloom.texture, streaks: this.bloom.streakTexture }, k, this.used, output ? output.width : this.width, output ? output.height : this.height, f, dt, s.reduceFlash ? 0.25 : 1, s.motionBlur, output);
    if (this.view) this.show(color); t.end(); scene.matrixWorldAutoUpdate = auto;
  }
  private plain(name: string): WebGLRenderTarget { return hdrTarget(this.hdr!.width, this.hdr!.height, name); }
  private show(color: Texture): void {
    const d = this.debug ??= new ScreenPass('debug view', VIEW, { tColor: { value: null }, tDepth: { value: null }, uRect: { value: new Float32Array(4) }, uMode: { value: 0 }, mrShadowNear: G.shadowNearMap, mrShadowStatic: G.shadowMap }), h = this.hdr!, v = d.u.uRect!.value as Float32Array;
    v[0] = this.w / h.width; v[1] = this.h / h.height; v[2] = (this.w - 0.5) / h.width; v[3] = (this.h - 0.5) / h.height; d.u.uMode!.value = { depth: 1, 'shadow-near': 2, 'shadow-world': 3, bloom: 4 }[this.view as string] ?? 4; d.u.tDepth!.value = h.depthTexture; d.u.tColor!.value = this.bloom.texture ?? color; d.draw(this.renderer, null);
  }

  /* ------------------------------------------------ loading, photos, trouble ------------------------------------------------ */
  /** Compile every material that is in the scene (or in `extra`: things that appear later, like sparks) without blocking, then draw all of it once, tiny: nothing is compiled or uploaded during the drive. */
  async warmup(scene: Scene = this.override?.scene ?? this.game.scene, extra: Object3D[] = []): Promise<void> {
    const r = this.renderer, camera = this.game.camera; this.light(scene); scene.updateMatrixWorld();
    const jobs: Promise<unknown>[] = [], add = (s: Object3D, c: Camera, t: WebGLRenderTarget | null, lit: Scene | null = null): void => { r.setRenderTarget(t); jobs.push((r as any).compileAsync(s, c, lit)); };
    add(scene, camera, this.hdr); for (const x of extra) if (!x.parent) add(x, camera, this.hdr, scene);
    const box = new Scene(), g = new PlaneGeometry(0.01, 0.01); box.add(new Mesh(g, solidDepth), new InstancedMesh(g, solidDepth, 1)); add(box, camera, null, scene);
    for (const p of [...this.composite.passes(), ...this.bloom.passes(), ...this.posts.flatMap((e) => e.passes?.() ?? [])]) add(screenScene(p), screenCamera, null);
    r.setRenderTarget(null); await Promise.all(jobs); if (this.lost) return;
    // First use: Direct3D finishes its shaders and geometry is uploaded only when something is really drawn.
    const hidden: Object3D[] = [], auto = scene.matrixWorldAutoUpdate; scene.traverse((o) => { if (o.frustumCulled) { o.frustumCulled = false; hidden.push(o); } }); const h = this.hdr!; h.viewport.set(0, 0, 4, 4); h.scissor.set(0, 0, 4, 4); h.scissorTest = true; scene.matrixWorldAutoUpdate = false; r.setRenderTarget(h);
    try { const m = camera.layers.mask; if (this.fx) camera.layers.mask &= ~FX_LAYER; r.render(scene, camera); camera.layers.mask = m; } finally { for (const o of hidden) o.frustumCulled = true; scene.matrixWorldAutoUpdate = auto; r.setRenderTarget(null); g.dispose(); }
  }

  /** The current picture as an image file, at any size the GPU can hold. The view on screen does not change. */
  capture(width = this.width, height = this.height, type = 'image/png', quality = 0.95): Promise<Blob> {
    const r = this.renderer, p = this.game.quality.p, limit = r.capabilities.maxTextureSize, k = Math.min(1, limit / Math.max(width, height)), w = Math.round(width * k), h = Math.round(height * k), old = { w: this.width, h: this.height, iw: this.w, ih: this.h }, cam = (this.override?.camera ?? this.game.camera) as PerspectiveCamera, aspect = cam.aspect;
    const shape = (cw: number, ch: number, q: QualityPreset, iw: number, ih: number, a: number): void => { this.width = cw; this.height = ch; r.setSize(cw, ch, false); if (cam.isPerspectiveCamera) { cam.aspect = a; cam.updateProjectionMatrix(); } this.allocate(Math.round(cw * q.scaleMax), Math.round(ch * q.scaleMax), q); this.w = iw || this.fullWidth; this.h = ih || this.fullHeight; };
    shape(w, h, { ...p, scaleMax: 1, msaa: Math.max(p.msaa, w * h > 5e6 && p.name === 'low' ? 0 : 4) as 0 | 4 }, 0, 0, w / h); this.draw(0, 0, null);
    const blob = new Promise<Blob>((done, fail) => this.canvas.toBlob((b) => { if (b) done(b); else fail(new Error('The picture could not be encoded.')); }, type, quality));   // toBlob copies the canvas before it returns
    shape(old.w, old.h, p, old.iw, old.ih, aspect); this.draw(0, 0, null); this.hush = 30; return blob;
  }

  private onLost = (e: Event): void => {
    e.preventDefault(); this.lost = true; this.game.save.flush();
    // Reload by itself, but not in a loop: the second time within two minutes the player decides, with lighter graphics.
    const KEY = 'metalrim.lost'; let again = false; try { again = Date.now() - Number(sessionStorage.getItem(KEY) ?? 0) < 120000; sessionStorage.setItem(KEY, String(Date.now())); } catch { /* private mode */ }
    const box = document.createElement('div'); box.setAttribute('role', 'alert'); box.style.cssText = 'position:fixed;inset:0;z-index:200;display:grid;place-content:center;justify-items:start;gap:14px;padding:32px;background:#0E0F12;color:#EDEAE4;font:18px/1.45 "Barlow Condensed","Arial Narrow",system-ui,sans-serif';
    const title = document.createElement('div'), text = document.createElement('div'), button = document.createElement('button'); title.style.cssText = 'font-size:44px;font-weight:700;letter-spacing:-.01em'; text.style.cssText = 'color:#8A939E;max-width:52ch'; button.style.cssText = 'margin-top:8px;padding:10px 26px;border:0;background:#E8B04B;color:#0E0F12;font:inherit;font-size:20px;font-weight:600;cursor:pointer';
    title.textContent = 'The graphics driver restarted'; text.textContent = again ? 'It happened twice in a short time. The game will start again with lighter graphics. Your progress is saved.' : 'Your progress is saved. The game starts again in a moment.'; button.textContent = 'Start again';
    button.onclick = () => { if (again) this.game.settings.set('preset', 'low'); location.reload(); }; box.append(title, text, button); document.body.appendChild(box); if (!again) setTimeout(() => location.reload(), 2600);
  };

  dispose(): void { for (const f of this.stops) f(); this.observer?.disconnect(); this.free(); this.shadows.dispose(); this.bloom.dispose(); this.composite.dispose(); this.debug?.dispose(); for (const p of this.posts) p.dispose?.(); this.game.renderFrame = null; this.renderer.getSize(_size); this.renderer.dispose(); this.canvas.remove(); }
}
