// Small triangle BVH (binned SAH, flat typed arrays) for ambient occlusion, visibility tests and probing the car's surface.
// Self-written on purpose: no dependency, no allocation per ray, about 1-2 million short rays per second on the reference laptop.
export class BVH {
  /** pos: any float array (xyz), idx: Uint32Array triangles. Face ids returned by queries are indices into idx/3. */
  constructor(pos, idx) {
    const nf = idx.length / 3 | 0, lo = new Float32Array(nf * 3), hi = new Float32Array(nf * 3), cen = new Float32Array(nf * 3), order = new Uint32Array(nf);
    for (let f = 0; f < nf; f++) { order[f] = f; const a = idx[f * 3] * 3, b = idx[f * 3 + 1] * 3, c = idx[f * 3 + 2] * 3; for (let k = 0; k < 3; k++) { const x = pos[a + k], y = pos[b + k], z = pos[c + k], l = Math.min(x, y, z), h = Math.max(x, y, z); lo[f * 3 + k] = l; hi[f * 3 + k] = h; cen[f * 3 + k] = (l + h) / 2; } }
    const max = Math.max(1, nf * 2), box = new Float32Array(max * 6), info = new Uint32Array(max * 2); let nn = 1; const stack = [0, 0, nf], B = 12, bl = new Float32Array(B * 6), bn = new Uint32Array(B), rArea = new Float32Array(B), rN = new Uint32Array(B);
    while (stack.length) {
      const end = stack.pop(), start = stack.pop(), node = stack.pop(), o = node * 6; let x0 = 1e30, y0 = 1e30, z0 = 1e30, x1 = -1e30, y1 = -1e30, z1 = -1e30; const c0 = [1e30, 1e30, 1e30], c1 = [-1e30, -1e30, -1e30];
      for (let i = start; i < end; i++) { const f = order[i] * 3; if (lo[f] < x0) x0 = lo[f]; if (lo[f + 1] < y0) y0 = lo[f + 1]; if (lo[f + 2] < z0) z0 = lo[f + 2]; if (hi[f] > x1) x1 = hi[f]; if (hi[f + 1] > y1) y1 = hi[f + 1]; if (hi[f + 2] > z1) z1 = hi[f + 2]; for (let k = 0; k < 3; k++) { const v = cen[f + k]; if (v < c0[k]) c0[k] = v; if (v > c1[k]) c1[k] = v; } }
      box[o] = x0; box[o + 1] = y0; box[o + 2] = z0; box[o + 3] = x1; box[o + 4] = y1; box[o + 5] = z1; const n = end - start;
      if (n <= 4) { info[node * 2] = start; info[node * 2 + 1] = n; continue; }
      let best = Infinity, bAxis = -1, bBin = 0;
      for (let ax = 0; ax < 3; ax++) {
        const ext = c1[ax] - c0[ax]; if (ext < 1e-9) continue; const k = B / ext * 0.99999; bn.fill(0); for (let b = 0; b < B; b++) { bl[b * 6] = bl[b * 6 + 1] = bl[b * 6 + 2] = 1e30; bl[b * 6 + 3] = bl[b * 6 + 4] = bl[b * 6 + 5] = -1e30; }
        for (let i = start; i < end; i++) { const f = order[i] * 3, b = ((cen[f + ax] - c0[ax]) * k) | 0, q = b * 6; bn[b]++; for (let a = 0; a < 3; a++) { if (lo[f + a] < bl[q + a]) bl[q + a] = lo[f + a]; if (hi[f + a] > bl[q + 3 + a]) bl[q + 3 + a] = hi[f + a]; } }
        let l0 = 1e30, l1 = 1e30, l2 = 1e30, h0 = -1e30, h1 = -1e30, h2 = -1e30, cnt = 0;
        for (let b = B - 1; b > 0; b--) { const q = b * 6; if (bn[b]) { l0 = Math.min(l0, bl[q]); l1 = Math.min(l1, bl[q + 1]); l2 = Math.min(l2, bl[q + 2]); h0 = Math.max(h0, bl[q + 3]); h1 = Math.max(h1, bl[q + 4]); h2 = Math.max(h2, bl[q + 5]); cnt += bn[b]; } const dx = h0 - l0, dy = h1 - l1, dz = h2 - l2; rArea[b] = cnt ? dx * dy + dy * dz + dz * dx : 0; rN[b] = cnt; }
        l0 = l1 = l2 = 1e30; h0 = h1 = h2 = -1e30; cnt = 0;
        for (let b = 0; b < B - 1; b++) { const q = b * 6; if (bn[b]) { l0 = Math.min(l0, bl[q]); l1 = Math.min(l1, bl[q + 1]); l2 = Math.min(l2, bl[q + 2]); h0 = Math.max(h0, bl[q + 3]); h1 = Math.max(h1, bl[q + 4]); h2 = Math.max(h2, bl[q + 5]); cnt += bn[b]; } if (!cnt || !rN[b + 1]) continue; const dx = h0 - l0, dy = h1 - l1, dz = h2 - l2, cost = (dx * dy + dy * dz + dz * dx) * cnt + rArea[b + 1] * rN[b + 1]; if (cost < best) { best = cost; bAxis = ax; bBin = b; } }
      }
      let mid; if (bAxis < 0) mid = (start + end) >> 1; else { const k = B / (c1[bAxis] - c0[bAxis]) * 0.99999, base = c0[bAxis]; let i = start, j = end - 1; while (i <= j) { if ((((cen[order[i] * 3 + bAxis] - base) * k) | 0) <= bBin) i++; else { const t = order[i]; order[i] = order[j]; order[j--] = t; } } mid = i; if (mid === start || mid === end) mid = (start + end) >> 1; }
      const left = nn; nn += 2; info[node * 2] = left; info[node * 2 + 1] = 0; stack.push(left, start, mid, left + 1, mid, end);
    }
    this.box = box.slice(0, nn * 6); this.info = info.slice(0, nn * 2); this.order = order; this.nf = nf;
    const T = this.tri = new Float32Array(nf * 9); for (let i = 0; i < nf; i++) { const f = order[i] * 3, a = idx[f] * 3, b = idx[f + 1] * 3, c = idx[f + 2] * 3, o = i * 9; for (let k = 0; k < 3; k++) { T[o + k] = pos[a + k]; T[o + 3 + k] = pos[b + k] - pos[a + k]; T[o + 6 + k] = pos[c + k] - pos[a + k]; } }
    this.stack = new Uint32Array(128); this.t = 0; this.face = -1; this.back = false; this.u = 0; this.v = 0;
  }
  /** Closest hit: returns the distance or Infinity; this.face / this.back (hit from behind) / u / v describe it. skip(face) may reject faces. */
  closest(ox, oy, oz, dx, dy, dz, tmax = Infinity, skip = null) {
    const { box, info, tri, stack, order } = this, ix = 1 / dx, iy = 1 / dy, iz = 1 / dz; let sp = 0, best = tmax, hit = -1, back = false, bu = 0, bv = 0; if (!this.nf) { this.face = -1; return Infinity; } stack[sp++] = 0;
    while (sp) {
      const n = stack[--sp], o = n * 6; let a = (box[o] - ox) * ix, b = (box[o + 3] - ox) * ix, t0 = a < b ? a : b, t1 = a < b ? b : a; a = (box[o + 1] - oy) * iy; b = (box[o + 4] - oy) * iy; if (a > b) { const q = a; a = b; b = q; } if (a > t0) t0 = a; if (b < t1) t1 = b; a = (box[o + 2] - oz) * iz; b = (box[o + 5] - oz) * iz; if (a > b) { const q = a; a = b; b = q; } if (a > t0) t0 = a; if (b < t1) t1 = b;
      if (t1 < (t0 > 0 ? t0 : 0) || t0 > best) continue; const cnt = info[n * 2 + 1], first = info[n * 2];
      if (!cnt) { stack[sp++] = first; stack[sp++] = first + 1; continue; }
      for (let i = first; i < first + cnt; i++) {
        const q = i * 9, e1x = tri[q + 3], e1y = tri[q + 4], e1z = tri[q + 5], e2x = tri[q + 6], e2y = tri[q + 7], e2z = tri[q + 8], px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x, det = e1x * px + e1y * py + e1z * pz; if (det > -1e-14 && det < 1e-14) continue;
        const id = 1 / det, tx = ox - tri[q], ty = oy - tri[q + 1], tz = oz - tri[q + 2], u = (tx * px + ty * py + tz * pz) * id; if (u < 0 || u > 1) continue; const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x, v = (dx * qx + dy * qy + dz * qz) * id; if (v < 0 || u + v > 1) continue;
        const t = (e2x * qx + e2y * qy + e2z * qz) * id; if (t > 0 && t < best) { if (skip && skip(order[i])) continue; best = t; hit = order[i]; back = det < 0; bu = u; bv = v; }
      }
    }
    this.face = hit; this.back = back; this.u = bu; this.v = bv; this.t = best; return hit < 0 ? Infinity : best;
  }
  /** Any hit closer than tmax. */
  any(ox, oy, oz, dx, dy, dz, tmax) {
    const { box, info, tri, stack } = this, ix = 1 / dx, iy = 1 / dy, iz = 1 / dz; let sp = 0; if (!this.nf) return false; stack[sp++] = 0;
    while (sp) {
      const n = stack[--sp], o = n * 6; let a = (box[o] - ox) * ix, b = (box[o + 3] - ox) * ix, t0 = a < b ? a : b, t1 = a < b ? b : a; a = (box[o + 1] - oy) * iy; b = (box[o + 4] - oy) * iy; if (a > b) { const q = a; a = b; b = q; } if (a > t0) t0 = a; if (b < t1) t1 = b; a = (box[o + 2] - oz) * iz; b = (box[o + 5] - oz) * iz; if (a > b) { const q = a; a = b; b = q; } if (a > t0) t0 = a; if (b < t1) t1 = b;
      if (t1 < (t0 > 0 ? t0 : 0) || t0 > tmax) continue; const cnt = info[n * 2 + 1], first = info[n * 2];
      if (!cnt) { stack[sp++] = first; stack[sp++] = first + 1; continue; }
      for (let i = first; i < first + cnt; i++) {
        const q = i * 9, e1x = tri[q + 3], e1y = tri[q + 4], e1z = tri[q + 5], e2x = tri[q + 6], e2y = tri[q + 7], e2z = tri[q + 8], px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x, det = e1x * px + e1y * py + e1z * pz; if (det > -1e-14 && det < 1e-14) continue;
        const id = 1 / det, tx = ox - tri[q], ty = oy - tri[q + 1], tz = oz - tri[q + 2], u = (tx * px + ty * py + tz * pz) * id; if (u < 0 || u > 1) continue; const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x, v = (dx * qx + dy * qy + dz * qz) * id; if (v < 0 || u + v > 1) continue;
        const t = (e2x * qx + e2y * qy + e2z * qz) * id; if (t > 0 && t < tmax) { this.face = this.order[i]; this.t = t; this.back = det < 0; return true; }
      }
    }
    return false;
  }
}
