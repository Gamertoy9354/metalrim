// User settings, persisted in localStorage. Read values directly (settings.v.masterVolume); change them with set().
export interface SettingsData {
  feel: number;   // generation of the handling model the settings were made for
  preset: 'auto' | 'low' | 'medium' | 'high' | 'ultra' | 'realistic'; graphics: Record<string, number | boolean | string>;   // graphics = per-field QualityPreset overrides
  fpsCap: 0 | 30 | 60 | 120; fov: number; shake: number; motionBlur: number; brightness: number; hud: boolean; units: 'kmh' | 'mph'; minimap: 'rotate' | 'north'; subtitles: boolean; reduceFlash: boolean;
  master: number; music: number; engine: number; sfx: number; ambience: number; ui: number; radio: string;
  difficulty:'relaxed'|'standard'|'expert'; brakeGuide:boolean; splits:boolean;
  driving: 'arcade' | 'street' | 'sim'; autoGear: boolean; abs: boolean; tcs: number; esc: number; counterSteer: number; steerSens: number; steerDeadzone: number; vibration: boolean; damage: 'full' | 'visual' | 'off'; traffic: number; pedestrians: number; parked: number; crashCam: boolean;
  keys: Record<string, string[]>; pad: Record<string, number>; touch: 'auto' | 'on' | 'off'; tilt: boolean; camera: string; dayLength: number; weather: 'dynamic' | 'clear' | 'rain' | 'fog' | 'storm'; sandbox: boolean;
}
export const DEFAULTS: SettingsData = {
  feel: 2,
  preset: 'auto', graphics: {}, fpsCap: 0, fov: 1, shake: 1, motionBlur: 1, brightness: 1, hud: true, units: 'kmh', minimap: 'rotate', subtitles: true, reduceFlash: false,
  master: 0.85, music: 0.55, engine: 0.85, sfx: 0.9, ambience: 0.6, ui: 0.7, radio: 'auto',
  difficulty:'standard', brakeGuide:true, splits:true,
  driving: 'street', autoGear: true, abs: true, tcs: 0.6, esc: 0.35, counterSteer: 0.75, steerSens: 1, steerDeadzone: 0.08, vibration: true, damage: 'full', traffic: 1, pedestrians: 1, parked: 1, crashCam: true,
  keys: {}, pad: {}, touch: 'auto', tilt: false, camera: 'chase', dayLength: 24, weather: 'dynamic', sandbox: false,
};
const KEY = 'metalrim.settings.v1';
export class Settings {
  v: SettingsData; private subs: ((k: keyof SettingsData, v: any) => void)[] = [];
  constructor() { let s: Partial<SettingsData> = {}; try { s = JSON.parse(globalThis.localStorage?.getItem(KEY) || '{}'); } catch { /* corrupt or blocked storage */ } this.v = { ...DEFAULTS, ...s };
    // The handling model was rebuilt; cars saved with the old default start once on the new one. Any later choice is kept.
    if (s.feel !== DEFAULTS.feel) { this.v.feel = DEFAULTS.feel; if (s.driving) { this.v.driving = DEFAULTS.driving; this.persist(); } } }
  set<K extends keyof SettingsData>(k: K, v: SettingsData[K]): void { this.v[k] = v; this.persist(); for (const f of this.subs) f(k, v); }
  reset(): void { for (const k in DEFAULTS) this.set(k as keyof SettingsData, structuredClone((DEFAULTS as any)[k])); }
  onChange(f: (k: keyof SettingsData, v: any) => void): () => void { this.subs.push(f); return () => { this.subs = this.subs.filter((x) => x !== f); }; }
  private persist(): void { try { globalThis.localStorage?.setItem(KEY, JSON.stringify(this.v)); } catch { /* private mode */ } }
}
