// The flow of the game: title (attract mode) -> driving <-> garage / photo / pause. Owns game.mode and the input context;
// everything else only reads them. The UI calls these methods, nothing here draws anything.
import { Vector3 } from 'three';
import type { Game, GameSystem } from '../core/contracts/game.ts';
import type { ActivitiesApi, AudioApi, CameraApi, FlowApi, GarageApi, GpsApi, ScreenName, TrafficApi, UiApi, VehiclesApi } from '../core/contracts/systems.ts';
import type { CarConfig, DriverInput } from '../core/contracts/vehicle.ts';
import type { Poi } from '../core/contracts/world.ts';
import type { ActivitySystem } from './activities/activities.ts';
import { currentMap } from '../world/core/maps.ts';

/** Fills a driver input so that the car follows the road by itself (src/world/roads/autopilot.ts). */
interface AutopilotLike { update(car: unknown, dt: number, out: DriverInput): void; roam?(): void }
const _v = new Vector3();

export class FlowSystem implements FlowApi, GameSystem {
  readonly name = 'flow';
  private game!: Game; private busy = false; private auto: AutopilotLike | null = null; private readonly autoInput: DriverInput = { steer: 0, throttle: 0, brake: 0, handbrake: 0, clutch: 0, nitro: false, shiftUp: false, shiftDown: false };
  private readonly url = new URLSearchParams(globalThis.location?.search ?? ''); private saveTimer = 0;

  init(game: Game): void {
    this.game = game;
    globalThis.document?.addEventListener('visibilitychange', () => { if (document.hidden && (game.mode === 'drive' || game.mode === 'event') && !this.url.has('dev')) this.pause(true); });
  }
  private get ui(): UiApi | undefined { return this.game.get<UiApi>('ui'); }
  private get camera(): CameraApi | undefined { return this.game.get<CameraApi>('camera'); }
  private get vehicles(): VehiclesApi | undefined { return this.game.get<VehiclesApi>('vehicles'); }

  /** The car the profile is using; a new player gets the prologue car on loan. */
  private async currentConfig(): Promise<CarConfig> {
    const { p } = this.game.save, { CARS } = await import('../vehicles/specs.ts') as any, { defaultConfig } = await import('../vehicles/config.ts') as any;
    const wanted = this.url.get('car'); if (wanted && CARS[wanted]) return p.cars[wanted] ?? defaultConfig(CARS[wanted]);
    if (p.current && CARS[p.current]) return p.cars[p.current] ?? defaultConfig(CARS[p.current]);
    return defaultConfig(CARS['kaido-gt34'] ?? Object.values(CARS)[0]);
  }
  private startPose(): { x: number; y: number | undefined; z: number; yaw: number } {
    const at = this.url.get('pos')?.split(',').map(Number); if (at && at.length >= 2 && at.every(Number.isFinite)) return { x: at[0]!, y: undefined, z: at[1]!, yaw: ((at[2] ?? 0) * Math.PI) / 180 };
    const s = this.game.save.p.pos; if (s && (s.map ?? 'caldera') === currentMap.id) return s;
    const spawn = this.game.world?.data.pois.find((q: Poi) => q.kind === 'spawn'); return spawn ? { x: spawn.x, y: spawn.y, z: spawn.z, yaw: spawn.yaw } : { x: 0, y: undefined, z: 1150, yaw: 0 };
  }
  private idle = 0;
  private async place(x: number, z: number, yaw: number, speed: number, y?: number): Promise<void> {
    const { world } = this.game, vehicles = this.vehicles; if (!world) return;
    await world.warp(x, z, (f) => (globalThis as any).__progress?.(f));
    const spot = world.roads?.safeSpot?.(x, z, yaw, y) ?? { x, y: world.ground.height(x, z), z, yaw };
    if (this.game.player) this.game.player.teleport(_v.set(spot.x, spot.y, spot.z), spot.yaw, speed); else await vehicles?.spawnPlayer(await this.currentConfig(), { pos: new Vector3(spot.x, spot.y, spot.z), yaw: spot.yaw, speed });
    const traffic = this.game.get<TrafficApi>('traffic'); traffic?.clear(spot.x, spot.z, 1e6); traffic?.seed(); this.camera?.release(0);
  }
  private async autopilot(on: boolean): Promise<void> {
    if (!on) { this.auto = null; this.game.input.override = null; return; }
    try { const m = await import('../world/roads/autopilot.ts') as any; this.auto = new m.Autopilot(this.game); this.auto?.roam?.(); } catch (e) { console.warn('Autopilot is not available', e); }
  }

