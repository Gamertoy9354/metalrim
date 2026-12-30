import type { CarConfig, PaintFinish } from '../core/contracts/vehicle.ts';
import type { ConfigPart } from '../core/contracts/systems.ts';
import type { GarageSystem } from '../garage/garage.ts';
import { PART_DEFS } from '../vehicles/visual/parts.ts';
import { RIM_DEFS } from '../vehicles/visual/rims.ts';
import { derive, peakPower } from '../vehicles/derive.ts';

const palette:Record<string,string>={
  '#f55316':'Ember','#ffbd0a':'Solar','#dbee1a':'Acid','#23ba7c':'Jade','#13dcef':'Ice',
  '#205fe9':'Cobalt','#5022ac':'Iris','#ee258d':'Orchid','#c81e1e':'Flame','#62132a':'Merlot',
  '#c99a56':'Bronze','#15171a':'Onyx','#626672':'Slate','#c8ccd0':'Alloy','#fafaff':'Frost',
};
const colors=Object.keys(palette);
const sections=['Paint','Body','Aero','Wheels','Stance','Lights','Graphics','Power','Handling','Gearing','Suspension','Chassis'];
const finishes:PaintFinish[]=['metallic','pearl','candy','chameleon','satin','matte','chrome','brushed','carbon','rust','gloss'];

