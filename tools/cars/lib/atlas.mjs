// Packs the parts of the source textures that slot "tex" still uses into one atlas (<= 1024 px) and rewrites the uvs.
import sharp from 'sharp';
import { slotId } from './mesh.mjs';

/** m: merged mesh, s: soup, tex: Textures. Returns { data, mime, alpha, size } or null. cfg = { size:1024, quality:86 } */
export async function buildAtlas(m, s, tex, cfg) {
  const T = slotId('tex'), max = cfg.size ?? 1024, uses = new Map(); for (let f = 0; f < m.n; f++) { if (m.slot[f] !== T || m.comp[f] < 0) continue; const mi = s.parts[s.comps[m.comp[f]].part].mat; let l = uses.get(mi); if (!l) uses.set(mi, l = []); l.push(f); } if (!uses.size) return null;
  const tiles = [], enc = (v) => Math.round(Math.pow(Math.max(0, Math.min(1, v)), 1 / 2.2) * 255); let alpha = false;
  for (const [mi, faces] of uses) {
    const mat = s.materials[mi], img = await tex.load(mat.baseTex, 2048), fac = mat.color.slice(0, 3).map(enc).map((v) => v / 255); if (!img) { tiles.push({ faces, solid: fac, w: 8, h: 8, u0: 0, v0: 0, su: 1, sv: 1 }); continue; }
    // uv islands are kept together; whole-tile offsets are removed, real tiling is baked by repeating the texture region
    let u0 = 1e9, v0 = 1e9, u1 = -1e9, v1 = -1e9; for (const f of faces) { const o = f * 6, bu = Math.floor(Math.min(m.T[o], m.T[o + 2], m.T[o + 4]) + 1e-4), bv = Math.floor(Math.min(m.T[o + 1], m.T[o + 3], m.T[o + 5]) + 1e-4); for (let k = 0; k < 3; k++) { m.T[o + k * 2] -= bu; m.T[o + k * 2 + 1] -= bv; u0 = Math.min(u0, m.T[o + k * 2]); u1 = Math.max(u1, m.T[o + k * 2]); v0 = Math.min(v0, m.T[o + k * 2 + 1]); v1 = Math.max(v1, m.T[o + k * 2 + 1]); } }
    u0 = Math.max(0, u0 - 0.002); v0 = Math.max(0, v0 - 0.002); u1 = Math.min(4, u1 + 0.002); v1 = Math.min(4, v1 + 0.002); tiles.push({ faces, img, fac, u0, v0, su: u1 - u0, sv: v1 - v0, w: Math.max(4, Math.ceil((u1 - u0) * img.w)), h: Math.max(4, Math.ceil((v1 - v0) * img.h)), cut: mat.alphaMode !== 'OPAQUE' });
  }
  let size = max, k = 1, rects; const pack = (k2, S) => { const l = tiles.map((t) => ({ t, w: Math.max(4, Math.round(t.w * k2)) + 4, h: Math.max(4, Math.round(t.h * k2)) + 4 })).sort((a, b) => b.h - a.h); let x = 0, y = 0, row = 0; for (const r of l) { if (r.w > S) return null; if (x + r.w > S) { x = 0; y += row; row = 0; } if (y + r.h > S) return null; r.x = x; r.y = y; x += r.w; row = Math.max(row, r.h); } return l; };
  while (!(rects = pack(k, size))) k *= 0.93; while (size > 64 && pack(k, size / 2)) { size /= 2; rects = pack(k, size); }
  const out = Buffer.alloc(size * size * 4); for (let i = 0; i < size * size; i++) out[i * 4 + 3] = 255; const px = [0, 0, 0, 0];
  for (const r of rects) { const { t } = r, w = r.w - 4, h = r.h - 4, ss = t.img ? Math.min(4, Math.max(1, Math.ceil(t.w / w))) : 1; for (let y = -2; y < h + 2; y++) for (let x = -2; x < w + 2; x++) { let R = 0, G = 0, B = 0, A = 0; const cx = Math.max(0, Math.min(w - 1, x)), cy = Math.max(0, Math.min(h - 1, y)); if (t.solid) { [R, G, B] = t.solid; A = 1; } else { for (let j = 0; j < ss; j++) for (let i = 0; i < ss; i++) { tex.sample(t.img, t.u0 + (cx + (i + 0.5) / ss) / w * t.su, t.v0 + (cy + (j + 0.5) / ss) / h * t.sv, px); R += px[0]; G += px[1]; B += px[2]; A += px[3]; } const n = ss * ss; R = R / n * t.fac[0]; G = G / n * t.fac[1]; B = B / n * t.fac[2]; A /= n; } const o = ((r.y + 2 + y) * size + r.x + 2 + x) * 4; out[o] = R * 255; out[o + 1] = G * 255; out[o + 2] = B * 255; out[o + 3] = t.cut ? A * 255 : 255; if (t.cut && A < 0.9) alpha = true; }
    for (const f of t.faces) for (let q = 0; q < 3; q++) { const o = f * 6 + q * 2; m.T[o] = (r.x + 2 + Math.min(1, Math.max(0, (m.T[o] - t.u0) / t.su)) * w) / size; m.T[o + 1] = (r.y + 2 + Math.min(1, Math.max(0, (m.T[o + 1] - t.v0) / t.sv)) * h) / size; } }
  const img = sharp(out, { raw: { width: size, height: size, channels: 4 } }); return { data: await (alpha ? img : img.removeAlpha()).webp({ quality: cfg.quality ?? 86, alphaQuality: 90 }).toBuffer(), mime: 'image/webp', alpha, size };
}
