import type { Game } from '../core/contracts/game.ts';
import { currentMap } from '../world/core/maps.ts';
import { IslandMap } from './map.ts';
import type { ActivitySystem } from '../gameplay/activities/activities.ts';
import type { GpsApi } from '../core/contracts/systems.ts';
import { formatTime, speedLabel, distance } from '../gameplay/activities/course.ts';

const number = new Intl.NumberFormat('en-US');
const point = (angle: number, r: number) => {
  const a = angle * Math.PI / 180;
  return `${120 + r * Math.cos(a)},${120 + r * Math.sin(a)}`;
};
const arc = (start: number, end: number, r: number) =>
  `M${point(start, r)} A${r} ${r} 0 ${end - start > 180 ? 1 : 0} 1 ${point(end, r)}`;

function dial(redline: number, max: number): string {
  const limit = 145 + 250 * redline / max;
  let marks = '';
  for (let i = 0; i <= max / 200; i++) {
    const a = 145 + 250 * i * 200 / max, major = i % 5 === 0;
    const color = a >= limit ? '#ff6454' : '#edeae4';
    marks += `<path d="M${point(a, 96)} L${point(a, major ? 86 : 92)}" stroke="${color}" stroke-width="${major ? 2 : 1}"/>`;
    if (major) {
      const [x, y] = point(a, 76).split(',');
      marks += `<text x="${x}" y="${+y + 4}" fill="${color}">${i / 5}</text>`;
    }
  }
  return `<defs><linearGradient id="rev-heat">
    <stop stop-color="#f7c05a"/><stop offset=".39" stop-color="#e77d4a"/><stop offset=".6" stop-color="#bc5b98"/><stop offset=".82" stop-color="#687ee9"/><stop offset="1" stop-color="#61ccfc"/>
  </linearGradient></defs>
  <circle cx="120" cy="120" r="113" fill="#0e1015" fill-opacity=".84" stroke="#ffffff55"/>
  <g fill="none" stroke-width="7">
    <path stroke="#454952" d="${arc(145,395,103)}"/>
    <path stroke="#bc3c36" d="${arc(limit,395,103)}"/>
    <path id="rev" stroke="url(#rev-heat)" pathLength="1000" stroke-dasharray="1000" d="${arc(145,395,103)}"/>
    <path stroke="#394c59" d="${arc(43,137,103)}"/>
    <path id="tank" stroke="#5ccdfc" pathLength="1000" stroke-dasharray="1000" d="${arc(43,137,103)}"/>
  </g>
  ${marks}
  <path id="needle" d="M183 120 231 116 231 124Z" fill="white"/>
  <text x="120" y="68" fill="#c7cbd0" font-size="9" letter-spacing="1">RPM × 1000</text>
  <text x="120" y="131" fill="white" font-size="59" font-style="italic" id="speed">0</text>
  <text x="120" y="150" fill="#eee" id="units" letter-spacing="2"></text>
  <path d="M101 162H143L137 190H95Z" fill="#edaf4e" id="shift"/>
  <text x="119" y="185" fill="#13141a" font-size="25" id="gear">1</text>
  <text x="120" y="208" fill="#7ddaff" font-size="10" letter-spacing="2">NITRO</text>`;
}

export class Hud {
  visible = true;
  private game: Game;
  private root: HTMLElement;
  readonly map: IslandMap;
  private mini: HTMLCanvasElement;
  private cluster: SVGSVGElement;
  private speed!: SVGTextElement;
  private gear!: SVGTextElement;
  private units!: SVGTextElement;
  private needle!: SVGPathElement;
  private rev!: SVGPathElement;
  private shift!: SVGPathElement;
  private tank!: SVGPathElement;
  private max = 0;
  private redline = 0;
  private rpm = 0;
  private nextMap = 0;
  private region: HTMLElement;
  private balance: HTMLElement;
  private race:HTMLElement;
  private signal:HTMLElement;
  private split:HTMLElement;
  private navigation:HTMLElement;
  private off: (() => void)[];

