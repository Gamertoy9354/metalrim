// Selectors and ordered rules: how a config says "these triangles become that slot / panel".
//
// A rule is a set of conditions (all must hold) and a set of effects. Rules run top to bottom; later rules overwrite earlier ones,
// so start coarse (by material) and refine below (by component or region).
//   conditions  mat, node, part, comp : name or list of names, * and ? are wildcards
//               box {x:[a,b],y:[a,b],z:[a,b]} metres in car space, ax:[a,b] = distance from the centre line (both sides at once)
//               per "comp" (default: the whole island is judged by its centre) | "inside" (whole island inside the box) | "face" (each triangle by its centre)
//               size:[min,max] largest dimension of the island in m, tris:[min,max], facing:{dir:[x,y,z],min:0.5} (faces), round:true (disc / tube like)
//               tex:{hue:[a,b],sat:[a,b],val:[a,b]} colour of the source material + texture (hue may wrap: [0.9,0.1]); per comp average or per face
//               near:{mat|node|comp, dist:0.01}  faces closer than dist to other geometry (e.g. a clear-coat shell that marks what is painted)
//   effects     slot, panel ("door*" = L/R by side), drop:true|false, normals:"keep"|"smooth"|"flat"|degrees, flip:true, protect:number (LOD weight)
import sharp from 'sharp';
import { sidePanel } from './format.mjs';
import { BVH } from './bvh.mjs';

