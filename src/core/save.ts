// Player profile (cash, garage, progress) in localStorage with versioning and debounced writes.
import type { CarConfig } from './contracts/vehicle.ts';
export interface Profile {
  v: 1; name: string; cash: number; rep: number; level: number; current: string; cars: Record<string, CarConfig>; owned: string[]; parts: string[];
  events: Record<string, { best: number; medal: number; plays: number; splits?:number[] }>; found: Record<string, number[]>; visited: string[]; seen: string[];
  stats: { km: number; topSpeed: number; drift: number; bestCombo: number; nearMiss: number; crashes: number; takedowns: number; props: number; airTime: number; bestDrift: number; time: number; evaded: number; busted: number; spent: number };
  pos: { x: number; y: number; z: number; yaw: number; /** which map it is on; missing = the island */ map?: string } | null; created: number;
}
const KEY = 'metalrim.profile.v1';
export const freshProfile = (): Profile => ({ v: 1, name: 'DRIVER', cash: 45000, rep: 0, level: 1, current: '', cars: {}, owned: [], parts: [], events: {}, found: {}, visited: [], seen: [], stats: { km: 0, topSpeed: 0, drift: 0, bestCombo: 0, nearMiss: 0, crashes: 0, takedowns: 0, props: 0, airTime: 0, bestDrift: 0, time: 0, evaded: 0, busted: 0, spent: 0 }, pos: null, created: Date.now() });
export class SaveSystem {
  p: Profile; private timer = 0; isNew = false;
  constructor() { this.p = this.load(); globalThis.addEventListener?.('pagehide', () => this.flush()); }
  private load(): Profile { try { const s = globalThis.localStorage?.getItem(KEY); if (s) { const f = freshProfile(), j = JSON.parse(s); return { ...f, ...j, stats: { ...f.stats, ...j.stats } }; } } catch { /* corrupt */ } this.isNew = true; return freshProfile(); }
  /** Mark dirty; writes at most once a second. */
  touch(): void { if (this.timer) return; this.timer = setTimeout(() => this.flush(), 1000) as unknown as number; }
  flush(): void { if (this.timer) clearTimeout(this.timer); this.timer = 0; try { globalThis.localStorage?.setItem(KEY, JSON.stringify(this.p)); } catch { /* quota / private mode */ } }
  wipe(): void { this.p = freshProfile(); this.isNew = true; this.flush(); }
  export(): string { return btoa(unescape(encodeURIComponent(JSON.stringify(this.p)))); }
  import(s: string): boolean { try { const j = JSON.parse(decodeURIComponent(escape(atob(s.trim())))); if (j.v !== 1) return false; this.p = { ...freshProfile(), ...j }; this.flush(); return true; } catch { return false; } }
}
