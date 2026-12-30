// The last pass: HDR picture + bloom -> screen. Exposure, lens, tone mapping, grading, anti-aliasing, sharpening, speed blur, grain and dither in one shader.
//
// The whole grade (white balance, contrast, film curve, saturation, lift / gamma / gain, display gamma) is baked into a 32^3 table drawn as a strip. It is redrawn
// only when a number changes, costs two texture reads per pixel, and therefore any amount of grading is free.
//
// Two sets of controls:
//   Look    the lasting picture style. The environment owns it and moves it with hour and weather; photo mode may borrow it.
//   Accent  short-lived additions, cleared after every frame. Any system adds to it in update(): accent.blur += 0.5 * speed01; accent.flash = 1;
import { Color, NearestFilter, Vector2, Vector4, type Texture, type WebGLRenderer, type WebGLRenderTarget } from 'three';
import type { QualityPreset } from '../../core/contracts/game.ts';
import { hdrTarget, ScreenPass } from './screen.ts';
import type { BloomLook } from './bloom.ts';

export class Look implements BloomLook {
  /** Multiplies the scene before the film curve. 1 shows radiance 1 as bright white paper and 0.18 as middle grey. */
  exposure = 1;
  /** Slope of the film curve around middle grey (1 = natural), colour strength, extra strength for pale colours only. */
  contrast = 1; saturation = 1; vibrance = 0.12;
  /** White balance: -1 ice blue .. +1 candle light, -1 green .. +1 magenta. */
  temperature = 0; tint = 0;
  /** Classic colour wheels on the finished picture. lift tints the shadows (0 = neutral), gamma the middle, gain the highlights (1 = neutral). */
  readonly lift = new Color(0, 0.003, 0.008); readonly gamma = new Color(1, 1, 1); readonly gain = new Color(1.01, 1, 0.985);
  /** Glow: amount, radiance where it starts, width 0..1, horizontal streaks (presets with lens effects), dirt on the glass that catches it. */
  bloom = 0.16; bloomThreshold = 0.9; bloomScatter = 0.62; streaks = 0.08; dirt = 0.5;
  /** Darker corners 0..1, film grain 0..1, sharpening 0..1. */
  vignette = 0.28; grain = 0.22; sharpen = 0.45;
  /** Eye adaptation: strength 0..1, limit in stops, brightness of a well exposed picture (0.14 by day, about 0.03 at night). */
  adapt = 0.35; adaptLimit = 0.7; adaptKey = 0.14;
}

export class Accent {
  /** Radial speed blur 0..1, colour fringes towards the corners 0..1, extra vignette, stops of exposure, change of saturation / contrast / temperature, extra bloom and grain. */
  blur = 0; aberration = 0; vignette = 0; exposure = 0; saturation = 0; contrast = 0; temperature = 0; bloom = 0; grain = 0;
  /** Cover the picture with fadeColor (0..1). flash: the same with white, for impacts and lightning; it respects the reduced-flash setting. */
  fade = 0; flash = 0; readonly fadeColor = new Color(0, 0, 0);
  /** Where the speed blur flows out of (screen uv, y up), and an ellipse that stays sharp: centre, radii (the player's car). */
  readonly center = new Vector2(0.5, 0.56); readonly clear = new Vector4(0.5, 0.36, 0.17, 0.2);
  reset(): void { this.blur = this.aberration = this.vignette = this.exposure = this.saturation = this.contrast = this.temperature = this.bloom = this.grain = this.fade = this.flash = 0; this.fadeColor.setRGB(0, 0, 0); this.center.set(0.5, 0.56); this.clear.set(0.5, 0.36, 0.17, 0.2); }
}

