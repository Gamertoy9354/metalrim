// node tools/assets/ground/index.mjs   - builds a compact search index of the two CC0 libraries we use (ambientCG, Poly Haven).
// Output: assets-src/ground/index/acg.json  [{id,name,cat,method,cm,tags,thumb,dl}]   and   ph.json  [{id,name,mm,cats,tags,thumb,dl}]
import { mkdirSync, writeFileSync } from 'node:fs';
const DIR = 'assets-src/ground/index'; mkdirSync(DIR, { recursive: true });
const UA = { 'User-Agent': 'asset-fetch/1.0' };
const get = async (u) => { for (let i = 0; ; i++) { try { const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(50000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.json(); } catch (e) { if (i > 3) throw e; await new Promise((r) => setTimeout(r, 1500 * (i + 1))); } } };
const seen = new Map();
for (const type of ['Material', 'Decal', 'Atlas']) {
  for (let off = 0; ; off += 100) {
    const j = await get(`https://ambientcg.com/api/v2/full_json?type=${type}&sort=Alphabet&limit=100&offset=${off}&include=displayData,imageData,dimensionsData,tagData,statisticsData`);
    for (const a of j.foundAssets) seen.set(a.assetId, { id: a.assetId, name: a.displayName, type, cat: a.displayCategory, method: a.creationMethod, cm: [a.dimensionX, a.dimensionY], tags: a.tags, dl: a.downloadCount, thumb: a.previewImage?.['256-JPG-FFFFFF'] || a.previewImage?.['256-PNG'] || Object.values(a.previewImage || {})[0] });
    console.log(type, off, j.foundAssets.length, 'of', j.numberOfResults);
    if (off + 100 >= j.numberOfResults || !j.foundAssets.length) break;
  }
}
writeFileSync(`${DIR}/acg.json`, JSON.stringify([...seen.values()]));
const ph = await get('https://api.polyhaven.com/assets?t=textures');
writeFileSync(`${DIR}/ph.json`, JSON.stringify(Object.entries(ph).map(([id, a]) => ({ id, name: a.name, mm: a.dimensions, cats: a.categories, tags: a.tags, author: Object.keys(a.authors || {}).join(', '), dl: a.download_count, thumb: a.thumbnail_url }))));
console.log('ambientCG', seen.size, 'Poly Haven', Object.keys(ph).length);
