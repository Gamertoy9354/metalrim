// Minimal reader for OpenStreetMap .pbf extracts (protocol buffers + zlib, nothing else). Calls back with plain objects.
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
/** Walks the fields of a message: f(field, value | bytes). */
function fields(b, f) { let p = 0; const n = b.length, vint = () => { let r = 0, m = 1, c; do { c = b[p++]; r += (c & 127) * m; m *= 128; } while (c & 128); return r; }; while (p < n) { const t = vint(), id = t >>> 3, w = t & 7; if (w === 0) f(id, vint()); else if (w === 2) { const l = vint(); f(id, b.subarray(p, p + l)); p += l; } else if (w === 1) p += 8; else if (w === 5) p += 4; else throw new Error('wire type ' + w); } }
function packed(b, signed, delta) { const o = []; let p = 0, last = 0; while (p < b.length) { let r = 0, m = 1, c; do { c = b[p++]; r += (c & 127) * m; m *= 128; } while (c & 128); if (signed) r = r % 2 ? -(r + 1) / 2 : r / 2; if (delta) r = last += r; o.push(r); } return o; }
export function readPbf(file, { node, way, relation }) {
  const F = readFileSync(file); let p = 0; while (p < F.length) {
    const hl = F.readUInt32BE(p); p += 4; let type = '', size = 0; fields(F.subarray(p, p + hl), (i, v) => { if (i === 1) type = v.toString(); if (i === 3) size = v; }); p += hl; const blob = F.subarray(p, p + size); p += size; if (type !== 'OSMData') continue;
    let raw = null; fields(blob, (i, v) => { if (i === 1) raw = v; if (i === 3) raw = inflateSync(v); }); const S = [], groups = []; let gran = 100, la0 = 0, lo0 = 0; fields(raw, (i, v) => { if (i === 1) fields(v, (_, s) => S.push(s.toString())); else if (i === 2) groups.push(v); else if (i === 17) gran = v; else if (i === 19) la0 = v; else if (i === 20) lo0 = v; });
    const tags = (k, v) => { const t = {}; for (let i = 0; i < k.length; i++) t[S[k[i]]] = S[v[i]]; return t; }, deg = (v, o) => (o + gran * v) * 1e-9;
    for (const g of groups) fields(g, (i, m) => {
      if (i === 2) { let id = [], la = [], lo = [], kv = []; fields(m, (j, v) => { if (j === 1) id = packed(v, true, true); else if (j === 8) la = packed(v, true, true); else if (j === 9) lo = packed(v, true, true); else if (j === 10) kv = packed(v); }); let q = 0; for (let n = 0; n < id.length; n++) { let t = null; while (q < kv.length && kv[q] !== 0) { (t ??= {})[S[kv[q]]] = S[kv[q + 1]]; q += 2; } q++; node(id[n], deg(la[n], la0), deg(lo[n], lo0), t); } }
      else if (i === 3 || i === 4) { let id = 0, k = [], v = [], r = [], ty = [], ro = []; fields(m, (j, x) => { if (j === 1) id = x; else if (j === 2) k = packed(x); else if (j === 3) v = packed(x); else if (j === 8) r = i === 3 ? packed(x, true, true) : (ro = packed(x), r); else if (j === 9 && i === 4) r = packed(x, true, true); else if (j === 10 && i === 4) ty = packed(x); }); if (i === 3) way(id, r, tags(k, v)); else relation(id, r.map((ref, n) => ({ ref, type: ['node', 'way', 'relation'][ty[n]], role: S[ro[n]] })), tags(k, v)); }
    });
  }
}
