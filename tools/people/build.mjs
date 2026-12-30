// node tools/people/build.mjs [meshes|clips|pack|all] [regexp] - rebuilds public/assets/people from assets-src/people. Heavy steps run in short portions under the shared lock.
import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { PEOPLE } from './cast.mjs';
import { ROOT, WORK } from './lib/io.mjs';

const [what = 'all', filter = '.'] = process.argv.slice(2), run = (label, args) => { const r = spawnSync(process.execPath, ['tools/heavy.mjs', '--label', label, process.execPath, ...args], { cwd: ROOT, stdio: 'inherit' }); if (r.status) { console.error(`${args.join(' ')} failed`); process.exitCode = 1; } };
if (what === 'meshes' || what === 'missing' || what === 'all') { const list = PEOPLE.filter((p) => new RegExp(filter).test(p.id) && !(what === 'missing' && existsSync(`${WORK}/people/${p.id}.json`) && statSync(`${WORK}/people/${p.id}.json`).size)); for (let i = 0; i < list.length; i += 2) run('people-meshes', ['tools/people/build-meshes.mjs', `^(${list.slice(i, i + 2).map((p) => p.id).join('|')})$`]); }
if (what === 'clips' || what === 'all') run('people-clips', ['tools/people/build-clips.mjs']);
if (what === 'pack' || what === 'all') run('people-pack', ['tools/people/pack.mjs']);
