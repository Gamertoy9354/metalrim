// One cheap shader for all ordinary cars: colour, lamps, wheel spin and crash damage come per instance.
import { MultiplyBlending, ShaderMaterial } from 'three';
import { patch } from '../render/patch.ts';
export const trafficMaterial = (): ShaderMaterial => patch(new ShaderMaterial({ name: 'traffic', uniforms: { uFleet: { value: 0 } }, vertexShader: /* glsl */`
#include <common>
#include <mr_pars_vertex>
attribute vec4 nrm; attribute vec4 dat; attribute vec4 iCol; attribute vec4 iLamp; attribute vec4 iFx; attribute vec4 iDent; attribute vec4 iDent2; varying vec3 vN; varying vec3 vO; flat varying vec3 vCol; flat varying vec4 vLamp; flat varying vec2 vS; varying float vD; flat varying float vGone;
void main() {
	vGone = iCol.w; vec3 p = position, n = nrm.xyz; vO = p; vCol = iCol.rgb; vLamp = iLamp; vS = vec2(dat.x, dat.z / 255.0); vD = 0.0; float wi = dat.w;
	if (wi > 0.5) { vec2 c = vec2(iFx.w, wi < 1.5 ? iFx.y : iFx.z); float s = sin(iFx.x), k = cos(iFx.x); vec2 q = p.yz - c; p.yz = vec2(k * q.x - s * q.y, s * q.x + k * q.y) + c; n.yz = vec2(k * n.y - s * n.z, s * n.y + k * n.z); }
	for (int i = 0; i < 2; i++) { vec4 e = i == 0 ? iDent : iDent2; float m = length(e.zw); if (m < 0.001) continue; vec2 q = p.xz - e.xy; float d = length(q) / (0.7 + m * 2.2); if (d < 1.0) { float k = 1.0 - d * d * (3.0 - 2.0 * d), w = 0.7 + 0.6 * sin(p.x * 7.0 + p.y * 9.0) * sin(p.z * 8.0 + p.y * 5.0); p.xz += e.zw * k * w; p.y += m * k * (w - 0.7) * 0.6; n.xz += normalize(q + 0.001) * k * m * 2.4 * (w - 0.5); vD += k * min(1.0, m * 3.0); } }
	n = mat3(instanceMatrix) * n; vN = dot(n, n) > 1e-6 ? normalize(n) : vec3(0.0, 1.0, 0.0); vec4 mvPosition = viewMatrix * instanceMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * mvPosition;
	#include <mr_vertex>
}`, fragmentShader: /* glsl */`
#include <common>
#include <mr_pars_fragment>
varying vec3 vN; varying vec3 vO; flat varying vec3 vCol; flat varying vec4 vLamp; flat varying vec2 vS; varying float vD; flat varying float vGone;
void main() {
	if (vGone > 0.01 && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) < vGone) discard; // appears and leaves as a fine dither
	vec3 N = dot(vN, vN) > 1e-6 ? normalize(vN) : vec3(0.0, 1.0, 0.0), V = normalize(gCamPos - vMrPos); if (!gl_FrontFacing) N = -N; float nv = saturate(dot(N, V)), dist = length(gCamPos - vMrPos); int s = int(vS.x + 0.5); bool real = s >= 32; if (real) s -= 32; // +32: a baked model, its panel gaps are geometry
	 vec3 a = vec3(0.015), em = vec3(0.0); float r = 0.6, m = 0.0, coat = 0.0;
	if (s == 0) { a = vCol; r = 0.42; m = 0.15; coat = 1.0; float seam = min(min(abs(vO.z - 0.92), abs(vO.z + 0.12)), abs(vO.z + 1.08)); if (!real && abs(vN.y) < 0.8 && dist < 45.0 && abs(vO.x) > 0.6) a *= mix(0.35, 1.0, smoothstep(0.004, 0.012, seam + step(1.25, vO.y))); }
	else if (s == 1) { a = vec3(0.72); r = 0.45; coat = 0.6; } else if (s == 20) { a = vec3(0.012, 0.014, 0.017); r = 0.08; coat = 1.0; }
	else if (s == 3 || s == 14) { a = vec3(0.45); r = 0.3; m = 1.0; } else if (s == 15) { a = vec3(0.012); r = 0.85; } else if (s == 6) { a = vec3(0.006); r = 0.95; } else if (s == 12) a = vec3(0.6);
	else if (s == 8) { a = vec3(0.65); r = 0.2; m = 0.5; em = vec3(1.0, 0.93, 0.8) * vLamp.x * (2.0 + 6.0 * nv); } else if (s == 9) { a = vec3(0.25, 0.005, 0.005); r = 0.3; coat = 0.7; em = vec3(1.0, 0.02, 0.01) * vLamp.y; } else if (s == 10) { a = vec3(0.4, 0.1, 0.01); em = vec3(1.0, 0.3, 0.02) * 4.0 * (vO.x > 0.0 ? vLamp.z : vLamp.w); } else if (s == 22) { a = vec3(0.8, 0.7, 0.4); em = vec3(1.0, 0.75, 0.3) * (0.15 + gNight * 1.6) * step(-0.5, vLamp.x); }
	float d = saturate(vD); if (d > 0.02 && s <= 1) { float k = smoothstep(0.45, 0.62, mrNoise(vO.zy * vec2(7.0, 30.0) + vO.x * 9.0) * 0.6 + d * 0.5); a = mix(a, vec3(0.13), k * 0.8); coat *= 1.0 - k; r = mix(r, 0.65, k); } if (s == 20 && d > 0.15) { float k = step(0.62, mrNoise(vO.xy * 22.0 + vO.z * 17.0)); a = mix(a, vec3(0.35), k); coat *= 1.0 - k * 0.7; }
	MrSurface f = mrSurface(a, N, r); f.metal = m; f.emissive = em; f.ao = mix(0.55, 1.0, saturate(vO.y * 1.6)); vec3 c = mrShade(f, vMrPos, V);
	if (coat > 0.0) { float F = (0.045 + 0.955 * pow(1.0 - nv, 5.0)) * coat; c = c * (1.0 - F) + mrCityReflect(reflect(-V, N), 0.03) * F; }
	gl_FragColor = vec4(mrFog(c, vMrPos), 1.0);
}` }), { fog: false, wet: false });
export const blobsMaterial = (): ShaderMaterial => patch(new ShaderMaterial({ name: 'traffic contact', transparent: true, depthWrite: false, blending: MultiplyBlending, premultipliedAlpha: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, vertexShader: '#include <common>\nvarying vec2 vP; flat varying vec2 vH; void main(){ vH = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[2].xyz)); vP = position.xz * vH; gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4(position, 1.0); }', fragmentShader: 'varying vec2 vP; flat varying vec2 vH; void main(){ vec2 q = abs(vP) - vH + 1.0; float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.4; gl_FragColor = vec4(vec3(1.0 - 0.72 * smoothstep(0.45, -0.45, d)), 1.0); }' }), { fog: false });
