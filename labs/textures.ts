// Texture lab. /labs/textures.html?mode=...            results: window.__results, helpers: window.__lab
//   show    (default) wall + floor with all layers of a set, original left of the split line, compressed right.   set=ground|test  size=512|1024  split=0.5  layers=a,b  cam=x,y,z,tx,ty,tz  orig=0
//   crops   1:1 pixels: original | compressed | difference x gain.   layers=asphalt,grass  size=1024  map=color|normal|mask|rough  zoom=2  lod=0  at=300,300  gain=8
//   psnr    PSNR of every layer and GPU time of every kernel
//   leaves  cut-out foliage at growing distances, with and without coverage preservation
//   bench   GPU milliseconds of full-screen ground shaders, BC against RGBA8, 512 against 1024
//   stream  switches 512 -> 1024 -> 512 while the scene runs: frame gaps, main-thread time, throughput
//   loss    loses and restores the WebGL context and compares the picture
import { DoubleSide, GLSL3, Mesh, MeshStandardMaterial, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, Vector3, Vector4, type Texture, type WebGLRenderer } from 'three';
import { createLab, q, type Lab } from './_lab.ts';
import { url } from '../src/core/assets.ts';
import { Quality } from '../src/core/quality.ts';
import { BlockEncoder, levelsOf, type EncodeOptions, type MapName, type Output } from '../src/render/bc-encode.ts';
import { loadArray, loadTexture, textures, useQuality, type ArrayOptions, type TextureArray } from '../src/render/textures.ts';

const mode = q('mode', 'show'), setName = q('set', 'ground'), size = Number(q('size', '512')), results: Record<string, any> = {}; const W = window as any; W.__results = results;
const BASE = setName === 'test' || setName === 'facadetest' ? 'assets-src/textures/' : 'assets/world/', sleep = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); }), round = (v: number, n = 2) => +v.toFixed(n), mb = (b: number) => round(b / 1048576, 1);
const done = () => { W.__ready = true; }, frame = () => new Promise<number>((r) => { requestAnimationFrame(r); }), median = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1] ?? 0;
const panel = document.createElement('div'); panel.style.cssText = 'position:fixed;left:8px;top:8px;font:12px/1.45 ui-monospace,Consolas,monospace;color:#e9eef2;background:#0b0f13d9;padding:7px 10px;border-radius:4px;white-space:pre;z-index:9;max-width:96vw';
const say = (t: string) => { panel.textContent = t; if (!panel.isConnected) document.body.append(panel); };
const label = (t: string, x: number, y: number, more = '') => { const d = document.createElement('div'); d.textContent = t; d.style.cssText = `position:fixed;left:${x}px;top:${y}px;font:11px ui-monospace,Consolas,monospace;color:#fff;background:#000a;padding:1px 5px;border-radius:3px;white-space:pre;z-index:8;${more}`; document.body.append(d); return d; };

/* ------------------------------------------------ comparison on a context of its own: blocks go through the real texture hardware ------------------------------------------------ */
interface Item { out: Output; slot: number; kind: number; tex: WebGLTexture; w: number; h: number; base: number; o: EncodeOptions }
const GLF: Record<string, [number, number]> = { bc1: [0x83f0, 0x8c4c], bc3: [0x83f3, 0x8c4f], bc5: [0x8dbd, 0x8dbd] };
const drain = (g: Generator<number>): void => { while (!g.next().done); };
class Proof {
  canvas = document.createElement('canvas'); gl: WebGL2RenderingContext; enc: BlockEncoder; private errP: WebGLProgram; private showP: WebGLProgram; private fb: WebGLFramebuffer; private errT: WebGLTexture; private queries: { q: WebGLQuery; name: string }[] = []; times: Record<string, number[]> = {};
  constructor() {
    this.canvas.width = 1280; this.canvas.height = 720; document.body.style.cssText = 'margin:0;background:#111;overflow:hidden'; document.body.append(this.canvas); const gl = this.gl = this.canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true })!;
    for (const e of ['WEBGL_compressed_texture_s3tc', 'WEBGL_compressed_texture_s3tc_srgb', 'EXT_texture_compression_rgtc']) gl.getExtension(e); this.enc = new BlockEncoder(gl);
    const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
