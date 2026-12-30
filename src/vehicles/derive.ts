// CarSpec + CarConfig + model sidecar -> the numbers the simulation runs on.
import type { CarSidecar } from '../core/contracts/systems.ts';
import type { CarConfig, CarSpec, EngineSpec, VehicleParams } from '../core/contracts/vehicle.ts';
import { ALL_CARS } from './specs.ts';
import { SWAPS } from '../gameplay/catalogue.ts';
import { FAMILY } from '../audio/engine/reference-specs.ts';

const TYRE = { street: 1, sport: 1.06, semi: 1.14, drift: 0.93, offroad: 0.9 } as const;
export const isOffroad = (c: CarConfig): boolean => c.wheels.tyre === 'offroad';
/** Peak power in kW of a torque curve. */
export function peakPower(e: EngineSpec): number { let p = 0; for (const [rpm, nm] of e.curve) p = Math.max(p, (nm * rpm * Math.PI) / 30000); return p; }
export function derive(spec: CarSpec, cfg: CarConfig, side?: CarSidecar | null): VehicleParams {
  const p = cfg.perf, t = cfg.tune, swap = p.swap ? SWAPS[p.swap] : undefined;
  let engine = spec.engine;
  if (swap) { const f = FAMILY[swap.type], k = (swap.litres / f.litres) * 1.25; engine = { ...f, litres: swap.litres, curve: f.curve.map(([r, n]) => [r, n * k]), brakeNm: f.brakeNm * k, sound: { ...f.sound, loud: 0.85, raw: 0.7 } }; }
  const gain = 1 + 0.055 * p.engine + 0.025 * p.intake + 0.03 * p.exhaust + 0.075 * p.turbo, top = 1 + 0.02 * p.engine + 0.01 * p.intake, late = 1 + 0.03 * p.turbo;
  engine = { ...engine, redline: engine.redline * top, limiter: engine.limiter * top, inertia: engine.inertia * (1 - 0.1 * p.clutch), curve: engine.curve.map(([r, n], i) => [i ? r * top : r, n * (i === 0 ? 1 + (gain - 1) * 0.4 : i === 4 ? gain * (1 + 0.012 * (p.intake + p.exhaust)) : gain)]),
    boost: engine.boost ? { ...engine.boost, bar: engine.boost.bar * (1 + 0.2 * p.turbo), spool: engine.boost.spool * late, lag: engine.boost.lag * (1 + 0.06 * p.turbo - 0.05 * p.intake) } : p.turbo && engine.type !== 'EV' ? { kind: 'turbo', bar: 0.4 + 0.25 * p.turbo, spool: engine.redline * 0.45, lag: 0.35, share: 0.12 + 0.08 * p.turbo } : undefined };
  const mass = spec.mass * (1 - 0.045 * p.weight), mu = spec.tyre.mu * TYRE[cfg.wheels.tyre] * (1 + 0.045 * p.tyres), n = spec.gearbox.ratios.length;
  const mid = spec.gearbox.ratios[Math.floor(n / 2)] ?? 1, spread = 1 + t.spread * 0.12 - 0.02 * p.gearbox;
  const w = side?.wheels, rF = side?.wheel.radiusF ?? spec.tyre.radiusF, rR = side?.wheel.radiusR ?? spec.tyre.radiusR, st = cfg.stance;
  const zf = w ? w[0]![2]! : spec.wheelbase / 2, xf = (w ? w[0]![0]! : spec.trackF / 2) + st.offsetF, xr = (w ? w[2]![0]! : spec.trackR / 2) + st.offsetR, hb = side?.box;
  const lvl = p.suspension, power = peakPower(engine);
  const params: VehicleParams = {
    id: spec.id, name: spec.name, maker: spec.maker, year: spec.year, drive: spec.drive, layout: spec.layout, mass, weightF: spec.weightF, cgHeight: spec.cgHeight + (st.rideF + st.rideR) / 2, wheelbase: zf * 2, trackF: xf * 2, trackR: xr * 2,
    tyre: { radiusF: rF, radiusR: rR, widthF: spec.tyre.widthF * cfg.wheels.widthF, widthR: spec.tyre.widthR * cfg.wheels.widthR, mu: mu * (1 - 0.02 * t.pressure) },
    brakes: { torque: spec.brakes.torque * (rR / spec.tyre.radiusR) * (1 + 0.08 * p.brakes), bias: Math.min(0.85, Math.max(0.45, spec.brakes.bias + t.brakeBias * 0.1)) },
    aero: { cdA: spec.aero.cdA * (1 + 0.04 * (t.aeroF + t.aeroR)), clAF: spec.aero.clAF * (1 + 0.5 * t.aeroF) + (cfg.kit.front !== 'stock' ? 0.12 : 0), clAR: spec.aero.clAR * (1 + 0.5 * t.aeroR) + (cfg.kit.wing !== 'stock' ? 0.3 : 0) },
    steer: { lock: spec.steer.lock * (1 + 0.2 * t.lock), ratio: spec.steer.ratio },
    susp: { freqF: spec.susp.freqF * (1 + 0.07 * lvl + 0.2 * t.springF), freqR: spec.susp.freqR * (1 + 0.07 * lvl + 0.2 * t.springR), damp: spec.susp.damp * (1 + 0.08 * lvl + 0.25 * t.damp), arbF: spec.susp.arbF * (1 + 0.1 * lvl + 0.6 * t.arbF), arbR: spec.susp.arbR * (1 + 0.1 * lvl + 0.6 * t.arbR), travel: Math.max(0.05, spec.susp.travel + (st.rideF + st.rideR) * 0.4) },
    diff: { kind: p.diff >= 4 ? 'locked' : spec.diff.kind, accel: Math.min(1, spec.diff.accel + 0.12 * p.diff + 0.25 * t.diffAccel), decel: Math.min(1, spec.diff.decel + 0.1 * p.diff + 0.25 * t.diffDecel), centre: spec.diff.centre },
    engine, gearbox: { ...spec.gearbox, final: spec.gearbox.final * (1 + 0.15 * t.final), ratios: spec.gearbox.ratios.map((r) => mid * Math.pow(r / mid, spread)), shift: spec.gearbox.shift * (1 - 0.17 * p.gearbox) },
    halfExtents: hb ? [hb.half[0]!, hb.half[1]!, hb.half[2]!] : [0.88, 0.55, spec.wheelbase / 2 + 0.85], boxCentre: hb ? [hb.centre[0]!, hb.centre[1]!, hb.centre[2]!] : [0, 0.72, 0],
    wheelPos: [[xf, rF, zf], [-xf, rF, zf], [xr, rR, -zf], [-xr, rR, -zf]],
    nitro: { capacity: 2.6 + 0.5 * p.nitro, force: mass * (2.8 + 0.35 * p.nitro), regen: 0.028 + 0.006 * p.nitro }, pi: 0,
  };
  params.pi = performanceIndex(params, power); return params;
}
/** 100..999: power to weight, grip, downforce and drag folded into one number. */
export function performanceIndex(p: VehicleParams, kw = peakPower(p.engine)): number {
  const pw = (kw * 1000) / p.mass, grip = p.tyre.mu * Math.min(1.12, Math.pow((p.tyre.widthF + p.tyre.widthR) / 0.45, 0.12)), top = Math.cbrt((2 * kw * 850) / (1.2 * Math.max(0.3, p.aero.cdA)));
  const s = 0.38 * Math.sqrt(pw / 130) + 0.36 * Math.pow(grip / 1.05, 1.6) + 0.18 * (top / 60) + 0.05 * (p.aero.clAF + p.aero.clAR) + (p.drive === 'AWD' ? 0.03 : 0);
  return Math.round(Math.max(100, Math.min(999, 100 + (s - 0.7) * 620)));
}
export const specOf = (id: string): CarSpec => ALL_CARS[id] ?? ALL_CARS['kaido-gt34']!;
