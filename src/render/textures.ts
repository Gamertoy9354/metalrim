// World textures and atlases: small WebP files in, block-compressed GPU textures out, without a hitch.
//
//   useQuality(game.gl, game.quality);                                  // once at start-up: texture size and anisotropy follow the preset
//   const ground = loadArray(game.gl, 'ground');                        // usable at once: average colours first, the real layers stream in
//   const mat = new ShaderMaterial({ uniforms: { ...ground.uniforms }, vertexShader, fragmentShader: `#include <tx_ground> ... sampleGround(layer, uv) ...` });
//   await ground.manifest; const asphalt = ground.index.get('asphalt');
//   const leaves = loadTexture(game.gl, 'assets/trees/leaves.webp', { alphaTest: 0.5, cells: [4, 4] });      // a normal three.js Texture for any material
//
// Channels (GLSL helpers below): colour rgb = albedo (sRGB, decoded by the hardware), a = perceptual roughness | normal rg = tangent normal, x along +u, y along +v |
// mask r = glass, g = light, b = metal. v = 0 is the bottom edge of the picture.
//
// How it works: bc-encode.ts (a worker with a GL context of its own) fetches, decodes, filters and compresses; this file only copies finished blocks into the game's
// textures, at most a few megabytes per frame. The GL objects are ours and three.js sees them through ExternalTexture. CompressedArrayTexture would need all layers in
// JS memory before the first upload, uploads them in one go, and creates a new, empty texture whenever wrapping or anisotropy change.
import {
  ClampToEdgeWrapping, ExternalTexture, LinearFilter, LinearMipmapLinearFilter, MirroredRepeatWrapping, NoColorSpace, RED_GREEN_RGTC2_Format, RGBAFormat, RGBA_S3TC_DXT5_Format, RGB_S3TC_DXT1_Format,
  RepeatWrapping, SRGBColorSpace, ShaderChunk, Vector4, type PixelFormat, type Texture, type WebGLRenderer, type Wrapping,
} from 'three';
import { url } from '../core/assets.ts';
import type { Quality } from '../core/quality.ts';
import { EncodeHost, levelsOf, type BlockFormat, type Content, type FromHost, type Job, type Level, type MapName, type Output, type Source, type StandIn, type ToHost } from './bc-encode.ts';

export interface LayerMeta {
  name: string; /** Width of one tile in metres. */ metres: number; /** Height of one tile in metres (facades). */ tall?: number; /** Windows per tile (facades). */ cols?: number; rows?: number;
  /** Average albedo: srgb = 0..255, avg = linear 0..1. */ srgb?: number[]; avg?: number[]; rough?: number; /** Porosity 0..1 for patch({ wet }). */ wet?: number; /** May be rotated and mirrored freely. */ turn?: boolean;
  surface?: string; bump?: number; [key: string]: unknown;
}
export interface ArrayOptions {
  /** Edge length of a layer in pixels. Default: quality.p.texSize (follows the preset); 512 without useQuality(). */ size?: number;
  /** Default: colour + normal, facades also mask. Maps that are not loaded are a neutral 1 x 1 texture. */ maps?: MapName[];
  /** Load only these layers, in this order (garage, menus). Default: all of the manifest. */ layers?: readonly string[];
  /** Names to load first, or a function (higher = sooner). */ priority?: readonly string[] | ((name: string, index: number) => number);
  /** Default: quality.p.aniso. */ aniso?: number; /** Folder of the manifest, default 'assets/world/'. */ base?: string; /** false = RGBA8, only for comparisons. */ compress?: boolean;
}
export interface TextureArray {
  readonly set: string; readonly color: StreamTexture; readonly normal: StreamTexture; readonly mask: StreamTexture;
  /** name -> layer index. Holds the documented order at once and the real one after `manifest`. */ readonly index: ReadonlyMap<string, number>; readonly meta: readonly LayerMeta[];
  /** The json has been read (or replaced by the built-in list). */ readonly manifest: Promise<void>;
  /** Every layer is on the GPU. Never rejects: missing files become procedural stand-ins. */ readonly ready: Promise<void>; /** 0..1 */ readonly progress: number;
  /** For ShaderMaterials, named after the set: tGroundC, tGroundN, uGroundInfo | tFacadeC, tFacadeN, tFacadeM, uFacadeInfo. */ readonly uniforms: Record<string, { value: any }>;
  /** Edge length that is on screen now (0 = still average colours). */ readonly size: number;
  dispose(): void;
}
export interface TextureOptions {
  /** Colour data that the hardware converts to linear light. Default true (false for normal maps). */ srgb?: boolean;
  /** Tangent-space normal map: stored as two channels (BC5). */ normal?: boolean;
  /** The picture has soft transparency. */ alpha?: boolean; /** Cut-out threshold, same value as material.alphaTest: keeps leaves and fences from thinning out in the distance. */ alphaTest?: number;
  /** Atlas cells (columns, rows) whose coverage is balanced separately. */ cells?: [number, number];
  /** false = RGBA8 (0.5 / 1 byte per texel become 4). */ compress?: boolean; mips?: boolean; /** Default 'clamp', like three.js. */ wrap?: 'repeat' | 'clamp' | 'mirror'; aniso?: number;
  /** Default true, like TextureLoader. glTF materials need false. */ flipY?: boolean;
  /** Largest side in pixels. Default 'quality' = 2 x quality.p.texSize (1024 at LOW), which halves a 2048 atlas at LOW. */ max?: number | 'quality';
  /** Higher = sooner. Array layers have 100 downwards, the default is 50. */ priority?: number; /** Shown until the picture arrives, 0xrrggbb. Transparent textures start invisible. */ placeholder?: number;
  /** Cache name for a source that is not a url. */ key?: string;
}
/** A url below public/, or something that returns a picture. It is called again after a lost context, a quality change or refresh(). */
export type TextureSource = string | (() => ImageBitmapSource | Promise<ImageBitmapSource>);

/* ------------------------------------------------ the texture object ------------------------------------------------ */
interface Gpu { tex: WebGLTexture; target: number; w: number; h: number; depth: number; levels: Level[]; format: BlockFormat; internal: number; bytes: number }
interface Slot { gpu: Gpu | null; wrapS: number; wrapT: number; aniso: number; mips: boolean; sync(t: Texture): void }

/** A three.js texture whose GL object belongs to the streamer. The object never changes, so materials keep it while its content arrives, is resized or restored; clones share it. */
export class StreamTexture extends ExternalTexture {
  /** The picture is on the GPU. Never rejects: see `missing`. */ ready: Promise<void> = Promise.resolve();
  /** The file could not be loaded; the texture shows a stand-in or its placeholder colour. */ missing = false;
  /** Reads the source again and swaps when it is done (e.g. after drawing into a canvas). */ refresh: () => void = () => {};
  /** @internal */ slot: Slot | null = null; /** @internal */ release: () => void = () => {};
  override copy(s: ExternalTexture): this { super.copy(s); if (s instanceof StreamTexture) { this.slot = s.slot; this.ready = s.ready; this.refresh = s.refresh; } return this; }
  /** three.js must never upload anything into this texture, so `needsUpdate = true` only applies changed wrapping and anisotropy. */
  override set needsUpdate(v: boolean) { if (v) this.slot?.sync(this); }
  override dispose(): void { super.dispose(); this.release(); }
}
Object.defineProperty(StreamTexture.prototype, 'sourceTexture', { get(this: StreamTexture) { return this.slot?.gpu?.tex ?? null; }, set() { /* set by the streamer */ }, configurable: true });

const WRAP = { repeat: RepeatWrapping, clamp: ClampToEdgeWrapping, mirror: MirroredRepeatWrapping } as const;
const FORMAT: Record<BlockFormat, PixelFormat> = { bc1: RGB_S3TC_DXT1_Format, bc3: RGBA_S3TC_DXT5_Format, bc5: RED_GREEN_RGTC2_Format, rgba8: RGBAFormat } as unknown as Record<BlockFormat, PixelFormat>;
/** [linear, sRGB] GL enums. */
const INTERNAL: Record<BlockFormat, [number, number]> = { bc1: [0x83f0, 0x8c4c], bc3: [0x83f3, 0x8c4f], bc5: [0x8dbd, 0x8dbd], rgba8: [0x8058, 0x8c43] };
const MB = 1048576;
const clock = (): number => performance.now();

