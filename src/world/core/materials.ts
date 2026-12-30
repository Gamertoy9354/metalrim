// Every material of the static world. Vertex data: src/world/build/chunk.ts and buildings.ts.
import { DataTexture, DoubleSide, NearestFilter, RedFormat, ShaderMaterial, Vector2, Vector4, type Texture, type WebGLRenderer } from 'three';
import { patch } from '../../render/patch.ts';
import { loadArray, loadTexture } from '../../render/textures.ts';
import { LAYERS } from '../build/chunk.ts';
import { STYLES } from '../build/buildings.ts';
import { TN, type Island } from './data.ts';
import { lampLayout } from './features.ts';

const VERT = (extra = '', body = ''): string => /* glsl */`
#include <common>
#include <mr_pars_vertex>
attribute vec4 nrm; attribute vec4 col; attribute vec4 dat; varying vec3 vN; varying vec2 vUv; varying vec4 vCol; flat varying vec4 vDat;
${extra}
#ifdef FAR
uniform sampler2D tMask; uniform vec2 uTile;
#endif
void main() {
	vN = nrm.xyz; vUv = uv; vCol = col; vDat = dat; vec3 transformed = position;
	${body}
	vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0); gl_Position = projectionMatrix * mvPosition;
	#include <mr_vertex>
	#ifdef FAR
	int sub = int(floor(nrm.w * 127.0 + 0.5)); ivec2 cell = ivec2(modelMatrix[3].xz / 256.0 + 16.5) + ivec2(sub & 3, sub >> 2); if (texelFetch(tMask, cell, 0).r > 0.5) gl_Position = vec4(0.0, 0.0, -9.0, 1.0);
	#endif
}`;
const HEAD = /* glsl */`
#include <common>
#include <mr_pars_fragment>
#include <tx_ground>
varying vec3 vN; varying vec2 vUv; varying vec4 vCol; flat varying vec4 vDat; uniform sampler2D tNoise;
const vec3 LAMP = vec3(1.0, 0.70, 0.40);
vec3 frameNormal(vec3 n, vec3 t) { vec3 a = normalize(vec3(1.0, 0.0, 0.0) - n * n.x); return normalize(a * t.x + cross(a, n) * -t.y + n * t.z); }
void puddle(inout MrSurface s, vec3 p, float amount) { if (gWet < 0.02) return; float n = texture2D(tNoise, p.xz * 0.021).r * 0.7 + texture2D(tNoise, p.xz * 0.09).g * 0.3, w = smoothstep(0.52, 0.62, n * amount * (0.72 + 0.42 * gWet)) * s.geoNormal.y; mrWetten(s.albedo, s.rough, s.geoNormal, 1.0); s.rough = mix(s.rough, 0.035, w); vec3 r = s.geoNormal; if (gRain > 0.02 && w > 0.1) { vec2 q = p.xz * 5.0, i = floor(q), f = fract(q) - 0.5; float h = mrHash(i), t = fract(gTime * 1.6 + h * 9.0), d = length(f) - t * 0.5, k = exp(-d * d * 260.0) * (1.0 - t) * step(h, gRain * 0.75); r = normalize(r + vec3(f.x, 0.0, f.y) * k * 1.2); } s.normal = normalize(mix(s.normal, r, w)); s.albedo *= 1.0 - 0.35 * w; }
`;
const ROAD = HEAD + /* glsl */`
uniform vec4 uProf[264];
float line(float d, float w, float aa) { return clamp((w * 0.5 - abs(d)) / aa + 0.5, 0.0, 1.0) * min(1.0, w / aa); }
float dash(float s, float on, float per, float aa) { float x = abs(fract(s / per) - 0.5) * per; return mix(clamp((on * 0.5 - x) / aa + 0.5, 0.0, 1.0), on / per, clamp(aa / per * 1.4 - 0.2, 0.0, 1.0)); }
void main() {
	int kind = int(vDat.z * 255.0 + 0.5), id = int(vDat.y * 255.0 + 0.5) * 4; float layer = floor(vDat.x * 255.0 + 0.5), extra = floor(vDat.w * 255.0 + 0.5), dist = length(vMrPos - gCamPos); vec3 gn = normalize(vN);
	vec4 A = uProf[id], B = uProf[id + 1], C = uProf[id + 2], D = uProf[id + 3]; float lat = vUv.x, s = vUv.y; vec2 w2 = kind == 1 || kind == 6 ? vMrPos.xz : vUv; float n0 = texture2D(tNoise, vMrPos.xz * 0.011).r, n1 = texture2D(tNoise, vMrPos.xz * 0.13).g;
	TexSurface t; if (dist < 90.0) t = sampleGround(layer, groundUv(layer, w2)); else { vec4 c = sampleGroundColor(layer, groundUv(layer, w2)); t = TexSurface(c.rgb, c.a, vec3(0.0, 0.0, 1.0)); }
	vec3 alb = t.color * vCol.rgb * (0.82 + 0.36 * n0); float rough = t.rough, paint = 0.0, lampE = 0.0; vec3 pc = vec3(0.78), emis = vec3(0.0); bool tunnel = kind == 5 || (kind == 0 && extra > 0.5);
	if (kind == 0 || kind == 4) {
		float ax = fwidth(lat) + 0.004, ay = fwidth(s) + 0.01, F = A.x, Bk = A.y, W = A.z, med = A.w * 0.5; int mk = int(B.x + 0.5); bool city = mk == 1, hwy = mk == 2, ctry = mk == 3, trk = mk == 4, rwy = mk == 5; if (mk == 6) city = true;
		float lanes, x; if (Bk < 0.5) { lanes = F; x = F * W * 0.5 + (D.y - D.x) * 0.5 - lat; } else if (lat < 0.0) { lanes = F; x = -lat - med; } else { lanes = Bk; x = lat - med; }
		float k = floor(x / W + 0.5), trackX = abs(abs(fract(x / W) - 0.5) - 0.23); alb *= 1.0 - 0.13 * smoothstep(0.13, 0.0, trackX) * step(0.0, x) * step(x, lanes * W) * float(mk > 0); alb *= 1.0 - 0.1 * smoothstep(0.16, 0.0, abs(fract(x / W) - 0.5)) * float(city);
		if (kind == 0) {
			float per = hwy ? 12.0 : ctry ? 9.0 : 7.5, on = hwy ? 3.6 : 3.0; if (k > 0.5 && k < lanes - 0.5 && !trk) paint = line(x - k * W, hwy ? 0.15 : 0.12, ax) * (rwy ? 0.0 : dash(s, on, per, ay));
			float el = lanes * W; if (hwy || ctry || trk) paint = max(paint, line(x - el, trk ? 0.2 : 0.15, ax)); if (city && B.w > 0.5) { paint = max(paint, line(x - el - 0.05, 0.1, ax) * 0.85); float bay = line(fract(s / 6.2) * 6.2 - 3.1, 0.1, ay) * step(el, x) * step(x, el + B.w); paint = max(paint, bay * 0.8); }
			if (Bk > 0.5) { if (A.w < 0.9 && !rwy && mk != 0) { float c = ctry ? line(abs(lat) - 0.12, 0.11, ax) * mix(dash(s + 3.0, 3.0, 9.0, ay), 1.0, step(0.5, texture2D(tNoise, vec2(s * 0.0011, float(id) * 0.13)).r) * step(0.0, lat)) : line(abs(lat) - (F + Bk > 2.5 ? 0.13 : 0.0), 0.12, ax) * (F + Bk > 2.5 ? 1.0 : dash(s, 3.0, 9.0, ay)); if (c > paint) { paint = c; pc = vec3(0.80, 0.50, 0.07); } } else if (A.w >= 0.9) { float c = line(x - 0.12, 0.13, ax); if (D.z > 0.5 && D.z < 1.5) c = max(c, line(fract((s + lat * 1.2) / 3.0) * 3.0 - 1.5, 0.35, ay + ax) * step(x, 0.0)); if (c > paint) { paint = c; pc = vec3(0.80, 0.50, 0.07); } } }
			if (rwy) { paint = max(line(lat, 0.9, ax) * dash(s, 30.0, 50.0, ay), line(abs(lat) - B.y + 1.2, 0.9, ax)); }
			if (trk) { float e = lat > 0.0 ? B.y - lat : B.z + lat, ks = step(e, 1.0); vec3 rw = mix(vec3(0.62, 0.05, 0.04), vec3(0.8), step(0.5, fract(s / 3.0))); alb = mix(alb, rw * (0.75 + 0.3 * n1), ks); rough = mix(rough, 0.55, ks); }
		} else {
			float bars = clamp((0.27 - abs(fract(lat / 1.08) - 0.5)) * 1.08 / ax + 0.5, 0.0, 1.0); float ed = lat > 0.0 ? B.y - lat : B.z + lat; paint = bars * line(s - 2.3, 3.0, ay) * step(0.3, ed); bool inb = extra < 1.5 ? lat < -med || Bk < 0.5 : lat > med; if (inb) paint = max(paint, line(s - 4.75, 0.42, ay) * step(0.2, ed));
			if (Bk > 0.5 && s > 4.2 && !inb && abs(lat) < 0.3) paint = max(paint, 0.0);
		}
		float worn = smoothstep(0.18, 0.62, n1 * 0.6 + t.color.g * 2.2 + (hwy || trk ? 0.35 : mk == 6 ? 0.0 : 0.17)); paint *= 0.25 + 0.75 * worn; alb = mix(alb, pc * (0.8 + 0.25 * n0), paint * 0.92); rough = mix(rough, 0.55, paint);
		if (gNight > 0.02 && C.x > 0.5) { float h2 = C.w * C.w, g = C.x, l0 = lat + C.y, l1 = lat - C.z, d0 = abs(fract(s / g) - 0.5) * g, d1 = (C.w < 0.0 ? d0 : (0.5 - abs(fract(s / g) - 0.5)) * g); lampE += pow(h2 / (h2 + (d0 * d0 + l0 * l0) * 1.1), 1.7); if (C.z > 0.01) lampE += pow(h2 / (h2 + (d1 * d1 + l1 * l1) * 1.1), 1.7); }
		rough = clamp(rough, 0.3, 1.0);
	} else if (kind == 2) { if (gNight > 0.02 && C.x > 0.5 && extra < 0.5) { float g = C.x, d0 = abs(fract(s / g) - (lat < 0.0 ? 0.5 : 0.0)); d0 = min(d0, 1.0 - d0) * g; lampE = 0.9 * exp(-d0 * d0 / 90.0); } if (extra > 0.5) alb *= 0.85; }
	else if (kind == 1) lampE = extra / 255.0 * 1.9;
	else if (kind == 6) { float z = line(fract((vMrPos.x + vMrPos.z) / 2.6) * 2.6 - 1.3, 0.7, fwidth(vMrPos.x) + fwidth(vMrPos.z)); alb = mix(alb, vec3(0.75), z * 0.8); }
	else if (kind == 5) { float hgt = lat; bool tile = abs(gn.y) < 0.3; alb = tile ? mix(vec3(0.62, 0.60, 0.54), vec3(0.42, 0.44, 0.42), step(hgt, 1.1)) * (0.8 + 0.3 * n1) : vec3(0.3); if (tile) { vec2 q = vec2(s, hgt) / vec2(1.2, 0.6); vec2 e = abs(fract(q) - 0.5); alb *= 1.0 - 0.3 * smoothstep(0.47, 0.5, max(e.x, e.y)) * saturate(1.5 - dist * 0.02); } if (gn.y < -0.3 && gn.y > -0.95) { float a = smoothstep(0.2, 0.12, abs(fract(s / 7.0) - 0.5)) * smoothstep(0.35, 0.2, abs(fract(lat * 0.55) - 0.5)); emis = vec3(1.0, 0.82, 0.55) * a * 7.0; } }
	if (kind == 3 && extra > 0.5) lampE = 0.35; if (dist < 90.0 && gn.y > 0.5) gn = normalize(mix(gn, frameNormal(gn, t.normal), 0.85));
	MrSurface f = mrSurface(alb, gn, rough); f.geoNormal = normalize(vN); f.ao = vCol.a; f.spec = 0.035;
	if (tunnel) { f.ao = 0.12; float pool = 0.65 + 0.5 * smoothstep(3.0, 0.0, abs(fract(s / 7.0) - 0.5) * 7.0); emis += alb * vec3(1.0, 0.78, 0.5) * pool * 0.75; gl_FragColor = vec4(mrFog(emis + alb * MR_INV_PI * mrHeadlights(vMrPos, gn), vMrPos), 1.0); return; }
	puddle(f, vMrPos, kind == 2 ? 0.93 : 1.0); f.emissive = emis + f.albedo * LAMP * lampE * gNight * 1.15; if (gWet > 0.1 && lampE > 0.01) f.emissive += LAMP * gNight * gWet * lampE * 0.12 * (1.0 - f.rough);
	gl_FragColor = vec4(mrFog(mrShade(f, vMrPos, normalize(gCamPos - vMrPos)), vMrPos), 1.0);
}`;
const LAND = HEAD + /* glsl */`
uniform sampler2D tBiome; uniform float uLut[16];
void main() {
	vec3 p = vMrPos; float dist = length(p - gCamPos); vec4 n = texture2D(tNoise, p.xz * 0.019), m = texture2D(tNoise, p.xz * 0.0021), n2 = texture2D(tNoise, p.xz * 0.11); vec3 gn = normalize(vN);
	vec2 j = (vec2(n.r, texture2D(tNoise, p.zx * 0.017 + 0.37).r) - 0.5) * 30.0 + (n2.rg - 0.5) * 6.0; ivec2 c = ivec2(clamp((p.xz + j + 4096.0) / 8.0 + 0.5, vec2(0.0), vec2(1024.0))); int b = int(texelFetch(tBiome, c, 0).r * 255.0 + 0.5); float layer = uLut[b], slope = 1.0 - gn.y; bool rock = slope > 0.24 + (n.r - 0.5) * 0.22 && b != 9;
	if (rock) layer = ${LAYERS.indexOf('cliff')}.0; if (p.y < 1.6 + n.r * 1.6 && p.y > -30.0 && b != 9 && !rock && b != 7) layer = ${LAYERS.indexOf('sand')}.0; vec2 q = rock ? vec2(abs(gn.x) > abs(gn.z) ? p.z : p.x, p.y) : p.xz; float sc = uGroundInfo[int(layer + 0.5)].x; vec2 dx = dFdx(q) * sc, dy = dFdy(q) * sc; TexSurface t;
	if (dist < 70.0) t = sampleGroundGrad(layer, q * sc, dx, dy); else { vec4 cc = textureGrad(tGroundC, vec3(q * sc, layer), dx, dy); t = TexSurface(cc.rgb, cc.a, vec3(0.0, 0.0, 1.0)); }
	vec3 alb = t.color; if (dist > 40.0) alb = mix(alb, textureGrad(tGroundC, vec3(q * sc * 0.13, layer), dx * 0.13, dy * 0.13).rgb, 0.5 * smoothstep(40.0, 160.0, dist)); alb *= 0.72 + 0.62 * m.r; bool green = b == 2 || b == 4 || b == 5 || b == 10 || b == 12; if (green && !rock) alb *= mix(vec3(1.18, 1.05, 0.72), vec3(0.72, 1.0, 0.78), n.g) * (b == 5 ? 0.8 : 1.0);
	if ((b == 6 || b == 12) && !rock) { float r = abs(fract((b == 6 ? p.x : p.z) * 0.38 + n.r * 0.3) - 0.5) * 2.0, fade = saturate(1.6 - dist * 0.006); alb *= mix(1.0, 0.72 + 0.5 * r, fade); }
	if ((b == 4 || b == 5) && !rock) alb = mix(alb, (b == 5 ? vec3(0.030, 0.052, 0.022) : vec3(0.045, 0.072, 0.022)) * (0.6 + 0.9 * n.r), smoothstep(30.0, 420.0, dist) * 0.88);
	if (p.y < 0.4) alb *= mix(0.55, 1.0, saturate((p.y + 0.6)));
	if (dist < 70.0) gn = normalize(mix(gn, rock ? normalize(gn + vec3(t.normal.x, t.normal.y, 0.0) * 0.7) : frameNormal(gn, t.normal), 0.9)); MrSurface s = mrSurface(alb, gn, max(t.rough, 0.6)); s.geoNormal = normalize(vN); s.spec = green ? 0.02 : 0.035; if (b == 9) puddle(s, p, 0.95); else mrWetten(s.albedo, s.rough, s.geoNormal, 0.4); if (b == 9) s.emissive = s.albedo * LAMP * gNight * 0.22;
	gl_FragColor = vec4(mrFog(mrShade(s, p, normalize(gCamPos - p)), p), 1.0);
}`;
const PROP = HEAD + /* glsl */`
void main() {
	int g = int(vDat.z * 255.0 + 0.5); float w = floor(vDat.w * 255.0 + 0.5); MrSurface s = mrSurface(vCol.rgb * vCol.rgb, normalize(vN), max(vDat.x, 0.12)); s.metal = vDat.y; if (g == 0) mrWetten(s.albedo, s.rough, s.normal, 0.35); float on = smoothstep(0.12, 0.35, gNight);
	if (g == 1) s.emissive = (w > 0.5 && w < 1.5 ? vec3(1.0, 0.55, 0.42) : w > 1.5 ? vec3(1.0, 0.86, 0.66) : vec3(1.0, 0.72, 0.42)) * on * 11.0;
	else if (g >= 2 && g <= 4) { float node = floor(w * 0.5), grp = mod(w, 2.0), t = mod(gTime + node + grp * 13.0, 26.0), st = t < 9.5 ? 4.0 : t < 11.5 ? 3.0 : 2.0; bool lit = abs(st - float(g)) < 0.5; s.emissive = lit ? vCol.rgb * vCol.rgb * mix(3.0, 9.0, gNight) : vec3(0.0); if (!lit) s.albedo *= 0.12; }
	else if (g == 5) s.emissive = vec3(1.0, 0.05, 0.02) * step(0.5, fract(gTime * 0.5)) * 9.0 * on; else if (g == 6) s.emissive = vCol.rgb * vCol.rgb * mix(0.5, 7.0, gNight); else if (g == 7) { vec3 v = normalize(gCamPos - vMrPos); s.emissive = vCol.rgb * mrHeadlights(vMrPos, v) * 1.6; }
	gl_FragColor = vec4(mrFog(mrShade(s, vMrPos, normalize(gCamPos - vMrPos)), vMrPos), 1.0);
}`;
const BUILD = HEAD + /* glsl */`
uniform vec4 uStyle[34]; uniform sampler2D tSigns; uniform float uDetail;
float box2(vec2 p, vec2 a, vec2 b, vec2 aa) { vec2 q = clamp((p - a) / aa + 0.5, 0.0, 1.0) * clamp((b - p) / aa + 0.5, 0.0, 1.0); return q.x * q.y; }
vec3 lampTone(float h) { return h < 0.45 ? vec3(1.0, 0.66, 0.34) : h < 0.75 ? vec3(1.0, 0.82, 0.58) : h < 0.92 ? vec3(0.8, 0.9, 1.0) : vec3(0.55, 0.75, 1.0); }
void main() {
	int st = int(vDat.x * 255.0 + 0.5), gr = int(vDat.z * 255.0 + 0.5), kind = int(vDat.w * 255.0 + 0.5); float seed = floor(vDat.y * 255.0 + 0.5), dist = length(vMrPos - gCamPos); vec3 n = normalize(vN), v = normalize(gCamPos - vMrPos), base = vCol.rgb * vCol.rgb, em = vec3(0.0); vec4 A = uStyle[min(st, 16) * 2], B = uStyle[min(st, 16) * 2 + 1]; float dirt = texture2D(tNoise, vec2(vMrPos.x + vMrPos.z, vMrPos.y) * 0.043).r, on = smoothstep(0.1, 0.6, gNight);
	MrSurface s = mrSurface(base * (0.84 + 0.3 * dirt), n, B.z);
	if (kind == 0) {
		vec2 q = vUv, aa = fwidth(q) + 1e-4; float gh = gr == 0 ? 0.0 : gr == 20 ? 5.6 : gr == 21 ? 5.0 : 4.2, y = q.y - gh, far = smoothstep(0.28, 0.75, max(aa.x / A.x, aa.y / A.y)); vec3 T = normalize(cross(vec3(0.0, 1.0, 0.0), n)); vec2 vt = vec2(dot(v, T), v.y) / max(0.18, dot(v, n)); vec3 wall = s.albedo; float glass = 0.0, h = 0.0, lit = 0.0; vec3 inside = vec3(0.0);
		// wall pattern
		int pat = int(B.y + 0.5); float fd = saturate(1.4 - dist * 0.022); if (pat == 1 && fd > 0.0) { vec2 b = q / vec2(0.24, 0.078); b.x += 0.5 * mod(floor(b.y), 2.0); vec2 e = abs(fract(b) - 0.5), ab = fwidth(b); float mort = max(smoothstep(0.44, 0.5, e.x), smoothstep(0.38, 0.5, e.y)); wall *= mix(1.0, (0.78 + 0.4 * mrHash(floor(b) + seed)), fd * saturate(1.2 - ab.y)); wall = mix(wall, vec3(0.42, 0.38, 0.34), mort * 0.5 * fd * saturate(1.0 - ab.y * 1.5)); } else if (pat == 2) { vec2 e = abs(fract(vec2(q.x / A.x, y / A.y)) - 0.5); wall *= 1.0 - 0.35 * max(smoothstep(0.485, 0.497, e.x), smoothstep(0.48, 0.495, e.y)) * (1.0 - far); } else if (pat == 3) { float r = sin(q.x * 20.9); wall *= mix(1.0, 0.8 + 0.25 * r, fd); s.metal = 0.25; n = normalize(n + T * cos(q.x * 20.9) * 0.35 * fd); } else if (pat == 4) { float r = fract(q.y / 0.19); wall *= mix(1.0, 0.72 + 0.34 * smoothstep(0.0, 0.25, r), fd); } else if (pat == 5) { vec2 e = abs(fract(q / vec2(0.3, 0.15)) - 0.5); wall *= 1.0 - 0.25 * max(smoothstep(0.45, 0.5, e.x), smoothstep(0.4, 0.5, e.y)) * fd; }
		wall *= 0.86 + 0.14 * smoothstep(0.0, 6.0, q.y); if (y < 0.0) {
			if (gr == 21) { float c = fract(q.x / 8.0) * 8.0, d = box2(vec2(c, q.y), vec2(1.6, 0.0), vec2(6.4, 4.3), aa); vec3 door = mix(vec3(0.34, 0.38, 0.4), vec3(0.42, 0.24, 0.16), step(0.6, mrHash(vec2(floor(q.x / 8.0), seed)))) * (0.8 + 0.25 * smoothstep(0.1, 0.3, abs(fract(q.y / 0.32) - 0.5))); wall = mix(wall, door, d); s.rough = mix(s.rough, 0.5, d); }
			else { float bay = gr == 20 ? 2.4 : 3.5, c = fract(q.x / bay) * bay, top = gr == 20 ? 5.0 : 3.1; h = mrHash(vec2(floor(q.x / (bay * 2.0)), seed + 3.0)); vec2 p = vec2(c, q.y), rec = p + vt * -0.0; glass = box2(rec, vec2(0.13, gr == 18 ? 0.55 : 0.12), vec2(bay - 0.13, top), aa); if (gr == 20) glass *= 1.0 - 0.7 * box2(vec2(c, abs(q.y - 2.7)), vec2(0.0, -0.05), vec2(bay, 0.05), aa); wall = mix(wall, gr == 17 || gr == 20 ? vec3(0.09, 0.1, 0.11) : gr == 18 ? base * 0.5 : vec3(0.12, 0.11, 0.13), box2(p, vec2(0.0), vec2(bay, 3.95), aa) * 0.85);
				vec2 r = p - vt * 1.6; float shelf = smoothstep(0.3, 0.5, abs(fract(r.y * 1.15 + h) - 0.5)) * 0.6 + 0.4, goods = mrHash(floor(vec2(r.x * 3.2 + seed, r.y * 2.3 + h * 7.0))), back = saturate(1.1 - r.y / 4.2); vec3 tone = gr == 19 ? mix(lampTone(h * 0.8), mix(vec3(1.0, 0.4, 0.6), vec3(0.4, 0.8, 1.0), step(0.55, h)), 0.25 + 0.55 * on) : lampTone(h * 0.8); lit = gr == 20 ? 1.0 : step(0.14, h); vec2 gf = smoothstep(0.0, 0.25, fract(vec2(r.x * 3.2 + seed, r.y * 2.3 + h * 7.0))) * smoothstep(1.0, 0.75, fract(vec2(r.x * 3.2 + seed, r.y * 2.3 + h * 7.0))); vec3 gc = mix(vec3(1.0), 0.55 + 0.6 * cos(6.28 * (goods + vec3(0.0, 0.33, 0.67))), 0.45); float ceil1 = smoothstep(2.5, 3.0, r.y) * step(0.5, fract(r.x * 0.45)); inside = tone * lit * (0.16 + 0.5 * shelf * goods * gf.x * gf.y * step(r.y, 2.2) * gc + ceil1 * 1.6) * (0.35 + 0.65 * back) * mix(0.055, 1.35, on); if (gr == 19) inside = mix(inside, inside * vec3(1.0, 0.8, 0.8), on); }
		} else {
			vec2 c = vec2(q.x / A.x, y / A.y), id = floor(c), p = fract(c), ap = aa / A.xy; h = mrHash(id + seed * 1.37); float h2 = mrHash(id.yx + seed * 2.1), x0 = (1.0 - A.z) * 0.5; vec2 lo = vec2(x0, B.x), hi = vec2(1.0 - x0, min(B.x + A.w, 0.985)); glass = box2(p, lo, hi, ap); float depth = pat == 6 ? 0.04 : 0.17;
			if (dist < 160.0 && pat != 6) { vec2 r = p - vt * depth / A.xy; float in2 = box2(r, lo, hi, ap); float frame = glass * (1.0 - in2); wall = mix(wall, wall * (vt.y > 0.0 ? 0.55 : 0.8), frame); glass *= in2; vec2 e = abs(fract((r - lo) / (hi - lo) * vec2(2.0, 1.0)) - 0.5) * vec2(0.5, 1.0) * (hi - lo) * A.xy; float bars = smoothstep(0.05, 0.03, min(0.25 * (hi.x - lo.x) * A.x - e.x + 0.0, 1.0)) ; bars = max(bars, smoothstep(0.055, 0.035, 0.5 * (hi.y - lo.y) * A.y - e.y)); wall = mix(wall, vec3(0.72, 0.71, 0.68) * (st == 5 || st == 6 || st == 11 ? 0.25 : 1.0), bars * glass); glass *= 1.0 - bars * 0.9; float sill = box2(p, vec2(lo.x - 0.03, lo.y - 0.05), vec2(hi.x + 0.03, lo.y), ap); wall = mix(wall, wall * 1.25 + 0.05, sill); }
			lit = step(1.0 - B.w * mix(1.0, 0.6, step(0.9, gNight)), h); float blind = step(0.55, h2) * step(p.y, 1.0) * smoothstep(0.0, 0.02, p.y - mix(hi.y, lo.y, h2 * h2)); vec2 r = p - vt * 0.5 / A.xy; vec3 tone = lampTone(h2); inside = tone * lit * on * (0.35 + 0.75 * smoothstep(0.1, 0.9, r.y)) * (0.6 + 0.8 * fract(h * 37.0)) * (1.0 - 0.45 * blind); wall = wall; if (blind > 0.5 && lit < 0.5) inside += vec3(0.10, 0.095, 0.085) * (gSkyColor + gSunColor * 0.1) * 0.35;
			float area = A.z * A.w; glass = mix(glass, area, far); if (far > 0.5) inside = mix(inside, tone * on * B.w * 0.42, far * 0.6);
		}
		vec3 tint = st == 0 ? vec3(0.035, 0.07, 0.10) : st == 1 ? vec3(0.02, 0.022, 0.026) : vec3(0.025, 0.03, 0.034); s.albedo = mix(wall, tint, glass); s.rough = mix(B.z, 0.06, glass); s.spec = mix(0.04, st <= 1 ? 0.13 : 0.075, glass); s.metal *= 1.0 - glass; if (glass > 0.3 && dist < 400.0) n = normalize(n + (vec3(mrHash(floor(vec2(vUv.x / A.x, (vUv.y - gh) / A.y)) + 0.5), mrHash(floor(vec2(vUv.x / A.x, (vUv.y - gh) / A.y)) + 7.5), 0.5) - 0.5) * 0.022); s.normal = n; em = inside * glass * 1.05; em += s.albedo * LAMP * gNight * 0.75 * exp(-max(vUv.y, 0.0) / 5.5) * float(st < 14);
		if (gr == 19) em += s.albedo * mix(vec3(1.0, 0.25, 0.55), vec3(0.2, 0.65, 1.0), mrHash(vec2(seed, 5.0))) * gNight * 1.1 * exp(-abs(vUv.y - 5.0) / 6.0);
	} else if (kind == 1) { bool gable = st >= 12; if (gable) { float r = vDat.z > 0.0 ? sin(vUv.x * 18.0) * 0.5 + 0.5 : smoothstep(0.0, 0.2, fract(vUv.y / 0.34)); s.albedo = base * mix(0.85, 0.65 + 0.45 * r, saturate(1.3 - dist * 0.02)) * (0.8 + 0.4 * dirt); s.rough = vDat.z > 0.0 ? 0.45 : 0.85; } else { float gl = seed < 128.0 ? ${LAYERS.indexOf('roof_gravel')}.0 : ${LAYERS.indexOf('roof_tar')}.0; vec4 c = sampleGroundColor(gl, groundUv(gl, vMrPos.xz)); s.albedo = c.rgb * vCol.rgb; s.rough = c.a; } }
	else if (kind == 3 || kind == 7) { vec3 c = texture2D(tSigns, vUv).rgb; s.albedo = c * 0.65; s.rough = 0.4; float fl = seed > 236.0 ? step(0.12, fract(gTime * 7.0 + sin(gTime * 3.0))) : 1.0; em = c * c * mix(0.12, kind == 7 ? 2.4 : st == 19 ? 5.5 : 2.8, on) * fl; }
	else if (kind == 4) { em = base * mix(0.3, 7.0, on); } else if (kind == 5) { s.metal = 0.35; s.rough = 0.5; } else if (kind == 6) { s.albedo = base * 0.3; s.rough = 0.08; s.spec = 0.08; }
	s.geoNormal = normalize(vN); s.ao = vCol.a; if (kind != 3) mrWetten(s.albedo, s.rough, s.geoNormal, 0.5); s.emissive = em; gl_FragColor = vec4(mrFog(mrShade(s, vMrPos, v), vMrPos), 1.0);
}`;
const LEAF = /* glsl */`
#include <common>
#include <mr_pars_fragment>
varying vec3 vN; varying vec2 vUv; varying vec4 vCol; flat varying vec4 vDat; uniform sampler2D tLeaf;
void main() {
	vec4 c = texture2D(tLeaf, vUv); if (c.a < 0.45) discard; vec3 n = normalize(vN), v = normalize(gCamPos - vMrPos), alb = c.rgb * vCol.rgb; float nl = saturate(dot(n, gSunDir) * 0.6 + 0.4), sh = mrSunShadow(vMrPos, n), back = pow(saturate(dot(-v, gSunDir)), 4.0);
	vec3 e = gSunColor * sh * (nl + 0.9 * back * vec3(1.1, 1.2, 0.4)) + mix(gGroundColor, gSkyColor, n.y * 0.5 + 0.5) * vCol.a + mrHeadlights(vMrPos, v) * 0.8 + mrPoints(vMrPos, n) + vec3(1.0, 0.7, 0.4) * gNight * 0.10 * smoothstep(60.0, 5.0, vMrPos.y);
	gl_FragColor = vec4(mrFog(alb * e * MR_INV_PI, vMrPos), 1.0);
}`;
const WATER = HEAD + /* glsl */`
void main() {
	vec3 p = vMrPos, v = gCamPos - p; float d = length(v); v /= d; float f = saturate(1.0 - d / 2600.0); vec2 w = gWind.xy * gTime; vec3 a = texture2D(tNoise, p.xz * 0.013 + w * 0.006).rgb, b = texture2D(tNoise, p.zx * 0.047 - w * 0.016).rgb, c = texture2D(tNoise, p.xz * 0.17 + w * 0.05).rgb;
	vec2 g = (a.rg - 0.5) * 0.16 + (b.rg - 0.5) * 0.16 + (c.rg - 0.5) * 0.13 * f; vec3 n = normalize(vec3(g.x, 1.0, g.y)); vec3 deep = mix(vec3(0.006, 0.05, 0.075), vec3(0.02, 0.14, 0.15), saturate(vCol.r)); float fr = 0.02 + 0.98 * pow(1.0 - saturate(dot(n, v)), 5.0); vec3 r = reflect(-v, n); r.y = abs(r.y);
	vec3 h = normalize(v + gSunDir); float sp = pow(saturate(dot(n, h)), mix(120.0, 420.0, f)) * 5.0; vec3 col = deep * (gSkyColor * 0.36 + gSunColor * 0.12) + mrSkyReflect(r, 0.08) * fr + gSunColor * sp * mrSunShadow(p, vec3(0.0, 1.0, 0.0)) * (0.3 + fr); float foam = smoothstep(0.62, 0.95, vCol.g + (b.g - 0.5) * 0.7) ; col = mix(col, vec3(0.75) * (gSkyColor + gSunColor * 0.6) * MR_INV_PI, foam * 0.75); col += vec3(1.0, 0.65, 0.35) * gNight * vCol.b * (0.02 + 0.5 * fr * c.r);
	gl_FragColor = vec4(mrFog(col, p), mix(0.86, 1.0, saturate(d * 0.02)));
}`;
const NEAR = `if (dat.y > 0.0) { vec3 wp = (modelMatrix * vec4(position, 1.0)).xyz; transformed += mrWindSway(wp, dat.y * 0.9); }`;