vec3 toSrgb(vec3 c) { c = max(c, 0.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
uniform sampler2D uA, uB, uChain, uTex; uniform int uLevel, uKind, uSrgb, uBase; uniform ivec2 uSize, uPic;
// what the encoder was given (kind 0 colour + roughness, 1 colour, 2 normal, 3 colour + alpha), as 0..255
vec4 want(ivec2 p) { int lod = uLevel + uBase; ivec2 q = ivec2(p.x, uPic.y - 1 - p.y); vec4 t;
  if (uKind == 0) { if (lod == 0) return vec4(texelFetch(uA, q, 0).rgb, texelFetch(uB, q, 0).b) * 255.0; t = texelFetch(uChain, p, lod - 1); return vec4(toSrgb(t.rgb), sqrt(sqrt(t.a))) * 255.0; }
  if (uKind == 1) { if (lod == 0) return vec4(texelFetch(uA, q, 0).rgb, 1.0) * 255.0; t = texelFetch(uChain, p, lod - 1); return vec4(uSrgb == 1 ? toSrgb(t.rgb) : t.rgb, 1.0) * 255.0; }
  if (uKind == 2) { if (lod == 0) return vec4(texelFetch(uA, q, 0).rg, 0.0, 0.0) * 255.0; t = texelFetch(uChain, p, lod - 1); return vec4(t.xy * 127.0 + 128.0, 0.0, 0.0); }
  if (lod == 0) return texelFetch(uA, q, 0) * 255.0; t = texelFetch(uChain, p, lod - 1); return vec4(toSrgb(t.rgb / max(t.a, 0.004)), t.a) * 255.0; }
vec4 got(ivec2 p) { vec4 t = texelFetch(uTex, p, uLevel); if (uKind == 2) return vec4(t.rg * 255.0, 0.0, 0.0); if (uSrgb == 1) t.rgb = toSrgb(t.rgb); return t * 255.0; }
`;
    const prog = (f: string): WebGLProgram => { const p = gl.createProgram()!; for (const [t, s] of [[gl.VERTEX_SHADER, '#version 300 es\nvoid main() { gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0); }'], [gl.FRAGMENT_SHADER, HEAD + f]] as const) { const h = gl.createShader(t)!; gl.shaderSource(h, s); gl.compileShader(h); if (!gl.getShaderParameter(h, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(h)!); gl.attachShader(p, h); } gl.linkProgram(p); return p; };
    this.errP = prog('layout(location = 0) out vec4 o; void main() { ivec2 b = ivec2(gl_FragCoord.xy) * 32; o = vec4(0.0); for (int y = 0; y < 32; y++) for (int x = 0; x < 32; x++) { ivec2 p = b + ivec2(x, y); if (p.x < uSize.x && p.y < uSize.y) { vec4 d = got(p) - want(p); o += d * d; } } }');
    this.showP = prog(`uniform ivec2 uAt; uniform int uZoom, uWhat, uAlpha; uniform float uGain; uniform ivec4 uRect; layout(location = 0) out vec4 o;
void main() { ivec2 p = ((ivec2(gl_FragCoord.xy) - uRect.xy) / uZoom + uAt) % uSize; vec4 a = want(p), b = got(p), v = uWhat == 0 ? a : uWhat == 1 ? b : vec4(127.5) + (b - a) * uGain; if (uAlpha == 1) v.rgb = v.aaa;
  if (uKind == 2 && uWhat < 2) { vec2 n = (v.rg - 128.0) / 127.0; v.rgb = vec3(255.0 * max(0.0, dot(vec3(n, sqrt(max(0.0, 1.0 - dot(n, n)))), normalize(vec3(0.5, 0.6, 0.62))))); } o = vec4(v.rgb / 255.0, 1.0); }`);
    this.fb = gl.createFramebuffer()!; this.errT = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, this.errT); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, 64, 64);
  }
  time(name: string, f: () => void): void { const gl = this.gl, t = this.enc.timer; if (!t) { f(); return; } const x = gl.createQuery()!; gl.beginQuery(t.TIME_ELAPSED_EXT, x); f(); gl.endQuery(t.TIME_ELAPSED_EXT); this.queries.push({ q: x, name }); }
  async settle(): Promise<void> { const gl = this.gl; gl.flush(); for (const { q: x, name } of this.queries.splice(0)) { while (!gl.getQueryParameter(x, gl.QUERY_RESULT_AVAILABLE)) await sleep(2); (this.times[name] ??= []).push((gl.getQueryParameter(x, gl.QUERY_RESULT) as number) / 1e6); gl.deleteQuery(x); } }
  async bitmap(u: string): Promise<ImageBitmap | null> { const r = await fetch(u); if (!r.ok || /html/.test(r.headers.get('content-type') ?? '')) return null; return createImageBitmap(await r.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }); }
  async item(it: Omit<Item, 'tex'>): Promise<Item> {
    const gl = this.gl, enc = this.enc, { levels, bytes } = levelsOf(it.w, it.h, it.out.format, it.o.mips), rows = enc.rows(bytes); this.time(`${it.out.map} ${it.out.format}`, () => drain(enc.encode(it.out, it.slot, it.w, it.h, it.base, it.o))); const pbo = gl.createBuffer()!; gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo); gl.bufferData(gl.PIXEL_PACK_BUFFER, rows * 4096, gl.STREAM_READ); enc.readBack(pbo, rows);
    const s = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)!; gl.flush(); while (gl.clientWaitSync(s, 0, 0) === gl.TIMEOUT_EXPIRED) await sleep(1); const data = new Uint8Array(rows * 4096); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo); gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, data); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); gl.deleteBuffer(pbo); gl.deleteSync(s);
    const tex = gl.createTexture()!, f = GLF[it.out.format]![it.out.srgb ? 1 : 0]! as 33776; gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texStorage2D(gl.TEXTURE_2D, levels.length, f, it.w, it.h); levels.forEach((l, i) => gl.compressedTexSubImage2D(gl.TEXTURE_2D, i, 0, 0, l.w, l.h, f, data, l.offset, l.bytes));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST_MIPMAP_NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); return { ...it, tex };
  }
  /** Encodes a layer; to = size of level 0 of the result. */
  async layer(dir: string, name: string, to: number): Promise<Item[]> {
    const enc = this.enc, [c, n, m] = await Promise.all(['c', 'n', 'm'].map((k) => this.bitmap(`${dir}${name}_${k}.webp`))); if (!c || !n) throw new Error('missing ' + dir + name); enc.begin(c.width, c.height); enc.upload(0, c); enc.upload(1, n); if (m) enc.upload(2, m); const base = Math.log2(c.width / to), o: EncodeOptions = { wrap: true, flip: true, alphaTest: 0, cells: [1, 1], mips: true };
    this.time('mips', () => drain(enc.mips('layer', !!m, true, o))); const L = { w: to, h: to, base, o }, items = [await this.item({ out: { map: 'color', content: 'layer', format: 'bc3', srgb: true }, slot: 0, kind: 0, ...L }), await this.item({ out: { map: 'normal', content: 'normal', format: 'bc5', srgb: false }, slot: 1, kind: 2, ...L })];
    if (m) items.push(await this.item({ out: { map: 'mask', content: 'color', format: 'bc1', srgb: false }, slot: 2, kind: 1, ...L })); for (const b of [c, n, m]) b?.close(); await this.settle(); return items;
  }
  free(items: Item[]): void { for (const i of items) this.gl.deleteTexture(i.tex); }
  private bind(p: WebGLProgram, it: Item, level: number): (n: string) => WebGLUniformLocation | null {
    const gl = this.gl, e = this.enc as any, u = (n: string) => gl.getUniformLocation(p, n); gl.useProgram(p); [e.pics[it.slot], e.pics[1], e.chains[it.slot], it.tex].forEach((x, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, x); }); ['uA', 'uB', 'uChain', 'uTex'].forEach((n, i) => gl.uniform1i(u(n), i));
    gl.uniform1i(u('uLevel'), level); gl.uniform1i(u('uKind'), it.kind); gl.uniform1i(u('uSrgb'), it.out.srgb ? 1 : 0); gl.uniform1i(u('uBase'), it.base); gl.uniform2i(u('uSize'), Math.max(1, it.w >> level), Math.max(1, it.h >> level)); gl.uniform2i(u('uPic'), this.enc.w, this.enc.h); return u;
  }
  psnr(it: Item, level = 0): { rgb: number; a: number } {
    const gl = this.gl, w = Math.max(1, it.w >> level), h = Math.max(1, it.h >> level), tw = Math.ceil(w / 32), th = Math.ceil(h / 32); this.bind(this.errP, it, level); gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.errT, 0); gl.disable(gl.SCISSOR_TEST); gl.viewport(0, 0, tw, th); gl.drawArrays(gl.TRIANGLES, 0, 3);
    const f = new Float32Array(tw * th * 4); gl.readPixels(0, 0, tw, th, gl.RGBA, gl.FLOAT, f); let s = 0, a = 0; for (let i = 0; i < f.length; i += 4) { s += f[i]! + f[i + 1]! + f[i + 2]!; a += f[i + 3]!; } const n = w * h, db = (m: number) => (m <= 1e-9 ? 99 : round(10 * Math.log10((255 * 255) / m), 1)); return { rgb: db(s / n / (it.kind === 2 ? 2 : 3)), a: db(a / n) };
  }
  show(it: Item, what: 0 | 1 | 2, x: number, y: number, w: number, h: number, zoom: number, u0: number, v0: number, gain = 8, level = 0, alpha = false): void {
    const gl = this.gl, u = this.bind(this.showP, it, level), Y = this.canvas.height - y - h; gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.enable(gl.SCISSOR_TEST); gl.scissor(x, Y, w, h); gl.viewport(0, 0, this.canvas.width, this.canvas.height); gl.uniform2i(u('uAt'), u0, v0); gl.uniform1i(u('uZoom'), zoom); gl.uniform1i(u('uWhat'), what); gl.uniform1i(u('uAlpha'), alpha ? 1 : 0); gl.uniform1f(u('uGain'), gain); gl.uniform4i(u('uRect'), x, Y, w, h); gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
/** Files of the set at (or above) the wanted size. */
async function manifest(): Promise<{ names: string[]; dir: string }> { const j = await (await fetch(url(`${BASE}${setName}.json`))).json(), names = j.layers.map((l: any) => l.name) as string[], pick = q('layers'); return { names: pick ? pick.split(',') : names, dir: url(j.small && size <= j.small.size && q('from') !== '1024' ? `${BASE}${j.small.dir}/` : `${BASE}${setName}/`) }; }

async function crops(): Promise<void> {
  const p = new Proof(), { names, dir } = await manifest(), zoom = Number(q('zoom', '2')), lod = Number(q('lod', '0')), [u, v] = q('at', '300,300').split(',').map(Number) as [number, number], gain = Number(q('gain', '8')), map = q('map', 'color'), rowH = Math.floor(720 / Math.min(4, names.length)); W.__lab = p;
  for (const [i, name] of names.slice(0, 4).entries()) {
    const items = await p.layer(dir, name, size), it = items[map === 'normal' ? 1 : map === 'mask' ? 2 : 0]; if (!it) continue; const d = p.psnr(it, lod), y = i * rowH; p.show(it, 0, 0, y, 500, rowH - 2, zoom, u, v, gain, lod, map === 'rough'); p.show(it, 1, 502, y, 500, rowH - 2, zoom, u, v, gain, lod, map === 'rough'); p.show(it, 2, 1004, y, 276, rowH - 2, zoom, u, v, gain, lod, map === 'rough');
    label(`${name} ${map} ${size} px, mip ${lod}, x${zoom}   original`, 4, y + 4); label(`${it.out.format.toUpperCase()}   ${map === 'rough' ? d.a : d.rgb} dB`, 506, y + 4); label(`difference x ${gain}`, 1008, y + 4); results[name] = d; p.free(items);
  }
  done();
}
async function psnrTable(): Promise<void> {
  const p = new Proof(), { names, dir } = await manifest(), lines = [`${setName} ${size} px`.padEnd(20) + 'colour mip2  mip4  rough  normal mip2   mask']; W.__lab = p; results.psnr = {}; const worst: number[] = [];
  for (const name of names) {
    const items = await p.layer(dir, name, size), [c, n, m] = items as [Item, Item, Item?], a = p.psnr(c), row = { rgb: a.rgb, rgb2: p.psnr(c, 2).rgb, rgb4: p.psnr(c, 4).rgb, rough: a.a, normal: p.psnr(n).rgb, normal2: p.psnr(n, 2).rgb, mask: m ? p.psnr(m).rgb : undefined }; results.psnr[name] = row; worst.push(row.rgb); p.free(items);
    lines.push(name.padEnd(20) + [row.rgb, row.rgb2, row.rgb4, row.rough, row.normal, row.normal2, row.mask ?? ''].map((x) => String(x).padEnd(6)).join(' ')); say(lines.join('\n'));
  }
  // sustained cost of every kernel: several draws per query, best of many, so that the GPU has left its idle clock
  const o: EncodeOptions = { wrap: true, flip: true, alphaTest: 0, cells: [1, 1], mips: true }, items = await p.layer(dir, names[0]!, size); p.free(items); p.times = {}; const S = p.enc.w, outs: Output[] = [{ map: 'color', content: 'layer', format: 'bc3', srgb: true }, { map: 'normal', content: 'normal', format: 'bc5', srgb: false }];
  for (let k = 0; k < 8; k++) { p.time('mips', () => { for (let i = 0; i < 6; i++) drain(p.enc.mips('layer', false, true, o)); }); outs.forEach((x, slot) => p.time(`${x.map} ${x.format}`, () => { for (let i = 0; i < 6; i++) drain(p.enc.encode(x, slot, S, S, 0, o)); })); p.time('mask bc1', () => { for (let i = 0; i < 6; i++) drain(p.enc.encode({ map: 'mask', content: 'color', format: 'bc1', srgb: false }, 0, S, S, 0, o)); }); await p.settle(); }
  results.gpuMs = Object.fromEntries(Object.entries(p.times).map(([k, v]) => [k, { best: round(Math.min(...v) / 6), median: round(median(v) / 6) }])); results.source = S; results.average = round(worst.reduce((a, b) => a + b, 0) / worst.length, 1); results.min = Math.min(...worst);
  say(lines.join('\n') + `\n\naverage ${results.average} dB, lowest ${results.min} dB\nGPU ms per ${S} px layer: ` + Object.entries(results.gpuMs as Record<string, { best: number }>).map(([k, v]) => `${k} ${v.best}`).join('   ')); done();
}

/* ------------------------------------------------ scenes with the streamer ------------------------------------------------ */
const lit = /* glsl */`
	vec3 shade(vec3 albedo, float rough, vec3 n, vec3 v) {        // one sun, a sky and GGX: enough to judge roughness and normals
		vec3 l = normalize(vec3(-0.45, 0.62, 0.55)), h = normalize(l + v); float nl = max(dot(n, l), 0.0), nh = max(dot(n, h), 0.0), nv = max(dot(n, v), 0.02), a = max(rough * rough, 0.01), d = nh * nh * (a * a - 1.0) + 1.0, k = 0.5 / mix(2.0 * nl * nv, nl + nv, a);
		float f = 0.04 + 0.96 * pow(1.0 - max(dot(h, v), 0.0), 5.0); return albedo * (vec3(3.0, 2.8, 2.5) * nl + mix(vec3(0.42, 0.38, 0.33), vec3(0.95, 1.1, 1.35), n.y * 0.5 + 0.5)) / 3.14159 + vec3(3.0, 2.8, 2.5) * nl * min(f * k * a * a / (3.14159 * d * d), 8.0); }`;
interface Shown { lab: Lab; packed: TextureArray; raw: TextureArray | null; mat: ShaderMaterial }
async function show(o: ArrayOptions = {}): Promise<Shown> {
  const lab = createLab({ ground: false, env: false, shadows: false, antialias: false, bg: 0x1b2026 }), layers = q('layers') ? q('layers').split(',') : undefined, opt: ArrayOptions = { size, base: BASE, layers, ...o }, packed = loadArray(lab.gl, setName, opt); await packed.manifest;
  const n = packed.meta.length, raw = q('orig', size > 512 && n > 6 ? '0' : '1') === '1' ? loadArray(lab.gl, setName, { ...opt, size, compress: false }) : null, cols = Math.ceil(n / 2), cell = 3;
  const mat = new ShaderMaterial({ glslVersion: GLSL3, side: DoubleSide, uniforms: { tGroundC: { value: packed.color }, tGroundN: { value: packed.normal }, uGroundInfo: { value: packed.meta.map((m) => new Vector4(1 / m.metres, 1 / (m.tall ?? m.metres), 0, 0)).concat(Array.from({ length: Math.max(0, 32 - n) }, () => new Vector4(1, 1, 0, 0))) }, tRawC: { value: raw?.color ?? null }, tRawN: { value: raw?.normal ?? null }, uSplit: { value: innerWidth * Number(q('split', '0.5')) }, uHasRaw: { value: raw ? 1 : 0 }, uGrid: { value: new Vector4(cols, n, cell, 0) } },
    vertexShader: 'out vec3 vP; out vec3 vN; void main() { vP = (modelMatrix * vec4(position, 1.0)).xyz; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0); }',
    fragmentShader: `#include <tx_ground>
uniform sampler2DArray tRawC, tRawN; uniform float uSplit, uHasRaw; uniform vec4 uGrid; in vec3 vP; in vec3 vN; layout(location = 0) out vec4 o;${lit}
void main() {
	bool wall = vN.y < 0.5; vec2 m = wall ? vP.xy : vP.xz; float cx = floor(vP.x / uGrid.z), row = wall ? 1.0 - floor(vP.y / uGrid.z) : vP.z < uGrid.w ? 0.0 : 1.0, layer = cx + row * uGrid.x; if (cx < 0.0 || cx >= uGrid.x || layer >= uGrid.y) { o = vec4(0.012, 0.014, 0.017, 1.0); return; }
	vec2 uv = m * uGroundInfo[int(layer)].xy; TexSurface s = sampleGround(layer, uv); vec4 rc = texture(tRawC, vec3(uv, layer)); vec3 rn = txNormal(texture(tRawN, vec3(uv, layer)).rg);
	if (uHasRaw > 0.5 && gl_FragCoord.x < uSplit) s = TexSurface(rc.rgb, rc.a, rn);
	vec3 n = wall ? normalize(vec3(s.normal.xy, s.normal.z)) : txTopNormal(s.normal, vec3(0.0, 1.0, 0.0)); o = vec4(shade(s.color, s.rough, n, normalize(cameraPosition - vP)), 1.0);
	vec2 g = abs(fract(vec2(vP.x, wall ? vP.y : 0.5 * uGrid.z) / uGrid.z) - 0.5); if (max(g.x, g.y) > 0.4925) o.rgb = vec3(0.01); if (uHasRaw > 0.5 && abs(gl_FragCoord.x - uSplit) < 1.0) o = vec4(1.0, 0.75, 0.1, 1.0);
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`.replace(/gl_FragColor/g, 'o') });
  mat.fragmentShader = mat.fragmentShader.replace('#include <tonemapping_fragment>', 'o.rgb = toneMapping(o.rgb);').replace('#include <colorspace_fragment>', 'o = linearToOutputTexel(o);');
  const w = cols * cell, floor = new Mesh(new PlaneGeometry(w, 24), mat), wall = new Mesh(new PlaneGeometry(w, 2 * cell), mat); floor.rotation.x = -Math.PI / 2; floor.position.set(w / 2, 0, 12); wall.position.set(w / 2, cell, 0); lab.scene.add(floor, wall); mat.uniforms.uGrid!.value.w = 5;
  const c = q('cam'); if (c) { const v = c.split(',').map(Number) as [number, number, number, number, number, number]; lab.cam(...v, Number(q('fov', '45'))); } else lab.cam(w / 2, 5.4, w * 0.62 + 4, w / 2, 1.9, 0, 45);
  lab.camera.updateMatrixWorld(true); lab.camera.updateProjectionMatrix();
  if (!c) packed.meta.forEach((m, i) => { const p = new Vector3(((i % cols) + 0.5) * cell, (i < cols ? 2 : 1) * cell, 0).project(lab.camera); label(m.name, (p.x * 0.5 + 0.5) * innerWidth, (0.5 - p.y * 0.5) * innerHeight + 2, 'transform:translateX(-50%);font-size:10px'); });
  return { lab, packed, raw, mat };
}
const statLine = (gl: WebGLRenderer) => { const s = textures(gl).stats(); return `encoder: ${s.encoder}, ${s.compressed ? 'BC' : 'RGBA8'}   download ${round(s.fetch, 0)} ms   decode ${round(s.decode, 0)} ms   GPU ${round(s.gpu, 1)} ms   upload ${round(s.upload, 2)} ms per layer   longest pump ${round(s.longest, 2)} ms\n` + s.list.map((x) => `${x.name.padEnd(26)} ${x.format.padEnd(6)} ${x.w} x ${x.h} x ${x.depth}   ${mb(x.bytes)} MB`).join('\n'); };

async function showMode(): Promise<void> {
  const t0 = performance.now(), { lab, packed, raw } = await show(); let first = 0; lab.onFrame(() => { if (!first && packed.size) first = performance.now() - t0; }); await packed.ready; const t1 = performance.now() - t0; results.readyMs = Math.round(t1); if (raw) await raw.ready; await frame(); await frame(); results.shownMs = Math.round(first); results.stats = textures(lab.gl).stats(); results.glError = lab.gl.getContext().getError();
  say(`${raw ? 'original | compressed   ' : ''}${setName} ${size} px   first picture ${results.shownMs} ms, all ${packed.meta.length} layers ${results.readyMs} ms\n${statLine(lab.gl)}`); if (q('panel', '1') === '0') panel.remove(); done();
}

/** Drawing cost of typical ground shaders. The road fills the lower 60 % of the screen, a wall the rest; several draws per timer query, best of many. */
async function bench(): Promise<void> {
  const lab = createLab({ ground: false, env: false, shadows: false, antialias: false }), gl = lab.gl, ctx = gl.getContext() as WebGL2RenderingContext, t = ctx.getExtension('EXT_disjoint_timer_query_webgl2'); lab.gl.setAnimationLoop(null); if (!t) { results.error = 'no timer queries'; return done(); }
  const layers = q('layers', 'asphalt,asphalt_worn,concrete,grass,dirt,sidewalk').split(','), aniso = Number(q('aniso', '4')), sets: Record<string, TextureArray> = {}; for (const [k, s, c] of [['BC 512', 512, true], ['BC 1024', 1024, true], ['RGBA8 512', 512, false], ['RGBA8 1024', 1024, false]] as const) { sets[k] = loadArray(gl, setName, { size: s, compress: c, layers, base: BASE, aniso }); }
  await Promise.all(Object.values(sets).map((s) => s.ready)); results.memoryMB = Object.fromEntries(Object.entries(sets).map(([k, s]) => [k, mb(textures(gl).stats().list.filter((x) => x.w === s.size && (x.format === 'rgba8') === k.startsWith('RGBA')).reduce((a, x) => a + x.bytes, 0))]));
  const head = `#include <tx_ground>
uniform vec2 uRes; uniform float uTime; layout(location = 0) out vec4 o;${lit}
vec3 hit; vec3 nrm; void ray() { vec2 s = (gl_FragCoord.xy / uRes * 2.0 - 1.0) * vec2(uRes.x / uRes.y, 1.0) * 0.45; vec3 d = normalize(vec3(s.x, s.y - 0.09, -1.0)); float h = 1.4; if (d.y < -0.004 && h / -d.y < 160.0) { hit = d * (h / -d.y); nrm = vec3(0.0, 1.0, 0.0); } else { hit = d * (14.0 / max(-d.z, 0.05)); nrm = vec3(0.0, 0.0, 1.0); } hit.z -= uTime * 30.0; }
vec2 uv(float m) { return (nrm.y > 0.5 ? hit.xz : hit.xy) * m; }
void put(TexSurface s) { o = vec4(shade(s.color, s.rough, normalize(nrm + s.normal * 0.5), vec3(0.0, 0.3, 0.95)), 1.0); }`;
  const shaders: Record<string, string> = {
    '0 taps (rays + light)': 'put(TexSurface(vec3(fract(uv(0.2)), 0.5), 0.8, vec3(0.0, 0.0, 1.0)));',
    '1 tap  colour': 'vec4 c = sampleGroundColor(0.0, uv(0.2)); put(TexSurface(c.rgb, c.a, vec3(0.0, 0.0, 1.0)));',
    '2 taps colour + normal': 'put(sampleGround(0.0, uv(0.2)));',
    '4 taps anti-tiled': 'vec2 p = uv(1.0); put(sampleGroundFree(0.0, p * 0.2, 1.0, txNoise(p * 0.05)));',
    '4 taps two layers': 'vec2 p = uv(0.2); put(txBlend(sampleGround(0.0, p), sampleGround(1.0, p * 1.03), txNoise(p * 0.7), 2.0));',
    '8 taps two layers, anti-tiled': 'vec2 p = uv(1.0); float n = txNoise(p * 0.05); put(txBlend(sampleGroundFree(0.0, p * 0.2, 1.0, n), sampleGroundFree(1.0, p * 0.21, 1.0, n), txNoise(p * 0.14), 2.0));',
    '12 taps six layers': 'vec2 p = uv(0.2); TexSurface s = sampleGround(0.0, p); for (int i = 1; i < 6; i++) s = txBlend(s, sampleGround(float(i), p * (1.0 + float(i) * 0.03)), txNoise(p * 0.7 + float(i) * 7.0), 1.0); put(s);',
  };
  const scene = new Scene(), cam = new OrthographicCamera(-1, 1, 1, -1, 0, 1), quad = new Mesh(new PlaneGeometry(2, 2)), res = { value: { x: innerWidth, y: innerHeight } }, time = { value: 0 }; quad.frustumCulled = false; scene.add(quad); const info = { value: Array.from({ length: 32 }, () => new Vector4(0.2, 1, 1, 1)) }, tex = { c: { value: sets['BC 512']!.color as Texture }, n: { value: sets['BC 512']!.normal as Texture } };
  const mats = Object.entries(shaders).map(([k, body]) => [k, new ShaderMaterial({ glslVersion: GLSL3, depthTest: false, depthWrite: false, uniforms: { tGroundC: tex.c, tGroundN: tex.n, uGroundInfo: info, uRes: res, uTime: time }, vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: `${head}\nvoid main() { ray(); ${body} }` })] as const);
  const out: Record<string, Record<string, number[]>> = {}, REPEAT = 4, wait: { q: WebGLQuery; a: number[] }[] = [], collect = async () => { for (const w of wait.splice(0)) { while (!ctx.getQueryParameter(w.q, ctx.QUERY_RESULT_AVAILABLE)) await sleep(1); w.a.push((ctx.getQueryParameter(w.q, ctx.QUERY_RESULT) as number) / 1e6 / REPEAT); ctx.deleteQuery(w.q); } };
  for (let pass = 0; pass < 14; pass++) { for (const [name, m] of mats) for (const [k, s] of Object.entries(sets)) { quad.material = m as never; tex.c.value = s.color; tex.n.value = s.normal; time.value = pass * 0.37; const x = ctx.createQuery()!; ctx.beginQuery(t.TIME_ELAPSED_EXT, x); for (let i = 0; i < REPEAT; i++) gl.render(scene, cam); ctx.endQuery(t.TIME_ELAPSED_EXT); if (pass > 1) wait.push({ q: x, a: ((out[name] ??= {})[k] ??= []) }); else ctx.deleteQuery(x); } ctx.flush(); await collect(); }
  results.ms = Object.fromEntries(Object.entries(out).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).map(([n, a]) => [n, round(median(a))]))])); results.aniso = aniso; const names = Object.keys(sets);
  say(`GPU ms, ${innerWidth} x ${innerHeight}, anisotropy ${aniso}, ${layers.length} layers\n${''.padEnd(32)}${names.map((n) => n.padStart(12)).join('')}\n` + Object.entries(results.ms as Record<string, Record<string, number>>).map(([k, v]) => k.padEnd(32) + names.map((n) => v[n]!.toFixed(2).padStart(12)).join('')).join('\n')); done();
}

/** Watches frames while f runs. */
async function watch(f: () => Promise<unknown>): Promise<{ frames: number; seconds: number; medianMs: number; worstMs: number; over20: number; over34: number }> { const dt: number[] = []; let last = await frame(), on = true; const loop = (n: number) => { dt.push(n - last); last = n; if (on) requestAnimationFrame(loop); }; requestAnimationFrame(loop); const t0 = performance.now(); await f(); on = false; const s = (performance.now() - t0) / 1000; return { frames: dt.length, seconds: round(s), medianMs: round(median(dt), 1), worstMs: round(Math.max(0, ...dt), 1), over20: dt.filter((x) => x > 20).length, over34: dt.filter((x) => x > 34).length }; }
async function stream(): Promise<void> {
  const quality = new Quality('low'), lab0 = await show({ size: undefined }), { lab, packed } = lab0, s = textures(lab.gl); useQuality(lab.gl, quality); await s.idle(); await sleep(300); results.start = { size: packed.size, bytes: mb(s.stats().bytes) }; results.quiet = await watch(() => sleep(3000));
  const change = async (texSize: 512 | 1024) => { s.timings.longest = 0; s.timings.gpu.length = s.timings.decode.length = 0; const a = s.timings.layers, r = await watch(async () => { quality.override({ texSize }); await s.idle(); }), st = s.stats(); return { ...r, layers: s.timings.layers - a, size: packed.size, bytes: mb(st.bytes), longestPumpMs: round(st.longest), gpuMsPerLayer: round(st.gpu), decodeMs: round(st.decode, 0) }; };
  results.to1024 = await change(1024); await sleep(400); results.to512 = await change(512); results.glError = lab.gl.getContext().getError(); say(JSON.stringify(results, null, 1)); done();
}
async function loss(): Promise<void> {
  const { lab, packed } = await show(), s = textures(lab.gl), ctx = lab.gl.getContext() as WebGL2RenderingContext, ext = ctx.getExtension('WEBGL_lose_context')!, grab = () => { lab.gl.render(lab.scene, lab.camera); const p = new Uint8Array(innerWidth * innerHeight * 4); ctx.readPixels(0, 0, innerWidth, innerHeight, ctx.RGBA, ctx.UNSIGNED_BYTE, p); return p; }, diff = (a: Uint8Array, b: Uint8Array) => { let e = 0; for (let i = 0; i < a.length; i++) e = Math.max(e, Math.abs(a[i]! - b[i]!)); return e; };
  const single = loadTexture(lab.gl, () => { const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d')!; x.fillStyle = '#d33'; x.fillRect(0, 0, 64, 32); return c; }, { key: 'flag' }); await s.idle(); const a = grab(), id = packed.color; ext.loseContext(); await sleep(400); results.lost = ctx.isContextLost(); ext.restoreContext(); await sleep(300); await s.idle(); await sleep(200); const b = grab();
  results.maxDifference = diff(a, b); results.sameObject = id === packed.color; results.size = packed.size; results.single = { missing: single.missing, image: single.image as unknown }; results.glError = ctx.getError(); say(`context lost: ${results.lost}, largest pixel difference afterwards: ${results.maxDifference}\n${statLine(lab.gl)}`); done();
}
/** Leaf cards receding into the distance: left without, right with coverage preservation. The numbers are the share of texels above the threshold per mip level. */
async function leaves(): Promise<void> {
  const lab = createLab({ ground: false, env: false, shadows: false, antialias: false, bg: 0xaebfce }), file = 'assets-src/textures/leaves.webp', a = loadTexture(lab.gl, file, { alpha: true, max: 1024 }), b = loadTexture(lab.gl, file, { alphaTest: 0.5, cells: [2, 2], max: 1024 }); await Promise.all([a.ready, b.ready]);
  for (const [t, x] of [[a, -1], [b, 1]] as const) for (let i = 0; i < 9; i++) { const z = -3 * 1.75 ** i, m = new Mesh(new PlaneGeometry(1.9, 1.9), new MeshStandardMaterial({ map: t, alphaTest: 0.5, side: DoubleSide, roughness: 0.8 })), k = -z; m.scale.setScalar(k * 0.115); m.position.set((x * 0.42 + (i % 3 - 1) * 0.245) * k * 0.83, (1 - Math.floor(i / 3)) * k * 0.245, z); lab.scene.add(m); }
  lab.cam(0, 0, 0, 0, 0, -1, 40); label('plain mips', 280, 6); label('coverage preserved', 900, 6); results.gl = lab.gl.getContext().getError(); await frame(); await frame(); done();
}

const modes: Record<string, () => Promise<void>> = { show: showMode, crops, psnr: psnrTable, bench, stream, loss, leaves };
(modes[mode] ?? showMode)().catch((e) => { results.error = String((e as Error)?.stack ?? e).slice(0, 2000); console.error(results.error); done(); });
export type { MapName };
