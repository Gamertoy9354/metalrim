// node tools/assets/ground/rawsheet.mjs <out.jpg> <cell px> <cols> <metres shown, 0 = one tile> <id,id,...>   - flat view of downloaded colour maps at equal real-world scale.
import { existsSync, readFileSync } from 'node:fs';
import sharp from 'sharp';
sharp.concurrency(2); sharp.cache(false);
const [, , out, cellArg, colsArg, mArg, list] = process.argv; const S = Number(cellArg), C = Number(colsArg), M = Number(mArg), ids = list.split(',').filter(Boolean), L = 18, comp = [];
for (let i = 0; i < ids.length; i++) {
  const id = ids[i], dir = `assets-src/ground/raw/${id}`, f = [`${dir}/color.jpg`, `${dir}/color.png`].find(existsSync); if (!f) { console.log('missing', id); continue; }
  const info = JSON.parse(readFileSync(`${dir}/info.json`, 'utf8')), size = info.metres || 2, x = (i % C) * S, y = Math.floor(i / C) * (S + L);
  const st = await sharp(f).removeAlpha().stats(), mean = st.channels.slice(0, 3).map((c) => Math.round(c.mean)).join(',');
  let img;
  if (!M) img = await sharp(f).removeAlpha().resize(S - 2, S - 2, { fit: 'fill' }).png().toBuffer();
  else { const t = Math.max(8, Math.round((S * size) / M)), one = await sharp(f).removeAlpha().resize(t, t, { fit: 'fill' }).png().toBuffer(), n = Math.ceil(S / t); const tiles = []; for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) tiles.push({ input: one, left: a * t, top: b * t }); const big = await sharp({ create: { width: n * t, height: n * t, channels: 3, background: '#000' } }).composite(tiles).png().toBuffer(); img = await sharp(big).extract({ left: 0, top: 0, width: S - 2, height: S - 2 }).png().toBuffer(); }
  comp.push({ input: img, left: x, top: y }, { input: Buffer.from(`<svg width="${S}" height="${L}"><rect width="100%" height="100%" fill="#111"/><text x="3" y="13" font-family="Arial" font-size="11" fill="#ffd84a">${id.slice(0, 26)} ${info.metres ? info.metres.toFixed(1) + 'm' : '?m'} ${mean}</text></svg>`), left: x, top: y + S - 2 });
}
await sharp({ create: { width: C * S, height: Math.ceil(ids.length / C) * (S + L), channels: 3, background: '#111' } }).composite(comp).jpeg({ quality: 88 }).toFile(out); console.log(out);
