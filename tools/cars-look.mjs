// Every car on the title screen, one contact sheet:  node tools/shot.mjs --url "/?map=sf&q=low&dev&hour=16" --out shots/cars/g.png --size 960x540 --script tools/cars-look.mjs
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const sharp = createRequire(import.meta.url)('sharp'), ids = JSON.parse(readFileSync('src/vehicles/models.ts', 'utf8').match(/= (\[.*\])/)[1]);
export default async ({ evaluate, sleep, shot, log }) => {
  const done = [];
  for (const id of ids) { try { log(id, await evaluate(`(async()=>{const u=__game.get('ui');await u.choose('${id}');const p=__game.player;return p.spec.id+' y '+p.state.pos.y.toFixed(2)})()`)); await sleep(900); await shot(id); done.push(id); } catch (e) { log(id, 'FAILED', String(e).slice(0, 200)); } }
  const W = 480, H = 330, tiles = await Promise.all(done.map(async (id, i) => ({ input: await sharp(`shots/cars/g-${id}.png`).extract({ left: 340, top: 130, width: 600, height: 410 }).resize(W, H, { fit: 'cover' }).toBuffer(), left: W * (i % 4), top: H * (i >> 2) })));
  await sharp({ create: { width: W * 4, height: H * Math.ceil(done.length / 4), channels: 3, background: '#000' } }).composite(tiles).jpeg({ quality: 88 }).toFile('shots/cars/game-sheet.jpg');
};
