import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const address = 'http://127.0.0.1:5181/';
const open = !process.argv.includes('--no-open');

async function running() {
  try {
    const res = await fetch(address, { signal: AbortSignal.timeout(1800), redirect: 'error' });
    if (res.ok && (await res.text()).includes('<title>METALRIM</title>')) return true;
    throw new Error('Another app is using port 5181. Close it and try again.');
  } catch (err) {
    if (err.cause?.code === 'ECONNREFUSED') return false;
    throw err;
  }
}

async function play() {
  if (await running()) {
    console.log('MetalRim is already running at ' + address);
    if (open) execFileSync('cmd.exe', ['/d', '/c', 'start', address]);
    return;
  }
  const { build, preview } = await import('vite');
  if (!existsSync('dist/index.html')) {
    console.log('Preparing the game for first launch...');
    await build();
  }
  const server = await preview({ preview: { host: '127.0.0.1', port: 5181, strictPort: true, open } });
  console.log('\nPlay MetalRim at ' + address);
  console.log('Keep this window open while playing. Close it to stop the server.\n');
  server.bindCLIShortcuts({ print: true });
}

play().catch(err => {
  console.error(err.message);
  process.exitCode = 1;
});
