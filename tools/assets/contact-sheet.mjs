// node tools/assets/contact-sheet.mjs <candidates.json> <uid-prefix,uid-prefix,...> <out.jpg> [cols]
// Downloads the public preview thumbnails and tiles them into one labelled sheet.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const [,, db, list, out, colsArg] = process.argv;
const all = JSON.parse(readFileSync(db, 'utf8'));
const cols = Number(colsArg || 6), W = 320, H = 200;
const dir = 'assets-src/cars/thumbs'; mkdirSync(dir, { recursive: true });
const items = list.split(',').map((p) => all.find((x) => x.uid.startsWith(p.trim()))).filter(Boolean);
await Promise.all(items.map(async (it) => {
  const f = `${dir}/${it.uid}.jpg`; it.file = f;
  if (existsSync(f) || !it.thumb) return;
  try { const r = await fetch(it.thumb, { signal: AbortSignal.timeout(25000) }); if (r.ok) writeFileSync(f, Buffer.from(await r.arrayBuffer())); } catch (e) { console.log('thumb failed', it.uid, e.message); }
}));
const ok = items.filter((it) => existsSync(it.file));
const args = ['-y', '-loglevel', 'error']; ok.forEach((it) => args.push('-i', it.file));
const esc = (s) => s.replace(/[\\':%,\[\];]/g, ' ').slice(0, 34);
const f = ok.map((it, i) => `[${i}:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},drawbox=0:${H - 34}:${W}:34:black@0.65:fill,drawtext=fontfile='C\\:/Windows/Fonts/arial.ttf':text='${it.uid.slice(0, 8)} ${(it.faces / 1000) | 0}k':x=5:y=${H - 31}:fontsize=14:fontcolor=yellow,drawtext=fontfile='C\\:/Windows/Fonts/arial.ttf':text='${esc(it.name)}':x=5:y=${H - 16}:fontsize=13:fontcolor=white,setsar=1,format=yuv420p[v${i}]`);
const layout = ok.map((_, i) => `${(i % cols) * W}_${Math.floor(i / cols) * H}`).join('|');
const g = f.join(';') + ';' + ok.map((_, i) => `[v${i}]`).join('') + `xstack=inputs=${ok.length}:layout=${layout}:fill=black[o]`;
execFileSync('ffmpeg', [...args, '-filter_complex', g, '-map', '[o]', '-frames:v', '1', '-q:v', '3', out], { stdio: 'inherit' });
console.log('sheet', out, ok.length, 'items');