  constructor(game: Game, root: HTMLElement) {
    this.game = game;
    this.root = root;
    this.map = new IslandMap(game);
    root.innerHTML = `<div class="balance"></div>
      <div class="locator"><canvas width="320" height="320" aria-label="Local roads"></canvas><span></span></div>
      <svg class="dial" viewBox="0 0 240 240" text-anchor="middle" aria-label="Speed and engine instruments"></svg>
      <div class="chain" hidden><strong></strong><b></b><div></div><i></i></div>`;
    this.mini = root.querySelector('canvas')!;
    this.region = root.querySelector('.locator span')!;
    this.cluster = root.querySelector('svg')!;
    this.balance = root.querySelector('.balance')!;
    root.insertAdjacentHTML('beforeend','<div id="race" hidden><small></small><strong></strong><span></span><i></i><b hidden></b></div><div hidden id="signal"></div><div hidden id="navigation"></div>');
    this.race=root.querySelector('#race')!;
    this.signal=root.querySelector('#signal')!;
    this.split=this.race.querySelector('b')!;
    this.signal.onclick=()=>{if(this.game.mode==='drive')this.game.input.tap('interact');};
    this.navigation=root.querySelector('#navigation')!;
    const chain = root.querySelector<HTMLElement>('.chain')!;
    const label = chain.querySelector('div')!, points = chain.querySelector('strong')!;
    const mult = chain.querySelector('b')!, timer = chain.querySelector('i')!;
    this.off = [
      game.events.on('score', e => { label.textContent = e.label + '  +' + number.format(e.points); }),
      game.events.on('combo', e => {
        chain.hidden = !e.points;
        if (chain.hidden) { label.textContent = ''; return; }
        points.textContent = number.format(e.points);
        mult.textContent = ' ×' + e.mult.toFixed(1);
        timer.style.transform = 'scaleX(' + e.time + ')';
      }),
    ];
  }

  update(dt: number): void {
    const g = this.game, car = g.player;
    const race=g.get<ActivitySystem>('activities')?.live;
    const start=race&&(race.phase==='countdown'||race.time<.75);
    this.root.classList.toggle('minimal',!this.visible);
    const hide = !this.visible&&!start || !car || (g.mode !== 'drive' && g.mode !== 'event' && g.mode !== 'crash');
    if (this.root.hidden !== hide) this.root.hidden = hide;
    if (hide || !car) return;
    const s = car.state, engine = car.params.engine, mph = g.settings.v.units === 'mph';
    if (this.redline !== engine.redline) {
      this.redline = engine.redline;
      this.max = Math.ceil(Math.max(engine.limiter, engine.redline + 500) / 1000) * 1000;
      const svg = this.cluster;
      svg.innerHTML = dial(this.redline, this.max);
      this.speed = svg.querySelector('#speed')!;
      this.gear = svg.querySelector('#gear')!;
      this.units = svg.querySelector('#units')!;
      this.needle = svg.querySelector('#needle')!;
      this.rev = svg.querySelector('#rev')!;
      this.tank = svg.querySelector('#tank')!;
      this.shift = svg.querySelector('#shift')!;
    }
    this.rpm += (s.rpm - this.rpm) * (1 - Math.exp(-24 * dt));
    const revs = Math.min(1, this.rpm / this.max);
    this.needle.setAttribute('transform', 'rotate(' + (145 + 250 * revs).toFixed(1) + ' 120 120)');
    this.rev.style.strokeDashoffset = String(Math.round(1000 * (1 - revs)));
    this.tank.style.strokeDashoffset = String(Math.round(1000 * (1 - s.nitro)));
    this.shift.style.fill = s.rpm >= this.redline * 0.96 ? '#ff4532' : '';
    const speed = String(Math.round(s.speed * (mph ? 2.23694 : 3.6)));
    const gear = s.gear < 0 ? 'R' : s.gear === 0 ? 'N' : String(s.gear);
    if (this.gear.textContent !== gear) this.gear.textContent = gear;
    if (this.speed.textContent !== speed) this.speed.textContent = speed;
    if ((this.nextMap -= dt) <= 0) {
      this.nextMap = 1 / 20;
      this.missions();
      this.map.draw(this.mini);
      const w = g.world, p = g.save.p;
      const district = w?.data.districts[w.districtAt(s.pos.x, s.pos.z)]?.name ?? currentMap.name;
      if (this.region.textContent !== district) this.region.textContent = district;
      const balance = `LV ${p.level}   /   ${number.format(p.rep)} REP     ${number.format(p.cash)} CR`;
      if (this.balance.textContent !== balance) this.balance.textContent = balance;
      const unit = mph ? 'MPH' : 'KM/H';
      if (this.units.textContent !== unit) this.units.textContent = unit;
    }
  }

