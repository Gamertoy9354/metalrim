// The car shader: paint in eleven finishes with clear coat, carbon, chrome, rubber, lamps, dents, scratches, loose panels, studio light for the garage.
import { AdditiveBlending, Color, MultiplyBlending, ShaderMaterial, Vector2, Vector3, Vector4 } from 'three';
import type { Texture } from 'three';
import { patch } from '../../render/patch.ts';

export const DENTS = 14, NPANEL = 15;
export interface CarUniforms { [k: string]: { value: any } }
export function carUniforms(blank: Texture): CarUniforms {
  return {
    uPaint: { value: new Color(0.02, 0.08, 0.5) }, uPaint2: { value: new Color(0.02, 0.08, 0.5) }, uSecond: { value: new Color(0.02, 0.02, 0.02) }, uFin: { value: new Vector4(0.35, 0.6, 1, 0.5) }, uFin2: { value: new Vector4(0.35, 0, 1, 0) }, uKind: { value: 0 }, uKind2: { value: 0 }, uFlip: { value: 0 },
    uRim: { value: new Color(0.5, 0.5, 0.5) }, uRimFin: { value: new Vector2(0.3, 0.9) }, uLip: { value: new Color(0.7, 0.7, 0.7) }, uCal: { value: new Color(0.6, 0.02, 0.02) }, uBolt: { value: new Color(0.3, 0.3, 0.3) }, uLetter: { value: new Vector4(0, 0, 0, 0) }, uTyreR: { value: new Vector2(0.24, 0.33) },
    uLamp: { value: new Vector4(0, 0, 0, 0) }, uTurn: { value: new Vector2(0, 0) }, uHeadCol: { value: new Color(1, 0.95, 0.85) }, uTail: { value: 0 }, uPlate: { value: blank }, uLivery: { value: blank }, uLiveryOn: { value: 0 }, uBox: { value: new Vector4(0.95, 1.4, 2.35, 0) },
    uGlass: { value: new Vector4(0.02, 0.025, 0.03, 0.55) }, uCrack: { value: 0 }, uDirt: { value: 0 }, uStudio: { value: 0 }, uDents: { value: 0 }, uDent: { value: Array.from({ length: DENTS }, () => new Vector4(0, 0, 0, 0)) }, uDentD: { value: Array.from({ length: DENTS }, () => new Vector3()) },
    uPanel: { value: Array.from({ length: NPANEL }, () => new Vector4(0, 0, 0, 0)) }, uPivot: { value: Array.from({ length: NPANEL }, () => new Vector3()) }, uInside: { value: 0 },
  };
}
const VERT = /* glsl */`
#include <common>
#include <mr_pars_vertex>
attribute vec4 nrm; attribute vec4 dat; varying vec3 vN; varying vec3 vO; varying vec3 vON; varying vec2 vUv; flat varying float vSlot; varying vec3 vAux; flat varying vec2 vWheel;
#ifdef WHEEL
attribute vec4 aSpin;
#else
uniform vec4 uPanel[${NPANEL}]; uniform vec3 uPivot[${NPANEL}]; uniform int uDents; uniform vec4 uDent[${DENTS}]; uniform vec3 uDentD[${DENTS}];
#endif
void main() {
	vec3 p = position, n = nrm.xyz; vO = p; vON = n; vUv = uv; vSlot = dat.x; vAux = vec3(dat.z / 255.0, 0.0, 0.0); vWheel = vec2(0.0);
#ifdef WHEEL
	vWheel = aSpin.yz; if (dat.x != 17.0) { float c = cos(aSpin.x), s = sin(aSpin.x); p.yz = vec2(c * p.y - s * p.z, s * p.y + c * p.z); n.yz = vec2(c * n.y - s * n.z, s * n.y + c * n.z); }
	mat3 im = mat3(instanceMatrix); n = im * n; p = (instanceMatrix * vec4(p, 1.0)).xyz;
#else
	int pi = int(dat.y + 0.5); vec4 pt = uPanel[pi]; bool gone = pt.w > 50.0; float dmg = 0.0;
	for (int i = 0; i < uDents; i++) { vec3 q = p - uDent[i].xyz; float d = length(q) / uDent[i].w; if (d < 1.0) { float k = 1.0 - d * d * (3.0 - 2.0 * d), w = 0.75 + 0.5 * sin(p.x * 19.0 + p.y * 27.0) * sin(p.z * 23.0 + p.y * 11.0); p += uDentD[i] * k * w; n += uDentD[i] * 0.0 + normalize(q + 1e-4) * k * length(uDentD[i]) * 3.2 * (w - 0.35); dmg += k * min(1.0, length(uDentD[i]) * 9.0); } }
	vAux.y = dmg;
	if (pt.w != 0.0 && !gone) { vec3 q = p - uPivot[pi]; float c = cos(pt.w), s = sin(pt.w); if (pi == 5 || pi == 6) { q.xz = vec2(c * q.x + s * q.z, -s * q.x + c * q.z); n.xz = vec2(c * n.x + s * n.z, -s * n.x + c * n.z); } else { q.yz = vec2(c * q.y - s * q.z, s * q.y + c * q.z); n.yz = vec2(c * n.y - s * n.z, s * n.y + c * n.z); } p = q + uPivot[pi]; }
	p += pt.xyz;
#endif
	vN = normalize(mat3(modelMatrix) * n); vec4 mvPosition = modelViewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * mvPosition;
	#include <mr_vertex>
#ifndef WHEEL
	if (gone) gl_Position = vec4(0.0, 0.0, -9.0, 1.0);
#endif
}`;
const COMMON = /* glsl */`
#include <common>
#include <mr_pars_fragment>
varying vec3 vN; varying vec3 vO; varying vec3 vON; varying vec2 vUv; flat varying float vSlot; varying vec3 vAux; flat varying vec2 vWheel;
uniform float uStudio, uDirt;
float box1(float a, float b, float s, float x) { return smoothstep(a - s, a + s, x) * (1.0 - smoothstep(b - s, b + s, x)); }
vec3 studio(vec3 d, float rough) {
	float s = 0.015 + rough * 0.5, az = atan(d.x, d.z), el = asin(clamp(d.y, -1.0, 1.0)); vec2 p = d.xz / max(d.y, 0.05); vec3 c = mix(vec3(0.05, 0.055, 0.065), vec3(0.012, 0.014, 0.018), smoothstep(-0.02, 0.5, d.y));
	c += vec3(2.6, 2.7, 2.9) * (box1(-0.85, -0.45, s, p.x) + box1(0.45, 0.85, s, p.x)) * box1(-2.4, 2.4, s, p.y) * step(0.05, d.y); c += vec3(1.6, 0.55, 0.16) * box1(0.10, 0.2, s, el) * box1(0.9, 2.2, s, az); c += vec3(0.2, 0.6, 1.5) * box1(0.10, 0.2, s, el) * box1(-2.2, -0.9, s, az);
	return mix(c, vec3(0.03, 0.032, 0.036), smoothstep(0.02, -0.04, d.y));
}
vec3 env(vec3 d, float rough) { vec3 a = mrCityReflect(d, rough); return uStudio > 0.0 ? mix(a, studio(d, rough), uStudio) : a; }
`;
const BODY = COMMON + /* glsl */`
uniform vec3 uPaint, uPaint2, uSecond, uRim, uLip, uCal, uBolt, uHeadCol; uniform vec4 uFin, uFin2, uLamp, uLetter, uBox; uniform vec2 uRimFin, uTurn, uTyreR; uniform float uFlip, uLiveryOn, uTail; uniform int uKind, uKind2; uniform sampler2D uPlate, uLivery;
float weave(vec2 p) { p *= 260.0; vec2 c = floor(p); float t = mod(c.x + 2.0 * floor(c.y * 0.5) + c.y, 4.0); vec2 f = fract(p) - 0.5; return t < 2.0 ? 0.35 + 0.65 * (1.0 - abs(f.x) * 1.4) : 0.12 + 0.3 * (1.0 - abs(f.y) * 1.4); }
void main() {
	vec3 N = normalize(vN), V = normalize(gCamPos - vMrPos); if (!gl_FrontFacing) N = -N; float ao = vAux.x, dist = length(gCamPos - vMrPos), nv = saturate(dot(N, V)), near = 1.0 - smoothstep(8.0, 22.0, dist); int slot = int(vSlot + 0.5);
	vec3 alb = vec3(0.02), em = vec3(0.0); float rough = 0.6, metal = 0.0, coat = 0.0, dmg = saturate(vAux.y);
	if (slot <= 1) {
		vec4 fin = slot == 0 ? uFin : uFin2; int kind = slot == 0 ? uKind : uKind2; vec3 base = slot == 0 ? uPaint : uSecond; rough = fin.x; metal = fin.y; coat = fin.z; float edge = 1.0 - nv; vec2 wuv = abs(vON.y) > 0.6 ? vO.xz : abs(vON.x) > 0.6 ? vO.zy : vO.xy;
		if (slot == 0) { if (kind == 4) base = mix(uPaint, uPaint2, smoothstep(0.12, 0.62, edge)); else base = mix(base, uPaint2, uFlip * edge * edge * edge * 1.4); }
		if (kind == 3) base *= mix(1.25, 0.4, edge);
		if (kind == 9) { float w = mix(0.42, weave(wuv), near); base = mix(vec3(0.02), uPaint * 0.25 + 0.012, 0.3) * w * 1.9; rough = 0.34; }
		if (kind == 8) { float w = mrNoise(vec2(vO.z * 9.0, vO.y * 900.0 + vO.x * 700.0)); rough = 0.3 + 0.18 * w * near; base *= 0.85 + 0.3 * w * near; }
		if (kind == 10) { float r = mrNoise(wuv * 7.0) * 0.55 + mrNoise(wuv * 29.0) * 0.3 + mrNoise(wuv * 90.0) * 0.15, k = smoothstep(0.38, 0.56, r); base = mix(base, mix(vec3(0.16, 0.05, 0.016), vec3(0.06, 0.02, 0.01), mrNoise(wuv * 60.0)), k); rough = mix(rough, 0.95, k); metal *= 1.0 - k; coat *= 1.0 - k; }
		float nf = 1.0 - smoothstep(2.0, 7.0, dist); if (fin.w > 0.0 && nf > 0.0) { vec3 q = floor(vO * 420.0); float f = mrHash(q.xy + q.z * 17.0); vec3 fn = normalize(vec3(f, fract(f * 57.0), fract(f * 113.0)) - vec3(0.5, 0.47, 0.44)); base *= 1.0 + nf * fin.w * (pow(abs(dot(fn, V)), 5.0) * 0.9 - 0.15); }
		if (uLiveryOn > 0.5) { vec3 a = abs(vON); vec2 l; float side = a.x > max(a.y * 0.8, a.z * 0.9) ? (vON.x > 0.0 ? 1.0 : 2.0) : a.y > a.z * 0.75 ? 0.0 : (vON.z > 0.0 ? 3.0 : 4.0); vec2 h = vec2(vO.z / (2.0 * uBox.z) + 0.5, vO.y / uBox.y), t = vec2(vO.z / (2.0 * uBox.z) + 0.5, vO.x / (2.0 * uBox.x) + 0.5), e = vec2(vO.x / (2.0 * uBox.x) + 0.5, h.y);
			l = side == 0.0 ? vec2(t.x, t.y * 0.5 + 0.5) : side == 1.0 ? vec2(1.0 - h.x, h.y * 0.25 + 0.25) : side == 2.0 ? vec2(h.x, h.y * 0.25) : side == 3.0 ? vec2(e.x, 0.0) : vec2(e.x, 0.0); if (side < 3.0) { vec4 d = texture(uLivery, clamp(l, 0.002, 0.998)); base = mix(base, d.rgb, d.a); metal *= 1.0 - 0.8 * d.a; } }
		float scr = dmg > 0.01 ? smoothstep(0.5, 0.62, mrNoise(vO.zy * vec2(9.0, 60.0) + vO.x * 21.0) * 0.6 + dmg * 0.55) * saturate(dmg * 2.0) : 0.0; base = mix(base, vec3(0.16, 0.155, 0.15), scr * 0.85); rough = mix(rough, 0.6, scr); coat *= 1.0 - scr * 0.9; alb = base;
	} else if (slot == 2) { alb = vec3(0.013); rough = 0.52; } else if (slot == 3) { alb = vec3(0.72); rough = 0.12; metal = 1.0; } else if (slot == 4) { alb = vec3(0.2); rough = 0.38; metal = 1.0; }
	else if (slot == 5) { vec2 wuv = abs(vON.y) > 0.6 ? vO.xz : abs(vON.x) > 0.6 ? vO.zy : vO.xy; alb = vec3(0.03) * mix(0.5, weave(wuv) * 1.4, near); rough = 0.35; coat = 1.0; }
	else if (slot == 6) { alb = vec3(0.008); rough = 0.9; } else if (slot == 7) { alb = vec3(0.022, 0.021, 0.022); rough = 0.75; }
	else if (slot == 8) { alb = vec3(0.6); rough = 0.2; metal = 0.9; em = uHeadCol * (uLamp.x * (3.0 + 9.0 * nv)); } else if (slot == 9) { alb = mix(vec3(0.3, 0.004, 0.004), vec3(0.03, 0.0, 0.0), uTail); rough = 0.25; coat = 0.8; em = vec3(1.0, 0.018, 0.01) * (uLamp.y * 0.9 + uLamp.z * 5.5) * (0.35 + 0.65 * nv) * (1.0 - 0.5 * uTail); }
	else if (slot == 10) { alb = vec3(0.45, 0.12, 0.01); rough = 0.3; em = vec3(1.0, 0.28, 0.02) * 5.0 * (vO.x > 0.0 ? uTurn.x : uTurn.y); } else if (slot == 11) { alb = vec3(0.5); rough = 0.25; metal = 0.5; em = vec3(1.0, 0.95, 0.85) * uLamp.w * 4.0; }
	else if (slot == 12) { alb = texture(uPlate, vUv).rgb; rough = 0.4; em = alb * uLamp.y * 0.12; } else if (slot == 13) { alb = vec3(0.05); }
	else if (slot == 14) { alb = uRim; rough = uRimFin.x; metal = uRimFin.y; coat = 0.35; } else if (slot == 18) { alb = uLip; rough = 0.14; metal = 1.0; } else if (slot == 19) { alb = uBolt; rough = 0.3; metal = 1.0; }
	else if (slot == 15) { alb = vec3(0.011); rough = 0.82; float r = length(vO.yz), k = (r - uTyreR.x) / (uTyreR.y - uTyreR.x); if (abs(vON.x) > 0.55) { if (uLetter.w > 0.0 && vO.x > 0.0 && k > 0.3 && k < 0.66) { float a = atan(vO.z, vO.y) * 9.55, w = mod(a, 15.0); if (w < 10.0) { vec2 c = vec2(fract(w), (k - 0.3) / 0.36); float id = floor(w), h = mrHash(vec2(id, 3.0)); float on = step(0.18, c.x) * step(c.x, 0.86); float hole = box1(0.38, 0.66, 0.03, c.x) * (box1(0.18, 0.42, 0.03, c.y) * step(0.3, h) + box1(0.58, 0.82, 0.03, c.y) * step(h, 0.75)); alb = mix(alb, uLetter.rgb, on * (1.0 - hole)); } } else alb *= 0.8 + 0.5 * step(0.5, fract(k * 9.0)) * near; }
		else { float tr = abs(fract(vO.x * 34.0) - 0.5); alb *= mix(1.0, 0.45, near * step(tr, 0.09)); float g = abs(fract(atan(vO.z, vO.y) * 14.0 + abs(vO.x) * 7.0) - 0.5); alb *= mix(1.0, 0.6, near * step(g, 0.07) * step(0.04, abs(vO.x))); } }
	else if (slot == 16) { alb = vec3(0.28); rough = 0.32; metal = 1.0; float r = length(vO.yz); alb *= 0.8 + 0.2 * sin(r * 1400.0) * near; float h = vWheel.x; em = mix(vec3(0.5, 0.02, 0.0), vec3(1.0, 0.2, 0.02), h) * h * h * 1.5 * smoothstep(0.08, 0.15, r) * (0.75 + 0.25 * sin(r * 420.0)); } else if (slot == 17) { alb = uCal; rough = 0.35; coat = 0.6; } else if (slot == 22) em = uHeadCol * 2.0;
	if (uDirt > 0.0 && slot != 8 && slot != 9) { float d = uDirt * saturate(smoothstep(0.95, 0.15, vO.y) * 0.9 + 0.12) * (0.4 + 0.9 * mrNoise(vO.zy * 11.0 + vO.x * 5.0)); d = saturate(d); alb = mix(alb, vec3(0.13, 0.10, 0.07), d * 0.75); rough = mix(rough, 0.9, d); coat *= 1.0 - d * 0.85; metal *= 1.0 - d; }
	MrSurface s = mrSurface(alb, N, rough); s.metal = metal; s.ao = ao; s.emissive = em; vec3 c = mrShade(s, vMrPos, V); vec3 R = reflect(-V, N);
	if (uStudio > 0.0) { vec3 f0 = mix(vec3(0.04), alb, metal); float up = N.y * 0.5 + 0.5; vec3 amb = mix(vec3(0.05), vec3(0.42, 0.44, 0.48), up * up); vec3 st = alb * (1.0 - metal) * amb * ao * 1.15 + studio(R, rough) * f0 * ao + em + alb * metal * amb * 0.35 * ao; c = mix(c, st, uStudio); }
	else if (metal > 0.5 && rough < 0.45) c += (env(R, rough) - mrSkyReflect(R, rough)) * alb * metal * ao * 0.8;
	if (coat > 0.0) {
		float F = (0.045 + 0.955 * pow(1.0 - nv, 5.0)) * coat; vec3 rf = env(R, 0.015); c = c * (1.0 - F) + rf * F * mix(0.35, 1.0, ao); vec3 H = normalize(V + gSunDir); float nh = saturate(dot(N, H)); if (nh > 0.985 && dot(N, gSunDir) > 0.0 && uStudio < 0.5) c += gSunColor * mrSunShadow(vMrPos, N) * mrSpec(0.09, nh, saturate(dot(V, H))) * 0.04 * coat * saturate(dot(N, gSunDir));
	}
	gl_FragColor = vec4(uStudio > 0.5 ? c : mrFog(c, vMrPos), 1.0);
}`;
const GLASS = COMMON + /* glsl */`
uniform vec4 uGlass; uniform float uCrack, uInside; uniform vec4 uLamp; uniform vec3 uHeadCol;
void main() {
	vec3 N = normalize(vN), V = normalize(gCamPos - vMrPos); if (dot(N, V) < 0.0) N = -N; float nv = saturate(dot(N, V)), F = 0.05 + 0.95 * pow(1.0 - nv, 5.0), ao = vAux.x; vec3 R = reflect(-V, N), rf = env(R, 0.01); bool lens = vSlot > 20.5;
	float a = lens ? 0.1 : mix(uGlass.w, 0.12, uInside); vec3 body = lens ? vec3(0.05) : uGlass.rgb * (gSkyColor * 0.1 + 0.02); vec3 H = normalize(V + gSunDir); float sp = uStudio < 0.5 ? pow(saturate(dot(N, H)), 900.0) * 6.0 : 0.0; vec3 spec = gSunColor * sp * mrSunShadow(vMrPos, N);
	float cr = max(uCrack, saturate(vAux.y)) * (lens ? 0.0 : 1.0); if (cr > 0.03) { vec2 p = vO.xy * 7.0 + vO.zz * 6.0, i = floor(p), f = fract(p); float d1 = 9.0, d2 = 9.0; for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(x, y), o = vec2(mrHash(i + g), mrHash(i + g + 7.7)); float d = length(g + o - f); if (d < d1) { d2 = d1; d1 = d; } else d2 = min(d2, d); } float l = smoothstep(0.06, 0.0, d2 - d1) * smoothstep(0.0, 0.5, cr); a = mix(a, 0.85, l); body = mix(body, gSkyColor * 0.35 + 0.1, l); }
	vec3 c = body * a * (1.0 - F) + rf * F * mix(0.5, 1.0, ao) + spec; if (lens) c += uHeadCol * uLamp.x * 0.5 * nv; float al = saturate(a + F * 0.85); gl_FragColor = vec4((uStudio > 0.5 ? c : mrFog(c / al, vMrPos) * al), al);
}`;
export interface CarMaterials { body: ShaderMaterial; wheel: ShaderMaterial; glass: ShaderMaterial }
export function carMaterials(u: CarUniforms): CarMaterials {
  const o = { uniforms: u as any, vertexShader: VERT }, p = { fog: false, wet: false as const };
  return { body: patch(new ShaderMaterial({ name: 'car body', ...o, fragmentShader: BODY }), p), wheel: patch(new ShaderMaterial({ name: 'car wheel', ...o, fragmentShader: BODY, defines: { WHEEL: 1 } }), p), glass: patch(new ShaderMaterial({ name: 'car glass', ...o, fragmentShader: GLASS, transparent: true, premultipliedAlpha: true, depthWrite: false }), { ...p }) };
}
/** Soft contact shadow under a car, and the under-glow on the same quad. */
export function blobMaterial(u: { uSize: { value: Vector4 }; uDark: { value: number } }): ShaderMaterial {
  return patch(new ShaderMaterial({ name: 'car contact', uniforms: u as any, transparent: true, depthWrite: false, blending: MultiplyBlending, premultipliedAlpha: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    vertexShader: '#include <common>\nvarying vec2 vP; void main(){ vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform vec4 uSize; uniform float uDark; varying vec2 vP; void main(){ vec2 q = abs(vP) - uSize.xy + 0.35; float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.35; float k = uDark * smoothstep(0.42, -0.45, d); gl_FragColor = vec4(vec3(1.0 - k), 1.0); }' }), { fog: false });
}
export function glowMaterial(u: { uSize: { value: Vector4 }; uGlow: { value: Color } }): ShaderMaterial {
  return patch(new ShaderMaterial({ name: 'car under-glow', uniforms: u as any, transparent: true, depthWrite: false, blending: AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    vertexShader: '#include <common>\nvarying vec2 vP; void main(){ vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform vec4 uSize; uniform vec3 uGlow; varying vec2 vP; void main(){ vec2 q = abs(vP) - uSize.xy + 0.2; float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.2; float k = exp(-max(d, 0.0) * 3.2) * smoothstep(-0.9, -0.1, d); gl_FragColor = vec4(uGlow * k * smoothstep(1.4, 0.6, d), 1.0); }' }), { fog: false });
}