/* ------------------------------------------------ connection to the encoder ------------------------------------------------ */
type Done = Extract<FromHost, { t: 'done' }>;
interface Ticket { job: Job; done(m: Done): void; fail(error: string): void }
/** Talks to the worker, or to an EncodeHost on this thread where workers have no WebGL2. Jobs survive a crash or a lost context of the worker. */
class EncoderClient {
  private worker: Worker | null = null; private host: EncodeHost | null = null; private tickets = new Map<number, Ticket>(); private next = 1; private trouble = 0; private noWorker = false; private turbo = true; private idle: ReturnType<typeof setTimeout> | undefined;
  get pending(): number { return this.tickets.size; }
  get where(): 'worker' | 'main thread' | 'idle' { return this.worker ? 'worker' : this.host ? 'main thread' : 'idle'; }
  send(job: Omit<Job, 'id'>, done: (m: Done) => void, fail: (error: string) => void): number {
    const id = this.next++, t: Ticket = { job: { ...job, id }, done, fail }; clearTimeout(this.idle); this.tickets.set(id, t); if (!this.worker && !this.host) this.start(); else this.post({ t: 'job', job: t.job }); return id;
  }
  cancel(ids: number[]): void { const known = ids.filter((id) => this.tickets.delete(id)); if (known.length) this.post({ t: 'cancel', ids: known }); this.rest(); }
  setTurbo(on: boolean): void { if (on !== this.turbo) { this.turbo = on; this.post({ t: 'turbo', on }); } }
  tick(gpu: number): void { if (this.tickets.size) this.post({ t: 'tick', gpu }); }
  recycle(buffers: ArrayBuffer[]): void { if (this.worker) this.worker.postMessage({ t: 'recycle', buffers } satisfies ToHost, buffers); else this.host?.handle({ t: 'recycle', buffers }); }
  private post(m: ToHost): void { if (this.worker) this.worker.postMessage(m); else this.host?.handle(m); }
  private start(): void {
    if (!this.noWorker && typeof Worker === 'function' && typeof OffscreenCanvas === 'function') try {
      const w = this.worker = new Worker(new URL('./bc-encode.ts', import.meta.url), { type: 'module', name: 'metalrim-textures' }); w.onmessage = (e: MessageEvent<FromHost>) => { if (this.worker === w) this.receive(e.data); }; w.onerror = (e) => { e.preventDefault(); if (this.worker === w) this.local(e.message || 'worker failed to start'); };
    } catch { this.worker = null; this.noWorker = true; }
    if (!this.worker) return this.local(''); this.resend();
  }
  private resend(): void { this.post({ t: 'turbo', on: this.turbo }); for (const t of this.tickets.values()) this.post({ t: 'job', job: t.job }); }
  private stop(): void { this.worker?.terminate(); this.worker = null; this.host = null; }
  /** Second best: the same code on the main thread, still in small slices. */
  private local(why: string): void {
    this.stop(); this.noWorker = true; if (why) console.warn(`textures: no encoder in a worker (${why}), using the main thread`);
    try { this.host = new EncodeHost(document.createElement('canvas'), (m) => queueMicrotask(() => this.receive(m))); this.resend(); } catch (e) { this.giveUp(String((e as Error).message)); }
  }
  private giveUp(why: string): void { this.stop(); console.error(`textures: cannot prepare textures on this device (${why}); average colours stay`); const all = [...this.tickets.values()]; this.tickets.clear(); for (const t of all) t.fail(why); }
  private receive(m: FromHost): void {
    if (m.t === 'done') { const t = this.tickets.get(m.id); this.tickets.delete(m.id); this.trouble = 0; if (t) t.done(m); else this.recycle(m.maps.map((x) => x.data)); this.rest(); }
    else if (m.t === 'fail') { const t = this.tickets.get(m.id); this.tickets.delete(m.id); t?.fail(m.error); this.rest(); }
    else if (m.t === 'broken') this.local(m.error);
    else if (m.t === 'lost') { this.stop(); if (++this.trouble > 5) this.giveUp('graphics context lost repeatedly'); else setTimeout(() => { if (this.tickets.size && !this.worker && !this.host) this.start(); }, 200 * 2 ** this.trouble); }
  }
  private rest(): void { if (this.tickets.size) return; clearTimeout(this.idle); this.idle = setTimeout(() => { if (!this.tickets.size) this.stop(); }, 30000); }
}

/* ------------------------------------------------ built-in layer lists: names, sizes and stand-ins while files are missing ------------------------------------------------ */
type Recipe = [test: RegExp, kind: number, tone: number, rough: number, cols: number, rows: number, metres?: number, tall?: number];
/* kind: 0 grainy ground, 1 slabs / bricks / planks, 2 ribbed metal, 3 windows, 4 shop fronts */
const RECIPES: Recipe[] = [
  [/asphalt_worn|asphalt_patched/, 0, 0x605f5c, 0.92, 1, 1, 5], [/asphalt/, 0, 0x424244, 0.88, 1, 1, 5], [/roof_tar/, 0, 0x34343a, 0.9, 1, 1, 5], [/concrete_slabs/, 1, 0x8d8a83, 0.84, 2, 2, 6], [/concrete_blank/, 1, 0x9a968e, 0.86, 3, 4, 9, 9], [/office_concrete|parking_deck/, 3, 0x9a968c, 0.8, 4, 4, 14, 14],
  [/concrete/, 0, 0x94918a, 0.84, 1, 1, 5], [/sidewalk/, 1, 0x97948d, 0.86, 4, 4, 5], [/pavers/, 1, 0x857f76, 0.84, 10, 20, 4], [/cobble/, 1, 0x6e6a64, 0.78, 16, 16, 5.4], [/grass_dry/, 0, 0x8f8056, 0.95, 1, 1, 5], [/grass/, 0, 0x555c33, 0.95, 1, 1, 5], [/dirt/, 0, 0x756551, 0.94, 1, 1, 5],
  [/roof_gravel|gravel/, 0, 0x807a70, 0.91, 1, 1, 4], [/sand/, 0, 0xc4b291, 0.95, 1, 1, 6], [/rock|cliff/, 0, 0x625e58, 0.88, 1, 1, 8], [/forest/, 0, 0x4a4434, 0.95, 1, 1, 5], [/field/, 0, 0x8a7c4e, 0.95, 1, 1, 6], [/planks/, 1, 0x7d6a54, 0.75, 1, 8, 3], [/metal_plate/, 2, 0x7a7c80, 0.42, 8, 8, 2],
  [/glass_dark/, 3, 0x2c3138, 0.4, 6, 4, 14, 14], [/glass_green/, 3, 0x4f6a62, 0.4, 6, 4, 14, 14], [/glass/, 3, 0x55687e, 0.4, 6, 4, 14, 14], [/shop_neon/, 4, 0x3a3540, 0.6, 3, 1, 12, 4.8], [/shop|entrance/, 4, 0x8a7f72, 0.7, 3, 1, 12, 4.8], [/lobby/, 4, 0xa39d92, 0.4, 4, 1, 12, 4.8], [/garage_doors/, 2, 0x8e9196, 0.55, 8, 6, 12, 4.8],
  [/corrugated/, 2, 0x8f9498, 0.5, 14, 10, 8, 8], [/brick_blank/, 1, 0x8c5242, 0.88, 12, 36, 4, 4], [/warehouse_brick|brick_red|house_brick/, 3, 0x8c5242, 0.88, 4, 4, 14, 14], [/brick_brown/, 3, 0x6d5040, 0.88, 4, 4, 14, 14], [/brick_white/, 3, 0xc4beb2, 0.85, 4, 4, 14, 14], [/house_siding/, 3, 0xc9ccc8, 0.7, 3, 2, 12, 6.4],
  [/plaster_warm|stucco/, 3, 0xd6b98e, 0.88, 4, 4, 14, 14], [/plaster/, 3, 0xd8d4c8, 0.88, 4, 4, 14, 14], [/artdeco|stone/, 3, 0xb9ab92, 0.8, 4, 4, 14, 14], [/neon/, 3, 0x5a4c60, 0.7, 4, 4, 14, 14], [/panel|apartment/, 3, 0xaca79c, 0.85, 4, 4, 14, 12],
];
const DEFAULT_RECIPE: Recipe = [/./, 0, 0x808080, 0.85, 1, 1, 4];
const recipeOf = (name: string): Recipe => RECIPES.find((r) => r[0].test(name)) ?? DEFAULT_RECIPE;
const rgb = (hex: number): [number, number, number] => [hex >> 16 & 255, hex >> 8 & 255, hex & 255];
/** The documented order; used until the manifest has been read, and instead of it while it does not exist. */
const NAMES: Record<string, string> = {
  ground: 'asphalt asphalt_worn asphalt_patched asphalt_fine concrete concrete_slabs sidewalk pavers cobble grass grass_dry dirt gravel sand rock cliff forest field planks metal_plate roof_gravel roof_tar',
  facade: 'glass_blue glass_dark glass_green glass_fins office_concrete office_ribbon office_stone artdeco brick_red brick_brown brick_white plaster_warm plaster_white apartment_balcony apartment_asia neon_mixed panel_block warehouse_brick corrugated concrete_blank brick_blank house_siding house_brick house_stucco parking_deck shop_modern shop_classic shop_neon lobby_tower shop_town garage_doors entrance_apartment',
};
const builtin = (set: string): LayerMeta[] => (NAMES[set] ?? '').split(' ').filter(Boolean).map((name) => { const r = recipeOf(name); return { name, metres: r[6] ?? 4, ...(set === 'facade' ? { tall: r[7] ?? r[6] ?? 4, cols: r[4], rows: r[5] } : {}), rough: r[3] }; });
/** Average colour as sRGB bytes. */
function averageOf(m: LayerMeta): [number, number, number] {
  const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v))), code = (v: number) => byte(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
  if (m.srgb?.length === 3) return [byte(m.srgb[0]!), byte(m.srgb[1]!), byte(m.srgb[2]!)]; if (m.avg?.length === 3) return Math.max(...m.avg) <= 1 ? [code(m.avg[0]!), code(m.avg[1]!), code(m.avg[2]!)] : [byte(m.avg[0]!), byte(m.avg[1]!), byte(m.avg[2]!)];
  return rgb(recipeOf(m.name)[2]);
}
function standInOf(m: LayerMeta, seed: number): StandIn { const r = recipeOf(m.name), t = averageOf(m); return { kind: r[1], tone: [t[0] / 255, t[1] / 255, t[2] / 255], rough: m.rough ?? r[3], cols: m.cols ?? r[4], rows: m.rows ?? r[5], seed }; }

