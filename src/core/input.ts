// Keyboard + gamepad + touch input. Produces raw driving axes (shaping/assists live in vehicles/driver.ts) and named actions.
import type { Settings } from './settings.ts';
import { clamp } from './math.ts';

export type Action = 'throttle' | 'brake' | 'left' | 'right' | 'handbrake' | 'nitro' | 'shiftUp' | 'shiftDown' | 'clutch' | 'camera' | 'lookBack' | 'horn' | 'reset' | 'map' | 'pause' | 'photo' | 'radio' | 'lights' | 'interact' | 'crashBreak'
  | 'uiUp' | 'uiDown' | 'uiLeft' | 'uiRight' | 'uiOk' | 'uiBack' | 'uiTabL' | 'uiTabR' | 'uiAlt';
export const DEFAULT_KEYS: Record<Action, string[]> = {
  throttle: ['KeyW', 'ArrowUp'], brake: ['KeyS', 'ArrowDown'], left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'], handbrake: ['Space'], nitro: ['ShiftLeft', 'ShiftRight'],
  shiftUp: ['KeyE'], shiftDown: ['KeyQ'], clutch: ['KeyX'], camera: ['KeyC'], lookBack: ['KeyB'], horn: ['KeyH'], reset: ['KeyR'], map: ['KeyM', 'Tab'], pause: ['Escape', 'KeyP'], photo: ['KeyF'], radio: ['KeyT'], lights: ['KeyL'], interact: ['Enter', 'KeyG'], crashBreak: ['KeyV'],
  uiUp: ['ArrowUp', 'KeyW'], uiDown: ['ArrowDown', 'KeyS'], uiLeft: ['ArrowLeft', 'KeyA'], uiRight: ['ArrowRight', 'KeyD'], uiOk: ['Enter', 'Space'], uiBack: ['Escape', 'Backspace'], uiTabL: ['KeyQ'], uiTabR: ['KeyE'], uiAlt: ['KeyX'],
};
// Standard mapping: 0 A, 1 B, 2 X, 3 Y, 4 LB, 5 RB, 6 LT, 7 RT, 8 View, 9 Menu, 10 LS, 11 RS, 12-15 dpad U D L R
export const DEFAULT_PAD: Partial<Record<Action, number>> = {
  throttle: 7, brake: 6, handbrake: 0, nitro: 2, shiftUp: 5, shiftDown: 4, clutch: -1, camera: 3, lookBack: 11, horn: 10, reset: 12, map: 8, pause: 9, photo: 13, radio: 15, lights: 14, interact: 1,
  uiUp: 12, uiDown: 13, uiLeft: 14, uiRight: 15, uiOk: 0, uiBack: 1, uiTabL: 4, uiTabR: 5, uiAlt: 2,
};
export interface DriveAxes { steer: number; throttle: number; brake: number; handbrake: number; clutch: number; nitro: boolean; analog: boolean } // steer -1 left .. +1 right

