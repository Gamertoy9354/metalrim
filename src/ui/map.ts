import type { Game } from '../core/contracts/game.ts';
import type { ActivitySystem } from '../gameplay/activities/activities.ts';
import type { GpsSystem } from '../gameplay/gps.ts';
import type { World } from '../world/core/world.ts';
import { HALF, TN, type Island } from '../world/core/data.ts';

/** Biomes shown as parks on the map of a real city: grass, dry grass, forest. */
const GREEN = [2, 3, 4];
// Bake once from the same heightfield and road samples as the streaming world.
// The HUD then only needs a rotating crop, even in dense city blocks.
function atlas(I: Island): HTMLCanvasElement {
  const sheet = document.createElement('canvas');
  sheet.width = sheet.height = 2048;
  const ctx = sheet.getContext('2d')!;
  const size = TN - 1, land = document.createElement('canvas');
  land.width = land.height = size;
  const l = land.getContext('2d')!, image = l.createImageData(size, size);
  for (let z = 0; z < size; z++) for (let x = 0; x < size; x++) {
    const j = z * TN + x, i = (z * size + x) * 4;
    const h = I.h[j], hill = Math.max(-10, Math.min(22, (h - I.h[j + TN + 1]) * 0.08));
    image.data[i] = h > 0 ? 35 + hill : 12;
    image.data[i + 1] = h > 0 ? 42 + hill : 24;
    image.data[i + 2] = h > 0 ? 50 + hill : 36;
    if (h > 0 && I.city && GREEN.includes(I.biome[j])) { image.data[i] -= 6; image.data[i + 1] += 20; image.data[i + 2] -= 6; }
    image.data[i + 3] = 255;
  }
  l.putImageData(image, 0, 0);
  ctx.drawImage(land, 0, 0, sheet.width, sheet.height);
  ctx.scale(sheet.width / (2 * HALF), sheet.height / (2 * HALF));
  ctx.translate(HALF, HALF);
  const paths = [new Path2D(), new Path2D(), new Path2D()];
  for (let e = 0; e < I.ne; e++) {
    const kind = I.profiles[I.ep[e]].cls;
    const path = paths[kind === 'highway' ? 2 : kind === 'avenue' || kind === 'ramp' ? 1 : 0];
    const start = I.es[e] * 3, end = start + I.ec[e] * 3;
    path.moveTo(I.pts[start], I.pts[start + 2]);
    for (let k = start + 3; k < end; k += 3) path.lineTo(I.pts[k], I.pts[k + 2]);
  }
  ctx.lineCap = ctx.lineJoin = 'round';
  paths.forEach((path, i) => {
    ctx.strokeStyle = ['#88919e', '#e6e2d8', '#edb159'][i];
    ctx.lineWidth = [9, 14, 18][i];
    ctx.stroke(path);
  });
  return sheet;
}

