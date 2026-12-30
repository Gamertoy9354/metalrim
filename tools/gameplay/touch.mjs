// node tools/shot.mjs --mobile --size 844x390 --url "/?q=low&dev" --script tools/gameplay/touch.mjs --out shots/mobile.jpg
import assert from 'node:assert/strict';

export default async function ({ page, shot, sleep, log }) {
  const wait = condition => page.waitForFunction(condition, { timeout: 6000 });
  const button = async action => {
    const box = await (await page.$('[data-action="' + action + '"]')).boundingBox();
    return [box.x + box.width / 2, box.y + box.height / 2];
  };
  await sleep(800);
  await shot('title');
  await page.tap('button.primary');
  await wait('__game.mode === "drive" && !document.querySelector("#touch").hidden');
  const gas = await page.touchscreen.touchStart(...await button('throttle'));
  const left = await page.touchscreen.touchStart(...await button('left'));
  await wait('__game.player.input.steer < -0.9 && __game.player.input.throttle > 0.9');
  await shot('drive');
  await left.end();
  await wait('__game.player.input.steer === 0 && __game.player.input.throttle > 0.9');
  await gas.end();
  await wait('!__game.input.touch.active && __game.player.input.throttle === 0');
  await page.tap('[data-action="pause"]');
  await wait('__game.paused');
  await shot('pause');
  await page.tap('#menus nav button:nth-child(5)');
  await wait('__game.get("ui").screen === "settings"');
  await shot('settings');
  const bounds = await page.evaluate(() => [...document.querySelectorAll('#menus nav button')].every(b => {
    const r = b.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= innerHeight && r.width >= b.scrollWidth - 1;
  }));
  assert.ok(bounds);
  await page.tap('#menus nav button:last-child');
  await page.tap('#menus button.primary');
  await wait('!__game.paused && __game.mode === "drive"');
  log('Touch steering, throttle, release, settings and resume passed');
}
