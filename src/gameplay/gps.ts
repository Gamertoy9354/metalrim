import { BoxGeometry, Color, InstancedMesh, MeshBasicMaterial, Object3D } from 'three';
import type { Game } from '../core/contracts/game.ts';
import type { GpsApi,UiApi } from '../core/contracts/systems.ts';
import type { Poi,Route } from '../core/contracts/world.ts';
import type { ActivitySystem } from './activities/activities.ts';
import { patch } from '../render/patch.ts';

const tmp=new Object3D(), tint=new Color();
export class GpsSystem implements GpsApi {
  readonly name='gps';
  private g!:Game;
  target:GpsApi['target']=null;
  route:Route|null=null;
  turn:GpsApi['turn']=null;
  remaining=0;
  index=0;
  private wait=0;
  private turns:{at:number;kind:'left'|'right'|'uturn'}[]=[];
  private markers!:InstancedMesh;
  init(g:Game){
    this.g=g;
    const mat=patch(new MeshBasicMaterial({color:0xffffff,transparent:true,opacity:0.8,depthWrite:false}));
    this.markers=new InstancedMesh(new BoxGeometry(),mat,100);
    this.markers.frustumCulled=false;this.markers.count=0;this.markers.renderOrder=15;g.scene.add(this.markers);
  }
  set(x:number,z:number,label:string,poi?:Poi){
    this.target={x,z,label,poi};this.calculate();
  }
  private calculate(){
    const s=this.g.player?.state,d=this.target; if(!s||!d)return;
    this.route=this.g.world?.roads.route(s.pos.x,s.pos.z,d.x,d.z,s.yaw)??null;
    this.remaining=this.route?.len??Math.hypot(d.x-s.pos.x,d.z-s.pos.z);
    this.index=0;this.wait=1;this.turn=null;this.turns=[];
    const r=this.route;
    if(!r)return;
    const P=r.pts,bearing=(i:number,j:number)=>Math.atan2(P[j*3]-P[i*3],P[j*3+2]-P[i*3+2]);
    for(const i of r.junctions??[]){
      let a=i,b=i;
      while(a>0 && r.cum[i]-r.cum[a]<12)a--;
      while(b<r.cum.length-1 && r.cum[b]-r.cum[i]<12)b++;
      const turn=bearing(i,b)-bearing(a,i);
      if(Math.cos(turn)<.82)this.turns.push({at:r.cum[i],kind:Math.cos(turn)<-.84?'uturn':Math.sin(turn)>0?'left':'right'});
    }
  }
  clear(){this.target=this.route=this.turn=null;this.remaining=this.index=0;}
  private box(x:number,y:number,z:number,w:number,h:number,l:number,yaw:number,color:number){
    const m=this.markers;
    if(m.count>=100)return;
    tmp.position.set(x,y,z);tmp.rotation.y=yaw;tmp.scale.set(w,h,l);tmp.updateMatrix();
    m.setMatrixAt(m.count,tmp.matrix);m.setColorAt(m.count++,tint.setHex(color).multiplyScalar(2.6));
  }
  private gate(x:number,y:number,z:number,angle:number,w:number,color:number){
    const dx=Math.cos(angle)*w,dz=-Math.sin(angle)*w;
    this.box(x+dx,y+2,z+dz,0.22,5,0.24,angle,color);
    this.box(x-dx,y+2,z-dz,0.22,5,0.24,angle,color);
    this.box(x,y+4.42,z,w*2,0.13,0.18,angle,color);
    this.box(x,y+0.12,z,w*2,0.08,0.55,angle,color);
  }
  private arrow(x:number,y:number,z:number,yaw:number,brake=false){
    for(let i=-1;i<=1;i+=2)this.box(x+i*0.38*Math.cos(yaw),y+0.17,z-i*0.38*Math.sin(yaw),0.19,0.07,1.3,yaw-i*0.69,brake?0xff4012:0x27beff);
  }
  update(dt:number){
    const g=this.g,s=g.player?.state,a=g.get<ActivitySystem>('activities'),m=this.markers;
    m.count=0;
    if(!s||!(g.mode==='drive'||g.mode==='event'))return;
    const p=s.pos,c=a?.course;
    if(a&&c){
      const finish=a.gate>=c.length,{pos:node,yaw}=c.pose(a.gate);
      this.gate(node.x,node.y,node.z,yaw,c.width,finish?0x73ff83:0xffb229);
      for(let i=Math.ceil((a.along+6)/14)*14;i<Math.min(c.length,a.along+172);i+=14){
        const n=c.at(i);this.arrow(n.x,n.y,n.z,Math.atan2(n.fx,n.fz),g.settings.v.brakeGuide&&c.info.kind!=='drag'&&s.speed>n.limit+2);
      }
    }else{
      for(const event of a?.all??[]){
        const d=event.poi;
        if(Math.hypot(d.x-p.x,d.z-p.z)>165)continue;
        if(event.kind==='speedtrap')this.box(d.x,d.y+4.4,d.z,6,0.16,0.28,d.yaw,0xff6655);
        else this.gate(d.x,d.y,d.z,d.yaw,4,0xffb229);
      }
      if(this.target){
        const d=this.target;
        this.wait-=dt;
        if(Math.hypot(d.x-p.x,d.z-p.z)<21){
          g.get<UiApi>('ui')?.toast('Arrived',d.label);this.clear();
        }else if(this.route){
          const r=this.route,P=r.pts;let min=Infinity;
          for(let i=Math.max(0,this.index-12),end=Math.min(r.cum.length,this.index+50);i<end;i++){
            const d2=(P[i*3]-p.x)**2+(P[i*3+2]-p.z)**2+2*(P[i*3+1]-p.y)**2;
            if(d2<min){this.index=i;min=d2;}
          }
          this.remaining=r.len-r.cum[this.index];
          let next=6;
          for(let i=this.index;i<r.cum.length-1;i++){
            const dist=r.cum[i]-r.cum[this.index]; if(dist>130)break;
            if(dist<next)continue;
            const j=i*3;next=dist+13;
            this.arrow(P[j],P[j+1],P[j+2],Math.atan2(P[j+3]-P[j],P[j+5]-P[j+2]));
          }
          const ahead=this.turns.find(t=>t.at>=r.cum[this.index]);
          const dist=ahead?ahead.at-r.cum[this.index]:this.remaining;
          const j=Math.min(r.cum.length-1,this.index+3)*3;
          const back=Math.cos(Math.atan2(P[j]-p.x,P[j+2]-p.z)-s.yaw)<-.6;
          const kind=this.remaining<35?'arrive':back?'uturn':ahead&&dist<350?ahead.kind:'straight';
          this.turn={name:d.label,kind,dist:back?0:dist};
          if(this.wait<0 && (min>30**2||this.remaining<8))this.calculate();
        } else {
          this.remaining=Math.hypot(d.x-p.x,d.z-p.z);
          if(this.wait<0)this.calculate();
        }
      }
    }
    if(m.count){m.instanceMatrix.needsUpdate=true;if(m.instanceColor)m.instanceColor.needsUpdate=true;}
  }
}
