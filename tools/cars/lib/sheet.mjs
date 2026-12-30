// Contact sheets drawn by the software renderer: tiles with a camera, optional x-ray highlight, metric grid and labels.
import sharp from 'sharp';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { GBuffer, VIEWS, css, escapeXml, makeCamera, project, shade } from './raster.mjs';

export class Sheet {
  constructor(W, H, ss = 2) { this.W = W; this.H = H; this.ss = ss; this.rgb = new Uint8Array(W * ss * H * ss * 3).fill(240); this.svg = []; }
  /**
   * o = { x, y, w, h, mesh:{pos,nrm,idx,ao}, view:'front34'|[dir], box, zoom, look, mode, colour(face)->rgb, sel(face), hi(face)->rgb|null, wire, grid, title, sub, labels:[{p,text,colour}], cull }
   */
  tile(o) {
    const { ss } = this, w = o.w * ss, h = o.h * ss, dir = Array.isArray(o.view) ? o.view : VIEWS[o.view ?? 'front34'], cam = makeCamera(dir, o.box, w, h, { zoom: o.zoom, look: o.look, pad: o.pad ?? (o.title ? 1.12 : 1.04), ortho: o.ortho, lens: o.lens }), P = project(o.mesh.pos, cam), gb = new GBuffer(w, h);
    gb.draw(P, o.mesh.idx, o.sel ?? null, o.cull ?? 0); const out = shade(gb, o.mesh, cam, o.colour ?? (() => [0.5, 0.5, 0.5]), o.mode ?? 'clay', new Uint8Array(w * h * 3).fill(240));
    if (o.wire) for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) { const i = y * w + x, f = gb.face[i]; if (f >= 0 && (gb.face[i + 1] !== f || gb.face[i + w] !== f)) { out[i * 3] *= 0.45; out[i * 3 + 1] *= 0.45; out[i * 3 + 2] *= 0.45; } }
    if (o.hi) {
      const g2 = new GBuffer(w, h); g2.draw(P, o.mesh.idx, (f) => (!o.sel || o.sel(f)) && !!o.hi(f)); const top = shade(g2, o.mesh, cam, (f) => o.hi(f), 'clay', new Uint8Array(w * h * 3)), eps = 0.006 * (o.box.max[2] - o.box.min[2]);
      for (let i = 0; i < w * h; i++) { if (g2.face[i] < 0) continue; const hidden = g2.z[i] < gb.z[i] - eps, k = hidden ? (((i % w) + (i / w | 0)) % (4 * ss) < 2 * ss ? 0.55 : 0.2) : 1; for (let c = 0; c < 3; c++) out[i * 3 + c] = out[i * 3 + c] * (1 - k) + top[i * 3 + c] * k; }
    }
    for (let y = 0; y < h; y++) this.rgb.set(out.subarray(y * w * 3, (y + 1) * w * 3), ((o.y * ss + y) * this.W * ss + o.x * ss) * 3);
    const sx = (p) => { const q = project(Float64Array.from(p), cam, new Float64Array(3)); return [o.x + q[0] / ss, o.y + q[1] / ss]; };
    if (o.grid) this.grid(o, cam, sx);
    for (const l of o.labels ?? []) { const [x, y] = sx(l.p); if (x < o.x || y < o.y || x > o.x + o.w || y > o.y + o.h) continue; this.text(x + (l.dx ?? 0), y + (l.dy ?? 0) + 3, l.text, l.size ?? 10, css(l.colour ?? [0, 0, 0]), 'middle', true); if (l.dot) this.svg.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.6" fill="${css(l.colour ?? [1, 0, 0])}" stroke="#fff" stroke-width="0.8"/>`); }
    if (o.title) this.text(o.x + 5, o.y + 13, o.title, 12, '#111', 'start', true, 'bold'); if (o.sub) this.text(o.x + 5, o.y + 26, o.sub, 10, '#444', 'start', true);
    this.svg.push(`<rect x="${o.x + 0.5}" y="${o.y + 0.5}" width="${o.w - 1}" height="${o.h - 1}" fill="none" stroke="#c4c8cc" stroke-width="1"/>`); return { cam, gb, sx };
  }
  /**
   * Fast x-ray tile: the grey car of a view is drawn once and cached, only the highlighted triangles (sub = index array) are drawn per tile.
   * o = { x, y, w, h, mesh, base: idx of the grey car, sub, view, box, colour:[r,g,b], title, sub1, sub2 }
   */
  hiTile(o) {
    const { ss } = this, w = o.w * ss, h = o.h * ss, key = `${o.view}|${w}x${h}`; this.views ??= new Map(); let v = this.views.get(key);
    if (!v) { const cam = makeCamera(VIEWS[o.view], o.box, w, h, { pad: 1.12 }), P = project(o.mesh.pos, cam), gb = new GBuffer(w, h); gb.draw(P, o.base); const rgb = shade(gb, { ...o.mesh, idx: o.base }, cam, () => [0.52, 0.54, 0.56], 'clay', new Uint8Array(w * h * 3).fill(240)); v = { cam, P, z: gb.z, rgb, g2: new GBuffer(w, h) }; this.views.set(key, v); }
    const out = v.rgb.slice(), g2 = v.g2.clear().draw(v.P, o.sub), top = shade(g2, { ...o.mesh, idx: o.sub }, v.cam, () => o.colour, 'clay', new Uint8Array(w * h * 3)), eps = 0.008 * (o.box.max[2] - o.box.min[2]);
    for (let i = 0; i < w * h; i++) { if (g2.face[i] < 0) continue; const k = g2.z[i] < v.z[i] - eps ? (((i % w) + (i / w | 0)) % (4 * ss) < 2 * ss ? 0.6 : 0.25) : 1; for (let c = 0; c < 3; c++) out[i * 3 + c] = out[i * 3 + c] * (1 - k) + top[i * 3 + c] * k; }
    for (let y = 0; y < h; y++) this.rgb.set(out.subarray(y * w * 3, (y + 1) * w * 3), ((o.y * ss + y) * this.W * ss + o.x * ss) * 3);
    this.text(o.x + 4, o.y + 12, o.title, 11, '#111', 'start', true, 'bold'); if (o.sub1) this.text(o.x + 4, o.y + 24, o.sub1, 9.5, '#333', 'start', true); if (o.sub2) this.text(o.x + 4, o.y + o.h - 5, o.sub2, 9.5, o.sub2Colour ?? '#333', 'start', true, 'bold');
    this.svg.push(`<rect x="${o.x + 0.5}" y="${o.y + 0.5}" width="${o.w - 1}" height="${o.h - 1}" fill="none" stroke="#c4c8cc" stroke-width="1"/>`);
  }
  /** Like hiTile, but zoomed onto a small part; near = grey triangles around it. */
  closeTile(o) {
    const { ss } = this, w = o.w * ss, h = o.h * ss, cam = makeCamera(VIEWS[o.view], o.box, w, h, { look: o.look, zoom: o.zoom }), P = project(o.mesh.pos, cam, (this.scratch ??= new Float32Array(o.mesh.pos.length))), gb = new GBuffer(w, h).draw(P, o.near), out = shade(gb, { ...o.mesh, idx: o.near }, cam, () => [0.52, 0.54, 0.56], 'clay', new Uint8Array(w * h * 3).fill(240)), g2 = new GBuffer(w, h).draw(P, o.sub), top = shade(g2, { ...o.mesh, idx: o.sub }, cam, () => o.colour, 'clay', new Uint8Array(w * h * 3));
    for (let i = 0; i < w * h; i++) { if (g2.face[i] < 0) continue; const k = g2.z[i] < gb.z[i] - 0.004 ? (((i % w) + (i / w | 0)) % (4 * ss) < 2 * ss ? 0.6 : 0.25) : 1; for (let c = 0; c < 3; c++) out[i * 3 + c] = out[i * 3 + c] * (1 - k) + top[i * 3 + c] * k; } for (let y = 0; y < h; y++) this.rgb.set(out.subarray(y * w * 3, (y + 1) * w * 3), ((o.y * ss + y) * this.W * ss + o.x * ss) * 3);
    this.text(o.x + 4, o.y + 12, o.title, 11, '#111', 'start', true, 'bold'); if (o.sub1) this.text(o.x + 4, o.y + 24, o.sub1, 9.5, '#333', 'start', true); if (o.sub2) this.text(o.x + 4, o.y + o.h - 5, o.sub2, 9.5, o.sub2Colour ?? '#333', 'start', true, 'bold'); this.text(o.x + o.w - 4, o.y + o.h - 5, 'close-up', 8.5, '#777', 'end', true); this.svg.push(`<rect x="${o.x + 0.5}" y="${o.y + 0.5}" width="${o.w - 1}" height="${o.h - 1}" fill="none" stroke="#c4c8cc" stroke-width="1"/>`);
  }
  /** Line drawing from a relief map (lib/gaps.mjs) with a metric grid; outlines = [{ name, colour, pts:[[u,v],...] }] in metres. */
  blueprint({ x, y, w, h, map, title, outlines = [], names = ['z', 'y'], marks = [] }) {
    const { ss, W } = this, k = Math.min(w / map.w, h / map.h), ox = x + (w - map.w * k) / 2, oy = y + (h - map.h * k) / 2, X = (u) => ox + (u - map.u0) / map.res * k, Y = (v) => oy + (map.h - (v - map.v0) / map.res) * k;
    for (let py = 0; py < h * ss; py++) for (let px = 0; px < w * ss; px++) { const mx = ((px / ss + x - ox) / k) | 0, my = map.h - 1 - (((py / ss + y - oy) / k) | 0), o = ((y * ss + py) * W * ss + x * ss + px) * 3; let c = 250; if (mx >= 0 && my >= 0 && mx < map.w && my < map.h) { const i = my * map.w + mx; if (map.face[i] >= 0) c = 224 * (1 - Math.pow(Math.max(map.H[i], map.V[i]), 0.8) * 0.92); } this.rgb[o] = this.rgb[o + 1] = c; this.rgb[o + 2] = c + 4; }
    const u1 = map.u0 + map.w * map.res, v1 = map.v0 + map.h * map.res; for (let i = Math.ceil(map.u0 * 10); i <= u1 * 10; i++) { const p = X(i / 10); this.svg.push(`<path d="M${p.toFixed(1)} ${oy.toFixed(1)}V${(oy + map.h * k).toFixed(1)}" stroke="${i === 0 ? '#c00' : '#1060a0'}" stroke-opacity="${i % 5 === 0 ? 0.55 : 0.2}" stroke-width="0.7"/>`); if (i % 2 === 0 || k * 0.1 / map.res > 40) this.text(p, oy + map.h * k - 3, `${i % 10 === 0 ? names[0] : ''}${(i / 10).toFixed(1)}`, 9, '#0a3a66', 'middle', true); }
    for (let i = Math.ceil(map.v0 * 10); i <= v1 * 10; i++) { const p = Y(i / 10); this.svg.push(`<path d="M${ox.toFixed(1)} ${p.toFixed(1)}H${(ox + map.w * k).toFixed(1)}" stroke="${i === 0 ? '#c00' : '#1060a0'}" stroke-opacity="${i % 5 === 0 ? 0.55 : 0.2}" stroke-width="0.7"/>`); this.text(ox + 2, p + 3, `${i % 10 === 0 ? names[1] : ''}${(i / 10).toFixed(1)}`, 9, '#0a3a66', 'start', true); }
    this.svg.push(`<svg x="${x}" y="${y}" width="${w}" height="${h}" viewBox="${x} ${y} ${w} ${h}">`); for (const l of outlines) { this.svg.push(`<path d="${l.pts.map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(1)} ${Y(p[1]).toFixed(1)}`).join('')}${l.open ? '' : 'Z'}" fill="${l.open ? 'none' : l.colour}" fill-opacity="0.13" stroke="${l.colour}" stroke-width="2"/>`); const c = l.pts.reduce((t, p) => [t[0] + p[0] / l.pts.length, t[1] + p[1] / l.pts.length], [0, 0]); if (l.name) this.text(Math.min(x + w - 30, Math.max(x + 30, X(c[0]))), Math.min(y + h - 16, Math.max(y + 30, Y(c[1]))), l.name, 12, l.colour, 'middle', true, 'bold'); }
    for (const m of marks) this.svg.push(`<circle cx="${X(m[0]).toFixed(1)}" cy="${Y(m[1]).toFixed(1)}" r="${(m[2] / map.res * k).toFixed(1)}" fill="none" stroke="#d02020" stroke-width="1.2" stroke-dasharray="5 4"/>`); this.svg.push('</svg>');
    this.text(x + 6, y + 14, title, 12, '#111', 'start', true, 'bold'); this.svg.push(`<rect x="${x + 0.5}" y="${y + 0.5}" width="${w - 1}" height="${h - 1}" fill="none" stroke="#c4c8cc"/>`);
  }
  text(x, y, t, size = 11, fill = '#111', anchor = 'start', halo = false, weight = 'normal') { this.svg.push(`<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}" fill="${fill}"${halo ? ' stroke="#f4f4f4" stroke-width="2.6" paint-order="stroke" stroke-linejoin="round"' : ''}>${escapeXml(t)}</text>`); }
  /** Metric grid for axis views: lines every 0.25 m, numbers every 0.5 m, so region boxes can be read off the picture. */
  grid(o, cam, sx) {
    const ax = [0, 1, 2].filter((a) => Math.abs(cam.f[a]) < 0.5), nm = ['x', 'y', 'z'], step = o.gridStep ?? (o.zoom > 3 ? 0.05 : o.zoom > 1.5 ? 0.1 : 0.25), every = 2, c = o.look ?? o.box.min.map((v, i) => (v + o.box.max[i]) / 2);
    for (const a of ax) {
      const horizontal = Math.abs(cam.r[a]) > 0.5, half = (horizontal ? cam.w : cam.h) / 2 / cam.s; for (let i = Math.ceil((c[a] - half) / step); i <= (c[a] + half) / step; i++) {
        const v = i * step, p = [...c]; p[a] = v; const [x, y] = sx(p), major = i % every === 0; if (horizontal) { if (x < o.x + 2 || x > o.x + o.w - 2) continue; this.svg.push(`<path d="M${x.toFixed(1)} ${o.y}V${o.y + o.h}" stroke="${i === 0 ? '#d02020' : '#205080'}" stroke-opacity="${major ? 0.38 : 0.16}" stroke-width="${major ? 0.9 : 0.6}"/>`); if (major) this.text(x, o.y + o.h - 4, `${nm[a]}${v.toFixed(step < 0.2 ? 2 : 1)}`, 9, '#103050', 'middle', true); }
        else { if (y < o.y + 2 || y > o.y + o.h - 2) continue; this.svg.push(`<path d="M${o.x} ${y.toFixed(1)}H${o.x + o.w}" stroke="${i === 0 ? '#d02020' : '#205080'}" stroke-opacity="${major ? 0.38 : 0.16}" stroke-width="${major ? 0.9 : 0.6}"/>`); if (major) this.text(o.x + 3, y - 2, `${nm[a]}${v.toFixed(step < 0.2 ? 2 : 1)}`, 9, '#103050', 'start', true); }
      }
    }
  }
  async save(file) {
    const { W, H, ss, rgb } = this; mkdirSync(dirname(file), { recursive: true }); let img = rgb;
    if (ss > 1) { img = new Uint8Array(W * H * 3); const n = ss * ss, row = W * ss * 3; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) { let t = 0; for (let j = 0; j < ss; j++) for (let i = 0; i < ss; i++) t += rgb[(y * ss + j) * row + (x * ss + i) * 3 + c]; img[(y * W + x) * 3 + c] = t / n; } }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" font-family="Arial, Helvetica, sans-serif">${this.svg.join('')}</svg>`; const im = sharp(Buffer.from(img.buffer), { raw: { width: W, height: H, channels: 3 } }).composite([{ input: Buffer.from(svg), left: 0, top: 0 }]);
    await (/\.png$/i.test(file) ? im.png() : im.jpeg({ quality: 90, chromaSubsampling: '4:4:4' })).toFile(file); return file;
  }
}
