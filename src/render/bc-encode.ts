// Pictures -> mip chain -> BC1 / BC3 / BC5 blocks, computed by fragment shaders at load time.
//
// This file is also its own web worker (see the last lines). The worker owns a small WebGL2 context, so decoding, uploading 4 MB pictures, filtering, compressing and
// reading back never touch the game's main thread or its GL state: the main thread only receives finished blocks (0.25 ms to upload a 1024 px mip chain on the
// reference laptop, against 3 ms for one uncompressed picture). Browsers without WebGL2 in workers run the same EncodeHost on the main thread.
// It must not import three.js: the worker bundle stays a few kilobytes.
//
// GPU layout trick: a fragment of the RGBA32UI target holds 16 bytes of output, and the target is read row by row. The shader computes "which block is number i" from its
// position, so one draw encodes many mip levels and a single readPixels returns all of them, ready for compressedTexSubImage. Two kernels cover every format: colour blocks
// (BC1, right half of BC3) and pairs of scalar blocks (BC5, left half of BC3); a colour mask selects the half. Fewer programs matter: the D3D compiler needs ~1 s for each.

/* ------------------------------------------------ formats and level layout (shared with textures.ts) ------------------------------------------------ */
export type BlockFormat = 'bc1' | 'bc3' | 'bc5' | 'rgba8';
export type MapName = 'color' | 'normal' | 'mask';
export interface Level { w: number; h: number; offset: number; bytes: number }
const WIDTH = 256, ROW = WIDTH * 16;
/** Bytes of one block (rgba8: of one texel). */
export const UNIT_BYTES: Record<BlockFormat, number> = { bc1: 8, bc3: 16, bc5: 16, rgba8: 4 };
export const mipCount = (w: number, h: number): number => 32 - Math.clz32(Math.max(w, h));
/** Where every mip level sits in the packed output. Level 1 starts on a new row of the target, because level 0 has another source and is drawn separately. */
export function levelsOf(w: number, h: number, format: BlockFormat, mips = true): { levels: Level[]; bytes: number } {
  const unit = UNIT_BYTES[format], side = format === 'rgba8' ? 1 : 4, levels: Level[] = []; let offset = 0;
  for (let l = 0, n = mips ? mipCount(w, h) : 1; l < n; l++) {
    const lw = Math.max(1, w >> l), lh = Math.max(1, h >> l), bytes = Math.ceil(lw / side) * Math.ceil(lh / side) * unit; if (l === 1) offset = Math.ceil(offset / ROW) * ROW;
    levels.push({ w: lw, h: lh, offset, bytes }); offset += bytes;
  }
  return { levels, bytes: offset };
}

/** What a picture means decides how it is filtered: 'layer' = albedo + roughness from the normal picture, 'alpha' keeps coverage, 'normal' renormalises. */
export type Content = 'layer' | 'color' | 'alpha' | 'normal';
export interface Output { map: MapName; content: Content; format: BlockFormat; srgb: boolean }
/** Recipe for a procedural stand-in, used when a file does not exist (yet). Colours are sRGB 0..1. */
export interface StandIn { kind: number; tone: [number, number, number]; rough: number; cols: number; rows: number; seed: number }

/* ------------------------------------------------ shaders ------------------------------------------------ */
const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
vec3 toLinear(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 toSrgb(vec3 c) { c = max(c, 0.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
vec3 toNormal(vec2 v) { v = v * (255.0 / 127.0) - 128.0 / 127.0; return vec3(v, sqrt(max(0.0, 1.0 - dot(v, v)))); }   // 128 = exactly flat
`;
const VERTEX = `#version 300 es
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0); }`;

/** One step down the mip chain, up to three maps at once. FIRST reads the decoded 8-bit pictures, later steps read the 16-bit float level above.
 *  Albedo is averaged in linear light with a slightly sharpened 4 x 4 kernel (plain 2 x 2 averaging makes 512 px versions look soft). Roughness is averaged as GGX alpha
 *  squared, because variances add up, and grows by the variance of the normals that disappear in the average: distant bumps turn into gloss that is just as wide. */
export const mipSource = (o: { first: boolean; color: boolean; normal: boolean; mask: boolean; alpha: boolean }): string => `${HEAD}
uniform sampler2D uA, uB, uC; uniform ivec2 uIn, uOut; uniform int uFlip, uWrap, uSrgb; uniform float uSharp;
${o.color ? 'layout(location = 0) out vec4 oA;' : ''} ${o.normal ? `layout(location = ${o.color ? 1 : 0}) out vec4 oB;` : ''} ${o.mask ? 'layout(location = 2) out vec4 oC;' : ''}
ivec2 at(ivec2 p) { p = uWrap == 1 ? (p + 4 * uIn) % uIn : clamp(p, ivec2(0), uIn - 1); ${o.first ? 'if (uFlip == 1) p.y = uIn.y - 1 - p.y;' : ''} return p; }
void main() {
  ivec2 p = (2 * ivec2(gl_FragCoord.xy) + 1) * uIn / (2 * uOut) - 2; vec4 K = vec4(-uSharp, 0.5 + uSharp, 0.5 + uSharp, -uSharp);
  vec4 a = vec4(0.0), m = vec4(0.0); vec3 n = vec3(0.0), flatSum = vec3(0.0); float alpha2 = 0.0;
  for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) {
    ivec2 q = at(p + ivec2(x, y)); float w = K[x] * K[y]; bool inner = (x == 1 || x == 2) && (y == 1 || y == 2);
    ${o.color ? `vec4 c = texelFetch(uA, q, 0); ${o.first ? 'if (uSrgb == 1) c.rgb = toLinear(c.rgb);' : ''} ${o.first && o.alpha ? 'c.rgb *= c.a;' : ''} a += c * w;` : ''}
    ${o.normal ? `vec4 b = texelFetch(uB, q, 0); vec3 v = ${o.first ? 'toNormal(b.rg)' : 'b.xyz'}; n += v * w;
    if (inner) { flatSum += v * 0.25; ${o.color ? (o.first ? 'float r = b.b * b.b; alpha2 += r * r * 0.25;' : 'alpha2 += c.a * 0.25;') : ''} }` : ''}
    ${o.mask ? 'm += texelFetch(uC, q, 0) * w;' : ''}
  }
  ${o.normal ? 'float len = clamp(length(flatSum), 0.05, 1.0), variance = (1.0 - len * len) / (3.0 * len - len * len * len); oB = vec4(n / max(length(n), 1e-4), 1.0);' : ''}
  ${o.color ? (o.normal ? 'oA = vec4(max(a.rgb, 0.0), min(1.0, alpha2 + 2.0 * variance));' : o.alpha ? 'a = clamp(a, 0.0, 1.0); oA = vec4(min(a.rgb, vec3(a.a)), a.a);' : 'oA = max(a, 0.0);') : ''}
  ${o.mask ? 'oC = clamp(m, 0.0, 1.0);' : ''}
}`;

/** Finds block (or texel) number i of the packed output and reads its texels. uFrom is the decoded picture (uChained 0; its rows may run top to bottom, then uTop = last row, else -1)
 *  or the mip chain (uChained 1: linear light, alpha premultiplied, normals -1..1, rows already bottom to top). */
const locate = (side: 1 | 4): string => `
uniform sampler2D uFrom; uniform ivec2 uSize; uniform int uStart[15], uLevels, uUnits, uPer, uHalf, uLod, uTop, uChained; layout(location = 0) out highp uvec4 oBlock;
ivec2 pos, size; int level;
bool locate(int i) {
  level = 0; for (int l = 1; l < uLevels; l++) if (i >= uStart[l]) level = l; if (i >= uUnits) return false;
  size = max(uSize >> level, ivec2(1)); int across = (size.x + ${side - 1}) / ${side}; i -= uStart[level]; pos = ivec2(i % across, i / across) * ${side}; return pos.y < size.y; }
