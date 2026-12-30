// Lab with the real renderer: the same pipeline, shadows, fog, bloom and grading as the game. Use it for everything that has to look right in the world.
//
//   const lab = await createGameLab({ hour: 18 });                 // URL parameters win, see below
//   lab.scene.add(patchedThings);  lab.onFrame((dt, t) => { ... });  lab.cam(6, 2, 8, 0, 0.7, 0, 50);
//   await lab.ready();                                             // compiles, draws three frames, sets window.__ready
//
// URL: ?q=low|medium|high|ultra  ?hour=0..24  ?wet=0..1  ?scale=0.5..1 (pins the resolution)  ?view=depth|shadow-near|shadow-world|bloom  ?env=lab (ignore the real environment)
// Scripts: window.__lab = this object, window.__game = the GameCore. Screenshot example:
//   node tools/shot.mjs --url "/labs/x.html?q=low&hour=21" --out shots/x.png --shots "front:__lab.cam(6,2,8,0,1,0,45);;top:__lab.cam(0,30,1)"
//
// Light: src/render/environment.ts takes over as soon as that file exists (or when a system named 'environment' is passed in `systems`). Until then the small
// stand-in below provides sun, moon, sky, fog and exposure for any hour.
import { BackSide, Color, Mesh, ShaderMaterial, SphereGeometry, type PerspectiveCamera, type Scene } from 'three';
import type { Game, GameSystem, PresetName } from '../src/core/contracts/game.ts';
import { GameCore } from '../src/core/game.ts';
import { Quality } from '../src/core/quality.ts';
import { G, LAYER } from '../src/render/globals.ts';
import { patch } from '../src/render/patch.ts';
import { RenderPipeline, type DebugView } from '../src/render/pipeline.ts';

export interface GameLabOptions {
  quality?: PresetName; hour?: number; wet?: number;
  /** Further systems, added after the renderer in this order (world, vehicles, fx ...). */
  systems?: GameSystem[];
  /** 'auto': the real environment if it exists. 'lab': always the stand-in. 'none': the lab sets G itself. */
  env?: 'auto' | 'lab' | 'none';
}
export interface GameLab {
  readonly game: GameCore; readonly pipeline: RenderPipeline; readonly scene: Scene; readonly camera: PerspectiveCamera;
  /** Seconds since start, stopped while frozen. */
  time: number;
  cam(px: number, py: number, pz: number, tx?: number, ty?: number, tz?: number, fov?: number): void;
  /** Called every frame before drawing. */
  onFrame(f: (dt: number, time: number) => void): void;
  /** Time of day, works with the stand-in and with the real environment (its `hour` property). */
  hour(h: number): void;
  /** Stop or continue the clock: identical pictures for before / after comparisons. */
  freeze(on: boolean): void;
  quality(name: PresetName): void;
  ready(): Promise<void>;
}

const url = new URLSearchParams(location.search);
export const param = (k: string, d = ''): string => url.get(k) ?? d;
const real = import.meta.glob('../src/render/environment.ts') as Record<string, () => Promise<Record<string, new () => GameSystem>>>;

