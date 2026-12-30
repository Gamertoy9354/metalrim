// Finds panel gaps without a human: the car is drawn orthographically from one side into a depth / normal buffer, every place where the surface breaks
// (slit, groove, crease, border of a part) becomes "relief", and a live wire (dynamic programming) follows the strongest continuous line across a search window.
// All results are in metres of car space and go straight into config.panels outlines.
import { GBuffer } from './raster.mjs';

/** side: 'side' (from the left: u = z, v = y), 'top' (u = z, v = |x|, left half), 'front' / 'rear' (u = |x|, v = y, left half). */
const AXES = { side: [2, 1, 0, 1], top: [2, 0, 1, 1], front: [0, 1, 2, 1], rear: [0, 1, 2, -1] };

/** mesh = { pos, idx }, comp(face) -> island id, sel(face) filter. res = metres per pixel. */
export function relief(mesh, side, { res = 0.004, sel = null, comp = null, box }) {
  const [au, av, ad, sg] = AXES[side], u0 = side === 'front' || side === 'rear' ? 0 : box.min[au] - 0.03, v0 = side === 'top' ? 0 : box.min[av] - 0.03, w = Math.ceil((box.max[au] + 0.03 - u0) / res), h = Math.ceil((box.max[av] + 0.03 - v0) / res), { pos, idx } = mesh, P = new Float32Array(pos.length);
  for (let i = 0; i < pos.length; i += 3) { P[i] = (pos[i + au] - u0) / res; P[i + 1] = (pos[i + av] - v0) / res; P[i + 2] = pos[i + ad] * sg; }
  const gb = new GBuffer(w, h); gb.draw(P, idx, sel); const F = gb.face, Z = gb.z, H = new Float32Array(w * h), V = new Float32Array(w * h), N = new Map(), nrm = (f) => { let n = N.get(f); if (!n) { const a = idx[f * 3] * 3, b = idx[f * 3 + 1] * 3, c = idx[f * 3 + 2] * 3, ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2], vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2]; n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]; const l = Math.hypot(...n) || 1; const s = n[ad] * sg < 0 ? -1 : 1; n = n.map((x) => x / l * s); N.set(f, n); } return n; };
  // V: break when walking along u (a line running along v), H: break when walking along v (a line running along u)
  const test = (i, j) => { const f = F[i], g = F[j]; if (f < 0 || g < 0) return f === g ? 0 : 0.55; if (f === g) return 0; const n = nrm(f), m = nrm(g), dz = Math.abs(Z[i] - Z[j]), nd = Math.min(Math.abs(n[ad]), Math.abs(m[ad])), slope = Math.min(4, Math.sqrt(Math.max(0, 1 - nd * nd)) / Math.max(0.05, nd)) * res * 2, jump = Math.max(0, dz - slope); const dot = n[0] * m[0] + n[1] * m[1] + n[2] * m[2], ang = Math.acos(Math.min(1, Math.max(-1, dot))) * 57.3; return Math.min(1, Math.max(jump > 0.0012 ? 0.5 + jump * 90 : 0, (ang - 9) / 32) + (comp && comp(f) !== comp(g) ? 0.3 : 0)); };
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; V[i] = Math.max(test(i, i + 1), test(i - 1, i + 1) * 0.9); H[i] = Math.max(test(i, i + w), test(i - w, i + w) * 0.9); }
  return { side, w, h, res, u0, v0, V, H, face: F, depth: Z, sg };
}

/**
 * Best continuous lines inside a window. along 'v' = lines that run along v (vertical in the side view), 'u' = along u.
 * u, v: [min, max] in metres. Returns [{ score 0..1, mid, path:[[u,v],...] }] sorted by score, not closer to each other than `apart`.
 */