int unit() { return (int(gl_FragCoord.y) * ${WIDTH} + int(gl_FragCoord.x)) * uPer + uHalf; }`;
/** Four copies with constant indices. Beware: scale the texels while loading them. A second pass over the arrays (R[y] *= 255.0) moves them into indexable registers on D3D, which
 *  makes the kernels twice as slow (measured: 2.2 -> 4.7 ms per megapixel); an 'if' around it does not help, because the compiler flattens it. Loops with a uniform count are safe. */
const four = (f: (y: number) => string): string => [0, 1, 2, 3].map(f).join(' ');
const TEXELS = `
mat4 texels(int y) {   // row y of the block, one texel per column
  int v = min(pos.y + y, size.y - 1), l = level + uLod; if (uTop >= 0) v = uTop - v; ivec4 u = min(pos.x + ivec4(0, 1, 2, 3), size.x - 1);
  return mat4(texelFetch(uFrom, ivec2(u.x, v), l), texelFetch(uFrom, ivec2(u.y, v), l), texelFetch(uFrom, ivec2(u.z, v), l), texelFetch(uFrom, ivec2(u.w, v), l)); }`;

// The loop counts are uniforms on purpose: with constants the D3D compiler unrolls the whole encoder, which takes three times as long to compile and is no faster.
/** Two scalar blocks per fragment. cut = alpha of a cut-out texture: only the first block, times the coverage factor, with exact 0 and 255. */
export const scalarSource = (cut: boolean): string => `${HEAD}${locate(4)}${TEXELS}
uniform int uFine, uRoot, uPair; uniform vec4 uPickX, uPickY; uniform vec2 uScale; uniform sampler2D uCover; uniform ivec2 uCells; vec4 V[4], W[4];
float low(vec4 v[4]) { vec4 m = min(min(v[0], v[1]), min(v[2], v[3])); return min(min(m.x, m.y), min(m.z, m.w)); }
float high(vec4 v[4]) { vec4 m = max(max(v[0], v[1]), max(v[2], v[3])); return max(max(m.x, m.y), max(m.z, m.w)); }