/* ------------------------------------------------ stand-in environment ------------------------------------------------ */
//        hour   sun or moon (irradiance)   sky (irradiance)     ground              zenith (radiance)     horizon = fog        glow round the sun    exposure night bloom
const KEYS: readonly (readonly number[])[] = [
  [0,     0.075, 0.095, 0.15,   0.055, 0.07, 0.12,   0.05, 0.042, 0.04,   0.006, 0.010, 0.024,  0.040, 0.044, 0.066,  0, 0, 0,              1.5, 1, 0.24],
  [5.2,   0.05, 0.06, 0.1,      0.07, 0.09, 0.15,    0.05, 0.045, 0.045,  0.012, 0.022, 0.055,  0.09, 0.075, 0.10,    0.05, 0.02, 0.01,     1.5, 0.9, 0.22],
  [6.4,   1.1, 0.5, 0.2,        0.32, 0.36, 0.52,    0.16, 0.13, 0.12,    0.07, 0.14, 0.32,     0.62, 0.42, 0.36,     0.9, 0.42, 0.15,      1.15, 0.25, 0.18],
  [8.5,   3.0, 2.45, 1.8,       0.75, 0.88, 1.12,    0.34, 0.30, 0.26,    0.15, 0.30, 0.62,     0.62, 0.70, 0.82,     0.55, 0.40, 0.22,     1, 0, 0.12],
  [12.7,  3.7, 3.35, 2.9,       0.90, 1.06, 1.34,    0.44, 0.40, 0.34,    0.13, 0.29, 0.66,     0.56, 0.70, 0.90,     0.30, 0.25, 0.16,     0.95, 0, 0.10],
  [16.5,  3.4, 2.75, 2.0,       0.80, 0.92, 1.16,    0.40, 0.35, 0.29,    0.14, 0.29, 0.62,     0.62, 0.69, 0.82,     0.55, 0.38, 0.19,     1, 0, 0.12],
  [18.7,  2.4, 1.15, 0.42,      0.50, 0.50, 0.66,    0.26, 0.20, 0.16,    0.11, 0.19, 0.42,     0.74, 0.50, 0.40,     1.35, 0.62, 0.20,     1.05, 0.1, 0.18],
  [19.8,  0.3, 0.11, 0.05,      0.20, 0.20, 0.34,    0.10, 0.085, 0.09,   0.035, 0.06, 0.17,    0.36, 0.22, 0.25,     0.55, 0.22, 0.10,     1.3, 0.6, 0.22],
  [21,    0.05, 0.065, 0.11,    0.065, 0.075, 0.13,  0.05, 0.043, 0.045,  0.008, 0.013, 0.032,  0.055, 0.052, 0.075,  0.02, 0.01, 0.01,     1.5, 1, 0.24],
  [24,    0.075, 0.095, 0.15,   0.055, 0.07, 0.12,   0.05, 0.042, 0.04,   0.006, 0.010, 0.024,  0.040, 0.044, 0.066,  0, 0, 0,              1.5, 1, 0.24],
];
class LabEnvironment implements GameSystem {
  readonly name = 'lab-environment'; hour: number; private pipeline: RenderPipeline; private game!: Game; private dome: Mesh; private k = new Float64Array(22);
  constructor(pipeline: RenderPipeline, hour: number) {
    this.pipeline = pipeline; this.hour = hour;
    const sky = patch(new ShaderMaterial({ name: 'lab sky', side: BackSide, depthWrite: false,
      vertexShader: '#include <common>\n#include <mr_pars_vertex>\nvoid main() { vMrPos = gCamPos + position * 100.0; gl_Position = projectionMatrix * viewMatrix * vec4(vMrPos, 1.0); gl_Position.z = MR_FAR_Z(gl_Position.w); }',
      fragmentShader: `#include <common>\n#include <mr_pars_fragment>\nvoid main() {
	vec3 d = normalize(vMrPos - gCamPos); float up = max(d.y, 0.0), s = dot(d, gSunDir);
	vec3 c = mix(mrFogColor(d), gZenith, 1.0 - exp(-up * 3.4));
	c += gSunColor * (smoothstep(0.99990, 0.99996, s) * 22.0 + 0.35 * exp((s - 1.0) * 900.0) + 0.05 * exp((s - 1.0) * 60.0)) * smoothstep(-0.02, 0.01, d.y);
	vec2 q = d.xz / max(d.y, 0.05) * 90.0; float star = step(0.985, mrHash(floor(q))) * smoothstep(0.35, 0.0, length(fract(q) - 0.5)); c += star * gNight * smoothstep(0.08, 0.4, d.y) * 0.7;
	gl_FragColor = vec4(c, 1.0); }` }), { fog: false });
    this.dome = new Mesh(new SphereGeometry(1, 24, 12), sky); this.dome.frustumCulled = false; this.dome.renderOrder = 900; this.dome.layers.set(LAYER.main); this.dome.name = 'lab sky';
  }
  init(game: Game): void { this.game = game; game.scene.add(this.dome); }
  update(): void {
    const on = !this.game.get('environment'); this.dome.visible = on; if (!on || this.pipeline.overridden) return;
    const h = ((this.hour % 24) + 24) % 24, k = this.k; let i = 0; while (KEYS[i + 1]![0]! < h) i++; const a = KEYS[i]!, b = KEYS[i + 1]!, f = (h - a[0]!) / (b[0]! - a[0]!); for (let j = 0; j < 22; j++) k[j] = a[j]! + (b[j]! - a[j]!) * f;
    const day = h > 6 && h < 20, t = day ? (h - 6) / 14 : ((h + 24 - 20) % 24) / 10, up = Math.sin(Math.PI * t) * (day ? 1.08 : 0.85), side = Math.PI * t;
    G.sunDir.value.set(Math.cos(side) * Math.cos(up), Math.max(0.035, Math.sin(up)), Math.sin(side) * Math.cos(up)).normalize();
    const c = (x: Color, o: number): void => { x.setRGB(k[o]!, k[o + 1]!, k[o + 2]!); }; c(G.sunColor.value, 1); c(G.skyColor.value, 4); c(G.groundColor.value, 7); c(G.zenith.value, 10); c(G.fogColor.value, 13); c(G.fogSunColor.value, 16); G.night.value = k[20]!;
    const n = k[20]!, w = G.skyColor.value, g = G.sunColor.value; G.skyline.value.set((w.r * 0.17 + g.r * 0.035) * (1 - n) + 0.05 * n, (w.g * 0.16 + g.g * 0.032) * (1 - n) + 0.037 * n, (w.b * 0.15 + g.b * 0.03) * (1 - n) + 0.026 * n, 0.34);
    // The moon must not take over from the sun at full strength.
    const swap = Math.min(1, Math.abs(h - 20) / 0.35, Math.abs(h - 6) / 0.25); G.sunColor.value.multiplyScalar(swap);
    const l = this.pipeline.look; l.exposure = k[19]!; l.bloom = k[21]!; l.adaptKey = 0.14 - 0.1 * k[20]!; l.bloomThreshold = 0.95 - 0.35 * k[20]!;
  }
}