/* ------------------------------------------------ colour table ------------------------------------------------ */
const N = 32, FINE = 200, WHITE = 64, STOPS = Math.log2(1 + FINE * WHITE);   // table axis s = log2(1 + FINE * x) / STOPS: fine steps in the shadows, 6 stops above white
const GRADE = /* glsl */`
uniform vec3 uWhite; uniform vec4 uCurve; uniform vec4 uTone; uniform vec3 uLift; uniform vec3 uGamma; uniform vec3 uGain;   // uCurve: a, a * d, b, c of the film curve
vec3 film(vec3 x) { x = min(x, vec3(uTone.w)); return pow(x, vec3(uCurve.x)) / (pow(x, vec3(uCurve.y)) * uCurve.z + uCurve.w); }
void main() {
	float px = vUv.x * ${(N * N).toFixed(1)}, slice = floor(px / ${N.toFixed(1)});
	vec3 s = vec3((px - slice * ${N.toFixed(1)} - 0.5) / ${(N - 1).toFixed(1)}, (vUv.y * ${N.toFixed(1)} - 0.5) / ${(N - 1).toFixed(1)}, slice / ${(N - 1).toFixed(1)});
	vec3 x = (exp2(s * ${STOPS.toFixed(7)}) - 1.0) * ${(1 / FINE).toFixed(7)} * uWhite;
	// A little cross-talk between the channels, like the layers of film: very bright saturated light drifts to white instead of clipping to a flat colour.
	x += (dot(x, vec3(0.24, 0.56, 0.20)) - x) * 0.07;
	vec3 c = film(max(x, vec3(1e-6)));
	float l = dot(c, vec3(0.2126, 0.7152, 0.0722)), hi = max(c.r, max(c.g, c.b)), chroma = (hi - min(c.r, min(c.g, c.b))) / max(hi, 1e-4);
	c = max(l + (c - l) * uTone.x * (1.0 + uTone.y * (1.0 - chroma)), 0.0);
	c = mix(c * 12.92, 1.055 * pow(max(c, vec3(1e-6)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
	c = pow(max(uGain * (c + uLift * (1.0 - c)), 0.0), uTone.z / uGamma);
	gl_FragColor = vec4(min(c, 1.0), 1.0);
}`;

/* ------------------------------------------------ eye adaptation ------------------------------------------------ */
const ADAPT = /* glsl */`
uniform sampler2D tScene; uniform sampler2D tLast; uniform vec4 uRect; uniform vec4 uMeter; uniform vec4 uRate;   // uMeter: exposure, log2 key, strength, limit. uRate: brighter, darker, jitter
void main() {
	float s = 0.0, w = 0.0;
	for (int y = 0; y < 8; y++) for (int x = 0; x < 12; x++) {
		vec2 p = (vec2(float(x), float(y)) + uRate.zw) / vec2(12.0, 8.0), o = (p - vec2(0.5, 0.42)) * vec2(2.2, 2.8); float k = exp(-dot(o, o));
		vec3 c = textureLod(tScene, min(p * uRect.xy, uRect.zw), 0.0).rgb; s += log2(clamp(dot(c, vec3(0.2126, 0.7152, 0.0722)) * uMeter.x, 0.002, 30.0)) * k; w += k;
	}
	float want = clamp((uMeter.y - s / w) * uMeter.z, -uMeter.w, uMeter.w), last = texelFetch(tLast, ivec2(0), 0).r;
	gl_FragColor = vec4(mix(last, want, want < last ? uRate.x : uRate.y), 0.0, 0.0, 1.0);
}`;