/* ------------------------------------------------ the streamer ------------------------------------------------ */
/** Blocks on their way into a texture. Coarse levels go first, so a layer sharpens instead of flickering. */
interface Upload { gpu: Gpu; layer: number; data: Uint8Array; level: number; y: number; priority: number; /** JS time spent so far. */ ms: number; done: (ms: number) => void }
interface Placeholders { grey: Gpu; flat: Gpu; zero: Gpu; colours: Map<string, Gpu> }
export interface TextureStats { /** Bytes of video memory held by streamed textures. */ bytes: number; compressed: boolean; encoder: string; queued: number; layers: number; /** Median milliseconds per job: download, decoding, GPU work of the encoder, copying the blocks (JS time on this thread). */ fetch: number; decode: number; gpu: number; upload: number; /** Longest pump() outside loading screens. */ longest: number; list: { name: string; format: string; w: number; h: number; depth: number; bytes: number }[] }

const PACED = { cpu: 2, bytes: 2.5 * MB, gpu: 1.5 }, TURBO = { cpu: 8, bytes: 32 * MB };
const median = (a: number[]): number => (a.length ? [...a].sort((x, y) => x - y)[a.length >> 1]! : 0);
const remember = (a: number[], v: number): void => { a.push(v); if (a.length > 200) a.shift(); };

export class TextureStreamer {
  readonly renderer: WebGLRenderer; readonly encoder = new EncoderClient(); quality: Quality | null = null; /** BC formats are available. */ bc = false; lost = false;
  private gl: WebGL2RenderingContext; private anisoExt: { TEXTURE_MAX_ANISOTROPY_EXT: number } | null = null; private maxAniso = 1; private basics: Placeholders | null = null;
  private arrays = new Map<string, ArraySet>(); private singles = new Map<string, Single>(); private gpus = new Map<Gpu, string>();
  private tasks: (() => void)[] = []; private uploads: Upload[] = []; private turbo = true; private pinned = false; private raf = 0; private timer: ReturnType<typeof setTimeout> | undefined; private external = -1e9; private waiters: (() => void)[] = [];
  readonly timings = { fetch: [] as number[], decode: [] as number[], gpu: [] as number[], upload: [] as number[], longest: 0, layers: 0 };

  constructor(renderer: WebGLRenderer) {
    this.renderer = renderer; this.gl = renderer.getContext() as WebGL2RenderingContext; this.detect();
    // three registered its own listeners first, so its state is already rebuilt when these run
    renderer.domElement.addEventListener('webglcontextlost', () => { this.lost = true; this.tasks = []; this.uploads = []; this.basics = null; this.gpus.clear(); });
    renderer.domElement.addEventListener('webglcontextrestored', () => { this.lost = false; this.gl = renderer.getContext() as WebGL2RenderingContext; this.detect(); this.hurry(); for (const a of this.arrays.values()) a.restore(); for (const s of this.singles.values()) s.restore(); this.wake(); });
  }
  private detect(): void {
    const gl = this.gl; this.bc = !!(gl.getExtension('WEBGL_compressed_texture_s3tc') && gl.getExtension('WEBGL_compressed_texture_s3tc_srgb') && gl.getExtension('EXT_texture_compression_rgtc'));
    this.anisoExt = gl.getExtension('EXT_texture_filter_anisotropic'); this.maxAniso = this.renderer.capabilities.getMaxAnisotropy() || 1;
  }

  /* ---- public, also through the functions below ---- */
  follow(q: Quality): void {
    if (this.quality === q) return; this.quality = q; let aniso = q.p.aniso, size = q.p.texSize; this.applyQuality(true, true);
    q.onChange((p) => { const a = p.aniso !== aniso, s = p.texSize !== size; aniso = p.aniso; size = p.texSize; if (this.quality === q) this.applyQuality(s, a); });
  }
  private applyQuality(size: boolean, aniso: boolean): void { for (const x of [...this.arrays.values(), ...this.singles.values()]) x.qualityChanged(size, aniso); this.wake(); }
  array(set: string, o: ArrayOptions = {}): TextureArray { const key = `${o.base ?? 'assets/world/'}${set}${o.compress === false ? ' raw' : ''}${o.size ? ' ' + o.size : ''}${o.layers ? ' ' + o.layers.join() : ''}`; let a = this.arrays.get(key); if (!a) this.arrays.set(key, a = new ArraySet(this, set, o, () => this.arrays.delete(key))); a.use(o); this.wake(); return a; }
  texture(source: TextureSource, o: TextureOptions = {}): StreamTexture {
    const name = typeof source === 'string' ? source : o.key, { priority: _p, placeholder: _c, key: _k, ...id } = o, key = name ? name + JSON.stringify(id) : `#${Math.random()}`; let s = this.singles.get(key);
    if (!s) this.singles.set(key, s = new Single(this, name ?? 'picture', source, o, () => this.singles.delete(key))); s.refs++; this.wake(); return s.texture;
  }
  /** Loading screen on: full speed, the frame rate does not matter. Off: at most ~2 ms per frame. Without a call: full speed until everything requested at start-up has arrived. */
  setTurbo(on: boolean): void { this.pinned = on; if (on) this.hurry(); else { this.turbo = false; this.encoder.setTurbo(false); } }
  private hurry(): void { this.turbo = true; this.encoder.setTurbo(true); }
  get busy(): boolean { return this.tasks.length + this.uploads.length + this.encoder.pending > 0 || [...this.arrays.values()].some((a) => a.loading); }
  /** 0..1 over everything that is wanted at the moment. */
  get progress(): number { let done = 0, all = 0; for (const a of this.arrays.values()) { all += a.total; done += a.total * a.progress; } for (const s of this.singles.values()) { all++; if (!s.loading) done++; } return all ? done / all : 1; }
  idle(): Promise<void> { return this.busy ? new Promise((r) => { this.waiters.push(r); this.wake(); }) : Promise.resolve(); }
  stats(): TextureStats {
    const list: TextureStats['list'] = []; let bytes = 0; for (const [g, name] of this.gpus) { bytes += g.bytes; if (g.w * g.h > 16) list.push({ name, format: g.format, w: g.w, h: g.h, depth: g.depth, bytes: g.bytes }); }
    const t = this.timings; return { bytes, compressed: this.bc, encoder: this.encoder.where, queued: this.encoder.pending + this.uploads.length, layers: t.layers, fetch: median(t.fetch), decode: median(t.decode), gpu: median(t.gpu), upload: median(t.upload), longest: t.longest, list };
  }
  dispose(): void { for (const a of [...this.arrays.values()]) a.free(); for (const s of [...this.singles.values()]) s.free(); for (const g of [...this.gpus.keys()]) this.drop(g); this.basics = null; }

