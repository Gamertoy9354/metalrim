// node tools/blender.mjs <script.py> [-- args...]   - headless Blender 5.3 under the shared lock (factory settings, no add-ons).
// In the script read args with:  import sys; argv = sys.argv[sys.argv.index('--')+1:]
import { spawn } from 'node:child_process';
import { acquire, release } from './lib/lock.mjs';
const a = process.argv.slice(2), i = a.indexOf('--'), script = a[0], rest = i >= 0 ? a.slice(i + 1) : [];
await acquire('blender ' + script);
const c = spawn('D:/blender/blender.exe', ['--background', '--factory-startup', '--python-exit-code', '1', '--python', script, '--', ...rest], { stdio: ['ignore', 'pipe', 'inherit'] });
let buf = ''; const skip = /^(Fra:|Saved:|\s*$|Blender \d|Read prefs|Info: |Color management)/;
c.stdout.on('data', (d) => { buf += d; const l = buf.split(/\r?\n/); buf = l.pop(); for (const x of l) if (!skip.test(x)) console.log(x); });
c.on('exit', (code) => { if (buf) console.log(buf); release(); process.exit(code ?? 1); });
