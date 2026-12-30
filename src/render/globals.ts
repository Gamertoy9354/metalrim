// Shared render state. Every system writes into the holders of G, every material reads them through one uniform buffer.
//
//   TypeScript   G.wet.value = 0.6;   G.sunColor.value.setRGB(3.4, 3.1, 2.7);
//   GLSL         #include <mr_pars_fragment>   ->   gWet, gSunColor, mrFog(color, worldPos), mrShade(surface, worldPos, viewDir) ...
//
// Why a uniform buffer: 45 programs x 25 shared uniforms would cost ~1000 GL calls per frame; one 1 KB upload per pass costs nothing.
// The buffer sits at binding point 0, the default of every program, so programs need no set-up. Do not use three's UniformsGroup.
//
// Units: light colours are irradiance (a white surface facing gSunColor = 3.14 has radiance 1), sky and fog colours are radiance.
// Exposure 1 shows radiance 1 as bright white paper. A sunny noon is about sun 3.6, sky 1.1, ground 0.35.
import { Color, Matrix4, ShaderChunk, Vector2, Vector3, Vector4, type Camera, type Object3D, type Scene, type Texture, type WebGLRenderer } from 'three';

export interface Holder<T> { value: T }
const U = <T>(value: T): Holder<T> => ({ value });
const four = <T>(f: () => T): T[] => [f(), f(), f(), f()];

/** Object layers. The first four are the contract of ARCHITECTURE.md; the shadow bits are set through castShadow() in shadows.ts. */
export const LAYER = { main: 0, noReflect: 1, fx: 2, noShadow: 3, shadowNear: 4, shadowMid: 5, shadowFar: 6 } as const;

export const G = {
  /* clock and camera: written by the pipeline for every pass */
  time: U(0), frame: U(0), delta: U(0),
  camPos: U(new Vector3()), camDir: U(new Vector3(0, 0, -1)), screen: U(new Vector4(1280, 720, 1 / 1280, 1 / 720)), depth: U(new Vector4(0.12, 9000, 0, 1)),
  /* sun or moon, sky, weather: written by the environment */
  sunDir: U(new Vector3(0.45, 0.72, 0.53).normalize()),           // unit vector towards the light
  sunColor: U(new Color(3.5, 3.15, 2.7)),                          // irradiance
  shadowStrength: U(1),                                            // 0 = no sun shadows (overcast), 1 = full
  skyColor: U(new Color(0.95, 1.1, 1.35)), groundColor: U(new Color(0.42, 0.38, 0.33)),   // hemisphere irradiance from above / below
  zenith: U(new Color(0.22, 0.4, 0.78)),                           // sky radiance straight up, for reflections
  /** What stands around the camera and hides the horizon in reflections: mean facade radiance (rgb) and its height as sin(elevation) (w): 0 = open country, 0.35 = downtown. */
  skyline: U(new Vector4(0.2, 0.19, 0.18, 0)),
  night: U(0), wet: U(0), rain: U(0),                              // 0..1
  /* fog = colour of the horizon. density in 1/m at height `base`, halved every 0.69 / falloff metres above it; haze ignores height */
  fogColor: U(new Color(0.62, 0.74, 0.9)), fogSunColor: U(new Color(0.55, 0.42, 0.26)), fogSunSharp: U(9),
  fogDensity: U(0.00022), fogFalloff: U(0.012), fogBase: U(0), fogHaze: U(0.00007), fogEnd: U(new Vector2(0, 0)),   // fogEnd: start, end of a fade to pure fog (0, 0 = none)
  fogSpread: U(new Vector3(0.82, 1, 1.22)),                        // extinction per channel: > 1 fades sooner (blue distance)
  wind: U(new Vector4(0.8, 0.6, 0.35, 0.3)),                       // direction x, z (unit), strength 0..1, gustiness 0..1
  /* light map at night: written by lightmap.ts, see provideLightMap() */
  lightMapA: U<Texture | null>(null), lightMapB: U<Texture | null>(null), lightRectA: U(new Vector4(0, 0, 1, 0)), lightRectB: U(new Vector4(0, 0, 1, 0)),
  lightMapOn: U(0), lightParams: U(new Vector4()),
  /* the player's headlights: use setHeadlights() */
  headPos: U(new Vector3()), headDir: U(new Vector3(0, 0, 1)), headLeft: U(new Vector3(1, 0, 0)), headHalf: U(0.7),
  headColor: U(new Color(1, 0.96, 0.88)), headLow: U(0), headHigh: U(0), headRange: U(140),
  /* the four strongest dynamic lights: use points.add() */
  pointPos: U(four(() => new Vector4())), pointColor: U(four(() => new Vector4())), pointCount: U(0),
  /* sun shadows: written by shadows.ts. Cascades: 0 near (moving things), 1 mid, 2 far (static world), 3 / 4 the previous mid / far while they cross-fade.
     rows = world -> cascade space (x, y in -1..1, depth), rect = centre uv + half size uv inside its texture */
  shadowNearMap: U<Texture | null>(null), shadowMap: U<Texture | null>(null), shadowOn: U(0), shadowRows: U(new Float32Array(60)),
  shadowRects: U([...four(() => new Vector4()), new Vector4()]), shadowPx: U(new Vector4()), shadowOffset: U(new Vector4()), shadowFade: U(new Vector2(1, 1)), caster: U(new Matrix4()),
  /** Copy of the depth buffer for soft particles (LAYER.fx materials only), see mr_pars_soft. */
  sceneDepth: U<Texture | null>(null),
  /** Eight free slots for values shared between modules (gUser[i] in GLSL). Taken so far: none. Claim one in docs/modules. */
  user: U([...four(() => new Vector4()), ...four(() => new Vector4())]),
};

