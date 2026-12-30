// Tiny typed event bus. Payload types live in contracts/events.ts.
import type { GameEvents } from './contracts/events.ts';
type Fn<T> = (payload: T) => void;
export class EventBus {
  private map = new Map<string, Fn<any>[]>();
  on<K extends keyof GameEvents>(k: K, fn: Fn<GameEvents[K]>): () => void { let l = this.map.get(k); if (!l) this.map.set(k, (l = [])); l.push(fn); return () => this.off(k, fn); }
  once<K extends keyof GameEvents>(k: K, fn: Fn<GameEvents[K]>): () => void { const off = this.on(k, (p) => { off(); fn(p); }); return off; }
  off<K extends keyof GameEvents>(k: K, fn: Fn<GameEvents[K]>): void { const l = this.map.get(k); if (!l) return; const i = l.indexOf(fn); if (i >= 0) this.map.set(k, l.filter((_, j) => j !== i)); }
  emit<K extends keyof GameEvents>(k: K, p: GameEvents[K]): void { const l = this.map.get(k); if (!l) return; for (let i = 0; i < l.length; i++) { try { l[i]!(p); } catch (e) { console.error(`[event ${k}]`, e); } } }
  clear(): void { this.map.clear(); }
}
