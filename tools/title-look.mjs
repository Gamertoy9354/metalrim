// Title screen at every start point after a few seconds of driving.  node tools/shot.mjs --url "/?map=sf&q=low&dev&hour=16" --size 960x540 --out shots/title.png --script tools/title-look.mjs
export default async ({ evaluate, sleep, shot, log }) => {
  const names = JSON.parse(await evaluate(`JSON.stringify(__game.world.data.pois.filter(q=>q.kind==='spawn').map(q=>q.name))`));
  for (const [i, n] of names.entries()) {
    await evaluate(`(async()=>{const g=__game,s=g.world.data.pois.find(q=>q.kind==='spawn'&&q.name===${JSON.stringify(n)}),f=g.get('flow');await f.place(s.x,s.z,s.yaw,22,s.y);await f.autopilot(true);return 1})()`);
    let low = 99, off = 0; for (let k = 0; k < 6; k++) { await sleep(900); const [v, w, e] = JSON.parse(await evaluate(`(()=>{const s=__game.player.state,G=__game.world.ground;G.at(s.pos.x,s.pos.z,s.pos.y+1);return JSON.stringify([s.speed,s.grounded,G.surf])})()`)); low = Math.min(low, v); if (w < 3 || e > 3) off++; }
    log(n, 'slowest', low.toFixed(1), 'm/s, samples off the road', off); await shot(String(i)); } };
