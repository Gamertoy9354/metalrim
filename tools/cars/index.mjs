// Writes src/vehicles/models.ts: ids of the processed models in public/assets/cars.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
const ids = readdirSync('public/assets/cars').filter((f) => f.endsWith('.glb')).map((f) => f.slice(0, -4)).filter((id) => !id.includes('.') && !id.startsWith('_') && !id.startsWith('traffic')).sort();
const credits = ids.map(id => {
  const { source } = JSON.parse(readFileSync(`public/assets/cars/${id}.json`, 'utf8'));
  return { ...source, used_for: id };
});
mkdirSync('docs/credits', { recursive: true });
writeFileSync('docs/credits/cars.json', JSON.stringify(credits, null, 2) + '\n');
writeFileSync('src/vehicles/models.ts', `// Written by tools/cars/index.mjs.\nexport const MODELS: readonly string[] = ${JSON.stringify(ids)};\n`); console.log(ids.length, ids.join(' '));