  /* ---- scheduling ---- */
  /** Runs step() on animation frames while there is work. Tabs in the background have no animation frames, so a timer takes over. */
  wake(): void {
    if (this.raf || this.lost) return; const run = (): void => { cancelAnimationFrame(this.raf); clearTimeout(this.timer); this.raf = 0; if (clock() - this.external > 400) this.step(); if (this.busy) this.wake(); };
    this.raf = requestAnimationFrame(run); this.timer = setTimeout(run, document.hidden ? 16 : 300);
  }
  /** One frame's share of the work. The game may call it at a good moment of its frame; then the internal scheduler stands back. */
  pump(budget?: number): void { this.external = clock(); if (this.busy) this.step(budget); }
  private step(budget = this.turbo ? TURBO.cpu : PACED.cpu): void {
    if (this.lost) return; const t0 = clock(), cap = this.turbo ? TURBO.bytes : PACED.bytes; let bytes = 0;
    while (this.tasks.length && (this.turbo || bytes === 0) && clock() - t0 < budget) { this.tasks.shift()!(); bytes++; }                                // creating a large texture is one step
    while (this.uploads.length && bytes < cap && clock() - t0 < budget) bytes += this.piece(this.uploads[0]!);
    if (!this.tasks.length) for (const a of this.arrays.values()) while (bytes < cap && clock() - t0 < budget) { const n = a.fillNext(); if (!n) break; bytes += n; }
    if (bytes > 1) this.renderer.state.unbindTexture(); if (!this.turbo) this.encoder.tick(PACED.gpu);
    const dt = clock() - t0; if (!this.turbo && dt > this.timings.longest) this.timings.longest = dt;
    if (!this.busy) { if (!this.pinned) { this.turbo = false; this.encoder.setTurbo(false); } for (const w of this.waiters.splice(0)) w(); }
  }
  task(f: () => void): void { this.tasks.push(f); this.wake(); }

  /* ---- GL ---- */
  supports(want: number): number { return this.bc ? want : Math.min(want, 512); }
  create(name: string, target: number, format: BlockFormat, srgb: boolean, w: number, h: number, depth: number, mips: boolean, slot: { wrapS: number; wrapT: number; aniso: number }): Gpu {
    const gl = this.gl, { levels } = levelsOf(w, h, format, mips), internal = INTERNAL[format][srgb ? 1 : 0], tex = gl.createTexture()!, array = target === gl.TEXTURE_2D_ARRAY; this.renderer.state.bindTexture(target, tex);
    if (array) gl.texStorage3D(target, levels.length, internal, w, h, depth); else gl.texStorage2D(target, levels.length, internal, w, h);
    const g: Gpu = { tex, target, w, h, depth, levels, format, internal, bytes: levels.reduce((a, l) => a + l.bytes, 0) * depth }; this.gpus.set(g, name); this.sample(g, slot); return g;
  }
  /** Applies the sampler state. */
  sample(g: Gpu, s: { wrapS: number; wrapT: number; aniso: number }): void {
    const gl = this.gl, wrap = (w: number) => (w === RepeatWrapping ? gl.REPEAT : w === MirroredRepeatWrapping ? gl.MIRRORED_REPEAT : gl.CLAMP_TO_EDGE); this.renderer.state.bindTexture(g.target, g.tex);
    gl.texParameteri(g.target, gl.TEXTURE_WRAP_S, wrap(s.wrapS)); gl.texParameteri(g.target, gl.TEXTURE_WRAP_T, wrap(s.wrapT)); gl.texParameteri(g.target, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(g.target, gl.TEXTURE_MIN_FILTER, g.levels.length > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    if (this.anisoExt && g.levels.length > 1) gl.texParameterf(g.target, this.anisoExt.TEXTURE_MAX_ANISOTROPY_EXT, Math.max(1, Math.min(this.maxAniso, s.aniso)));
  }
  drop(g: Gpu | null): void { if (!g || !this.gpus.delete(g)) return; this.uploads = this.uploads.filter((u) => u.gpu !== g); if (!this.lost) this.gl.deleteTexture(g.tex); }
  /** Writes rows y0..y1 of one level of one layer. */
  write(g: Gpu, layer: number, level: number, y0: number, y1: number, data: Uint8Array, offset: number): number {
    const gl = this.gl, s = this.renderer.state, l = g.levels[level]!, rows = y1 - y0, array = g.target === gl.TEXTURE_2D_ARRAY; s.bindTexture(g.target, g.tex);
    if (g.format === 'rgba8') {
      s.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); s.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); s.pixelStorei(gl.UNPACK_ALIGNMENT, 4); s.pixelStorei(gl.UNPACK_ROW_LENGTH, 0); s.pixelStorei(gl.UNPACK_SKIP_ROWS, 0); s.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
      if (array) gl.texSubImage3D(g.target, level, 0, y0, layer, l.w, rows, 1, gl.RGBA, gl.UNSIGNED_BYTE, data, offset); else gl.texSubImage2D(g.target, level, 0, y0, l.w, rows, gl.RGBA, gl.UNSIGNED_BYTE, data, offset); return rows * l.w * 4;
    }
    const bytes = Math.ceil(rows / 4) * (l.bytes / Math.ceil(l.h / 4));
    if (array) gl.compressedTexSubImage3D(g.target, level, 0, y0, layer, l.w, rows, 1, g.internal, data, offset, bytes); else gl.compressedTexSubImage2D(g.target, level, 0, y0, l.w, rows, g.internal, data, offset, bytes); return bytes;
  }
  queue(u: Upload): void { let i = this.uploads.length; while (i > 0 && this.uploads[i - 1]!.priority < u.priority) i--; this.uploads.splice(i, 0, u); this.wake(); }
  /** Uploads up to one megabyte (half of one outside loading screens) of u and returns the size. */
  private piece(u: Upload): number {
    const g = u.gpu, limit = this.turbo ? MB * 4 : MB / 2, t0 = clock(); let sent = 0; while (u.level >= 0 && sent < limit) {
      const l = g.levels[u.level]!, side = g.format === 'rgba8' ? 1 : 4, stride = l.bytes / Math.ceil(l.h / side), rows = Math.max(1, Math.floor((limit - sent) / stride)), y1 = Math.min(l.h, u.y + rows * side);
      sent += this.write(g, u.layer, u.level, u.y, y1, u.data, l.offset + (u.y / side) * stride); if (y1 >= l.h) { u.level--; u.y = 0; } else u.y = y1;
    }
    u.ms += clock() - t0; if (u.level < 0) { this.uploads.splice(this.uploads.indexOf(u), 1); u.done(u.ms); } return sent;
  }