type Slider=(label:string,hint:string,change:(dir:number)=>void)=>void;
export function workshop(garage:GarageSystem,panel:HTMLElement,slider:Slider){
  const cfg=garage.draft,car=garage.car!,spec=car.spec;
  const {paint:p,kit,wheels:w,lights:l,stance:s}=cfg;
  const stats=derive(spec,cfg,car.sidecar);
  const wrap=(i:number,n:number)=>(i+n)%n;
  const choose=<T extends string|number|null>(label:string,value:T,list:readonly T[],set:(v:T)=>void,part:ConfigPart,display=String(value??'Off'))=>{
    slider(label,display,dir=>{
      set(list[wrap(Math.max(0,list.indexOf(value))+dir,list.length)]);
      void garage.show(cfg,part);
    });
  };
  const color=(label:string,v:string|null,set:(x:string|null)=>void,part:ConfigPart,off=false)=>{
    const values:(string|null)[]=[...colors];if(off)values.unshift(null);
    if(!values.includes(v))values.unshift(v);
    choose(label,v,values,set,part,v?palette[v]??'Factory':'Off');
    if(v)panel.querySelector<HTMLElement>('nav button:last-child small')!.style.setProperty('--chip',v);
  };
  const parts=(slots:(keyof CarConfig['kit'])[])=>{
    for(const slot of slots){
      const list=PART_DEFS.filter(x=>x.slot===slot);
      if(list.length)choose(slot,kit[slot],['stock',...list.map(x=>x.id)],v=>kit[slot]=v,'kit',list.find(x=>x.id===kit[slot])?.name??'Stock');
    }
  };
  const stage=(slots:Exclude<keyof CarConfig['perf'],'swap'>[])=>{
    for(const slot of slots)choose(slot,cfg.perf[slot],[0,1,2,3,4],v=>cfg.perf[slot]=v,'perf',cfg.perf[slot]?'Stage '+cfg.perf[slot]:'Stock');
  };
  const tuning=(slots:(keyof CarConfig['tune'])[])=>{
    for(const slot of slots)choose(slot.replace(/([A-Z])/g,' $1'),cfg.tune[slot],Array.from({length:21},(_,i)=>(i-10)/10),v=>cfg.tune[slot]=v,'tune',Math.round(cfg.tune[slot]*100)+'%');
  };
  slider('Section',sections[garage.section],dir=>{
    garage.section=wrap(garage.section+dir,sections.length);
    const at=sections[garage.section];
    garage.focus(at==='Aero'?'rear':at==='Wheels'||at==='Stance'||at==='Graphics'?'side':'car');
  });
  switch(sections[garage.section]){
    case 'Paint':
      color('Body color',p.color,v=>p.color=v!,'paint');
      choose('Finish',p.finish,finishes,v=>p.finish=v,'paint');
      color('Flip color',p.color2,v=>p.color2=v!,'paint');
      color('Trim',p.secondary,v=>p.secondary=v!,'paint');
      choose('Flake',p.flake,[0,.25,.5,.75,1],v=>p.flake=v,'paint',p.flake*100+'%');
      break;
    case 'Body':parts(['front','skirts','fenders','hood','canards']);break;
    case 'Aero':parts(['wing','rear','roof','exhaust','mirrors']);break;
    case 'Wheels':
      choose('Rims',w.rim,['stock',...RIM_DEFS.map(x=>x.id)],v=>w.rim=v,'wheels',RIM_DEFS.find(x=>x.id===w.rim)?.name??'Stock');
      color('Spokes',w.rimColor,v=>w.rimColor=v!,'wheels');
      color('Caliper',w.caliper,v=>w.caliper=v!,'wheels');
      choose('Diameter',w.diaF,[16,17,18,19,20,21],v=>w.diaF=w.diaR=v,'wheels',w.diaF+' in');
      choose('Compound',w.tyre,['street','sport','semi','drift','offroad'] as const,v=>w.tyre=v,'wheels');
      break;
    case 'Stance':
      for(const key of ['rideF','rideR'] as const)choose(key==='rideF'?'Front ride':'Rear ride',s[key],[-.07,-.05,-.03,-.01,0,.02,.04],v=>s[key]=v,'stance',Math.round(s[key]*1000)+' mm');
      choose('Camber',s.camberF,[0,-.012,-.03,-.06,-.09,-.12],v=>s.camberF=s.camberR=v,'stance',(s.camberF*180/Math.PI).toFixed(1)+'°');
      choose('Offset',s.offsetF,[0,.01,.02,.03,.04,.05],v=>s.offsetF=s.offsetR=v,'stance',Math.round(s.offsetF*1000)+' mm');
      choose('Width',w.widthF,[.9,1,1.05,1.1,1.2,1.3],v=>w.widthF=w.widthR=v,'wheels',Math.round(w.widthF*100)+'%');break;
    case 'Lights':
      choose('Headlights',l.head,['white','xenon','blue','yellow','purple','green','red','pink'],v=>l.head=v,'lights');
      color('Underglow',l.under,v=>l.under=v,'lights',true);
      choose('Pattern',l.underMode,['solid','pulse','chase','rainbow'] as const,v=>l.underMode=v,'lights');
      choose('Tint',cfg.glass.tint,[0,.15,.35,.5,.75,1],v=>cfg.glass.tint=v,'glass',Math.round(cfg.glass.tint*100)+'%');
      choose('Tail smoke',l.tailSmoke,[0,.25,.5,.75],v=>l.tailSmoke=v,'lights',l.tailSmoke*100+'%');break;
    case 'Graphics':{
      const layer=cfg.livery[0]??{kind:'stripe',asset:'off',color:'#fafaff',side:'both',x:0,y:-.12,alpha:1,scale:.48,skew:0,rot:0,mirror:false};
      choose('Decal',layer.asset,['off','double','stripe','pin','07','23','95','METALRIM'],v=>{
        layer.kind=/^\d/.test(v)?'number':v==='METALRIM'?'text':'stripe';layer.asset=v;layer.scale=layer.kind==='stripe'?.48:.25;cfg.livery=v==='off'?[]:[layer];
      },'livery');
      if(cfg.livery.length){
        color('Ink',layer.color,v=>layer.color=v!,'livery');
        choose('Placement',layer.side,['both','top','left','right'] as const,v=>layer.side=v,'livery');
        choose('Scale',layer.scale,[.1,.15,.2,.25,.35,.48,.65,.8],v=>layer.scale=v,'livery',Math.round(layer.scale*100)+'%');
      }
      choose('Plate',cfg.plate.text,['RIM 001','MIDN1TE','DR1FT','FLATOUT','CALDERA','NO GRIP'],v=>{cfg.plate.text=v;garage.focus('plate');},'plate');break;
    }
    case 'Power':stage(['engine','intake','exhaust','turbo','nitro']);break;
    case 'Handling':stage(['tyres','brakes','suspension','weight','diff']);break;
    case 'Gearing':stage(['gearbox','clutch']);tuning(['final','spread','lock']);break;
    case 'Suspension':tuning(['arbF','arbR','springF','springR','damp']);break;
    case 'Chassis':tuning(['diffAccel','diffDecel','brakeBias','aeroF','aeroR']);break;
  }
  slider('View',garage.turntable?'Spin':'Rotate',dir=>{garage.turntable=false;garage.angle+=dir*Math.PI/4;});
  const area=document.createElement('div');area.className='spin';
  area.onpointerdown=e=>{area.setPointerCapture(e.pointerId);garage.turntable=false;};
  area.onpointermove=e=>{if(area.hasPointerCapture(e.pointerId)){
    garage.angle+=e.movementX*.012;garage.elevation=Math.min(1,Math.max(.06,garage.elevation+e.movementY*.005));
  }};
  panel.append(area);
  const info=document.createElement('aside');
  info.innerHTML='<small>PI '+stats.pi+' &nbsp; / &nbsp; '+Math.round(peakPower(stats.engine)*1.341)+' HP &nbsp; / &nbsp; '+Math.round(stats.mass)+' KG</small><strong>'+spec.name+'</strong>';
  panel.append(info);
}
