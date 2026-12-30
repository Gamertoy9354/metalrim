// node tools/assets/ground/direct.mjs <scan id> ...   - copies raw scans (one untouched tile, 1024 px) into the build folder as direct_<id>, to look at them with preview.mjs.
import { flatten, loadScan, saveMat } from './lib.mjs';
for (const id of process.argv.slice(2)) { const m = await loadScan(id, 1024); await saveMat(m, 'direct_' + id.replace('@', '_')); console.log(id); }
