import type { Game } from '../core/contracts/game.ts';
import type { AudioApi, CameraApi, SoundLoop, SoundOptions, TrafficApi } from '../core/contracts/systems.ts';
import type { VehicleParams } from '../core/contracts/vehicle.ts';
import { G } from '../render/globals.ts';
import { EngineVoice } from './engine/voice.ts';

const stations = [
  { id:'night', name:'Neon FM', title:'Low Orbit', bpm:120, trim:1.02 },
  { id:'rush', name:'Velocity', title:'Saltwater', bpm:174, trim:0.54 },
  { id:'off', name:'Off', title:'', bpm:0, trim:0 },
];
type Bus = NonNullable<SoundOptions['bus']>;
type Layer = { gain: GainNode; pitch: AudioParam; pan: StereoPannerNode; source: AudioScheduledSourceNode };
const clamp = (n:number) => Math.min(1,Math.max(0,n));
const target = (p:AudioParam,v:number,t:number,k=0.045) => { if(Number.isFinite(v)) p.setTargetAtTime(v,t,k); };
const url = (id:string) => new URL('assets/audio/'+id+'.mp3',document.baseURI).href;

export class AudioSystem implements AudioApi {
  readonly name = 'audio';
  private g!: Game;
  private ctx?: AudioContext;
  private master!: GainNode;
  private bus = {} as Record<Bus,GainNode>;
  private voice?: EngineVoice;
  private params?: VehicleParams;
  private noise!: AudioBuffer;
  private beds: Layer[] = [];
  private samples = new Map<string,AudioBuffer>();
  private looping = new Map<SoundLoop,Layer>();
  private music = new Audio();
  private trackGain!: GainNode;
  private impactTime = -1;
  private scrapeUntil = 0;
  private duckUntil = 0;
  private damp = 1;
  private count = 0;
  private paused = false;
  private off: (()=>void)[] = [];
  private listener = new AbortController();
  private station = stations[0];
  readonly radio: AudioApi['radio'] = {
    station:'night', track:null, beat:0, energy:0, stations,
    next:()=>this.tune(stations[(stations.indexOf(this.station)+1)%stations.length].id,true),
    setStation:id=>this.tune(id,true),
  };
  get ready():boolean { return this.ctx?.state === 'running'; }

  init(g:Game):void {
    this.g=g;
    this.station=stations.find(s=>s.id===g.settings.v.radio) ?? stations[0];
    this.radio.station=this.station.id;
    const signal=this.listener.signal;
    for (const key of ['pointerdown','keydown','touchend']) window.addEventListener(key,()=>{ if (!this.ready) void this.unlock(); },{capture:true,signal});
    document.addEventListener('visibilitychange',()=>{
      if(document.hidden) { this.music.pause(); void this.ctx?.suspend(); }
      else if(this.ctx) void this.unlock();
    },{signal});
    const e=g.events;
    this.off.push(
      e.on('backfire',v=>this.voice?.bang(v.strength)),
      e.on('blowoff',v=>this.voice?.blowoff(v.strength)),
      e.on('shift',()=>this.play('shift')),
      e.on('land',v=>{ if(v.speed>1) this.play('thud',{gain:clamp(v.speed/9)}); }),
      e.on('nearMiss',v=>this.hitNoise(0.34,0.45,1550,240,-v.side*0.85)),
      e.on('scrape',e=>{ if(e.id===g.player?.id) this.scrapeUntil=g.time+0.12; }),
      e.on('impact',e=>{
        if(e.id!==g.player?.id || g.mode==='title' || e.info.dv<0.85 || g.time<this.impactTime) return;
        this.impactTime=g.time+0.18;
        const strength=clamp(e.info.dv/8);
        this.play('thud',{gain:strength});
        if(e.info.dv>2.2) this.play(e.info.dv>10?'glass':'crush',{gain:strength,pitch:0.85+Math.random()*0.22});
        if(e.info.dv>6) this.duck(0.65,700);
      }),
      e.on('nitro',v=>{ if(v.on) this.hitNoise(0.54,0.55,320,4200); }),
      e.on('horn',v=>{const car=g.get<TrafficApi>('traffic')?.views.find(c=>c.id===v.id); if(v.on && car) this.play('horn',{pos:car.pos});}),
      e.on('comboBank',()=>this.play('bank',{bus:'ui'})),
      e.on('countdown',v=>this.play(v.n?'count':'go',{bus:'ui'})),
      e.on('activity',v=>{ if(v.state==='checkpoint') this.play('gate',{bus:'ui'}); if(v.state==='finish') this.play('go',{bus:'ui'}); }),
      e.on('ui',()=>this.play('click',{bus:'ui'})),
    );
  }

