// Drivable surface table. Physics, audio, particles and skid marks all key off these ids.
export const SURFACE = { asphalt: 0, asphaltWorn: 1, concrete: 2, cobble: 3, sidewalk: 4, metal: 5, wood: 6, grass: 7, dirt: 8, gravel: 9, sand: 10, mud: 11, water: 12, rumble: 13, rock: 14, paint: 15 } as const;
export type SurfaceName = keyof typeof SURFACE;
export type SurfaceId = (typeof SURFACE)[SurfaceName];
export interface SurfaceProps {
  name: SurfaceName;
  grip: number;      // multiplier on tyre peak friction, dry
  gripWet: number;   // multiplier when fully wet
  rolling: number;   // extra rolling resistance coefficient
  bump: number;      // height noise amplitude in metres (felt through suspension + rumble)
  bumpFreq: number;  // noise cycles per metre
  falloff: number;   // 0 = tyre keeps its peaky slip curve, 1 = loose surface (flat curve past the peak, digs in)
  fx: 'smoke' | 'dust' | 'grass' | 'sand' | 'splash' | 'none';
  dust: number;      // hex colour for dust/dirt particles
  skid: boolean;     // rubber marks possible
  sound: 'asphalt' | 'concrete' | 'cobble' | 'metal' | 'wood' | 'grass' | 'gravel' | 'sand' | 'water' | 'rumble';
}
const S = (name: SurfaceName, grip: number, gripWet: number, rolling: number, bump: number, bumpFreq: number, falloff: number, fx: SurfaceProps['fx'], dust: number, skid: boolean, sound: SurfaceProps['sound']): SurfaceProps => ({ name, grip, gripWet, rolling, bump, bumpFreq, falloff, fx, dust, skid, sound });
export const SURFACES: readonly SurfaceProps[] = [
  S('asphalt', 1.0, 0.74, 0.0, 0.0008, 0.9, 0.0, 'smoke', 0x8a8a8a, true, 'asphalt'),
  S('asphaltWorn', 0.97, 0.7, 0.002, 0.003, 0.7, 0.0, 'smoke', 0x8a8780, true, 'asphalt'),
  S('concrete', 0.98, 0.72, 0.001, 0.0015, 0.4, 0.0, 'smoke', 0x9a9890, true, 'concrete'),
  S('cobble', 0.9, 0.6, 0.006, 0.007, 2.2, 0.1, 'smoke', 0x8a8378, true, 'cobble'),
  S('sidewalk', 0.95, 0.68, 0.003, 0.002, 0.7, 0.05, 'smoke', 0x9a968e, true, 'concrete'),
  S('metal', 0.82, 0.48, 0.001, 0.002, 3.0, 0.1, 'smoke', 0x909090, true, 'metal'),
  S('wood', 0.88, 0.55, 0.003, 0.004, 3.5, 0.1, 'smoke', 0x8a7a66, true, 'wood'),
  S('grass', 0.58, 0.42, 0.045, 0.018, 0.5, 0.75, 'grass', 0x5b5a34, false, 'grass'),
  S('dirt', 0.68, 0.46, 0.03, 0.016, 0.45, 0.8, 'dust', 0x7a6248, false, 'gravel'),
  S('gravel', 0.62, 0.52, 0.045, 0.012, 1.4, 0.85, 'dust', 0x8d8577, false, 'gravel'),
  S('sand', 0.5, 0.55, 0.09, 0.02, 0.3, 0.95, 'sand', 0xc9b58a, false, 'sand'),
  S('mud', 0.42, 0.34, 0.08, 0.02, 0.4, 0.95, 'dust', 0x4f3f2e, false, 'grass'),
  S('water', 0.45, 0.45, 0.16, 0.01, 0.5, 0.8, 'splash', 0xaac4d0, false, 'water'),
  S('rumble', 0.94, 0.62, 0.004, 0.012, 1.6, 0.05, 'smoke', 0xb04038, true, 'rumble'),
  S('rock', 0.8, 0.6, 0.02, 0.03, 0.6, 0.3, 'dust', 0x77716a, false, 'gravel'),
  S('paint', 0.93, 0.5, 0.0, 0.0006, 0.9, 0.05, 'smoke', 0xd0d0d0, true, 'asphalt'),
];