  private missions():void{
    const g=this.game,r=g.get<ActivitySystem>('activities'),l=r?.live,c=r?.course;
    let signal='';
    const mph=g.settings.v.units==='mph',pad=g.input.device==='gamepad',touch=this.root.parentElement?.classList.contains('touch');
    this.signal.classList.toggle('offer',!!r?.offer&&!l);
    this.signal.classList.remove('brake');
    if(r&&l&&c){
      const a=c.info;
      this.race.hidden=false;
      this.race.children[0].textContent=l.label;
      this.race.children[1].textContent=formatTime(l.time+r.penalty);
      const metric=l.field>1?'POS '+l.place+' / '+l.field:a.kind==='drift'?Math.round(r.score)+' PTS':a.kind==='speedzone'?speedLabel(Math.max(0,r.along)*3.6/Math.max(0.5,l.time+r.penalty),mph):Math.round(l.progress*100)+'%';
      this.race.children[2].textContent=metric+'   •   '+distance(l.nextDist,mph);
      const compared=r.split!==undefined&&a.unit==='time';
      this.split.hidden=l.phase!=='run'||!g.settings.v.splits||l.time>r.splitUntil;
      if(!this.split.hidden){
        const delta=r.split??0;
        this.split.textContent='Gate '+r.checkpoint+(compared?'   '+(delta<0?'−':'+')+Math.abs(delta).toFixed(2)+' s vs best':'   ✓')+(r.penalty?'   +'+r.penalty+' s penalty':'');
        this.split.className=compared?(delta<=0?'ahead':'behind'):'';
      }
      (this.race.children[3] as HTMLElement).style.transform='scaleX('+l.progress+')';
      if(l.phase==='countdown')signal=String(Math.min(3,Math.ceil(r.count)));
      else if(l.time<0.75)signal='GO';
      else if(r.wrong)signal=(r.along>r.gate+8?'Missed gate':'Off route')+'   /   '+(touch?'Reset':pad?'D-pad ↑':'R')+' to recover';
      else if(r.brakeTo>0){
        signal='Brake   /   '+speedLabel(r.brakeTo*3.6,mph);
        this.signal.classList.add('brake');
      }
      else if(r.gate===c.length)signal='Finish   '+distance(l.nextDist,mph);
      this.signal.classList.toggle('count',l.time<0.75);
    }else{
      this.race.hidden=true;this.signal.classList.remove('count');
      if(r?.offer && g.mode==='drive')signal=r.offer.name+'   /   '+(touch?'Tap to enter':pad?'B':'Enter');
    }
    this.signal.hidden=!signal;
    if(this.signal.textContent!==signal)this.signal.textContent=signal;
    const gps=g.get<GpsApi>('gps');
    this.navigation.hidden=!gps?.target;
    if(gps?.target){
      const turn=gps.turn;
      const units=(m:number)=>g.settings.v.units==='mph'?(m>300?(m/1609).toFixed(1)+' mi':Math.round(m*3.281)+' ft'):(m>=1000?(m/1000).toFixed(1)+' km':Math.round(m)+' m');
      const instruction=!gps.route?'Off road':!turn?'GPS':turn.kind==='arrive'?'Arriving':turn.kind==='uturn'?'↶ Turn around':(turn.kind==='left'?'↰ Left':turn.kind==='right'?'↱ Right':'↑ Ahead')+'  '+units(turn.dist);
      this.navigation.textContent=instruction+'\n'+gps.target.label+'   /   '+units(gps.remaining);
    }
  }

  dispose(): void { for (const fn of this.off) fn(); }
}
