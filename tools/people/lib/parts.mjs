// Everything that is added to or painted on an avatar: closed fingers, a transplanted cap, the race helmet, suits, waistcoat and invented badges.
import { B, bindPose } from './skeleton.mjs';
import { add, at3, clamp, dot, mul, norm, qaxis, qfrom, qmul, qrot, smooth, sub } from './math.mjs';
import { toByte } from './regions.mjs';
import { load, WORK } from './io.mjs';

/** Pose in which the low-poly meshes are built: legs a little apart (no web between the thighs), everything else as delivered. It replaces the bind pose. */
export function buildPose(sk) { const p = bindPose(sk); for (const [s, d] of [['L', 1], ['R', -1]]) for (const b of ['thigh', 'calf', 'foot', 'toe']) p.rot[B[b + s]] = qmul(qaxis([0, 0, 1], d * 0.11), sk.rot[B[b + s]]); return p; }

/** Turns the four fingers parallel so that they become one mitten. */
export function closeFingers(a, raw) {
  const id = (n) => raw.bones.indexOf(n), P = (n) => at3(raw.jointPos, id(n)), T = new Map();
  for (const s of ['L', 'R']) { const dirs = [1, 2, 3, 4].map((k) => norm(sub(P(`${s} Finger${k}1`), P(`${s} Finger${k}`)))), mean = norm(dirs.reduce(add, [0, 0, 0])), mid = mul(add(P(`${s} Finger2`), P(`${s} Finger3`)), 0.5); [1, 2, 3, 4].forEach((k, i) => { const q = qfrom(dirs[i], mean), o = P(`${s} Finger${k}`), side = sub(o, mid), shift = mul(side, -0.12); for (const e of ['', '1', '2']) T.set(id(`${s} Finger${k}${e}`), { q, o, shift }); }); }
  const pos = Float32Array.from(a.pos); for (let v = 0; v < pos.length / 3; v++) { const p = at3(a.pos, v); let o = [0, 0, 0], any = false; for (let k = 0; k < 4; k++) { const w = raw.boneWeight[v * 4 + k]; if (!w) continue; const t = T.get(raw.boneIndex[v * 4 + k]); if (t) { any = true; o = add(o, mul(add(add(qrot(t.q, sub(p, t.o)), t.o), t.shift), w)); } else o = add(o, mul(p, w)); } if (any) for (let c = 0; c < 3; c++) pos[v * 3 + c] = o[c]; }
  return { ...a, pos };
}
/** Joins extra triangles (own vertices, texture, mask) to an avatar. */
function join(a, x) {
  const n = a.pos.length / 3, cat = (p, q) => { const r = new p.constructor(p.length + q.length); r.set(p); r.set(q, p.length); return r; }, m = a.materials.length;
  return { ...a, materials: [...a.materials, x.name], textures: [...a.textures, x.texture], pos: cat(a.pos, x.pos), normal: cat(a.normal, x.normal), bi: cat(a.bi, x.bi), bw: cat(a.bw, x.bw), tri: cat(a.tri, x.tri.map((v) => v + n)), uv: cat(a.uv, x.uv), mat: cat(a.mat, new Uint8Array(x.tri.length / 3).fill(m)), extraMasks: { ...a.extraMasks, [m]: x.mask } };
}
export function dropTriangles(a, test) { const keep = []; for (let t = 0; t < a.mat.length; t++) if (!test(t)) keep.push(t); const tri = new Uint32Array(keep.length * 3), uv = new Float32Array(keep.length * 6), mat = new Uint8Array(keep.length); keep.forEach((t, i) => { for (let k = 0; k < 3; k++) tri[i * 3 + k] = a.tri[t * 3 + k]; for (let k = 0; k < 6; k++) uv[i * 6 + k] = a.uv[t * 6 + k]; mat[i] = a.mat[t]; }); return { ...a, tri, uv, mat }; }
/** The baseball cap of another man: its islands on the head sheet are known. */
export function addCap(a, donor, lift = 0) {
  const head = donor.materials.findIndex((m) => /_head$/i.test(m)), isCap = (t) => { if (donor.mat[t] !== head) return false; let u = 0, v = 0; for (let k = 0; k < 3; k++) { u += donor.uv[t * 6 + k * 2] / 3; v += (1 - donor.uv[t * 6 + k * 2 + 1]) / 3; } return (v > 0.68 && u > 0.2 && !(u < 0.3 && v < 0.82)) || (v < 0.215 && Math.abs(u - 0.5) > 0.17); }, d = dropTriangles(donor, (t) => !isCap(t)), pos = Float32Array.from(d.pos); for (let i = 1; i < pos.length; i += 3) pos[i] += lift;
  return join(a, { name: 'x_cap', texture: donor.textures[head], pos, normal: d.normal, bi: d.bi, bw: d.bw, tri: d.tri, uv: d.uv, mask: { W: 1, H: 1, m: new Float32Array([0, 0, 1]) } });
}
/** Full-face helmet: a deformed sphere around the head with a dark visor and a light stripe. */
export function addHelmet(a, { centre = [0, 1.712, 0.028], r = [0.132, 0.148, 0.16] } = {}) {
  const NU = 72, NV = 44, pos = [], nor = [], bi = [], bw = [], uv = [], tri = [], shape = (u, v) => { // u: around, 0 = back; v: from the top down
    const az = (u - 0.5) * 2 * Math.PI, el = Math.PI / 2 - v * Math.PI * 0.86, ce = Math.cos(el), x = Math.sin(az) * ce, z = Math.cos(az) * ce, y = Math.sin(el); const front = clamp(z, 0, 1), chin = smooth(0.1, -0.5, y) * front, k = 1 + 0.05 * chin - (visor(u, v) > 0.5 ? 0.02 : 0) - 0.05 * smooth(-0.55, -0.85, y); const sq = 1 / Math.pow(Math.abs(x) ** 2.3 + Math.abs(y) ** 2.3 + Math.abs(z) ** 2.3, 1 / 2.3); return [x, y, z].map((c, i) => centre[i] + c * r[i] * k * (0.45 + 0.55 * sq)); };
  const visor = (u, v) => { const az = Math.abs(u - 0.5) * 2 * 180, el = 90 - v * 180 * 0.86; return smooth(82, 78, az) * smooth(-13 + az * 0.05, -10 + az * 0.05, el) * smooth(29 - az * 0.06, 26 - az * 0.06, el); };
  for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) { const u = i / NU, v = j / NV, p = shape(u, v), n = norm([(p[0] - centre[0]) / r[0], (p[1] - centre[1]) / r[1], (p[2] - centre[2]) / r[2]]); pos.push(...p); nor.push(...n); bi.push(B.head, 0, 0); bw.push(1, 0, 0); }
  for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) { const q = j * (NU + 1) + i, f = (k) => [(k % (NU + 1)) / NU, 1 - Math.floor(k / (NU + 1)) / NV]; for (const t of [[q, q + NU + 1, q + 1], [q + 1, q + NU + 1, q + NU + 2]]) { tri.push(...t); for (const k of t) { const [x, y] = f(k); uv.push(clamp(x, 0.0005, 0.9995), clamp(y, 0.0005, 0.9995)); } } }
  const W = 256, H = 160, data = Buffer.alloc(W * H * 3), m = new Float32Array(W * H * 3); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const u = (x + 0.5) / W, v = (y + 0.5) / H, s = visor(u, v), az = Math.abs(u - 0.5) * 360, band = v < 0.56 ? smooth(0.045, 0.035, Math.abs(Math.sin(az * Math.PI / 180)) * Math.sin(v * Math.PI * 0.86)) : 0, rim = smooth(0.93, 0.95, v), i = (y * W + x) * 3, body = 0.62, c = [body, body, body].map((b, k) => { let z = b * (1 - band) + 0.72 * band; z = z * (1 - s) + [0.012, 0.016, 0.026][k] * (1 + 3 * smooth(0.2, 0.45, v)) * s; return z * (1 - rim) + 0.02 * rim; }); for (let k = 0; k < 3; k++) data[i + k] = toByte(c[k]); m[i + 2] = (1 - s) * (1 - band) * (1 - rim); }
  return join(a, { name: 'x_racehelmet', texture: { data, width: W, height: H, channels: 3 }, pos: new Float32Array(pos), normal: new Float32Array(nor), bi: new Uint8Array(bi), bw: new Float32Array(bw), tri: new Uint32Array(tri), uv: new Float32Array(uv), mask: { W, H, m } });
}
/** Draws invented round badges into a body sheet (sRGB). */
export function badge(img, list) { const d = Buffer.from(img.data), { width: W, height: H, channels: C } = img; for (const [u, v, r] of list) for (let y = Math.floor((v - r) * H); y <= (v + r) * H; y++) for (let x = Math.floor((u - r) * W); x <= (u + r) * W; x++) { const q = Math.hypot(x / W - u, y / H - v) / r; if (q > 1) continue; const a = Math.atan2(y / H - v, x / W - u), star = q < 0.32 + 0.22 * Math.cos(5 * (a + Math.PI / 2)), c = q > 0.8 || star ? [196, 158, 64] : [22, 34, 74]; for (let k = 0; k < 3; k++) d[(y * W + x) * C + k] = c[k]; } return { ...img, data: d }; }