  /** Runs one transition at a time; a second request while one is running is ignored. */
  private async once(f: () => Promise<void>): Promise<void> { if (this.busy) return; this.busy = true; try { await f(); } finally { this.busy = false; } }

  title(): Promise<void> {
    return this.once(async () => {
      const { game } = this; game.input.context='none'; await this.ui?.fade(1, 300); game.paused = false; game.get<ActivitiesApi>('activities')?.cancel();
      const spawns = game.world?.data.pois.filter((q: Poi) => q.kind === 'spawn') ?? [], s = game.player ? null : this.url.has('pos') ? this.startPose() : spawns[Math.floor(Math.random() * spawns.length)] ?? this.startPose();
      if (s) await this.place(s.x, s.z, s.yaw, 22, s.y);
      await this.autopilot(true); game.mode = 'title'; game.input.context = 'ui'; this.camera?.set('cinematic', 0); this.ui?.open('title'); await this.ui?.fade(0, 900);
    });
  }
  drive(): Promise<void> {
    return this.once(async () => {
      const { game } = this, { p } = game.save; void game.get<AudioApi>('audio')?.unlock(); const first = game.save.isNew && !p.seen.includes('prologue') && !this.url.has('skip') && !this.url.has('car') && !!game.get('activities');
      await this.autopilot(this.url.has('auto')); this.ui?.open('none');
      if (first) { await this.ui?.fade(1, 350); this.enterDriving(); await game.get<ActivitiesApi>('activities')!.prologue(); p.seen.push('prologue'); game.save.isNew = false; game.save.touch(); }
      else if (!game.player || p.pos || this.url.has('pos')) { await this.ui?.fade(1, 350); const s = this.startPose(); await this.place(s.x, s.z, s.yaw, 0, s.y); this.enterDriving(); }
      else {
        // Keep the rolling start, but don't hand over a car stuck against scenery.
        const s = game.player.state;
        if (s.upside || s.vLong < 2 || s.grounded < 2) this.vehicles?.resetToRoad();
        this.enterDriving();
      }
      await this.ui?.fade(0, 500);
    });
  }
  private enterDriving(): void {
    const { game } = this;
    // Interpolating from the front-quarter title shot to chase would travel through the cabin.
    const cut = game.mode === 'title' || game.mode === 'photo' || game.mode === 'boot';
    game.paused = false; game.mode = 'drive'; game.input.context = 'drive';
    const c = game.settings.v.camera;
    this.camera?.release(cut ? 0 : 600);
    this.camera?.set((c || 'chase') as any, cut ? 0 : 700);
    if (this.ui) this.ui.hud.visible = game.settings.v.hud;
  }

