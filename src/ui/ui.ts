import { currentMap, MAPS, switchMap } from '../world/core/maps.ts';
import type { Game } from '../core/contracts/game.ts';
import type { FlowApi, ScreenName, UiApi, VehiclesApi } from '../core/contracts/systems.ts';
import type { CameraSystem } from '../camera/camera.ts';
import type { AudioApi, GpsApi } from '../core/contracts/systems.ts';
import type { ActivitySystem } from '../gameplay/activities/activities.ts';
import type { ProgressSystem } from '../gameplay/progression.ts';
import type { Environment } from '../render/environment.ts';
import { routePreview } from './route-preview.ts';
import { display, distance, formatTime, speedLabel } from '../gameplay/activities/course.ts';
import { MEDAL_NAME } from '../gameplay/economy.ts';
import { defaultConfig } from '../vehicles/config.ts';
import { CARS } from '../vehicles/specs.ts';
import carCredits from '../../docs/credits/cars.json';
import trafficCredits from '../../docs/credits/traffic.json';
const credits = [...carCredits, ...trafficCredits];
import { GraphicsMenu } from './graphics.ts';
import { Hud } from './hud.ts';
import { workshop } from './workshop.ts';
import type { GarageSystem } from '../garage/garage.ts';
import type { RenderPipeline } from '../render/pipeline.ts';
import { touchControls } from './touch.ts';
import './ui.css';

type Command = () => void;
const carList = Object.values(CARS);
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const icon = '<svg width="26" height="18" viewBox="0 0 26 18" fill="none" stroke="currentColor" stroke-width="2.6"><path d="M0 9H24M15 1L23 9 15 17"/></svg>';

export class UiSystem implements UiApi {
  readonly name = 'ui';
  screen: ScreenName = 'none';
  hud!: Hud;
  private game!: Game;
  private root = document.createElement('div');
  private panel = document.createElement('section');
  private menu = document.createElement('nav');
  private curtain = document.createElement('div');
  private message = document.createElement('div');
  private touch = document.createElement('div');
  private release!: () => void;
  private timer = 0;
  private busy = false;
  private selected = 0;
  private buttons: HTMLButtonElement[] = [];
  private offs: (() => void)[] = [];
  private modal?: (value: boolean) => void;
  private opened = false;
  private device = '';
  private graphics=new GraphicsMenu();
  private statsPage=0;
  private eventPage = 0;
  private adjust = new Map<number,(dir:number)=>void>();

  init(game: Game): void {
    this.game = game;
    this.root.id = 'mr';
    this.panel.id = 'menus';
    this.message.id = 'notice';
    this.message.setAttribute('role', 'status');
    this.curtain.id = 'curtain';
    this.touch.id = 'touch';
    const instruments = document.createElement('div');
    instruments.id = 'instruments';
    this.panel.hidden = instruments.hidden = this.touch.hidden = this.message.hidden = true;
    this.root.append(instruments, this.touch, this.panel, this.message, this.curtain);
    document.body.append(this.root);
    this.hud = new Hud(game, instruments);
    this.release = touchControls(this.touch, game.input);
    this.offs.push(
      game.events.on('toast', e => this.toast(e.text, e.sub, e.icon, e.ms)),
      game.events.on('comboBank', e => this.toast(e.points.toLocaleString('en-US') + ' banked', '+' + e.cash + ' CR   /   +' + e.rep + ' REP')),
      game.events.on('comboLost', e => this.toast('Chain lost', e.points.toLocaleString('en-US') + ' points')),
    );
    // InputSystem dispatches Enter on the next frame. Suppress a second native button click.
    this.root.addEventListener('keydown', e => { if (e.code === 'Enter' && e.target instanceof HTMLButtonElement) e.preventDefault(); });
    window.addEventListener('blur', this.release);
  }

  private get flow(): FlowApi { return this.game.get<FlowApi>('flow')!; }

  private row(label: string, action: Command, hint = '', primary = false): HTMLButtonElement {
    const b = document.createElement('button'), title = document.createElement('span');
    title.textContent = label;
    b.append(title);
    if (primary) { b.className = 'primary'; b.insertAdjacentHTML('beforeend', icon); }
    else if (hint) { const val = document.createElement('small'); val.textContent = hint; b.append(val); }
    const i = this.buttons.length;
    b.onfocus = () => { this.selected = i; };
    b.onpointermove=e=>{if(e.pointerType==='mouse'&&document.activeElement!==b)b.focus({preventScroll:true});};
    b.onclick = () => {
      if (this.busy || this.game.input.context==='none') return;
      this.selected=i;
      this.game.events.emit('ui',{screen:this.screen,open:true});
      action();
    };
    this.menu.append(b);
    this.buttons.push(b);
    return b;
  }

