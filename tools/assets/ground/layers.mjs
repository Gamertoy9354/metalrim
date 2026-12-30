// node tools/assets/ground/layers.mjs <name|all> ...    - bakes the ground materials (see RECIPES) from the downloaded scans into lossless PNGs in assets-src/ground/build.
// Run it through tools/heavy.mjs. pack.mjs turns the PNGs into the shipped WebP files and the manifest.
import { N, RECIPES } from './recipes.mjs';
import { blotch, saveMat, meanSrgb, reliefOf, stats } from './lib.mjs';
const want = process.argv.slice(2), names = want.includes('all') || !want.length ? Object.keys(RECIPES) : want;
for (const name of names) {
  const r = RECIPES[name]; if (!r) { console.log('no recipe', name); continue; }
  const t0 = performance.now(), m = await r.bake(N, N / r.metres); await saveMat(m, name); const o = stats(m.o);
  const bl = blotch(m); console.log(`${name.padEnd(16)} ${r.metres} m  mean ${meanSrgb(m).join(',')}  relief ${reliefOf(m).toFixed(3)}  blotch ${bl[0].toFixed(1)}% hue ${bl[1].toFixed(1)}%  rough ${o.mean.toFixed(2)} +-${o.sd.toFixed(3)}  ${((performance.now() - t0) / 1000).toFixed(1)} s`);
}