/* ------------------------------------------------ GLSL ------------------------------------------------ */
const GLOBALS = /* glsl */`
layout(std140) uniform MetalRim {
	vec4 mrClock; vec4 mrCam; vec4 mrCamDir; vec4 mrScreen; vec4 mrDepth;
	vec4 mrSun; vec4 mrSunCol; vec4 mrSkyCol; vec4 mrGroundCol; vec4 mrZenithCol; vec4 mrSkyline;
	vec4 mrFogCol; vec4 mrFogSun; vec4 mrFogShape; vec4 mrFogTint; vec4 mrWindP;
	vec4 mrLampPos; vec4 mrLampDir; vec4 mrLampLeft; vec4 mrLampCol;
	vec4 mrPointPos[4]; vec4 mrPointCol[4]; vec4 mrCounts;
	vec4 mrLightRect[2]; vec4 mrLightP;
	vec4 mrShadowRow[15]; vec4 mrShadowRect[5]; vec4 mrShadowPx; vec4 mrShadowOff; vec4 mrShadowMix;
	mat4 mrCaster;
	vec4 mrUser[8];
};
#define gTime mrClock.x
#define gFrame mrClock.y
#define gDelta mrClock.z
#define gCamPos mrCam.xyz
#define gCamDir mrCamDir.xyz
#define gScreen mrScreen
#define gSunDir mrSun.xyz
#define gSunColor mrSunCol.rgb
#define gNight mrSunCol.w
#define gSkyColor mrSkyCol.rgb
#define gWet mrSkyCol.w
#define gGroundColor mrGroundCol.rgb
#define gRain mrGroundCol.w
#define gZenith mrZenithCol.rgb
#define gFogColor mrFogCol.rgb
#define gWind mrWindP
#define gUser mrUser
`;
const BLOCK_VEC4 = 16 + 4 + 9 + 3 + 23 + 4 + 8;

const MATH = /* glsl */`
#ifndef saturate
#define saturate( a ) clamp( a, 0.0, 1.0 )
#endif
#define MR_PI 3.14159265
#define MR_INV_PI 0.31830989
// Far plane for the sky: gl_Position.z = MR_FAR_Z(gl_Position.w). The depth buffer is reversed (1 near, 0 far) where the browser allows it.
#ifdef USE_REVERSED_DEPTH_BUFFER
#define MR_FAR_Z(w) 0.0
#else
#define MR_FAR_Z(w) ((w) * 0.999999)
#endif
float mrHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float mrNoise(vec2 p) {                              // value noise 0..1
	vec2 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f);
	return mix(mix(mrHash(i), mrHash(i + vec2(1.0, 0.0)), f.x), mix(mrHash(i + vec2(0.0, 1.0)), mrHash(i + 1.0), f.x), f.y);
}
float mrIgn(vec2 px) { return fract(52.9829189 * fract(dot(px, vec2(0.06711056, 0.00583715)))); }   // interleaved gradient noise for dithering
float mrLinearDepth(float d) { return 1.0 / (d * mrDepth.z + mrDepth.w); }                         // depth buffer value -> metres along the view axis
// Sway for foliage, cables, flags. flex = metres of travel at the tip in a strong wind.
vec3 mrWindSway(vec3 p, float flex) {
	float t = gTime, ph = dot(p.xz, vec2(0.11, 0.07));
	float gust = 0.55 + 0.45 * sin(t * 0.7 + dot(p.xz, gWind.xy) * 0.035) * gWind.w + 0.25 * sin(t * 1.9 + ph);
	float wob = sin(t * 3.1 + ph * 9.0 + p.y * 0.6);
	return vec3(gWind.x, 0.0, gWind.y) * (flex * gWind.z * (gust + 0.3 * wob)) + vec3(-gWind.y, 0.12 * wob, gWind.x) * (flex * gWind.z * 0.22 * sin(t * 2.3 + ph * 5.0));
}
`;