  private focus(index: number): void {
    const n = this.buttons.length;
    if (n) {
      this.selected=(index+n)%n;
      this.buttons[this.selected].focus({preventScroll:true});
    }
  }

  private layout(title: string): void {
    this.buttons = [];
    this.selected = 0;
    this.panel.hidden = false;
    this.panel.className = this.screen;
    this.panel.innerHTML = `<div class="rail"><span>${currentMap.name}</span><span>Free drive</span></div>
      <div class="stack"><h1></h1><nav aria-label="Game menu"></nav></div>
      <footer></footer>`;
    if(this.screen==='events'||this.screen==='results'){
      const events=this.game.get<ActivitySystem>('activities')!.courses;
      this.panel.querySelector('.rail span:last-child')!.textContent=events.filter(c=>c.info.medal).length+' / '+events.length+' medals';
    }
    this.menu = this.panel.querySelector('nav')!;
    const header = this.panel.querySelector('h1')!;
    if (this.screen === 'title') header.innerHTML = '<img src="./assets/ui/metalrim.svg" alt="Metalrim">';
    else header.textContent = title;
    this.legend();
    const spec = this.game.player?.spec;
    if (spec && (this.screen === 'title' || this.screen === 'pause' || this.screen === 'starter')) {
      const info = document.createElement('aside');
      info.innerHTML = `<small>${spec.year} &nbsp; / &nbsp; ${spec.drive} &nbsp; / &nbsp; CLASS ${spec.cls}</small><strong>${spec.name}</strong>`;
      this.panel.append(info);
    }
  }

  /** Buttons to move for one step up or down: two in the two-column lists, except next to the wide last button. */
  private stride(dir: number): number {
    if (getComputedStyle(this.menu).display !== 'grid') return 1;
    const last = this.buttons.length - 1, i = this.selected;
    if (dir > 0) return i === last ? 1 : Math.min(2, last - i);
    return i < 2 ? i + 1 : i === last ? 1 : 2;
  }
  private legend(): void {
    const foot = this.panel.querySelector('footer');
    if (!foot) return;
    const pad = this.game.input.device === 'gamepad';
    this.device = this.game.input.device;
    foot.innerHTML = `<kbd>${pad ? 'D-pad' : '↑ ↓'}</kbd> Move <kbd>${pad ? 'A' : 'Enter'}</kbd> Select` +
      (this.screen === 'title' ? '' : `<kbd>${pad ? 'B' : 'Esc'}</kbd> Back`);
  }

