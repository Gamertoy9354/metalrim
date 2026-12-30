// Boot: hardware detection, loading order, wiring of all systems. Owned by the lead.
//
// Developer URL parameters (all optional):
//   ?q=low|medium|high|ultra|realistic   graphics preset            ?hour=0..24  ?weather=clear|rain|...   environment
//   ?pos=x,z,yawDeg            start position             ?car=<id>                             car to drive
//   ?map=sf|caldera            which map to load
//   ?skip                      straight into driving      ?auto                                 autopilot on
//   ?off=traffic,people        leave systems out          ?dev                                  statistics overlay + window.__game
import { GameCore } from './core/game.ts';
import { currentMap } from './world/core/maps.ts';
import { detectPreset, Quality } from './core/quality.ts';
import type { GameSystem, PresetName } from './core/contracts/game.ts';
import type { FlowApi } from './core/contracts/systems.ts';

/** Every system, in update order: [name, file, exported class, loading-bar weight, caption]. */
const SYSTEMS: readonly (readonly [string, string, string, number, string])[] = [
  ['render', './render/pipeline.ts', 'RenderPipeline', 3, 'Warming up the renderer'],
  ['environment', './render/environment.ts', 'Environment', 6, 'Painting the sky'],
  ['physics', './physics/world.ts', 'PhysicsWorld', 3, 'Switching on gravity'],
  ['world', './world/core/world.ts', 'World', 24, currentMap.raising],
  ['vehicles', './vehicles/vehicles.ts', 'VehicleSystem', 6, 'Rolling out the cars'],
  ['traffic', './traffic/traffic.ts', 'TrafficSystem', 6, 'Letting the traffic in'],
  ['trains', './world/rail/trains.ts', 'TrainSystem', 1, 'Checking the timetable'],
  ['people', './people/people.ts', 'PeopleSystem', 2, 'Filling the pavements'],
  ['crash', './gameplay/crash.ts', 'CrashSystem', 1, 'Checking the airbags'],
  ['score', './gameplay/scoring.ts', 'ScoreSystem', 1, 'Setting the stakes'],
  ['nitro', './gameplay/nitro.ts', 'NitroSystem', 1, 'Filling the bottles'],
  ['activities', './gameplay/activities/activities.ts', 'ActivitySystem', 2, 'Calling the rivals'],
  ['gps', './gameplay/gps.ts', 'GpsSystem', 1, 'Finding satellites'],
  ['progress', './gameplay/progression.ts', 'ProgressSystem', 1, 'Opening the ledger'],
  ['fx', './fx/fx.ts', 'FxSystem', 3, 'Heating the tyres'],
  ['audio', './audio/audio.ts', 'AudioSystem', 3, 'Tuning the engines'],
  ['camera', './camera/camera.ts', 'CameraSystem', 1, 'Mounting the cameras'],
  ['garage', './garage/garage.ts', 'GarageSystem', 1, 'Opening the garage'],
  ['ui', './ui/ui.ts', 'UiSystem', 4, 'Polishing the gauges'],
  ['flow', './gameplay/flow.ts', 'FlowSystem', 1, 'Ready'],
];
const modules = import.meta.glob(['./render/{pipeline,environment}.ts', './physics/world.ts', './world/core/world.ts', './vehicles/vehicles.ts', './traffic/traffic.ts', './world/rail/trains.ts', './people/people.ts',
  './gameplay/{crash,scoring,nitro,gps,progression,flow}.ts', './gameplay/activities/activities.ts', './fx/fx.ts', './audio/audio.ts', './camera/camera.ts', './garage/garage.ts', './ui/ui.ts']) as Record<string, () => Promise<Record<string, new () => GameSystem>>>;

const url = new URLSearchParams(location.search);
const el = (id: string): HTMLElement | null => document.getElementById(id);
let shown = 0;
/** The boot screen is plain DOM from index.html, so it is on screen before any script has loaded. */
export function progress(f: number, caption?: string): void {
  shown = Math.max(shown, Math.min(1, f)); const bar = el('boot-bar'), text = el('boot-text'), num = el('boot-num');
  if (bar) bar.style.transform = `scaleX(${shown.toFixed(4)})`; if (num) num.textContent = String(Math.round(shown * 100)).padStart(3, '0'); if (caption && text) text.textContent = caption;
}
function fail(title: string, detail: string): void {
  const boot = el('boot'); if (!boot) { console.error(title, detail); return; }
  boot.classList.remove('gone'); boot.classList.add('failed'); const text = el('boot-text'); if (text) text.textContent = title; const d = el('boot-detail'); if (d) d.textContent = detail;
}
function gpuName(): { name: string; ok: boolean } {
  const c = document.createElement('canvas'), gl = c.getContext('webgl2', { failIfMajorPerformanceCaveat: false }); if (!gl) return { name: '', ok: false };
  const e = gl.getExtension('WEBGL_debug_renderer_info'); const name = String(gl.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : gl.RENDERER)); gl.getExtension('WEBGL_lose_context')?.loseContext(); return { name, ok: true };
}

async function boot(): Promise<void> {
  const gpu = gpuName(); if (!gpu.ok) { fail('This browser cannot run METALRIM', 'WebGL 2 is switched off or not available. Please update the browser or switch on hardware acceleration.'); return; }
  const mobile = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 900;
  const game = new GameCore(new Quality('low')); const wanted = (url.get('q') ?? game.settings.v.preset) as PresetName | 'auto';
  game.quality.set(wanted === 'auto' || !['low', 'medium', 'high', 'ultra', 'realistic'].includes(wanted) ? detectPreset(gpu.name, mobile) : wanted, game.settings.v.graphics as object);
  game.loop.fpsCap = game.settings.v.fpsCap; (window as any).__game = game; (window as any).__gpu = gpu.name;

  const off = new Set((url.get('off') ?? '').split(',')); const list = SYSTEMS.filter((s) => !off.has(s[0]) && modules[s[1]]);
  const total = list.reduce((n, s) => n + s[3], 0); let done = 0;
  for (const s of list) void modules[s[1]]!().catch(() => {});             // fetch all code in parallel, initialise in order
  (window as any).__progress = (f: number, caption?: string) => progress((done + Math.max(0, Math.min(1, f)) * current) / total, caption);   // long steps report from inside init()
  let current = 0;
  for (const [name, file, cls, weight, caption] of list) {
    current = weight; progress(done / total, caption);
    const m = await modules[file]!(); const C = m[cls]; if (!C) throw new Error(`${file} does not export ${cls}`);
    const system = new C(); if (system.name !== name) console.warn(`System "${system.name}" is registered as "${name}"`);
    await game.add(system); done += weight; progress(done / total);
  }
  // The installed fleet is a property of this build. Keep the economy usable with other catalogues.
  const shop=game.get<import('./gameplay/progression.ts').ProgressSystem>('progress');
  if(shop && game.get('vehicles')){
    const [{ CARS }, { defaultConfig }] = await Promise.all([import('./vehicles/specs.ts'), import('./vehicles/config.ts')]);
    shop.useCars(Object.values(CARS), defaultConfig);
  }
  game.start();
  const flow = game.get<FlowApi>('flow'); if (flow) { if (url.has('skip')) await flow.drive(); else await flow.title(); }
  progress(1, 'Ready'); el('boot')?.classList.add('gone'); setTimeout(() => el('boot')?.remove(), 900);
  (window as any).__ready = true;
}
boot().catch((e) => { console.error(e); fail('METALRIM could not start', String(e?.message ?? e)); });
