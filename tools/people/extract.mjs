// node tools/people/extract.mjs [avatars|clips] - runs extract.py on every raw file that has no dump yet, in batches of less than a minute.
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { RAW, ROOT, WORK } from './lib/io.mjs';
const walk = (d) => (existsSync(d) ? readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(d + '/' + e.name) : [d + '/' + e.name])) : []);
for (const [mode, dir, batch] of [['avatars', RAW + '/Avatars', 60], ['clips', RAW + '/Animations', 45]]) {
  if (process.argv[2] && process.argv[2] !== mode) continue;
  const out = resolve(WORK, mode); mkdirSync(out, { recursive: true });
  const todo = walk(dir).filter((f) => f.endsWith('.fbx') && !/_facial/.test(f) && !existsSync(`${out}/${f.split('/').pop().split('.')[0]}.bin`));
  console.log(mode, todo.length, 'to extract');
  for (let i = 0; i < todo.length; i += batch) {
    const r = spawnSync(process.execPath, [resolve(ROOT, 'tools/blender.mjs'), resolve(ROOT, 'tools/people/extract.py'), '--', mode, out.replaceAll('\\', '/'), ...todo.slice(i, i + batch).map((f) => f.replaceAll('\\', '/'))], { encoding: 'utf8' });
    console.log(r.stdout.split('\n').filter((l) => /frames|triangles|rror/.test(l)).join('\n')); if (r.status) { console.error(r.stderr); process.exit(1); }
  }
}