  async unlock():Promise<void>{
    if(document.hidden || !window.AudioContext) return;
    if(!this.ctx) {
      const c=this.ctx=new AudioContext({latencyHint:'interactive'});
      this.master=c.createGain();
      const compressor=c.createDynamicsCompressor();
      compressor.threshold.value=-8; compressor.knee.value=5; compressor.ratio.value=15;
      compressor.attack.value=0.002; compressor.release.value=0.16;
      this.master.connect(compressor).connect(c.destination);
      this.master.gain.value=this.g.settings.v.master;
      for(const key of ['engine','sfx','ambience','music','ui'] as const) {
        this.bus[key]=c.createGain(); this.bus[key].gain.value=this.g.settings.v[key];
        this.bus[key].connect(this.master);
      }
      this.noise=c.createBuffer(1,c.sampleRate*3,c.sampleRate);
      const data=this.noise.getChannelData(0);
      for(let i=0;i<data.length;i++) data[i]=Math.random()*2-1;
      this.beds=[this.layer(450,0.8,'ambience'),this.layer(220),this.layer(820,11),this.layer(5000,1,'ambience'),
        this.layer(1550,1.3),this.layer(2200),this.layer(380,0,'sfx','triangle'),this.layer(475,0,'sfx','sine'),
        this.layer(85,0,'sfx','triangle')];
      for(const id of ['crush','glass']) {
        void fetch(url(id)).then(r=>r.arrayBuffer()).then(a=>c.decodeAudioData(a)).then(b=>this.samples.set(id,b)).catch(()=>{});
      }
      this.trackGain=c.createGain();
      c.createMediaElementSource(this.music).connect(this.trackGain).connect(this.bus.music);
      this.music.loop=true;
      this.tune(this.station.id,false);
    }
    if(this.station.trim && this.music.paused) void this.music.play().catch(()=>{});
    if(!this.ready) await this.ctx.resume().catch(()=>{});
  }

  private tune(id:string,notify:boolean):void {
    const s=this.station=stations.find(x=>x.id===id)??stations[0];
    this.radio.station=s.id;
    this.radio.track=s.trim?{title:s.title,artist:s.name}:null;
    if(this.ctx){
      this.music.pause();
      if(s.trim){
        this.music.src=url(s.id);
        this.trackGain.gain.value=s.trim;
        void this.music.play().catch(()=>{});
      }
    }
    if(notify){
      this.g.settings.set('radio',s.id);
      this.g.events.emit('toast',{text:s.trim?s.name:'Radio off',sub:s.title,ms:1800});
    }
  }

  private layer(hz:number,q=1,bus:Bus='sfx',wave?:OscillatorType):Layer {
    const c=this.ctx!,gain=c.createGain(),pan=c.createStereoPanner();
    gain.gain.value=0; gain.connect(pan).connect(this.bus[bus]);
    if(wave){
      const source=c.createOscillator(); source.type=wave; source.frequency.value=hz; source.connect(gain); source.start();
      return {source,gain,pan,pitch:source.frequency};
    }
    const source=c.createBufferSource(),filter=c.createBiquadFilter();
    source.loop=true; source.buffer=this.noise;
    filter.type='bandpass'; filter.frequency.value=hz; filter.Q.value=q;
    source.connect(filter).connect(gain);
    source.start(0,Math.random()*2.9);
    return {source,gain,pan,pitch:filter.frequency};
  }

