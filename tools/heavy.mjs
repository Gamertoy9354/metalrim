// node tools/heavy.mjs [--label name] <command> [args...]   - runs any heavy command under the shared lock.
import { spawn } from 'node:child_process';
import { acquire, release } from './lib/lock.mjs';
const a = process.argv.slice(2); let label = 'heavy'; if (a[0] === '--label') { a.shift(); label = a.shift(); }
await acquire(label);
const c = spawn(a[0], a.slice(1), { stdio: 'inherit', shell: false });
c.on('error', (e) => { console.error(e.message); release(); process.exit(1); });
c.on('exit', (code) => { release(); process.exit(code ?? 1); });