export const globRe = (g) => new RegExp('^' + String(g).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i');
const list = (v) => (v === undefined || v === null ? null : (Array.isArray(v) ? v : [v]).map(globRe));
const anyRe = (l, t) => l.some((r) => r.test(t));
const within = (r, v) => !r || ((r[0] ?? -1e9) <= v && v <= (r[1] ?? 1e9));
const inHue = (r, h) => !r || (r[0] <= r[1] ? h >= r[0] && h <= r[1] : h >= r[0] || h <= r[1]);

/** "p0.3,p5.*,mat:Glass*,node:*door*,slot:trim,panel:hood" -> (face) => boolean. Used by look.mjs. */
export function selector(text, mesh) {
  const s = mesh.soup, info = mesh.faceInfo, tests = text.split(',').map((t) => t.trim()).filter(Boolean).map((t) => {
    const m = /^(mat|node|slot|panel):(.*)$/.exec(t); if (!m) { const re = globRe(/\./.test(t) ? t : t + '.*'), hit = new Set(s ? s.comps.filter((c) => re.test(c.id)).map((c) => c.index) : []); return (f) => hit.has(s.faceComp[f]); }
    const re = globRe(m[2]); if (m[1] === 'mat') { const hit = new Set(s.parts.map((p, i) => (re.test(s.materials[p.mat].name) ? i : -1))); return (f) => hit.has(s.facePart[f]); }
    if (m[1] === 'node') { const hit = new Set(s.parts.map((p, i) => (re.test(p.node) || re.test(p.name) ? i : -1))); return (f) => hit.has(s.facePart[f]); }
    return (f) => re.test(info[m[1]][f] || (m[1] === 'panel' ? 'shell' : ''));
  });
  return (f) => tests.some((t) => t(f));
}

export function hsv(r, g, b) { const m = Math.max(r, g, b), n = Math.min(r, g, b), d = m - n; let h = 0; if (d > 1e-6) h = m === r ? ((g - b) / d + 6) % 6 : m === g ? (b - r) / d + 2 : (r - g) / d + 4; return [h / 6, m > 1e-6 ? d / m : 0, m]; }

/** Decoded textures (max 1024 px, RGBA 8 bit), loaded on demand. */
export class Textures {
  constructor(soup) { this.soup = soup; this.cache = new Map(); }
  async load(i, max = 1024) { if (i < 0) return null; const k = i + ':' + max; if (this.cache.has(k)) return this.cache.get(k); let t = null; try { const { data, info } = await sharp(Buffer.from(this.soup.images[i].data)).resize(max, max, { fit: 'inside', withoutEnlargement: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); t = { data, w: info.width, h: info.height }; } catch (e) { console.log(`  texture ${i} (${this.soup.images[i].name}) could not be decoded: ${e.message}`); } this.cache.set(k, t); return t; }
  sample(t, u, v, out) { const x = Math.min(t.w - 1, ((u - Math.floor(u)) * t.w) | 0), y = Math.min(t.h - 1, ((v - Math.floor(v)) * t.h) | 0), o = (y * t.w + x) * 4; out[0] = t.data[o] / 255; out[1] = t.data[o + 1] / 255; out[2] = t.data[o + 2] / 255; out[3] = t.data[o + 3] / 255; return out; }
}

/** Average source colour (sRGB 0..1, texture x factor) of every face; components get { avg, spread } too. */
export async function sampleColours(s, tex) {
  const nf = s.facePart.length, col = new Float32Array(nf * 4), px = [0, 0, 0, 0], enc = (v) => Math.pow(Math.max(0, Math.min(1, v)), 1 / 2.2);
  const maps = new Map(); for (const p of s.parts) { const m = s.materials[p.mat]; if (!maps.has(p.mat)) maps.set(p.mat, await tex.load(m.baseTex)); }
  for (let f = 0; f < nf; f++) {
    const m = s.materials[s.parts[s.facePart[f]].mat], t = maps.get(s.parts[s.facePart[f]].mat); let r = 1, g = 1, b = 1, a = 1;
    if (t) { r = g = b = a = 0; const [i, j, k] = [s.idx[f * 3] * 2, s.idx[f * 3 + 1] * 2, s.idx[f * 3 + 2] * 2]; for (const [p, q, w] of [[1 / 3, 1 / 3, 1 / 3], [0.6, 0.2, 0.2], [0.2, 0.6, 0.2], [0.2, 0.2, 0.6]]) { tex.sample(t, s.uv[i] * p + s.uv[j] * q + s.uv[k] * w, s.uv[i + 1] * p + s.uv[j + 1] * q + s.uv[k + 1] * w, px); r += px[0] / 4; g += px[1] / 4; b += px[2] / 4; a += px[3] / 4; } }
    col[f * 4] = r * enc(m.color[0]); col[f * 4 + 1] = g * enc(m.color[1]); col[f * 4 + 2] = b * enc(m.color[2]); col[f * 4 + 3] = a * m.color[3];
  }
  s.faceColour = col;
  for (const c of s.comps) { const t = [0, 0, 0, 0], q = [0, 0, 0]; let w = 0; for (const f of c.list) { const a = faceArea(s, f) + 1e-12; w += a; for (let k = 0; k < 4; k++) t[k] += col[f * 4 + k] * a; for (let k = 0; k < 3; k++) q[k] += col[f * 4 + k] ** 2 * a; } c.colour = t.map((v) => v / w); c.spread = Math.sqrt(Math.max(0, q.reduce((x, v, k) => x + v / w - c.colour[k] ** 2, 0))); }
}
export function faceArea(s, f) { const P = s.pos, a = s.idx[f * 3] * 3, b = s.idx[f * 3 + 1] * 3, c = s.idx[f * 3 + 2] * 3, ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2]; return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2; }

const EFFECTS = ['slot', 'panel', 'drop', 'normals', 'flip', 'protect'];
/**
 * Runs the rules. Returns { slot:[string|null per face], panel, drop:Uint8Array, normals, flip, protect } and counts per rule for the report.
 * s must be in car space with colours sampled (sampleColours) when a rule uses "tex".
 */
export function applyRules(s, rules, nearTest) {
  const nf = s.facePart.length, out = { slot: new Array(nf).fill(null), panel: new Array(nf).fill(''), drop: new Uint8Array(nf), normals: new Array(nf).fill(undefined), flip: new Uint8Array(nf), protect: new Float32Array(nf).fill(1) }, hits = [];
  rules.forEach((r, ri) => {
    if (typeof r === 'string') { hits.push(null); return; } // plain strings are comments
    const mat = list(r.mat), node = list(r.node), part = list(r.part), comp = list(r.comp), per = r.per ?? (r.facing || r.near ? 'face' : 'comp'), bx = r.box; let n = 0;
    for (const k of Object.keys(r)) if (!['mat', 'node', 'part', 'comp', 'box', 'ax', 'per', 'size', 'tris', 'facing', 'round', 'tex', 'near', 'note', ...EFFECTS].includes(k)) throw new Error(`Rule ${ri}: unknown key "${k}"`);
    const inBox = (x, y, z) => (!bx || (within(bx.x, x) && within(bx.y, y) && within(bx.z, z))) && (!r.ax || within(r.ax, Math.abs(x)));
    const colourOk = (R, G, B) => { if (!r.tex) return true; const [h, q, v] = hsv(R, G, B); return inHue(r.tex.hue, h) && within(r.tex.sat, q) && within(r.tex.val, v); };
    for (const c of s.comps) {
      const p = s.parts[c.part]; if (mat && !anyRe(mat, s.materials[p.mat].name)) continue; if (node && !anyRe(node, p.node) && !anyRe(node, p.name)) continue; if (part && !anyRe(part, p.id)) continue; if (comp && !anyRe(comp, c.id)) continue;
      const d = c.max.map((v, i) => v - c.min[i]); if (!within(r.size, Math.max(...d)) || !within(r.tris, c.faces)) continue;
      if (r.round && !isRound(d)) continue;
      if (per === 'comp') { if (!inBox(...c.centre)) continue; if (r.tex && !colourOk(...c.colour)) continue; }
      else if (per === 'inside') { if (!inBox(...c.min) || !inBox(...c.max)) continue; if (r.tex && !colourOk(...c.colour)) continue; }
      for (const f of c.list) {
        if (per === 'face') {
          const a = s.idx[f * 3] * 3, b = s.idx[f * 3 + 1] * 3, e = s.idx[f * 3 + 2] * 3, P = s.pos; if (!inBox((P[a] + P[b] + P[e]) / 3, (P[a + 1] + P[b + 1] + P[e + 1]) / 3, (P[a + 2] + P[b + 2] + P[e + 2]) / 3)) continue;
          if (r.tex && !colourOk(s.faceColour[f * 4], s.faceColour[f * 4 + 1], s.faceColour[f * 4 + 2])) continue;
          if (r.facing) { const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[e] - P[a], vy = P[e + 1] - P[a + 1], vz = P[e + 2] - P[a + 2], nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz) || 1, D = r.facing.dir, k = Math.hypot(...D); if ((nx * D[0] + ny * D[1] + nz * D[2]) / l / k < (r.facing.min ?? 0.5)) continue; }
          if (r.near && !nearTest(r.near, f)) continue;
        }
        n++; if (r.slot !== undefined) out.slot[f] = r.slot; if (r.panel !== undefined) out.panel[f] = sidePanel(r.panel, c.centre[0]); if (r.drop !== undefined) out.drop[f] = r.drop ? 1 : 0; if (r.normals !== undefined) out.normals[f] = r.normals; if (r.flip) out.flip[f] = 1; if (r.protect !== undefined) out.protect[f] = r.protect;
      }
    }
    hits.push(n);
  });
  out.hits = hits; return out;
}
const isRound = (d) => { const s = [...d].sort((a, b) => a - b); return Math.abs(s[2] - s[1]) < 0.12 * s[2] || Math.abs(s[1] - s[0]) < 0.12 * s[1]; };
/** Does any glob of the list hit this island (component id, part id, node path, node name or material name)? */
export function matchAny(list, c, soup) { if (!list) return false; const p = soup.parts[c.part]; return list.some((g) => { const r = globRe(g); return r.test(c.id) || r.test(p.id) || r.test(p.node) || r.test(p.name) || r.test(soup.materials[p.mat].name); }); }
/** Test for rules with "near": is the triangle covered by, or lying on, other geometry within dist (along its normal, both ways)? */
export function makeNear(soup) { const cache = new Map(), P = soup.pos; return (cond, f) => { const k = JSON.stringify(cond); let e = cache.get(k); if (!e) { const keys = [].concat(cond.mat ?? [], cond.node ?? [], cond.comp ?? []), l = []; for (const c of soup.comps) if (matchAny(keys, c, soup)) for (const q of c.list) l.push(soup.idx[q * 3], soup.idx[q * 3 + 1], soup.idx[q * 3 + 2]); e = { bvh: new BVH(P, new Uint32Array(l)), d: cond.dist ?? 0.01 }; cache.set(k, e); } const a = soup.idx[f * 3] * 3, b = soup.idx[f * 3 + 1] * 3, c = soup.idx[f * 3 + 2] * 3, u = [0, 1, 2].map((i) => P[b + i] - P[a + i]), v = [0, 1, 2].map((i) => P[c + i] - P[a + i]), n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n) || 1, o = [0, 1, 2].map((i) => (P[a + i] + P[b + i] + P[c + i]) / 3 - n[i] / l * e.d); return e.bvh.any(o[0], o[1], o[2], n[0] / l, n[1] / l, n[2] / l, e.d * 2); }; }