  garage(section?: string): Promise<void> {
    return this.once(async () => {
      const { game } = this, g = game.get<GarageApi>('garage'); if (!g) return;
      game.input.context = 'none'; await this.autopilot(false); await this.ui?.fade(1, 260); game.get<ActivitiesApi>('activities')?.cancel(); game.player?.repair(); await g.enter(); game.mode = 'garage'; game.input.context = 'ui'; this.ui?.open('garage', { section: section ?? 'home' }); await this.ui?.fade(0, 420);
    });
  }
  leaveGarage(): Promise<void> {
    return this.once(async () => { const g = this.game.get<GarageApi>('garage'); await this.ui?.fade(1, 260); await g?.leave(); this.ui?.open('none'); this.enterDriving(); await this.ui?.fade(0, 420); });
  }
  photo(on: boolean): void {
    const { game } = this; if (on === (game.mode === 'photo')) return;
    if (on) { if (game.mode !== 'drive' && game.mode !== 'event' && game.mode !== 'crash') return; game.paused = true; game.mode = 'photo'; game.input.context = 'ui'; this.camera?.set('photo', 0); this.ui?.open('photo'); }
    else { this.ui?.open('none'); game.paused = false; this.enterDriving(); if(game.get<ActivitiesApi>('activities')?.live)game.mode='event'; }
  }
  pause(on: boolean, screen: ScreenName = 'pause'): void {
    const { game } = this; if (on) { if (game.mode !== 'drive' && game.mode !== 'event' && game.mode !== 'crash') return; game.paused = true; game.mode = 'pause'; game.input.context = 'ui'; this.ui?.open(screen); }
    else if (game.mode === 'pause') { this.ui?.open('none'); game.paused = false; game.mode = game.get<ActivitiesApi>('activities')?.live ? 'event' : 'drive'; game.input.context = 'drive'; }
  }
  warp(x: number, z: number, heading = 0, label = ''): Promise<void> {
    return this.once(async () => { this.game.input.context = 'none'; await this.autopilot(false); await this.ui?.fade(1, 300); await this.place(x, z, heading, 0); this.ui?.open('none'); this.enterDriving(); await this.ui?.fade(0, 500); if (label) this.ui?.toast(label); this.game.get<GpsApi>('gps')?.clear(); });
  }

  fixedUpdate(dt: number): void {
    const { game } = this; if (!this.auto || !game.player || (game.mode!=='title' && !this.url.has('auto'))) return;
    this.auto.update(game.player, dt, this.autoInput); const a = this.autoInput; const o = (game.input.override ??= {}); o.steer = a.steer; o.throttle = a.throttle; o.brake = a.brake; o.handbrake = a.handbrake; o.nitro = false; o.analog = true;
  }
  update(_dt: number, real: number): void {
    const { game } = this, { input } = game;
    if (game.mode === 'title' && game.player) {
      // Keep traffic out of the moving title camera and the handover lane.
      const s = game.player.state;
      game.get<TrafficApi>('traffic')?.clear(s.pos.x, s.pos.z, 13);
      // Dead end or stuck behind something: carry on in another part of town.
      this.idle = s.speed < 2 && !game.paused ? this.idle + real : 0;
      if (this.idle > 4 && !this.busy) {
        this.idle = 0;
        void this.once(async () => {
          const spawns = game.world?.data.pois.filter((q: Poi) => q.kind === 'spawn' && Math.hypot(q.x - s.pos.x, q.z - s.pos.z) > 400) ?? [], at = spawns[Math.floor(Math.random() * spawns.length)];
          if (at) { await this.ui?.fade(1, 300); await this.place(at.x, at.z, at.yaw, 22, at.y); if (game.mode === 'title') await this.autopilot(true); await this.ui?.fade(0, 600); }
        });
      }
    }
    if (game.mode === 'drive' || game.mode === 'event' || game.mode === 'crash') {
      if(input.context==='none')return;
      if (input.pressed('pause')) this.pause(true); else if (input.pressed('map')) this.pause(true, 'map'); else if (input.pressed('photo')) this.photo(true); else if (input.pressed('camera')) this.camera?.cycle(); else if (input.pressed('reset') && game.player) {
        const events=game.get<ActivitySystem>('activities');
        if(events?.live)events.reset(); else this.vehicles?.resetToRoad();
      } else if(input.pressed('interact') && game.mode==='drive' && !game.get<ActivitiesApi>('activities')?.offer) void this.garage();
      this.saveTimer += real; const s = game.player?.state;
      if (this.saveTimer > 5 && s && s.grounded === 4 && game.mode === 'drive') { this.saveTimer = 0; const { p } = game.save; p.pos = { x: s.pos.x, y: s.pos.y, z: s.pos.z, yaw: s.yaw, map: currentMap.id }; p.stats.time += 5; game.save.touch(); }
    }
  }
}
