// node tools/assets/fetch-objaverse.mjs <uid-prefix> [more...]  -> assets-src/cars/raw/<uid>/model.glb + info.json
// Downloads openly licensed models from the public Objaverse dataset on Hugging Face (each into its own folder).
import { readFileSync, writeFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
const all = JSON.parse(readFileSync('assets-src/cars/all-vehicles.json', 'utf8'));
const pref = process.argv.slice(2); let i = 0;
async function one(p) {
  const it = all.find((x) => x.uid.startsWith(p)); if (!it) { console.log('not found', p); return; }
  if (!['by', 'cc0'].includes(it.license)) { console.log('SKIP licence', it.license, it.name); return; }
  const dir = `assets-src/cars/raw/${it.uid}`; mkdirSync(dir, { recursive: true }); const f = `${dir}/model.glb`;
  if (!existsSync(f)) { const r = await fetch(`https://huggingface.co/datasets/allenai/objaverse/resolve/main/glbs/${it.shard}/${it.uid}.glb`, { signal: AbortSignal.timeout(170000) }); if (!r.ok) { console.log('HTTP', r.status, it.name); return; } writeFileSync(f, Buffer.from(await r.arrayBuffer())); }
  writeFileSync(`${dir}/info.json`, JSON.stringify({ uid: it.uid, name: it.name, author: it.user, authorUrl: it.userUrl, url: it.url, license: it.license === 'cc0' ? 'CC0-1.0' : 'CC-BY-4.0', faces: it.faces }, null, 1));
  console.log('ok', it.uid.slice(0, 8), it.name, '|', it.user, '|', (statSync(f).size / 1e6).toFixed(1) + ' MB');
}
await Promise.all(Array.from({ length: 4 }, async () => { while (i < pref.length) await one(pref[i++]); }));
