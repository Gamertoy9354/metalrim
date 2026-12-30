// A small software renderer for contact sheets: skinned, textured, lit triangles with a depth buffer. Fast enough for hundreds of small figures
// and needs neither the GPU nor the heavy lock.
import sharp from 'sharp';
import { cross, dot, norm, sub } from './math.mjs';

export class Canvas {
  constructor(w, h, bg = [150, 160, 172]) { this.w = w; this.h = h; this.rgb = new Uint8Array(w * h * 3); this.z = new Float32Array(w * h).fill(-1e9); for (let i = 0; i < w * h; i++) { this.rgb[i * 3] = bg[0]; this.rgb[i * 3 + 1] = bg[1]; this.rgb[i * 3 + 2] = bg[2]; } this.labels = []; }
  text(x, y, s, size = 12, color = '#fff') { this.labels.push(`<text x="${x}" y="${y}" font-size="${size}" fill="${color}" stroke="#000" stroke-width="2.4" paint-order="stroke" font-family="Arial">${String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</text>`); }
  async save(file) {
    let im = sharp(Buffer.from(this.rgb.buffer), { raw: { width: this.w, height: this.h, channels: 3 } });
    if (this.labels.length) im = im.composite([{ input: Buffer.from(`<svg width="${this.w}" height="${this.h}">${this.labels.join('')}</svg>`), left: 0, top: 0 }]);
    await (/\.jpe?g$/.test(file) ? im.jpeg({ quality: 90 }) : im.png()).toFile(file); return file;
  }
}
/** Camera looking from azimuth az (0 = the person's front, 90 = the person's left side) and elevation el, orthographic. scale = pixels per metre, (cx, cy) = pixel of target. */
export function camera(az, el, target, scale, cx, cy) {
  const a = az * Math.PI / 180, e = el * Math.PI / 180, back = [Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)], right = norm(cross([0, 1, 0], back)), up = cross(back, right);
  return { back, right, up, target, scale, cx, cy };
}
const LIGHT = norm([0.45, 0.8, 0.55]);
/**
 * mesh: { pos: Float32Array (already posed), normal: Float32Array or null, tri: index array, uv: per corner (T*3*2) or per vertex if mesh.uvv, tex(mat) -> {data,width,height,channels} | null, mat?: Uint8Array, color?: [r,g,b] 0..1 }
 */