/* ------------------------------------------------ dirt on the lens, drawn once ------------------------------------------------ */
const DIRT = /* glsl */`
#include <mr_globals>
#include <mr_math>
void main() {
	vec2 p = vUv * vec2(16.0, 9.0); float d = 0.0;
	for (int l = 0; l < 3; l++) {
		float size = l == 0 ? 0.45 : l == 1 ? 1.1 : 2.3; vec2 g = p * size + float(l) * 17.3, c = floor(g);
		for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
			vec2 k = c + vec2(float(x), float(y)), o = k + vec2(mrHash(k), mrHash(k + 7.7)); float r = 0.12 + 0.42 * mrHash(k + 3.1), a = mrHash(k + 5.9), q = length((g - o) * vec2(1.0, 0.92)) / r;
			d += step(0.45, a) * a * (smoothstep(1.0, 0.82, q) * (0.35 + 0.65 * q * q)) * (l == 0 ? 0.5 : l == 1 ? 0.4 : 0.28);
		}
	}
	float smear = mrNoise(p * vec2(0.35, 1.9) + 4.0) * mrNoise(p * vec2(2.7, 0.5)) * 0.45;
	gl_FragColor = vec4(vec3((d + smear) * (0.35 + 0.65 * smoothstep(0.1, 0.8, length(vUv - 0.5)))), 1.0);
}`;