  /** 1 x 1 textures that are shown before anything has arrived. */
  private base(): Placeholders {
    if (this.basics) return this.basics; const gl = this.gl, slot = { wrapS: RepeatWrapping, wrapT: RepeatWrapping, aniso: 1 }, one = (name: string, srgb: boolean, v: number[]) => { const g = this.create(name, gl.TEXTURE_2D_ARRAY, 'rgba8', srgb, 1, 1, 1, false, slot); this.write(g, 0, 0, 0, 1, new Uint8Array(v), 0); return g; };
    return this.basics = { grey: one('placeholder', true, [128, 128, 128, 217]), flat: one('placeholder', false, [128, 128, 255, 255]), zero: one('placeholder', false, [0, 0, 0, 255]), colours: new Map() };
  }
  blank(map: MapName): Gpu { const b = this.base(); return map === 'color' ? b.grey : map === 'normal' ? b.flat : b.zero; }
  /** A 1 x 1 picture for 2D textures. */
  dot(v: [number, number, number, number], srgb: boolean): Gpu {
    const b = this.base(), key = v.join() + srgb; let g = b.colours.get(key); if (!g) { b.colours.set(key, g = this.create('placeholder', this.gl.TEXTURE_2D, 'rgba8', srgb, 1, 1, 1, false, { wrapS: RepeatWrapping, wrapT: RepeatWrapping, aniso: 1 })); this.write(g, 0, 0, 0, 1, new Uint8Array(v), 0); } return g;
  }
  isShared(g: Gpu | null): boolean { const b = this.basics; return !!g && !!b && (g === b.grey || g === b.flat || g === b.zero || [...b.colours.values()].includes(g)); }
  makeTexture(name: string, slot: Slot, format: BlockFormat, srgb: boolean): StreamTexture {
    const t = new StreamTexture(); t.name = name; t.slot = slot; t.format = FORMAT[format]; t.colorSpace = srgb ? SRGBColorSpace : NoColorSpace; t.wrapS = slot.wrapS as Wrapping; t.wrapT = slot.wrapT as Wrapping; t.anisotropy = slot.aniso;
    t.magFilter = LinearFilter; t.minFilter = slot.mips ? LinearMipmapLinearFilter : LinearFilter; t.generateMipmaps = false; t.flipY = false; return t;
  }
  slot(wrap: Wrapping, aniso: number, mips: boolean): Slot {
    const s: Slot = { gpu: null, wrapS: wrap, wrapT: wrap, aniso, mips, sync: (t) => { s.wrapS = t.wrapS; s.wrapT = t.wrapT; s.aniso = t.anisotropy; if (s.gpu && !this.lost && !this.isShared(s.gpu)) { this.sample(s.gpu, s); this.renderer.state.unbindTexture(); } } }; return s;
  }
}

/* ------------------------------------------------ arrays ------------------------------------------------ */
interface Build { size: number; gpu: Partial<Record<MapName, Gpu>>; /** Per map: 0 = nothing, 1 = average colour, 2 = real. */ state: Partial<Record<MapName, Uint8Array>>; jobs: number[]; left: number; cursor: number; /** Show it as soon as every layer has a colour (first load), not only when complete (new size). */ early: boolean; shown: boolean }
const MAPS: MapName[] = ['color', 'normal', 'mask'];
const LETTER: Record<MapName, string> = { color: 'C', normal: 'N', mask: 'M' };
interface Manifest { size?: number; color?: string; normal?: string; mask?: string; small?: { size: number; dir: string }; layers: LayerMeta[] }

class ArraySet implements TextureArray {
  readonly set: string; readonly color: StreamTexture; readonly normal: StreamTexture; readonly mask: StreamTexture; readonly index = new Map<string, number>(); readonly meta: LayerMeta[] = []; readonly manifest: Promise<void>; readonly ready: Promise<void>; readonly uniforms: Record<string, { value: any }> = {};
  size = 0; refs = 0; private s: TextureStreamer; private o: ArrayOptions; private forget: () => void; private maps = new Set<MapName>(); private slots: Record<MapName, Slot>; private info: Vector4[]; private json: Manifest | null = null; private known = false;
  private build: Build | null = null; private averages: Gpu | null = null; private readyNow: () => void = () => {}; private missing = new Set<string>(); private told: ReturnType<typeof setTimeout> | undefined; private dead = false; private block: Uint32Array | null = null;

  constructor(s: TextureStreamer, set: string, o: ArrayOptions, forget: () => void) {
    this.s = s; this.set = set; this.o = o; this.forget = forget; const facade = set === 'facade', aniso = this.aniso(), bc = this.bc();
    const slot = () => s.slot(RepeatWrapping, aniso, true); this.slots = { color: slot(), normal: slot(), mask: slot() }; for (const m of MAPS) this.slots[m].gpu = s.blank(m);
    this.color = s.makeTexture(`${set} colour + roughness`, this.slots.color, bc ? 'bc3' : 'rgba8', true); this.normal = s.makeTexture(`${set} normal`, this.slots.normal, bc ? 'bc5' : 'rgba8', false); this.mask = s.makeTexture(`${set} mask`, this.slots.mask, bc ? 'bc1' : 'rgba8', false);
    this.info = Array.from({ length: facade ? 64 : 32 }, () => new Vector4(0.25, 0.25, 1, 1)); const Name = set[0]!.toUpperCase() + set.slice(1); this.uniforms[`t${Name}C`] = { value: this.color }; this.uniforms[`t${Name}N`] = { value: this.normal }; if (facade || o.maps?.includes('mask')) this.uniforms[`t${Name}M`] = { value: this.mask }; this.uniforms[`u${Name}Info`] = { value: this.info };
    this.describe(builtin(set)); this.ready = new Promise((r) => { this.readyNow = r; }); this.manifest = this.read();
  }
  private bc(): boolean { return this.s.bc && this.o.compress !== false; }
  private aniso(): number { return this.o.aniso ?? this.s.quality?.p.aniso ?? 4; }
  private wanted(): number { const n = this.o.size ?? this.s.quality?.p.texSize ?? 512; return this.o.compress === false ? n : this.s.supports(n); }
  get total(): number { return this.meta.length; }
  get loading(): boolean { return !this.known || !!this.build && (this.build.left > 0 || !this.build.shown); }
  get progress(): number { return !this.known ? 0 : this.build ? 1 - this.build.left / Math.max(1, this.meta.length) : 1; }

  /** Another loadArray() for the same set: add the maps it needs. */
  use(o: ArrayOptions): void { this.refs++; const before = this.maps.size; for (const m of o.maps ?? (this.set === 'facade' ? MAPS : MAPS.slice(0, 2))) this.maps.add(m); if (this.known && this.maps.size > before) this.start(this.wanted(), this.size === 0); }
  private describe(all: LayerMeta[]): void {
    const want = this.o.layers, layers = want ? want.map((n) => all.find((l) => l.name === n) ?? { name: n, metres: 0 }) : all; this.meta.length = 0; this.index.clear(); layers.forEach((l, i) => { const r = recipeOf(l.name), m = { ...l, metres: l.metres || r[6] || 4 }; this.meta.push(m); this.index.set(l.name, i); const v = this.info[i]; if (!v) return;
      if (this.set === 'facade' || m.cols) v.set(1 / m.metres, 1 / (m.tall ?? m.metres), m.cols ?? r[4], m.rows ?? r[5]); else v.set(1 / m.metres, m.wet ?? 0.8, m.turn ? 1 : 0, m.rough ?? r[3]); });
    if (layers.length > this.info.length) console.error(`textures: set "${this.set}" has ${layers.length} layers, the shader array holds ${this.info.length}`);
  }
  private async read(): Promise<void> {
    const file = `${this.o.base ?? 'assets/world/'}${this.set}.json`;
    try { const r = await fetch(url(file)); const text = r.ok ? await r.text() : ''; const j = JSON.parse(text) as Manifest; if (!Array.isArray(j.layers) || !j.layers.length) throw new Error('no layers'); this.json = j; this.describe(j.layers); }
    catch { console.warn(`textures: ${file} does not exist yet, using ${this.meta.length} procedural stand-ins for "${this.set}"`); if (!this.meta.length) this.describe([{ name: this.set, metres: 4 }]); }
    if (this.dead) return; this.known = true; this.showAverages(); this.start(this.wanted(), true);
  }
  /** One texel per layer, right after the manifest has been read. */
  private showAverages(): void {
    const n = this.meta.length, data = new Uint8Array(n * 4), gl = this.s.renderer.getContext() as WebGL2RenderingContext, slot = this.slots.color; this.meta.forEach((m, i) => { data.set(averageOf(m), i * 4); data[i * 4 + 3] = Math.round((m.rough ?? recipeOf(m.name)[3]) * 255); });
    if (this.s.lost) return; this.averages = this.s.create(`${this.set} averages`, gl.TEXTURE_2D_ARRAY, 'rgba8', true, 1, 1, n, false, slot); for (let i = 0; i < n; i++) this.s.write(this.averages, i, 0, 0, 1, data, i * 4); this.s.renderer.state.unbindTexture(); slot.gpu = this.averages;
  }

