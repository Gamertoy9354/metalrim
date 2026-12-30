import assert from 'node:assert/strict';
export default async function({page,shot,sleep,log}){
  const wait = condition=>page.waitForFunction(condition,{timeout:34000});
  const click=async label=>{assert.ok(await page.evaluate(text=>{
    const b=[...document.querySelectorAll('#menus nav button')].find(b=>b.firstChild.textContent===text);b?.click();return !!b;
  },label),label);};
  const stats=()=>page.evaluate(()=>{const g=__game,a=g.get('activities');return {mode:g.mode,phase:a.live?.phase,progress:a.along,gate:a.gate,speed:g.player.state.speed,opp:a.racers.map(r=>r.along),credits:g.save.p.cash,place:a.live?.place};});
  await sleep(750);
  await shot('title');
  await click('Settings');await click('Audio');await shot('mixer');await click('Back');await click('Back');
  await click('Events');await shot('events');
  await click('Vulcan Quarter Mile');
  await wait('__game.get("activities").live?.phase==="countdown"');
  await sleep(700);await shot('grid');
  await page.keyboard.down('KeyW');
  await wait('__game.get("activities").live?.time>4');
  await shot('race');log(await stats());
  try{await wait('__game.get("ui").screen==="results"');}catch{log(await stats());await shot('error');throw Error('Failed to finish drag');}
  await page.keyboard.up('KeyW');
  await shot('results');log(await stats());
  assert.ok(await page.evaluate(()=>__game.save.p.events.vulcan.best>0 && __game.get('progress').last.cash>0));
  await click('Race again');
  await wait('__game.get("activities").live?.phase==="countdown"');
  await sleep(700);await page.keyboard.press('Escape');await wait('__game.mode==="pause"');await click('Leave event');
  assert.equal((await stats()).mode,'drive');
  assert.equal((await stats()).opp.length,0);
}
