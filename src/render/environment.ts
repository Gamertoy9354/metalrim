// Sun, sky, clouds, fog, day cycle and weather. Writes the shared light values every frame.
import { BackSide, Color, Mesh, ShaderMaterial, SphereGeometry } from 'three';
import type { Game, GameSystem } from '../core/contracts/game.ts';
import { loadTexture } from './textures.ts';
import { G } from './globals.ts';
import { patch } from './patch.ts';
import type { RenderPipeline } from './pipeline.ts';

// hour, sun rgb, sky rgb, ground rgb, zenith rgb, fog rgb, fog sun rgb, exposure, night, bloom
const KEYS: readonly (readonly number[])[] = [
  [0,     0.075, 0.095, 0.15,   0.055, 0.07, 0.12,   0.05, 0.042, 0.04,   0.006, 0.010, 0.024,  0.040, 0.044, 0.066,  0, 0, 0,              1.5, 1, 0.24],
  [5.2,   0.05, 0.06, 0.1,      0.07, 0.09, 0.15,    0.05, 0.045, 0.045,  0.012, 0.022, 0.055,  0.09, 0.075, 0.10,    0.05, 0.02, 0.01,     1.5, 0.9, 0.22],
  [6.4,   1.1, 0.5, 0.2,        0.32, 0.36, 0.52,    0.16, 0.13, 0.12,    0.07, 0.14, 0.32,     0.62, 0.42, 0.36,     0.9, 0.42, 0.15,      1.15, 0.25, 0.18],
  [8.5,   3.0, 2.45, 1.8,       0.75, 0.88, 1.12,    0.34, 0.30, 0.26,    0.15, 0.30, 0.62,     0.62, 0.70, 0.82,     0.55, 0.40, 0.22,     1, 0, 0.12],
  [12.7,  3.7, 3.35, 2.9,       0.90, 1.06, 1.34,    0.44, 0.40, 0.34,    0.13, 0.29, 0.66,     0.56, 0.70, 0.90,     0.30, 0.25, 0.16,     0.95, 0, 0.10],
  [16.5,  3.4, 2.75, 2.0,       0.80, 0.92, 1.16,    0.40, 0.35, 0.29,    0.14, 0.29, 0.62,     0.62, 0.69, 0.82,     0.55, 0.38, 0.19,     1, 0, 0.12],
  [18.7,  2.4, 1.15, 0.42,      0.50, 0.50, 0.66,    0.26, 0.20, 0.16,    0.11, 0.19, 0.42,     0.74, 0.50, 0.40,     1.35, 0.62, 0.20,     1.05, 0.1, 0.18],
  [19.8,  0.3, 0.11, 0.05,      0.20, 0.20, 0.34,    0.10, 0.085, 0.09,   0.035, 0.06, 0.17,    0.36, 0.22, 0.25,     0.55, 0.22, 0.10,     1.3, 0.6, 0.22],
  [21,    0.05, 0.065, 0.11,    0.065, 0.075, 0.13,  0.05, 0.043, 0.045,  0.008, 0.013, 0.032,  0.055, 0.052, 0.075,  0.02, 0.01, 0.01,     1.5, 1, 0.24],
  [24,    0.075, 0.095, 0.15,   0.055, 0.07, 0.12,   0.05, 0.042, 0.04,   0.006, 0.010, 0.024,  0.040, 0.044, 0.066,  0, 0, 0,              1.5, 1, 0.24],
];
export type WeatherKind = 'clear' | 'cloudy' | 'overcast' | 'rain' | 'storm' | 'fog';
const WEATHER: Record<WeatherKind, { cover: number; sun: number; fog: number; rain: number; wind: number; grey: number }> = {
  clear: { cover: 0.3, sun: 1, fog: 1, rain: 0, wind: 0.3, grey: 0 }, cloudy: { cover: 0.55, sun: 0.85, fog: 1.3, rain: 0, wind: 0.45, grey: 0.2 }, overcast: { cover: 0.95, sun: 0.22, fog: 2, rain: 0, wind: 0.5, grey: 0.75 },
  rain: { cover: 1, sun: 0.1, fog: 3, rain: 0.65, wind: 0.6, grey: 0.9 }, storm: { cover: 1, sun: 0.05, fog: 4.2, rain: 1, wind: 1, grey: 1 }, fog: { cover: 0.8, sun: 0.3, fog: 11, rain: 0, wind: 0.15, grey: 0.7 } };