export function wires(R, { along, u, v, apart = 0.06, count = 6, stiff = 0.35, min = 0.3 }) {
  const { w, h, res, u0, v0 } = R, clampI = (x, n) => Math.max(1, Math.min(n - 2, Math.round(x))), x0 = clampI((Math.min(...u) - u0) / res, w), x1 = clampI((Math.max(...u) - u0) / res, w), y0 = clampI((Math.min(...v) - v0) / res, h), y1 = clampI((Math.max(...v) - v0) / res, h), vert = along === 'v', E = vert ? R.V : R.H, nR = vert ? y1 - y0 + 1 : x1 - x0 + 1, nC = vert ? x1 - x0 + 1 : y1 - y0 + 1; if (nR < 8 || nC < 2) return [];
  const at = (r, c) => { const i = vert ? (y0 + r) * w + x0 + c : (y0 + c) * w + x0 + r, d = vert ? 1 : w; return Math.max(E[i], 0.75 * E[i - d], 0.75 * E[i + d]); };
  let cost = new Float32Array(nC), nxt = new Float32Array(nC), back = new Int8Array(nR * nC), org = new Int32Array(nC), org2 = new Int32Array(nC); for (let c = 0; c < nC; c++) { cost[c] = 1 - at(0, c); org[c] = c; }
  for (let r = 1; r < nR; r++) { for (let c = 0; c < nC; c++) { let b = 1e9, bd = 0; for (let d = -2; d <= 2; d++) { const q = c + d; if (q < 0 || q >= nC) continue; const t = cost[q] + Math.abs(d) * stiff; if (t < b) { b = t; bd = d; } } nxt[c] = b + 1 - at(r, c); back[r * nC + c] = bd; org2[c] = org[c + bd]; } [cost, nxt] = [nxt, cost]; [org, org2] = [org2, org]; }
  const order = [...cost.keys()].sort((a, b) => cost[a] - cost[b]), out = [], taken = []; for (const c of order) { const score = 1 - cost[c] / nR; if (score < min || out.length >= count) break; const px = []; let q = c; for (let r = nR - 1; r >= 0; r--) { px.push([r, q]); if (r) q += back[r * nC + q]; } px.reverse(); const mid = px[nR >> 1][1]; if (taken.some((t) => Math.abs(t - mid) * res < apart)) continue; taken.push(mid); const pts = px.map(([r, k]) => (vert ? [u0 + (x0 + k + 0.5) * res, v0 + (y0 + r + 0.5) * res] : [u0 + (x0 + r + 0.5) * res, v0 + (y0 + k + 0.5) * res])); out.push({ score: +score.toFixed(2), mid: +(vert ? u0 + (x0 + mid + 0.5) * res : v0 + (y0 + mid + 0.5) * res).toFixed(3), path: simplify(pts, 0.008) }); }
  return out;
}

/** Ramer-Douglas-Peucker. */
export function simplify(p, tol) { if (p.length < 3) return p; const [a, b] = [p[0], p[p.length - 1]], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1; let m = 0, k = -1; for (let i = 1; i < p.length - 1; i++) { const d = Math.abs((p[i][0] - a[0]) * dy - (p[i][1] - a[1]) * dx) / l; if (d > m) { m = d; k = i; } } return m > tol ? [...simplify(p.slice(0, k + 1), tol).slice(0, -1), ...simplify(p.slice(k), tol)] : [a, b]; }
export const round2 = (p) => p.map((q) => q.map((v) => Math.round(v * 1000) / 1000));

const lerpAt = (path, u, iu = 0) => { const p = [...path].sort((a, b) => a[iu] - b[iu]), v = 1 - iu; if (u <= p[0][iu]) return p[0][v]; for (let i = 1; i < p.length; i++) if (u <= p[i][iu]) { const t = (u - p[i - 1][iu]) / (p[i][iu] - p[i - 1][iu] || 1); return p[i - 1][v] * (1 - t) + p[i][v] * t; } return p[p.length - 1][v]; };
const pick = (list, cost) => { let b = null, bc = 1e9; for (const l of list) { const c = cost(l); if (c < bc) { bc = c; b = l; } } return b; };

