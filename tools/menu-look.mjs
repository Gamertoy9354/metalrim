// Opens the main screens one after the other, then brakes hard from speed.  node tools/shot.mjs --url "/?map=sf&q=low&dev&hour=16" --out shots/menu.png --script tools/menu-look.mjs
export default async ({ evaluate, sleep, shot, log }) => {
  for (const s of ['credits', 'map', 'starter']) { await evaluate(`__game.get('ui').open('${s}')`); await sleep(900); await shot(s); }
  await evaluate(`__game.get('ui').open('title')`); await evaluate(`__game.get('flow').garage()`); await sleep(2500); log('garage', await evaluate(`__game.mode+' '+(document.querySelector('h1,h2')?.innerText??'-')`)); await shot('garage');
  await evaluate(`(async()=>{const g=__game,f=g.get('flow');g.get('ui').back?.();const s=g.world.data.pois.find(q=>q.kind==='spawn'&&q.name==='Mission Street');await f.place(s.x,s.z,s.yaw,42,s.y);f.enterDriving?.();g.input.override={steer:0,throttle:0,brake:1,handbrake:1,nitro:false,analog:true};return 1})()`);
  for (let i = 0; i < 3; i++) { await sleep(500); log('brake', await evaluate(`(()=>{const p=__game.player;return p.state.speed.toFixed(1)+' heat '+p.visual.brakeHeat.map(v=>v.toFixed(2)).join(' ')+' '+__game.mode})()`)); await shot('brake' + i); } };
