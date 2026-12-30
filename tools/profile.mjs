// CPU profile of the running game: self time per function over 6 s.  node tools/shot.mjs --url "/?q=low&dev&skip" --out shots/p.png --script tools/profile.mjs
export default async ({ page, evaluate, sleep, log }) => {
  await sleep(4000); const c = await page.createCDPSession(); await c.send('Profiler.enable'); await c.send('Profiler.setSamplingInterval', { interval: 500 }); await c.send('Profiler.start');
  const r = await evaluate(`(async()=>{const t=[];let o=performance.now(),e=o+6000;await new Promise(d=>{const f=()=>{const n=performance.now();t.push(n-o);o=n;n<e?requestAnimationFrame(f):d()};requestAnimationFrame(f)});t.sort((a,b)=>a-b);return {fps:+(1000/(t.reduce((a,b)=>a+b)/t.length)).toFixed(1),p50:+t[t.length>>1].toFixed(1),p95:+t[Math.floor(t.length*.95)].toFixed(1),frames:t.length}})()`);
  const { profile } = await c.send('Profiler.stop'), dt = profile.timeDeltas, self = new Map(), byId = new Map(profile.nodes.map((n) => [n.id, n])); profile.samples.forEach((s, i) => { const f = byId.get(s).callFrame, k = `${f.functionName || '(anon)'} ${f.url.split('/').slice(-2).join('/').split('?')[0]}:${f.lineNumber + 1}`; self.set(k, (self.get(k) ?? 0) + dt[i]); });
  log('PROFILE', JSON.stringify(r)); for (const [k, v] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 22)) log(`  ${(v / 1000 / r.frames).toFixed(2)} ms/frame  ${k}`);
};
