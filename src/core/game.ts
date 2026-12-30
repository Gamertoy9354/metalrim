// Game core: owns the loop and the ordered list of systems. Contains no gameplay.
import { PerspectiveCamera, Scene, type WebGLRenderer } from 'three';
import type { Game, GameMode, GameSystem, VehicleHandle, WorldApi } from './contracts/game.ts';
import { EventBus } from './events.ts';
import { InputSystem } from './input.ts';
import { Loop } from './loop.ts';
import { mark, measure, perf } from './perf.ts';
import { Quality } from './quality.ts';
import { SaveSystem } from './save.ts';
import { Settings } from './settings.ts';

export class GameCore implements Game {
  readonly events = new EventBus(); readonly scene = new Scene(); readonly camera = new PerspectiveCamera(62, 16 / 9, 0.12, 9000);
  mode: GameMode = 'boot'; time = 0; settings = new Settings(); quality: Quality; input: InputSystem; save = new SaveSystem();
  player: VehicleHandle | null = null; world: WorldApi | null = null; gl!: WebGLRenderer; alpha = 1;
  readonly loop: Loop; private systems: GameSystem[] = []; private byName = new Map<string, GameSystem>();
  /** Set by the render pipeline; draws the frame. */
  renderFrame: ((dt: number, real: number) => void) | null = null;
  constructor(quality?: Quality) {
    this.quality = quality ?? new Quality('low'); this.input = new InputSystem(this.settings);
    this.loop = new Loop({ fixed: (dt) => this.fixed(dt), frame: (dt, real, a) => this.frame(dt, real, a) });
    this.events.on('rumble',e=>this.input.rumble(e.low,e.high,e.ms));
    this.events.on('slowmo', (e) => this.loop.slowmo(e.scale, e.ms, e.reason)); this.scene.matrixWorldAutoUpdate = true;
  }
  get timeScale(): number { return this.loop.timeScale; }
  get paused(): boolean { return this.loop.paused; }
  set paused(v: boolean) { this.loop.paused = v; }
  get<T extends GameSystem = GameSystem>(name: string): T | undefined { return this.byName.get(name) as T | undefined; }
  async add(s: GameSystem): Promise<void> { await s.init?.(this); this.systems.push(s); this.byName.set(s.name, s); }
  remove(name: string): void { const s = this.byName.get(name); if (!s) return; s.dispose?.(); this.byName.delete(name); this.systems = this.systems.filter((x) => x !== s); }
  private fixed(dt: number): void { const l = this.systems; for (let i = 0; i < l.length; i++) l[i]!.fixedUpdate?.(dt); const ph = this.byName.get('physics') as any; ph?.step?.(dt); for (let i = 0; i < l.length; i++) l[i]!.postStep?.(dt); }
  private frame(dt: number, real: number, alpha: number): void {
    this.alpha = alpha; this.time += dt; const l = this.systems; mark('u');
    this.input.update(real);
    for (let i = 0; i < l.length; i++) l[i]!.update?.(dt, real);
    for (let i = 0; i < l.length; i++) l[i]!.lateUpdate?.(dt, real);
    measure('u', 'update'); mark('r'); this.renderFrame?.(dt, real); measure('r', 'render');
    perf.cpu = perf.update + perf.render; if (real > 0) perf.fps += (1 / real - perf.fps) * 0.05; this.input.endFrame();
  }
  start(): void { this.loop.start(); }
}