  open(screen: ScreenName): void {
    this.modal?.(false);
    this.screen = screen;
    if (screen !== 'none') this.message.hidden = true;
    this.opened = true;
    this.adjust.clear();
    this.buttons = [];
    this.release();
    if (screen === 'none') {
      this.panel.hidden = true;
      this.panel.replaceChildren();
      return;
    }
    const g=this.game, settings = g.settings,mph=settings.v.units==='mph';
    const races=g.get<ActivitySystem>('activities'), progress=g.get<ProgressSystem>('progress');
    const sound=g.get<AudioApi>('audio'),env=g.get<Environment>('environment'),gps=g.get<GpsApi>('gps');
    const rerender=()=>{ const i=this.selected; this.open(screen);this.focus(i); };
    const slider=(label:string,hint:string,change:(dir:number)=>void)=>{
      const fn=(dir:number)=>{change(dir);rerender();};
      this.adjust.set(this.buttons.length,fn);
      const b=this.row(label,()=>fn(1),hint);
      const sub=b.querySelector('small')!;
      sub.className='adjust';
      sub.onpointerdown=e=>{e.stopPropagation();};
      sub.onclick=e=>{
        e.stopPropagation(); const r=sub.getBoundingClientRect();
        this.selected=this.buttons.indexOf(b);fn(e.clientX<r.left+r.width/2?-1:1);
      };
    };
    switch (screen) {
      case 'title':
      case 'pause': {
        const paused = screen === 'pause';
        this.layout(paused ? 'Paused' : '');
        this.row(paused ? 'Resume' : 'Drive', () => paused ? this.back() : void this.flow.drive(), '', true);
        if (paused && races?.live) {
          this.row('Restart',()=>void races.restart());
          this.row('Leave event',()=>{races.cancel();this.flow.pause(false);});
          this.row('Map',()=>this.open('map'));
        } else if (paused) {
          this.row('Map', () => this.open('map'));
          this.row('Reset to road', () => { this.game.get<VehiclesApi>('vehicles')?.resetToRoad(); this.back(); });
        } else this.row('Choose car', () => this.open('starter'), String(carList.length).padStart(2, '0') + ' cars');
        const destinations=()=>{
          if(!races?.live && races?.courses.length)this.row('Events',()=>this.open('events'),races.courses.length+' routes');
          if(!races?.live && g.get('garage'))this.row('Garage',()=>void this.flow.garage());
        };
        if(!paused){
          const next=MAPS[(MAPS.indexOf(currentMap)+1)%MAPS.length];
          this.row('Location',()=>switchMap(next.id),currentMap.name+'  ⇄');
        }
        if(!paused) destinations();
        this.row('Controls', () => this.open('controls'));
        this.row('Settings', () => this.open('settings'));
        if(paused) destinations();
        if(progress&&!races?.live)this.row('Driver record',()=>this.open('stats'),'LV '+progress.level);
        if (paused) this.row('Back to title', () => void this.flow.title());
        else this.row('Credits', () => this.open('credits'));
        break;
      }
      case 'stats': {
        this.layout('Driver record');
        races?.refresh();
        const p=g.save.p,s=p.stats,courses=races?.courses??[];
        const record=document.createElement('article');
        const rows=(items:[string,string|number][])=>items.map(([name,v])=>'<div><b>'+name+'</b><strong>'+v+'</strong></div>').join('');
        const page=this.statsPage;
        const fmt=(n:number)=>n.toLocaleString('en-US');
        const medals=(v:number)=>courses.filter(c=>c.info.medal===v).length;
        const pages=['Career','On the road','Events'];
        record.innerHTML='<small>LV '+progress!.level+' &nbsp; / &nbsp; '+fmt(p.rep)+' REP</small><h2>'+pages[page]+'</h2>'+
          (page===0?rows([['Balance',fmt(p.cash)+' CR'],['Cars owned',p.owned.length+' / '+carList.length],['Districts visited',p.visited.length],['Routes finished',courses.filter(c=>p.events[c.info.id]).length+' / '+courses.length],['Next level',progress!.repToNext?fmt(progress!.repToNext)+' REP':'Max']]):
          page===1?rows([['Distance',distance(s.km*1000,mph)],['Top speed',speedLabel(s.topSpeed*3.6,mph)],['Drifting',distance(s.drift*1000,mph)],['Best drift',fmt(s.bestDrift)+' pts'],['Best chain',fmt(s.bestCombo)+' pts'],['Near misses',fmt(s.nearMiss)]]):
          rows([['Gold',medals(3)],['Silver',medals(2)],['Bronze',medals(1)],['Radar records',races?.all.filter(a=>a.kind==='speedtrap'&&p.events[a.id]).length??0],['Finishes',courses.reduce((n,c)=>n+(p.events[c.info.id]?.plays??0),0)]]));
        this.panel.append(record);
        for(const [i,name] of pages.entries())this.row(name,()=>{this.statsPage=i;rerender();},i===page?'●':'');
        const next=courses.find(c=>c.info.medal===0)??courses.find(c=>c.info.medal!==3);
        if(next)this.row('Next challenge',()=>{this.eventPage=Math.floor(courses.indexOf(next)/4);this.open('events');this.focus(courses.indexOf(next)%4);});
        this.row('Back',()=>this.back());
        break;
      }
      case 'events': {
        this.layout('Events');
        races!.refresh();
        const courses=races!.courses,pages=Math.ceil(courses.length/4);
        const detail=document.createElement('article');this.panel.append(detail);
        const page=(dir:number)=>{this.eventPage=(this.eventPage+dir+pages)%pages;this.open('events');};
        for(const course of courses.slice(this.eventPage*4,this.eventPage*4+4)){
          const {info:a,rivals}=course;
          const b=this.row(a.name,()=>void races!.start(a.id),a.kind);
          const preview=()=>{
            detail.innerHTML=`<small>${a.kind} &nbsp; / &nbsp; ${distance(a.distance,mph)} &nbsp; / &nbsp; ${rivals?rivals+1+' drivers':'Solo'}</small>
            <h2>${a.name}</h2>${routePreview(course)}<p>${a.blurb}</p>
            <div><b>Gold</b><strong>${rivals?'1st place':display(a.medals[2],a.unit,mph)}</strong></div>
            <div><b>Reward</b><strong>${a.reward.toLocaleString('en-US')} CR</strong></div>
            <div><b>Best</b><strong>${g.save.p.events[a.id]?display(a.best,a.unit,mph):'—'}</strong></div>
            <small>${a.medal?MEDAL_NAME[a.medal]:'Enter to race'}</small>`;
          };
          if(this.buttons.length===1)preview();
          b.addEventListener('focus',preview);b.onpointerenter=preview;
          if(a.medal)b.dataset.medal=String(a.medal);
        }
        slider('Rival pace',settings.v.difficulty,dir=>{
          const choices=['relaxed','standard','expert'] as const;
          settings.set('difficulty',choices[(choices.indexOf(settings.v.difficulty)+dir+3)%3]);
        });
        slider('Page',`${this.eventPage+1} / ${pages}`,dir=>{this.eventPage=(this.eventPage+dir+pages)%pages;});
        this.row('Back',()=>this.back());
        this.adjust.set(-1,page);
        break;
      }
      case 'results': {
        const result=progress!.last!,a=races!.course!.info;
        const old=races!.previousBest,penalty=races!.penalty;
        const comparison=old===undefined?'':a.unit==='time'?(result.value<old?'Faster by ':result.value>old?'Slower by ':'Matched ')+formatTime(Math.abs(result.value-old)):'Previous '+display(old,a.unit,mph);
        this.layout(result.medal?MEDAL_NAME[result.medal]:'Finished');
        const detail=document.createElement('article');this.panel.append(detail);
        detail.innerHTML=`<small>${result.record?'Personal best':'Event complete'}</small><h2>${a.name}</h2>
        ${comparison?'<p class="difference">'+comparison+'</p>':''}
        <div><b>${a.unit==='time'?'Time':a.unit==='kmh'?'Average speed':'Score'}</b><strong>${display(result.value,a.unit,mph)}</strong></div>
        ${penalty?'<div><b>Penalty included</b><strong>+'+penalty+' s</strong></div>':''}
        ${races!.racers.length?'<div><b>Position</b><strong>'+result.place+' / '+races!.live!.field+'</strong></div>':''}
        <div><b>Best</b><strong>${display(result.best,a.unit,mph)}</strong></div>
        <div><b>Earned</b><strong>+${result.cash.toLocaleString('en-US')} CR</strong></div>
        <small>+${result.rep} REP &nbsp; / &nbsp; LV ${progress!.level}</small>`;
        this.row('Continue',()=>this.back(),'',true);
        this.row('Race again',()=>void races!.restart());
        this.row('More events',()=>{races!.cancel();this.open('events');});
        break;
      }
      case 'garage': {
        const garage=g.get<GarageSystem>('garage')!,p=progress!,cfg=garage.draft;
        const id=cfg.carId,owned=p.canDrive(id),quote=p.quote(cfg);
        const cr=(v:number)=>v.toLocaleString('en-US')+' CR';
        this.layout('Garage');
        this.panel.querySelector('.rail')!.innerHTML='<span>'+(p.sandbox?'Sandbox':'LV '+p.level+' &nbsp; / &nbsp; '+cr(p.cash))+'</span><span>'+(owned?'Personal build':'Loaner &nbsp; / &nbsp; Temporary build')+'</span>';
        workshop(garage,this.panel,slider);
        if(!owned){
          const deal=p.cars().find(c=>c.id===id)!;
          this.row('Buy car',async()=>{
            if(!await this.confirm('Buy car',garage.car!.spec.name+' · '+cr(deal.price)+' before parts','Buy car'))return;
            const r=p.buyCar(id);
            if(!r.ok)this.toast(r.why==='level'?'Requires level '+r.need:cr(r.need)+' needed');
            else {g.save.flush();this.open('garage');}
          },deal.locked?'LV '+deal.level:cr(deal.price));
        }
        this.row(owned?'Save & drive':'Test drive',async()=>{
          if(owned){
            if(!quote.ok){this.toast(quote.why==='level'?'Parts require level '+quote.level:cr(quote.short)+' needed');return;}
            if(quote.total&&!await this.confirm('Install parts',quote.items.length+' upgrades · '+cr(quote.total),'Install'))return;
            if(!p.purchase(cfg).ok)return;
            p.selectCar(id);g.save.flush();
          }
          this.busy=true;
          try{await g.player!.setConfig(structuredClone(cfg));await this.flow.leaveGarage();}
          finally{this.busy=false;}
        },owned?(quote.why==='level'?'LV '+quote.level:cr(quote.total)):'Free').classList.add('apply');
        this.row('Discard',()=>this.back());
        break;
      }
      case 'credits': {
        this.layout('Credits');
        const note = document.createElement('p');
        note.textContent = 'San Francisco is built from OpenStreetMap data (ODbL) and Terrarium elevation tiles. Models adapted for Metalrim with new materials, vehicle parts and detail levels.';
        this.menu.append(note);
        for (const credit of credits) {
          const link = new URL(credit.url);
          if (link.protocol !== 'https:') continue;
          this.row(credit.title, () => window.open(link.href, '_blank', 'noopener,noreferrer'), credit.author + ' ↗');
        }
        this.row('© OpenStreetMap contributors', () => window.open('https://www.openstreetmap.org/copyright', '_blank', 'noopener,noreferrer'), 'San Francisco map ↗');
        this.row('Creative Commons', () => window.open('https://creativecommons.org/licenses/by/4.0/', '_blank', 'noopener,noreferrer'), 'CC BY 4.0 ↗');
        this.row('Back', () => this.back());
        break;
      }
      case 'starter': {
        this.layout('Choose car');
        for (const spec of carList) {
          const b = this.row(spec.name, () => void this.choose(spec.id), spec.cls + '   /   ' + spec.drive);
          if (spec.id === this.game.player?.spec.id) b.classList.add('current');
        }
        this.row('Back', () => this.back());
        break;
      }
      case 'settings': {
        this.layout('Settings');
        const cycle = <K extends 'units' | 'minimap' | 'driving' | 'damage' | 'touch'>(key: K, label: string, options: (typeof settings.v)[K][]) => {
          this.row(label, () => {
            settings.set(key, options[(options.indexOf(settings.v[key]) + 1) % options.length]);
            const i = this.selected;
            this.open('settings');
            this.focus(i);
          }, settings.v[key] === 'kmh' ? 'km/h' : settings.v[key]);
        };
        this.row('Driving assists',()=>this.open('assists'),settings.v.driving);
        cycle('damage', 'Damage', ['visual','full','off']);
        cycle('units', 'Speed', ['kmh','mph']);
        cycle('minimap', 'Minimap', ['rotate','north']);
        cycle('touch', 'Touch controls', ['auto','on','off']);
        if(sound)this.row('Audio',()=>this.open('audio'),sound.radio.station==='off'?'Radio off':sound.radio.track?.artist??'Mixer');
        this.row('Graphics',()=>{this.graphics.start(g);this.open('graphics');},g.quality.name);
        this.row('Crowds & traffic',()=>this.open('crowds'));
        this.row('World',()=>this.open('world'));
        this.row('Back', () => this.back());
        break;
      }
      case 'audio': {
        this.layout('Audio');
        const radio=sound!.radio;
        slider('Station',radio.stations.find(s=>s.id===radio.station)!.name,dir=>{
          const i=radio.stations.findIndex(s=>s.id===radio.station);
          radio.setStation(radio.stations[(i+dir+radio.stations.length)%radio.stations.length].id);
        });
        for(const key of ['master','engine','music','sfx','ambience','ui'] as const){
          const v=Math.round(settings.v[key]*100);
          slider(key==='sfx'?'Effects':key,v+'%',dir=>settings.set(key,(v+dir*5+105)%105/100));
        }
        this.row('Back',()=>this.back());
        break;
      }
      case 'assists': {
        this.layout('Driving assists');
        const modes=['arcade','street','sim'] as const;
        slider('Handling',settings.v.driving,dir=>settings.set('driving',modes[(modes.indexOf(settings.v.driving)+dir+3)%3]));
        const toggle=(label:string,key:'abs'|'brakeGuide'|'splits'|'vibration')=>slider(label,settings.v[key]?'On':'Off',()=>settings.set(key,!settings.v[key]));
        slider('Transmission',settings.v.autoGear?'Auto':'Manual',()=>settings.set('autoGear',!settings.v.autoGear));
        slider('Steering speed',Math.round(settings.v.steerSens*100)+'%',dir=>settings.set('steerSens',Math.round(Math.max(.5,Math.min(1.5,settings.v.steerSens+dir*.1))*10)/10));
        toggle('ABS','abs');
        for(const [key,label] of [['tcs','Traction'],['esc','Stability'],['counterSteer','Countersteer']] as const){
          const n=Math.round(settings.v[key]*20);
          slider(label,n*5+'%',dir=>settings.set(key,(n+dir+21)%21/20));
        }
        toggle('Brake guide','brakeGuide');toggle('Split times','splits');toggle('Vibration','vibration');
        this.row('Back',()=>this.back());
        break;
      }
      case 'graphics': {
        this.layout('Graphics');
        this.graphics.draw(slider);
        this.row('Apply changes',()=>{this.graphics.apply(g);this.open('settings');this.toast('Graphics applied',g.quality.name,undefined,1200);},'',true);
        this.row('Back',()=>this.back());
        const aside=document.createElement('aside');
        aside.innerHTML='<small>Current • '+g.quality.name+'</small><strong>'+this.graphics.name+'</strong><p></p>';
        aside.querySelector('p')!.textContent=this.graphics.name==='realistic'?'Natural colour, softer highlights and detailed shadows. Best on a dedicated GPU.':'Use the section arrows for rendering and camera controls.';
        this.panel.append(aside);
        break;
      }
      case 'crowds': {
        this.layout('Crowds & traffic');
        for(const [key,label] of [['traffic','Moving traffic'],['parked','Parked cars'],['pedestrians','Pedestrians']] as const){
          const n=Math.round(settings.v[key]*4);
          slider(label,n?n*25+'%':'Off',dir=>settings.set(key,(n+dir+9)%9/4));
        }
        for(const [name,value] of [['Empty streets',0],['Default density',1],['Rush hour',2]] as const){
          this.row(name,()=>{for(const k of ['traffic','parked','pedestrians'] as const)settings.set(k,value);rerender();});
        }
        this.row('Back',()=>this.back());
        break;
      }
      case 'world': {
        this.layout('World');
        if(env){
          slider('Hour',String(Math.floor(env.hour)).padStart(2,'0')+':00',dir=>{env.hour=(Math.floor(env.hour)+dir+24)%24;});
          const types=['dynamic','clear','rain','fog','storm'] as const;
          slider('Weather',env.auto?'Dynamic':env.weather,dir=>{
            const i=env.auto?0:types.findIndex(t=>t===env.weather);
            const next=types[(i+dir+types.length)%types.length];
            settings.set('weather',next); env.auto=next==='dynamic'; if(next!=='dynamic')env.set(next);
          });
        }

        for(const key of ['crashCam','hud','sandbox'] as const)slider(key==='crashCam'?'Crash camera':key,settings.v[key]?'On':'Off',()=>{
          settings.set(key,!settings.v[key]); this.hud.visible=settings.v.hud;
        });
        this.row('Back',()=>this.back());
        break;
      }
      case 'controls': {
        this.layout('Controls');
        const guide = document.createElement('div');
        guide.className = 'guide';
        const rows = [['Accelerate / brake','W / S','RT / LT'],['Steer','A / D','Left stick'],['Handbrake','Space','A'],['Shift down / up','Q / E','LB / RB'],
          ['Nitro','Shift','X'],['Camera / rear view','C / B','Y / RS'],['Headlights','L','D-pad ←'],
          ['Reset car','R','D-pad ↑'],['Map / pause','M / Esc','View / Menu'],['Photo mode','F','D-pad ↓'],
          ['Radio / horn','T / H','D-pad → / LS'],['Garage / enter','G / Enter','B']];
        guide.innerHTML = rows.map(([name, keys, pad]) => `<span>${name}</span><b>${keys}</b><b>${pad}</b>`).join('');
        this.menu.append(guide);
        this.row('Back', () => this.back(), '', true);
        break;
      }
      case 'map': {
        this.layout('Map');
        const map = document.createElement('canvas');
        map.width = map.height = 1200;
        map.setAttribute('aria-label', 'North-up map with your position in blue');
        const atlas=this.hud.map,player=g.player!.state.pos;
        atlas.draw(map,true);this.panel.append(map);
        const info=document.createElement('p');
        const label=gps?.target?.label;
        info.textContent=races?.live?.label??(label?label+' • '+distance(gps!.remaining,mph):'Tap a marker or road to navigate. Drag to pan.');
        this.menu.append(info);
        if(currentMap.credit){
          const credit=document.createElement('small');
          credit.className='map-credit';credit.textContent=currentMap.credit;
          this.panel.append(credit);
        }
        const cycle=(n:number,i:number,dir:number)=>(i+dir+n)%n;
        const zoomIndex=this.buttons.length;
        const zoomText=()=>atlas.zoom+'×';
        slider('Zoom',zoomText(),dir=>{
          const old=atlas.zoom;
          atlas.zoom=2**cycle(4,Math.log2(old),dir);
          atlas.centre(old===1?player.x:atlas.x,old===1?player.z:atlas.z);
        });
        const route=(x:number,z:number,name:string)=>{
          gps?.set(x,z,name);
          atlas.centre(x,z);
        };
        atlas.bind(map,(x,z,r)=>{
          if(!gps||races?.live)return;
          const target=atlas.filtered.map(o=>({o,d:Math.hypot(o.x-x,o.z-z)})).sort((a,b)=>a.d-b.d)[0];
          if(target&&target.d<r)route(target.o.x,target.o.z,target.o.name);
          else{
            const hit={edge:0,x:0,y:0,z:0,heading:0,along:0,lateral:0,onRoad:false,dist:0};
            if(!g.world!.roads.nearest(x,z,Math.max(60,r),hit)){this.toast('Select a road on the map');return;}
            const spot=g.world!.roads.safeSpot(hit.x,hit.z,undefined,hit.y);
            if(Math.hypot(spot.x-x,spot.z-z)>Math.max(250,2*r)){this.toast('Select a road on the map');return;}
            route(spot.x,spot.z,g.world!.data.districts[g.world!.districtAt(spot.x,spot.z)]?.name??'Waypoint');
          }
          this.open('map');
        },()=>this.buttons[zoomIndex].querySelector('small')!.textContent=zoomText());
        if(gps&&!races?.live){
          const filters=['All','Events','Radar','Garage','Repairs','Views'];
          slider('Show',atlas.filter,dir=>{atlas.filter=filters[cycle(filters.length,filters.indexOf(atlas.filter),dir)];atlas.zoom=1;atlas.centre(0,0);});
          const list=atlas.filtered.sort((a,b)=>Math.hypot(a.x-player.x,a.z-player.z)-Math.hypot(b.x-player.x,b.z-player.z));
          const i=list.findIndex(o=>o.name===label);
          if(list.length)slider('Destination',i===-1?'Select':(i+1)+' / '+list.length,dir=>{
            const item=list[i===-1?(dir>0?0:list.length-1):cycle(list.length,i,dir)];
            route(item.x,item.z,item.name);
          });
          if(gps.target){
            const e=races?.courses.find(c=>c.info.name===label);
            if(e)this.row('Start event',()=>void races!.start(e.info.id));
            this.row('Clear waypoint',()=>{gps.clear();this.open('map');});
          }
        }
        const key=document.createElement('div');key.className='map-key';
        key.innerHTML='<span>Events</span><span>Radar</span><span>Garage</span><span>Repairs</span><span>Views</span>';
        this.panel.append(key);
        this.row('Find me',()=>{atlas.zoom=4;atlas.centre(player.x,player.z);this.open('map');});
        this.row('Resume', () => this.flow.pause(false), '', true);
        break;
      }
      case 'photo': {
        this.panel.hidden = false;
        this.panel.className = 'photo';
        this.panel.innerHTML = '<nav aria-label="Photo controls"></nav>';
        this.menu = this.panel.querySelector('nav')!;
        const orbit = this.game.get<CameraSystem>('camera')?.orbit;
        if (orbit) {
          this.row('↺', () => { orbit.yaw -= 0.25; }).ariaLabel = 'Orbit left';
          this.row('↻', () => { orbit.yaw += 0.25; }).ariaLabel = 'Orbit right';
          this.row('−', () => { orbit.dist = Math.min(22, orbit.dist + 1); }).ariaLabel = 'Zoom out';
          this.row('+', () => { orbit.dist = Math.max(2, orbit.dist - 1); }).ariaLabel = 'Zoom in';
        }
        this.row('Save PNG',async()=>{
          this.busy=true;
          try{
            const blob=await g.get<RenderPipeline>('render')!.capture();
            const a=document.createElement('a');
            a.download='MetalRim-'+Date.now()+'.png';a.href=URL.createObjectURL(blob);
            a.click();setTimeout(()=>URL.revokeObjectURL(a.href),8000);
          }catch{this.toast('Photo export failed');}finally{this.busy=false;}
        });
        this.row('Resume', () => this.back());
        break;
      }
      default: this.open(this.game.paused ? 'pause' : 'title'); return;
    }
    this.focus(screen === 'starter' ? Math.max(0, carList.findIndex(c => c.id === this.game.player?.spec.id)) : 0);
  }

