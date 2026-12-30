// Finds out what every texel of an avatar is (top, legs, hair, skin or anything else), removes prints and logos and writes masks at half the texture size.
import { lerp, clamp, smooth } from './math.mjs';
const lin = new Float32Array(256); for (let i = 0; i < 256; i++) lin[i] = i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4;
export const toLinear = (b) => lin[b]; export const toByte = (v) => Math.round(255 * clamp(v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055, 0, 1));
export const luminance = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Layout of the two body texture sheets: every man shares one, every woman the other. */
export function bodyPart(sex, u, v, { legs, legSide = 0.175 }) {
  const side = Math.abs(u - 0.5);
  if (sex === 'm') return v > 0.84 && side > 0.235 ? 'hand' : side > 0.195 ? (v < 0.43 ? (v >= legs[0] && v < legs[1] ? 'leg' : 'shin') : 'arm') : v < 0.88 ? 'torso' : 'other';
  return v < 0.285 && side > 0.3 ? 'hand' : v < 0.3 && side > 0.17 ? 'shoe' : side > legSide && v >= legs[0] ? (v < legs[1] ? 'leg' : 'shin') : side > 0.175 && v < 0.56 ? 'arm' : 'torso';
}
/** Copies clean cloth over prints; the copy follows the brightness around the hole. */
export function repair(img, fixes) {
  const W = img.width, H = img.height, C = img.channels, d = Buffer.from(img.data);
  for (const f of fixes) { const [x0, y0, x1, y1] = [f.rect[0] * W, f.rect[1] * H, f.rect[2] * W, f.rect[3] * H].map(Math.round), ox = Math.round(f.from[0] * W), oy = Math.round(f.from[1] * H), ring = [0, 0, 0], src = [0, 0, 0]; let n = 0, m = 0;
    const from = (x, y) => (((y + oy) * W + (f.mirror ? x0 + ox + (x1 - x) - (x1 - x0) * 0 : x + ox)) * C);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const e = Math.min(x - x0, x1 - 1 - x, y - y0, y1 - 1 - y), s = from(x, y); for (let k = 0; k < 3; k++) src[k] += img.data[s + k]; m++; if (e < 4) { for (let k = 0; k < 3; k++) ring[k] += img.data[(y * W + x) * C + k]; n++; } }
    const gain = ring.map((v, k) => (v / n) / Math.max(1, src[k] / m)), feather = 0.12 * Math.min(x1 - x0, y1 - y0);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const w = clamp(Math.min(x - x0, x1 - 1 - x, y - y0, y1 - 1 - y) / feather, 0, 1), i = (y * W + x) * C, s = from(x, y); for (let k = 0; k < 3; k++) d[i + k] = clamp(lerp(img.data[i + k], img.data[s + k] * gain[k], w), 0, 255); }
  }
  return { ...img, data: d };
}
const half = (img) => { const W = img.width >> 1, H = img.height >> 1, C = img.channels, o = new Float32Array(W * H * 4); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let r = 0, g = 0, b = 0, a = 0; for (let j = 0; j < 4; j++) { const i = ((y * 2 + (j >> 1)) * img.width + x * 2 + (j & 1)) * C; r += lin[img.data[i]]; g += lin[img.data[i + 1]]; b += lin[img.data[i + 2]]; a += C === 4 ? img.data[i + 3] : 255; } const p = (y * W + x) * 4; o[p] = r / 4; o[p + 1] = g / 4; o[p + 2] = b / 4; o[p + 3] = a / 1020; } return { W, H, o }; };
const blur = (m, W, H, r) => { for (const [dx, dy] of [[1, 0], [0, 1]]) { const c = Float32Array.from(m); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let s = 0, n = 0; for (let k = -r; k <= r; k++) { const X = x + k * dx, Y = y + k * dy; if (X < 0 || Y < 0 || X >= W || Y >= H) continue; s += c[Y * W + X]; n++; } m[y * W + x] = s / n; } } return m; };
/** Perceptual-ish coordinates for clustering: brightness counts less than hue. */
const feat = (r, g, b) => { const l = Math.cbrt(luminance(r, g, b) + 1e-4), s = r + g + b + 0.02; return [l * 0.55, (r / s) * 1.5, (g / s) * 1.5]; };