const FOG = /* glsl */`
// Colour of the air in a direction. The sky must use the same function at the horizon, then distance and sky melt together.
vec3 mrFogColor(vec3 dir) { return gFogColor + mrFogSun.rgb * exp2((dot(dir, gSunDir) - 1.0) * mrFogSun.w); }
// v = world position - camera, d = its length. Analytic integral of an exponential height fog plus uniform haze.
vec3 mrTransmittance(vec3 v, float d) {
	float k = max(v.y * mrFogShape.x, -14.0);
	float f = abs(k) > 0.004 ? (1.0 - exp(-k)) / k : 1.0 - 0.5 * k;
	float e = saturate((d - mrFogShape.y) * mrFogShape.z);
	return exp(-d * (mrCam.w * f + mrFogCol.w) * mrFogTint.rgb) * (1.0 - e * e);
}
vec3 mrFog(vec3 color, vec3 worldPos) {
	vec3 v = worldPos - gCamPos; float d = length(v); vec3 t = mrTransmittance(v, d);
	return color * t + mrFogColor(v / max(d, 1e-3)) * (1.0 - t);
}
// For additive blending: light is swallowed by the air, nothing is added.
vec3 mrFogAdd(vec3 color, vec3 worldPos) { vec3 v = worldPos - gCamPos; return color * mrTransmittance(v, length(v)); }
// What a surface sees of its surroundings in direction dir: zenith, horizon (= fog), the town in front of it, ground. rough 0..1 blurs the borders.
vec3 mrSkyReflect(vec3 dir, float rough) {
	float up = dir.y, soft = 0.05 + 0.75 * rough * rough, h = mrSkyline.w;
	vec3 sky = mix(mrFogColor(dir), gZenith, sqrt(saturate(up)) * 0.92);
	sky = mix(sky, mrSkyline.rgb, saturate(h * 8.0) * (1.0 - smoothstep(h - soft, h + soft, up)));
	return mix(gGroundColor * MR_INV_PI, sky, smoothstep(-soft, soft, up));
}
`;

