// Stock configuration of a car. Everything the garage can change starts here.
import type { CarConfig, CarSpec } from '../core/contracts/vehicle.ts';
export function defaultConfig(spec: Pick<CarSpec, 'id' | 'paint'> & Partial<CarSpec>): CarConfig {
  const c = spec.paint ?? '#b01020';
  return {
    carId: spec.id,
    paint: { color: c, color2: c, finish: 'metallic', flake: 0.5, coat: 1, secondary: '#15171a', secondaryFinish: 'gloss' },
    wheels: { rim: 'stock', rimColor: '#c8ccd0', rimFinish: 'metallic', lipColor: '#d8dce0', diaF: 18, diaR: 18, widthF: 1, widthR: 1, tyre: 'street', lettering: 'none', caliper: '#c81e1e', bolts: '#8a8f96' },
    stance: { rideF: 0, rideR: 0, camberF: -0.012, camberR: -0.015, offsetF: 0, offsetR: 0, rake: 0 },
    kit: { front: 'stock', skirts: 'stock', rear: 'stock', wing: 'stock', hood: 'stock', roof: 'stock', fenders: 'stock', canards: 'stock', exhaust: 'stock', mirrors: 'stock' },
    glass: { tint: 0.35, color: '#0b0e12' }, lights: { head: 'white', tailSmoke: 0, under: null, underMode: 'solid' }, livery: [], plate: { text: 'RIM 001', style: 'default' },
    fx: { smoke: 'white', nitro: 'blue', flames: false }, horn: 'default',
    perf: { engine: 0, intake: 0, exhaust: 0, turbo: 0, gearbox: 0, clutch: 0, tyres: 0, brakes: 0, suspension: 0, weight: 0, nitro: 0, diff: 0, swap: null },
    tune: { final: 0, spread: 0, diffAccel: 0, diffDecel: 0, arbF: 0, arbR: 0, springF: 0, springR: 0, damp: 0, brakeBias: 0, aeroF: 0, aeroR: 0, lock: 0, pressure: 0 },
  };
}
