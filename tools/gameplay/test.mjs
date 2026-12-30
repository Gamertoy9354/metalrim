// All tests of the gameplay logic.   node tools/gameplay/test.mjs [part of a test name]
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runAll } from './lib.mjs';
const dir = dirname(fileURLToPath(import.meta.url)), t0 = performance.now();
for (const f of readdirSync(dir).filter((f) => f.endsWith('.test.mjs')).sort()) await import(pathToFileURL(join(dir, f)).href);
const r = await runAll(process.argv[2] ?? ''); for (const n of r.notes) console.log('  ' + n);
console.log(`${r.passed} passed, ${r.failed} failed, ${((performance.now() - t0) / 1000).toFixed(1)} s`); process.exit(r.failed ? 1 : 0);
