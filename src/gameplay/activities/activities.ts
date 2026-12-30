import { Vector3 } from 'three';
import type { Game } from '../../core/contracts/game.ts';
import type { ActivitiesApi,ActivityInfo,ActivityLive,AudioApi,CameraApi,GpsApi,TrafficApi,UiApi,VehiclesApi } from '../../core/contracts/systems.ts';
import type { World } from '../../world/core/world.ts';
import type { ProgressSystem } from '../progression.ts';
import { CARS } from '../../vehicles/specs.ts';
import { defaultConfig } from '../../vehicles/config.ts';
import { currentMap } from '../../world/core/maps.ts';
import { Course, Racer, events, speedLabel } from './course.ts';

const opponents=['Lynx','Sable','Jun','Rook','Vale'];
const colors=['#ff5726','#e3ef39','#e8efff','#31d6ae','#db46d7'];
export class ActivitySystem implements ActivitiesApi {
  readonly name='activities';
  all:ActivityInfo[]=[];
  courses:Course[]=[];
  live:ActivityLive|null=null;
  offer:ActivityInfo|null=null;
  course?:Course;
  racers:Racer[]=[];
  gate=0;
  along=0;
  count=0;
  penalty=0;
  wrong=false;
  loading=false;
  private game!:Game;
  private traffic=1;
  private trapTime=0;
  private intro=0;
  private drift=0;
  private prev=0;
  private tick=0;
  private serial=0;

  private resetTime=0;

