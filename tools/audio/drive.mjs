// Browser mix check with a real gesture and Web Audio analysis downstream of each bus.
import assert from 'node:assert/strict';
export default async function ({ page, sleep, log, shot }) {
  await page.keyboard.down('KeyW');
  await page.waitForFunction(()=>__game.get('audio').ready && __game.get('audio').voice?.node,{timeout:9000});
  await sleep(600);
  const levels = await page.evaluate(async()=>{
    const a=__game.get('audio'),c=a.ctx;
    const nodes=[a.bus.engine,a.bus.music,a.bus.sfx,a.master].map(b=>b.connect(c.createAnalyser()));
    const x=new Float32Array(2048), measured=[0,0,0,0];
    for(let k=0;k<20;k++){
      if(k===7)a.play('crush');
      nodes.forEach((n,i)=>{ n.getFloatTimeDomainData(x); measured[i]=Math.max(measured[i],Math.sqrt(x.reduce((s,v)=>s+v*v,0)/x.length)); });
      await new Promise(r=>setTimeout(r,75));
    }
    return { measured, type:a.voice.node.constructor.name, playback:a.music.currentTime, rpm:__game.player.state.rpm };
  });
  log('Audio max RMS (engine, music, effects, master)',levels);
  assert.ok(levels.measured.every(v=>v>0.001 && v<0.95));
  assert.ok(levels.playback>0);
  await page.keyboard.up('KeyW');
  await page.keyboard.press('KeyT'); await sleep(800);
  assert.ok(await page.evaluate(()=>__game.get('audio').radio.station==='rush' && __game.get('audio').music.currentTime>0));
  await shot('radio');
  await page.keyboard.press('KeyT'); await sleep(200);
  assert.ok(await page.evaluate(()=>__game.get('audio').music.paused));
}
