import { BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, Points, ShaderMaterial, Vector3 } from 'three';
import type { Game } from '../core/contracts/game.ts';
import type { FxApi, Vehicle, VehiclesApi } from '../core/contracts/systems.ts';
import { SURFACES } from '../core/surfaces.ts';
import { G,LAYER,points } from '../render/globals.ts';
import { patch } from '../render/patch.ts';
import { glow } from './glow.ts';

const rnd=()=>Math.random()-.5, tint=new Color(),tmp=new Vector3(),side=new Vector3();
const buffer=(n:number,size=3)=>new BufferAttribute(new Float32Array(n*size),size).setUsage(DynamicDrawUsage);
const max=620;
const vapour=patch(new ShaderMaterial({
  name:'Tyre and impact particles',transparent:true,depthWrite:false,
  vertexShader:`#include <common>
  #include <mr_pars_vertex>
  attribute vec4 tint;
  attribute float radius;
  varying vec4 paint;
  void main(){
    vec4 p=modelViewMatrix*vec4(position,1.);
    // Depth of a point nearer by its own radius: a flat sprite would otherwise show a hard edge where it cuts the road or a body.
    gl_Position=projectionMatrix*p;
    if(radius>.12){vec4 q=projectionMatrix*vec4(p.xyz*max(.3,1.-1.6*radius/length(p.xyz)),1.);gl_Position.z=q.z/q.w*gl_Position.w;}
    gl_PointSize=clamp(gScreen.y*projectionMatrix[1][1]*radius/max(.6,-p.z),1.5,210.);
    paint=vec4(tint.rgb,tint.a*smoothstep(.6,2.8,-p.z));
  }`,
  fragmentShader:`varying vec4 paint;
  void main(){
    vec2 uv=gl_PointCoord*2.-1.;
    float d=dot(uv,uv);
    if(d>1.)discard;
    // Break up the circular outline without a texture fetch.
    vec2 warp=uv*6.0;
    float cloud=sin(warp.x+sin(warp.y*1.8))*cos(warp.y+sin(warp.x*1.6));
    float fade=1.-smoothstep(.0,1.,d);
    gl_FragColor=vec4(paint.rgb,paint.a*fade*fade*(.84+.16*cloud));
  }`
}),{fog:false});
const particle=()=>({p:new Vector3(),v:new Vector3(),color:new Color(),life:0,age:0,r:0,alpha:0,gravity:0,ground:0});
class Marks {
  private pos=buffer(4000*6);
  mesh=new Mesh(new BufferGeometry(),new MeshBasicMaterial({color:0x121117,side:DoubleSide,opacity:.44,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1}));
  private last=new Map<number,{p:Vector3;w:Vector3}>();
  private cursor=0;
  limit=600;
  constructor(){
    this.mesh.geometry.setAttribute('position',this.pos);this.mesh.frustumCulled=false;this.mesh.renderOrder=1;this.clear();
  }
  clear(){this.last.clear();this.cursor=0;this.mesh.geometry.setDrawRange(0,0);}
  strip(key:number,p:Vector3,n:Vector3,w:number){
    const old=this.last.get(key);
    if(!old){this.last.set(key,{p:p.clone(),w:new Vector3()});return;}
    const d=tmp.subVectors(p,old.p).length();
    if(d<.21)return;
    if(d>6){old.p.copy(p);old.w.setScalar(0);return;}
    side.crossVectors(tmp,n).normalize().multiplyScalar(w*.5);
    if(old.w.lengthSq()===0||old.w.dot(side)<0)old.w.copy(side);
    const k=this.cursor*6;
    for(let i=0;i<6;i++){
      const a=i===0||i===1||i===4,sign=i===0||i===2||i===3?1:-1;
      const v=a?old.p:p,b=a?old.w:side;
      this.pos.setXYZ(k+i,v.x+sign*b.x,v.y+sign*b.y+.032,v.z+sign*b.z);
    }
    old.p.copy(p);old.w.copy(side);
    this.pos.addUpdateRange(k*3,18);this.pos.needsUpdate=true;
    this.mesh.geometry.setDrawRange(0,Math.max(k+6,this.mesh.geometry.drawRange.count));
    this.cursor=(this.cursor+1)%this.limit;
  }
  stop(key:number){this.last.delete(key);}
}
export class FxSystem implements FxApi{
  readonly name='fx';
  private g!:Game;
  private marks=new Marks();
  private pool=Array.from({length:max},particle);
  private ptr=0;
  private pos=buffer(max);
  private colors=buffer(max,4);
  private radii=buffer(max,1);
  private cloud=new Points(new BufferGeometry(),vapour);
  private arcs=buffer(2*max);
  private sparksMesh=new LineSegments(new BufferGeometry(),new LineBasicMaterial({color:new Color(5,1.7,.28),transparent:true,opacity:.9,depthWrite:false}));
  private streak=buffer(3000);
  private rain=new LineSegments(new BufferGeometry(),new LineBasicMaterial({color:0xc3d7e9,transparent:true,opacity:.24,depthWrite:false}));
  private seeds=Float32Array.from({length:4500},Math.random);
  private pipes=Array.from({length:6},()=>new Vector3());
  private pop=0;
  private elapsed=0;
  private offs:(()=>void)[]=[];
  private flashes:{p:Vector3;color:Color;radius:number;left:number;time:number}[]=[];
  init(g:Game){
    this.g=g;
    this.cloud.geometry.setAttribute('position',this.pos).setAttribute('tint',this.colors).setAttribute('radius',this.radii);
    this.sparksMesh.geometry.setAttribute('position',this.arcs);
    this.rain.geometry.setAttribute('position',this.streak);
    for(const o of [this.cloud,this.rain,this.sparksMesh]){
      o.geometry.setDrawRange(0,0);o.frustumCulled=false;o.layers.set(LAYER.fx);o.renderOrder=30;
    }
    g.scene.add(this.marks.mesh,this.cloud,this.rain,this.sparksMesh);
    this.marks.limit=g.quality.p.skids;
    this.offs.push(g.quality.onChange(q=>{this.marks.limit=Math.min(4000,q.skids);this.marks.clear();}),
      g.events.on('reset',()=>{this.marks.clear();this.pop=0;for(const p of this.pool)p.life=0;}),
      g.events.on('backfire',e=>{this.pop=.055+.08*e.strength;}),
      g.events.on('impact',({info:i})=>{
        if(i.point.distanceToSquared(g.camera.position)>90**2||i.dv<.65&&i.slide<6)return;
        if(i.against==='ground'&&i.dv<4)return;
        this.sparks(i.point,i.normal,Math.min(68,i.dv*4+i.slide*.6),Math.min(21,i.dv+4));
        if(i.dv>5)this.shards(i.against==='traffic'?'glass':'metal',i.point,i.normal,Math.min(25,i.dv*1.5));
        if(i.dv>8&&!g.settings.v.reduceFlash)this.flash(i.point,3,.92,.19,3,95);
      }));
  }
  puff(kind:Parameters<FxApi['puff']>[0],x:number,y:number,z:number,vx:number,vy:number,vz:number,size:number,alpha:number,r=.64,g=.68,b=.72){
    const p=this.pool[this.ptr++%max];
    p.p.set(x,y,z);p.v.set(vx,vy,vz);p.color.setRGB(r,g,b);
    p.life=(kind==='nitro'||kind==='fire'?.1:kind==='splash'?.46:.92)*(.9+rnd()*.6);
    p.age=0;p.r=size;p.alpha=alpha;p.gravity=0;p.ground=y-.3;
    return p;
  }
  sparks(pos:Vector3,dir:Vector3,count:number,speed:number,heat=1){
    for(let i=0;i<count*this.g.quality.p.particles;i++){
      const p=this.puff('fire',pos.x,pos.y,pos.z,(dir.x*.48+rnd())*speed,Math.random()*speed*.52,(dir.z*.48+rnd())*speed,.022+Math.random()*.024,1,9*heat,1.9*heat,.12);
      p.life=.18+Math.random()*.53;p.gravity=16;p.r*=.42;
    }
  }
  shards(kind:Parameters<FxApi['shards']>[0],pos:Vector3,vel:Vector3,count:number,color=kind==='glass'?0xbde6fa:0x343440){
    tint.setHex(color);
    for(let i=0;i<count*this.g.quality.p.particles;i++){
      const p=this.puff('dust',pos.x,pos.y,pos.z,vel.x+rnd()*12,2+Math.random()*4,vel.z+rnd()*12,.035+Math.random()*.05,1,tint.r,tint.g,tint.b);
      p.gravity=13;p.life=1.1;
    }
  }
  explosion(p:Vector3,size:number){this.sparks(p,tmp.set(0,1,0),65,12*size);this.flash(p,6,2,.3,5*size,175);}
  flash(pos:Vector3,r:number,g:number,b:number,radius:number,ms:number){
    if(this.flashes.length<8)this.flashes.push({p:pos.clone(),color:new Color(r,g,b),radius,left:ms,time:ms});
  }
  wheel(key:number,x:number,y:number,z:number,nx:number,ny:number,nz:number,width:number,intensity:number,surface:number){
    const props=SURFACES[surface];
    if(props.skid&&intensity>.17&&G.wet.value<.6)this.marks.strip(key,this.contact.set(x,y,z),this.normal.set(nx,ny,nz),width);
    else this.marks.stop(key);
    const wet=G.wet.value>.35||props.fx==='splash';
    if(Math.random()>intensity*this.elapsed*54*this.g.quality.p.particles||props.fx==='none')return;
    tint.setHex(wet?0xb6cbd6:props.skid?0xd3d6df:props.dust).multiplyScalar((1-G.night.value*.8)*(props.skid?1:1.7));
    this.puff(wet?'splash':props.skid?'tyre':'dust',x,y+.11,z,rnd()*1.5,wet?.55:.75+Math.random(),rnd()*1.5,wet?.17+intensity*.13:.24+intensity*.2,wet?.155:.25,tint.r,tint.g,tint.b);
  }
  private contact=new Vector3();
  private normal=new Vector3();
  update(dt:number){
    const g=this.g;this.elapsed=dt;
    if(!g.player||g.mode==='garage')return;
    if(dt>0)for(const car of g.get<VehiclesApi>('vehicles')?.list??[]){
      const s=car.state;
      if(s.pos.distanceToSquared(g.camera.position)>100**2)continue;
      for(let i=0;i<4;i++){
        const w=s.wheels[i],key=car.id*4+i,v=w.contact,n=w.normal;
        if(!w.grounded){this.marks.stop(key);continue;}
        const loose=!SURFACES[w.surface].skid||G.wet.value>.35;
        const heat=Math.min(1,Math.max(0,(w.slide-2.8)/7,loose?(s.speed-4)/32:0));
        this.wheel(key,v.x,v.y,v.z,n.x,n.y,n.z,.23,heat,w.surface);
      }
    }
    const player=g.player as Vehicle,s=player.state;
    if(s.nitroOn||this.pop>0){
      const n=player.visual.exhausts(this.pipes),boost=s.nitroOn;
      for(let i=0;i<n;i++){
        const q=this.pipes[i],v=s.fwd,c=boost?[.15,1.35,5]:[4,.8,.08];
        for(let j=0;j<5;j++){
          const d=.06+(j+rnd()*.5)*(boost?.12:.068),k=1-j*.18;
          glow.add(q.x-v.x*d,q.y-v.y*d,q.z-v.z*d,c[0]*k,c[1]*k,c[2]*k,.19*k);
        }
        points.add(q.x,q.y,q.z,c[0]*.5,c[1]*.5,c[2]*.5,1.65);
      }
    }
    this.pop-=dt;
    for(let i=this.flashes.length-1;i>=0;i--){
      const f=this.flashes[i],p=f.p,c=f.color,k=f.left/f.time;
      points.add(p.x,p.y,p.z,c.r*k,c.g*k,c.b*k,f.radius);glow.add(p.x,p.y,p.z,c.r*k,c.g*k,c.b*k,.54);
      if((f.left-=dt*1000)<=0)this.flashes.splice(i,1);
    }
    let n=0,lines=0;
    for(const p of this.pool){
      if((p.age+=dt)>=p.life)continue;
      p.v.y-=p.gravity*dt;p.p.addScaledVector(p.v,dt);
      if(p.gravity&&p.p.y<p.ground){p.p.y=p.ground;p.v.y*=-.38;}
      const a=p.age/p.life,c=p.color;
      if(p.gravity===16&&a<.8){
        const t=.035*(1-a);
        this.arcs.setXYZ(lines++,p.p.x,p.p.y,p.p.z);
        this.arcs.setXYZ(lines++,p.p.x-t*p.v.x,p.p.y-t*p.v.y,p.p.z-t*p.v.z);
      }
      this.pos.setXYZ(n,p.p.x,p.p.y,p.p.z);
      this.colors.setXYZW(n,c.r,c.g,c.b,p.alpha*(1-a)*(1-a*.27));
      this.radii.setX(n++,p.r*(p.gravity?1:1+2.2*a));
    }
    this.sparksMesh.geometry.setDrawRange(0,lines);
    if(lines)this.arcs.needsUpdate=true;
    this.cloud.geometry.setDrawRange(0,n);
    if(n)this.pos.needsUpdate=this.colors.needsUpdate=this.radii.needsUpdate=true;
  }
  lateUpdate(){
    const g=this.g,cam=g.camera.position,t=g.time;
    const n=Math.min(1500,Math.round(1050*g.quality.p.rain*G.rain.value));
    this.rain.geometry.setDrawRange(0,n*2);
    if(!n||g.mode==='garage')return;
    const wrap=(a:number)=>a-Math.floor(a);
    for(let i=0;i<n;i++){
      const x=cam.x+32*(wrap(this.seeds[3*i]+(t*1.6-cam.x)/32)-.5);
      const z=cam.z+32*(wrap(this.seeds[3*i+2]-cam.z/32)-.5);
      const y=cam.y+16*wrap(this.seeds[3*i+1]-(t*22+cam.y)/16)-4;
      this.streak.setXYZ(i*2,x,y,z);this.streak.setXYZ(i*2+1,x-.034,y+.46,z);
    }
    this.streak.needsUpdate=true;
  }
  dispose(){for(const off of this.offs)off();for(const o of [this.cloud,this.rain,this.sparksMesh,this.marks.mesh]){o.removeFromParent();o.geometry.dispose();o.material.dispose();}}
}