const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const set = (c, v, m) => { c.rgb[0] = v[0]; c.rgb[1] = v[1]; c.rgb[2] = v[2]; c.mask[0] = m[0]; c.mask[1] = m[1]; c.mask[2] = m[2]; };
export const PAINT = {
  waiter(c) { // black waistcoat with a V neck and a bow tie over the white shirt
    if (!/_body$/i.test(c.material) || c.part === 'arm' || c.part === 'leg' || c.part === 'hand') return; const [x, y, z] = c.p, l = clamp(lum(c.rgb) / 0.62, 0.35, 1.3); if (y < 0.93 || y > 1.5 || Math.abs(x) > 0.2) return;
    if (z > 0.03 && y > 1.446 && y < 1.488 && Math.abs(x) < 0.05) { set(c, [0.012, 0.012, 0.014], [0, 0, 0]); return; }
    if (y > 1.45 || (z > 0 && y > 1.2 && Math.abs(x) < (y - 1.2) * 0.42)) return; set(c, [0.016 * l, 0.016 * l, 0.019 * l], [0, 0, 0]);
  },
  racer(c) { // one-piece suit: main colour, second colour on shoulders, arms, sides and chest, gloves, dark neck
    if (/racehelmet/.test(c.material)) return; const [x, y, z] = c.p, s = Math.sign(x) || 1; if (c.part === 'head') { set(c, [0.02, 0.02, 0.022], [0, 0, 0]); return; }
    if (/^(foot|toe)/.test(c.bone) && c.part !== 'leg') { const v = 0.6 + 3 * lum(c.rgb); set(c, [0.03 * v, 0.03 * v, 0.032 * v], [0, 0, 0]); return; } if (c.part === 'hand') { const l = clamp(lum(c.rgb) / 0.35, 0.5, 1.25) * 0.42; set(c, [l, l, l], [0, 1, 0]); return; }
    const l = (c.part === 'leg' ? clamp(lum(c.rgb) / 0.012, 0.55, 1.5) : clamp(lum(c.rgb) / 0.66, 0.5, 1.15)) * 0.42; let two = false, white = false, dark = false;
    if (c.part === 'arm') two = dot(c.n, [0.7 * s, 0.7, 0]) > 0.86; else if (c.part === 'leg') two = c.n[0] * s > 0.88; else { two = y > 1.39 || (y > 1.215 && y < 1.265) || c.n[0] * s > 0.93; dark = y > 0.985 && y < 1.03; if (z > 0.03 && ((y > 1.29 && y < 1.335 && Math.abs(Math.abs(x) - 0.085) < 0.042) || (y > 1.225 && y < 1.255 && Math.abs(x) < 0.06))) white = true; }
    if (dark) set(c, [0.03, 0.03, 0.032], [0, 0, 0]); else if (white) set(c, [0.75, 0.75, 0.74], [0, 0, 0]); else set(c, [l, l, l], two ? [0, 1, 0] : [1, 0, 0]);
  },
};
export const loadRaw = (name) => load(`${WORK}/avatars/${name}`);