const FRAG = /* glsl */`
#include <common>
#include <mr_pars_fragment>
uniform sampler2D tNoise; uniform vec4 uCloud; // cover, brightness, grey, lightning
void main() {
	vec3 d = normalize(vMrPos - gCamPos); float up = max(d.y, 0.0), s = dot(d, gSunDir); vec3 hor = mrFogColor(d), c = mix(hor, gZenith, 1.0 - exp(-up * 3.2)); c = mix(c, vec3(dot(c, vec3(0.33))) * 0.9, uCloud.z * 0.8);
	float vis = 1.0 - uCloud.z; vec3 disc = gSunColor * (smoothstep(0.99988, 0.99996, s) * 26.0 + 0.38 * exp((s - 1.0) * 900.0) + 0.06 * exp((s - 1.0) * 55.0)) * smoothstep(-0.02, 0.015, d.y);
	if (gNight > 0.01 && d.y > 0.02) { vec2 q = d.xz / max(d.y + 0.12, 0.05) * 95.0, f = fract(q) - 0.5; float h = mrHash(floor(q)); c += step(0.972, h) * smoothstep(0.3, 0.0, length(f)) * gNight * smoothstep(0.03, 0.4, d.y) * (0.25 + 2.2 * pow(fract(h * 71.0), 6.0)) * vis * (0.8 + 0.2 * sin(gTime * 3.0 + h * 900.0)); }
	float mask = 0.0;
	if (d.y > 0.005) {
		vec2 p = d.xz / (d.y + 0.09), w = gWind.xy * gTime * 0.0011; vec4 n0 = texture2D(tNoise, p * 0.032 + w), n1 = texture2D(tNoise, p * 0.105 + w * 2.1), n2 = texture2D(tNoise, p * 0.36 + w * 3.0);
		float f = n0.r * 0.62 + n1.r * 0.27 + n2.r * 0.11, lo = 1.0 - uCloud.x * 0.72 - 0.06, m = smoothstep(lo * 0.72, lo * 0.72 + 0.2, f); mask = m * smoothstep(0.005, 0.12, d.y);
		vec4 nl = texture2D(tNoise, p * 0.032 + w + gSunDir.xz * 0.012); float lit = saturate((n0.r - nl.r) * 3.0 + 0.62), edge = 1.0 - smoothstep(0.1, 0.8, m);
		vec3 cl = gSkyColor * 0.36 * (0.75 + 0.25 * lit) + gSunColor * (0.055 + 0.2 * lit) * (1.0 - uCloud.z * 0.7) + gSunColor * edge * pow(saturate(s), 14.0) * 0.55; cl = mix(cl, vec3(dot(cl, vec3(0.33))) * 0.72, uCloud.z * 0.8); cl += vec3(0.5, 0.33, 0.2) * gNight * 0.05 * gFogColor.r * 8.0 + uCloud.w * vec3(2.2, 2.4, 3.0) * n0.r;
		c = mix(c, mix(cl, hor, exp(-d.y * 9.0)), mask * 0.93);
	}
	c += disc * (1.0 - mask * 0.94) * vis; gl_FragColor = vec4(c, 1.0);
}`;
export class Environment implements GameSystem {
  readonly name = 'environment'; hour = 17.2; /** Game hours per real minute. */ speed = 0.4; weather: WeatherKind = 'clear'; auto = true;
  private game!: Game; private pipe!: RenderPipeline; private k = new Float64Array(22); private cur = { ...WEATHER.clear }; private left = 240; private dome!: Mesh; private u = { tNoise: { value: null as any }, uCloud: { value: { x: 0.3, y: 1, z: 0, w: 0 } } }; private flash = 0; private nextFlash = 6; private lastHour = -1;
  init(game: Game): void {
    this.game = game; this.pipe = game.get<RenderPipeline>('render')!; const q = new URLSearchParams(location.search), h = q.get('hour'), w = (q.get('weather') ?? game.settings.v.weather) as WeatherKind, s = game.settings.v as any; if (h) { this.hour = Number(h); this.speed = 0; } else if (typeof s.hour === 'number' && s.hour >= 0) this.hour = s.hour; if (w && WEATHER[w]) { this.set(w); this.cur = { ...WEATHER[w] }; this.auto = false; G.wet.value = this.cur.rain > 0 ? 1 : 0; }
    this.u.tNoise.value = loadTexture(game.gl, 'assets/world/noise.webp', { srgb: false, wrap: 'repeat', compress: false, priority: 95 });
    const m = patch(new ShaderMaterial({ name: 'sky', side: BackSide, depthWrite: false, uniforms: this.u, vertexShader: '#include <common>\n#include <mr_pars_vertex>\nvoid main() { vMrPos = gCamPos + position * 100.0; gl_Position = projectionMatrix * viewMatrix * vec4(vMrPos, 1.0); gl_Position.z = MR_FAR_Z(gl_Position.w); }', fragmentShader: FRAG }), { fog: false });
    this.dome = new Mesh(new SphereGeometry(1, 24, 12), m); this.dome.frustumCulled = false; this.dome.renderOrder = 900; this.dome.name = 'sky'; game.scene.add(this.dome); this.apply();
  }
  set(kind: WeatherKind): void { if (kind === this.weather) return; this.weather = kind; this.left = 200 + Math.random() * 260; this.game?.events.emit('weather', { kind }); }
  update(dt: number): void {
    this.hour = (this.hour + (dt / 60) * this.speed) % 24; if (this.auto && (this.left -= dt) < 0) { const r = Math.random(); this.set(this.weather === 'clear' ? (r < 0.75 ? 'cloudy' : 'fog') : this.weather === 'cloudy' ? (r < 0.55 ? 'clear' : 'overcast') : this.weather === 'overcast' ? (r < 0.6 ? 'rain' : 'cloudy') : this.weather === 'rain' ? (r < 0.25 ? 'storm' : 'cloudy') : 'cloudy'); }
    const t = WEATHER[this.weather], a = Math.min(1, dt * 0.09); for (const k of Object.keys(t) as (keyof typeof t)[]) this.cur[k] += (t[k] - this.cur[k]) * a; const wet = this.cur.rain > 0.08 ? 1 : 0; G.wet.value += (wet - G.wet.value) * Math.min(1, dt * (wet ? 0.12 : 0.018));
    this.flash = Math.max(0, this.flash - dt * 5); if (this.weather === 'storm' && (this.nextFlash -= dt) < 0) { this.flash = 1; this.nextFlash = 5 + Math.random() * 14; (this.game.get('audio') as any)?.play?.('thunder', { delay: 0.6 + Math.random() * 2, gain: 0.9 }); }
    if (Math.floor(this.hour) !== this.lastHour) { this.lastHour = Math.floor(this.hour); this.game.events.emit('hour', { hour: this.lastHour }); } this.apply();
  }
  private apply(): void {
    if (this.pipe?.overridden) return; const h = this.hour, k = this.k, w = this.cur; let i = 0; while (KEYS[i + 1]![0]! < h) i++; const a = KEYS[i]!, b = KEYS[i + 1]!, f = (h - a[0]!) / (b[0]! - a[0]!); for (let j = 0; j < 22; j++) k[j] = a[j]! + (b[j]! - a[j]!) * f;
    const day = h > 6 && h < 20, t = day ? (h - 6) / 14 : ((h + 24 - 20) % 24) / 10, up = Math.sin(Math.PI * t) * (day ? 1.08 : 0.85), side = Math.PI * t; G.sunDir.value.set(Math.cos(side) * Math.cos(up), Math.max(0.035, Math.sin(up)), Math.sin(side) * Math.cos(up)).normalize();
    const c = (x: Color, o: number, g = w.grey, m = 1): void => { const r = k[o]!, e = k[o + 1]!, l = k[o + 2]!, y = r * 0.3 + e * 0.5 + l * 0.2; x.setRGB((r + (y - r) * g * 0.8) * m, (e + (y - e) * g * 0.8) * m, (l + (y - l) * g * 0.8) * m); };
    const swap = Math.min(1, Math.abs(h - 20) / 0.35, Math.abs(h - 6) / 0.25); c(G.sunColor.value, 1, w.grey, w.sun * swap); c(G.skyColor.value, 4, w.grey, 1 - w.grey * 0.25); c(G.groundColor.value, 7, w.grey, 1 - w.grey * 0.3); c(G.zenith.value, 10, w.grey, 1 + w.grey * 0.2); c(G.fogColor.value, 13, w.grey, 1 - w.grey * 0.3); c(G.fogSunColor.value, 16, w.grey, w.sun); const n = (G.night.value = Math.max(k[20]!, w.grey * 0.25 * (1 - k[20]!)));
    if (this.flash > 0) { G.skyColor.value.r += this.flash * 1.6; G.skyColor.value.g += this.flash * 1.8; G.skyColor.value.b += this.flash * 2.3; }
    G.rain.value = w.rain; G.wind.value.z = w.wind; G.wind.value.w = 0.3 + w.wind * 0.5; G.shadowStrength.value = Math.min(1, w.sun * 1.4); G.fogDensity.value = 0.00016 * w.fog; G.fogHaze.value = 0.00005 * w.fog; const S = G.skyColor.value, U = G.sunColor.value, city = (this.game.world as any)?.urban ?? 0.5;
    G.skyline.value.set((S.r * 0.17 + U.r * 0.035) * (1 - n) + 0.09 * n, (S.g * 0.16 + U.g * 0.032) * (1 - n) + 0.062 * n, (S.b * 0.15 + U.b * 0.03) * (1 - n) + 0.045 * n, 0.34 * city); const vd = this.game.quality.p.viewDist; G.fogEnd.value.set(vd * 0.82, vd);
    this.u.uCloud.value.x = w.cover; this.u.uCloud.value.z = w.grey; this.u.uCloud.value.w = this.flash; const l = this.pipe.look; l.exposure = k[19]!; l.bloom = k[21]!; l.adaptKey = 0.14 - 0.1 * k[20]!; l.bloomThreshold = 0.95 - 0.35 * k[20]!;
  }
}