// One channel, 8 steps between two 8-bit end points (alpha of BC3, both halves of BC5). Starts from the extremes, then alternates "best steps for these ends" and
// "best ends for these steps" (least squares). Ends that would coincide are spread by one so that filtered levels keep fractions of a step.
uvec2 scalarBlock(vec4 v[4], bool cutout) {
  float a = high(v), b = low(v), best = 1e20, ea = 1.0, eb = 0.0;
  for (int it = 0; it < uFine; it++) {
    float qa = clamp(floor(a + 0.5), 0.0, 255.0), qb = clamp(floor(b + 0.5), 0.0, 254.0); if (qa <= qb) qa = qb + 1.0;
    float s = 7.0 / (qa - qb), err = 0.0, vv = 0.0, vw = 0.0, ww = 0.0, x = 0.0, y = 0.0;
    for (int i = 0; i < 4; i++) {
      vec4 w = clamp(floor((v[i] - qb) * s + 0.5), 0.0, 7.0) / 7.0, u = 1.0 - w, e = qb * u + qa * w - v[i];
      err += dot(e, e); vv += dot(u, u); vw += dot(u, w); ww += dot(w, w); x += dot(u, v[i]); y += dot(w, v[i]);
    }
    if (err < best) { best = err; ea = qa; eb = qb; }
    float det = vv * ww - vw * vw; if (det > 1e-3) { b = (ww * x - vw * y) / det; a = (vv * y - vw * x) / det; }
  }
  if (cutout) {   // the other BC4 mode has exact 0 and 255 plus 6 steps: ideal for leaf edges
    float lo = 255.0, hi = 0.0, err = 0.0; for (int i = 0; i < 4; i++) { vec4 inside = step(6.0, v[i]) * step(v[i], vec4(249.0)), l = mix(vec4(255.0), v[i], inside), h = v[i] * inside; lo = min(lo, min(min(l.x, l.y), min(l.z, l.w))); hi = max(hi, max(max(h.x, h.y), max(h.z, h.w))); }
    lo = floor(lo + 0.5); hi = floor(hi + 0.5); if (hi < lo) { lo = 128.0; hi = 128.0; } float s = hi > lo ? 5.0 / (hi - lo) : 0.0; uvec4 code[4];
    for (int i = 0; i < 4; i++) {
      vec4 k = clamp(floor((v[i] - lo) * s + 0.5), 0.0, 5.0), e = abs(lo + (hi - lo) * k / 5.0 - v[i]), e0 = v[i], e1 = 255.0 - v[i], c = mix(mix(k + 1.0, vec4(0.0), equal(k, vec4(0.0))), vec4(1.0), equal(k, vec4(5.0)));
      c = mix(mix(c, vec4(6.0), lessThan(e0, e)), vec4(7.0), lessThan(e1, e)); e = min(e, min(e0, e1)); err += dot(e, e); code[i] = uvec4(c);
    }
    if (err <= best) { uvec2 o = uvec2(uint(lo) | uint(hi) << 8, 0u); uvec4 r; for (int i = 0; i < 4; i++) r[i] = code[i].x | code[i].y << 3 | code[i].z << 6 | code[i].w << 9; return uvec2(o.x | r.x << 16 | r.y << 28, r.y >> 4 | r.z << 8 | r.w << 20); }
  }
  float s = 7.0 / (ea - eb); uvec4 r;
  for (int i = 0; i < 4; i++) { uvec4 k = uvec4(clamp(floor((v[i] - eb) * s + 0.5), 0.0, 7.0)), c = (8u - k) & 7u; c ^= uvec4(lessThan(c, uvec4(2u))); r[i] = c.x | c.y << 3 | c.z << 6 | c.w << 9; }
  return uvec2(uint(ea) | uint(eb) << 8 | r.x << 16 | r.y << 28, r.y >> 4 | r.z << 8 | r.w << 20);
}
void main() {
  oBlock = uvec4(0u); if (!locate(unit())) return;
  mat4 t; ${four((y) => `t = texels(${y}); V[${y}] = uPickX * t * uScale.x + uScale.y; W[${y}] = uPickY * t * uScale.x + uScale.y;`)}
  for (int n = 0; n < uRoot; n++) { ${four((y) => `V[${y}] = sqrt(sqrt(V[${y}] / 255.0)) * 255.0;`)} }                                  // the chain keeps roughness^4, see mipSource
  ${cut ? `ivec2 c = min(pos + 1, size - 1) * uCells / size; float k = texelFetch(uCover, ivec2(level, c.y * uCells.x + c.x), 0).r; ${four((y) => `V[${y}] = min(V[${y}] * k, 255.0);`)}
  oBlock = scalarBlock(V, true).xyxy;` : 'oBlock = scalarBlock(V, false).xyxy; if (uPair == 1) oBlock.zw = scalarBlock(W, false);'}
}`;
/** One colour block per fragment. alpha = the source has see-through texels: their colour is replaced by the nearest visible one, so that no dark fringe can bleed in. */
export const colorSource = (alpha: boolean): string => `${HEAD}${locate(4)}${TEXELS}
uniform int uRounds, uSrgb, uConvert, uChainLevels; uniform sampler2D uChain; uniform ivec2 uPic; vec4 R[4], G[4], B[4];
vec4 toSrgb(vec4 c) { c = max(c, 0.0); return mix(c * 12.92, 1.055 * pow(c, vec4(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
// Colour, 4 steps between two 5:6:5 end points. Two starts on the principal axis (90 % of the extent, then 1.3 sigma), each followed by two least-squares rounds in which the
// rounding to 5:6:5 is chosen jointly for both ends of every channel; then a candidate for (nearly) flat blocks that hits the mean colour with the 1/3 step, which removes the
// tinted 8-level stairs BC1 is known for on plaster and glass. The best of all rounds wins: 0.3 dB below an exhaustive cluster search on real photographs.
const vec3 STEPS = vec3(31.0, 63.0, 31.0);
vec3 widen(vec3 q) { return floor(q * vec3(8.25, 4.0625, 8.25)); }
vec3 narrow(vec3 c) { return floor(clamp(c, 0.0, 255.0) * STEPS / 255.0 + 0.5); }
uvec2 colorBlock() {
  vec3 mean = vec3(0.0); for (int i = 0; i < 4; i++) mean += vec3(dot(R[i], vec4(1.0)), dot(G[i], vec4(1.0)), dot(B[i], vec4(1.0))); mean /= 16.0;
  vec3 own = vec3(0.0), mixd = vec3(0.0); for (int i = 0; i < 4; i++) { vec4 r = R[i] - mean.r, g = G[i] - mean.g, b = B[i] - mean.b; own += vec3(dot(r, r), dot(g, g), dot(b, b)); mixd += vec3(dot(r, g), dot(r, b), dot(g, b)); }
  mat3 cov = mat3(own.x, mixd.x, mixd.y, mixd.x, own.y, mixd.z, mixd.y, mixd.z, own.z);
  vec3 axis = own.x >= own.y && own.x >= own.z ? cov[0] : own.y >= own.z ? cov[1] : cov[2]; axis += vec3(1e-4);
  for (int i = 0; i < 5; i++) { axis = cov * axis; vec3 m = abs(axis); axis = axis / max(max(m.x, m.y), max(m.z, 1e-20)) + vec3(1e-6); } axis = normalize(axis);
  float lo = 1e9, hi = -1e9; for (int i = 0; i < 4; i++) { vec4 t = (R[i] - mean.r) * axis.r + (G[i] - mean.g) * axis.g + (B[i] - mean.b) * axis.b; lo = min(lo, min(min(t.x, t.y), min(t.z, t.w))); hi = max(hi, max(max(t.x, t.y), max(t.z, t.w))); }
  vec3 qa = narrow(mean + axis * hi * 0.9), qb = narrow(mean + axis * lo * 0.9), bestA = qa, bestB = qb, inner = axis * 1.3 * sqrt(max(0.0, dot(axis, cov * axis)) / 16.0); float best = 1e20;
  for (int it = 0; it < uRounds; it++) {
    vec3 a = widen(qa), b = widen(qb), d = b - a, x = vec3(0.0), y = vec3(0.0), s = vec3(0.0); float dd = dot(d, d), inv = dd > 0.0 ? 3.0 / dd : 0.0, err = 0.0;
    for (int i = 0; i < 4; i++) {
      vec4 w = clamp(floor(((R[i] - a.r) * d.r + (G[i] - a.g) * d.g + (B[i] - a.b) * d.b) * inv + 0.5), 0.0, 3.0) / 3.0, u = 1.0 - w, r = a.r + d.r * w - R[i], g = a.g + d.g * w - G[i], e = a.b + d.b * w - B[i];
      err += dot(r, r) + dot(g, g) + dot(e, e); s += vec3(dot(u, u), dot(u, w), dot(w, w)); x += vec3(dot(u, R[i]), dot(u, G[i]), dot(u, B[i])); y += vec3(dot(w, R[i]), dot(w, G[i]), dot(w, B[i]));
    }
    if (err < best) { best = err; bestA = qa; bestB = qb; }
    float det = s.x * s.z - s.y * s.y; vec3 pa = (s.z * x - s.y * y) / max(det, 1e-6), pb = (s.x * y - s.y * x) / max(det, 1e-6);
    if (it == 2 && uRounds > 5) { qa = narrow(mean + inner); qb = narrow(mean - inner); continue; }
    if (it == uRounds - 2 || det < 1e-2) { s = vec3(64.0, 32.0, 16.0) / 9.0; x = mean * (32.0 / 3.0); y = mean * (16.0 / 3.0); pa = pb = mean; }
    vec3 fa = clamp(floor(pa * STEPS / 255.0), vec3(0.0), STEPS - 1.0), fb = clamp(floor(pb * STEPS / 255.0), vec3(0.0), STEPS - 1.0), least = vec3(1e20);
    for (int c = 0; c < 4; c++) {
      vec3 ca = fa + float(c & 1), cb = fb + float(c >> 1), ea = widen(ca), eb = widen(cb), e = ea * (s.x * ea + 2.0 * s.y * eb - 2.0 * x) + eb * (s.z * eb - 2.0 * y); bvec3 better = lessThan(e, least);
      least = mix(least, e, better); qa = mix(qa, ca, better); qb = mix(qb, cb, better);
    }
  }
  uint ia = uint(bestA.r) << 11 | uint(bestA.g) << 5 | uint(bestA.b), ib = uint(bestB.r) << 11 | uint(bestB.g) << 5 | uint(bestB.b);
  if (ia < ib) { uint t = ia; ia = ib; ib = t; vec3 q = bestA; bestA = bestB; bestB = q; } uint bits = 0u;
  if (ia != ib) {
    vec3 a = widen(bestA), d = widen(bestB) - a; float inv = 3.0 / dot(d, d);
    for (int i = 0; i < 4; i++) { uvec4 k = uvec4(clamp(floor(((R[i] - a.r) * d.r + (G[i] - a.g) * d.g + (B[i] - a.b) * d.b) * inv + 0.5), 0.0, 3.0)), c = (k ^ k >> 1u & 1u) & 1u; c = c << 1u | k >> 1u; bits |= (c.x | c.y << 2 | c.z << 4 | c.w << 6) << (8 * i); }
  }
  return uvec2(ia | ib << 16, bits);
}
${alpha ? `vec3 grow(ivec2 p, int from) { for (int k = from; k < uChainLevels; k++) { vec4 q = texelFetch(uChain, min(p >> (k + 1 - from), max(uPic >> (k + 1), ivec2(1)) - 1), k); if (q.a > 0.02) return q.rgb / q.a; } return vec3(0.0); }` : ''}
void main() {
  oBlock = uvec4(0u); if (!locate(unit())) return; vec4 A[4];
  mat4 t; ${four((y) => `t = transpose(texels(${y})) * 255.0; R[${y}] = t[0]; G[${y}] = t[1]; B[${y}] = t[2]; A[${y}] = t[3];`)}
  ${alpha ? `vec4 sum = vec4(0.0); vec4 k; ${four((y) => `k = uChained == 1 ? vec4(1.0) : A[${y}]; sum += vec4(dot(R[${y}], k), dot(G[${y}], k), dot(B[${y}], k), dot(A[${y}], vec4(1.0)));`)}   // the chain is premultiplied, the picture is not
  vec3 fill = uChained == 1 ? sum.rgb / max(sum.a, 1.0) : sum.rgb / max(sum.a * 255.0, 1.0); if (sum.a < 5.0) { fill = grow(min(pos + 2, size - 1), uChained == 1 ? level + uLod + 1 : 0); if (uSrgb == 1 && uChained == 0) fill = toSrgb(fill); } fill *= 255.0;
  bvec4 none; ${four((y) => `none = lessThan(A[${y}], vec4(1.0)); k = uChained == 1 ? 255.0 / max(A[${y}], 1.0) : vec4(1.0); R[${y}] = mix(R[${y}] * k, vec4(fill.r), none); G[${y}] = mix(G[${y}] * k, vec4(fill.g), none); B[${y}] = mix(B[${y}] * k, vec4(fill.b), none);`)}` : ''}
  for (int n = 0; n < uConvert; n++) { ${four((y) => `R[${y}] = toSrgb(R[${y}] / 255.0) * 255.0; G[${y}] = toSrgb(G[${y}] / 255.0) * 255.0; B[${y}] = toSrgb(B[${y}] / 255.0) * 255.0;`)} }   // 0 or 1 times
  oBlock = colorBlock().xyxy;
}`;
/** Uncompressed output for GPUs without BC formats: four RGBA8 texels per fragment. */
const PLAIN_SOURCE = `${HEAD}${locate(1)}
uniform sampler2D uB, uChain, uCover; uniform ivec2 uPic, uCells; uniform int uContent, uSrgb, uChainLevels;
vec3 code(vec3 c) { return uSrgb == 1 ? toSrgb(c) : c; }
vec3 grow(ivec2 p, int from) { for (int k = from; k < uChainLevels; k++) { vec4 q = texelFetch(uChain, min(p >> (k + 1 - from), max(uPic >> (k + 1), ivec2(1)) - 1), k); if (q.a > 0.02) return code(q.rgb / q.a); } return vec3(0.0); }
vec4 load() {                                          // uContent 0 layer, 1 colour, 2 colour with alpha, 3 normal
  bool raw = uChained == 0; int lod = level + uLod; ivec2 p = uTop >= 0 ? ivec2(pos.x, uTop - pos.y) : pos; vec4 t = texelFetch(uFrom, p, lod);
  if (uContent == 3) return vec4((raw ? toNormal(t.rg) : t.xyz) * 127.0 + 128.0, 255.0) / 255.0;
  if (uContent == 0) return raw ? vec4(t.rgb, texelFetch(uB, p, 0).b) : vec4(code(t.rgb), sqrt(sqrt(t.a)));
  if (uContent == 1) return vec4(raw ? t.rgb : code(t.rgb), 1.0);
  t.rgb = t.a < 0.004 ? grow(pos, raw ? 0 : lod + 1) : raw ? t.rgb : code(t.rgb / t.a); ivec2 c = pos * uCells / size; return vec4(t.rgb, min(1.0, t.a * texelFetch(uCover, ivec2(level, c.y * uCells.x + c.x), 0).r)); }
void main() { uvec4 o = uvec4(0u); int first = unit(); for (int n = 0; n < uPer; n++) if (locate(first + n)) { uvec4 c = uvec4(clamp(load(), 0.0, 1.0) * 255.0 + 0.5); o[n] = c.r | c.g << 8 | c.b << 16 | c.a << 24; } oBlock = o; }`;

/** Packs four neighbouring alpha values per texel for the coverage histogram (same linear layout, all levels). */
const ALPHA_SOURCE = `${HEAD}
uniform sampler2D uA, uChain; uniform int uStart[15], uLevels, uUnits, uBase, uFlip; uniform ivec2 uSize, uPic; layout(location = 0) out highp uvec4 oBlock;
void main() {
  int unit = (int(gl_FragCoord.y) * 256 + int(gl_FragCoord.x)) * 16; uvec4 o = uvec4(0u);
  for (int n = 0; n < 16; n++) {
    int u = unit + n, level = 0; if (u >= uUnits) break; for (int l = 1; l < uLevels; l++) if (u >= uStart[l]) level = l;
    ivec2 size = max(uSize >> level, ivec2(1)); int i = u - uStart[level]; ivec2 p = ivec2(i % size.x, i / size.x); int lod = level + uBase;
    float a = lod == 0 ? texelFetch(uA, uFlip == 1 ? ivec2(p.x, uPic.y - 1 - p.y) : p, 0).a : texelFetch(uChain, p, lod - 1).a; o[n >> 2] |= uint(clamp(a, 0.0, 1.0) * 255.0 + 0.5) << (8 * (n & 3));
  }
  oBlock = o;
}`;

/** Procedural materials for files that do not exist yet: a tileable height field gives albedo, normal, roughness and the facade masks. */
const STAND_IN_SOURCE = `${HEAD}
uniform int uKind; uniform vec3 uTone; uniform float uRough, uSeed; uniform vec2 uGrid, uTexel; layout(location = 0) out vec4 oColor; layout(location = 1) out vec4 oNormal; layout(location = 2) out vec4 oMask;
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031 + uSeed * 0.017); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 uv, float n) { uv *= n; vec2 i = floor(uv), f = fract(uv); f = f * f * (3.0 - 2.0 * f); vec2 j = mod(i + 1.0, n); i = mod(i, n); return mix(mix(hash(i), hash(vec2(j.x, i.y)), f.x), mix(hash(vec2(i.x, j.y)), hash(j), f.x), f.y); }
float fbm(vec2 uv, float n) { return noise(uv, n) * 0.5 + noise(uv, n * 2.0) * 0.25 + noise(uv, n * 4.0) * 0.15 + noise(uv, n * 8.0) * 0.1; }
vec4 cell(vec2 uv, vec2 grid, float shift) { vec2 g = uv * grid; g.x += shift * mod(floor(g.y), 2.0); vec2 i = floor(g), f = fract(g); return vec4(f, hash(mod(i, grid)), min(min(f.x, 1.0 - f.x) / grid.x, min(f.y, 1.0 - f.y) / grid.y)); }
// height in tile widths, and extras: x = brightness of the element, y = glass, z = light, w = metal
float field(vec2 uv, out vec4 x) {
  x = vec4(1.0, 0.0, 0.0, 0.0); float rough = fbm(uv, 32.0), big = fbm(uv, 5.0); x.x = 0.86 + 0.28 * big;
  if (uKind == 0) { x.x *= 0.72 + 0.56 * fbm(uv, 96.0); return rough * 0.004; }                                                                  // loose or grainy ground
  if (uKind == 1) { vec4 c = cell(uv, uGrid, 0.5); x.x *= 0.9 + 0.2 * c.z; float j = smoothstep(0.0015, 0.005, c.w); x.x *= mix(0.55, 1.0, j); return j * 0.004 + rough * 0.001; }   // slabs, bricks, planks
  if (uKind == 2) { x.w = 1.0; vec2 g = uv * uGrid; float d = abs(fract(g.x + g.y) - 0.5) + abs(fract(g.x - g.y) - 0.5); return smoothstep(0.35, 0.2, d) * 0.002; }                 // ribbed metal
  vec4 c = cell(uv, uGrid, 0.0); vec2 f = c.xy, inside = uKind == 4 ? step(vec2(0.04, 0.10), f) * step(f, vec2(0.96, 0.78)) : step(vec2(0.18, 0.22), f) * step(f, vec2(0.82, 0.86));   // windows, shop fronts
  float glass = inside.x * inside.y, bar = glass * step(0.03, abs(f.x - 0.5)); x = mix(x, vec4(0.32 + 0.25 * f.y, 1.0, 1.0, 0.0), bar); return glass * -0.006 + rough * 0.0006 * (1.0 - glass);
}
void main() {
  vec2 uv = gl_FragCoord.xy * uTexel, e = vec2(uTexel.x, 0.0); uv.y = 1.0 - uv.y; vec4 x, unused; float h = field(uv, x), dx = field(uv + e.xy, unused) - field(uv - e.xy, unused), dy = field(uv + e.yx, unused) - field(uv - e.yx, unused);
  vec3 n = normalize(vec3(-dx / (2.0 * uTexel.x), -dy / (2.0 * uTexel.x), 1.0)); oColor = vec4(clamp(mix(uTone, vec3(0.42, 0.50, 0.58), x.y) * x.x, 0.0, 1.0), 1.0);
  oNormal = vec4(n.xy * 0.5 + 0.5, mix(uRough, 0.08, x.y) + 0.06 * (fbm(uv, 24.0) - 0.5) * (1.0 - x.y), 1.0); oMask = vec4(x.y, x.z, x.w, 1.0);
}`;

/* ------------------------------------------------ the encoder ------------------------------------------------ */
interface Program { p: WebGLProgram; loc: Map<string, WebGLUniformLocation | null>; ready: boolean }
type Uniforms = (name: string) => WebGLUniformLocation | null;
export type Picture = ImageBitmap | HTMLCanvasElement | OffscreenCanvas;
export interface EncodeOptions { wrap: boolean; /** Picture rows run top to bottom, v = 0 should be the bottom edge. */ flip: boolean; /** 0 = no cut-out. */ alphaTest: number; /** Atlas cells whose coverage is kept separately. */ cells: [number, number]; mips: boolean }
/** One draw = one kernel writing some channels of the target. ns = GPU cost per fragment on the reference laptop (Intel UHD), only used to cut the work into slices. */
interface Pass { kernel: 'color' | 'scalar' | 'plain'; per: number; half: number; left: boolean; right: boolean; ns: number }
const PASSES: Record<BlockFormat, Pass[]> = {
  bc1: [{ kernel: 'color', per: 2, half: 0, left: true, right: false, ns: 40 }, { kernel: 'color', per: 2, half: 1, left: false, right: true, ns: 40 }],
  bc3: [{ kernel: 'scalar', per: 1, half: 0, left: true, right: false, ns: 14 }, { kernel: 'color', per: 1, half: 0, left: false, right: true, ns: 40 }],
  bc5: [{ kernel: 'scalar', per: 1, half: 0, left: true, right: true, ns: 19 }],
  rgba8: [{ kernel: 'plain', per: 4, half: 0, left: true, right: true, ns: 8 }],
};
const CONTENTS: Content[] = ['layer', 'color', 'alpha', 'normal'];

/** All GL work. Works on any WebGL2 context but leaves bindings and masks changed, so give it a context of its own.
 *  mips() and encode() are generators: every step is one draw and yields its estimated GPU milliseconds, so that the caller can spread the work over frames. */
export class BlockEncoder {
  readonly gl: WebGL2RenderingContext;
  /** Negative lobe of the mip kernel (0 = plain 2 x 2 average, 1/16 = cubic). */ sharp = 1 / 32;
  /** Refinement rounds of the colour kernel: 7 = best, 5 = 0.2 dB worse and 5 % faster. */ rounds = 7;
  private programs = new Map<string, Program>(); private vao: WebGLVertexArrayObject; private fbo: WebGLFramebuffer; private target: WebGLTexture | null = null; private targetRows = 0;
  private pics: (WebGLTexture | null)[] = [null, null, null]; private chains: (WebGLTexture | null)[] = [null, null, null]; private cover: WebGLTexture | null = null; private one: WebGLTexture;
  private parallel: { COMPLETION_STATUS_KHR: number } | null; readonly timer: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  /** Size of the pictures that are loaded at the moment. */
  w = 0; h = 0; private chainLevels = 0;

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl; if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) throw new Error('no float render targets');
    this.parallel = gl.getExtension('KHR_parallel_shader_compile'); this.timer = gl.getExtension('EXT_disjoint_timer_query_webgl2'); this.vao = gl.createVertexArray()!; this.fbo = gl.createFramebuffer()!;
    this.one = this.texture(gl.R32F, 1, 1, 1); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1, 1, gl.RED, gl.FLOAT, new Float32Array([1]));
  }
  private texture(format: number, w: number, h: number, levels: number): WebGLTexture {
    const gl = this.gl, t = gl.createTexture()!; gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, levels, format, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, levels > 1 ? gl.NEAREST_MIPMAP_NEAREST : gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); return t;
  }

  /* ---- programs ---- */
  /** Starts compiling in the background (idempotent). */
  private prepare(key: string, source: () => string): Program {
    let q = this.programs.get(key); if (q) return q; const gl = this.gl, p = gl.createProgram()!;
    for (const [type, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, source()]] as const) { const s = gl.createShader(type)!; gl.shaderSource(s, text); gl.compileShader(s); gl.attachShader(p, s); gl.deleteShader(s); }
    gl.linkProgram(p); q = { p, loc: new Map(), ready: false }; this.programs.set(key, q); return q;
  }
  private compiled(q: Program): boolean {
    if (q.ready) return true; const gl = this.gl; if (this.parallel && !gl.isContextLost() && !gl.getProgramParameter(q.p, this.parallel.COMPLETION_STATUS_KHR)) return false;
    if (!gl.getProgramParameter(q.p, gl.LINK_STATUS) && !gl.isContextLost()) { const log = (gl.getAttachedShaders(q.p) ?? []).map((s) => gl.getShaderInfoLog(s)).join('\n'); throw new Error('texture encoder shader: ' + gl.getProgramInfoLog(q.p) + '\n' + log); }
    return q.ready = true;
  }
  private mipProgram(first: boolean, content: Content, mask: boolean): Program { const normalOnly = content === 'normal', o = { first, color: !normalOnly, normal: normalOnly || content === 'layer', mask, alpha: content === 'alpha' }; return this.prepare(`mip ${first} ${content} ${mask}`, () => mipSource(o)); }
  private kernel(kind: Pass['kernel'], content: Content): Program { const a = content === 'alpha'; return this.prepare(kind + (kind === 'plain' ? '' : a), () => (kind === 'color' ? colorSource(a) : kind === 'scalar' ? scalarSource(a) : PLAIN_SOURCE)); }
  /** Compiles everything a job needs; true once all of it is ready. Poll it: asking for a program that is still compiling would block the GPU process, and with it the game. */
  prepared(outputs: readonly Output[], mips: boolean, coverage: boolean, standIn: boolean): boolean {
    const list: Program[] = [], main = outputs[0]?.content ?? 'color', mask = outputs.some((o) => o.map === 'mask'); for (const o of outputs) for (const p of PASSES[o.format]) list.push(this.kernel(p.kernel, o.content));
    if (mips) list.push(this.mipProgram(true, main, mask), this.mipProgram(false, main, mask)); if (coverage) list.push(this.prepare('alpha', () => ALPHA_SOURCE)); if (standIn) list.push(this.prepare('standin', () => STAND_IN_SOURCE));
    let ok = true; for (const p of list) if (!this.compiled(p)) ok = false; return ok;
  }
  private use(q: Program): Uniforms { while (!this.compiled(q)); this.gl.useProgram(q.p); return (name) => { let l = q.loc.get(name); if (l === undefined) { l = this.gl.getUniformLocation(q.p, name); q.loc.set(name, l); } return l; }; }
  private bind(unit: number, t: WebGLTexture | null): void { const gl = this.gl; gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); }
  private draw(w: number, h: number, y0 = 0, y1 = h): void { const gl = this.gl; gl.bindVertexArray(this.vao); gl.viewport(0, 0, w, h); gl.enable(gl.SCISSOR_TEST); gl.scissor(0, y0, w, y1 - y0); gl.drawArrays(gl.TRIANGLES, 0, 3); }
  private attach(targets: (WebGLTexture | null)[], level: number): void {
    const gl = this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); for (let i = 0; i < 3; i++) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, targets[i] ?? null, targets[i] ? level : 0);
    gl.drawBuffers([0, 1, 2].map((i) => (targets[i] ? gl.COLOR_ATTACHMENT0 + i : gl.NONE))); gl.colorMask(true, true, true, true);
  }

  /* ---- pictures ---- */
  /** Makes room for pictures of this size. Slot 0 = colour (or the only picture), 1 = normal + roughness, 2 = mask. */
  begin(w: number, h: number): void {
    if (w === this.w && h === this.h) return; const gl = this.gl; for (let i = 0; i < 3; i++) { gl.deleteTexture(this.pics[i]!); this.pics[i] = null; gl.deleteTexture(this.chains[i]!); this.chains[i] = null; }
    this.w = w; this.h = h; this.chainLevels = Math.max(0, mipCount(w, h) - 1);
  }
  private pic(slot: number): WebGLTexture { return this.pics[slot] ??= this.texture(this.gl.RGBA8, this.w, this.h, 1); }
  private chain(slot: number): WebGLTexture { return this.chains[slot] ??= this.texture(slot === 2 ? this.gl.RGBA8 : this.gl.RGBA16F, Math.max(1, this.w >> 1), Math.max(1, this.h >> 1), Math.max(1, this.chainLevels)); }
  /** Copies rows y0..y1 of a decoded picture to the GPU. */
  upload(slot: number, source: Picture, y0 = 0, y1 = this.h): void {
    const gl = this.gl; this.bind(0, this.pic(slot)); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    if (y0 === 0 && y1 === this.h) { gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, source as TexImageSource); return; }
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, y0); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y0, this.w, y1 - y0, gl.RGBA, gl.UNSIGNED_BYTE, source as TexImageSource); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
  }
  /** Draws a procedural material into the three picture slots. */
  standIn(s: StandIn, mask: boolean): void {
    const gl = this.gl, u = this.use(this.prepare('standin', () => STAND_IN_SOURCE)); this.attach([this.pic(0), this.pic(1), mask ? this.pic(2) : null], 0);
    gl.uniform1i(u('uKind'), s.kind); gl.uniform3fv(u('uTone'), s.tone); gl.uniform1f(u('uRough'), s.rough); gl.uniform1f(u('uSeed'), s.seed); gl.uniform2f(u('uGrid'), s.cols, s.rows); gl.uniform2f(u('uTexel'), 1 / this.w, 1 / this.h); this.draw(this.w, this.h);
  }
  /** Fills a slot with one value (0..1), e.g. a flat normal with medium roughness. */
  fill(slot: number, v: readonly number[]): void { const gl = this.gl; this.attach([this.pic(slot)], 0); gl.disable(gl.SCISSOR_TEST); gl.clearBufferfv(gl.COLOR, 0, new Float32Array(v)); }

  /* ---- mip chain ---- */
  /** Builds level 1.. for the used slots, at most `slice` output texels per step. A single picture sits in slot 0, whatever it contains. */
  *mips(content: Content, mask: boolean, srgb: boolean, o: EncodeOptions, slice = Infinity): Generator<number> {
    const gl = this.gl, layer = content === 'layer', normalOnly = content === 'normal', chains = [this.chain(0), layer ? this.chain(1) : null, mask ? this.chain(2) : null], maps = 1 + Number(layer) + Number(mask);
    for (let l = 0; l < this.chainLevels; l++) {
      const first = l === 0, u = this.use(this.mipProgram(first, content, mask)), iw = Math.max(1, this.w >> l), ih = Math.max(1, this.h >> l), ow = Math.max(1, this.w >> (l + 1)), oh = Math.max(1, this.h >> (l + 1));
      // reading and writing different levels of one texture is allowed as long as the sampler cannot reach the level that is being drawn
      for (let i = 0; i < 3; i++) { const c = chains[i]; this.bind(i, first ? this.pics[i] ?? null : c ?? null); if (!first && c) { gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, l - 1); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, l - 1); } }
      if (normalOnly) this.bind(1, first ? this.pics[0]! : chains[0]!);
      this.attach(chains, l); gl.uniform1i(u('uA'), 0); gl.uniform1i(u('uB'), 1); gl.uniform1i(u('uC'), 2); gl.uniform2i(u('uIn'), iw, ih); gl.uniform2i(u('uOut'), ow, oh);
      gl.uniform1i(u('uFlip'), o.flip ? 1 : 0); gl.uniform1i(u('uWrap'), o.wrap ? 1 : 0); gl.uniform1i(u('uSrgb'), srgb ? 1 : 0); gl.uniform1f(u('uSharp'), this.sharp);
      const step = Math.max(4, Math.floor(slice / ow)); for (let y = 0; y < oh; y += step) { const end = Math.min(oh, y + step); this.draw(ow, oh, y, end); yield (end - y) * ow * maps * 6e-6; }
    }
    for (const c of chains) if (c) { this.bind(0, c); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, 0); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, Math.max(0, this.chainLevels - 1)); }
  }

  /* ---- blocks ---- */
  /** Number of rows of the output target that this many bytes need. */
  rows(bytes: number): number { return Math.ceil(bytes / ROW); }
  private output(rows: number): void { const gl = this.gl; if (rows > this.targetRows) { gl.deleteTexture(this.target); this.target = this.texture(gl.RGBA32UI, WIDTH, rows, 1); this.targetRows = rows; } this.attach([this.target], 0); }
  /** Encodes one map completely, at most `slice` rows of the target per step. slot = where its picture is, base = how many levels to skip because the picture is larger than wanted. */
  *encode(out: Output, slot: number, w: number, h: number, base: number, o: EncodeOptions, slice = Infinity): Generator<number> {
    const gl = this.gl, { levels, bytes } = levelsOf(w, h, out.format, o.mips), rows = this.rows(bytes), unit = UNIT_BYTES[out.format], start = new Int32Array(15), split = base > 0 ? 0 : Math.min(rows, this.rows(levels[1]?.offset ?? bytes)), c = out.content;
    levels.forEach((l, i) => { start[i] = l.offset / unit; }); this.output(rows);
    for (const chained of [false, true]) for (const pass of PASSES[out.format]) {
      const from = chained ? split : 0, to = chained ? rows : split; if (from >= to) continue; const u = this.use(this.kernel(pass.kernel, c)), rough = c === 'layer' && pass.kernel === 'scalar';
      this.bind(0, chained ? this.chains[slot]! : this.pics[rough ? 1 : slot]!); this.bind(1, this.pics[1]!); this.bind(2, this.chains[slot]!); this.bind(3, c === 'alpha' && this.cover ? this.cover : this.one);
      gl.uniform1i(u('uFrom'), 0); gl.uniform1i(u('uB'), 1); gl.uniform1i(u('uChain'), 2); gl.uniform1i(u('uCover'), 3); gl.uniform1i(u('uChained'), chained ? 1 : 0); gl.uniform1i(u('uLod'), chained ? base - 1 : 0); gl.uniform1i(u('uTop'), !chained && o.flip ? this.h - 1 : -1);
      gl.uniform1iv(u('uStart[0]'), start); gl.uniform1i(u('uLevels'), chained ? levels.length : 1); gl.uniform1i(u('uUnits'), bytes / unit); gl.uniform2i(u('uSize'), w, h); gl.uniform1i(u('uPer'), pass.per);   // the search for the level costs 20 %: skip it for level 0 gl.uniform1i(u('uHalf'), pass.half);
      gl.uniform1i(u('uSrgb'), out.srgb ? 1 : 0); gl.uniform2i(u('uPic'), this.w, this.h); gl.uniform1i(u('uChainLevels'), this.chainLevels); gl.uniform2i(u('uCells'), this.cover && c === 'alpha' ? o.cells[0] : 1, this.cover && c === 'alpha' ? o.cells[1] : 1);
      if (pass.kernel === 'plain') gl.uniform1i(u('uContent'), CONTENTS.indexOf(c)); else if (pass.kernel === 'color') { gl.uniform1i(u('uRounds'), this.rounds); gl.uniform1i(u('uConvert'), chained && out.srgb ? 1 : 0); }
      else {
        const normal = c === 'normal'; gl.uniform1i(u('uFine'), 4); gl.uniform1i(u('uPair'), pass.right ? 1 : 0); gl.uniform1i(u('uRoot'), rough && chained ? 1 : 0); gl.uniform2f(u('uScale'), normal && chained ? 127 : 255, normal && chained ? 128 : c === 'color' ? 255 : 0);
        gl.uniform4f(u('uPickX'), normal ? 1 : 0, 0, rough && !chained ? 1 : 0, c === 'alpha' || (rough && chained) ? 1 : 0); gl.uniform4f(u('uPickY'), 0, 1, 0, 0);
      }
      gl.colorMask(pass.left, pass.left, pass.right, pass.right);
      for (let y = from; y < to; y += slice) { const end = Math.min(to, y + slice); this.draw(WIDTH, rows, y, end); yield (end - y) * WIDTH * pass.ns * 1e-6; }
    }
    gl.colorMask(true, true, true, true);
  }

  /* ---- alpha coverage ---- */
  /** Draws the alpha of every level for readBack(); returns the number of bytes. */
  packAlpha(w: number, h: number, base: number, o: EncodeOptions): number {
    const gl = this.gl, { levels, bytes } = levelsOf(w, h, 'rgba8', o.mips), count = bytes / 4, rows = this.rows(count), start = new Int32Array(15), u = this.use(this.prepare('alpha', () => ALPHA_SOURCE)); levels.forEach((l, i) => { start[i] = l.offset / 4; }); this.output(rows);
    this.bind(0, this.pics[0]!); this.bind(1, this.chains[0]!); gl.uniform1i(u('uA'), 0); gl.uniform1i(u('uChain'), 1); gl.uniform1iv(u('uStart[0]'), start); gl.uniform1i(u('uLevels'), levels.length); gl.uniform1i(u('uUnits'), count); gl.uniform2i(u('uSize'), w, h);
    gl.uniform1i(u('uBase'), base); gl.uniform1i(u('uFlip'), o.flip ? 1 : 0); gl.uniform2i(u('uPic'), this.w, this.h); this.draw(WIDTH, rows); return count;
  }
  /** Averaging makes leaves thinner with every level until trees vanish in the distance. This finds the alpha multiplier per level (and per atlas cell) that keeps the share of
   *  texels passing the alpha test the same as at full size, and stores it for encode(). Returns the multipliers for inspection. */
  coverage(alpha: Uint8Array, w: number, h: number, o: EncodeOptions): Float32Array {
    const gl = this.gl, { levels } = levelsOf(w, h, 'rgba8', o.mips), [cx, cy] = o.cells, cells = cx * cy, scale = new Float32Array(levels.length * cells).fill(1), wanted = new Float32Array(cells), H = new Uint32Array(257 * cells), ref = Math.max(1, Math.round(o.alphaTest * 255));
    levels.forEach((l, li) => {
      H.fill(0); let i = l.offset / 4; for (let y = 0; y < l.h; y++) { const row = Math.floor((y * cy) / l.h) * cx; for (let x = 0; x < l.w; x++) { const c = (row + Math.floor((x * cx) / l.w)) * 257; H[c + alpha[i++]!]!++; H[c + 256]!++; } }
      for (let c = 0; c < cells; c++) {
        const at = c * 257, total = H[at + 256]!, id = c * levels.length + li; if (li === 0) { let n = 0; for (let v = ref; v < 256; v++) n += H[at + v]!; wanted[c] = n / (total || 1); continue; }
        if (total < 16 || wanted[c]! <= 0 || wanted[c]! >= 1) { scale[id] = scale[id - 1]!; continue; }     // too few texels to measure: keep the last factor
        let n = 0, v = 255; const need = wanted[c]! * total; for (; v > 0; v--) { if (n + H[at + v]! >= need) break; n += H[at + v]!; }
        const cut = v + 1 - (need - n) / Math.max(1, H[at + v]!); scale[id] = Math.min(6, Math.max(0.5, ref / Math.max(cut, 1)));
      }
    });
    gl.deleteTexture(this.cover); this.cover = this.texture(gl.R32F, levels.length, cells, 1); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, levels.length, cells, gl.RED, gl.FLOAT, scale); return scale;
  }
  dropCoverage(): void { this.gl.deleteTexture(this.cover); this.cover = null; }

  /** Queues a copy of the output target into a pixel buffer. Exactly one per buffer: a second one would force ANGLE to wait for the first. */
  readBack(buffer: WebGLBuffer, rows: number): void { const gl = this.gl; gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer); gl.readPixels(0, 0, WIDTH, rows, gl.RGBA_INTEGER, gl.UNSIGNED_INT, 0); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); }
  /** Frees the work textures (about 27 MB for 1024 px layers); they come back on demand. */
  trim(): void { const gl = this.gl; this.begin(0, 0); gl.deleteTexture(this.target); this.target = null; this.targetRows = 0; this.dropCoverage(); }
  dispose(): void { const gl = this.gl; this.trim(); for (const q of this.programs.values()) gl.deleteProgram(q.p); this.programs.clear(); gl.deleteVertexArray(this.vao); gl.deleteFramebuffer(this.fbo); gl.deleteTexture(this.one); }
}

/* ------------------------------------------------ jobs: what runs inside the worker ------------------------------------------------ */
export type Source = string | Blob | ImageBitmap;
export interface Job {
  id: number; /** Higher runs first. */ priority: number;
  /** Colour (or the only picture), normal + roughness, mask. */ c: Source | null; n: Source | null; m: Source | null;
  outputs: Output[]; /** Edge length: exact for array layers, upper limit for single textures. */ size: number; exact: boolean; options: EncodeOptions; /** What to draw when the files are missing; null = the job fails. */ standIn: StandIn | null;
}
export interface DoneMap { map: MapName; format: BlockFormat; data: ArrayBuffer }
export type ToHost = { t: 'job'; job: Job } | { t: 'cancel'; ids: number[] } | { t: 'priority'; id: number; priority: number } | { t: 'tick'; gpu: number } | { t: 'turbo'; on: boolean } | { t: 'recycle'; buffers: ArrayBuffer[] };
export type FromHost = { t: 'ready' } | { t: 'broken'; error: string } | { t: 'lost' } | { t: 'fail'; id: number; error: string }
  | { t: 'done'; id: number; w: number; h: number; /** The picture was 2^base times larger. */ base: number; maps: DoneMap[]; /** Files that do not exist. */ missing: string[]; /** Pictures that had an unusable size. */ resized: string[]; /** Milliseconds: download, decoding, GPU work (0 = unknown). */ fetch: number; decode: number; gpu: number };

interface Fetched { job: Job; files: (Blob | ImageBitmap | null)[]; missing: string[]; fetch: number }
interface Loaded { job: Job; pics: (ImageBitmap | null)[]; w: number; h: number; base: number; missing: string[]; resized: string[]; drawn: boolean; fetch: number; decode: number }
interface Pending { done: Loaded; sync: WebGLSync; reads: { out: Output; buffer: WebGLBuffer; size: number }[]; queries: WebGLQuery[]; estimate: number; polls: number }
const pause = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });
const RAW: ImageBitmapOptions = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' };
const MB = 1048576;

/** Runs jobs on a context of its own: downloads several and decodes two or three at once, encodes one at a time, collects finished blocks without ever waiting for the GPU.
 *  Turbo (loading screens) runs at full speed; otherwise the GPU work is cut into ~1 ms slices and every tick (= frame of the game) allows `gpu` milliseconds of them. */
export class EncodeHost {
  readonly encoder: BlockEncoder; private gl: WebGL2RenderingContext; private post: (m: FromHost, transfer: Transferable[]) => void; private lanes = Math.max(1, Math.min(4, (globalThis.navigator?.hardwareConcurrency ?? 4) >> 1));
  private waiting: Job[] = []; private fetching = 0; private fetched: Fetched[] = []; private decoding = 0; private loaded: Loaded[] = []; private cancelled = new Set<number>(); private pending: Pending[] = []; private working = false; private collecting = false; private lost = false;
  private turbo = true; private credit = 0; private wake: (() => void) | null = null; private room: (() => void) | null = null; private speed = 1; private idle: ReturnType<typeof setTimeout> | undefined;
  private spare = new Map<number, ArrayBuffer[]>(); private buffers: { buffer: WebGLBuffer; size: number }[] = [];

  constructor(canvas: OffscreenCanvas | HTMLCanvasElement, post: (m: FromHost, transfer: Transferable[]) => void) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false }) as WebGL2RenderingContext | null; if (!gl) throw new Error('no WebGL2');
    this.gl = gl; this.post = post; this.encoder = new BlockEncoder(gl); canvas.addEventListener('webglcontextlost', () => { if (this.lost) return; this.lost = true; post({ t: 'lost' }, []); });
  }
  handle(m: ToHost): void {
    if (this.lost) return;
    if (m.t === 'job') { clearTimeout(this.idle); this.idle = undefined; this.waiting.push(m.job); this.encoder.prepared(m.job.outputs, m.job.options.mips || m.job.size > 0, m.job.options.alphaTest > 0, false); queueMicrotask(() => this.load()); }
    else if (m.t === 'cancel') for (const id of m.ids) {
      const w = this.waiting.findIndex((x) => x.id === id), f = this.fetched.findIndex((x) => x.job.id === id), l = this.loaded.findIndex((x) => x.job.id === id);
      if (w >= 0) this.waiting.splice(w, 1); else if (f >= 0) this.fetched.splice(f, 1); else if (l >= 0) this.close(this.loaded.splice(l, 1)[0]!); else this.cancelled.add(id);
    }
    else if (m.t === 'priority') { for (const x of [...this.waiting, ...this.fetched.map((f) => f.job), ...this.loaded.map((l) => l.job)]) if (x.id === m.id) x.priority = m.priority; }
    else if (m.t === 'tick') { this.credit = Math.min(m.gpu, this.credit + m.gpu); this.wake?.(); }
    else if (m.t === 'turbo') { this.turbo = m.on; this.wake?.(); this.load(); }
    else for (const b of m.buffers) { const list = this.spare.get(b.byteLength); if (!list) this.spare.set(b.byteLength, [b]); else if (list.length < 6) list.push(b); }
  }
  private close(l: Loaded): void { for (const p of l.pics) p?.close(); l.pics = []; }

  /* ---- download and decode ---- */
  private take1<T>(list: T[], job: (x: T) => Job): T { let best = 0; for (let i = 1; i < list.length; i++) if (job(list[i]!).priority > job(list[best]!).priority) best = i; return list.splice(best, 1)[0]!; }
  /** Downloads wait for the network, so many may overlap; decoding keeps a processor core busy, so only a few may (one while the game runs). */
  private load(): void {
    const files = this.turbo ? 8 : 2, lanes = this.turbo ? this.lanes : 1, failed = (id: number) => (e: unknown) => { if (!this.cancelled.delete(id)) this.post({ t: 'fail', id, error: String((e as Error)?.message ?? e) }, []); };
    while (!this.lost && this.waiting.length && this.fetching + this.fetched.length < files) {
      const job = this.take1(this.waiting, (x) => x); this.fetching++; this.download(job).then((f) => { if (!this.cancelled.delete(job.id)) this.fetched.push(f); }, failed(job.id)).finally(() => { this.fetching--; this.load(); void this.work(); });
    }
    while (!this.lost && this.fetched.length && this.decoding < lanes && this.decoding + this.loaded.length <= lanes) {
      const f = this.take1(this.fetched, (x) => x.job), id = f.job.id; this.decoding++; this.open(f).then((l) => { if (this.cancelled.delete(id)) this.close(l); else this.loaded.push(l); }, failed(id)).finally(() => { this.decoding--; this.load(); void this.work(); });
    }
  }
  private async download(job: Job): Promise<Fetched> {
    const t0 = performance.now(), missing: string[] = [], one = async (src: Source | null): Promise<Blob | ImageBitmap | null> => {
      if (typeof src !== 'string') return src;
      for (let tries = 0; ; tries++) {
        try { const r = await fetch(src); if (r.status >= 500) throw new Error(`HTTP ${r.status}`); if (!r.ok || /text\/html/.test(r.headers.get('content-type') ?? '')) { missing.push(src); return null; } return await r.blob(); }   // dev servers answer missing files with index.html
        catch { if (tries === 2) { missing.push(src); return null; } await pause(400 * 4 ** tries); }
      }
    };
    return { job, files: await Promise.all([one(job.c), one(job.n), one(job.m)]), missing, fetch: performance.now() - t0 };
  }
  private async open(f: Fetched): Promise<Loaded> {
    const { job, missing } = f, t0 = performance.now(), resized: string[] = [], src = [job.c, job.n, job.m], name = (i: number) => (typeof src[i] === 'string' ? src[i] as string : 'picture');
    const decode = async (x: Blob | ImageBitmap | null, i: number): Promise<ImageBitmap | null> => { if (!x || x instanceof ImageBitmap) return x; try { return await createImageBitmap(x, RAW); } catch { missing.push(name(i) + ' (not a picture)'); return null; } };
    const pics: (ImageBitmap | null)[] = []; if (this.turbo) pics.push(...await Promise.all(f.files.map(decode))); else for (let i = 0; i < 3; i++) pics.push(await decode(f.files[i]!, i));
    const main = pics[0]; if (!main) { for (const p of pics) p?.close(); if (!job.standIn) throw new Error(`file not found: ${missing[0] ?? '?'}`); return { job, pics: [], w: job.size, h: job.size, base: 0, missing, resized, drawn: true, fetch: f.fetch, decode: 0 }; }
    // BC blocks need sides that are multiples of 4 at the first level that is kept; array layers must match exactly
    let base = 0; const limit = job.size || 16384; while (Math.max(main.width, main.height) >> base > limit) base++;
    const fit = (v: number) => Math.max(4, Math.round(v / (4 << base)) * 4) << base; let w = fit(main.width), h = fit(main.height); if (job.exact && (w >> base !== job.size || h >> base !== job.size)) { base = 0; w = h = job.size; }
    for (let i = 0; i < 3; i++) { const p = pics[i]; if (!p || (p.width === w && p.height === h)) continue; if (typeof src[i] === 'string') resized.push(`${name(i)} (${p.width} x ${p.height})`); pics[i] = await createImageBitmap(p, { ...RAW, resizeWidth: w, resizeHeight: h, resizeQuality: 'high' }); p.close(); }
    return { job, pics, w, h, base, missing, resized, drawn: false, fetch: f.fetch, decode: performance.now() - t0 };
  }

  /* ---- GPU work ---- */
  private async work(): Promise<void> {
    if (this.working || this.lost) return; this.working = true;
    try {
      while (this.loaded.length && !this.lost) {
        const l = this.take1(this.loaded, (x) => x.job); this.load();
        try { await this.encode(l); } catch (e) { if (!this.lost) this.post({ t: 'fail', id: l.job.id, error: String((e as Error)?.message ?? e) }, []); } finally { this.close(l); }
      }
    } finally { this.working = false; }
    if (!this.waiting.length && !this.fetching && !this.fetched.length && !this.decoding && !this.loaded.length && !this.lost) { clearTimeout(this.idle); this.idle = setTimeout(() => this.trim(), 4000); }
  }
  private trim(): void { if (this.pending.length || this.working || this.lost) return; this.encoder.trim(); this.spare.clear(); for (const b of this.buffers) this.gl.deleteBuffer(b.buffer); this.buffers = []; }
  /** Runs the steps of a generator, each inside a timer query, and waits for the next frame whenever this frame's share of the GPU is used up. */
  private async run(steps: Iterator<number>, p: Pending): Promise<void> {
    const gl = this.gl, t = this.encoder.timer; let budget = 0;
    for (;;) {
      while (!this.turbo && this.credit <= 0 && !this.lost) { gl.flush(); await new Promise<void>((r) => { this.wake = r; }); this.wake = null; }
      const q = t && !gl.isContextLost() ? gl.createQuery() : null; if (q) gl.beginQuery(t!.TIME_ELAPSED_EXT, q); const r = steps.next(); if (q) { gl.endQuery(t!.TIME_ELAPSED_EXT); p.queries.push(q); }
      if (r.done || this.lost) return; p.estimate += r.value; this.credit -= r.value * this.speed; budget += r.value; if (this.turbo && budget > 4) { budget = 0; gl.flush(); }
    }
  }
  private take(size: number): WebGLBuffer {
    const gl = this.gl, i = this.buffers.findIndex((b) => b.size === size); if (i >= 0) return this.buffers.splice(i, 1)[0]!.buffer;
    const buffer = gl.createBuffer()!; gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer); gl.bufferData(gl.PIXEL_PACK_BUFFER, size, gl.STREAM_READ); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); return buffer;
  }
  private give(buffer: WebGLBuffer, size: number): void { this.buffers.push({ buffer, size }); if (this.buffers.length > 8) this.gl.deleteBuffer(this.buffers.shift()!.buffer); }
  private async passed(sync: WebGLSync): Promise<void> { const gl = this.gl; gl.flush(); for (;;) { const s = gl.clientWaitSync(sync, 0, 0); if (s !== gl.TIMEOUT_EXPIRED || this.lost) break; await pause(2); } gl.deleteSync(sync); }

  private *prepareMaps(l: Loaded): Generator<number> {
    const e = this.encoder, { job, w, h } = l, layer = job.outputs[0]!.content === 'layer', mask = job.outputs.some((o) => o.map === 'mask'), band = this.turbo ? h : Math.max(16, Math.floor(MB / 2 / (w * 4)));
    if (l.drawn) { e.standIn(job.standIn!, mask); yield 3; }
    else {
      for (let slot = 0; slot < 3; slot++) { const p = l.pics[slot]; if (!p) continue; for (let y = 0; y < h; y += band) { const end = Math.min(h, y + band); e.upload(slot, p, y, end); yield ((end - y) * w * 4 / MB) * 0.6; } p.close(); l.pics[slot] = null; if (slot === 1) layer; }
      if (layer && !job.n || layer && l.missing.includes(job.n as string)) { e.fill(1, [128 / 255, 128 / 255, 0.85, 1]); yield 0.1; } if (mask && (!job.m || l.missing.includes(job.m as string))) { e.fill(2, [0, 0, 0, 1]); yield 0.1; }
    }
    if (job.options.mips || l.base > 0) yield* e.mips(job.outputs[0]!.content, mask, job.outputs[0]!.srgb, job.options, this.turbo ? Infinity : 65536);
  }
  private *encodeMaps(l: Loaded, p: Pending): Generator<number> {
    const e = this.encoder, { job, base } = l, layer = job.outputs[0]!.content === 'layer', w = l.w >> base, h = l.h >> base;
    for (const out of job.outputs) {
      const slot = out.map === 'mask' ? 2 : out.map === 'normal' && layer ? 1 : 0, rows = e.rows(levelsOf(w, h, out.format, job.options.mips).bytes), size = rows * ROW; yield* e.encode(out, slot, w, h, base, job.options, this.turbo ? Infinity : 96);
      const buffer = this.take(size); e.readBack(buffer, rows); p.reads.push({ out, buffer, size }); yield 0.1;
    }
  }
  private async encode(l: Loaded): Promise<void> {
    const gl = this.gl, e = this.encoder, { job, base } = l, o = job.options, cut = o.alphaTest > 0 && job.outputs[0]!.content === 'alpha' && o.mips, p: Pending = { done: l, sync: null as unknown as WebGLSync, reads: [], queries: [], estimate: 0, polls: 0 };
    while (!e.prepared(job.outputs, o.mips || base > 0, cut, l.drawn)) { if (this.lost) return; await pause(3); }
    while (this.pending.length > 1 && !this.lost) await new Promise<void>((r) => { this.room = r; });                       // never more than two finished layers in flight
    e.begin(l.w, l.h); e.dropCoverage(); await this.run(this.prepareMaps(l), p); if (this.lost) return;
    if (cut) {
      const w = l.w >> base, h = l.h >> base, count = e.packAlpha(w, h, base, o), rows = e.rows(count), buffer = this.take(rows * ROW); e.readBack(buffer, rows); await this.passed(gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)!); if (this.lost) return;
      const alpha = new Uint8Array(count); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer); gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, alpha); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); this.give(buffer, rows * ROW); e.coverage(alpha, w, h, o);
    }
    await this.run(this.encodeMaps(l, p), p); if (this.lost) return; p.sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)!; gl.flush(); this.pending.push(p); void this.collect();
  }

  /* ---- results ---- */
  private async collect(): Promise<void> {
    if (this.collecting) return; this.collecting = true; const gl = this.gl, t = this.encoder.timer;
    while (this.pending.length && !this.lost) {
      const p = this.pending[0]!, s = gl.clientWaitSync(p.sync, 0, 0); if (s === gl.TIMEOUT_EXPIRED) { await pause(this.turbo ? 2 : 5); continue; }
      if (p.queries.length && p.polls++ < 6 && !gl.getQueryParameter(p.queries[p.queries.length - 1]!, gl.QUERY_RESULT_AVAILABLE)) { await pause(2); continue; }
      let gpu = 0; const odd = t ? gl.getParameter(t.GPU_DISJOINT_EXT) as boolean : true; for (const q of p.queries) { if (!odd && gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) gpu += (gl.getQueryParameter(q, gl.QUERY_RESULT) as number) / 1e6; gl.deleteQuery(q); }
      if (gpu > 0 && p.estimate > 0) this.speed += (Math.min(8, Math.max(0.02, gpu / p.estimate)) - this.speed) * 0.25;
      const maps: DoneMap[] = []; for (const r of p.reads) {
        const data = this.spare.get(r.size)?.pop() ?? new ArrayBuffer(r.size); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, r.buffer); gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, new Uint8Array(data)); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); this.give(r.buffer, r.size); maps.push({ map: r.out.map, format: r.out.format, data });
      }
      gl.deleteSync(p.sync); this.pending.shift(); const l = p.done; if (!this.cancelled.delete(l.job.id)) this.post({ t: 'done', id: l.job.id, w: l.w >> l.base, h: l.h >> l.base, base: l.base, maps, missing: l.missing, resized: l.resized, fetch: l.fetch, decode: l.decode, gpu }, maps.map((m) => m.data)); this.room?.(); this.room = null;
    }
    this.collecting = false;
  }
}

/* ------------------------------------------------ worker entry ------------------------------------------------ */
export const WORKER_NAME = 'metalrim-textures';
{
  const g = globalThis as unknown as { DedicatedWorkerGlobalScope?: unknown; name?: string; postMessage(m: FromHost, t: Transferable[]): void; onmessage: ((e: MessageEvent<ToHost>) => void) | null };
  if (typeof g.DedicatedWorkerGlobalScope === 'function' && g.name === WORKER_NAME) {
    try { const host = new EncodeHost(new OffscreenCanvas(1, 1), (m, t) => g.postMessage(m, t)); g.onmessage = (e) => host.handle(e.data); g.postMessage({ t: 'ready' }, []); }
    catch (e) { g.postMessage({ t: 'broken', error: String((e as Error)?.message ?? e) }, []); }
  }
}
