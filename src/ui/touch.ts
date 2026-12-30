import type { InputSystem } from '../core/input.ts';

type Pedal = 'left' | 'right' | 'throttle' | 'brake' | 'handbrake' | 'nitro';
export function touchControls(root: HTMLElement, input: InputSystem): () => void {
  const held = new Map<number, Pedal>();
  const sync = () => {
    const keys = new Set(held.values()), t = input.touch;
    t.active = held.size > 0;
    t.steer = Number(keys.has('right')) - Number(keys.has('left'));
    t.handbrake = Number(keys.has('handbrake'));
    t.throttle = Number(keys.has('throttle'));
    t.brake = Number(keys.has('brake'));
    t.nitro = keys.has('nitro');
    for (const b of root.querySelectorAll('button')) b.classList.toggle('held', keys.has(b.dataset.action as Pedal));
  };
  for (const [action, caption] of Object.entries({
    shiftDown:'−', shiftUp:'+', pause: 'Ⅱ', camera: 'View', reset: 'Reset', left: '◀', right: '▶', handbrake: 'Slide', nitro: 'Nitro', brake: 'Brake', throttle: 'Gas',
  })) {
    const b = document.createElement('button');
    b.dataset.action = action;
    b.textContent = caption;
    b.setAttribute('aria-label', action);
    if (action === 'shiftUp' || action === 'shiftDown' || action === 'pause' || action === 'camera' || action === 'reset') {
      b.onclick = () => input.tap(action);
    } else {
      b.onpointerdown = e => {
        e.preventDefault();
        b.setPointerCapture(e.pointerId);
        held.set(e.pointerId, action as Pedal);
        sync();
      };
      b.onlostpointercapture = b.onpointercancel = b.onpointerup = e => {
        if (held.delete(e.pointerId)) sync();
      };
    }
    root.append(b);
  }
  return () => { held.clear(); sync(); };
}
