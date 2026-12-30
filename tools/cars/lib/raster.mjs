// A small software renderer. It exists so that drafting and iterating on a car needs neither the browser nor the machine-wide heavy lock:
// 60 k triangles render in ~40 ms per view. Two passes: rasterise into a G-buffer (depth, face, barycentrics), then shade.
import sharp from 'sharp';

const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Named views; directions point from the car to the camera, car space (+Z forward, +X left, +Y up). */
export const VIEWS = {
  front34: [0.72, 0.34, 1], front34r: [-0.72, 0.34, 1], rear34: [0.72, 0.36, -1], rear34r: [-0.72, 0.36, -1], left: [1, 0.0001, 0], right: [-1, 0.0001, 0], front: [0, 0.02, 1], rear: [0, 0.02, -1], top: [0, 1, 0.0001], under: [0, -1, 0.0001], high: [0.5, 1.1, 0.9], low: [0.75, 0.05, 1], under34: [0.6, -0.6, 0.9],
};

/** Camera that frames a box from a direction. ortho for axis views, long lens otherwise. */
export function makeCamera(dir, box, w, h, o = {}) {
  const f = norm(dir), up0 = Math.abs(f[1]) > 0.98 ? [0, 0, f[1] > 0 ? 1 : 1] : [0, 1, 0], r = norm(cross(up0, f)), u = cross(f, r), c = box.min.map((v, i) => (v + box.max[i]) / 2);
  let ex = 0, ey = 0, ez = 0; for (let i = 0; i < 8; i++) { const p = [i & 1 ? box.max[0] : box.min[0], i & 2 ? box.max[1] : box.min[1], i & 4 ? box.max[2] : box.min[2]].map((v, k) => v - c[k]); ex = Math.max(ex, Math.abs(dot(p, r))); ey = Math.max(ey, Math.abs(dot(p, u))); ez = Math.max(ez, Math.abs(dot(p, f))); }
  const axis = f.filter((v) => Math.abs(v) > 0.985).length > 0, dist = axis || o.ortho ? 0 : Math.max(ex, ey, ez) * (o.lens ?? 6), pad = o.pad ?? 1.04;
  const grow = dist ? dist / (dist - ez * 0.8) : 1, s = Math.min(w / 2 / (ex * grow * pad), h / 2 / (ey * grow * pad)) * (o.zoom ?? 1);
  return { f, r, u, c: o.look ?? c, s, dist, w, h };
}

/** Projects xyz positions; output x,y in pixels, z = depth towards the camera (bigger = nearer). */
export function project(pos, cam, out = new Float32Array(pos.length)) {
  const { f, r, u, c, s, dist, w, h } = cam;
  for (let i = 0; i < pos.length; i += 3) { const x = pos[i] - c[0], y = pos[i + 1] - c[1], z = pos[i + 2] - c[2], a = x * r[0] + y * r[1] + z * r[2], b = x * u[0] + y * u[1] + z * u[2], d = x * f[0] + y * f[1] + z * f[2], k = dist ? s * dist / Math.max(dist * 0.05, dist - d) : s; out[i] = w / 2 + a * k; out[i + 1] = h / 2 - b * k; out[i + 2] = d; }
  return out;
}

export class GBuffer {
  constructor(w, h) { this.w = w; this.h = h; this.z = new Float32Array(w * h); this.face = new Int32Array(w * h); this.b1 = new Float32Array(w * h); this.b2 = new Float32Array(w * h); this.clear(); }
  clear() { this.z.fill(-1e30); this.face.fill(-1); return this; }
  /** P: projected positions, idx: triangles, sel(face)=>bool optional filter, cull: 0 none, 1 back faces, -1 front faces, bias moves the depth towards the camera. */
  draw(P, idx, sel = null, cull = 0, bias = 0) {
    const { w, h, z: Z, face: F, b1: B1, b2: B2 } = this, nf = idx.length / 3 | 0;
    for (let f = 0; f < nf; f++) {
      if (sel && !sel(f)) continue; const a = idx[f * 3] * 3, b = idx[f * 3 + 1] * 3, c = idx[f * 3 + 2] * 3, ax = P[a], ay = P[a + 1], bx = P[b], by = P[b + 1], cx = P[c], cy = P[c + 1];
      const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax); if (area === 0 || area !== area) continue; if (cull && (area > 0) === (cull > 0)) continue; // screen y points down: front faces have negative area
      let x0 = Math.min(ax, bx, cx), x1 = Math.max(ax, bx, cx), y0 = Math.min(ay, by, cy), y1 = Math.max(ay, by, cy); if (x1 < 0 || y1 < 0 || x0 > w || y0 > h) continue; x0 = Math.max(0, Math.ceil(x0 - 0.5)); y0 = Math.max(0, Math.ceil(y0 - 0.5)); x1 = Math.min(w - 1, Math.floor(x1 - 0.5)); y1 = Math.min(h - 1, Math.floor(y1 - 0.5));
      const ia = 1 / area, az = P[a + 2] + bias, dbz = P[b + 2] - P[a + 2], dcz = P[c + 2] - P[a + 2], ux = (cy - ay) * ia, uy = -(cx - ax) * ia, vx = -(by - ay) * ia, vy = (bx - ax) * ia;
      for (let y = y0; y <= y1; y++) { const py = y + 0.5 - ay; let u = (x0 + 0.5 - ax) * ux + py * uy, v = (x0 + 0.5 - ax) * vx + py * vy, o = y * w + x0; for (let x = x0; x <= x1; x++, o++, u += ux, v += vx) { if (u < -1e-6 || v < -1e-6 || u + v > 1.000001) continue; const d = az + u * dbz + v * dcz; if (d > Z[o]) { Z[o] = d; F[o] = f; B1[o] = u; B2[o] = v; } } }
    }
    return this;
  }
}

