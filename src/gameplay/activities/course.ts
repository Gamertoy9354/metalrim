import { Vector3 } from 'three';
import type { ActivityInfo, Vehicle } from '../../core/contracts/systems.ts';
import type { Island, MapEvent } from '../../world/core/data.ts';
import { edgeAt } from '../../world/core/features.ts';
import { lanes } from '../../world/core/surface.ts';

type Kind=ActivityInfo['kind'];
// id, title, discipline, island path, distance from path start, metres, gold target, opposition
export const events: [string,string,Kind,number,number,number,number,number][] = [
  ['vulcan','Vulcan Quarter Mile','drag',111,215,402.34,13.6,1],
  ['core','Core Sprint','sprint',47,185,1740,39,3],
  ['loop','Inner Loop','circuit',1,165,0,140,5],
  ['ring','Obsidian Grand Prix','circuit',129,85,0,117,5],
  ['kuro','Kurogane Climb','time',174,110,2440,118,0],
  ['crater','Crater Slide','drift',175,155,1690,3200,0],
  ['blue','Blue Line','time',3,100,1760,42,0],
  ['rim','The Rim','circuit',0,120,0,392,5],
  ['neon','Neon Dash','sprint',48,530,1710,39,3],
  ['cliff','Cliffside Run','time',138,105,1610,53,0],
  ['harbor','Harbour Smoke','drift',73,110,1380,2400,0],
  ['freight','Special Delivery','delivery',54,200,2720,64,0],
  ['speed','Parkway Velocity','speedzone',4,480,1220,177,0],
  ['dock','Dockside Duel','sprint',34,150,1380,32,1],
  ['foundry','Steel City','drag',35,400,804.68,22,1],
  ['bay','Eastshore Endurance','time',143,130,6400,184,0],
];
export function formatTime(seconds:number){
  const ticks=Math.round(Math.max(0,seconds)*100);
  return Math.floor(ticks/6000)+':'+String(Math.floor(ticks/100)%60).padStart(2,'0')+'.'+String(ticks%100).padStart(2,'0');
}
export const distance=(m:number,mph=false)=>mph?(m>=305?(m/1609.344).toFixed(2)+' mi':Math.round(m*3.28084)+' ft'):(m>=1000?(m/1000).toFixed(2)+' km':Math.round(m)+' m');
export const speedLabel=(kmh:number,mph=false)=>Math.round(kmh*(mph?.621371:1))+(mph?' mph':' km/h');
export const display=(value:number,unit:ActivityInfo['unit'],mph=false)=>unit==='time'?formatTime(value):unit==='kmh'?speedLabel(value,mph):unit==='m'?distance(value,mph):Math.round(value).toLocaleString('en-US')+' pts';
export type Node = { x:number;y:number;z:number;fx:number;fz:number;limit:number };
export class Course {
  nodes:Node[]=[];
  length:number;
  width:number;
  grid:number;
  step:number;
  info:ActivityInfo;
  rivals:number;
  constructor(I:Island,def:typeof events[number]|MapEvent){
    const [id,name,kind,path,start,metres,gold,opponents]=Array.isArray(def)?def:[def.id,def.title,def.kind as Kind,0,0,def.closed?0:def.len,def.gold,def.rivals] as const;
    this.rivals=opponents;
    if(!Array.isArray(def)){
      this.width=0;this.grid=0;this.length=def.len;this.step=1;this.follow(def);
    }else{
    const list=[]; let total=0;
    for(let i=0;i<I.ne;i++) if(I.path[i]===path){list.push({i,start:total});total+=I.len[i];}
    const p=I.profiles[I.ep[list[0].i]];
    const runway=p.cls==='runway',one=!p.lanesB;
    this.width=runway?7.2:one?5.4:Math.max(3.15,p.lanesF*p.laneW/2);
    this.grid=runway?3.5:one?2.6:1.68;
    this.length=metres || total;
    const count=Math.ceil(this.length/4);
    this.step=this.length/count;
    const offsets:number[]=[];
    for(let j=-12;j<=count;j++){
      const dist=(start+j*this.step)%total;
      let e=0; while(e+1<list.length && list[e+1].start<=dist)e++;
      const edge=list[e], profile=I.profiles[I.ep[edge.i]], line=lanes(profile).f;
      const lateral=runway?0:line.length===1 && !opponents?line[0]:(line[0]+line.at(-1)!)/2;
      offsets.push(lateral);
      const {x,y,z,fx,fz}=edgeAt(I,edge.i,dist-edge.start,0);
      this.nodes.push({x,y,z,fx,fz,limit:80});
    }
    // At lane additions a profile's midpoint can jump sideways by half a lane.
    // Ease only that lateral change across ~80 m without flattening natural bends.
    for(let j=0;j<this.nodes.length;j++){
      const a=this.nodes[j];let sum=0;
      for(let i=-10;i<=10;i++)sum+=offsets[Math.max(0,Math.min(offsets.length-1,j+i))]*(11-Math.abs(i));
      a.x+=a.fz*sum/121;a.z-=a.fx*sum/121;
    }
    }
    for(let j=this.nodes.length-2;j>=0;j--){
      const a=this.nodes[j], b=this.nodes[Math.min(j+3,this.nodes.length-1)];
      const bend=Math.abs(b.fx*a.fz-b.fz*a.fx)/Math.max(1,Math.hypot(b.x-a.x,b.z-a.z));
      const prev=this.nodes[Math.max(0,j-3)];
      const rise=(a.y-prev.y)/Math.max(1,Math.hypot(a.x-prev.x,a.z-prev.z));
      const fall=(b.y-a.y)/Math.max(1,Math.hypot(a.x-b.x,a.z-b.z));
      // Reserve suspension travel over a crest and allow more distance to brake downhill.
      const vertical=Math.sqrt(4.6*3*this.step/Math.max(.001,rise-fall));
      a.limit=Math.min(a.limit,70,vertical,Math.sqrt(6.8*(1+1.5*Math.max(-.3,Math.min(0,fall)))/Math.max(.001,bend)),Math.sqrt(this.nodes[j+1].limit**2+(11+15*Math.min(0,fall))*this.step));
    }
    // Leave a slow corner the way a driver does: the speed to aim for rises no faster than a strong car accelerates.
    for(let j=1;j<this.nodes.length;j++)this.nodes[j].limit=Math.min(this.nodes[j].limit,Math.sqrt(this.nodes[j-1].limit**2+12*this.step));
    const first=this.nodes[12],unit=kind==='speedzone'?'kmh':kind==='drift'?'score':'time';
    const medals:ActivityInfo['medals']=unit==='time'?[gold*1.5,gold*1.22,gold]:[gold*0.45,gold*0.72,gold];
    this.info={id,name,kind,distance:this.length,laps:1,medals,unit,cls:metres>2000 || !metres?'A':'B',best:0,medal:0,minLevel:1,reward:0,
      poi:{id,kind:kind==='drift'?'drift':kind==='drag'?'drag':'race',name,x:first.x,y:first.y,z:first.z,yaw:Math.atan2(first.fx,first.fz),params:{}},
      blurb:opponents?'Beat the field through every gate':kind==='drift'?'Link slides before the finish':kind==='speedzone'?'Keep your average speed high':kind==='delivery'?'Every collision adds time':'Beat the clock through every gate'};
  }
  /** Nodes of a course baked into a city map. Twelve lead the start, as on the island. */
  private follow(def:MapEvent){
    const p=def.pts,n=p.length/4,count=def.closed?n:n-1;
    this.step=def.len/count;
    let half=9;
    for(let i=0;i<n;i++)half=Math.min(half,p[i*4+3]);
    this.width=Math.max(3.15,Math.min(5.4,half));
    this.grid=Math.max(1.5,Math.min(2.4,this.width*.45));
    const wrap=(i:number)=>def.closed?(i+n*2)%n:Math.max(0,Math.min(n-1,i));
    for(let j=-12;j<=count;j++){
      const a=wrap(j-1)*4,b=wrap(j+1)*4,c=wrap(j)*4;
      let fx=p[b]-p[a],fz=p[b+2]-p[a+2];
      const l=Math.hypot(fx,fz)||1;fx/=l;fz/=l;
      // An open course has no road data before its first point: run straight back from it.
      const back=!def.closed&&j<0?j*this.step:0;
      this.nodes.push({x:p[c]+fx*back,y:p[c+1],z:p[c+2]+fz*back,fx,fz,limit:80});
    }
  }
  at(m:number):Node{return this.nodes[Math.max(0,Math.min(this.nodes.length-1,12+Math.round(m/this.step)))];}
  // Cross the gate plane in the forward direction, using the same interpolated pose as the grid.
  crossing(m:number,previous:Vector3,current:Vector3){
    const a=this.at(m),offset=m-Math.round(m/this.step)*this.step;
    const from=(previous.x-a.x)*a.fx+(previous.z-a.z)*a.fz-offset;
    const to=(current.x-a.x)*a.fx+(current.z-a.z)*a.fz-offset;
    if(from>=0||to<0)return null;
    const f=-from/(to-from),x=previous.x+(current.x-previous.x)*f-a.x,z=previous.z+(current.z-previous.z)*f-a.z;
    const y=previous.y+(current.y-previous.y)*f;
    return Math.abs(y-a.y)<5&&Math.abs(x*a.fz-z*a.fx)<=this.width+1.2?f:null;
  }
  pose(m:number,lateral=0){
    const a=this.at(m),offset=m-(Math.round(m/this.step)*this.step);
    return {pos:new Vector3(a.x+a.fz*lateral+a.fx*offset,a.y,a.z-a.fx*lateral+a.fz*offset),yaw:Math.atan2(a.fx,a.fz)};
  }
  nearest(pos:Vector3,prev:number):number{
    const j=12+Math.round(prev/this.step);
    let min=Infinity,result=prev;
    for(let i=Math.max(0,j-16);i<=Math.min(this.nodes.length-1,j+18);i++){
      const a=this.nodes[i],x=pos.x-a.x,z=pos.z-a.z,d=x*x+z*z+(pos.y-a.y)**2;
      if(d<min){min=d;result=(i-12)*this.step+Math.max(-this.step,Math.min(this.step,x*a.fx+z*a.fz));}
    }
    return result;
  }
}