  private async choose(id: string): Promise<void> {
    const g = this.game, vehicles = g.get<VehiclesApi>('vehicles');
    if (!vehicles || id === g.player?.spec.id) return this.back();
    // The title fleet is on loan. A test drive must never grant ownership or spend credits.
    this.busy = true;
    const paused = g.paused;
    g.paused = true;
    this.panel.setAttribute('aria-busy', 'true');
    try {
      await vehicles.changePlayerCar(g.save.p.cars[id] ?? defaultConfig(CARS[id]));
      g.get<ProgressSystem>('progress')?.selectCar(id);
      this.open('title');
    } catch (err) {
      console.error(err);
      this.toast('Could not load ' + CARS[id].name, 'Choose another car');
    } finally {
      g.paused = paused;
      this.busy = false;
      this.panel.removeAttribute('aria-busy');
    }
  }

  back(): void {
    if (this.modal) this.modal(false);
    else if(this.screen==='garage')void this.flow.leaveGarage();
    else if(['audio','world','graphics','crowds','assists'].includes(this.screen))this.open('settings');
    else if(this.screen==='results'){this.game.get<ActivitySystem>('activities')?.cancel();this.flow.pause(false);}
    else if (this.screen === 'photo') this.flow.photo(false);
    else if (this.screen === 'pause' || this.screen === 'map') this.flow.pause(false);
    else if (this.screen !== 'title' && this.screen !== 'none') this.open(this.game.paused ? 'pause' : 'title');
  }

