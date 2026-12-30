// Quadric edge collapse that knows how the mesh will move: every vertex collects the planes of its triangles in a set of real animation poses, carried back
// into the rest pose with the vertex' own skinning matrix (after DeCoro and Rusinkiewicz, "Pose-independent simplification"). Elbows, knees and shoulders therefore
// keep the edge loops they need, straight cloth does not.

/** Blended 3 x 4 matrix of every vertex for one pose. */
function vertexMatrices(bi, bw, M, V) { const o = new Float32Array(V * 12); for (let v = 0; v < V; v++) for (let k = 0; k < 3; k++) { const w = bw[v * 3 + k]; if (w) { const b = bi[v * 3 + k] * 12; for (let i = 0; i < 12; i++) o[v * 12 + i] += w * M[b + i]; } } return o; }

export function quadrics(mesh, poses, weightOf = null) {
  const { pos, tri, bi, bw } = mesh, V = pos.length / 3, T = tri.length / 3, Q = new Float64Array(V * 10), X = new Float64Array(V * 3), s = 1 / (poses.length + 1);
  const put = (v, a, b, c, d, w) => { const q = v * 10; Q[q] += w * a * a; Q[q + 1] += w * a * b; Q[q + 2] += w * a * c; Q[q + 3] += w * a * d; Q[q + 4] += w * b * b; Q[q + 5] += w * b * c; Q[q + 6] += w * b * d; Q[q + 7] += w * c * c; Q[q + 8] += w * c * d; Q[q + 9] += w * d * d; };
  for (let p = -1; p < poses.length; p++) {
    const M = p < 0 ? null : vertexMatrices(bi, bw, poses[p], V);
    for (let v = 0; v < V; v++) { const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2]; if (!M) { X[v * 3] = x; X[v * 3 + 1] = y; X[v * 3 + 2] = z; } else { const o = v * 12; X[v * 3] = M[o] * x + M[o + 1] * y + M[o + 2] * z + M[o + 3]; X[v * 3 + 1] = M[o + 4] * x + M[o + 5] * y + M[o + 6] * z + M[o + 7]; X[v * 3 + 2] = M[o + 8] * x + M[o + 9] * y + M[o + 10] * z + M[o + 11]; } }
    for (let t = 0; t < T; t++) {
      const a = tri[t * 3], b = tri[t * 3 + 1], c = tri[t * 3 + 2], ax = X[a * 3], ay = X[a * 3 + 1], az = X[a * 3 + 2], ux = X[b * 3] - ax, uy = X[b * 3 + 1] - ay, uz = X[b * 3 + 2] - az, vx = X[c * 3] - ax, vy = X[c * 3 + 1] - ay, vz = X[c * 3 + 2] - az; let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz); if (l < 1e-14) continue; nx /= l; ny /= l; nz /= l;
      const d = -(nx * ax + ny * ay + nz * az), w = l / 6 * s * (weightOf ? weightOf[a] : 1);
      for (const v of [a, b, c]) { if (!M) { put(v, nx, ny, nz, d, w); continue; } const o = v * 12; put(v, M[o] * nx + M[o + 4] * ny + M[o + 8] * nz, M[o + 1] * nx + M[o + 5] * ny + M[o + 9] * nz, M[o + 2] * nx + M[o + 6] * ny + M[o + 10] * nz, M[o + 3] * nx + M[o + 7] * ny + M[o + 11] * nz + d, w); }
    }
  }
  return Q;
}
/**
 * mesh: { pos, tri, bi, bw }, targets: triangle counts from many to few, scale(stage) -> per vertex cost factor (Float32Array).
 * region[v] + floors(stage)[region] = number of vertices that a body part keeps in any case (without it thin limbs collapse to spikes); power(stage) > 0 divides the error by area^power.
 * Returns one { pos, tri, origin } per target; origin = a shell vertex near every vertex.
 */
