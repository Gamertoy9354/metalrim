// Use a fresh headless profile via tools/shot.mjs. Both timed finishes use real keyboard input.
import assert from 'node:assert/strict';
export default async function({page,sleep,shot,log}){
  const wait=condition=>page.waitForFunction(condition,{timeout:48000});
  const click=async name=>assert.ok(await page.evaluate(n=>{
    const b=[...document.querySelectorAll('#menus nav button')].find(el=>el.firstChild.textContent===n);b?.click();return !!b;
  },name),name);
  await sleep(950);
  await click('Settings');await click('Speed');await click('Driving assists');await shot('assists');
  await click('Brake guide');await click('Brake guide');await click('Back');await click('Back');
  await click('Events');await click('Rival pace');await shot('events');
  await page.hover('#menus nav button:nth-child(4)');await shot('circuit');
  await click('Vulcan Quarter Mile');
  const drive=async(second)=>{
    await wait('__game.get("activities").live?.phase==="countdown"');
    await page.keyboard.down('KeyW');
    await sleep(530);if(!second)await shot('grid');
    await wait('__game.get("activities").live?.time>1.2');
    if(second)await page.keyboard.down('ShiftLeft');
    await wait('__game.get("activities").checkpoint>=1');
    if(second){
      await wait('!document.querySelector("#race b").hidden');
      log(await page.$eval('#race',n=>n.innerText));
      await shot('split');await page.keyboard.up('ShiftLeft');
    }
    await wait('__game.get("ui").screen==="results"');
    await page.keyboard.up('KeyW');
    const result=await page.evaluate(()=>({best:__game.save.p.events.vulcan,run:__game.get('progress').last,details:document.querySelector('#menus article').innerText}));
    log(result);await shot(second?'record':'results');
    assert.equal(result.best.plays,second?2:1);assert.equal(result.best.splits.length,3);
    assert.ok(result.best.splits.every((v,i,a)=>i===0||v>a[i-1]));
    assert.ok(result.best.splits.at(-1)<result.best.best);
    return result;
  };
  const first=await drive(false);
  await click('Race again');
  const next=await drive(true);
  assert.equal(next.best.best,Math.min(first.run.value,next.run.value));
  assert.match(next.details,/FASTER|SLOWER|MATCHED/i);
  await click('Continue');await wait('__game.mode==="drive"');
  assert.equal(await page.evaluate(()=>__game.get('vehicles').list.length),1);
  await page.keyboard.press('Escape');await wait('__game.mode==="pause"');
  await click('Events');await click('Page');await click('Kurogane Climb');
  await wait('__game.get("activities").live?.phase==="run"');
  await wait('__game.get("activities").live.time>1');
  // Exercise a repeatable fast approach to the first hairpin, with real wheel physics from here.
  await page.evaluate(()=>{const a=__game.get('activities'),p=a.course.pose(53);__game.player.teleport(p.pos,p.yaw,35);});
  await wait('document.querySelector("#signal.brake")!==null');
  await shot('brake');await page.keyboard.up('KeyW');
  await page.keyboard.press('KeyR');await wait('__game.get("activities").penalty>=2');
  await page.keyboard.press('Escape');await wait('__game.mode==="pause"');
  await click('Leave event');await wait('__game.mode==="drive"');
  await page.keyboard.press('Escape');await wait('__game.mode==="pause"');
  await click('Driver record');await click('On the road');await shot('stats');await click('Back');
  await click('Settings');await click('Driving assists');await click('Transmission');await shot('manual');await click('Back');await click('Back');await click('Reset to road');
  await sleep(700);await page.keyboard.press('KeyE');await wait('__game.player.state.gear===2');await sleep(500);
  await page.keyboard.press('KeyQ');await wait('__game.player.state.gear===1');
  log('Manual upshift and downshift passed.');
  log('Finished twice, checked splits, brake warning, reset penalty, cleanup.');
}
