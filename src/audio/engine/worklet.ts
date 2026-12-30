// Audio thread side of an engine voice: a thin shell around EngineSynth. Loaded by voice.ts, never imported directly.
import { EngineSynth } from './synth.ts';
import { INPUTS, type EngineInput, type Gauges, type ToWorklet, type WorkletOptions } from './model.ts';

/* AudioWorkletGlobalScope is not part of TypeScript's DOM library. */
declare const sampleRate: number;
declare class AudioWorkletProcessor { readonly port: MessagePort; constructor(options?: unknown) }
declare function registerProcessor(name: string, processor: unknown): void;

class EngineProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors(): unknown[] { return INPUTS.map(([name, defaultValue]) => ({ name, defaultValue, automationRate: 'k-rate' })); }
  private syn: EngineSynth; private spare = new Float32Array(128); private alive = true; private gauges = false; private tick = 0; private woken = 0;

  constructor(options: { processorOptions: WorkletOptions }) {
    super(); const o = options.processorOptions; this.syn = new EngineSynth(sampleRate, o.model, o); this.syn.autoPops = o.autoPops;
    this.port.onmessage = (e: MessageEvent<ToWorklet>) => this.receive(e.data);
  }

  private receive(m: ToWorklet): void {
    const s = this.syn; this.woken = 40; // blocks to run even if the synth calls itself silent, so that a message always takes effect
    switch (m.t) {
      case 'model': s.setModel(m.m); break;
      case 'start': s.start(); break; case 'stop': s.stop(); break; case 'run': s.run(); break;
      case 'bang': s.bang(m.v); break; case 'blowoff': s.blowoff(m.v); break;
      case 'autoPops': s.autoPops = m.v; break; case 'chaos': s.chaos = m.v; break; case 'trim': s.trim[m.k] = m.v; break;
      case 'gauges': this.gauges = m.v; break; case 'dispose': this.alive = false; break;
    }
  }

  process(_in: Float32Array[][], out: Float32Array[][], p: Record<keyof EngineInput, Float32Array>): boolean {
    const o = out[0]!, L = o[0]!; if (!L) return this.alive; if (this.spare.length < L.length) this.spare = new Float32Array(L.length);
    const s = this.syn, i = s.in; // written out: a loop over names would create garbage on the audio thread
    i.rpm = p.rpm[0]!; i.throttle = p.throttle[0]!; i.load = p.load[0]!; i.boost = p.boost[0]!; i.speed = p.speed[0]!; i.gear = p.gear[0]!; i.shifting = p.shifting[0]!; i.clutch = p.clutch[0]!; i.limiter = p.limiter[0]!;
    i.nitro = p.nitro[0]!; i.damage = p.damage[0]!; i.interior = p.interior[0]!; i.gain = p.gain[0]!; i.doppler = p.doppler[0]!; i.distance = p.distance[0]!; i.side = p.side[0]!; i.facing = p.facing[0]!;
    if (this.woken > 0) this.woken--; else if (s.silent) return this.alive; // the browser hands out zeroed buffers
    s.process(L, o[1] ?? this.spare, L.length);
    if (this.gauges && ++this.tick >= 18) { this.tick = 0; this.port.postMessage({ rpm: s.rpm, shaft: s.shaft, level: s.level, phase: s.phase, bangs: s.bangs } satisfies Gauges); } // lab only
    return this.alive;
  }
}
registerProcessor('metalrim-engine', EngineProcessor);
