import assert from 'node:assert/strict';
export default async function({page,shot,log,sleep}){
  const click=async name=>assert.ok(await page.evaluate(n=>{
    const b=[...document.querySelectorAll('#menus nav button')].find(el=>el.firstChild.textContent===n);b?.click();return !!b;
  },name),name);
  const wait=condition=>page.waitForFunction(condition,{timeout:15000});
  await sleep(1050);
  await page.keyboard.press('KeyM');await wait('__game.get("ui").screen==="map"');
  await shot('overview');
  await click('Show');await click('Destination');
  const stats=()=>page.evaluate(()=>{
    const g=__game,gps=g.get('gps'),fx=g.get('fx');
    return {target:gps.target?.label,length:gps.remaining,turns:gps.turns.length,points:gps.route?.cum.length,marks:fx.marks.cursor,particles:fx.cloud.geometry.drawRange.count,rain:fx.rain.geometry.drawRange.count,crash:g.get('crash').active};
  });
  log(await stats());assert.ok((await stats()).points>1);
  await click('Find me');await shot('close');
  const canvas=await page.$('#menus.map canvas'),rect=await canvas.boundingBox();
  const x=rect.x+rect.width*.55,y=rect.y+rect.height*.5;
  await page.mouse.move(x,y);await page.mouse.wheel({deltaY:-120});await sleep(250);
  assert.equal(await page.evaluate(()=>__game.get('ui').hud.map.zoom),8);
  await page.mouse.down();await page.mouse.move(x+75,y-42,{steps:5});await page.mouse.up();
  await page.mouse.click(x,y);await sleep(200);await shot('waypoint');
  await click('Resume');await sleep(550);await shot('route');log(await stats());
  await page.keyboard.down('KeyW');await sleep(1600);await page.keyboard.down('ShiftLeft');await sleep(580);
  await shot('boost');await page.keyboard.up('ShiftLeft');await page.keyboard.up('KeyW');
  await page.keyboard.down('Space');await sleep(520);log(await stats());await shot('skid');await page.keyboard.up('Space');
  const impact=()=>page.evaluate(()=>{
    const g=__game,s=g.player.state;
    const normal=s.fwd.clone().negate(),point=s.pos.clone().addScaledVector(s.left,.84);point.y+=.45;
    g.events.emit('impact',{id:g.player.id,info:{against:'barrier',dv:18,point,normal,local:normal,localDir:normal,impulse:22000,speed:19,slide:4,otherId:-1}});
    return g.get('crash').active;
  });
  await sleep(2200);
  assert.ok(await impact());await sleep(240);log(await stats());await shot('impact');
  await page.keyboard.press('Space');await wait('!__game.get("crash").active');
  await page.evaluate(()=>__game.settings.set('crashCam',false));await sleep(2000);
  assert.ok(!await impact());await shot('after');
  await page.keyboard.press('KeyM');await wait('__game.get("ui").screen==="map"');
  await click('Clear waypoint');assert.ok(!(await stats()).target);await click('Resume');
}