  private gasTime=0;
  private previous=new Vector3();
  private elapsedStep=false;
  private samples:number[]=[];
  private reference:number[]=[];
  previousBest?:number;
  split?:number;
  splitUntil=0;
  checkpoint=0;
  brakeTo=0;
  private brakeActive=false;
  private brakeSoundAt=0;
  get difficulty(){return this.game.settings.v.difficulty;}
  private get ui(){return this.game.get<UiApi>('ui');}
  private get vehicles(){return this.game.get<VehiclesApi>('vehicles')!;}
  init(g:Game){
    this.game=g;
    const island=g.get<World>('world')?.I; if(!island)return;
    for(const def of island.events??events){
      const c=new Course(island,def);
      this.courses.push(c);this.all.push(c.info);
    }
    for(const poi of island.pois) if(poi.kind==='speedtrap'){
      this.all.push({id:poi.id,poi:{...poi,kind:'speedtrap',params:{}},name:'Radar '+String(this.all.length-this.courses.length+1).padStart(2,'0'),kind:'speedtrap',distance:0,laps:1,medals:[100,160,220],unit:'kmh',cls:'C',minLevel:1,reward:0,best:0,medal:0,blurb:'Pass the radar at speed'});
    }
    this.refresh();
    g.events.on('impact',e=>{if(this.live?.phase==='run'&&this.course?.info.kind==='delivery'&&e.id===g.player?.id&&e.info.dv>1.8){this.penalty+=3;this.ui?.toast('Cargo hit','+3 seconds',undefined,950);}});
    g.events.on('drift',e=>{ if(this.live?.phase==='run'){this.drift=Math.max(this.drift,e.score); }});
    g.events.on('driftEnd',e=>{if(this.live?.phase==='run'){if(!e.crashed)this.live.score+=e.score;this.drift=0;}});
  }
  refresh(){
    const p=this.game.get<ProgressSystem>('progress');
    for(const a of this.all) {
      const saved=this.game.save.p.events[a.id]; a.best=saved?.best??0; a.medal=(saved?.medal??0) as ActivityInfo['medal'];
      a.reward=p?.preview(a.id,a.kind,a.cls).cash??0;
    }
  }
  async prologue(){ this.intro=15; }
  async restart(){ if(this.course) await this.start(this.course.info.id); }
  cancel(){
    const g=this.game,live=this.live;
    this.serial++;
    for(const r of this.racers) r.car.dispose();
    this.racers.length=0;
    if(live){
      const traffic=g.get<TrafficApi>('traffic'); if(traffic)traffic.density=this.traffic;
      if(live.phase!=='done')g.events.emit('activity',{state:'cancel',kind:this.course!.info.kind,id:live.id,label:this.course!.info.name});
    }
    this.course=undefined; this.live=null;this.wrong=false;this.loading=false;
    if(g.mode==='event'){g.mode='drive';g.input.context='drive';}
  }
  async start(id:string){
    const c=this.courses.find(x=>x.info.id===id),g=this.game,p=g.player;
    if(!c||!p||this.loading)return;
    this.cancel();this.loading=true;const serial=this.serial;
    g.get<GpsApi>('gps')?.clear();
    g.input.override=null;g.input.context='none';g.paused=true;
    void g.get<AudioApi>('audio')?.unlock();
    await this.ui?.fade(1,170);
    const t=g.get<TrafficApi>('traffic'),a=c.info;
    this.traffic=t?.density??1;
    this.course=c;this.intro=0;this.offer=null;
    this.live={id,phase:'intro',time:0,score:0,place:1,field:1+c.rivals,progress:0,nextDist:Math.min(85,c.length),label:a.name,standings:[],lap:1,laps:1,split:0};
    g.mode='event';
    const saved=g.save.p.events[id];
    this.reference=saved?.splits??[];this.previousBest=saved?.best;
    this.checkpoint=0;this.samples=[];this.split=undefined;this.splitUntil=0;this.brakeTo=0;this.brakeActive=false;
    this.elapsedStep=false;
    const cam=g.get<CameraApi>('camera');
    cam?.release(0);cam?.set('chase',0);
    const pose=c.pose(0,c.rivals?-c.grid:0);

    p.input.shiftDown=p.input.shiftUp=false;p.repair();p.teleport(pose.pos,pose.yaw,0);p.state.nitro=1;
    if(t){t.density=0;t.clear(pose.pos.x,pose.pos.z,1e6);}
    try{
      const loading=g.world!.warp(pose.pos.x,pose.pos.z);
      const models=['senko-rs7','kaido-gt34','kaido-s14'];
      for(let i=0;i<c.rivals;i++){
        const lane=(i%2===0?1:-1)*c.grid,m=-Math.floor((i+1)/2)*8;
        const cfg=defaultConfig(CARS[models[i%models.length]]);
        cfg.paint.color=cfg.paint.color2=colors[i];cfg.plate.text=opponents[i];
        const skill=this.difficulty==='relaxed'?.78:this.difficulty==='expert'?1.025:.97;
        cfg.perf.engine=this.difficulty==='expert'?3:i===0?1:0;
        const car=await this.vehicles.spawn('rival',cfg,c.pose(m,lane));
        if(serial!==this.serial){car.dispose();return;}
        const r=new Racer(car,c,lane,skill-i*.029); r.along=m; this.racers.push(r);
        this.live.standings.push({name:opponents[i],gap:0,you:false,car:car.spec.name});
      }
      await loading;
      if(serial!==this.serial)return;
      this.live.standings.push({name:'You',gap:0,you:true,car:p.spec.name});
      this.gate=Math.min(85,c.length);this.along=0;this.prev=0;this.penalty=0;this.resetTime=0;this.drift=0;
      this.live.phase='countdown';this.count=3.25;
      this.ui?.open('none');if(this.ui)this.ui.hud.visible=g.settings.v.hud;
      g.paused=false;g.input.context='drive';
      g.events.emit('countdown',{n:3});
      g.events.emit('activity',{state:'start',id,kind:a.kind,label:a.name});
    }catch(error){
      console.error(error);this.cancel();g.paused=false;g.input.context='drive';g.mode='drive';this.ui?.open('none');this.ui?.toast('Could not load the grid');
    }finally{this.loading=false;await this.ui?.fade(0,220);}
  }
  reset(){
    const c=this.course,l=this.live;
    if(!c||!l||l.phase!=='run'||this.resetTime>0)return;
    const at=c.pose(this.prev);
    this.game.player!.teleport(at.pos,at.yaw,0);
    this.along=this.prev;this.penalty+=2;this.resetTime=1.5;
    this.previous.copy(at.pos);this.splitUntil=0;this.wrong=false;
    this.ui?.toast('Back on course','+2 seconds',undefined,1000);
  }
  fixedUpdate(dt:number){
    const l=this.live,g=this.game,p=g.player;
    this.elapsedStep=false;
    if(!l||g.mode!=='event'||!p)return;
    if(l.phase==='countdown'){
      const i=p.input;i.throttle=i.brake=i.steer=0;i.handbrake=1;i.nitro=i.shiftDown=i.shiftUp=false;
      for(const r of this.racers)r.car.input.handbrake=1;
      const n=Math.min(3,Math.ceil(this.count));this.count-=dt;
      if(Math.ceil(this.count)<n)g.events.emit('countdown',{n:n-1});
      if(this.count<=0){l.phase='run';}
    } else if(l.phase==='run'){
      this.elapsedStep=true;this.previous.copy(p.state.pos);
      l.time+=dt;this.resetTime-=dt;
      for(const r of this.racers)r.advance(dt);
    }
  }
  postStep(dt:number){
    const g=this.game,l=this.live,c=this.course;
    if(!this.elapsedStep||!l||!c||l.phase!=='run'||g.mode!=='event'||!g.player)return;
    const s=g.player.state;
    this.along=c.nearest(s.pos,this.along);
    const fraction=Math.abs(this.along-this.gate)<15?c.crossing(this.gate,this.previous,s.pos):null;
    const crossedAt=l.time-(1-(fraction??1))*dt;
    l.place=1;
    for(let i=0;i<this.racers.length;i++){
      const r=this.racers[i];
      if(!r.done){
        r.along=c.nearest(r.car.state.pos,r.along);
        const at=r.along>c.length-12?c.crossing(c.length,r.previous,r.car.state.pos):null;
        if(at!==null){r.done=true;r.finishTime=l.time-(1-at)*dt;}
      }
      l.standings[i].gap=r.along-this.along;
      if(this.gate===c.length&&fraction!==null?r.finishTime<crossedAt:r.done||r.along>this.along+.1)l.place++;
    }
    if(fraction===null)return;
    if(this.gate===c.length){l.time=crossedAt;this.finish();return;}
    const clock=crossedAt+this.penalty;
    const best=this.reference[this.checkpoint++];
    this.samples.push(clock);
    this.split=best===undefined?undefined:clock-best;
    this.splitUntil=l.time+1.65;
    this.prev=this.gate;this.gate=Math.min(c.length,this.gate+100);
    if(c.length-this.gate<35)this.gate=c.length;
    g.events.emit('activity',{state:'checkpoint',id:l.id,kind:c.info.kind,label:l.label});
  }
  get score(){return (this.live?.score??0)+this.drift;}
  private award(a:ActivityInfo,value:number,place=1){
    let medal=0;
    for(const cutoff of a.medals) if(a.unit==='time'?value<=cutoff:value>=cutoff)medal++;
    if(this.live && this.racers.length)medal=place===1?3:place===2 && this.racers.length>1?2:place<=3?1:0;
    this.game.events.emit('activity',{state:'finish',id:a.id,kind:a.kind,label:a.name,value,medal:medal as ActivityInfo['medal'],place});
    const saved=this.game.save.p.events[a.id];
    if(saved&&a.unit==='time'&&a.id===this.live?.id&&saved.best===value)saved.splits=this.samples.slice();
    this.refresh();this.game.save.flush();
  }
  private finish(){
    const g=this.game,l=this.live!,a=this.course!.info;
    l.phase='done';l.progress=1;
    const time=l.time+this.penalty;
    this.award(a,a.unit==='time'?time:a.unit==='kmh'?a.distance*3.6/Math.max(1,time):this.score,l.place);
    
    g.paused=true;g.mode='pause';g.input.context='ui';this.ui?.open('results');
  }
  update(dt:number){
    const g=this.game,p=g.player,l=this.live,c=this.course;
    if(!p||dt<=0)return;
    const s=p.state;
    if(g.mode==='drive'&&!l){
      if(this.intro>0){
        const prev=this.intro;this.intro-=dt;
        if(prev===15)this.ui?.toast('Welcome to '+currentMap.short,'WASD to drive   •   C for camera',undefined,3700);
        if(prev>=10&&this.intro<10)this.ui?.toast('Build a chain','Drift or pass close to earn nitro',undefined,3200);
        if(prev>=5&&this.intro<5)this.ui?.toast('Find a race','Esc  /  Events',undefined,3000);
      }
      if((this.tick-=dt)<=0){
        this.tick=0.10;this.offer=null;
        for(const a of this.all){
          const d=(a.poi.x-s.pos.x)**2+(a.poi.z-s.pos.z)**2;
          if(a.kind==='speedtrap'){
            if(d<18**2 && s.speed>27.77 && g.time>this.trapTime){
              this.trapTime=g.time+12;this.award(a,s.speed*3.6);this.ui?.toast('Speed trap',speedLabel(s.speed*3.6,g.settings.v.units==='mph'));
            }
          }else if(d<40**2&&s.speed<12)this.offer=a;
        }
        if(g.time>this.gasTime && s.speed<12 && s.damage.body>0){
          for(const poi of g.world!.data.pois)if(poi.kind==='gas'&&Math.hypot(poi.x-s.pos.x,poi.z-s.pos.z)<22){
            p.repair();g.events.emit('repaired',{how:'gas'});this.gasTime=g.time+6;this.ui?.toast('Repaired');break;
          }
        }
      }
      if(this.offer&&g.input.pressed('interact'))void this.start(this.offer.id);
      return;
    }
    if(!c||!l||g.mode!=='event'||l.phase!=='run')return;
    const road=c.at(this.along),gate=c.at(this.gate);
    const miss=Math.hypot(road.x-s.pos.x,road.z-s.pos.z);
    l.nextDist=Math.hypot(gate.x-s.pos.x,gate.z-s.pos.z);
    l.progress=Math.min(1,Math.max(0,Math.min(this.gate,this.along)/c.length));
    this.wrong=this.along>this.gate+8||miss>c.width+11||s.speed>4&&road.fx*s.fwd.x+road.fz*s.fwd.z<0;
    // The speed profile already includes upcoming corners and downhill braking distance.
    const warning=g.settings.v.brakeGuide&&c.info.kind!=='drag'&&!this.wrong;
    const limit=c.at(this.along+Math.max(5,s.speed*.55)).limit;
    this.brakeTo=warning&&s.speed>limit+(this.brakeActive?.5:2.2)?limit:0;
    if(this.brakeTo&&!this.brakeActive&&g.time>this.brakeSoundAt){
      this.brakeSoundAt=g.time+3;
      g.get<AudioApi>('audio')?.play('count',{bus:'ui',pitch:.65,gain:.48});
    }
    this.brakeActive=this.brakeTo>0;
    if(miss>65||this.along>this.gate+48||this.along<this.prev-80)this.reset();
  }
}
