// Scans the public Objaverse 1.0 metadata (hosted on Hugging Face) and keeps only openly-licensed vehicles.
// Usage: node tools/assets/mine-objaverse.mjs <outFile> [concurrency]
// Memory-friendly: each metadata shard is parsed on its own and dropped straight away.
import { writeFileSync, existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const out = process.argv[2];
const CONC = Number(process.argv[3] || 3);
const BASE = 'https://huggingface.co/datasets/allenai/objaverse/resolve/main/';
const shards = Array.from({ length: 160 }, (_, i) => `000-${String(i).padStart(3, '0')}`);
const partial = out + '.partial.json';
const state = existsSync(partial) ? JSON.parse(readFileSync(partial, 'utf8')) : { done: {}, items: [] };

const VEH = /\b(car|cars|coupe|coup[eé]|sedan|hatchback|roadster|supercar|hypercar|sportscar|sports car|muscle|jdm|suv|pickup|truck|van|minivan|taxi|police|bus|racecar|race car|drift|tuned|widebody|convertible|gt3|vehicle|automobile|limousine|wagon|jeep|wheel|wheels|rim|rims)\b/i;

function keep(m) {
  const cats = (m.categories || []).map((c) => c.name);
  const tags = (m.tags || []).map((t) => t.name);
  const inCat = cats.includes('cars-vehicles');
  const text = `${m.name} ${tags.join(' ')}`;
  return inCat ? VEH.test(text) : /\b(sports ?car|supercar|racecar|sedan|coupe|hatchback|jdm|automobile)\b/i.test(text);
}

function slim(uid, m, shard) {
  const thumbs = (m.thumbnails?.images || []).slice().sort((a, b) => a.width - b.width);
  const t = thumbs.find((x) => x.width >= 400) || thumbs[thumbs.length - 1];
  return {
    uid, shard, name: m.name, user: m.user?.displayName || m.user?.username, userUrl: m.user?.profileUrl,
    url: m.viewerUrl, license: m.license, views: m.viewCount, likes: m.likeCount, faces: m.faceCount, verts: m.vertexCount,
    anims: m.animationCount, glb: m.archives?.glb?.size ?? null, texMax: m.archives?.glb?.textureMaxResolution ?? null,
    cats: (m.categories || []).map((c) => c.name), tags: (m.tags || []).map((x) => x.name).slice(0, 24),
    desc: (m.description || '').slice(0, 700), thumb: t?.url || null, created: m.createdAt || m.publishedAt,
  };
}

async function one(shard) {
  if (state.done[shard]) return;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const r = await fetch(`${BASE}metadata/${shard}.json.gz`, { signal: AbortSignal.timeout(90000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const json = JSON.parse(gunzipSync(Buffer.from(await r.arrayBuffer())).toString('utf8'));
      let n = 0;
      for (const uid in json) if (keep(json[uid])) { state.items.push(slim(uid, json[uid], shard)); n++; }
      state.done[shard] = n;
      return;
    } catch (e) {
      if (attempt === 4) { console.log('FAILED', shard, e.message); return; }
      await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
  }
}

let next = 0, finished = 0;
await Promise.all(Array.from({ length: CONC }, async () => {
  while (next < shards.length) {
    const s = shards[next++];
    await one(s);
    finished++;
    if (finished % 20 === 0) { writeFileSync(partial, JSON.stringify(state)); console.log(`${finished}/160 shards, ${state.items.length} vehicles`); }
  }
}));
state.items.sort((a, b) => (b.likes || 0) - (a.likes || 0));
writeFileSync(out, JSON.stringify(state.items));
const byLic = {};
for (const it of state.items) byLic[it.license] = (byLic[it.license] || 0) + 1;
console.log('DONE', state.items.length, 'vehicles', JSON.stringify(byLic));