export function simplify(mesh, { targets, poses, scale, region = null, floors = null, power = null, planarity = 2e-3 }) {
  const V = mesh.pos.length / 3, P = new Float64Array(mesh.pos), T = new Int32Array(mesh.tri), nt = T.length / 3, Q = quadrics(mesh, poses), alive = new Uint8Array(nt).fill(1), adj = Array.from({ length: V }, () => []), ver = new Int32Array(V), dead = new Uint8Array(V); let count = nt;
  for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) adj[T[t * 3 + k]].push(t);
  // borders get planes that stand on the surface; a weak pull to the original place keeps flat areas evenly triangulated
  const area = new Float64Array(V), edge = new Map(); for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) { const a = T[t * 3 + k], b = T[t * 3 + (k + 1) % 3], key = a < b ? a * V + b : b * V + a; edge.set(key, (edge.get(key) ?? 0) + 1); }
  const add = (v, a, b, c, d, w) => { const q = v * 10; Q[q] += w * a * a; Q[q + 1] += w * a * b; Q[q + 2] += w * a * c; Q[q + 3] += w * a * d; Q[q + 4] += w * b * b; Q[q + 5] += w * b * c; Q[q + 6] += w * b * d; Q[q + 7] += w * c * c; Q[q + 8] += w * c * d; Q[q + 9] += w * d * d; };
  const border = new Uint8Array(V), N3 = (t) => { const a = T[t * 3] * 3, b = T[t * 3 + 1] * 3, c = T[t * 3 + 2] * 3, ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2]; return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]; };
  for (let t = 0; t < nt; t++) { const n = N3(t), l = Math.hypot(...n) || 1; for (let k = 0; k < 3; k++) { const a = T[t * 3 + k], b = T[t * 3 + (k + 1) % 3]; area[a] += l / 6; const key = a < b ? a * V + b : b * V + a; if (edge.get(key) !== 1) continue; border[a] = border[b] = 1; const ex = P[b * 3] - P[a * 3], ey = P[b * 3 + 1] - P[a * 3 + 1], ez = P[b * 3 + 2] - P[a * 3 + 2]; let x = (ey * n[2] - ez * n[1]) / l, y = (ez * n[0] - ex * n[2]) / l, z = (ex * n[1] - ey * n[0]) / l; const m = Math.hypot(x, y, z) || 1, el = m; x /= m; y /= m; z /= m; const d = -(x * P[a * 3] + y * P[a * 3 + 1] + z * P[a * 3 + 2]); for (const v of [a, b]) add(v, x, y, z, d, el * el * 1.5); } }
  for (let v = 0; v < V; v++) { const w = area[v] * planarity, x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2]; add(v, 1, 0, 0, -x, w); add(v, 0, 1, 0, -y, w); add(v, 0, 0, 1, -z, w); }
  const q = new Float64Array(10), best = new Float64Array(4), reg = region ? Uint8Array.from(region) : new Uint8Array(V), pop1 = new Int32Array(64); let cost = null, floor = null, pw = 0;
  const err = (x, y, z) => q[0] * x * x + 2 * q[1] * x * y + 2 * q[2] * x * z + 2 * q[3] * x + q[4] * y * y + 2 * q[5] * y * z + 2 * q[6] * y + q[7] * z * z + 2 * q[8] * z + q[9];
  const place = (a, b) => {
    for (let i = 0; i < 10; i++) q[i] = Q[a * 10 + i] + Q[b * 10 + i]; const ax = P[a * 3], ay = P[a * 3 + 1], az = P[a * 3 + 2], bx = P[b * 3], by = P[b * 3 + 1], bz = P[b * 3 + 2], mx = (ax + bx) / 2, my = (ay + by) / 2, mz = (az + bz) / 2, L2 = (ax - bx) ** 2 + (ay - by) ** 2 + (az - bz) ** 2;
    let e = err(mx, my, mz); best[0] = mx; best[1] = my; best[2] = mz; const ea = err(ax, ay, az), eb = err(bx, by, bz); if (ea < e) { e = ea; best[0] = ax; best[1] = ay; best[2] = az; } if (eb < e) { e = eb; best[0] = bx; best[1] = by; best[2] = bz; }
    const [A, B, C, , D, E, , F] = q, c00 = D * F - E * E, c01 = C * E - B * F, c02 = B * E - C * D, det = A * c00 + B * c01 + C * c02, tr = (A + D + F) / 3; if (border[a] === border[b] && Math.abs(det) > 1e-7 * tr * tr * tr) { const r0 = -q[3], r1 = -q[6], r2 = -q[8], c11 = A * F - C * C, c12 = B * C - A * E, c22 = A * D - B * B, x = (c00 * r0 + c01 * r1 + c02 * r2) / det, y = (c01 * r0 + c11 * r1 + c12 * r2) / det, z = (c02 * r0 + c12 * r1 + c22 * r2) / det; if ((x - mx) ** 2 + (y - my) ** 2 + (z - mz) ** 2 < 2.2 * L2) { const g = err(x, y, z); if (g < e) { e = g; best[0] = x; best[1] = y; best[2] = z; } } }
    if (border[a] !== border[b]) { const v = border[a] ? a : b; best[0] = P[v * 3]; best[1] = P[v * 3 + 1]; best[2] = P[v * 3 + 2]; e = err(best[0], best[1], best[2]); }
    return best[3] = (Math.max(e, 0) + 1e-13 * L2) * Math.max(cost[a], cost[b]) * (pw ? Math.pow(area[a] + area[b], -pw) : 1);
  };
  // binary heap of candidate edges, outdated entries are recognised by the vertex versions
  let hc = new Float64Array(1 << 19), hi = new Int32Array(1 << 21), hn = 0; const up = (i) => { const c = hc[i], a = hi[i * 4], b = hi[i * 4 + 1], d = hi[i * 4 + 2], e = hi[i * 4 + 3]; while (i) { const p = (i - 1) >> 1; if (hc[p] <= c) break; hc[i] = hc[p]; hi.copyWithin(i * 4, p * 4, p * 4 + 4); i = p; } hc[i] = c; hi[i * 4] = a; hi[i * 4 + 1] = b; hi[i * 4 + 2] = d; hi[i * 4 + 3] = e; };
  const push = (a, b) => { const c = place(a, b); if (hn >= hc.length) { const c2 = new Float64Array(hc.length * 2); c2.set(hc); hc = c2; const i2 = new Int32Array(hi.length * 2); i2.set(hi); hi = i2; } hc[hn] = c; hi[hn * 4] = a; hi[hn * 4 + 1] = b; hi[hn * 4 + 2] = ver[a]; hi[hn * 4 + 3] = ver[b]; up(hn++); };
  const top = [0, 0, 0, 0]; const pop = () => { for (let k = 0; k < 4; k++) top[k] = hi[k]; hn--; if (!hn) return; const c = hc[hn], s = hn * 4, a = hi[s], b = hi[s + 1], d = hi[s + 2], e = hi[s + 3]; let i = 0; for (;;) { let k = i * 2 + 1; if (k >= hn) break; if (k + 1 < hn && hc[k + 1] < hc[k]) k++; if (hc[k] >= c) break; hc[i] = hc[k]; hi.copyWithin(i * 4, k * 4, k * 4 + 4); i = k; } hc[i] = c; hi[i * 4] = a; hi[i * 4 + 1] = b; hi[i * 4 + 2] = d; hi[i * 4 + 3] = e; };
  const mark = new Int32Array(V); let stamp = 0; const around = (v) => { const r = []; stamp++; mark[v] = stamp; for (const t of adj[v]) for (let k = 0; k < 3; k++) { const w = T[t * 3 + k]; if (mark[w] !== stamp) { mark[w] = stamp; r.push(w); } } return r; };
  const flips = (v, other, x, y, z) => { for (const t of adj[v]) { const i = t * 3, a = T[i], b = T[i + 1], c = T[i + 2]; if (a === other || b === other || c === other) continue; const p = a === v ? [b, c] : b === v ? [c, a] : [a, b], bx = P[p[0] * 3], by = P[p[0] * 3 + 1], bz = P[p[0] * 3 + 2], cx = P[p[1] * 3], cy = P[p[1] * 3 + 1], cz = P[p[1] * 3 + 2], ox = P[v * 3], oy = P[v * 3 + 1], oz = P[v * 3 + 2]; const ex = cx - bx, ey = cy - by, ez = cz - bz, n0x = ey * (oz - bz) - ez * (oy - by), n0y = ez * (ox - bx) - ex * (oz - bz), n0z = ex * (oy - by) - ey * (ox - bx), n1x = ey * (z - bz) - ez * (y - by), n1y = ez * (x - bx) - ex * (z - bz), n1z = ex * (y - by) - ey * (x - bx), l0 = Math.hypot(n0x, n0y, n0z), l1 = Math.hypot(n1x, n1y, n1z), lmax = ex * ex + ey * ey + ez * ez + (x - bx) ** 2 + (y - by) ** 2 + (z - bz) ** 2 + (x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2; if (l1 < 0.05 * lmax && l1 / lmax < 0.8 * l0 / lmax) return true; if (l0 > 1e-12 && n0x * n1x + n0y * n1y + n0z * n1z < 0.35 * l0 * l1) return true; } return false; };
  const results = [];
  for (let s = 0; s < targets.length; s++) {
    cost = scale(s); floor = floors?.(s) ?? null; pw = power?.(s) ?? 0; hn = 0; pop1.fill(0); for (let v = 0; v < V; v++) if (!dead[v] && adj[v].length) pop1[reg[v]]++; const seen = new Set(); for (let t = 0; t < nt; t++) if (alive[t]) for (let k = 0; k < 3; k++) { const a = T[t * 3 + k], b = T[t * 3 + (k + 1) % 3], key = a < b ? a * V + b : b * V + a; if (!seen.has(key)) { seen.add(key); push(a, b); } }
    let guard = 0; while (count > targets[s] && hn && guard++ < 4e6) {
      pop(); let [a, b, va, vb] = top; if (dead[a] || dead[b] || ver[a] !== va || ver[b] !== vb) continue;
      if (floor && pop1[reg[b]] <= floor[reg[b]]) { if (pop1[reg[a]] <= floor[reg[a]]) continue; const x = a; a = b; b = x; }
      const na = around(a), sa = stamp; let shared = 0; for (const t of adj[b]) for (let k = 0; k < 3; k++) if (T[t * 3 + k] === a) shared++; let common = 0; const nb = []; { const sb = new Set(); for (const t of adj[b]) for (let k = 0; k < 3; k++) { const w = T[t * 3 + k]; if (w !== b && !sb.has(w)) { sb.add(w); nb.push(w); if (w !== a && mark[w] === sa) common++; } } }
      if (!shared || common !== shared || na.length + nb.length - common - 2 > 11 || (border[a] && border[b] && shared !== 1)) continue; place(a, b); const x = best[0], y = best[1], z = best[2]; if (flips(a, b, x, y, z) || flips(b, a, x, y, z)) continue;
      P[a * 3] = x; P[a * 3 + 1] = y; P[a * 3 + 2] = z; for (let i = 0; i < 10; i++) Q[a * 10 + i] += Q[b * 10 + i]; border[a] |= border[b]; area[a] += area[b]; dead[b] = 1; pop1[reg[b]]--; ver[a]++;
      for (const t of adj[b]) { let hit = false; for (let k = 0; k < 3; k++) if (T[t * 3 + k] === a) hit = true; if (hit) { alive[t] = 0; count--; } else { for (let k = 0; k < 3; k++) if (T[t * 3 + k] === b) T[t * 3 + k] = a; adj[a].push(t); } } adj[b] = [];
      adj[a] = adj[a].filter((t) => alive[t]); for (const w of around(a)) { adj[w] = adj[w].filter((t) => alive[t]); push(a, w); }
    }
    const map = new Int32Array(V).fill(-1), op = [], ot = [], origin = []; for (let t = 0; t < nt; t++) if (alive[t]) for (let k = 0; k < 3; k++) { const v = T[t * 3 + k]; if (map[v] < 0) { map[v] = origin.length; origin.push(v); op.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]); } ot.push(map[v]); }
    results.push({ pos: new Float32Array(op), tri: new Uint32Array(ot), origin: new Int32Array(origin) });
  }
  return results;
}