export class InputSystem {
  device: 'keyboard' | 'gamepad' | 'touch' = 'keyboard';
  readonly drive: DriveAxes = { steer: 0, throttle: 0, brake: 0, handbrake: 0, clutch: 0, nitro: false, analog: false };
  readonly look = { x: 0, y: 0 };
  /** 'drive' = driving axes live; 'ui' = a menu owns the keyboard; 'none' = everything ignored (cut-scenes). */
  context: 'drive' | 'ui' | 'none' = 'drive';
  /** Written by the touch controls overlay (ui/touch). */
  readonly touch: DriveAxes & { active: boolean } = { steer: 0, throttle: 0, brake: 0, handbrake: 0, clutch: 0, nitro: false, analog: true, active: false };
  /** Autopilot / tests can drive the car by setting this. */
  override: Partial<DriveAxes> | null = null;
  private keys = new Set<string>(); private edges = new Set<string>(); private padNow: boolean[] = []; private padPrev: boolean[] = []; private padEdge: boolean[] = [];
  private virt = new Set<Action>(); private settings: Settings; private repeat = new Map<Action, number>(); private stickUi = { x: 0, y: 0 };
  private listeners: ((a: 'device', v: string) => void)[] = [];
  constructor(settings: Settings, target: Window | null = globalThis.window ?? null) {
    this.settings = settings; if (!target) return;
    target.addEventListener('keydown', (e) => {
      const t = e.target as HTMLElement | null; if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && (t as HTMLInputElement).type !== 'range') return;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab', 'Backspace'].includes(e.code) || (e.code === 'KeyS' && (e.ctrlKey || e.metaKey))) e.preventDefault();
      if (!e.repeat) { this.keys.add(e.code); this.edges.add(e.code); this.setDevice('keyboard'); }
    });
    target.addEventListener('keyup', (e) => { this.keys.delete(e.code); });
    target.addEventListener('blur', () => { this.keys.clear(); this.edges.clear(); this.virt.clear(); this.repeat.clear(); });
  }
  onDevice(f: (a: 'device', v: string) => void): void { this.listeners.push(f); }
  private setDevice(d: InputSystem['device']): void { if (d === this.device) return; this.device = d; for (const f of this.listeners) f('device', d); }
  bindings(a: Action): string[] { return this.settings.v.keys[a] ?? DEFAULT_KEYS[a]; }
  padButton(a: Action): number { return this.settings.v.pad[a] ?? DEFAULT_PAD[a] ?? -1; }
  /** Fire an action from the UI/touch layer; lasts one frame. */
  tap(a: Action): void { this.virt.add(a); }
  held(a: Action): boolean { for (const k of this.bindings(a)) if (this.keys.has(k)) return true; const b = this.padButton(a); return b >= 0 && !!this.padNow[b]; }
  /** True only on the frame the action went down. UI actions auto-repeat while held. */
  pressed(a: Action): boolean {
    if (this.virt.has(a)) return true;
    const ui = a.startsWith('ui'); if (ui ? this.context !== 'ui' : this.context === 'none') return false;
    if (!ui && this.context === 'ui' && a !== 'pause' && a !== 'map' && a !== 'photo') return false;
    for (const k of this.bindings(a)) if (this.edges.has(k)) return true;
    const b = this.padButton(a); if (b >= 0 && this.padEdge[b]) return true;
    return this.repeatHit.has(a);
  }
  private repeatHit = new Set<Action>();
  rumble(low: number, high: number, ms: number): void {
    if (!this.settings.v.vibration || this.device !== 'gamepad') return;
    const p = navigator.getGamepads?.().find((g) => g?.connected) as any; p?.vibrationActuator?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: clamp(low, 0, 1), weakMagnitude: clamp(high, 0, 1) }).catch?.(() => {});
  }
  /** Call once per frame before anything reads input. */
  update(real: number): void {
    const s = this.settings.v, d = this.drive; let gx = 0, gt = 0, gb = 0; this.padEdge.length = 0; this.look.x = this.look.y = 0;
    const pad = navigator.getGamepads ? [...navigator.getGamepads()].find((g) => g?.connected && g.mapping === 'standard') : null;
    if (pad) {
      for (let i = 0; i < pad.buttons.length; i++) { const v = pad.buttons[i]!.pressed || pad.buttons[i]!.value > 0.35; this.padEdge[i] = v && !this.padPrev[i]; this.padNow[i] = v; this.padPrev[i] = v; if (this.padEdge[i]) this.setDevice('gamepad'); }
      const dz = s.steerDeadzone, x = pad.axes[0] ?? 0; const m = Math.abs(x); gx = m < dz ? 0 : Math.sign(x) * Math.pow((m - dz) / (1 - dz), 1.35); if (m > 0.3) this.setDevice('gamepad');
      gt = pad.buttons[this.padButton('throttle')]?.value ?? 0; gb = pad.buttons[this.padButton('brake')]?.value ?? 0;
      const lx = pad.axes[2] ?? 0, ly = pad.axes[3] ?? 0; this.look.x = Math.abs(lx) > 0.15 ? lx : 0; this.look.y = Math.abs(ly) > 0.15 ? ly : 0;
      this.stickUi.x = Math.abs(x) > 0.6 ? Math.sign(x) : 0; this.stickUi.y = Math.abs(pad.axes[1] ?? 0) > 0.6 ? Math.sign(pad.axes[1]!) : 0;
    } else { this.padNow.length = 0; this.padPrev.length = 0; this.stickUi.x = this.stickUi.y = 0; }
    if (this.context !== 'drive') { d.steer = d.throttle = d.handbrake = d.clutch = 0; d.brake = 0; d.nitro = false; }
    else if (this.device === 'gamepad' && !this.touch.active) { d.steer = gx; d.throttle = gt; d.brake = gb; d.handbrake = this.held('handbrake') ? 1 : 0; d.clutch = this.held('clutch') ? 1 : 0; d.nitro = this.held('nitro'); d.analog = true; }
    else if (this.touch.active) { Object.assign(d, { steer: this.touch.steer, throttle: this.touch.throttle, brake: this.touch.brake, handbrake: this.touch.handbrake, clutch: 0, nitro: this.touch.nitro, analog: true }); this.setDevice('touch'); }
    else { d.steer = (this.held('right') ? 1 : 0) - (this.held('left') ? 1 : 0); d.throttle = this.held('throttle') ? 1 : 0; d.brake = this.held('brake') ? 1 : 0; d.handbrake = this.held('handbrake') ? 1 : 0; d.clutch = this.held('clutch') ? 1 : 0; d.nitro = this.held('nitro'); d.analog = false; }
    if (this.override && this.context !== 'none') Object.assign(d, this.override);
    // menu auto-repeat (keyboard hold, dpad, stick)
    this.repeatHit.clear();
    if (this.context === 'ui') for (const a of ['uiUp', 'uiDown', 'uiLeft', 'uiRight'] as Action[]) {
      const st = (a === 'uiUp' && this.stickUi.y < 0) || (a === 'uiDown' && this.stickUi.y > 0) || (a === 'uiLeft' && this.stickUi.x < 0) || (a === 'uiRight' && this.stickUi.x > 0);
      if (st || this.held(a)) { const t = this.repeat.get(a); if (t === undefined) { this.repeat.set(a, -0.38); if (st) this.repeatHit.add(a); } else { const n = t + real; if (n >= 0.09) { this.repeatHit.add(a); this.repeat.set(a, 0); } else this.repeat.set(a, n); } } else this.repeat.delete(a);
    }
  }
  /** Call at the very end of the frame. */
  endFrame(): void { this.edges.clear(); this.virt.clear(); }
}
