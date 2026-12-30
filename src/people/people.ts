import { Color, DynamicDrawUsage, InstancedMesh, MeshLambertMaterial, Object3D, SphereGeometry } from 'three';
import type { Game, GameSystem } from '../core/contracts/game.ts';
import { patch } from '../render/patch.ts';
import { castShadow } from '../render/shadows.ts';
import { StreetIndex, type StreetSpace } from '../world/core/streets.ts';
import { edgeAt } from '../world/core/features.ts';
import type { World } from '../world/core/world.ts';

const shirts=[0xac4430,0x364c77,0x28303a,0xd9bb82,0x287976,0xede3ce,0xa03d68,0x5e6875];
const skin=[0xb87b56,0x9a5c3f,0x703e2b,0xe2a97e,0xf2c39a];
const hair=[0x2a201d,0x35261c,0x19181a,0xb28e59];
const denim=[0x233045,0x232427,0x465364,0x82634a];
const root=new Object3D(),bone=new Object3D(),color=new Color();
const max=120;

// Cosmetic sidewalk walkers. All bodies, clothing and limbs share a single instanced draw.
export class PeopleSystem implements GameSystem{
  readonly name='people';
  private g!:Game;
  private index!:StreetIndex;
  private active:StreetSpace[]=[];
  private timer=0;
  private mesh=new InstancedMesh(new SphereGeometry(1,7,5),patch(new MeshLambertMaterial()),max*16);
  count=0;
  init(g:Game){
    this.g=g;
    this.index=new StreetIndex(g.get<World>('world')!.I,false);
    const m=this.mesh;m.name='Sidewalk crowd';m.count=0;m.frustumCulled=false;
    m.instanceMatrix.setUsage(DynamicDrawUsage);castShadow(m,'dynamic');g.scene.add(m);
    g.events.on('reset',()=>this.timer=0);
    g.settings.onChange(k=>{if(k==='pedestrians')this.timer=0;});
    g.quality.onChange(()=>this.timer=0);
  }
  private part(x:number,y:number,z:number,w:number,h:number,d:number,tint:number,tilt=0){
    bone.position.set(x,y,z);bone.rotation.x=tilt;bone.scale.set(w,h,d);bone.updateMatrix();
    bone.matrix.premultiply(root.matrix);
    const m=this.mesh;m.setMatrixAt(m.count,bone.matrix);m.setColorAt(m.count++,color.setHex(tint));
  }
  update(dt:number){
    const g=this.g,p=g.player?.state.pos,m=this.mesh;
    if(!p||g.mode==='garage')return;
    if((this.timer-=dt)<=0){
      this.timer=.65;
      const limit=Math.min(max,Math.round(Math.max(12,g.quality.p.pedestrians)*g.settings.v.pedestrians));
      this.active=limit?this.index.nearby(p.x,p.z,155).slice(0,limit):[];
    }else if(dt===0)return;
    const I=g.get<World>('world')!.I;
    m.count=this.count=0;
    for(const o of this.active){
      const n=o.seed,pace=.84+(n%9)*.08,stationary=n%5===0;
      const lo=Math.max(o.lo,o.at-17),hi=Math.min(o.hi,o.at+17),len=hi-lo;
      if(len<.5)continue;
      const t=(n+g.time*pace)%(len*2),dir=t<len?1:-1;
      const at=stationary?o.at:lo+(dir===1?t:len*2-t);
      const {x,z,y,fx,fz}=edgeAt(I,o.edge,at,o.lateral);
      const distance=Math.hypot(x-p.x,z-p.z);
      if(distance<2.8||distance>170)continue;
      const phase=stationary?0:n+g.time*pace*5.05;
      const swing=Math.sin(phase),h=.92+(n%16)*.01;
      root.position.set(x,g.world!.ground.height(x,z,y+1),z);
      root.rotation.y=Math.atan2(fx*dir,fz*dir)+(stationary?-o.side*Math.PI/2:0);
      root.scale.setScalar(h);root.updateMatrix();
      const top=shirts[n%shirts.length],face=skin[(n>>3)%skin.length],pants=denim[(n>>6)%denim.length];
      const bob=.025*Math.abs(swing);
      this.part(0,1.19+bob,0,.23,.38,.155,top);
      this.part(0,1.625+bob,.02,.117,.156,.126,face);
      this.part(0,1.711+bob,-.008,.125,.105,.138,hair[(n>>8)%hair.length]);
      this.part(0,.91+bob,0,.19,.155,.14,pants);
      if(n%3===1)this.part(0,1.23+bob,-.154,.175,.246,.082,0x27242d);
      for(const side of [-1,1]){
        const step=swing*side,foot=.29*step,knee=foot*.5+.054,lift=stationary?0:.105*Math.max(0,Math.cos(phase)*side);
        this.part(side*.103,.68+bob,knee*.5,.097,.271,.107,pants,-knee*2);
        this.part(side*.103,.267+lift*.5,(foot+knee)*.5,.076,.247-lift*.4,.079,pants,(knee-foot)*2.4);
        this.part(side*.103,.066+lift,foot+.056,.086,.068,.154,0x191c24);
        this.part(side*.225,1.255+bob,-step*.055,.077,.197,.078,top,step*.34);
        this.part(side*.235,.966+bob,.044-step*.165,.056,.19,.058,face,step*.34-.28);
      }
      this.count++;
    }
    m.instanceMatrix.needsUpdate=true;
    if(m.instanceColor)m.instanceColor.needsUpdate=true;
  }
  dispose(){const m=this.mesh;m.removeFromParent();m.geometry.dispose();m.material.dispose();m.dispose();}
}
