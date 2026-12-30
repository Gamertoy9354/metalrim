// node tools/shot.mjs --url "/?dev&q=low" --size 1366x768 --script tools/gameplay/free-drive.mjs --out shots/free-drive.jpg
import assert from 'node:assert/strict';

export default async function ({ page, shot, sleep, log }) {
  const expect = async condition => {
    try { await page.waitForFunction(condition, { timeout: 10000 }); }
    catch { throw new Error('Timed out waiting for ' + condition + ' in ' + await page.evaluate(() => __game.get('ui').screen)); }
  };
  const key = async (k) => { await page.keyboard.press(k); await sleep(160); };
  const screen = name => expect(`__game.get('ui').screen === '${name}'`);
  const click = async label => {
    const result = await page.evaluate(name => {
      const b = [...document.querySelectorAll('#menus button')].find(el => el.firstChild.textContent === name);
      b?.click();
      return !!b;
    }, label);
    assert.ok(result, 'Missing menu option ' + label);
  };
  await screen('title');
  await sleep(850);
  await shot('title');
  await click('Credits');
  await screen('credits');
  await shot('credits');
  await key('Escape');
  await screen('title');
  const profile = () => page.evaluate(() => JSON.stringify([__game.save.p.cash, __game.save.p.current, __game.save.p.owned]));
  const before = await profile();
  await key('ArrowDown');
  await key('Enter');
  await screen('starter');
  await shot('cars');
  for (const name of ['Senko RS-VII', 'Nyx Goblin V12', 'Kaido Sylph S14']) {
    await click(name);
    await screen('title');
    await sleep(220);
    assert.equal(await page.evaluate(() => __game.player.spec.name), name);
    await shot(await page.evaluate(() => __game.player.spec.id));
    if (name !== 'Kaido Sylph S14') await click('Choose car');
  }
  assert.equal(await profile(), before, 'loaners cannot change cash or ownership');
  await key('Enter');
  await screen('none');
  await expect('__game.mode === "drive" && !__game.input.override');
  await sleep(800);
  // Use a known road and speed, independent of traffic and the random title spawn.
  await page.evaluate(() => {
    const g = __game, p = g.world.data.pois.find(q => q.name === 'Iron Bay Bridge');
    const spot = g.world.roads.safeSpot(p.x, p.z, p.yaw, p.y);
    return g.get('flow').warp(spot.x, spot.z, spot.yaw);
  });
  const sample = await page.evaluate(() => {
    const g = __game, car = g.player, s = car.state, h = {};
    car.teleport(s.pos.clone(), s.yaw, 30);
    g.get('traffic')?.clear(s.pos.x, s.pos.z, 100);
    if (g.world.roads.nearest(s.pos.x,s.pos.z,16,h,s.pos.y)) {
      const edge = g.world.data.edges[h.edge];
      return { time: g.time, onRoad: h.onRoad, n: edge.n, len: edge.pts.length };
    }
    throw new Error('Spawn is off the road');
  });
  assert.ok(sample.onRoad && sample.n * 3 === sample.len);
  await page.keyboard.down('KeyW');
  await expect(`__game.time > ${sample.time + 0.5} && __game.player.input.throttle > 0.9 && Number(document.querySelector('#speed').textContent) > 70`);
  await shot('drive');
  await page.evaluate(() => new Promise(resolve => {
    const start = performance.now();
    let frames = 0;
    function frame(now) {
      frames++;
      if (now - start < 2500) requestAnimationFrame(frame);
      else resolve({ fps: Math.round(frames * 1000 / (now - start)), gpu: window.__gpu });
    }
    requestAnimationFrame(frame);
  })).then(result => log('Driving sample', result));
  await page.keyboard.up('KeyW');
  await key('Escape');
  await screen('pause');
  const time = await page.evaluate(() => __game.time);
  await shot('pause');
  await click('Settings');
  await click('Speed');
  await key('Escape');
  await screen('pause');
  assert.equal(await page.evaluate(() => __game.time), time);
  await key('Escape');
  await screen('none');
  await expect('document.querySelector("#units").textContent === "MPH"');
  await key('KeyM');
  await screen('map');
  await shot('map');
  await key('KeyM');
  await screen('none');
  await key('KeyF');
  await screen('photo');
  await key('Escape');
  await screen('none');
  await key('Escape');
  await screen('pause');
  await click('Controls');
  await shot('controls');
  await click('Back');
  await click('Back to title');
  await screen('title');
  log('Free drive passed', sample, await page.evaluate(() => ({ cars: __game.get('vehicles').list.length, roads: __game.world.data.edges.length })));
}