const SHADOW = /* glsl */`
uniform highp sampler2DShadow mrShadowNear;          // moving casters, redrawn every frame
uniform highp sampler2DShadow mrShadowStatic;        // the world, cached: [mid A][mid B] / [far A][far B]
#ifndef MR_TAPS
#define MR_TAPS 1
#endif
#if MR_TAPS == 1
float mrPcf(highp sampler2DShadow map, vec2 px, vec3 q) { return textureLod(map, q, 0.0); }
#elif MR_TAPS == 4
// 3 x 3 tent out of 4 bilinear comparisons (Castano, "Shadow mapping summary").
float mrPcf(highp sampler2DShadow map, vec2 px, vec3 q) {
	vec2 t = q.xy / px, b = floor(t + 0.5), s = t + 0.5 - b; b = (b - 0.5) * px;
	vec2 w0 = 3.0 - 2.0 * s, w1 = 1.0 + 2.0 * s, o0 = ((2.0 - s) / w0 - 1.0) * px, o1 = (s / w1 + 1.0) * px;
	return (w0.x * w0.y * textureLod(map, vec3(b + o0, q.z), 0.0) + w1.x * w0.y * textureLod(map, vec3(b.x + o1.x, b.y + o0.y, q.z), 0.0)
		+ w0.x * w1.y * textureLod(map, vec3(b.x + o0.x, b.y + o1.y, q.z), 0.0) + w1.x * w1.y * textureLod(map, vec3(b + o1, q.z), 0.0)) * 0.0625;
}
#else
// 5 x 5 tent out of 9 bilinear comparisons.
float mrPcf(highp sampler2DShadow map, vec2 px, vec3 q) {
	vec2 t = q.xy / px, b = floor(t + 0.5), s = t + 0.5 - b; b = (b - 0.5) * px;
	vec2 w0 = 4.0 - 3.0 * s, w1 = vec2(7.0), w2 = 1.0 + 3.0 * s;
	vec2 o0 = b + ((3.0 - 2.0 * s) / w0 - 2.0) * px, o1 = b + ((3.0 + s) / w1) * px, o2 = b + (s / w2 + 2.0) * px;
	float r = w0.y * (w0.x * textureLod(map, vec3(o0, q.z), 0.0) + w1.x * textureLod(map, vec3(o1.x, o0.y, q.z), 0.0) + w2.x * textureLod(map, vec3(o2.x, o0.y, q.z), 0.0));
	r += w1.y * (w0.x * textureLod(map, vec3(o0.x, o1.y, q.z), 0.0) + w1.x * textureLod(map, vec3(o1, q.z), 0.0) + w2.x * textureLod(map, vec3(o2.x, o1.y, q.z), 0.0));
	r += w2.y * (w0.x * textureLod(map, vec3(o0.x, o2.y, q.z), 0.0) + w1.x * textureLod(map, vec3(o1.x, o2.y, q.z), 0.0) + w2.x * textureLod(map, vec3(o2, q.z), 0.0));
	return r * (1.0 / 144.0);
}
#endif
// World -> cascade i: xy in -1..1, z = depth. w = receiver, already pushed off its surface.
vec3 mrToCascade(int i, vec4 w) { return vec3(dot(mrShadowRow[i * 3], w), dot(mrShadowRow[i * 3 + 1], w), dot(mrShadowRow[i * 3 + 2], w)); }
vec3 mrAtlas(int i, vec3 q) { return vec3(mrShadowRect[i].xy + q.xy * mrShadowRect[i].zw, q.z); }
float mrOutside(vec3 q) { return max(abs(q.x), abs(q.y)); }
// The static world: mid cascade around the camera, far cascade beyond, both cross-faded with their predecessor right after a refresh.
float mrShadowFar(vec4 w) {
	vec3 q = mrToCascade(2, w); float m = mrOutside(q), s = 1.0;
	if (m < 1.0) s = mix(mrPcf(mrShadowStatic, mrShadowPx.xy, mrAtlas(2, q)), 1.0, smoothstep(0.84, 1.0, m));
	if (mrShadowMix.y < 1.0) { vec3 o = mrToCascade(4, w); if (mrOutside(o) < 0.99) s = mix(mrPcf(mrShadowStatic, mrShadowPx.xy, mrAtlas(4, o)), s, mrShadowMix.y); }
	return s;
}
float mrShadowWorld(vec3 p, vec3 lift) {
	vec4 w = vec4(p + lift * mrShadowOff.y, 1.0); vec3 q = mrToCascade(1, w); float m = mrOutside(q), f = smoothstep(0.88, 1.0, m), s = 1.0;
	if (m < 1.0) {
		s = mrPcf(mrShadowStatic, mrShadowPx.xy, mrAtlas(1, q));
		if (mrShadowMix.x < 1.0) { vec3 o = mrToCascade(3, w); if (mrOutside(o) < 0.99) s = mix(mrPcf(mrShadowStatic, mrShadowPx.xy, mrAtlas(3, o)), s, mrShadowMix.x); }
	}
	if (f > 0.0) s = mix(s, mrShadowFar(vec4(p + lift * mrShadowOff.z, 1.0)), f);
	return s;
}
// Visibility of the sun or moon at a point, 0 = shadow. n = geometric normal (not the normal-mapped one).
float mrSunShadow(vec3 p, vec3 n) {
	if (mrShadowPx.w <= 0.0) return 1.0;
	vec3 lift = n * (1.35 - saturate(dot(n, gSunDir)));   // push the receiver off its surface, further at grazing light
	float s = mrShadowWorld(p, lift); vec3 q = mrToCascade(0, vec4(p + lift * mrShadowOff.x, 1.0)); float m = mrOutside(q);
	if (m < 1.0 && s > 0.0) s = min(s, mix(mrPcf(mrShadowNear, mrShadowPx.zz, mrAtlas(0, q)), 1.0, smoothstep(0.82, 1.0, m)));
	return 1.0 - mrShadowPx.w * (1.0 - s);
}
`;

const LOCAL = /* glsl */`
// The player's two headlights as irradiance on a surface. ECE low beam: flat cut-off left of the axis, 15 degree kink towards the kerb.
vec3 mrHeadlights(vec3 p, vec3 n) {
	float low = mrLampDir.w, high = mrLampLeft.w;
	if (low + high <= 0.0) return vec3(0.0);
	vec3 d = p - mrLampPos.xyz; float z = dot(d, mrLampDir.xyz);
	if (z < 0.08 || z > mrLampCol.w) return vec3(0.0);
	float x = dot(d, mrLampLeft.xyz), y = dot(d, cross(mrLampDir.xyz, mrLampLeft.xyz)), iz = 1.0 / z;
	vec2 h = vec2(x - mrLampPos.w, x + mrLampPos.w) * iz; float v = y * iz;             // tangents seen from the left and the right lamp
	vec2 cut = -0.0105 + 0.268 * clamp(-h - 0.004, 0.0, 0.13), below = cut - v;          // + = under the cut-off
	vec2 h2 = h * h, edge = smoothstep(-0.0035, 0.0065, below);
	vec2 beam = edge * (3.4 * exp(-h2 * 2.7 - below * 2.2) + 13.0 * exp(-h2 * 26.0 - below * 19.0)) + 0.05 * exp(-h2 * 2.0 - v * v * 9.0);
	vec2 far = (26.0 * exp(-h2 * 60.0 - v * v * 260.0) + 3.0 * exp(-h2 * 9.0 - v * v * 40.0)) * high;
	float r2 = dot(d, d), fade = 1.0 - z / mrLampCol.w, e = dot(beam * low + far, vec2(1.0));
	float nl = saturate(-dot(n, d) * inversesqrt(r2) * 0.65 + 0.35) * step(-0.12, -dot(n, d));   // softened: asphalt at grazing angles scatters towards the driver
	return mrLampCol.rgb * (e * nl * fade * fade * smoothstep(0.08, 1.6, z) * 400.0 / (400.0 + r2));     // flatter than 1 / r2: what the eye makes of it
}
// Dynamic light i: returns its colour x attenuation at p, L = unit vector towards it.
vec3 mrPoint(int i, vec3 p, out vec3 L) {
	vec3 d = mrPointPos[i].xyz - p; float r2 = dot(d, d), q = r2 * mrPointPos[i].w, w = saturate(1.0 - q * q);
	L = d * inversesqrt(max(r2, 1e-4)); return mrPointCol[i].rgb * (w * w / (r2 + 0.8));
}
vec3 mrPoints(vec3 p, vec3 n) {
	vec3 e = vec3(0.0);
	for (int i = 0; i < 4; i++) { if (float(i) >= mrCounts.x) break; vec3 L; vec3 c = mrPoint(i, p, L); e += c * saturate(dot(n, L) * 0.85 + 0.15); }
	return e;
}
`;

