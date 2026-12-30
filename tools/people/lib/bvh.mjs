// Bounding volume hierarchy over a triangle list: closest point and ray queries for the shell, the weight transfer and the texture baker.
const E = 1e-12;
/** Closest point of triangle abc to p. Writes [x, y, z, u, v, w (barycentric), squared distance] to out. */
export function closestOnTriangle(px, py, pz, P, a, b, c, out) {
  const ax = P[a], ay = P[a + 1], az = P[a + 2], abx = P[b] - ax, aby = P[b + 1] - ay, abz = P[b + 2] - az, acx = P[c] - ax, acy = P[c + 1] - ay, acz = P[c + 2] - az;
  const apx = px - ax, apy = py - ay, apz = pz - az, d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz; let v, w;
  if (d1 <= 0 && d2 <= 0) { v = 0; w = 0; } else {
    const bpx = px - P[b], bpy = py - P[b + 1], bpz = pz - P[b + 2], d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
    if (d3 >= 0 && d4 <= d3) { v = 1; w = 0; } else {
      const vc = d1 * d4 - d3 * d2; if (vc <= 0 && d1 >= 0 && d3 <= 0) { v = d1 / (d1 - d3 || E); w = 0; } else {
        const cpx = px - P[c], cpy = py - P[c + 1], cpz = pz - P[c + 2], d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
        if (d6 >= 0 && d5 <= d6) { v = 0; w = 1; } else {
          const vb = d5 * d2 - d1 * d6; if (vb <= 0 && d2 >= 0 && d6 <= 0) { v = 0; w = d2 / (d2 - d6 || E); } else {
            const va = d3 * d6 - d5 * d4; if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { w = (d4 - d3) / (d4 - d3 + (d5 - d6) || E); v = 1 - w; } else { const s = 1 / (va + vb + vc || E); v = vb * s; w = vc * s; }
          } } } } }
  const x = ax + abx * v + acx * w, y = ay + aby * v + acy * w, z = az + abz * v + acz * w, dx = px - x, dy = py - y, dz = pz - z;
  out[0] = x; out[1] = y; out[2] = z; out[3] = 1 - v - w; out[4] = v; out[5] = w; out[6] = dx * dx + dy * dy + dz * dz; return out[6];
}
export class Bvh {
  constructor(pos, tri) {
    this.pos = pos; this.tri = tri; const n = tri.length / 3, cen = new Float32Array(n * 3), order = this.order = new Uint32Array(n);
    const lo = this.tlo = new Float32Array(n * 3), hi = this.thi = new Float32Array(n * 3);
    for (let t = 0; t < n; t++) { order[t] = t; for (let k = 0; k < 3; k++) { const a = pos[tri[t * 3] * 3 + k], b = pos[tri[t * 3 + 1] * 3 + k], c = pos[tri[t * 3 + 2] * 3 + k]; lo[t * 3 + k] = Math.min(a, b, c); hi[t * 3 + k] = Math.max(a, b, c); cen[t * 3 + k] = (a + b + c) / 3; } }
    const max = Math.max(1, 2 * Math.ceil(n / 2) + 1); this.nlo = new Float32Array(max * 6); this.a = new Int32Array(max * 2); this.count = 0;   // node: lo3 hi3; a: child or first, count
    const build = (s, e) => {
      const id = this.count++, B = this.nlo, o = id * 6; let l0 = 1e9, l1 = 1e9, l2 = 1e9, h0 = -1e9, h1 = -1e9, h2 = -1e9, c0 = 1e9, c1 = 1e9, c2 = 1e9, C0 = -1e9, C1 = -1e9, C2 = -1e9;
      for (let i = s; i < e; i++) { const t = order[i] * 3; l0 = Math.min(l0, lo[t]); l1 = Math.min(l1, lo[t + 1]); l2 = Math.min(l2, lo[t + 2]); h0 = Math.max(h0, hi[t]); h1 = Math.max(h1, hi[t + 1]); h2 = Math.max(h2, hi[t + 2]); c0 = Math.min(c0, cen[t]); c1 = Math.min(c1, cen[t + 1]); c2 = Math.min(c2, cen[t + 2]); C0 = Math.max(C0, cen[t]); C1 = Math.max(C1, cen[t + 1]); C2 = Math.max(C2, cen[t + 2]); }
      B[o] = l0; B[o + 1] = l1; B[o + 2] = l2; B[o + 3] = h0; B[o + 4] = h1; B[o + 5] = h2;
      if (e - s <= 4) { this.a[id * 2] = s; this.a[id * 2 + 1] = e - s; return id; }
      const ex = C0 - c0, ey = C1 - c1, ez = C2 - c2, ax = ex > ey && ex > ez ? 0 : ey > ez ? 1 : 2; let m = (s + e) >> 1; const mid = ax === 0 ? (c0 + C0) / 2 : ax === 1 ? (c1 + C1) / 2 : (c2 + C2) / 2; let i = s, j = e - 1;
      while (i <= j) { if (cen[order[i] * 3 + ax] < mid) i++; else { const x = order[i]; order[i] = order[j]; order[j] = x; j--; } } if (i > s && i < e) m = i; else { const sub = Array.from(order.subarray(s, e)).sort((p, q) => cen[p * 3 + ax] - cen[q * 3 + ax]); order.set(sub, s); }
      build(s, m); const r = build(m, e); this.a[id * 2] = r; this.a[id * 2 + 1] = 0; return id;
    };
    const nodes = n * 2 + 4; this.nlo = new Float32Array(nodes * 6); this.a = new Int32Array(nodes * 2); if (n) build(0, n); this.stack = new Int32Array(128); this.sd = new Float64Array(128); this.tmp = new Float64Array(8); this.out = new Float64Array(8); this.hit = -1;
  }
  /** Nearest surface point within maxDist; filter(t) may reject triangles. Returns the triangle or -1, details in this.out (x y z u v w d2). */
  closest(x, y, z, maxDist = 1e9, filter = null) {
    let best = maxDist * maxDist, hit = -1, sp = 0; const st = this.stack, sd = this.sd, B = this.nlo, A = this.a, P = this.pos, T = this.tri, tmp = this.tmp; const box = (n) => { const o = n * 6, dx = x < B[o] ? B[o] - x : x > B[o + 3] ? x - B[o + 3] : 0, dy = y < B[o + 1] ? B[o + 1] - y : y > B[o + 4] ? y - B[o + 4] : 0, dz = z < B[o + 2] ? B[o + 2] - z : z > B[o + 5] ? z - B[o + 5] : 0; return dx * dx + dy * dy + dz * dz; };
    if (!this.count) return -1; st[sp] = 0; sd[sp++] = box(0);
    while (sp) { const n = st[--sp]; if (sd[sp] >= best) continue; const c = A[n * 2 + 1];
      if (c) { for (let i = A[n * 2], e = i + c; i < e; i++) { const t = this.order[i]; if (filter && !filter(t)) continue; if (closestOnTriangle(x, y, z, P, T[t * 3] * 3, T[t * 3 + 1] * 3, T[t * 3 + 2] * 3, tmp) < best) { best = tmp[6]; hit = t; this.out.set(tmp); } } }
      else { const l = n + 1, r = A[n * 2], dl = box(l), dr = box(r); if (dl < dr) { if (dr < best) { st[sp] = r; sd[sp++] = dr; } if (dl < best) { st[sp] = l; sd[sp++] = dl; } } else { if (dl < best) { st[sp] = l; sd[sp++] = dl; } if (dr < best) { st[sp] = r; sd[sp++] = dr; } } } }
    return this.hit = hit;
  }
  /** First hit of a ray in [t0, t1]. accept(t, u, v) may reject hits (transparent texels). Returns the triangle or -1; this.out = [t, b0, b1, b2]. */
  ray(ox, oy, oz, dx, dy, dz, t0, t1, accept = null, twoSided = true) {
    let best = t1, hit = -1, sp = 0; const st = this.stack, B = this.nlo, A = this.a, P = this.pos, T = this.tri, ix = 1 / (dx || 1e-20), iy = 1 / (dy || 1e-20), iz = 1 / (dz || 1e-20), out = this.out;
    if (!this.count) return -1; st[sp++] = 0;
    while (sp) { const n = st[--sp], o = n * 6; let a = (B[o] - ox) * ix, b = (B[o + 3] - ox) * ix, lo = Math.min(a, b), hi = Math.max(a, b); a = (B[o + 1] - oy) * iy; b = (B[o + 4] - oy) * iy; lo = Math.max(lo, Math.min(a, b)); hi = Math.min(hi, Math.max(a, b)); a = (B[o + 2] - oz) * iz; b = (B[o + 5] - oz) * iz; lo = Math.max(lo, Math.min(a, b)); hi = Math.min(hi, Math.max(a, b)); if (hi < Math.max(lo, t0) || lo > best) continue;
      const c = A[n * 2 + 1]; if (!c) { st[sp++] = A[n * 2]; st[sp++] = n + 1; continue; }
      for (let i = A[n * 2], e = i + c; i < e; i++) { const t = this.order[i], p = T[t * 3] * 3, q = T[t * 3 + 1] * 3, r = T[t * 3 + 2] * 3, e1x = P[q] - P[p], e1y = P[q + 1] - P[p + 1], e1z = P[q + 2] - P[p + 2], e2x = P[r] - P[p], e2y = P[r + 1] - P[p + 1], e2z = P[r + 2] - P[p + 2];
        const hx = dy * e2z - dz * e2y, hy = dz * e2x - dx * e2z, hz = dx * e2y - dy * e2x, det = e1x * hx + e1y * hy + e1z * hz; if (twoSided ? Math.abs(det) < 1e-14 : det < 1e-14) continue; const f = 1 / det, sx = ox - P[p], sy = oy - P[p + 1], sz = oz - P[p + 2], u = f * (sx * hx + sy * hy + sz * hz); if (u < -1e-6 || u > 1.000001) continue;
        const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x, v = f * (dx * qx + dy * qy + dz * qz); if (v < -1e-6 || u + v > 1.000001) continue; const k = f * (e2x * qx + e2y * qy + e2z * qz); if (k < t0 || k >= best) continue; if (accept && !accept(t, u, v)) continue; best = k; hit = t; out[0] = k; out[1] = 1 - u - v; out[2] = u; out[3] = v; } }
    return this.hit = hit;
  }
}
