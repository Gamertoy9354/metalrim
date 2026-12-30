// Physics-only road test. No traffic, solids, rival contacts, graphics, or player assists beyond stock.
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {parseIsland} from '../../src/world/core/data.ts';
import {RoadIndex,IslandGround} from '../../src/world/core/surface.ts';
import {Course,events,Racer} from '../../src/gameplay/activities/course.ts';
import {CARS} from '../../src/vehicles/specs.ts';
import {defaultConfig} from '../../src/vehicles/config.ts';
import {derive} from '../../src/vehicles/derive.ts';
import {CarSim} from '../../src/physics/car.ts';
// MAP=sf drives the races of the city map, CAR=<id,id> only those cars.
const raw=gunzipSync(readFileSync(`public/assets/world/map/${process.env.MAP==='sf'?'sf':'world'}.bin`));
const I=parseIsland(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.length));
const ground=new IslandGround(new RoadIndex(I));
const dt=1/120;
for(const def of I.events??events){
  const c=new Course(I,def);
  if(process.argv[2]&&!process.argv.slice(2).includes(def.id??def[0]))continue;
  for(const spec of Object.values(CARS)){
    if(process.env.CAR&&!process.env.CAR.split(',').includes(spec.id))continue;
    const sim=new CarSim(derive(spec,defaultConfig(spec)));
    const spawn=c.pose(0);
    sim.place(spawn.pos,spawn.yaw,0,ground);
    let resets=0,off=0,worst=[],t=0,missed=0,gate=85;
    sim.teleport=(pos,yaw,speed)=>{if(process.env.TRACE)console.log('Recovery',Math.round(driver.along),sim.state.speed.toFixed(1));resets++;sim.place(pos,yaw,speed,ground)};
    const driver=new Racer(sim,c,0,Number(process.env.PACE??.97));
    for(;t<c.length/9+25 && !driver.done && resets<8;t+=dt){
      driver.advance(dt);sim.step(dt,ground);sim.finish(dt);
      if(driver.along>c.length-6 && c.crossing(c.length,driver.previous,sim.state.pos)!==null)driver.done=true;
      const {x,y,z}=sim.state.pos,a=c.at(driver.along);
      const away=Math.hypot(a.x-x,a.z-z);if(away>off){off=away;worst=[Math.round(driver.along),Math.round(a.x),Math.round(a.z),Math.round(sim.state.speed*3.6)+' km/h'];}
      if(driver.along>=gate-6 && (c.crossing(gate,driver.previous,sim.state.pos)!==null || driver.along>gate+8)){
        if(driver.along>gate+8)missed++;
        gate=Math.min(gate+100,c.length);
        if(c.length-gate<35)gate=c.length;
      }
    }
    if(gate<c.length)missed++;
    if(!driver.done||missed||resets)process.exitCode=1;
    console.log(def.id??def[0],spec.id,driver.done?'finish':'DNF',Math.round(t*10)/10,'s',Math.round(driver.along),'m',resets,'resets',missed,'missed',off.toFixed(1),'max deviation at',worst.join(' '));
  }
}