/* ------------------------------------------------ lab ------------------------------------------------ */
export async function createGameLab(o: GameLabOptions = {}): Promise<GameLab> {
  document.body.style.cssText = 'margin:0;background:#0E0F12;overflow:hidden;position:fixed;inset:0';
  const name = param('q', o.quality ?? 'low') as PresetName, game = new GameCore(new Quality(['low', 'medium', 'high', 'ultra'].includes(name) ? name : 'low')), pipeline = new RenderPipeline(); (window as any).__game = game;
  await game.add(pipeline); game.mode = 'drive'; game.camera.position.set(8, 3, 10); game.camera.lookAt(0, 1, 0);
  const hour = Number(param('hour', String(o.hour ?? 16))), env = param('env') === 'lab' ? 'lab' : o.env ?? 'auto', given = o.systems?.some((s) => s.name === 'environment') ?? false; let lab0: LabEnvironment | null = null;
  if (env !== 'none' && !given) {
    const load = env === 'auto' ? Object.values(real)[0] : undefined, C = load ? (await load()).Environment : undefined;
    if (C) { const e = new C(); await game.add(e); if ('hour' in e) (e as any).hour = hour; } else { lab0 = new LabEnvironment(pipeline, hour); await game.add(lab0); }
  }
  G.wet.value = Number(param('wet', String(o.wet ?? 0))); if (param('scale')) pipeline.lockScale(Number(param('scale'))); pipeline.view = param('view') as DebugView;
  for (const s of o.systems ?? []) await game.add(s);
  const fs: ((dt: number, t: number) => void)[] = [];
  const lab: GameLab = {
    game, pipeline, scene: game.scene, camera: game.camera, time: 0, onFrame: (f) => { fs.push(f); },
    cam: (px, py, pz, tx = 0, ty = 0.6, tz = 0, fov = 50) => { const c = game.camera; c.position.set(px, py, pz); if (c.fov !== fov) { c.fov = fov; c.updateProjectionMatrix(); } c.lookAt(tx, ty, tz); pipeline.composite.resetEye(); },
    hour: (h) => { if (lab0) lab0.hour = h; else { const e = game.get('environment') as any; if (e) e.hour = h; } pipeline.composite.resetEye(); },
    freeze: (on) => { game.paused = on; }, quality: (n) => game.quality.set(n),
    ready: async () => { await pipeline.warmup(); await new Promise<void>((done) => { let n = 0; const f = (): void => { if (++n > 4) done(); else requestAnimationFrame(f); }; f(); }); (window as any).__ready = true; },
  };
  await game.add({ name: 'lab', update: (dt) => { lab.time += dt; for (const f of fs) f(dt, lab.time); } });
  (window as any).__lab = lab; game.start(); return lab;
}