export class IslandMap {
  zoom=1;
  x=0;z=0;
  filter='All';
  get places(){
    const g=this.game,a=g.get<ActivitySystem>('activities');
    if(a?.live)return [];
    const list=(a?.all??[]).map(e=>({x:e.poi.x,z:e.poi.z,name:e.name,group:e.kind==='speedtrap'?'Radar':'Events',color:e.kind==='speedtrap'?'#ff8269':'#f6b549',id:e.id}));
    for(const p of g.world?.data.pois??[]){
      const group=p.kind==='gas'?'Repairs':p.kind==='garage'?'Garage':p.kind==='view'?'Views':'';
      if(group)list.push({x:p.x,z:p.z,name:p.name||group,group,color:group==='Repairs'?'#56f3ad':group==='Garage'?'#b9a0ff':'#9fe3ff',id:p.id});
    }
    return list;
  }
  get filtered(){return this.places.filter(p=>this.filter==='All'||p.group===this.filter);}
  centre(x:number,z:number){
    const limit=HALF-HALF/this.zoom;
    this.x=Math.max(-limit,Math.min(limit,x));this.z=Math.max(-limit,Math.min(limit,z));
  }
  bind(canvas:HTMLCanvasElement,select:(x:number,z:number,r:number)=>void,changed:()=>void){
    const coords=(e:MouseEvent)=>{
      const b=canvas.getBoundingClientRect(),k=2*HALF/(b.width*this.zoom);
      return {x:this.x+(e.clientX-b.left-b.width/2)*k,z:this.z+(e.clientY-b.top-b.height/2)*k,k};
    };
    let drag:ReturnType<typeof coords>|undefined,move=false;
    canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);drag=coords(e);move=false;};
    canvas.onpointermove=e=>{
      if(!drag||!canvas.hasPointerCapture(e.pointerId))return;
      const q=coords(e);
      if(!move&&Math.hypot(drag.x-q.x,drag.z-q.z)<q.k*5)return;
      move=true;this.centre(this.x+drag.x-q.x,this.z+drag.z-q.z);this.draw(canvas,true);
    };
    canvas.onpointerup=e=>{
      if(!drag)return;drag=undefined;
      if(!move){const q=coords(e);select(q.x,q.z,q.k*16);}
    };
    canvas.onpointercancel=()=>drag=undefined;
    canvas.onwheel=e=>{
      e.preventDefault();
      const q=coords(e);this.zoom=Math.max(1,Math.min(8,this.zoom*(e.deltaY<0?2:.5)));
      const after=coords(e);this.centre(this.x+q.x-after.x,this.z+q.z-after.z);
      this.draw(canvas,true);changed();
    };
  }
  private sheet?: HTMLCanvasElement;
  private game: Game;
  constructor(game: Game) {
    this.game = game;
    const island = game.get<World>('world')?.I;
    if (island) this.sheet = atlas(island);
  }

  draw(canvas: HTMLCanvasElement, full = false): void {
    const sheet = this.sheet, s = this.game.player?.state;
    if (!s || !sheet) return;
    const ctx = canvas.getContext('2d')!, w = canvas.width, half = w / 2;
    const rotate = !full && this.game.settings.v.minimap === 'rotate';
    const angle = rotate ? Math.PI + s.yaw : 0;
    const scale = full ? half / HALF * this.zoom : half / (210 + Math.min(190, s.speed * 3));
    ctx.fillStyle = '#0c1824';
    ctx.fillRect(0, 0, w, w);
    ctx.save();
    ctx.translate(half, half);
    ctx.rotate(angle);
    ctx.scale(scale, scale);
    ctx.translate(full?-this.x:-s.pos.x,full?-this.z:-s.pos.z);
    ctx.drawImage(sheet, -HALF, -HALF, 2 * HALF, 2 * HALF);
    if(full&&this.zoom>=2){
      // Draw street names at road scale without obscuring the island overview.
      const I=this.game.get<World>('world')!.I,occupied=new Set<number>(),labels=new Set<string>();
      ctx.fillStyle='#dee4ed';ctx.strokeStyle='#101826';ctx.lineWidth=5/scale;ctx.textAlign='center';
      ctx.font='bold '+(17/scale)+'px Arial';
      for(let e=0;e<I.ne;e++){
        if(I.len[e]*scale<125)continue;
        const k=(I.es[e]+Math.floor(I.ec[e]/2))*3,x=I.pts[k],z=I.pts[k+2];
        const u=(x-this.x)*scale+half,v=(z-this.z)*scale+half;
        if(u<85||v<30||u>w-85||v>w-30)continue;
        const name=I.names[I.en[e]],cell=Math.floor(u/255)+Math.floor(v/130)*10;
        if(!name||labels.has(name)||occupied.has(cell))continue;
        labels.add(name);
        occupied.add(cell);ctx.strokeText(name,x,z-12/scale);ctx.fillText(name,x,z-12/scale);
      }
    }
    const a=this.game.get<ActivitySystem>('activities'),gps=this.game.get<GpsSystem>('gps');
    const route=gps?.route,c=a?.course;
    const mark=(x:number,z:number,color:string,r:number)=>{
      ctx.fillStyle=color;ctx.strokeStyle='#080d17';ctx.lineWidth=3/scale;
      ctx.beginPath();ctx.arc(x,z,r/scale,0,Math.PI*2);ctx.fill();ctx.stroke();
    };
    if(route||c){
      ctx.beginPath();
      if(c){
        const start=full?12:Math.max(0,Math.floor(a!.along/c.step)-90);
        const end=full?c.nodes.length:Math.min(c.nodes.length,start+230);
        for(let i=start;i<end;i++)ctx.lineTo(c.nodes[i].x,c.nodes[i].z);
      }else if(route){
        const end=full?route.cum.length:Math.min(route.cum.length,gps!.index+180);
        for(let i=gps!.index;i<end;i++)ctx.lineTo(route.pts[i*3],route.pts[i*3+2]);
      }
      ctx.lineWidth=(full?6:7)/scale;ctx.strokeStyle='#42c5ff';ctx.stroke();
    }
    if(a && c){
      const n=c.at(a.gate);mark(n.x,n.z,'#ffbf45',8);
      for(const r of a.racers)mark(r.car.state.pos.x,r.car.state.pos.z,'#fb6958',6);
    }else if(a){
      if(full){
        ctx.font='bold '+(18/scale)+'px Arial';ctx.textAlign='center';ctx.lineJoin='round';
        for(const o of this.filtered){
          mark(o.x,o.z,o.color,12);
          if(this.zoom>=2||this.filter!=='All'){
            ctx.strokeStyle='#08131f';ctx.lineWidth=5/scale;ctx.fillStyle='#fff';
            ctx.strokeText(o.name,o.x,o.z-22/scale);ctx.fillText(o.name,o.x,o.z-22/scale);
          }
        }
      }else for(const e of a.all)mark(e.poi.x,e.poi.z,e.kind==='speedtrap'?'#ff8269':'#f6b549',7);
      if(gps?.target)mark(gps.target.x,gps.target.z,'#47e7ff',13);
    }
    ctx.restore();
    ctx.save();
    ctx.translate(half, half);
    if (full) {
      ctx.textAlign = 'center';
      ctx.translate(-this.x*scale,-this.z*scale);
      ctx.font = 'bold 22px Arial';
      ctx.fillStyle = '#fff';
      ctx.strokeStyle = '#0e0f12';
      ctx.lineWidth = 6;
      ctx.lineJoin = 'round';
      const taken: [number, number, number][] = [];
      for (const d of this.game.world!.data.districts) {
        if (this.zoom>2 || this.filter!=='All'||d.kind === 'wild' || d.kind === 'park') continue;
        const label = d.name.toUpperCase();
        const y = d.z * scale + (d.kind === 'midtown' ? -38 : 0), half = ctx.measureText(label).width / 2 + 8;
        // Names that would run into one already written wait for a closer zoom.
        if (taken.some((t) => Math.abs(t[1] - y) < 27 && Math.abs(t[0] - d.x * scale) < t[2] + half)) continue;
        taken.push([d.x * scale, y, half]);
        ctx.strokeText(label, d.x * scale, y);
        ctx.fillText(label, d.x * scale, y);
      }
      ctx.translate(s.pos.x * scale, s.pos.z * scale);
    } else {
      ctx.textAlign = 'center';
      ctx.font = 'bold 24px Arial';
      ctx.fillStyle = '#fff';
      ctx.shadowColor = '#000';
      ctx.shadowBlur = 5;
      ctx.fillText('N', Math.sin(angle) * (half - 23), -Math.cos(angle) * (half - 23) + 8);
    }
    if (!rotate) ctx.rotate(Math.PI - s.yaw);
    ctx.beginPath();
    ctx.moveTo(0, -23); ctx.lineTo(17, 18); ctx.lineTo(0, 10); ctx.lineTo(-17, 18); ctx.closePath();
    ctx.strokeStyle = '#10141c'; ctx.lineWidth = 7; ctx.stroke();
    ctx.fillStyle = '#62d6ff'; ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
    ctx.restore();
  }
}