  private hitNoise(seconds:number,volume:number,from:number,to:number,pan=0,delay=0):void {
    if(!this.ctx || this.count>=20) return;
    const l=this.layer(from,0.8),t=this.ctx.currentTime+delay;
    l.pan.pan.value=pan;
    l.pitch.setValueAtTime(from,t).exponentialRampToValueAtTime(to,t+seconds);
    this.pulse(l.source,l.gain,volume,t,seconds);
  }
  private pulse(src:AudioScheduledSourceNode,g:GainNode,v:number,t:number,dur:number):void{
    this.count++;
    g.gain.setValueAtTime(0,t).linearRampToValueAtTime(Math.max(0.0001,v),t+0.008).exponentialRampToValueAtTime(0.0001,t+dur);
    src.onended=()=>{ this.count--; src.disconnect(); g.disconnect(); };
    src.stop(t+dur+0.02);
  }

  play(name:string,o:SoundOptions={}):void{
    const c=this.ctx; if(!c || this.count>=20) return;
    const t=c.currentTime+(o.delay??0),bus=this.bus[o.bus??'sfx'],v=(o.gain??1)/(1+(o.pos?.distanceTo(this.g.camera.position)??0)/14);
    const b=this.samples.get(name);
    if(b){
      const s=c.createBufferSource(),g=c.createGain(); s.buffer=b; s.playbackRate.value=o.pitch??1;
      g.gain.value=v*1.3; s.connect(g).connect(bus); this.count++;
      s.onended=()=>{ this.count--; s.disconnect(); g.disconnect(); }; s.start(t); return;
    }
    if(name==='thunder') return this.hitNoise(3,v*1.4,180,36,0,o.delay);
    if(name==='shift' || name==='thud') this.hitNoise(0.18,v*(name==='shift'?0.12:0.55),880,125);
    const [hz,end,duration,amp]=name==='thud'?[118,35,0.4,0.46]:name==='shift'?[160,65,0.12,0.12]:
      name==='horn'?[375,375,0.75,0.16]:name==='count'?[720,720,0.26,0.17]:name==='go'?[1320,1320,0.62,0.15]:
      name==='bank'?[600,1550,0.32,0.09]:name==='gate'?[1100,1400,0.22,0.09]:[950,340,0.075,0.10];
    const osc=c.createOscillator(),g=c.createGain();
    osc.type=name==='horn'?'triangle':'sine';
    osc.frequency.setValueAtTime(hz,t).exponentialRampToValueAtTime(end,t+duration);
    osc.connect(g).connect(bus); osc.start(t); this.pulse(osc,g,v*amp,t,duration);
  }

  loop(name:string,o:SoundOptions={}):SoundLoop{
    const handle:SoundLoop={gain:o.gain??1,pitch:o.pitch??1,pos:o.pos??null,stop:(fade=0.1)=>{
      const l=this.looping.get(handle); if(!l) return;
      this.looping.delete(handle);
      const t=this.ctx!.currentTime;
      target(l.gain.gain,0,t,Math.max(0.005,fade/4)); l.source.stop(t+fade+0.03);
    }};
    if(this.ctx && this.looping.size<6) this.looping.set(handle,this.layer(name==='rain'?5000:500,1,o.bus));
    return handle;
  }

  duck(amount:number,ms:number):void { this.damp=1-clamp(amount); this.duckUntil=performance.now()+ms; }