const LIGHTMAP_STUB = /* glsl */`
// Replaced by lightmap.ts through provideLightMap(). Irradiance of all street lamps, neon and shop light at a point; radiance along a reflected ray.
vec3 mrLightMap(vec3 p, vec3 n) { return vec3(0.0); }
vec3 mrLightMapSpec(vec3 p, vec3 dir, float rough) { return vec3(0.0); }
`;

const SHADE = /* glsl */`
// mrSkyReflect() with single buildings that slide past while the camera moves: the reflection of a street in glossy paint and glass, without a reflection probe.
vec3 mrCityReflect(vec3 dir, float rough) {
	float a = atan(dir.z, dir.x) * 5.5 + dot(gCamPos.xz, vec2(0.031, 0.043)), cell = floor(a), f = a - cell, blur = saturate(rough * 2.5 + length(fwidth(dir)) * 1.6), soft = 0.02 + 0.3 * blur;
	float r0 = mrHash(vec2(cell, 3.0)), r1 = mrHash(vec2(cell + 1.0, 3.0)), r = mix(r0, r1, smoothstep(0.96 - blur * 0.9, 1.0, f)), up = dir.y, h = mrSkyline.w * (0.25 + 1.5 * r * r), wall = saturate(mrSkyline.w * 8.0);
	vec3 sky = mix(mrFogColor(dir), gZenith, sqrt(saturate(up)) * 0.92), town = mrSkyline.rgb * (0.45 + 1.1 * fract(r * 7.3)) * (0.75 + 0.5 * saturate(up / max(h, 0.02)));
	sky = mix(sky, town, wall * (1.0 - smoothstep(h - soft, h + soft, up)));
	return mix(gGroundColor * MR_INV_PI * 0.8, sky, smoothstep(-soft, soft, up));
}
// Rain on a surface. porosity: 1 asphalt, concrete, cloth .. 0 metal, glass, paint. Darkens what soaks up water and makes everything smoother.
void mrWetten(inout vec3 albedo, inout float rough, vec3 n, float porosity) {
	float w = gWet * saturate(n.y * 1.3 + 0.45);
	albedo *= 1.0 - 0.48 * w * porosity; rough = mix(rough, 0.06 + rough * 0.22, w * (0.55 + 0.45 * saturate(n.y)));
}
// Pre-integrated specular (Karis, "Physically based shading on mobile").
vec2 mrEnvBrdf(float rough, float nv) {
	vec4 r = rough * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
	return vec2(-1.04, 1.04) * (min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y) + r.zw;
}
// GGX with the visibility term folded in; good enough for sun and point highlights and three times cheaper than the full model.
float mrSpec(float rough, float nh, float lh) {
	float a = rough * rough, a2 = a * a + 1e-5, d = nh * nh * (a2 - 1.0) + 1.0;
	return min(a2 / (d * d * max(0.1, lh * lh) * (rough * 4.0 + 2.0)), 60.0) * MR_INV_PI;
}
struct MrSurface {
	vec3 albedo; vec3 normal; vec3 geoNormal;       // world space, unit length. geoNormal without normal map: used for the shadow offset
	float rough; float metal; float ao; vec3 emissive;
	float spec;                                      // F0 of the dielectric part, 0.04 for almost everything, 0 switches highlights off
};
MrSurface mrSurface(vec3 albedo, vec3 normal, float rough) { return MrSurface(albedo, normal, normal, rough, 0.0, 1.0, vec3(0.0), 0.04); }
// The complete lighting model for ShaderMaterials. v = unit vector from the surface to the camera. Fog is separate: mrFog(mrShade(...), p).
vec3 mrShade(MrSurface s, vec3 p, vec3 v) {
	vec3 diff = s.albedo * (1.0 - s.metal), f0 = mix(vec3(s.spec), s.albedo, s.metal), n = s.normal;
	float nv = saturate(dot(n, v)), nl = dot(n, gSunDir), gl = dot(s.geoNormal, gSunDir); vec3 c = s.emissive;
	if (nl > 0.0 && gl > 0.0) {
		vec3 e = gSunColor * (nl * mrSunShadow(p, s.geoNormal)); vec3 h = normalize(v + gSunDir);
		c += e * (diff * MR_INV_PI + f0 * mrSpec(max(s.rough, 0.06), saturate(dot(n, h)), saturate(dot(v, h))));
	}
	vec3 ambient = mix(gGroundColor, gSkyColor, n.y * 0.5 + 0.5) * s.ao + mrLightMap(p, n) + mrHeadlights(p, n);
	c += ambient * diff * MR_INV_PI;
	if (s.spec > 0.0 || s.metal > 0.0) {
		vec3 r = reflect(-v, n); vec2 ab = mrEnvBrdf(s.rough, nv);
		c += (mrSkyReflect(r, s.rough) * s.ao + mrLightMapSpec(p, r, s.rough)) * (f0 * ab.x + ab.y * min(1.0, s.spec * 25.0 + s.metal));
	}
	for (int i = 0; i < 4; i++) {
		if (float(i) >= mrCounts.x) break;
		vec3 L; vec3 e = mrPoint(i, p, L); vec3 h = normalize(v + L);
		c += e * (saturate(dot(n, L) * 0.85 + 0.15) * diff * MR_INV_PI + saturate(dot(n, L)) * f0 * mrSpec(max(s.rough, 0.1), saturate(dot(n, h)), saturate(dot(v, h))));
	}
	return c;
}
`;

