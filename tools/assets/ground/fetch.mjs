// node tools/assets/ground/fetch.mjs [--res 1k|2k] [--color] id id id ...     - downloads CC0 materials as data into assets-src/ground/raw/<id>/
// Ids starting with a capital letter are ambientCG assets (zip), lower-case ids are Poly Haven textures (single files).
// Result: color.jpg, normal.jpg (OpenGL), rough.jpg, ao.jpg, height.jpg (whatever exists) + info.json (title, author, licence, size in metres).
// --color only fetches the colour map of Poly Haven textures (quick evaluation). Existing files are kept. Nothing that is downloaded is ever executed.
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
const argv = process.argv.slice(2); let res = '1k', colorOnly = false; const ids = [];
for (let i = 0; i < argv.length; i++) { if (argv[i] === '--res') res = argv[++i]; else if (argv[i] === '--color') colorOnly = true; else ids.push(...argv[i].split(',').filter(Boolean)); }
const UA = { 'User-Agent': 'asset-fetch/1.0' }, RAW = 'assets-src/ground/raw';
const get = async (u, json) => { for (let i = 0; ; i++) { try { const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(50000) }); if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + u); return json ? await r.json() : Buffer.from(await r.arrayBuffer()); } catch (e) { if (i > 2) throw e; await new Promise((z) => setTimeout(z, 1200 * (i + 1))); } } };
/** Minimal zip reader: central directory, stored or deflated entries only. */
export function unzip(b) {
  let e = b.length - 22; while (e >= 0 && b.readUInt32LE(e) !== 0x06054b50) e--; if (e < 0) throw new Error('not a zip');
  const n = b.readUInt16LE(e + 10); let p = b.readUInt32LE(e + 16); const out = {};
  for (let i = 0; i < n; i++) {
    const m = b.readUInt16LE(p + 10), cs = b.readUInt32LE(p + 20), nl = b.readUInt16LE(p + 28), xl = b.readUInt16LE(p + 30), cl = b.readUInt16LE(p + 32), lo = b.readUInt32LE(p + 42), name = b.toString('utf8', p + 46, p + 46 + nl);
    const s = lo + 30 + b.readUInt16LE(lo + 26) + b.readUInt16LE(lo + 28), raw = b.subarray(s, s + cs); if (!name.endsWith('/')) out[name] = m === 8 ? inflateRawSync(raw) : raw; p += 46 + nl + xl + cl;
  }
  return out;
}
const acg = JSON.parse(readFileSync('assets-src/ground/index/acg.json', 'utf8')), ph = JSON.parse(readFileSync('assets-src/ground/index/ph.json', 'utf8'));
let k = 0, bytes = 0;
await Promise.all(Array.from({ length: 4 }, async () => {
  while (k < ids.length) {
    const id = ids[k++], dir = `${RAW}/${id}${res === "1k" ? "" : "@" + res}`; mkdirSync(dir, { recursive: true });
    const put = (n, b) => { bytes += b.length; writeFileSync(`${dir}/${n}`, b); };
    try {
      if (/^[A-Z]/.test(id)) {
        const a = acg.find((x) => x.id === id); if (!a) throw new Error('unknown id');
        if (!existsSync(`${dir}/color.jpg`) && !existsSync(`${dir}/color.png`)) {
          const png = a.type !== 'Material'; const z = unzip(await get(`https://ambientcg.com/get?file=${id}_${res.toUpperCase()}-${png ? 'PNG' : 'JPG'}.zip`));
          const map = { Color: 'color', NormalGL: 'normal', Roughness: 'rough', AmbientOcclusion: 'ao', Displacement: 'height', Opacity: 'opacity', Metalness: 'metal' };
          for (const f in z) { const m = /_([A-Za-z]+)\.(jpg|png)$/.exec(f); if (m && map[m[1]]) put(`${map[m[1]]}.${m[2]}`, z[f]); }
        }
        writeFileSync(`${dir}/info.json`, JSON.stringify({ id, title: a.name, author: 'ambientCG (Lennart Demes)', url: `https://ambientcg.com/a/${id}`, license: 'CC0-1.0', metres: a.cm[0] ? a.cm[0] / 100 : null, method: a.method }));
      } else {
        const a = ph.find((x) => x.id === id); if (!a) throw new Error('unknown id');
        const f = await get(`https://api.polyhaven.com/files/${id}`, true);
        const want = colorOnly ? { color: ['Diffuse'] } : { color: ['Diffuse', 'col_01', 'Color', 'coll1'], normal: ['nor_gl'], rough: ['Rough'], ao: ['AO'], height: ['Displacement'] };
        for (const n in want) { if (existsSync(`${dir}/${n}.jpg`)) continue; const m = want[n].map((q) => f[q]).find(Boolean); const u = m?.[res]?.jpg?.url || m?.['1k']?.jpg?.url; if (u) put(`${n}.jpg`, await get(u)); else console.log('  no', n, 'for', id, Object.keys(f).join()); }
        writeFileSync(`${dir}/info.json`, JSON.stringify({ id, title: a.name, author: a.author, url: `https://polyhaven.com/a/${id}`, license: 'CC0-1.0', metres: a.mm ? a.mm[0] / 1000 : null }));
      }
      console.log('ok', id);
    } catch (e) { console.log('FAILED', id, e.message); }
  }
}));
console.log((bytes / 1e6).toFixed(1), 'MB downloaded');