export class Racer {
  car:Vehicle;
  course:Course;
  lane:number;
  skill:number;
  along=0;
  slow=0;
  done=false;
  finishTime=Infinity;
  previous=new Vector3();
  constructor(car:Vehicle,course:Course,lane:number,skill:number){ this.car=car; this.course=course; this.lane=lane; this.skill=skill; }
  advance(dt:number):void {
    const {car,course}=this,s=car.state,input=car.input;
    this.previous.copy(s.pos);
    if(this.done){
      // Clear the finish so the next driver has room to cross.
      input.steer=0;input.throttle=0;input.brake=s.vLong>3?.32:0;input.handbrake=s.vLong<=3?1:0;return;
    }
    this.along=course.nearest(s.pos,this.along);
    const a=course.at(this.along);
    const v=Math.max(s.vLong,0),look=4.6+v*0.39,goal=course.at(this.along+look);
    const x=goal.x+goal.fz*this.lane-s.pos.x,z=goal.z-goal.fx*this.lane-s.pos.z;
    const off=x*s.left.x+z*s.left.z,dist=Math.max(2,Math.hypot(x,z));
    // Cars understeer a little more the faster they go: turn the wheel further for the same bend.
    const steering=Math.atan2(2*car.params.wheelbase*off,dist*dist)*(1+v*v*.00013);
    const lock=car.params.steer.lock;
    input.steer=Math.max(-1,Math.min(1,-steering/Math.min(lock*0.5,0.1+9/Math.max(9,v*v*0.12))));
    const rear=car.params.drive==='RWD';
    const speed=Math.min(a.limit,goal.limit+2)*this.skill*(rear&&a.limit<68?.91:1);
    // Launch pace matters even on a drag strip where a speed ceiling rarely comes into play.
    input.throttle=Math.min(rear&&Math.abs(input.steer)>.35?.55:1,this.skill*1.06,Math.max(0,(speed-v)*0.4));
    input.brake=Math.min(1,Math.max(0,(v-speed-1)*0.22));
    input.handbrake=0;
    this.slow=v<2||Math.hypot(a.x-s.pos.x,a.z-s.pos.z)>10||s.upside?this.slow+dt:0;
    if(this.slow>3.5){
      const pose=course.pose(this.along,this.lane); car.teleport(pose.pos,pose.yaw,5);this.previous.copy(pose.pos); this.slow=0;
    }
  }
}