/* ------------------------------------------------ the picture ------------------------------------------------ */
const VERTEX = /* glsl */`
uniform sampler2D tAdapt; uniform float uExposure; varying vec2 vUv; flat varying vec2 vExposure;
void main() { vUv = position.xy * 0.5 + 0.5; vExposure.x = uExposure * exp2(texelFetch(tAdapt, ivec2(0), 0).r); vExposure.y = 1.0 / vExposure.x; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const COMPOSITE = /* glsl */`
uniform sampler2D tScene; uniform sampler2D tBloom; uniform sampler2D tTable;
uniform vec4 uRect; uniform vec4 uTexel; uniform vec4 uMix; uniform vec4 uBlur; uniform vec4 uClear; uniform vec4 uFade; uniform vec4 uMisc;
// uRect: share of the target in use, largest valid uv. uTexel: one scene pixel, aspect. uMix: bloom, streaks, vignette, grain. uBlur: centre, blur, fringes. uMisc: sharpen, frame, dirt
varying vec2 vUv; flat varying vec2 vExposure;                              // exposure, 1 / exposure
#ifdef LENS
uniform sampler2D tStreak; uniform sampler2D tDirt;
#endif
#ifdef RADIAL
uniform sampler2D tBlur;
#endif
// All filtering happens on compressed values (0..1): a lamp of radiance 50 next to black must give a smooth edge, not a jagged one.
// a = brightness for the edge search: the largest channel, so that red and blue neon counts as much as white.
vec4 scene(vec2 uv) { vec3 c = textureLod(tScene, min(uv, uRect.zw), 0.0).rgb; float m = max(c.r, max(c.g, c.b)); return vec4(c, m) * (1.0 / (vExposure.y + m)); }
vec3 clean(vec2 uv) {
	vec2 t = uTexel.xy;
	vec4 m = scene(uv), n = scene(uv + vec2(0.0, t.y)), s = scene(uv - vec2(0.0, t.y)), e = scene(uv + vec2(t.x, 0.0)), w = scene(uv - vec2(t.x, 0.0)), sum = n + s + e + w; vec3 c;
	#ifdef FXAA
	float hi = max(m.a, max(max(n.a, s.a), max(e.a, w.a))), range = hi - min(m.a, min(min(n.a, s.a), min(e.a, w.a)));
	if (range > max(0.003, hi * 0.2)) {
		// Edge: FXAA 3.11 (T. Lottes) with a short search along the edge.
		float nw = scene(uv + vec2(-t.x, t.y)).a, ne = scene(uv + t).a, sw = scene(uv - t).a, se = scene(uv + vec2(t.x, -t.y)).a, m2 = 2.0 * m.a;
		bool flatEdge = abs(nw + sw - 2.0 * w.a) + 2.0 * abs(n.a + s.a - m2) + abs(ne + se - 2.0 * e.a) >= abs(nw + ne - 2.0 * n.a) + 2.0 * abs(w.a + e.a - m2) + abs(sw + se - 2.0 * s.a);
		float a = flatEdge ? s.a : w.a, b = flatEdge ? n.a : e.a, ga = abs(a - m.a), gb = abs(b - m.a); bool low = ga >= gb;
		vec2 across = flatEdge ? vec2(0.0, t.y) : vec2(t.x, 0.0), along = flatEdge ? vec2(t.x, 0.0) : vec2(0.0, t.y); if (low) across = -across;
		float mean = 0.5 * (m.a + (low ? a : b)), limit = 0.25 * max(ga, gb), dn = 1.0, dp = 1.0;
		vec2 q = uv + across * 0.5; float en = scene(q - along).a - mean, ep = scene(q + along).a - mean; bool rn = abs(en) >= limit, rp = abs(ep) >= limit;
		for (int i = 0; i < 3 && !(rn && rp); i++) {
			float k = i == 0 ? 1.5 : i == 1 ? 2.5 : 5.0;
			if (!rn) { dn += k; en = scene(q - along * dn).a - mean; rn = abs(en) >= limit; }
			if (!rp) { dp += k; ep = scene(q + along * dp).a - mean; rp = abs(ep) >= limit; }
		}
		float shift = ((dn < dp ? en : ep) < 0.0) != (m.a < mean) ? 0.5 - min(dn, dp) / (dn + dp) : 0.0;
		float blurry = min(abs((2.0 * sum.a + nw + ne + sw + se) / 12.0 - m.a) / range, 1.0); blurry = blurry * blurry * (3.0 - 2.0 * blurry);
		c = scene(uv + across * max(shift, blurry * blurry * 0.7)).rgb;
	} else
	#endif
	c = max(m.rgb + (m.rgb - 0.25 * sum.rgb) * uMisc.x, 0.0);                // flat area: sharpen. Strong edges never come here, so there are no halos
	return c;
}
vec3 graded(vec3 x) {
	vec3 s = min(log2(1.0 + x * ${FINE.toFixed(1)}) * ${((N - 1) / STOPS).toFixed(7)}, ${(N - 1).toFixed(1)});
	float b = min(floor(s.b), ${(N - 2).toFixed(1)}), v = (s.g + 0.5) / ${N.toFixed(1)}, u = (s.r + 0.5 + b * ${N.toFixed(1)}) / ${(N * N).toFixed(1)};
	return mix(textureLod(tTable, vec2(u, v), 0.0).rgb, textureLod(tTable, vec2(u + 1.0 / ${N.toFixed(1)}, v), 0.0).rgb, s.b - b);
}
void main() {
	vec2 uv = vUv * uRect.xy; vec3 c = clean(uv);
	#ifdef LENS
	if (uBlur.w > 0.0) { vec2 d = (vUv - 0.5) * dot(vUv - 0.5, vUv - 0.5) * uBlur.w * uRect.xy; c.r = scene(max(uv + d, vec2(0.0))).r; c.b = scene(max(uv - d, vec2(0.0))).b; }
	#endif
	#ifdef RADIAL
	{ vec2 o = (vUv - uBlur.xy) * vec2(uTexel.z, 1.0), k = (vUv - uClear.xy) * uClear.zw; c = mix(c, textureLod(tBlur, vUv, 0.0).rgb, uBlur.z * smoothstep(0.015, 0.16, dot(o, o)) * smoothstep(1.0, 2.0, dot(k, k))); }
	#endif
	c /= max(1.0 - max(c.r, max(c.g, c.b)), 0.004);
	vec3 glow = textureLod(tBloom, vUv, 0.0).rgb * uMix.x;
	#ifdef LENS
	glow += textureLod(tStreak, vUv, 0.0).rgb * vec3(0.55, 0.75, 1.15) * uMix.y; glow *= 1.0 + textureLod(tDirt, vUv, 0.0).r * uMisc.z;
	#endif
	c += glow * vExposure.x;
	vec2 g = (vUv - 0.5) * vec2(1.0, 0.86); float corner = dot(g, g); c *= 1.0 - uMix.z * corner * (3.2 - 2.0 * corner);
	c = graded(c); c = mix(c, uFade.rgb, uFade.a);
	#ifdef GRAIN
	float speck = fract(sin(dot(gl_FragCoord.xy + uMisc.y * 1.37, vec2(12.9898, 78.233))) * 43758.5453) - 0.5; c += speck * uMix.w * (0.075 - 0.05 * dot(c, vec3(0.3, 0.55, 0.15)));
	#endif
	float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy + uMisc.y * vec2(5.588238, 2.71), vec2(0.06711056, 0.00583715)))); gl_FragColor = vec4(c + (noise - 0.5) / 255.0, 1.0);
}`;
// Radial speed blur at half resolution: half the detail is gone anyway, and it leaves more taps for the same price. Skipped while the car is slow.
const RADIAL = /* glsl */`
uniform sampler2D tScene; uniform vec4 uRect; uniform vec4 uBlur; uniform float uFrame;                                                // uBlur: centre, length, 1 / exposure
void main() {
	vec2 d = (vUv - uBlur.xy) * uBlur.z / 10.0; float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy + uFrame * vec2(5.588238, 2.71), vec2(0.06711056, 0.00583715)))); vec3 c = vec3(0.0);
	for (int i = 0; i < 10; i++) { vec3 s = textureLod(tScene, clamp((vUv - d * (float(i) + noise)) * uRect.xy, vec2(0.0), uRect.zw), 0.0).rgb; c += s / (uBlur.w + max(s.r, max(s.g, s.b))); }
	gl_FragColor = vec4(c * 0.1, 1.0);
}`;

export interface Picture { source: Texture; width: number; height: number; sourceWidth: number; sourceHeight: number; bloom: Texture | null; streaks: Texture | null }

const small = (name: string, w: number, h: number): WebGLRenderTarget => { const t = hdrTarget(w, h, name, true); if (w === 1) t.texture.minFilter = t.texture.magFilter = NearestFilter; return t; };

export class Composite {
  private table = small('grade', N * N, N); private eye = [small('eye a', 1, 1), small('eye b', 1, 1)]; private turn = 0; private fresh = true; private dirt: WebGLRenderTarget | null = null; private smear: WebGLRenderTarget | null = null;
  private baked = new Float32Array(20); private next = new Float32Array(20);
  private grade = new ScreenPass('grade', GRADE, { uWhite: { value: new Float32Array(3) }, uCurve: { value: new Float32Array(4) }, uTone: { value: new Float32Array(4) }, uLift: { value: new Color() }, uGamma: { value: new Color() }, uGain: { value: new Color() } });
  private meter = new ScreenPass('meter', ADAPT, { tScene: { value: null }, tLast: { value: null }, uRect: { value: new Float32Array(4) }, uMeter: { value: new Float32Array(4) }, uRate: { value: new Float32Array(4) } });
  private radial = new ScreenPass('speed blur', RADIAL, { tScene: { value: null }, uRect: { value: new Float32Array(4) }, uBlur: { value: new Float32Array(4) }, uFrame: { value: 0 } });
  readonly pass = new ScreenPass('composite', COMPOSITE, {
    tScene: { value: null }, tBloom: { value: null }, tTable: { value: this.table.texture }, tAdapt: { value: null }, tStreak: { value: null }, tDirt: { value: null }, tBlur: { value: null }, uExposure: { value: 1 },
    uRect: { value: new Float32Array(4) }, uTexel: { value: new Float32Array(4) }, uMix: { value: new Float32Array(4) }, uBlur: { value: new Float32Array(4) }, uClear: { value: new Float32Array(4) }, uFade: { value: new Float32Array(4) }, uMisc: { value: new Float32Array(4) },
  }, { vertex: VERTEX });
  /** Final brightness from the options menu: 1 = as graded, 1.2 = brighter mid-tones. */
  brightness = 1;

  configure(p: QualityPreset): void { this.pass.define('FXAA', p.fxaa ? 1 : false); this.pass.define('LENS', p.lensFx ? 1 : false); this.pass.define('GRAIN', p.grain ? 1 : false); this.pass.define('RADIAL', p.motionBlur > 0 ? 1 : false); }
  /** Forget the adaptation, e.g. after a cut to another place. */
  resetEye(): void { this.fresh = true; }

  private bake(renderer: WebGLRenderer, k: Look, a: Accent): void {
    const n = this.next, t = Math.max(-1.5, Math.min(1.5, k.temperature + a.temperature)), m = Math.max(-1, Math.min(1, k.tint));
    n[0] = 1 + 0.17 * t + 0.05 * m; n[1] = 1 - 0.015 * Math.abs(t) - 0.1 * m; n[2] = 1 - 0.24 * t + 0.05 * m;
    n[3] = 1.35 * Math.max(0.5, k.contrast + a.contrast); n[4] = Math.max(0, 1.13 * (k.saturation + a.saturation)); n[5] = k.vibrance; n[6] = 1 / Math.max(0.4, this.brightness);
    n[7] = k.lift.r; n[8] = k.lift.g; n[9] = k.lift.b; n[10] = k.gamma.r; n[11] = k.gamma.g; n[12] = k.gamma.b; n[13] = k.gain.r; n[14] = k.gain.g; n[15] = k.gain.b;
    let same = true; for (let i = 0; i < 16; i++) if (Math.abs(n[i]! - this.baked[i]!) > 5e-4) { same = false; break; } if (same) return; this.baked.set(n);
    // Film curve after T. Lottes ("Advanced techniques and optimization of HDR color pipelines"): slope a, white at 16, middle grey 0.18 -> 0.2.
    const s = n[3]!, d = s * 0.98, max = 16, x = 0.18, y = 0.2, P = Math.pow, den = (P(max, d) - P(x, d)) * y, u = this.grade.u, curve = u.uCurve!.value as Float32Array, tone = u.uTone!.value as Float32Array;
    curve[0] = s; curve[1] = d; curve[2] = (-P(x, s) + P(max, s) * y) / den; curve[3] = (P(max, d) * P(x, s) - P(max, s) * P(x, d) * y) / den; tone[0] = n[4]!; tone[1] = n[5]!; tone[2] = n[6]!; tone[3] = max;
    const w = u.uWhite!.value as Float32Array, l = 1 / (0.2126 * n[0]! + 0.7152 * n[1]! + 0.0722 * n[2]!); w[0] = n[0]! * l; w[1] = n[1]! * l; w[2] = n[2]! * l; u.uLift!.value.copy(k.lift); u.uGamma!.value.copy(k.gamma); u.uGain!.value.copy(k.gain);
    this.grade.draw(renderer, this.table);
  }

  /** target null = canvas. calm: 1 = flashes as requested, less for the reduced-flash setting. */
  render(renderer: WebGLRenderer, p: Picture, look: Look, accent: Accent, outW: number, outH: number, frame: number, dt: number, calm: number, blurScale: number, target: WebGLRenderTarget | null = null): void {
    const exposure = look.exposure * Math.pow(2, accent.exposure), u = this.pass.u, rx = p.width / p.sourceWidth, ry = p.height / p.sourceHeight, mx = (p.width - 0.5) / p.sourceWidth, my = (p.height - 0.5) / p.sourceHeight;
    this.bake(renderer, look, accent);
    // Eye adaptation, metered on the picture itself.
    const from = this.eye[this.turn]!, to = this.eye[1 - this.turn]!, mu = this.meter.u, meter = mu.uMeter!.value as Float32Array, rate = mu.uRate!.value as Float32Array, rect = mu.uRect!.value as Float32Array;
    rect[0] = rx; rect[1] = ry; rect[2] = mx; rect[3] = my; meter[0] = look.exposure; meter[1] = Math.log2(Math.max(1e-3, look.adaptKey)); meter[2] = look.adapt; meter[3] = look.adaptLimit;
    rate[0] = this.fresh ? 1 : 1 - Math.exp(-dt / 0.35); rate[1] = this.fresh ? 1 : 1 - Math.exp(-dt / 0.9); rate[2] = (frame * 0.7548777) % 1; rate[3] = (frame * 0.5698403) % 1;
    if (this.fresh || dt > 0) { mu.tScene!.value = p.source; mu.tLast!.value = from.texture; this.meter.draw(renderer, to); this.turn = 1 - this.turn; this.fresh = false; }

    const lens = this.pass.material.defines!.LENS !== undefined; if (lens && !this.dirt) { this.dirt = hdrTarget(640, 360, 'lens dirt'); const d = new ScreenPass('lens dirt', DIRT, {}); d.draw(renderer, this.dirt); d.dispose(); u.tDirt!.value = this.dirt.texture; }
    u.tScene!.value = p.source; u.tBloom!.value = p.bloom; u.tStreak!.value = p.streaks; u.tAdapt!.value = this.eye[this.turn]!.texture; u.uExposure!.value = exposure;
    const set = (k: string, x: number, y: number, z: number, w: number): void => { const v = u[k]!.value as Float32Array; v[0] = x; v[1] = y; v[2] = z; v[3] = w; };
    const scale = p.width / outW, blur = this.pass.material.defines!.RADIAL !== undefined ? Math.min(1, accent.blur * blurScale) : 0;
    if (blur > 0.004) {
      const w = Math.round(p.sourceWidth / 2), h = Math.round(p.sourceHeight / 2); if (this.smear && (this.smear.width !== w || this.smear.height !== h)) { this.smear.dispose(); this.smear = null; } this.smear ??= hdrTarget(w, h, 'speed blur');
      const r = this.radial.u, k = r.uBlur!.value as Float32Array; (r.uRect!.value as Float32Array).set([rx, ry, mx, my]); k[0] = accent.center.x; k[1] = accent.center.y; k[2] = 0.05 + 0.11 * blur; k[3] = 1 / exposure; r.uFrame!.value = frame % 64; r.tScene!.value = p.source; this.radial.draw(renderer, this.smear); u.tBlur!.value = this.smear.texture;
    }
    set('uRect', rx, ry, mx, my); set('uTexel', 1 / p.sourceWidth, 1 / p.sourceHeight, outW / outH, 0);
    set('uMix', p.bloom ? Math.max(0, look.bloom + accent.bloom) : 0, p.streaks ? look.streaks : 0, Math.min(0.95, look.vignette + accent.vignette), look.grain + accent.grain);
    set('uBlur', accent.center.x, accent.center.y, blur > 0.004 ? Math.min(1, blur * 2.2) : 0, accent.aberration * 0.05); set('uClear', accent.clear.x, accent.clear.y, 1 / Math.max(0.01, accent.clear.z), 1 / Math.max(0.01, accent.clear.w));
    // The lower the internal resolution, the more the upscaled picture needs sharpening.
    set('uMisc', look.sharpen * (0.55 + 1.6 * Math.max(0, 1 - scale)), frame % 64, look.dirt, 0);
    const flash = Math.min(1, accent.flash) * calm, fade = Math.min(1, accent.fade), keep = (1 - fade) * (1 - flash), a = 1 - keep, c = accent.fadeColor, inv = a > 1e-4 ? 1 / a : 0, f = fade;
    set('uFade', (c.r * f + (1 - f) * flash) * inv, (c.g * f + (1 - f) * flash) * inv, (c.b * f + (1 - f) * flash) * inv, a);
    this.pass.draw(renderer, target);
  }
  passes(): ScreenPass[] { return [this.grade, this.meter, this.radial, this.pass]; }
  dispose(): void { this.table.dispose(); for (const t of this.eye) t.dispose(); this.dirt?.dispose(); this.smear?.dispose(); for (const p of this.passes()) p.dispose(); }
}