const chunks = ShaderChunk as unknown as Record<string, string>;
chunks.mr_config = '#define MR_TAPS 1\n';
chunks.mr_globals = GLOBALS;
chunks.mr_math = MATH;
chunks.mr_lightmap = LIGHTMAP_STUB;
/** Vertex shader library: uniforms, noise, wind, fog. Fill vMrPos with `#include <mr_vertex>` after <project_vertex> or by hand. */
chunks.mr_pars_vertex = '#include <mr_globals>\n#include <mr_math>\n' + FOG + '\nvarying vec3 vMrPos;\n';
/** World position out of the view position: exact for instancing, batching, skinning, sprites and points alike. */
chunks.mr_vertex = 'vMrPos = gCamPos + mvPosition.xyz * mat3( viewMatrix );\n';
/** Fragment shader library: everything above plus shadows, lights and mrShade(). Functions that are not called cost nothing. */
chunks.mr_pars_fragment = '#include <mr_config>\n#include <mr_globals>\n#include <mr_math>\n' + FOG + SHADOW + LOCAL + '\n#include <mr_lightmap>\n' + SHADE + '\nvarying vec3 vMrPos;\n';
/** Soft particles: `alpha *= mrSoft(0.6);` fades a sprite out over the last 0.6 m before it cuts through something. Costs nothing on presets without soft particles. LAYER.fx only. */
chunks.mr_pars_soft = `#include <mr_config>
#ifdef MR_SOFT
uniform highp sampler2D mrSceneDepth;
float mrSoft(float fade) { return saturate((mrLinearDepth(texelFetch(mrSceneDepth, ivec2(gl_FragCoord.xy), 0).r) - mrLinearDepth(gl_FragCoord.z)) / fade); }
#else
float mrSoft(float fade) { return 1.0; }
#endif
`;
chunks.mr_fog_fragment = 'gl_FragColor.rgb = mrFog( gl_FragColor.rgb, vMrPos );\n';
/** Last line of a depth-only vertex shader: world -> the shadow map that is being drawn. */
chunks.mr_caster_vertex = 'gl_Position = mrCaster * vec4( mrWorld, 1.0 );\n';

/** Every sampler of the library. patch() adds them to a material; hand-written materials can spread them into their uniforms. */
export const samplers: Record<string, Holder<any>> = { mrShadowNear: G.shadowNearMap, mrShadowStatic: G.shadowMap };
export const softSampler: Record<string, Holder<any>> = { mrSceneDepth: G.sceneDepth };

