import type { Game } from '../core/contracts/game.ts';
import type { CameraApi, CrashApi, TrafficApi, VehiclesApi } from '../core/contracts/systems.ts';
import type { ActivitySystem } from './activities/activities.ts';

// The driving mode remains active throughout. Event clocks and race cameras never slow for impacts.
export class CrashSystem implements CrashApi {
  readonly name='crash';
  active=false;
  breaker=0;
  private game!:Game;
  private until=0;
  private left=0;
  private flipped=0;
  private offs:(()=>void)[]=[];
  init(g:Game){
    this.game=g;
    this.offs.push(g.events.on('reset',()=>{this.flipped=0;this.skip();}),
      g.events.on('impact',({id,info})=>{
        const p=g.player;
        if(!p||p.id!==id||g.paused||!(g.mode==='drive'||g.mode==='event')||g.time<this.until)return;
        const threshold=info.against==='ground'?13:9;
        if(info.dv<threshold)return;
        this.until=g.time+1.6;
        const severity=Math.min(1,info.dv/25);
        g.events.emit('crash',{id,info,severity});
        g.events.emit('rumble',{low:severity,high:.65,ms:330});
        g.get<TrafficApi>('traffic')?.alert('crash',info.point,42);
        const camera=g.get<CameraApi>('camera');
        if(!camera||!g.settings.v.crashCam||g.mode!=='drive'||g.input.context!=='drive'||this.active)return;
        const a=Math.hypot(info.normal.x,info.normal.z)>.35?Math.atan2(info.normal.x,info.normal.z):p.state.yaw+Math.PI;
        const side=p.state.left.dot(info.normal)>0?1:-1;
        this.active=true;this.left=1.3;
        g.events.emit('slowmo',{scale:.23,ms:970,reason:'crash'});
        camera.script((shot,_dt,t)=>{
          const yaw=a+side*(.22+.54*t),r=5.1+t*.85,pos=p.state.rPos;
          shot.target.copy(pos);shot.target.y+=.65;
          shot.pos.set(pos.x+Math.sin(yaw)*r,pos.y+1.45+t*.9,pos.z+Math.cos(yaw)*r);
          shot.pos.y=Math.max(shot.pos.y,(g.world?.ground.height(shot.pos.x,shot.pos.z,pos.y+2)??0)+.45);
          shot.fov=56;shot.roll=side*.025;
        },150);
      }));
  }
  skip(){
    if(!this.active)return;
    this.active=false;
    this.game.events.emit('slowmo',{scale:1,ms:0,reason:'crash'});
    this.game.get<CameraApi>('camera')?.release(0);
  }
  update(dt:number,real:number){
    const g=this.game,i=g.input;
    if(this.active&&(g.mode!=='drive'||g.paused||i.pressed('handbrake')||i.pressed('camera')||i.pressed('photo')||i.pressed('pause')||i.pressed('map')||i.pressed('interact')||(this.left-=real)<=0))this.skip();
    if(!g.player||dt<=0||!(g.mode==='drive'||g.mode==='event'))return;
    const s=g.player.state;
    this.flipped=s.upside&&s.speed<3?this.flipped+dt:0;
    if(this.flipped>2.4){
      this.flipped=0;
      if(g.mode==='event')g.get<ActivitySystem>('activities')?.reset();
      else g.get<VehiclesApi>('vehicles')?.resetToRoad();
    }
  }
  dispose(){this.skip();for(const off of this.offs)off();}
}
