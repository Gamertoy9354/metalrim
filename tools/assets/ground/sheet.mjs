// node tools/assets/ground/sheet.mjs <out.jpg> <cell px> <cols> <id,id,...  |  acg:Category  |  ph:word>   - labelled contact sheet of library previews.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import sharp from 'sharp';
sharp.concurrency(2); sharp.cache(false);
const [, , out, cellArg, colsArg, spec] = process.argv; const S = Number(cellArg), C = Number(colsArg);
const acg = JSON.parse(readFileSync('assets-src/ground/index/acg.json', 'utf8')), ph = JSON.parse(readFileSync('assets-src/ground/index/ph.json', 'utf8'));
let items = [];
for (const s of spec.split(',')) {
  if (s.startsWith('acg:')) { const [, c, from, to] = s.split(':'); items.push(...acg.filter((a) => a.cat === c || a.type === c).slice(Number(from || 0), Number(to || 999)).map((a) => ({ ...a, lib: 'acg' }))); }
  else if (s.startsWith('ph:')) { const [, w, from, to] = s.split(':'); const re = new RegExp(w, 'i'); items.push(...ph.filter((a) => re.test(a.id + ' ' + a.tags.join(' ') + ' ' + a.cats.join(' '))).slice(Number(from || 0), Number(to || 999)).map((a) => ({ ...a, lib: 'ph' }))); }
  else { const a = acg.find((x) => x.id === s) || ph.find((x) => x.id === s); if (a) items.push({ ...a, lib: a.mm ? 'ph' : 'acg' }); else console.log('unknown', s); }
}
const dir = 'assets-src/ground/thumbs'; mkdirSync(dir, { recursive: true });
let k = 0;
await Promise.all(Array.from({ length: 6 }, async () => { while (k < items.length) { const it = items[k++]; it.file = `${dir}/${it.id}.img`; if (existsSync(it.file) || !it.thumb) continue; try { const r = await fetch(it.thumb, { headers: { 'User-Agent': 'asset-fetch/1.0' }, signal: AbortSignal.timeout(20000) }); if (r.ok) writeFileSync(it.file, Buffer.from(await r.arrayBuffer())); } catch (e) { console.log('thumb failed', it.id, e.message); } } }));
const L = 26, rows = Math.ceil(items.length / C), comp = [];
for (let i = 0; i < items.length; i++) {
  const it = items[i], x = (i % C) * S, y = Math.floor(i / C) * (S + L); if (!existsSync(it.file)) continue;
  try { comp.push({ input: await sharp(it.file).resize(S - 2, S - 2, { fit: 'cover' }).flatten({ background: '#333' }).toBuffer(), left: x, top: y }); } catch { console.log('bad thumb', it.id); continue; }
  const dim = it.mm ? `${(it.mm[0] / 1000).toFixed(1)}m` : it.cm?.[0] ? `${(it.cm[0] / 100).toFixed(1)}m` : ''; const m = (it.method || '').replace('PBR', '').slice(0, 7);
  comp.push({ input: Buffer.from(`<svg width="${S}" height="${L}"><rect width="100%" height="100%" fill="#111"/><text x="3" y="12" font-family="Arial" font-size="11" fill="#ffd84a">${it.id.slice(0, Math.floor(S / 6))}</text><text x="3" y="23" font-family="Arial" font-size="10" fill="#ccc">${dim} ${m} ${Math.round(it.dl / 1000)}k</text></svg>`), left: x, top: y + S - 2 });
}
await sharp({ create: { width: C * S, height: rows * (S + L), channels: 3, background: '#111' } }).composite(comp).jpeg({ quality: 84 }).toFile(out);
console.log(out, items.length, 'items', C * S, 'x', rows * (S + L));