/** masks[material] = { W, H, m: Float32Array(W * H * 3) } with weights for top, legs, hair. */
export function classify(p, a) {
  const masks = a.materials.map(() => null), body = a.materials.findIndex((m) => /_body$/i.test(m)), head = a.materials.findIndex((m) => /_head$/i.test(m)), B = half(a.textures[body]), HD = half(a.textures[head]);
  // skin reference: the hands are at a known place of the body sheet, gloves are avoided by looking at the face as well
  const mean = (I, x0, y0, x1, y1) => { let r = 0, g = 0, b = 0, n = 0; for (let y = Math.floor(y0 * I.H); y < y1 * I.H; y++) for (let x = Math.floor(x0 * I.W); x < x1 * I.W; x++) { const i = (y * I.W + x) * 4; r += I.o[i]; g += I.o[i + 1]; b += I.o[i + 2]; n++; } return [r / n, g / n, b / n]; };
  const hand = p.sex === 'm' ? mean(B, 0.05, 0.87, 0.18, 0.93) : mean(B, 0.03, 0.06, 0.13, 0.18), face = mean(HD, 0.4, 0.33, 0.46, 0.38);
  const chroma = (r, g, b) => { const s = r + g + b + 0.004; return [r / s, g / s]; }, skinness = (r, g, b, ref) => { const c = chroma(r, g, b), q = chroma(...ref), l = luminance(r, g, b) / luminance(...ref), d = Math.hypot(c[0] - q[0], c[1] - q[1]); return (1 - smooth(0.045, 0.085, d)) * smooth(0.18, 0.35, l) * (1 - smooth(2.4, 3.2, l)); };
  const hexLin = (h) => [1, 3, 5].map((i) => lin[parseInt(h.slice(i, i + 2), 16)]);
  { const { W, H, o } = B, top = new Float32Array(W * H), leg = new Float32Array(W * H), bare = { arm: /a/.test(p.bare), torso: /t/.test(p.bare), leg: /l/.test(p.bare) }, arm = p.sex === 'm' ? mean(B, 0.06, 0.62, 0.2, 0.74) : mean(B, 0.05, 0.36, 0.18, 0.46), refs = bare.arm ? [hand, face, arm] : [hand, face];
    const T = typeof p.top === 'object' ? [...p.top.main.map((h) => [0, h]), ...p.top.keep.map((h) => [1, h]), ...(p.top.legs ?? []).map((h) => [2, h])].map(([k, h]) => [k, feat(...hexLin(h))]) : null;
    for (let i = 0; i < W * H; i++) {
      const r = o[i * 4], g = o[i * 4 + 1], b = o[i * 4 + 2], v = (((i / W) | 0) + 0.5) / H; let k = bodyPart(p.sex, ((i % W) + 0.5) / W, v, p); if (k === 'other' && p.low) k = 'torso'; if (r + g + b < 0.0006 || !(k === 'leg' || k === 'arm' || k === 'torso')) continue;
      const s = bare[k] ? Math.max(...refs.map((q) => skinness(r, g, b, q))) : 0; if (k === 'leg') { leg[i] = 1 - s; continue; } if (p.top === 'none') continue; let c = 0; if (T) { const f = feat(r, g, b); let d = 1e9; for (const [id, q] of T) { const e = (q[0] - f[0]) ** 2 + (q[1] - f[1]) ** 2 + (q[2] - f[2]) ** 2; if (e < d) { d = e; c = id; } } } if (c === 0) top[i] = 1 - s; else if (c === 2) leg[i] = 1 - s;
    }
    blur(top, W, H, 1); blur(leg, W, H, 1); const m = new Float32Array(W * H * 3); for (let i = 0; i < W * H; i++) { m[i * 3] = top[i]; m[i * 3 + 1] = leg[i]; } masks[body] = { W, H, m };
  }
  { const { W, H, o } = HD, hair = new Float32Array(W * H), end = p.hairEnd ?? (p.sex === 'm' ? 0.41 : 0.48), skinL = luminance(...face); if (p.hair !== 'none' && p.hair !== 'helmet') for (let i = 0; i < W * H; i++) {
      const u = ((i % W) + 0.5) / W, v = (((i / W) | 0) + 0.5) / H, side = Math.abs(u - 0.5), r = o[i * 4], g = o[i * 4 + 1], b = o[i * 4 + 2], l = luminance(r, g, b) / skinL; if (r + g + b < 0.0006) continue;
      const c = chroma(r, g, b), q = chroma(...face), d = Math.hypot(c[0] - q[0], (c[1] - q[1]) * 1.3), other = Math.max(smooth(0.03, 0.07, d), 1 - smooth(0.25, 0.5, l)); let w = 0;
      if (p.hair === 'scarf') w = d > 0.06 && l > 0.55 && !(u < 0.34 && v > 0.86) && !(side < 0.22 && v > 0.1 && v < 0.585) ? 1 : 0;
      else if (p.hair === 'cap') w = v > 0.6 ? (u > 0.2 && !(u < 0.3 && v < 0.82) ? other : 0) : v < 0.27 && side > 0.16 ? 1 : 0;
      else if (p.hair === 'beanie') w = v < 0.335 && (side > 0.23 || v < 0.165) ? other : 0;
      else if (v > 0.6) w = u > 0.36 || (u > 0.17 && v < 0.84) ? other : 0;
      else if (v < end + 0.04) { const face0 = side < 0.17 && v > (p.bangs ? 0.262 : 0.2) && v < 0.6, neck = side < 0.24 && v > 0.38; w = face0 || neck ? 0 : other * (1 - smooth(end, end + 0.04, v)); }
      hair[i] = w; }
    blur(hair, W, H, 2); const m = new Float32Array(W * H * 3); for (let i = 0; i < W * H; i++) m[i * 3 + 2] = hair[i]; masks[head] = { W, H, m };
  }
  a.materials.forEach((n, i) => { if (masks[i]) return; const m = new Float32Array(3), h = /opacity/i.test(n) ? p.hair === 'auto' : /helmet/i.test(n) ? p.hair === 'helmet' : /cap$/.test(n); m[2] = h ? 1 : 0; masks[i] = { W: 1, H: 1, m }; });
  return { masks, skin: face };
}