/**
 * Drafts config.panels. L = landmarks { zF, zR, rF, rR, aF, aR, H, half, belt, wsBase:[y,z], wsTop, rwBase, rwTop, zMax, zMin }, maps = { side, top, front, rear } reliefs,
 * windows(z) -> highest y of the side glass at z or NaN. Returns { panels, found:[text], lines:[{ side, name, path }] }.
 */
export function draftPanels(L, maps, windows) {
  const { zF, zR, aF, aR, H, half, belt } = L, found = [], lines = [], k = H / 1.34, say = (n, l, extra = '') => { found.push(l ? `${n} ${l.mid} (strength ${l.score})${extra}` : `${n}: no clear line, template used`); }, sill = L.sill, note = (side, l) => { if (l) lines.push({ side, path: l.path }); };
  const wire = (map, o) => wires(maps[map], o);
  // doors: two mostly vertical lines between the wheel arches
  const yDoor = [sill + 0.2 * k, belt - 0.05], fr = pick(wire('side', { along: 'v', u: [zF - aF - 0.62, zF - aF + 0.03], v: yDoor }), (l) => -l.score + Math.abs(zF - aF - 0.17 - l.mid) * 0.35), dF = fr?.mid ?? zF - aF - 0.19; say('door front edge z', fr); note('side', fr);
  const rears = wire('side', { along: 'v', u: [Math.max(zR + aR * 0.55, dF - 1.6), dF - 0.72], v: yDoor }), top = rears[0]?.score ?? 0, re = pick(rears.filter((l) => l.score > top * 0.8), (l) => -l.mid), dR = re?.mid ?? Math.max(zR + aR + 0.12, dF - 1.2); say('door rear edge z', re, rears.length > 1 ? `; also ${rears.filter((l) => l !== re).slice(0, 3).map((l) => `${l.mid} (${l.score})`).join(', ')}` : ''); note('side', re);
  const lows = wire('side', { along: 'u', u: [dR + 0.15, dF - 0.15], v: [sill + 0.015, sill + 0.34 * k], apart: 0.03 }), lo = pick(lows, (l) => -l.score + Math.abs(l.mid - sill - 0.12 * k) * 1.2), dY = lo?.mid ?? sill + 0.13 * k; say('door bottom edge y', lo); note('side', lo);
  const F = fr?.path ?? [[dF, yDoor[0]], [dF, yDoor[1]]], B = re?.path ?? [[dR, yDoor[0]], [dR, yDoor[1]]], tops = []; for (let i = 0; i <= 6; i++) { const z = dR + 0.04 + (dF - dR - 0.08) * i / 6, y = windows(z); if (Number.isFinite(y)) tops.push([z, y + 0.035]); }
  const door = [...F, [F.at(-1)[0] - 0.01, belt], ...simplify([...tops].reverse(), 0.015), [B.at(-1)[0], belt], ...[...B].reverse(), [B[0][0] + 0.06, dY], [F[0][0] - 0.03, dY]]; const panels = [{ panel: 'door*', side: round2(door), margin: fr && re ? 0.045 : 0.09, not: ['trim', 'under', 'interior'] }];
  // front lid
  const hr = pick(wire('top', { along: 'v', u: [L.wsBase[1] - 0.12, L.wsBase[1] + 0.3], v: [0.04, half * 0.5] }), (l) => -l.score + Math.abs(l.mid - L.wsBase[1] - 0.04) * 1.2), zH = hr?.mid ?? L.wsBase[1] + 0.03; say('hood rear edge z', hr); note('top', hr);
  const hf = pick(wire('top', { along: 'v', u: [zF + aF * 0.5, L.zMax - 0.04], v: [0.03, half * 0.4] }), (l) => -l.score - (l.mid - zF) * 0.35), zN = hf?.mid ?? L.zMax - 0.18; say('hood front edge z', hf); note('top', hf);
  const hs = pick(wire('top', { along: 'u', u: [zH + 0.08, Math.max(zH + 0.4, zN - 0.35)], v: [half * 0.42, half * 0.96] }), (l) => -l.score + Math.abs(l.mid - half * 0.78) * 0.5), xH = hs?.path ?? [[zH, half * 0.8], [zN - 0.3, half * 0.7]]; say('hood side edge |x|', hs); note('top', hs);
  const sideTop = xH.map(([z, x]) => [x, z]), hf0 = hf?.path[0]?.[0] ?? zN, hf1 = hf?.path.at(-1)?.[0] ?? zN - 0.06, xEnd = sideTop.at(-1)[0]; panels.push({ panel: 'hood', top: round2([[0, hr?.path[0]?.[0] ?? zH], [half * 0.5, hr?.path.at(-1)?.[0] ?? zH - 0.04], ...sideTop, [Math.min(xEnd, half * 0.55), hf1 - 0.03], [half * 0.4, hf1], [0, hf0]]), box: { y: [round3(L.hoodY(zN, 0.1) - 0.09), null] }, margin: hs && hf ? 0.045 : 0.08 });
  // bumpers: the line that runs from the wheel arch to the end of the car
  const bump = (front) => { const arch = front ? zF + aF * 0.8 : zR - aR * 0.8, end = front ? L.zMax : L.zMin, u = front ? [arch, Math.max(arch + 0.12, end - 0.16)] : [Math.min(arch - 0.12, end + 0.16), arch], list = wire('side', { along: 'u', u, v: [0.3 * k, 0.86 * k], apart: 0.05 }), want = (front ? 0.56 : 0.62) * k, l = pick(list, (q) => -q.score + Math.abs(q.mid - want) * 1.4); say(`${front ? 'front' : 'rear'} bumper top line y`, l); note('side', l); const p = l?.path ?? [[u[0], want], [u[1], want]]; return { p: front ? p : [...p].reverse(), y: l?.mid ?? want, ok: !!l }; };
  const bf = bump(true), br = bump(false), noseY = Math.max(bf.p.at(-1)[1], Math.min(L.hoodY(hf0, 0.05) - 0.03, bf.p.at(-1)[1] + 0.14)); panels.push({ panel: 'bumperF', side: round2([[zF + 0.04, bf.p[0][1]], ...bf.p, [L.zMax - 0.1, noseY], [L.zMax + 0.3, noseY], [L.zMax + 0.3, 0], [zF + 0.04, 0]]), margin: bf.ok ? 0.05 : 0.08 });
  // rear lid
  const tf = pick(wire('top', { along: 'v', u: [L.rwBase[1] - 0.35, L.rwBase[1] + 0.12], v: [0.04, half * 0.45] }), (l) => -l.score + Math.abs(l.mid - L.rwBase[1] + 0.03) * 1.1), zT = tf?.mid ?? L.rwBase[1] - 0.03; say('trunk front edge z', tf); note('top', tf);
  const ts = L.zMin + 0.12 < zT - 0.2 ? pick(wire('top', { along: 'u', u: [L.zMin + 0.12, zT - 0.04], v: [half * 0.4, half * 0.96] }), (l) => -l.score + Math.abs(l.mid - half * 0.72) * 0.5) : null, xT = ts?.path ?? [[L.zMin + 0.1, half * 0.7], [zT, half * 0.72]]; say('trunk side edge |x|', ts); note('top', ts);
  const deckY = L.hoodY(L.zMin + 0.2, 0.05), tl = pick(wire('rear', { along: 'u', u: [0.04, half * 0.5], v: [br.y - 0.12, deckY - 0.12] }), (l) => -l.score + Math.abs(l.mid - br.y) * 0.8), tY = tl?.mid ?? br.y + 0.02; say('trunk lower edge y', tl); note('rear', tl);
  panels.push({ panel: 'trunk', top: round2([[0, zT], ...[...xT].reverse().map(([z, x]) => [x, z]), [xT[0][1], L.zMin - 0.2], [0, L.zMin - 0.2]]), box: { y: [round3(tY), null] }, margin: tf && ts ? 0.05 : 0.08 });
  panels.push({ panel: 'bumperR', side: round2([[zR - 0.04, br.p[0][1]], ...br.p, [L.zMin + 0.1, Math.max(br.p.at(-1)[1], tY - 0.01)], [L.zMin - 0.3, Math.max(br.p.at(-1)[1], tY - 0.01)], [L.zMin - 0.3, 0], [zR - 0.04, 0]]), margin: br.ok ? 0.05 : 0.08 });
  const step = (u) => (u[1] - u[0] < 0.08 ? null : pick(wire('side', { along: 'u', u, v: [Math.max(sill + 0.02, dY - 0.12), dY + 0.17], apart: 0.03, min: 0.55 }), (l) => -l.score + Math.abs(l.mid - dY - 0.03) * 1.5)), sF = step([F[0][0] + 0.02, zF - aF * 1.02]), sR = step([zR + aR * 1.02, B[0][0] - 0.02]), yF = sF?.mid ?? dY, yR = sR?.mid ?? dY; if (sF) note('side', sF); if (sR) note('side', sR); found.push(`skirt top edge y ${yF} before the door, ${dY} below it, ${yR} behind it`);
  panels.push({ panel: 'skirt*', side: round2([[zF - aF * 0.9, yF], [F[0][0] + 0.01, yF], [F[0][0] - 0.03, dY - 0.004], [B[0][0] + 0.06, dY - 0.004], [B[0][0] - 0.01, yR], [zR + aR * 0.9, yR], [zR + aR * 0.9, 0], [zF - aF * 0.9, 0]]), margin: lo ? 0.03 : 0.05 });
  // front fender = what is left between door, hood, bumper and arch; lamps stay with the body or the bumper
  const zEnd = Math.min(L.zMax - 0.16, bf.p.at(-1)[0]); panels.splice(1, 0, { panel: 'fender*', side: round2([[F[0][0], yF + 0.004], ...F, [F.at(-1)[0], belt + 0.06], [Math.max(F.at(-1)[0] + 0.05, L.wsBase[1]), belt + 0.09], [zEnd, L.hoodY(zEnd, half * 0.7) + 0.06], ...[...bf.p].reverse(), [zF, bf.p[0][1] - 0.05], [zF - aF, yF + 0.004]]), top: round2([[sideTop[0][0] + 0.004, F.at(-1)[0] - 0.05], ...sideTop.map(([x, z]) => [x + 0.004, z]), [xEnd + 0.004, L.zMax], [half + 0.4, L.zMax], [half + 0.4, F[0][0] - 0.12]]), slots: ['paint', 'paint2', 'carbon', 'trim', 'chrome', 'lampInd'] });
  const rl = pick(wire('top', { along: 'u', u: [L.rwTop[1] + 0.12, L.wsTop[1] - 0.12], v: [half * 0.4, half * 0.85] }), (l) => -l.score + Math.abs(l.mid - half * 0.64) * 0.4), xR = rl?.mid ?? half * 0.62; say('roof side |x|', rl); note('top', rl); if (L.wsTop[1] - L.rwTop[1] > 0.35) panels.push({ panel: 'roof', top: round2([[0, L.wsTop[1] + 0.0], [xR, L.wsTop[1] - 0.05], [xR, L.rwTop[1] + 0.05], [0, L.rwTop[1]]]), margin: 0.04 });
  return { panels, found, lines, marks: { dF, dR, dY, zH, zN, zT, xR } };
}
const round3 = (v) => Math.round(v * 1000) / 1000;