/* ------------------------------------------------ configuration that is compiled into the programs ------------------------------------------------ */
let taps = 1, softOn = false, lightMap = 0; const configSubs: (() => void)[] = [];
/** Names the present configuration; part of the program cache key of every patched material. Going back to an earlier preset finds its programs again. */
export const shaderConfig = (): string => `${taps}${softOn ? 's' : ''}.${lightMap}`;
export const onShaderConfig = (f: () => void): void => { configSubs.push(f); };
const bumpConfig = (): void => { for (const f of configSubs) f(); };
/** Called by the pipeline when the preset changes: shadow filter size and soft particles. */
export function setShaderConfig(shadowTaps: number, soft: boolean): void { if (shadowTaps === taps && soft === softOn) return; taps = shadowTaps; softOn = soft; chunks.mr_config = `#define MR_TAPS ${taps}\n${soft ? '#define MR_SOFT\n' : ''}`; bumpConfig(); }
/** Installed once by lightmap.ts. glsl must define mrLightMap() and mrLightMapSpec() (see LIGHTMAP_STUB) and declare its own samplers; uniforms holds them. */
export function provideLightMap(glsl: string, uniforms: Record<string, Holder<unknown>> = {}): void { chunks.mr_lightmap = glsl; Object.assign(samplers, uniforms); lightMap++; bumpConfig(); }

/* ------------------------------------------------ dynamic lights ------------------------------------------------ */
const MAX_SUBMIT = 32, cand = new Float32Array(MAX_SUBMIT * 8), order: number[] = [];
/** Short-lived lights (police flashers, explosions, muzzle-like flashes). Submit them every frame in update() or lateUpdate(); the four that matter most are used. */
export const points = {
  count: 0,
  /** Position, linear colour (irradiance at 1 m), radius in m where it reaches zero. */
  add(x: number, y: number, z: number, r: number, g: number, b: number, radius: number): void {
    if (this.count >= MAX_SUBMIT) return; const o = this.count++ * 8; cand[o] = x; cand[o + 1] = y; cand[o + 2] = z; cand[o + 3] = r; cand[o + 4] = g; cand[o + 5] = b; cand[o + 6] = radius;
  },
  /** Called by the pipeline: rank by brightness seen from the camera, write G, forget the submissions. */
  resolve(cam: Vector3): void {
    order.length = 0;
    for (let i = 0; i < this.count; i++) {
      const o = i * 8, dx = cand[o]! - cam.x, dy = cand[o + 1]! - cam.y, dz = cand[o + 2]! - cam.z, rad = cand[o + 6]!, d2 = dx * dx + dy * dy + dz * dz;
      cand[o + 7] = Math.max(cand[o + 3]!, cand[o + 4]!, cand[o + 5]!) * rad * rad / (d2 + rad * rad); if (cand[o + 7]! > 1e-4) order.push(i);
    }
    if (order.length > 4) order.sort((a, b) => cand[b * 8 + 7]! - cand[a * 8 + 7]!);
    const n = Math.min(4, order.length);
    for (let i = 0; i < n; i++) { const o = order[i]! * 8; G.pointPos.value[i]!.set(cand[o]!, cand[o + 1]!, cand[o + 2]!, 1 / (cand[o + 6]! * cand[o + 6]!)); G.pointColor.value[i]!.set(cand[o + 3]!, cand[o + 4]!, cand[o + 5]!, 0); }
    G.pointCount.value = n; this.count = 0;
  },
};

const _v = new Vector3();
/** Aim the player's headlights. car = its Object3D (+Z forward, +X left, matrixWorld up to date), lamp = position of the LEFT lamp in car space, low / high = intensity (1 = stock halogen, 2 = xenon). */
export function setHeadlights(car: Object3D | null, lamp?: { x: number; y: number; z: number }, low = 1, high = 0): void {
  if (!car || !lamp) { G.headLow.value = G.headHigh.value = 0; return; }
  const m = car.matrixWorld; G.headPos.value.set(0, lamp.y, lamp.z).applyMatrix4(m); G.headHalf.value = Math.abs(lamp.x);
  G.headDir.value.setFromMatrixColumn(m, 2).normalize(); G.headLeft.value.setFromMatrixColumn(m, 0).normalize(); G.headLow.value = low; G.headHigh.value = high;
}

/* ------------------------------------------------ uniform buffer ------------------------------------------------ */
const B = new Float32Array(BLOCK_VEC4 * 4);
let w = 0;
const put = (x: number, y: number, z: number, a: number): void => { B[w] = x; B[w + 1] = y; B[w + 2] = z; B[w + 3] = a; w += 4; };
const put3 = (v: Vector3, a: number): void => put(v.x, v.y, v.z, a);
const putC = (c: Color, a: number): void => put(c.r, c.g, c.b, a);
const putV = (v: Vector4): void => put(v.x, v.y, v.z, v.w);