  private start(size: number, early: boolean): void {
    this.stop(); const s = this.s, bc = this.bc(), gl = s.renderer.getContext() as WebGL2RenderingContext, n = this.meta.length, b: Build = { size, gpu: {}, state: {}, jobs: [], left: n, cursor: 0, early, shown: false }; this.build = b;
    const outputs: Output[] = [{ map: 'color', content: 'layer', format: bc ? 'bc3' : 'rgba8', srgb: true }]; if (this.maps.has('normal')) outputs.push({ map: 'normal', content: 'normal', format: bc ? 'bc5' : 'rgba8', srgb: false }); if (this.maps.has('mask')) outputs.push({ map: 'mask', content: 'color', format: bc ? 'bc1' : 'rgba8', srgb: false });
    for (const o of outputs) s.task(() => { if (this.build !== b) return; b.gpu[o.map] = s.create(`${this.set} ${o.map}`, gl.TEXTURE_2D_ARRAY, o.format, o.srgb, size, size, n, true, this.slots[o.map]); b.state[o.map] = new Uint8Array(n); });
    const j = this.json, small = j?.small && size <= j.small.size ? j.small.dir : null, base = this.o.base ?? 'assets/world/', dir = small ? `${base}${small}/` : `${base}${this.set}/`, file = (pattern: string | undefined, end: string, name: string) => (j ? url(dir + (pattern ?? `{name}_${end}.webp`).replace('{name}', name)) : null);
    const first = this.o.priority, rank = (name: string, i: number) => 100 - i * 0.01 + (typeof first === 'function' ? first(name, i) : first ? (first.includes(name) ? 50 - first.indexOf(name) * 0.1 : 0) : 0);
    this.meta.forEach((m, i) => {
      const job: Omit<Job, 'id'> = { priority: rank(m.name, i), c: file(j?.color, 'c', m.name), n: file(j?.normal, 'n', m.name), m: this.maps.has('mask') ? file(j?.mask, 'm', m.name) : null, outputs, size, exact: true, options: { wrap: true, flip: true, alphaTest: 0, cells: [1, 1], mips: true }, standIn: standInOf(m, i + 1) };
      b.jobs.push(s.encoder.send(job, (r) => { if (this.build === b) this.arrived(b, i, r, job.priority); }, (e) => { if (this.build === b) { console.error(`textures: ${this.set}/${m.name}: ${e}`); this.finished(b); } }));
    });
    s.wake();
  }
  private arrived(b: Build, layer: number, r: Done, priority: number): void {
    const s = this.s, t = s.timings; t.layers++; remember(t.fetch, r.fetch); remember(t.decode, r.decode); if (r.gpu > 0) remember(t.gpu, r.gpu); for (const f of r.missing) this.miss(f); for (const f of r.resized) console.warn(`textures: ${f.split('/').pop()} should be ${b.size} or ${b.size * 2} pixels square; it was rescaled`);
    let open = r.maps.length, spent = 0; const put = (): void => {
      if (this.build !== b) return; for (const m of r.maps) { const gpu = b.gpu[m.map]; if (!gpu) { s.task(put); return; } }                       // finished before the texture was created
      for (const m of r.maps) { const gpu = b.gpu[m.map]!; s.queue({ gpu, layer, data: new Uint8Array(m.data), level: gpu.levels.length - 1, y: 0, priority, ms: 0, done: (ms) => { spent += ms; b.state[m.map]![layer] = 2; if (--open === 0) { remember(t.upload, spent); s.encoder.recycle(r.maps.map((x) => x.data)); this.finished(b); } } }); }
    }; put();
  }
  private miss(file: string): void { this.missing.add(file.split('/').pop()!); clearTimeout(this.told); this.told = setTimeout(() => { const list = [...this.missing]; this.missing.clear(); console.warn(`textures: ${list.length} files of "${this.set}" are missing, stand-ins are shown: ${list.join(', ')}`); }, 700); }
  private finished(b: Build): void { b.left--; this.present(b); if (b.left <= 0 && b.shown) this.readyNow(); this.s.wake(); }
  /** Gives layers that have not arrived their average colour. Returns the bytes written, 0 when there is nothing to do. */
  fillNext(): number {
    const b = this.build, s = this.s; if (!b || b.shown || !b.early) return 0; const maps = MAPS.filter((m) => this.maps.has(m) || m === 'color'), n = this.meta.length;
    for (; b.cursor < n; b.cursor++) for (const map of maps) {
      const g = b.gpu[map], state = b.state[map]; if (!g || !state) return 0; if (state[b.cursor]) continue; const c = averageOf(this.meta[b.cursor]!), rough = Math.round((this.meta[b.cursor]!.rough ?? 0.85) * 255), data = this.constant(g, map, c, rough); let sent = 0; g.levels.forEach((l, i) => { sent += s.write(g, b.cursor, i, 0, l.h, data, 0); }); state[b.cursor] = 1; return sent;
    }
    this.present(b); this.block = null; return 0;
  }
  private constant(g: Gpu, map: MapName, c: [number, number, number], rough: number): Uint8Array {
    const words = g.levels[0]!.bytes / 4, d = this.block && this.block.length >= words ? this.block : this.block = new Uint32Array(words), five = (v: number) => Math.round((v * 31) / 255), k = five(c[0]) << 11 | Math.round((c[1] * 63) / 255) << 5 | five(c[2]), f = g.format;
    const w = f === 'bc3' ? [rough | rough << 8, 0, k | k << 16, 0] : f === 'bc5' ? [0x8080, 0, 0x8080, 0] : f === 'bc1' ? [0, 0, 0, 0] : Array<number>(4).fill(map === 'color' ? c[0] | c[1] << 8 | c[2] << 16 | rough << 24 : map === 'normal' ? 0xffff8080 | 0 : 0xff000000 | 0);
    d.set(w.map((v) => v >>> 0)); for (let have = 4; have < words; have *= 2) d.copyWithin(have, 0, Math.min(have, words - have)); return new Uint8Array(d.buffer);
  }
  /** Swaps the new textures in as soon as nothing undefined can be seen. */
  private present(b: Build): void {
    if (b.shown || this.build !== b) return; const holes = !b.gpu.color || MAPS.some((m) => b.gpu[m] && b.state[m]!.includes(0)); if (b.left > 0 && (holes || !b.early)) return;
    if (holes) { b.early = true; b.cursor = 0; return; }                                 // a layer failed completely: fillNext() gives it its average colour in the next frames and comes back
    b.shown = true; const old: (Gpu | null)[] = [this.averages]; this.averages = null; for (const m of MAPS) { const g = b.gpu[m]; if (!g) continue; const slot = this.slots[m]; if (!this.s.isShared(slot.gpu)) old.push(slot.gpu); slot.gpu = g; this[m].image = { width: g.w, height: g.h, depth: g.depth } as never; }
    for (const g of old) this.s.drop(g); this.size = b.size; if (b.left <= 0) this.readyNow();
  }
  /** Cancels a build that is not on screen yet (or stops the rest of one that is). */
  private stop(): void { const b = this.build; if (!b) return; if (b.jobs.length) this.s.encoder.cancel(b.jobs); if (!b.shown) for (const m of MAPS) this.s.drop(b.gpu[m] ?? null); this.build = null; }
  qualityChanged(size: boolean, aniso: boolean): void {
    if (aniso && this.o.aniso === undefined) for (const m of MAPS) { this[m].anisotropy = this.aniso(); this.slots[m].aniso = this.aniso(); if (this.slots[m].gpu && !this.s.isShared(this.slots[m].gpu) && !this.s.lost) this.s.sample(this.slots[m].gpu!, this.slots[m]); const g = this.build?.gpu[m]; if (g && !this.s.lost) this.s.sample(g, this.slots[m]); }
    if (!size || !this.known || this.o.size) return; const n = this.wanted(); if (this.build && this.build.size === n || !this.build && this.size === n) return; this.start(n, this.size === 0);
  }
  restore(): void { this.build = null; this.averages = null; this.size = 0; for (const m of MAPS) this.slots[m].gpu = this.s.blank(m); if (this.known) { this.showAverages(); this.start(this.wanted(), true); } }
  dispose(): void { if (--this.refs <= 0) this.free(); }
  free(): void { if (this.dead) return; this.dead = true; this.stop(); for (const m of MAPS) { const g = this.slots[m].gpu; this.slots[m].gpu = null; if (g && !this.s.isShared(g)) this.s.drop(g); } this.s.drop(this.averages); this.averages = null; this.forget(); }
}