export function draw(cv, cam, mesh, clip = null, light = LIGHT) {
  const n = mesh.pos.length / 3, sx = new Float32Array(n), sy = new Float32Array(n), sz = new Float32Array(n), P = mesh.pos, [t0, t1, t2] = cam.target, R = cam.right, U = cam.up, K = cam.back;
  for (let i = 0; i < n; i++) { const x = P[i * 3] - t0, y = P[i * 3 + 1] - t1, z = P[i * 3 + 2] - t2; sx[i] = cam.cx + (x * R[0] + y * R[1] + z * R[2]) * cam.scale; sy[i] = cam.cy - (x * U[0] + y * U[1] + z * U[2]) * cam.scale; sz[i] = x * K[0] + y * K[1] + z * K[2]; }
  const N = mesh.normal ?? vertexNormals(P, mesh.tri), cx0 = clip ? clip[0] : 0, cy0 = clip ? clip[1] : 0, cx1 = clip ? clip[2] : cv.w, cy1 = clip ? clip[3] : cv.h, T = mesh.tri.length / 3;
  for (let t = 0; t < T; t++) {
    const a = mesh.tri[t * 3], b = mesh.tri[t * 3 + 1], c = mesh.tri[t * 3 + 2], ax = sx[a], ay = sy[a], bx = sx[b], by = sy[b], qx = sx[c], qy = sy[c], area = (bx - ax) * (qy - ay) - (by - ay) * (qx - ax);
    if (area >= 0 && !mesh.double) continue; if (Math.abs(area) < 1e-6) continue;
    const x0 = Math.max(cx0, Math.floor(Math.min(ax, bx, qx))), x1 = Math.min(cx1 - 1, Math.ceil(Math.max(ax, bx, qx))), y0 = Math.max(cy0, Math.floor(Math.min(ay, by, qy))), y1 = Math.min(cy1 - 1, Math.ceil(Math.max(ay, by, qy)));
    const tex = mesh.tex ? mesh.tex(mesh.mat ? mesh.mat[t] : 0) : null, inv = 1 / area, uv = mesh.uv, ua = mesh.uvv ? a * 2 : t * 6, ub = mesh.uvv ? b * 2 : t * 6 + 2, uc = mesh.uvv ? c * 2 : t * 6 + 4;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, py = y + 0.5, wc = ((bx - ax) * (py - ay) - (by - ay) * (px - ax)) * inv, wb = ((px - ax) * (qy - ay) - (py - ay) * (qx - ax)) * inv, wa = 1 - wb - wc; if (wa < 0 || wb < 0 || wc < 0) continue;
      const z = sz[a] * wa + sz[b] * wb + sz[c] * wc, o = y * cv.w + x; if (z <= cv.z[o]) continue;
      let r = 0.7, g = 0.7, bl = 0.7;
      if (tex) {
        const u = uv[ua] * wa + uv[ub] * wb + uv[uc] * wc, v = uv[ua + 1] * wa + uv[ub + 1] * wb + uv[uc + 1] * wc; let tx = Math.floor((u - Math.floor(u)) * tex.width), ty = Math.floor((mesh.flipV === false ? v - Math.floor(v) : 1 - (v - Math.floor(v))) * tex.height); if (tx >= tex.width) tx = tex.width - 1; if (ty >= tex.height) ty = tex.height - 1; if (ty < 0) ty = 0;
        const i = (ty * tex.width + tx) * tex.channels; if (tex.channels === 4 && mesh.cutout && tex.data[i + 3] < 110) continue; r = (tex.data[i] / 255) ** 2.2; g = (tex.data[i + 1] / 255) ** 2.2; bl = (tex.data[i + 2] / 255) ** 2.2;
      } else if (mesh.color) { r = mesh.color[0]; g = mesh.color[1]; bl = mesh.color[2]; }
      if (mesh.vcol) { r *= mesh.vcol[a * 3] * wa + mesh.vcol[b * 3] * wb + mesh.vcol[c * 3] * wc; g *= mesh.vcol[a * 3 + 1] * wa + mesh.vcol[b * 3 + 1] * wb + mesh.vcol[c * 3 + 1] * wc; bl *= mesh.vcol[a * 3 + 2] * wa + mesh.vcol[b * 3 + 2] * wb + mesh.vcol[c * 3 + 2] * wc; }
      let nx = N[a * 3] * wa + N[b * 3] * wb + N[c * 3] * wc, ny = N[a * 3 + 1] * wa + N[b * 3 + 1] * wb + N[c * 3 + 1] * wc, nz = N[a * 3 + 2] * wa + N[b * 3 + 2] * wb + N[c * 3 + 2] * wc; const l = 1 / (Math.hypot(nx, ny, nz) || 1); nx *= l; ny *= l; nz *= l;
      const e = 1.9 * Math.max(0, (nx * light[0] + ny * light[1] + nz * light[2]) * 0.85 + 0.15) + 0.5 + 0.35 * ny; cv.z[o] = z; const q = o * 3;
      cv.rgb[q] = 255 * Math.min(1, (r * e) ** 0.4545); cv.rgb[q + 1] = 255 * Math.min(1, (g * e) ** 0.4545); cv.rgb[q + 2] = 255 * Math.min(1, (bl * e) ** 0.4545);
    }
  }
}
/** Ground line / soft shadow helper: darkens an ellipse on the floor plane. */
export function floor(cv, cam, clip, y = 0, color = [96, 102, 108]) {
  // every pixel whose view ray hits the plane y = const behind nothing: orthographic, so depth follows from the pixel row
  const [x0, y0, x1, y1] = clip; for (let py = y0; py < y1; py++) for (let px = x0; px < x1; px++) {
    const u = (px + 0.5 - cam.cx) / cam.scale, v = -(py + 0.5 - cam.cy) / cam.scale; if (Math.abs(cam.back[1]) < 1e-3) continue;
    const base = cam.target[1] + v * cam.up[1] + u * cam.right[1], d = (y - base) / cam.back[1], o = py * cv.w + px; if (d <= cv.z[o]) continue;
    const wx = cam.target[0] + u * cam.right[0] + v * cam.up[0] + d * cam.back[0], wz = cam.target[2] + u * cam.right[2] + v * cam.up[2] + d * cam.back[2], g = (Math.floor(wx * 2) + Math.floor(wz * 2)) & 1 ? 1 : 0.9; if (Math.abs(wx) > 2.2 || Math.abs(wz) > 2.2) continue;
    cv.z[o] = d; cv.rgb[o * 3] = color[0] * g; cv.rgb[o * 3 + 1] = color[1] * g; cv.rgb[o * 3 + 2] = color[2] * g;
  }
}
export function vertexNormals(P, tri) {
  const N = new Float32Array(P.length); for (let t = 0; t < tri.length; t += 3) { const a = tri[t] * 3, b = tri[t + 1] * 3, c = tri[t + 2] * 3, ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2], x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx; for (const i of [a, b, c]) { N[i] += x; N[i + 1] += y; N[i + 2] += z; } }
  for (let i = 0; i < N.length; i += 3) { const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1; N[i] /= l; N[i + 1] /= l; N[i + 2] /= l; } return N;
}
/** pos/normal through 3 x 4 matrices. bi, bw: 3 influences per vertex. */
export function skin(pos, normal, bi, bw, M, outP = new Float32Array(pos.length), outN = normal ? new Float32Array(pos.length) : null) {
  for (let v = 0, n = pos.length / 3; v < n; v++) {
    const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2]; let px = 0, py = 0, pz = 0, nx = 0, ny = 0, nz = 0;
    for (let k = 0; k < 3; k++) { const w = bw[v * 3 + k]; if (!w) continue; const o = bi[v * 3 + k] * 12; px += w * (M[o] * x + M[o + 1] * y + M[o + 2] * z + M[o + 3]); py += w * (M[o + 4] * x + M[o + 5] * y + M[o + 6] * z + M[o + 7]); pz += w * (M[o + 8] * x + M[o + 9] * y + M[o + 10] * z + M[o + 11]);
      if (normal) { const a = normal[v * 3], b = normal[v * 3 + 1], c = normal[v * 3 + 2]; nx += w * (M[o] * a + M[o + 1] * b + M[o + 2] * c); ny += w * (M[o + 4] * a + M[o + 5] * b + M[o + 6] * c); nz += w * (M[o + 8] * a + M[o + 9] * b + M[o + 10] * c); } }
    outP[v * 3] = px; outP[v * 3 + 1] = py; outP[v * 3 + 2] = pz; if (outN) { outN[v * 3] = nx; outN[v * 3 + 1] = ny; outN[v * 3 + 2] = nz; }
  }
  return { pos: outP, normal: outN };
}