function pack(camera: Camera & { near?: number; far?: number; reversedDepth?: boolean }): void {
  const e = camera.matrixWorld.elements, P = G.camPos.value.set(e[12], e[13], e[14]), D = G.camDir.value.set(-e[8], -e[9], -e[10]).normalize(), near = camera.near ?? 0.1, far = camera.far ?? 1000, d = G.depth.value;
  const inv = 1 / near - 1 / far; if (camera.reversedDepth) d.set(near, far, inv, 1 / far); else d.set(near, far, -inv, 1 / near);
  const falloff = G.fogFalloff.value, density = G.fogDensity.value * Math.exp(-Math.max(-600, P.y - G.fogBase.value) * falloff), end = G.fogEnd.value;
  w = 0;
  put(G.time.value, G.frame.value, G.delta.value, 0); put3(P, density); put3(D, 0); putV(G.screen.value); putV(d);
  put3(G.sunDir.value, G.shadowStrength.value); putC(G.sunColor.value, G.night.value); putC(G.skyColor.value, G.wet.value); putC(G.groundColor.value, G.rain.value); putC(G.zenith.value, 0); putV(G.skyline.value);
  putC(G.fogColor.value, G.fogHaze.value); putC(G.fogSunColor.value, G.fogSunSharp.value); put(falloff, end.y > end.x ? end.x : 1e9, end.y > end.x ? 1 / (end.y - end.x) : 0, 0); put3(G.fogSpread.value, 0); putV(G.wind.value);
  put3(G.headPos.value, G.headHalf.value); put3(G.headDir.value, G.headLow.value); put3(G.headLeft.value, G.headHigh.value); putC(G.headColor.value, G.headRange.value);
  for (let i = 0; i < 4; i++) putV(G.pointPos.value[i]!); for (let i = 0; i < 4; i++) putV(G.pointColor.value[i]!); put(G.pointCount.value, G.lightMapOn.value, 0, 0);
  putV(G.lightRectA.value); putV(G.lightRectB.value); putV(G.lightParams.value);
  B.set(G.shadowRows.value, w); w += 60; for (let i = 0; i < 5; i++) putV(G.shadowRects.value[i]!);
  const px = G.shadowPx.value, fade = G.shadowFade.value; put(px.x, px.y, px.z, G.shadowOn.value * G.shadowStrength.value); putV(G.shadowOffset.value); put(fade.x, fade.y, 0, 0);
  B.set(G.caster.value.elements, w); w += 16; for (let i = 0; i < 8; i++) putV(G.user.value[i]!);
}

type RenderFn = (scene: Object3D, camera: Camera) => void;
interface Block { buffer: WebGLBuffer; raw: RenderFn; stack: Camera[] }
const blocks = new WeakMap<WebGLRenderer, Block>(); const _vp = new Vector4();

/** Send G to the GPU for a camera. The render hook does this for every renderer.render(); call it by hand only around raw GL work. */
export function uploadGlobals(renderer: WebGLRenderer, camera: Camera): void {
  const b = blocks.get(renderer); if (!b) return; const gl = renderer.getContext() as WebGL2RenderingContext;
  renderer.getCurrentViewport(_vp); G.screen.value.set(_vp.z, _vp.w, 1 / Math.max(1, _vp.z), 1 / Math.max(1, _vp.w));
  pack(camera); gl.bindBuffer(gl.UNIFORM_BUFFER, b.buffer); gl.bufferSubData(gl.UNIFORM_BUFFER, 0, B); gl.bindBuffer(gl.UNIFORM_BUFFER, null);
}
/** Create the buffer and hook renderer.render() so that every pass (main, shadow, probe, mirror) sees its own camera. Idempotent; patch() calls it for plain renderers. */
export function ensureGlobals(renderer: WebGLRenderer): void {
  if (blocks.has(renderer)) return; const gl = renderer.getContext() as WebGL2RenderingContext;
  const buffer = gl.createBuffer()!; gl.bindBuffer(gl.UNIFORM_BUFFER, buffer); gl.bufferData(gl.UNIFORM_BUFFER, B.byteLength, gl.DYNAMIC_DRAW); gl.bindBuffer(gl.UNIFORM_BUFFER, null); gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, buffer);
  const raw = renderer.render.bind(renderer) as RenderFn, block: Block = { buffer, raw, stack: [] }; blocks.set(renderer, block);
  renderer.render = (scene: Object3D, camera: Camera): void => {
    if (camera.parent === null && camera.matrixWorldAutoUpdate) camera.updateMatrixWorld();
    const s = block.stack; s.push(camera); uploadGlobals(renderer, camera); raw(scene, camera); s.pop(); if (s.length) uploadGlobals(renderer, s[s.length - 1]!);
  };
}
/** renderer.render() without the upload, for full-screen passes that do not read G. */
export function renderRaw(renderer: WebGLRenderer, scene: Scene | Object3D, camera: Camera): void { const b = blocks.get(renderer); if (b) b.raw(scene, camera); else renderer.render(scene, camera); }
/** World-space distance helper shared by modules that rank things around the camera. */
export const camDistance = (x: number, y: number, z: number): number => _v.set(x, y, z).distanceTo(G.camPos.value);