/* ------------------------------------------------ single textures and atlases ------------------------------------------------ */
class Single {
  readonly texture: StreamTexture; refs = 0; loading = true; private s: TextureStreamer; private name: string; private source: TextureSource; private o: TextureOptions; private forget: () => void; private slot: Slot; private out: Output; private job = 0; private limit = 0; private full = 0; private readyNow: () => void = () => {}; private dead = false; private run = 0;
  constructor(s: TextureStreamer, name: string, source: TextureSource, o: TextureOptions, forget: () => void) {
    this.s = s; this.name = name; this.source = source; this.o = o; this.forget = forget; const alpha = o.alpha || (o.alphaTest ?? 0) > 0, content: Content = o.normal ? 'normal' : alpha ? 'alpha' : 'color', srgb = o.srgb ?? !o.normal, bc = s.bc && o.compress !== false;
    this.out = { map: 'color', content, format: !bc ? 'rgba8' : content === 'normal' ? 'bc5' : alpha ? 'bc3' : 'bc1', srgb }; this.slot = s.slot(WRAP[o.wrap ?? 'clamp'], this.aniso(), o.mips !== false); this.show();
    const t = this.texture = s.makeTexture(name, this.slot, this.out.format, srgb); const renew = () => { t.ready = new Promise((r) => { this.readyNow = r; }); }; renew(); t.refresh = () => { this.loading = true; renew(); void this.request(); }; t.release = () => { if (--this.refs <= 0) this.free(); }; void this.request();
  }
  private aniso(): number { return this.o.aniso ?? this.s.quality?.p.aniso ?? 4; }
  private wanted(): number { const m = this.o.max ?? 'quality', n = m === 'quality' ? 2 * (this.s.quality?.p.texSize ?? 512) : m; return this.s.bc || this.o.compress === false ? n : Math.min(n, 1024); }
  private show(): void { const c = rgb(this.o.placeholder ?? 0x808080); this.slot.gpu = this.o.normal ? this.s.dot([128, 128, 255, 255], false) : this.s.dot([c[0], c[1], c[2], this.out.content === 'alpha' ? 0 : 255], this.out.srgb); }
  private async request(): Promise<void> {
    const s = this.s, o = this.o, run = ++this.run; if (this.job) { s.encoder.cancel([this.job]); this.job = 0; } this.limit = this.wanted(); let src: Source;
    try { if (typeof this.source === 'string') src = /^(blob:|data:|https?:)/.test(this.source) ? this.source : url(this.source); else { const p = await this.source(); src = p instanceof ImageBitmap || p instanceof Blob ? p : await createImageBitmap(p, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }); } } catch (e) { return this.failed(String(e)); }
    if (this.dead || run !== this.run) return;
    this.job = s.encoder.send({ priority: o.priority ?? 50, c: src, n: null, m: null, outputs: [this.out], size: this.limit, exact: false, options: { wrap: (o.wrap ?? 'clamp') === 'repeat', flip: o.flipY !== false, alphaTest: o.alphaTest ?? 0, cells: o.cells ?? [1, 1], mips: o.mips !== false }, standIn: null },
      (r) => { if (run === this.run && !this.dead) this.arrived(r); }, (e) => { if (run === this.run && !this.dead) this.failed(e); }); s.wake();
  }
  private failed(e: string): void { this.job = 0; this.loading = false; this.texture.missing = true; console.warn(`textures: ${this.name}: ${e}`); this.readyNow(); }
  private arrived(r: Done): void {
    const s = this.s, t = s.timings, gl = s.renderer.getContext() as WebGL2RenderingContext, m = r.maps[0]!, run = this.run; this.job = 0; this.full = Math.max(r.w, r.h) << r.base; remember(t.fetch, r.fetch); remember(t.decode, r.decode); if (r.gpu > 0) remember(t.gpu, r.gpu);
    s.task(() => {
      if (run !== this.run || this.dead) return; const g = s.create(this.name, gl.TEXTURE_2D, this.out.format, this.out.srgb, r.w, r.h, 1, this.o.mips !== false, this.slot);
      s.queue({ gpu: g, layer: 0, data: new Uint8Array(m.data), level: g.levels.length - 1, y: 0, priority: this.o.priority ?? 50, ms: 0, done: (ms) => { remember(t.upload, ms);
        s.encoder.recycle([m.data]); if (run !== this.run || this.dead) { s.drop(g); return; } const old = this.slot.gpu; this.slot.gpu = g; if (!s.isShared(old)) s.drop(old); this.texture.image = { width: g.w, height: g.h } as never; this.texture.missing = false; this.loading = false; this.readyNow();
      } });
    });
  }
  qualityChanged(size: boolean, aniso: boolean): void {
    if (aniso && this.o.aniso === undefined) { this.texture.anisotropy = this.slot.aniso = this.aniso(); if (this.slot.gpu && !this.s.isShared(this.slot.gpu) && !this.s.lost) this.s.sample(this.slot.gpu, this.slot); }
    if (!size) return; const n = this.wanted(), shown = Math.max(this.slot.gpu?.w ?? 0, this.slot.gpu?.h ?? 0); if (n !== this.limit && (this.loading || Math.min(this.full, n) !== shown)) { this.loading = true; void this.request(); } else this.limit = n;
  }
  restore(): void { this.show(); this.loading = true; void this.request(); }
  free(): void { if (this.dead) return; this.dead = true; if (this.job) this.s.encoder.cancel([this.job]); const g = this.slot.gpu; this.slot.gpu = null; if (!this.s.isShared(g)) this.s.drop(g); this.forget(); }
}

/* ------------------------------------------------ public functions ------------------------------------------------ */
const streamers = new WeakMap<WebGLRenderer, TextureStreamer>();
/** The streamer of a renderer (created on first use). */
export function textures(renderer: WebGLRenderer): TextureStreamer { let s = streamers.get(renderer); if (!s) streamers.set(renderer, s = new TextureStreamer(renderer)); return s; }
/** Connects the graphics preset: texSize and aniso apply to everything loaded without an explicit size, now and on every change. Call it once, before the first load. */
export const useQuality = (renderer: WebGLRenderer, q: Quality): void => textures(renderer).follow(q);
/** Texture array of the world, see TextureArray. Returns at once. The same set is shared; every loadArray() needs one dispose(). */
export const loadArray = (renderer: WebGLRenderer, set: string, o?: ArrayOptions): TextureArray => textures(renderer).array(set, o);
/** Single picture or atlas. Returns at once with a placeholder colour. Same url + options = same texture; every loadTexture() needs one texture.dispose(). */
export const loadTexture = (renderer: WebGLRenderer, source: TextureSource, o?: TextureOptions): StreamTexture => textures(renderer).texture(source, o);
/** Optional: do this frame's share of the uploads now instead of on the internal animation frame callback. */
export const pump = (renderer: WebGLRenderer, budgetMs?: number): void => textures(renderer).pump(budgetMs);

