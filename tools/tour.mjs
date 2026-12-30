// Picture tour through the real game (or any page that exposes window.__game with a world system).
//   node tools/tour.mjs --views short|city|outside|roads|sky|a,b,c --env noon|golden|dusk|night|rain|... [--q low] [--size 1280x720] [--off police,ui] [--car id] [--name x] [--settle 1500] [--page /labs/world.html]
// Writes shots/tour/<name>-<env>-<view>.jpg and the contact sheet shots/tour/<name>-<env>.jpg (3 columns, labelled). Runs under the heavy lock through tools/shot.mjs.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { ENVS, SETS, VIEWS } from './play/views.mjs';
const sharp = createRequire(import.meta.url)('sharp');
const a = {}; for (let i = 2; i < process.argv.length; i++) if (process.argv[i].startsWith('--')) { const v = process.argv[i + 1]; if (v === undefined || v.startsWith('--')) a[process.argv[i].slice(2)] = true; else { a[process.argv[i].slice(2)] = v; i++; } }
const env = ENVS[a.env || 'noon'] ?? ENVS.noon, name = a.name || 'tour', tag = `${name}-${a.env || 'noon'}`, views = SETS[a.views || 'short'] ?? String(a.views).split(',').filter((v) => VIEWS[v]);
mkdirSync('shots/tour', { recursive: true }); const q = a.q || 'low', off = a.off === undefined ? 'police,activities' : a.off;
const url = `${a.page || '/'}?skip&dev&q=${q}&hour=${env.hour}&weather=${env.weather}${off && off !== true ? `&off=${off}` : ''}${a.car ? `&car=${a.car}` : ''}${a.extra ? `&${a.extra}` : ''}`;
writeFileSync('shots/tour/_job.json', JSON.stringify({ views: views.map((v) => ({ name: v, ...VIEWS[v] })), settle: Number(a.settle || 1500) }));
const r = spawnSync('node', ['tools/shot.mjs', '--url', url, '--out', `shots/tour/${tag}.jpg`, '--size', a.size || '1280x720', '--timeout', '150000', '--hard', String(a.hard || 290000), '--script', 'tools/play/tour-page.mjs'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 });
console.log((r.stdout || '').trim().slice(-6000)); if (r.stderr) console.log(r.stderr.trim().slice(-3000));
const files = views.map((v) => [v, `shots/tour/${tag}-${v}.jpg`]).filter(([, f]) => existsSync(f)); if (files.length) {
  const cols = files.length < 5 ? 2 : 3, w = cols === 2 ? 960 : 660, h = Math.round((w * 9) / 16), rows = Math.ceil(files.length / cols);
  const tiles = await Promise.all(files.map(async ([v, f], i) => ({ input: await sharp(f).resize(w, h, { fit: 'cover' }).composite([{ input: Buffer.from(`<svg width="${w}" height="26"><rect width="${v.length * 11 + 14}" height="26" fill="#000b"/><text x="7" y="19" font-size="17" fill="#fff" font-family="Arial">${v}</text></svg>`), left: 0, top: 0 }]).toBuffer(), left: (i % cols) * w, top: Math.floor(i / cols) * h })));
  await sharp({ create: { width: w * cols, height: h * rows, channels: 3, background: '#111' } }).composite(tiles).jpeg({ quality: 86 }).toFile(`shots/tour/${tag}.jpg`); console.log('sheet', `shots/tour/${tag}.jpg`, `${w * cols}x${h * rows}`);
}
process.exit(r.status ?? 0);
