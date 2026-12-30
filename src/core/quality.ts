// Graphics presets + hardware detection. Every system reads game.quality.p (the active preset, user overrides applied).
import type { PresetName, QualityPreset } from './contracts/game.ts';

const P = (o: Partial<QualityPreset> & { name: PresetName }, base?: QualityPreset): QualityPreset => ({ ...(base as QualityPreset), ...o });

// LOW is tuned for the reference laptop: i3-1005G1 + Intel UHD, 1366x768, 60 fps target with dynamic resolution.
export const LOW: QualityPreset = {
  name: 'low', scaleMin: 0.55, scaleMax: 1, dprMax: 1, msaa: 0, fxaa: true,
  shadowNear: 1024, shadowFar: 1024, shadowTaps: 1, shadowFarEvery: 40, texSize: 512, aniso: 4,
  viewDist: 2600, lod0: 200, lod1: 640, detail: 0, propDist: 150, foliage: 0.5, grass: false,
  traffic: 22, parked: 40, pedestrians: 0, particles: 0.5, softParticles: false, debris: 24, skids: 600,
  probe: 0, probeFaces: 0, ssr: false, ao: false, dof: false, godrays: false, motionBlur: 1, bloomMips: 4, lensFx: false, grain: false,
  interiors: false, parallax: false, volumetrics: false, clouds: 0, rain: 0.5, carLod: 0,
};
export const MEDIUM = P({
  name: 'medium', scaleMin: 0.65, scaleMax: 1, dprMax: 1, shadowNear: 1536, shadowFar: 1536, shadowTaps: 4, shadowFarEvery: 24, aniso: 8,
  viewDist: 3600, lod0: 260, lod1: 900, detail: 1, propDist: 220, foliage: 0.8, traffic: 32, parked: 70, pedestrians: 16, particles: 0.8, debris: 48, skids: 1200,
  probe: 64, probeFaces: 1, bloomMips: 5, lensFx: true, grain: true, interiors: true, clouds: 1, rain: 0.8,
}, LOW);
export const HIGH = P({
  name: 'high', scaleMin: 0.8, scaleMax: 1, dprMax: 1.5, msaa: 4, shadowNear: 2048, shadowFar: 2048, shadowTaps: 8, shadowFarEvery: 8, texSize: 1024, aniso: 16,
  viewDist: 5200, lod0: 360, lod1: 1400, detail: 2, propDist: 340, foliage: 1, grass: true, traffic: 46, parked: 120, pedestrians: 40, particles: 1, softParticles: true, debris: 90, skids: 2400,
  probe: 128, probeFaces: 2, ssr: true, ao: true, motionBlur: 2, bloomMips: 6, parallax: true, volumetrics: true, godrays: true, clouds: 1, rain: 1,
}, MEDIUM);
export const ULTRA = P({
  name: 'ultra', scaleMin: 1, scaleMax: 1, dprMax: 2, shadowNear: 4096, shadowFar: 4096, shadowFarEvery: 2,
  viewDist: 8000, lod0: 520, lod1: 2200, detail: 3, propDist: 520, foliage: 1.4, traffic: 64, parked: 200, pedestrians: 70, particles: 1.5, debris: 160, skids: 4000,
  probe: 256, probeFaces: 6, dof: true, clouds: 2, rain: 1.4,
}, HIGH);
// Natural colour grade, higher shadow detail and a single device pixel per CSS pixel.
export const REALISTIC = P({
  name:'realistic', dprMax:1, scaleMin:.72, msaa:0, fxaa:true, shadowFarEvery:5,
  lod0:380, propDist:380, grain:false, lensFx:false, motionBlur:1,
}, HIGH);
export const PRESETS: Record<PresetName, QualityPreset> = { low: LOW, medium: MEDIUM, high: HIGH, ultra: ULTRA, realistic: REALISTIC };

export function detectPreset(gpu: string, mobile = false): PresetName {
  const g = gpu.toLowerCase();
  if (mobile) return 'low';
  if (/rtx (3[6-9]|4|5|6)\d|rx (6[7-9]|7[6-9]|9)\d|radeon pro w|apple m\d (max|ultra)|arc b[5-9]/.test(g)) return 'ultra';
  if (/rtx|gtx 1(0[6-8]|6)|rx (5[6-9]|6|7)\d|radeon rx|arc a[5-7]|apple m[2-9]|apple m1 pro/.test(g)) return 'high';
  if (/gtx|geforce|arc|iris\(?r?\)? xe|radeon (6|7|8)\d0m|apple|quadro|rtx a/.test(g)) return 'medium';
  return 'low'; // Intel HD/UHD, Vega iGPU, Mali, Adreno, SwiftShader, unknown
}

export class Quality {
  p: QualityPreset; name: PresetName; overrides: Partial<QualityPreset> = {};
  private subs: ((p: QualityPreset) => void)[] = [];
  constructor(name: PresetName = 'low', overrides: Partial<QualityPreset> = {}) { this.name = name; this.overrides = overrides; this.p = { ...PRESETS[name], ...overrides }; }
  set(name: PresetName, overrides: Partial<QualityPreset> = {}): void { this.name = name; this.overrides = overrides; Object.assign(this.p, PRESETS[name], overrides, { name }); for (const f of this.subs) f(this.p); }
  override(o: Partial<QualityPreset>): void { this.set(this.name, { ...this.overrides, ...o }); }
  onChange(f: (p: QualityPreset) => void): () => void { this.subs.push(f); return () => { this.subs = this.subs.filter((x) => x !== f); }; }
}
