// Pictures of the traffic models side by side:  node tools/shot.mjs --url "/?map=sf&q=low&dev&skip&hour=16" --out shots/tr.png --script tools/traffic-look.mjs
export default async ({ evaluate, sleep, shot, log }) => {
  log(JSON.stringify(await evaluate(`(async()=>{const g=__game,w=g.world,t=g.get('traffic'),q=w.roads.safeSpot(1275,3188,0);await w.warp(q.x,q.z);const p=g.player.state.pos.clone();p.set(q.x,q.y+0.3,q.z);g.player.teleport(p,q.yaw,0);await new Promise(r=>setTimeout(r,4000));
    const s=g.player.state;const near=t.views.map(c=>({m:c.m.id,d:Math.round(c.pos.distanceTo(s.pos))})).sort((a,b)=>a.d-b.d).slice(0,12);const n={};for(const c of t.views)n[c.m.id]=(n[c.m.id]||0)+1;return{near,n}})()`)));
  await shot('a');
  for (const [k, id] of [['b', 'saloon'], ['c', 'bug'], ['d', 'suv'], ['e', 'taxi']]) {
    const r = await evaluate(`(async()=>{const g=__game,t=g.get('traffic'),s=g.player.state,V=t.views.filter(c=>c.m.id==='${id}').sort((a,b)=>a.pos.distanceTo(s.pos)-b.pos.distanceTo(s.pos))[0];if(!V)return 'none';const p=s.pos.clone().set(V.pos.x-Math.sin(V.yaw)*9+Math.cos(V.yaw)*3,V.pos.y+0.4,V.pos.z-Math.cos(V.yaw)*9-Math.sin(V.yaw)*3);g.player.teleport(p,V.yaw,0);await new Promise(r=>setTimeout(r,1200));return V.m.id+' '+V.pos.distanceTo(s.pos).toFixed(1)})()`); log(k, r); await shot(k);
  }
};