  update(_dt:number,real:number):void {
    const g=this.g,s=g.settings.v,car=g.player;
    if(g.input.pressed('radio')) this.radio.next();
    if(g.input.device==='gamepad' && !this.ctx) void this.unlock();
    const c=this.ctx;
    if(!c || !car || !this.ready) return;
    const t=c.currentTime,p=car.state,drive=g.mode==='drive'||g.mode==='event'||g.mode==='crash';
    const duck=performance.now()<this.duckUntil?this.damp:1;
    target(this.master.gain,s.master,t);
    target(this.bus.engine.gain,s.engine*(drive?1:g.mode==='title'?0.45:g.mode==='garage'?0.28:0.045)*duck,t);
    target(this.bus.music.gain,s.music*(drive?0.85:0.62)*duck,t,0.15);
    target(this.bus.sfx.gain,s.sfx*(drive?1:0.04),t);
    target(this.bus.ambience.gain,s.ambience*(drive?1:0.18),t);
    target(this.bus.ui.gain,s.ui,t);
    if(!this.voice){
      this.voice=new EngineVoice(c,car.params,{config:car.config,pops:'events'});
      this.voice.output.connect(this.bus.engine); this.params=car.params;
    } else if(this.params!==car.params){
      this.params=car.params; this.voice.setSpec(car.params,car.config);
    }
    const view=g.get<CameraApi>('camera')?.mode==='cockpit';
    this.voice.update(p,view?'interior':'exterior',view?1.2:3.1,0.9+g.timeScale*0.1,real,g.camera.position);
    const speed=clamp(p.speed/68),rain=G.rain.value;
    let slip=0,rough=0;
    for(const w of p.wheels) if(w.grounded){ slip=Math.max(slip,w.slide); if(w.surface>5) rough+=0.25; }
    this.level(0,0.022+speed*speed*(view?0.22:0.5),290+speed*510);
    this.level(1,speed*(0.31+rough*0.43+G.wet.value*0.15),155+speed*360+rough*540);
    this.level(2,clamp((slip-1.7)/7)*(1-rough*0.85)*0.58,790+slip*8+Math.sin(t*31)*26);
    this.level(3,rain*0.17,4500);
    this.level(4,p.nitroOn?0.41:0,1450+speed*1200);
    this.level(5,g.time<this.scrapeUntil?0.46:0,1950+speed*740);
    this.level(6,drive && g.input.held('horn')?0.18:0,375);
    this.level(7,drive && g.input.held('horn')?0.105:0,469);
    let best=45,pan=0,freq=90;
    const cars=g.get<TrafficApi>('traffic')?.views;
    if(cars) for(const other of cars) {
      const d=other.pos.distanceTo(p.pos);
      if(d>=best) continue;
      best=d;
      const x=(other.pos.x-p.pos.x)/(d+0.1),z=(other.pos.z-p.pos.z)/(d+0.1);
      pan=-x*p.left.x-z*p.left.z;
      const closing=(p.vel.x-other.vel.x)*x+(p.vel.z-other.vel.z)*z;
      freq=(70+other.vel.length()*2.8)*(1+closing/345);
    }
    this.level(8,0.15*(1-best/45)**2,freq);
    target(this.beds[8].pan.pan,pan,t);
    for(const [h,l] of this.looping){
      target(l.gain.gain,h.gain/(1+(h.pos?.distanceTo(g.camera.position)??0)/12),t);
      target(l.pitch,h.pitch*500,t);
    }
    this.radio.beat=(this.music.currentTime*this.station.bpm/60)%1;
    this.radio.energy=this.music.paused?0:Math.exp(-6*this.radio.beat)*s.music;
  }
  private level(i:number,v:number,hz:number):void{
    const l=this.beds[i],t=this.ctx!.currentTime;
    target(l.gain.gain,v,t); target(l.pitch,Math.max(25,hz),t,0.025);
  }
  dispose():void{
    this.listener.abort(); for(const f of this.off) f();
    this.music.pause(); this.voice?.dispose(); void this.ctx?.close();
  }
}