export interface WorldMaterials { land: ShaderMaterial; road: ShaderMaterial; prop: ShaderMaterial; build: ShaderMaterial; leaf: ShaderMaterial; water: ShaderMaterial; landFar: ShaderMaterial; roadFar: ShaderMaterial; buildFar: ShaderMaterial; leafFar: ShaderMaterial; propFar: ShaderMaterial; leafTex: Texture; mask: DataTexture; ready: Promise<unknown> }
export function worldMaterials(gl: WebGLRenderer, I: Island, signs: Texture): WorldMaterials {
  const ground = loadArray(gl, 'ground', { layers: LAYERS }), tNoise = { value: loadTexture(gl, 'assets/world/noise.webp', { srgb: false, wrap: 'repeat', compress: false, priority: 95 }) }, leafTex = loadTexture(gl, 'assets/world/leaves.webp', { alphaTest: 0.45, cells: [4, 2], priority: 90, max: 2048 });
  const biome = new DataTexture(I.biome, TN, TN, RedFormat); biome.magFilter = biome.minFilter = NearestFilter; biome.unpackAlignment = 1; biome.needsUpdate = true; const mask = new DataTexture(new Uint8Array(1024), 32, 32, RedFormat); mask.unpackAlignment = 1; mask.needsUpdate = true;
  const MK: Record<string, number> = { none: 0, city: 1, highway: 2, country: 3, track: 4, runway: 5, old: 6 }, MD: Record<string, number> = { none: 0, paint: 1, curb: 2, planted: 3, barrier: 4 }, prof: Vector4[] = []; for (const p of I.profiles) { const [g, r, l, h] = lampLayout(p); prof.push(new Vector4(p.lanesF, p.lanesB, p.laneW, p.median), new Vector4(MK[p.marking], p.wL, p.wR, p.parking), new Vector4(g, r, l, h), new Vector4(p.shoulderL, p.shoulderR, MD[p.medianKind], 0)); }
  const LUT = ['sand', 'sand', 'grass', 'grass_dry', 'forest', 'forest', 'field', 'rock', 'gravel', 'concrete_slabs', 'grass', 'gravel', 'grass', 'sand', 'grass', 'grass'].map((n) => LAYERS.indexOf(n)), st: Vector4[] = STYLES.flatMap((s) => [new Vector4(s[0], s[1], s[2], s[3]), new Vector4(s[4], s[5], s[6], s[7])]);
  const make = (name: string, frag: string, u: Record<string, { value: unknown }>, far = false, o: object = {}, body = ''): ShaderMaterial => patch(new ShaderMaterial({ name: name + (far ? ' far' : ''), uniforms: { ...ground.uniforms, tNoise, tMask: { value: mask }, uTile: { value: new Vector2() }, ...u } as any, vertexShader: VERT('', body), fragmentShader: frag, defines: far ? { FAR: 1 } : {}, ...o }));
  const ur = { uProf: { value: prof } }, ul = { tBiome: { value: biome }, uLut: { value: LUT } }, ub = { uStyle: { value: st }, tSigns: { value: signs }, uDetail: { value: 1 } }, uf = { tLeaf: { value: leafTex } };
  return { land: make('land', LAND, ul), road: make('road', ROAD, ur), prop: make('prop', PROP, {}), build: make('buildings', BUILD, ub), leaf: make('leaves', LEAF, uf, false, { side: DoubleSide }, NEAR), water: make('water', WATER, {}, false, { transparent: true }), landFar: make('land', LAND, ul, true), roadFar: make('road', ROAD, ur, true), buildFar: make('buildings', BUILD, ub, true), leafFar: make('leaves', LEAF, uf, true, { side: DoubleSide }), propFar: make('prop', PROP, {}, true), leafTex, mask, ready: ground.ready };
}
