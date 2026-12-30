// Downloads single files of the Microsoft Rocketbox avatar library (MIT licence) into assets-src/people/raw/.
//
//   node tools/people/fetch.mjs tree                      file lists of the repository (two requests to the GitHub API)
//   node tools/people/fetch.mjs previews [regexp]         the preview pictures of the avatars
//   node tools/people/fetch.mjs avatars  <name> [...]     <name>.fbx + colour textures, stored as PNG with at most 1024 px
//   node tools/people/fetch.mjs clips    <name> [...]     animation files, e.g. m_walk_neutral_01
//   node tools/people/fetch.mjs all                       everything the build needs (tools/people/cast.mjs)
//
// Files that are already there are skipped. Nothing that is downloaded is ever executed.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..'), SRC = resolve(ROOT, 'assets-src/people'), RAW = resolve(SRC, 'raw');
const BASE = 'https://raw.githubusercontent.com/microsoft/Microsoft-Rocketbox/master/Assets/', API = 'https://api.github.com/repos/microsoft/Microsoft-Rocketbox/';
const [mode, ...names] = process.argv.slice(2);
mkdirSync(RAW, { recursive: true });
const headers = { 'User-Agent': 'asset-tool' };

async function get(url) {
  for (let attempt = 1; ; attempt++) {
    try { const r = await fetch(url, { headers, signal: AbortSignal.timeout(150000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return Buffer.from(await r.arrayBuffer()); }
    catch (e) { if (attempt >= 3 || /HTTP 4/.test(e.message)) throw new Error(`${url}: ${e.message}`); }
  }
}
const save = (file, data) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file + '.part', data); renameSync(file + '.part', file); };
const tree = (which) => JSON.parse(readFileSync(resolve(SRC, `tree-${which}.json`), 'utf8')).tree.filter((t) => t.type === 'blob');

/** Truevision TGA, uncompressed or run-length encoded, 8 / 24 / 32 bit -> raw RGB(A), top row first. */
export function decodeTga(b) {
  const idLen = b[0], type = b[2], w = b.readUInt16LE(12), h = b.readUInt16LE(14), bpp = b[16], topDown = !!(b[17] & 32), n = bpp >> 3;
  if (![2, 3, 10, 11].includes(type) || b[1]) throw new Error(`TGA type ${type} is not supported`);
  const px = Buffer.alloc(w * h * n); let p = 18 + idLen;
  if (type < 8) b.copy(px, 0, p, p + px.length);
  else for (let o = 0; o < px.length;) { const c = b[p++], k = (c & 127) + 1; if (c & 128) { for (let i = 0; i < k; i++, o += n) b.copy(px, o, p, p + n); p += n; } else { b.copy(px, o, p, p + k * n); p += k * n; o += k * n; } }
  const out = Buffer.alloc(px.length), row = w * n;
  for (let y = 0; y < h; y++) {
    const s = (topDown ? y : h - 1 - y) * row, d = y * row;
    if (n === 1) px.copy(out, d, s, s + row);
    else for (let x = 0; x < row; x += n) { out[d + x] = px[s + x + 2]; out[d + x + 1] = px[s + x + 1]; out[d + x + 2] = px[s + x]; if (n === 4) out[d + x + 3] = px[s + x + 3]; }
  }
  return { data: out, width: w, height: h, channels: n };
}

async function pool(jobs, width = 5) {
  let i = 0, done = 0, bytes = 0; const t0 = Date.now(), failed = [];
  await Promise.all(Array.from({ length: width }, async () => { while (i < jobs.length) { const j = jobs[i++]; try { const got = await j.run(); bytes += got; done++; } catch (e) { failed.push(j.name); console.log('FAILED', j.name, e.message); } } }));
  console.log(`${done}/${jobs.length} files, ${(bytes / 1e6).toFixed(1)} MB in ${((Date.now() - t0) / 1000).toFixed(1)} s`); if (failed.length) process.exitCode = 1;
}
const plain = (repoPath) => ({ name: repoPath, run: async () => { const f = resolve(RAW, repoPath); if (existsSync(f)) return 0; const d = await get(BASE + repoPath.split('/').map(encodeURIComponent).join('/')); save(f, d); return d.length; } });
const texture = (repoPath) => ({ name: repoPath, run: async () => {
  const f = resolve(RAW, repoPath.replace(/\.tga$/i, '.png')); if (existsSync(f)) return 0;
  const d = await get(BASE + repoPath.split('/').map(encodeURIComponent).join('/')), t = decodeTga(d);
  const png = await sharp(t.data, { raw: { width: t.width, height: t.height, channels: t.channels } }).resize({ width: Math.min(1024, t.width), height: Math.min(1024, t.height), kernel: 'lanczos3', fit: 'fill' }).png().toBuffer();
  save(f, png); return d.length;
} });

const avatarFiles = (list) => { const t = tree('avatars'); return list.flatMap((n) => {
  const mine = t.filter((x) => x.path.split('/')[1] === n && !/^Children/.test(x.path)); if (!mine.length) { console.log('unknown avatar', n); return []; }
  const dir = mine[0].path.split('/')[0]; const own = mine.filter((x) => x.path.startsWith(dir + '/'));
  return [...own.filter((x) => x.path.endsWith(`/${n}.fbx`)).map((x) => plain('Avatars/' + x.path)), ...own.filter((x) => /_color(_a)?\.tga$/i.test(x.path)).map((x) => texture('Avatars/' + x.path))];
}); };
const clipFiles = (list) => { const t = tree('animations'); return list.flatMap((n) => { const f = t.find((x) => x.path.endsWith(`/${n}.max.fbx`)); if (!f) { console.log('unknown clip', n); return []; } return [plain('Animations/' + f.path)]; }); };

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (mode === 'tree') { const top = JSON.parse(await get(API + 'contents/Assets')); for (const which of ['Animations', 'Avatars']) { const sha = top.find((x) => x.name === which).sha; save(resolve(SRC, `tree-${which.toLowerCase()}.json`), await get(API + `git/trees/${sha}?recursive=1`)); } console.log('file lists saved'); }
  else if (mode === 'previews') { const re = new RegExp(names[0] ?? '.'); await pool(tree('avatars').filter((x) => x.path.endsWith('.png') && !/^Children/.test(x.path) && re.test(x.path)).map((x) => plain('Avatars/' + x.path))); }
  else if (mode === 'avatars') await pool(avatarFiles(names), 4);
  else if (mode === 'clips') await pool(clipFiles(names));
  else if (mode === 'all') { const c = await import('./cast.mjs'); await pool([...avatarFiles(c.avatarNames()), ...clipFiles(c.clipNames())], 4); }
  else console.log('usage: see the head of this file');
}
