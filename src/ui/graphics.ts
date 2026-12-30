import type { Game, PresetName, QualityPreset } from '../core/contracts/game.ts';
import type { SettingsData } from '../core/settings.ts';
import { detectPreset, PRESETS } from '../core/quality.ts';

type Slider = (label:string, hint:string, adjust:(dir:number)=>void)=>void;
const pages=['Display','Rendering','Camera'];
const profiles=['auto','low','medium','high','ultra','realistic'] as const;
const pct=(n:number)=>Math.round(n*100)+'%';
function next<T>(list:readonly T[],v:T,d:number){return list[(list.indexOf(v)+d+list.length)%list.length];}

// Defer reallocating render targets and rebuilding chunks until the player applies the draft.
export class GraphicsMenu {
  page=0;
  preset:SettingsData['preset']='auto';
  overrides:Partial<QualityPreset>={};
  options!:SettingsData;
  private auto:PresetName='low';
  start(g:Game){
    this.page=0;this.options=structuredClone(g.settings.v);
    this.preset=this.options.preset;
    this.auto=detectPreset((window as Window & {__gpu?:string}).__gpu??'',/Android|iPhone|iPad/i.test(navigator.userAgent));
    this.overrides={...g.quality.overrides};
  }
  get name(){return this.preset==='auto'?this.auto:this.preset;}
  draw(slider:Slider){
    const opt=this.options,q={...PRESETS[this.name],...this.overrides};
    const choice=<T>(label:string,v:T,list:readonly T[],apply:(n:T)=>void,show=String(v))=>slider(label,show,d=>apply(next(list,v,d)));
    const toggle=(label:string,on:boolean,apply:(v:boolean)=>void)=>slider(label,on?'On':'Off',()=>apply(!on));
    slider('Section',pages[this.page],dir=>this.page=(this.page+dir+pages.length)%pages.length);
    choice('Preset',this.preset,profiles,v=>{this.preset=v;this.overrides={};},this.preset==='auto'?'Auto • '+this.auto:this.preset);
    if(this.page===0){
      choice('FPS limit',opt.fpsCap,[0,30,60,120] as const,v=>opt.fpsCap=v,opt.fpsCap?String(opt.fpsCap):'Free');
      choice('Brightness',opt.brightness,[.7,.8,.9,1,1.1,1.2,1.3],v=>opt.brightness=v,pct(opt.brightness));
      choice('Resolution',q.scaleMax,[.65,.75,.85,1],v=>{this.overrides.scaleMax=v;this.overrides.scaleMin=Math.min(PRESETS[this.name].scaleMin,v);},pct(q.scaleMax));
      toggle('Adaptive scale',q.scaleMin<q.scaleMax,v=>this.overrides.scaleMin=v?Math.min(.55,q.scaleMax):q.scaleMax);
      toggle('Reduce flash',opt.reduceFlash,v=>opt.reduceFlash=v);
    }else if(this.page===1){
      choice('Shadows',q.shadowNear,[1024,1536,2048,4096],v=>{this.overrides.shadowNear=this.overrides.shadowFar=v;});
      choice('View distance',q.viewDist,[2600,3600,5200,8000],v=>this.overrides.viewDist=v,(q.viewDist/1000)+' km');
      choice('Anti-aliasing',q.msaa?'MSAA 4x':q.fxaa?'FXAA':'Off',['Off','FXAA','MSAA 4x'],v=>{this.overrides.msaa=v==='MSAA 4x'?4:0;this.overrides.fxaa=v==='FXAA';});
      toggle('Lens effects',q.lensFx,v=>this.overrides.lensFx=v);
      toggle('Film grain',q.grain,v=>this.overrides.grain=v);
    }else{
      choice('Field of view',opt.fov,[.8,.9,1,1.1,1.2],v=>opt.fov=v,pct(opt.fov));
      choice('Shake',opt.shake,[0,.25,.5,.75,1],v=>opt.shake=v,pct(opt.shake));
      choice('Motion blur',opt.motionBlur,[0,.25,.5,.75,1],v=>opt.motionBlur=v,pct(opt.motionBlur));
      choice('Particles',q.particles,[.25,.5,.8,1,1.5],v=>this.overrides.particles=v,pct(q.particles));
      choice('Rain detail',q.rain,[0,.5,.8,1,1.4],v=>this.overrides.rain=v,pct(q.rain));
    }
  }
  apply(g:Game){
    const s=g.settings;
    for(const key of ['fpsCap','brightness','reduceFlash','shake','motionBlur','fov'] as const)s.set(key,this.options[key]);
    s.set('preset',this.preset);s.set('graphics',{...this.overrides});
    if(g.quality.name!==this.name||JSON.stringify(this.overrides)!==JSON.stringify(g.quality.overrides))g.quality.set(this.name,this.overrides);
  }
}
