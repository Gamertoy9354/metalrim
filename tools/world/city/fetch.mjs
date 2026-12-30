// Gets the open data of the city into assets-src/city (not shipped) and cuts out what the game needs.
//   node tools/world/city/fetch.mjs [--fresh]
// Map: OpenStreetMap contributors, ODbL, as the BBBike extract of San Francisco. Heights: Terrarium elevation tiles (public domain sources).
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { readPbf } from './pbf.mjs';
import { SRC, box, toLL } from './place.mjs';
const sharp = createRequire(import.meta.url)('sharp'), fresh = process.argv.includes('--fresh'), PBF = 'assets-src/city/download/SanFrancisco.osm.pbf', URL_ = 'https://download.bbbike.org/osm/bbbike/SanFrancisco/SanFrancisco.osm.pbf', UA = { 'User-Agent': 'osm-map-import/1.0' };
mkdirSync(SRC, { recursive: true }); mkdirSync('assets-src/city/download', { recursive: true });
async function map() {
  if (!existsSync(PBF)) { const r = await fetch(URL_, { headers: UA }); if (!r.ok) throw new Error('map ' + r.status); writeFileSync(PBF, Buffer.from(await r.arrayBuffer())); }
  const [s, w, n, e] = box(4150), id = [], la = [], lo = [], trees = [], signals = [], roads = [], land = [], blds = [], rels = [], want = new Map();
  const ROAD = /^(motorway|trunk|primary|secondary|tertiary|residential|unclassified|living_street|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$/, NAT = /^(coastline|water|wood|scrub|beach|sand)$/, LEI = /^(park|garden|golf_course|pitch|playground)$/, USE = /^(forest|grass|recreation_ground|cemetery|industrial|railway)$/;
  const isLand = (t) => NAT.test(t.natural) || LEI.test(t.leisure) || USE.test(t.landuse) || t.man_made === 'pier', at = (q) => { let a = 0, b = id.length - 1; while (a < b) { const m = (a + b) >> 1; if (id[m] < q) a = m + 1; else b = m; } return id[a] === q ? a : -1; }, geo = (refs) => { const o = []; for (const q of refs) { const k = at(q); if (k >= 0) o.push({ lat: la[k], lon: lo[k] }); } return o; }, inside = (g) => g.some((q) => q.lat > s && q.lat < n && q.lon > w && q.lon < e);
  readPbf(PBF, { node: (i, y, x, t) => { if (y < s - 0.02 || y > n + 0.02 || x < w - 0.02 || x > e + 0.02) return; id.push(i); la.push(y); lo.push(x); if (t?.natural === 'tree') trees.push({ type: 'node', id: i, lat: y, lon: x }); if (t?.highway === 'traffic_signals') signals.push({ type: 'node', id: i }); }, way: () => {}, relation: (i, members, tags) => { if (tags.building || tags.leisure === 'park' || tags.natural === 'water') { rels.push({ type: 'relation', id: i, tags, members }); for (const m of members) if (m.type === 'way') want.set(m.ref, null); } } });
  readPbf(PBF, { node: () => {}, relation: () => {}, way: (i, refs, tags) => { const road = ROAD.test(tags.highway), b = tags.building || tags['building:part'], l = isLand(tags); if (!road && !b && !l && !want.has(i)) return; const g = geo(refs); if (!g.length || !inside(g)) return; if (want.has(i)) want.set(i, g); if (road && tags.area !== 'yes') roads.push({ type: 'way', id: i, tags, nodes: refs.filter((q) => at(q) >= 0) }); if (l) land.push({ type: 'way', id: i, tags, nodes: refs, geometry: g }); if (b) blds.push({ type: 'way', id: i, tags, geometry: g }); } });
  for (const r of rels) { const m = r.members.filter((q) => want.get(q.ref)).map((q) => ({ role: q.role, geometry: want.get(q.ref) })); if (m.length) (r.tags.building ? blds : land).push({ type: 'relation', id: r.id, tags: r.tags, members: m }); }
  const used = new Set(roads.flatMap((q) => q.nodes)); for (const q of used) { const k = at(q); roads.push({ type: 'node', id: q, lat: la[k], lon: lo[k] }); }
  for (const [name, l] of Object.entries({ roads: [...roads, ...signals], land, trees, buildings: blds })) { writeFileSync(`${SRC}/${name}.json`, JSON.stringify({ elements: l })); console.log(name, l.length); }
}
async function height() { // 1025 x 1025 samples, 8 m apart, metres
  const Z = 15, N = 1025, n = 2 ** Z, tiles = new Map(), px = (lat, lon) => { const s = Math.sin((lat * Math.PI) / 180); return [((lon + 180) / 360) * n * 256, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n * 256]; };
  const [x0, y0] = px(...toLL(-4100, -4100)), [x1, y1] = px(...toLL(4100, 4100)), want = []; for (let y = Math.floor(y0 / 256); y <= y1 / 256; y++) for (let x = Math.floor(x0 / 256); x <= x1 / 256; x++) want.push([x, y]);
  let k = 0; await Promise.all(Array.from({ length: 8 }, async () => { while (k < want.length) { const [x, y] = want[k++]; const r = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${Z}/${x}/${y}.png`, { headers: UA }); if (!r.ok) throw new Error('tile ' + r.status); tiles.set(x + ',' + y, await sharp(Buffer.from(await r.arrayBuffer())).removeAlpha().raw().toBuffer()); } }));
  const at = (x, y) => { const t = tiles.get((x >> 8) + ',' + (y >> 8)), o = ((y & 255) * 256 + (x & 255)) * 3; return t[o] * 256 + t[o + 1] + t[o + 2] / 256 - 32768; }, H = new Float32Array(N * N); let top = 0;
  for (let j = 0, i = 0; j < N; j++) for (let q = 0; q < N; q++, i++) { const [x, y] = px(...toLL(q * 8 - 4096, j * 8 - 4096)), a = Math.floor(x), b = Math.floor(y), u = x - a, v = y - b; H[i] = (at(a, b) * (1 - u) + at(a + 1, b) * u) * (1 - v) + (at(a, b + 1) * (1 - u) + at(a + 1, b + 1) * u) * v; top = Math.max(top, H[i]); }
  writeFileSync(`${SRC}/height.f32`, Buffer.from(H.buffer)); console.log('height', want.length, 'tiles; highest', top.toFixed(0), 'm');
}
if (fresh || !existsSync(`${SRC}/height.f32`)) await height(); if (fresh || !existsSync(`${SRC}/buildings.json`)) await map();