/** Analytic photo studio: soft boxes above and beside, dark floor. Used for reflections (paint check) in software and mirrored by the lab. */
export function studio(x, y, z) {
  let l = y > 0 ? 0.16 + 0.34 * y : 0.10 + 0.05 * y; const top = smooth(0.72, 0.8, y) * smooth(0.62, 0.55, Math.abs(x)); l += 1.7 * top;
  const el = smooth(0.18, 0.24, y) * smooth(0.52, 0.46, y), az = Math.abs(x) / Math.max(1e-3, Math.hypot(x, z)); l += 1.25 * el * smooth(0.45, 0.55, az); l += 0.5 * el * smooth(0.35, 0.2, az); return l;
}
export const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const enc = (v) => 255 * Math.pow(v <= 0 ? 0 : v >= 1 ? 1 : v, 1 / 2.2);

/**
 * Shades a G-buffer to RGB. mesh = { pos, nrm|null, idx, ao|null }, colour(face) -> [r,g,b] linear.
 * mode: 'clay' (soft studio light), 'paint' (clear-coat reflections), 'zebra' (stripes for reading surface quality), 'flat', 'normal', 'ao', 'facing' (blue = front face, red = back face).
 */
export function shade(gb, mesh, cam, colour, mode = 'clay', out = new Uint8Array(gb.w * gb.h * 3).fill(238)) {
  const { w, h, face: F, b1: B1, b2: B2, z: Z } = gb, { pos, nrm, idx, ao } = mesh, { f: V, dist, c: C, r: R, u: U, s: S } = cam, L = norm([0.45, 0.85, 0.35]), G = [0, 0, 0];
  for (let o = 0; o < w * h; o++) {
    const f = F[o]; if (f < 0) continue; const a = idx[f * 3], b = idx[f * 3 + 1], c = idx[f * 3 + 2], v1 = B1[o], v2 = B2[o], v0 = 1 - v1 - v2; let nx, ny, nz;
    const e1x = pos[b * 3] - pos[a * 3], e1y = pos[b * 3 + 1] - pos[a * 3 + 1], e1z = pos[b * 3 + 2] - pos[a * 3 + 2], e2x = pos[c * 3] - pos[a * 3], e2y = pos[c * 3 + 1] - pos[a * 3 + 1], e2z = pos[c * 3 + 2] - pos[a * 3 + 2]; G[0] = e1y * e2z - e1z * e2y; G[1] = e1z * e2x - e1x * e2z; G[2] = e1x * e2y - e1y * e2x;
    if (nrm) { nx = nrm[a * 3] * v0 + nrm[b * 3] * v1 + nrm[c * 3] * v2; ny = nrm[a * 3 + 1] * v0 + nrm[b * 3 + 1] * v1 + nrm[c * 3 + 1] * v2; nz = nrm[a * 3 + 2] * v0 + nrm[b * 3 + 2] * v1 + nrm[c * 3 + 2] * v2; } else { nx = G[0]; ny = G[1]; nz = G[2]; }
    let l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l; let vx = V[0], vy = V[1], vz = V[2];
    if (dist) { const px = (o % w) - w / 2, py = h / 2 - (o / w | 0), k = 1 / S; vx = V[0] * dist - (R[0] * px + U[0] * py) * k; vy = V[1] * dist - (R[1] * px + U[1] * py) * k; vz = V[2] * dist - (R[2] * px + U[2] * py) * k; l = Math.hypot(vx, vy, vz); vx /= l; vy /= l; vz /= l; }
    const gd = G[0] * vx + G[1] * vy + G[2] * vz; let nv = nx * vx + ny * vy + nz * vz; const col = colour(f); let r = col[0], g = col[1], bl = col[2]; const q = o * 3;
    if (mode === 'facing') { const s = 0.35 + 0.65 * Math.abs(nv); if (gd > 0) { r = 0.25 * s; g = 0.4 * s; bl = 0.9 * s; } else { r = 0.95 * s; g = 0.12 * s; bl = 0.08 * s; } out[q] = enc(r); out[q + 1] = enc(g); out[q + 2] = enc(bl); continue; }
    if (nv < 0) { nx = -nx; ny = -ny; nz = -nz; nv = -nv; }
    if (mode === 'flat') { out[q] = enc(r); out[q + 1] = enc(g); out[q + 2] = enc(bl); continue; }
    if (mode === 'normal') { out[q] = 127 + 127 * nx; out[q + 1] = 127 + 127 * ny; out[q + 2] = 127 + 127 * nz; continue; }
    const occ = ao ? ao[a] * v0 + ao[b] * v1 + ao[c] * v2 : 1; if (mode === 'ao') { out[q] = out[q + 1] = out[q + 2] = enc(occ); continue; }
    const rx = 2 * nv * nx - vx, ry = 2 * nv * ny - vy, rz = 2 * nv * nz - vz;
    if (mode === 'zebra') { const t = Math.atan2(ry, Math.hypot(rx, rz)) * 9.5; const s = Math.sin(t * Math.PI); const k = smooth(-0.18, 0.18, s); const lum = 0.06 + 0.88 * k; out[q] = out[q + 1] = out[q + 2] = enc(lum); continue; }
    const hemi = 0.55 + 0.45 * ny, key = Math.max(0, nx * L[0] + ny * L[1] + nz * L[2]);
    if (mode === 'paint') { // col[3]: 0 clear-coat paint, 1 polished metal, 2 matt, 3 glass, 4 lamp
      const kind = col[3] ?? 0, e = studio(rx, ry, rz) * (0.3 + 0.7 * occ), F5 = Math.pow(1 - nv, 5), fr = (kind === 2 ? 0.015 + 0.12 * F5 : kind === 1 ? 0 : 0.045 + 0.9 * F5), d = (hemi * 0.34 + key * 0.42) * (0.12 + 0.88 * occ) * (kind === 1 ? 0.25 : 1), k = kind === 0 ? 0.42 : kind === 1 ? 0.85 : kind === 4 ? 0.25 : 0.04, em = kind === 4 ? 0.35 : 0; r = r * (d + em) + r * e * k + e * fr; g = g * (d + em) + g * e * k + e * fr; bl = bl * (d + em) + bl * e * k + e * fr; const t = (v) => v * (1 + v / 6) / (1 + v * 0.62); r = t(r); g = t(g); bl = t(bl); }
    else { const d = (hemi * 0.55 + key * 0.55) * (0.25 + 0.75 * occ), sp = 0.08 * Math.pow(Math.max(0, rx * L[0] + ry * L[1] + rz * L[2]), 24); r = r * d + sp; g = g * d + sp; bl = bl * d + sp; }
    out[q] = enc(r); out[q + 1] = enc(g); out[q + 2] = enc(bl);
  }
  return out;
}