/* ------------------------------------------------ GLSL ------------------------------------------------ */
const COMMON = /* glsl */`
#ifndef TX_COMMON
#define TX_COMMON
precision highp sampler2DArray;
struct TexSurface { vec3 color; float rough; vec3 normal; };          // linear albedo, perceptual roughness, normal (tangent space: x along +u, y along +v, z out)
vec3 txNormal(vec2 rg) { rg = rg * (255.0 / 127.0) - 128.0 / 127.0; return vec3(rg, sqrt(max(0.0, 1.0 - dot(rg, rg)))); }
float txHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2 txHash2(float i) { return fract(sin(vec2(i * 12.9898 + 4.1, i * 78.233 + 7.7)) * 4375.85); }
float txNoise(vec2 p) { vec2 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f); return mix(mix(txHash(i), txHash(i + vec2(1.0, 0.0)), f.x), mix(txHash(i + vec2(0.0, 1.0)), txHash(i + 1.0), f.x), f.y); }
// Tangent normal of a surface that is textured from above (u = world x, v = world z) onto a sloped normal n. Result in world space.
vec3 txTopNormal(vec3 t, vec3 n) { return normalize(vec3(t.x + n.x, t.z * n.y, t.y + n.z)); }
// Mixes two materials; bright grains of b come through first, which hides the straight edge of a mask. contrast 0 = plain mix, 2..4 = natural.
TexSurface txBlend(TexSurface a, TexSurface b, float t, float contrast) {
	t = clamp(t + (dot(b.color, vec3(0.33)) - dot(a.color, vec3(0.33))) * contrast * t * (1.0 - t) * 4.0, 0.0, 1.0); return TexSurface(mix(a.color, b.color, t), mix(a.rough, b.rough, t), normalize(mix(a.normal, b.normal, t))); }
#endif
`;
const GROUND = /* glsl */`
uniform sampler2DArray tGroundC, tGroundN; uniform vec4 uGroundInfo[32];         // x = tiles per metre, y = porosity, z = 1: may be rotated, w = average roughness
vec2 groundUv(float layer, vec2 metres) { return metres * uGroundInfo[int(layer + 0.5)].x; }      // cheaper: do this in the vertex shader
// 1 tap: rgb = albedo, a = roughness.
vec4 sampleGroundColor(float layer, vec2 uv) { return texture(tGroundC, vec3(uv, layer)); }
// 2 taps.
TexSurface sampleGround(float layer, vec2 uv) { vec4 c = texture(tGroundC, vec3(uv, layer)); return TexSurface(c.rgb, c.a, txNormal(texture(tGroundN, vec3(uv, layer)).rg)); }
TexSurface sampleGroundGrad(float layer, vec2 uv, vec2 dx, vec2 dy) { vec4 c = textureGrad(tGroundC, vec3(uv, layer), dx, dy); return TexSurface(c.rgb, c.a, txNormal(textureGrad(tGroundN, vec3(uv, layer), dx, dy).rg)); }
// Without visible repetition: two copies, shifted by offsets that change from place to place (and turned by 90 degrees where the material allows it, turn = uGroundInfo.z).
// noise = any smooth 0..1 field that varies over 10..60 m, e.g. noise.webp.r or txNoise(metres * 0.03). The copy whose offset is about to change always has weight 0,
// therefore plain texture() is safe. Returns the weight of the second copy.
float txTwoCopies(vec2 uv, float turn, float noise, out vec2 ua, out vec2 ub) {
	float k = noise * 9.0, i = floor(k), f = k - i, odd = mod(i, 2.0), w = smoothstep(0.25, 0.75, mix(f, 1.0 - f, odd));
	ua = uv + txHash2(i + odd); ub = mix(uv, vec2(-uv.y, uv.x), turn) + txHash2(i + 1.0 - odd); return w; }
vec3 txTurned(vec3 n, float turn) { return mix(n, vec3(n.y, -n.x, n.z), turn); }
// 4 taps. Colour only (2 taps): sampleGroundFreeColor.
TexSurface sampleGroundFree(float layer, vec2 uv, float turn, float noise) {
	vec2 a, b; float w = txTwoCopies(uv, turn, noise, a, b); vec4 c = mix(texture(tGroundC, vec3(a, layer)), texture(tGroundC, vec3(b, layer)), w);
	return TexSurface(c.rgb, c.a, normalize(mix(txNormal(texture(tGroundN, vec3(a, layer)).rg), txTurned(txNormal(texture(tGroundN, vec3(b, layer)).rg), turn), w))); }
vec4 sampleGroundFreeColor(float layer, vec2 uv, float turn, float noise) { vec2 a, b; float w = txTwoCopies(uv, turn, noise, a, b); return mix(texture(tGroundC, vec3(a, layer)), texture(tGroundC, vec3(b, layer)), w); }
// Steep terrain: the two best of the three axis projections (v points up on walls), 4 taps. p = world position in metres, n = world normal; returns a world-space normal.
vec2 txPlane(int i, vec3 p) { return i == 0 ? p.zy : i == 1 ? p.xz : p.xy; }
vec3 txPlaneNormal(int i, vec3 t, vec3 n) { return i == 0 ? vec3(t.z * n.x, t.y + n.y, t.x + n.z) : i == 1 ? vec3(t.x + n.x, t.z * n.y, t.y + n.z) : vec3(t.x + n.x, t.y + n.y, t.z * n.z); }
TexSurface sampleGroundSteep(float layer, vec3 p, vec3 n) {
	p *= uGroundInfo[int(layer + 0.5)].x; vec3 dx = dFdx(p), dy = dFdy(p), m = abs(n); int hi = m.x > m.y && m.x > m.z ? 0 : m.y > m.z ? 1 : 2, lo = m.x < m.y && m.x < m.z ? 0 : m.y < m.z ? 1 : 2, mid = clamp(3 - hi - lo, 0, 2);
	vec2 w = clamp((vec2(m[hi], m[mid]) - 0.5773) / 0.4227, 0.0, 1.0); w *= w; w /= max(w.x + w.y, 1e-4); if (m[hi] < 0.5774) w = vec2(1.0, 0.0);
	TexSurface a = sampleGroundGrad(layer, txPlane(hi, p), txPlane(hi, dx), txPlane(hi, dy)), b = sampleGroundGrad(layer, txPlane(mid, p), txPlane(mid, dx), txPlane(mid, dy));
	return TexSurface(a.color * w.x + b.color * w.y, a.rough * w.x + b.rough * w.y, normalize(txPlaneNormal(hi, a.normal, n) * w.x + txPlaneNormal(mid, b.normal, n) * w.y)); }
`;
const FACADE = /* glsl */`
uniform sampler2DArray tFacadeC, tFacadeN, tFacadeM; uniform vec4 uFacadeInfo[64];       // x, y = tiles per metre (across, up), z, w = windows per tile (columns, rows)
struct FacadeSurface { vec3 color; float rough; vec3 normal; float glass; float light; float metal; };
vec2 facadeUv(float layer, vec2 metres) { return metres * uFacadeInfo[int(layer + 0.5)].xy; }     // metres along the wall, metres above its foot
vec4 sampleFacadeColor(float layer, vec2 uv) { return texture(tFacadeC, vec3(uv, layer)); }       // 1 tap: rgb = albedo, a = roughness
vec3 sampleFacadeMask(float layer, vec2 uv) { return texture(tFacadeM, vec3(uv, layer)).rgb; }    // 1 tap: glass, light, metal
FacadeSurface sampleFacade(float layer, vec2 uv) {                                               // 3 taps
	vec4 c = texture(tFacadeC, vec3(uv, layer)); vec3 m = texture(tFacadeM, vec3(uv, layer)).rgb; return FacadeSurface(c.rgb, c.a, txNormal(texture(tFacadeN, vec3(uv, layer)).rg), m.r, m.g, m.b); }
// Which window is this? xy = position inside the window's cell 0..1, zw = its integer column and row (hash them with a building seed for lights, curtains, interiors).
vec4 facadeWindow(float layer, vec2 uv) { vec2 g = uv * uFacadeInfo[int(layer + 0.5)].zw; return vec4(fract(g), floor(g)); }
`;
/** Also available as #include <tx_common>, #include <tx_ground>, #include <tx_facade> in every three.js shader. */
export const TEXTURE_GLSL = { common: COMMON, ground: COMMON + GROUND, facade: COMMON + FACADE } as const;
Object.assign(ShaderChunk, { tx_common: TEXTURE_GLSL.common, tx_ground: TEXTURE_GLSL.ground, tx_facade: TEXTURE_GLSL.facade });