  toast(text: string, sub?: string, _icon?: string, ms = 2600): void {
    this.message.textContent = text;
    if (sub) { const small = document.createElement('small'); small.textContent = sub; this.message.append(small); }
    this.message.hidden = false;
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => { this.message.hidden = true; }, ms);
  }

  async fade(to: 0 | 1, ms: number): Promise<void> {
    // Boot already covers the first transition.
    if (document.getElementById('boot') || reduced()) ms = 0;
    this.curtain.style.transitionDuration = ms + 'ms';
    this.curtain.style.opacity = String(to);
    this.curtain.style.pointerEvents = to ? 'auto' : 'none';
    if (ms) await new Promise(resolve => setTimeout(resolve, ms));
  }

  confirm(title: string, text: string, ok = 'Confirm', cancel = 'Cancel'): Promise<boolean> {
    this.modal?.(false);
    const from = this.screen;
    this.layout(title);
    const p = document.createElement('p');
    p.textContent = text;
    this.menu.append(p);
    return new Promise(resolve => {
      this.modal = value => { this.modal = undefined; this.open(from); resolve(value); };
      this.row(cancel, () => this.modal?.(false));
      this.row(ok, () => this.modal?.(true));
      this.focus(0);
    });
  }

  update(): void { this.opened = false; }
  lateUpdate(dt: number): void {
    const g = this.game, input = g.input, touch = g.settings.v.touch;
    this.hud.update(dt);
    this.touch.classList.toggle('manual',!g.settings.v.autoGear);
    const show = (g.mode === 'drive' || g.mode === 'event') && (touch === 'on' || (touch === 'auto' && navigator.maxTouchPoints > 0));
    if (this.touch.hidden === show) { this.touch.hidden = !show; this.root.classList.toggle('touch', show); }
    // Flow processes pause/map/photo during update. Never reuse the opening edge to close a menu.
    if (this.opened || this.busy || this.panel.hidden || input.context !== 'ui') return;
    if (this.device !== input.device) this.legend();
    if (input.pressed('uiBack') || (g.mode === 'pause' && input.pressed('pause')) ||
        (this.screen === 'map' && input.pressed('map')) || (this.screen === 'photo' && input.pressed('photo'))) this.back();
    else if((input.pressed('uiLeft')||input.pressed('uiRight')) && (this.adjust.has(this.selected)||this.adjust.has(-1))) (this.adjust.get(this.selected)??this.adjust.get(-1))!(input.pressed('uiLeft')?-1:1);
    else if (input.pressed('uiUp')) this.focus(this.selected - this.stride(-1));
    else if (input.pressed('uiLeft')) this.focus(this.selected - 1);
    else if (input.pressed('uiDown')) this.focus(this.selected + this.stride(1));
    else if (input.pressed('uiRight')) this.focus(this.selected + 1);
    else if (input.pressed('uiOk')) this.buttons[this.selected]?.click();
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.release();
    window.removeEventListener('blur', this.release);
    for (const off of this.offs) off();
    this.hud.dispose();
    this.root.remove();
  }
}