export const hsl = (h, s, l) => { const f = (n) => { const k = (n + h * 12) % 12, a = s * Math.min(l, 1 - l); return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); }; return [f(0), f(8), f(4)].map((v) => Math.pow(v, 2.2)); };
/** Distinct, stable colours for labels: golden-angle hues with alternating lightness. */
export const labelColour = (i) => hsl((i * 0.61803 + 0.02) % 1, 0.78, [0.5, 0.36, 0.64][i % 3]);
export const css = (c) => `rgb(${c.map((v) => Math.round(enc(v))).join(',')})`;
export const escapeXml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Composes tiles [{ rgb, w, h, x, y }] (rendered at `ss` times the final size) and an SVG overlay into one JPEG/PNG. */
export async function writeSheet(file, W, H, tiles, svg, ss = 1, bg = { r: 238, g: 238, b: 238 }) {
  const layers = []; for (const t of tiles) { let img = sharp(Buffer.from(t.rgb.buffer, t.rgb.byteOffset, t.rgb.byteLength), { raw: { width: t.w, height: t.h, channels: 3 } }); if (ss !== 1) img = img.resize(Math.round(t.w / ss), Math.round(t.h / ss), { kernel: 'lanczos3' }); layers.push({ input: await img.png({ compressionLevel: 1 }).toBuffer(), left: Math.round(t.x), top: Math.round(t.y) }); }
  if (svg) layers.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" font-family="Arial, Helvetica, sans-serif">${svg}</svg>`), left: 0, top: 0 });
  const im = sharp({ create: { width: W, height: H, channels: 3, background: bg } }).composite(layers); await (/\.png$/i.test(file) ? im.png() : im.jpeg({ quality: 88 })).toFile(file); return file;
}
