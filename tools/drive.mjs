// Automated test drive: the autopilot roams, the tool measures.   node tools/drive.mjs --seconds 40 --pos x,z,yawDeg [--env night] [--q low] [--car id] [--every 10] [--pictures] [--name x] [--size 1366x768]
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { ENVS } from './play/views.mjs';
const a = {}; for (let i = 2; i < process.argv.length; i++) if (process.argv[i].startsWith('--')) { const v = process.argv[i + 1]; if (v === undefined || v.startsWith('--')) a[process.argv[i].slice(2)] = true; else { a[process.argv[i].slice(2)] = v; i++; } }
mkdirSync('shots/play', { recursive: true }); const env = ENVS[a.env || 'noon'] ?? ENVS.noon, seconds = Number(a.seconds || 40);
writeFileSync('shots/play/_job.json', JSON.stringify({ seconds, every: Number(a.every || 10), pictures: !!a.pictures }));
const url = `/?skip&dev&auto&q=${a.q || 'low'}&hour=${env.hour}&weather=${env.weather}${a.pos ? `&pos=${a.pos}` : ''}${a.car ? `&car=${a.car}` : ''}${a.off && a.off !== true ? `&off=${a.off}` : ''}`;
const r = spawnSync('node', ['tools/shot.mjs', '--url', url, '--out', `shots/play/${a.name || 'drive'}.jpg`, '--size', a.size || '1366x768', '--timeout', '120000', '--hard', String((seconds + 150) * 1000), '--script', 'tools/play/drive-page.mjs'], { encoding: 'utf8', maxBuffer: 1 << 26 });
console.log((r.stdout || '').trim().slice(-7000)); if (r.stderr) console.log(r.stderr.trim().slice(-3000)); process.exit(r.status ?? 0);
