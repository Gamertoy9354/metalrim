import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { parseIsland } from '../../src/world/core/data.ts';
import { Course, events, formatTime, distance, speedLabel } from '../../src/gameplay/activities/course.ts';
const island=parseIsland(gunzipSync(readFileSync('public/assets/world/map/world.bin')).buffer);
assert.equal(formatTime(59.999),'1:00.00');
assert.equal(formatTime(59.994),'0:59.99');
assert.equal(formatTime(60.5),'1:00.50');
assert.equal(speedLabel(100,true),'62 mph');
assert.equal(distance(1609.344,true),'1.00 mi');
let gates=0;
for(const def of events){
  const c=new Course(island,def);
  for(let m=85;;){
    const {pos,yaw}=c.pose(m);
    const back=pos.clone(),ahead=pos.clone();
    back.x-=Math.sin(yaw)*.4;back.z-=Math.cos(yaw)*.4;
    ahead.x+=Math.sin(yaw)*.6;ahead.z+=Math.cos(yaw)*.6;
    assert.ok(Math.abs(c.crossing(m,back,ahead)-.4)<1e-6);
    assert.equal(c.crossing(m,ahead,back),null);
    assert.equal(c.crossing(m,back.clone().setY(pos.y+8),ahead.clone().setY(pos.y+8)),null);
    const side=c.width+3;
    for(const p of [back,ahead]){p.x+=Math.cos(yaw)*side;p.z-=Math.sin(yaw)*side;}
    assert.equal(c.crossing(m,back,ahead),null);
    gates++;
    if(m===c.length)break;
    m+=100;if(m>c.length-35)m=c.length;
  }
}
console.log('Clock and units passed. Checked',gates,'gates on',events.length,'routes for forward, reverse, elevation and lateral bounds.');
