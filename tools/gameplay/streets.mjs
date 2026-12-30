import assert from 'node:assert/strict';
export default async function({page,shot,log,sleep}){
  const click=async text=>assert.ok(await page.evaluate(t=>{
    const b=[...document.querySelectorAll('#menus nav button')].find(el=>el.firstChild.textContent===t);b?.click();return !!b;
  },text),text);
  const state=()=>page.evaluate(()=>{const g=__game,t=g.get('traffic');return {moving:t.views.filter(c=>!c.space).length,parked:t.spots.size,people:g.get('people').count,quality:g.quality.name};});
  await sleep(1350);log(await state());await shot('street');
  assert.ok((await state()).parked>0 && (await state()).people>0);
  await page.keyboard.press('Escape');await sleep(250);
  await click('Settings');await click('Crowds & traffic');await shot('density');await click('Empty streets');await sleep(400);
  const empty=await state();log(empty);assert.equal(empty.parked+empty.moving+empty.people,0);
  await click('Rush hour');await sleep(280);const rush=await state();log(rush);assert.ok(rush.parked>0&&rush.people>0&&rush.moving>0);
  await click('Back');await click('Graphics');
  for(let i=0;i<5&&!(await page.evaluate(()=>document.querySelector('#menus.graphics aside strong')?.textContent==='realistic'));i++)await click('Preset');
  await shot('graphics');await click('Apply changes');await sleep(600);log(await state());
  assert.equal((await state()).quality,'realistic');
  await click('Back');await click('Resume');await sleep(3200);await shot('realistic');
  await page.keyboard.press('Escape');await sleep(280);await click('Settings');await click('Graphics');
  await click('Section');await click('Shadows');await click('Lens effects');await shot('rendering');
  await click('Section');await click('Shake');await click('Apply changes');
  assert.ok(await page.evaluate(()=>__game.settings.v.shake===0 && __game.quality.p.lensFx===true));
  await click('Back');await click('Resume');await sleep(620);
}
