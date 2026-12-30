// Bloom: the glow a bright light leaves in a camera lens.
//
// The picture is halved step by step with a wide 13-tap filter and added up again from the smallest level with a soft tent. Every level is a weighted mean of
// itself and the one below, so the result never carries more light than the picture (energy-stable): no pulsing when a lamp crosses the screen.
// The first step weights bright pixels down (Karis average), otherwise single glittering pixels would flash as large blobs.
// All targets have a fixed size: dynamic resolution only changes which part of the scene target the first step reads.
import type { Texture, WebGLRenderer, WebGLRenderTarget } from 'three';
import { hdrTarget, ScreenPass } from './screen.ts';

export interface BloomLook {
  /** Radiance (after exposure) below which nothing glows, with a soft shoulder. 0 = everything glows a little. */
  bloomThreshold: number;
  /** 0..1 how much of each level comes from the next smaller one: width of the glow. */
  bloomScatter: number;
}

const DOWN = /* glsl */`
uniform sampler2D tSource; uniform vec4 uStep; uniform vec4 uCurve;     // uStep: one texel, largest valid uv. uCurve: exposure, threshold, knee
vec3 tap(float x, float y) { return clamp(textureLod(tSource, min(vSrc + uStep.xy * vec2(x, y), uStep.zw), 0.0).rgb, 0.0, 3.0e4); }
#ifdef FIRST
float weight(vec3 c) { return 1.0 / (1.0 + max(c.r, max(c.g, c.b)) * uCurve.x); }
#endif
void main() {
	vec3 a = tap(-2.0, 2.0), b = tap(0.0, 2.0), c = tap(2.0, 2.0), d = tap(-2.0, 0.0), e = tap(0.0, 0.0), f = tap(2.0, 0.0), g = tap(-2.0, -2.0), h = tap(0.0, -2.0), i = tap(2.0, -2.0);
	vec3 j = tap(-1.0, 1.0) + tap(1.0, 1.0) + tap(-1.0, -1.0) + tap(1.0, -1.0);
	#ifdef FIRST
		vec3 g0 = j * 0.25, g1 = (a + b + d + e) * 0.25, g2 = (b + c + e + f) * 0.25, g3 = (d + e + g + h) * 0.25, g4 = (e + f + h + i) * 0.25;
		float w0 = weight(g0) * 4.0, w1 = weight(g1), w2 = weight(g2), w3 = weight(g3), w4 = weight(g4);
		vec3 s = (g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / (w0 + w1 + w2 + w3 + w4);
		float l = max(s.r, max(s.g, s.b)) * uCurve.x, k = clamp(l - uCurve.y + uCurve.z, 0.0, 2.0 * uCurve.z);
		s *= max(k * k / (4.0 * uCurve.z + 1e-4), l - uCurve.y) / max(l, 1e-4);
	#else
		vec3 s = j * 0.125 + e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625;
	#endif
	gl_FragColor = vec4(s, 1.0);
}`;
const DOWN_VERTEX = 'uniform vec2 uRect; varying vec2 vSrc;\nvoid main() { vSrc = (position.xy * 0.5 + 0.5) * uRect; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const UP = /* glsl */`
uniform sampler2D tSource; uniform vec3 uTent;                          // texel x radius, share of the lower level
void main() {
	vec2 o = uTent.xy;
	vec3 s = textureLod(tSource, vUv + o, 0.0).rgb + textureLod(tSource, vUv - o, 0.0).rgb + textureLod(tSource, vUv + vec2(o.x, -o.y), 0.0).rgb + textureLod(tSource, vUv + vec2(-o.x, o.y), 0.0).rgb;
	gl_FragColor = vec4(s * 0.25, uTent.z);
}`;
// Horizontal light streaks of an anamorphic lens: two passes of 8 taps reach 64 texels to each side.
const STREAK = /* glsl */`
uniform sampler2D tSource; uniform vec4 uStreak;                        // step in uv, falloff per tap, threshold, gain
void main() {
	vec3 s = vec3(0.0); float w = 0.0;
	for (int i = -4; i < 4; i++) { float x = float(i) + 0.5, k = pow(uStreak.y, abs(x)); vec3 c = textureLod(tSource, vUv + vec2(x * uStreak.x, 0.0), 0.0).rgb; s += c * k; w += k; }
	s /= w; float l = max(s.r, max(s.g, s.b)); gl_FragColor = vec4(s * (max(l - uStreak.z, 0.0) / max(l, 1e-4) * uStreak.w), 1.0);
}`;

export class Bloom {
  readonly levels: WebGLRenderTarget[] = []; private streaks: WebGLRenderTarget[] = []; private key = '';
  private first = new ScreenPass('bloom first', 'varying vec2 vSrc;\n' + DOWN, this.uniforms(), { vertex: DOWN_VERTEX, defines: { FIRST: 1 } });
  private down = new ScreenPass('bloom down', 'varying vec2 vSrc;\n' + DOWN, this.uniforms(), { vertex: DOWN_VERTEX });
  private up = new ScreenPass('bloom up', UP, { tSource: { value: null }, uTent: { value: new Float32Array(3) } }, { blend: 'alpha' });
  private streak = new ScreenPass('bloom streak', STREAK, { tSource: { value: null }, uStreak: { value: new Float32Array(4) } });
  private uniforms(): Record<string, { value: any }> { return { tSource: { value: null }, uStep: { value: new Float32Array(4) }, uCurve: { value: new Float32Array([1, 1, 0.5, 0]) }, uRect: { value: new Float32Array([1, 1]) } }; }

  /** w, h: the largest internal resolution. lens: also make streaks. */
  configure(w: number, h: number, mips: number, lens: boolean): void {
    const key = `${w}x${h}/${mips}/${lens}`; if (key === this.key) return; this.free(); this.key = key;
    for (let i = 0, x = w, y = h; i < mips; i++) { x = Math.max(4, x / 2); y = Math.max(4, y / 2); this.levels.push(hdrTarget(x, y, `bloom ${i}`)); }
    if (lens && mips > 3) for (let i = 0; i < 2; i++) this.streaks.push(hdrTarget(this.levels[2]!.width, this.levels[2]!.height, `streak ${i}`));
  }
  /** Same size as half the scene. Multiply by about 0.04..0.12 and mix into the picture. */
  get texture(): Texture | null { return this.levels[0]?.texture ?? null; }
  /** Horizontal streaks, null when switched off by the preset. */
  get streakTexture(): Texture | null { return this.streaks[1]?.texture ?? null; }

  /** source: HDR picture; only its lower left w x h pixels are valid. */
  render(renderer: WebGLRenderer, source: Texture, sourceW: number, sourceH: number, w: number, h: number, exposure: number, look: BloomLook, streaks: boolean): void {
    const L = this.levels, n = L.length; if (!n) return;
    let pass = this.first; pass.u.uCurve!.value[0] = exposure; pass.u.uCurve!.value[1] = look.bloomThreshold; pass.u.uCurve!.value[2] = Math.max(0.05, look.bloomThreshold * 0.6);
    for (let i = 0; i < n; i++) {
      const u = pass.u, from = i ? L[i - 1]! : null, sw = from ? from.width : sourceW, sh = from ? from.height : sourceH, vw = from ? sw : w, vh = from ? sh : h, s = u.uStep!.value as Float32Array;
      // Offsets follow the target's texel (half of it), so the glow keeps its width while the scene resolution moves.
      s[0] = vw / sw * 0.5 / L[i]!.width; s[1] = vh / sh * 0.5 / L[i]!.height; s[2] = (vw - 0.5) / sw; s[3] = (vh - 0.5) / sh; u.uRect!.value[0] = vw / sw; u.uRect!.value[1] = vh / sh; u.tSource!.value = from ? from.texture : source;
      pass.draw(renderer, L[i]!); pass = this.down;
    }
    if (streaks && this.streaks.length) {
      const [a, b] = this.streaks as [WebGLRenderTarget, WebGLRenderTarget], u = this.streak.u, s = u.uStreak!.value as Float32Array, px = 1 / a.width;
      s[0] = px * 1.5; s[1] = 0.86; s[2] = 1.6 / exposure; s[3] = 1; u.tSource!.value = L[2]!.texture; this.streak.draw(renderer, a); s[0] = px * 11; s[1] = 0.62; s[2] = 0; u.tSource!.value = a.texture; this.streak.draw(renderer, b);
    }
    const u = this.up.u, t = u.uTent!.value as Float32Array;
    // Presets with few levels lean more on the wide ones: the glow keeps its character.
    const scatter = Math.min(0.92, look.bloomScatter + (6 - Math.min(6, n)) * 0.045);
    for (let i = n - 1; i > 0; i--) { const from = L[i]!; u.tSource!.value = from.texture; t[0] = 0.85 / from.width; t[1] = 0.85 / from.height; t[2] = scatter; this.up.draw(renderer, L[i - 1]!); }
  }
  passes(): ScreenPass[] { return [this.first, this.down, this.up, this.streak]; }
  private free(): void { for (const t of this.levels) t.dispose(); for (const t of this.streaks) t.dispose(); this.levels.length = this.streaks.length = 0; this.key = ''; }
  dispose(): void { this.free(); for (const p of this.passes()) p.dispose(); }
}
