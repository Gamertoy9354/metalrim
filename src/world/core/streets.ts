import type { Island } from './data.ts';
import { edgeAt } from './features.ts';

export interface StreetSpace {edge:number;side:number;at:number;lo:number;hi:number;lateral:number;x:number;z:number;seed:number}
const cell=(x:number)=>Math.floor(x/128);
const hash=(x:number,z:number)=>x+256*z;
// Stable spaces along actual kerbs. Index once, then only visit cells near the player.
export class StreetIndex{
  private cells=new Map<number,StreetSpace[]>();
  constructor(I:Island,parking:boolean){
    let seed=12345;
    const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
    for(let e=0;e<I.ne;e++){
      const p=I.profiles[I.ep[e]];
      if(parking&&p.parking<2||p.cls==='highway'||p.cls==='ramp')continue;
      for(const side of [-1,1]){
        const walk=side>0?p.walkL:p.walkR,w=side>0?p.wL:p.wR;
        if(walk<1.6)continue;
        const lo=I.trimA[e]+5,hi=I.len[e]-I.trimB[e]-5;
        for(let at=lo+rand()*9;at<hi;at+=parking?9+rand()*15:8+rand()*10){
          const lateral=side*(w+(parking?-p.parking*.5:walk*(.36+rand()*.3)));
          const {x,z,k}=edgeAt(I,e,at,lateral);
          if(I.st[k])continue;
          const key=hash(cell(x),cell(z));
          if(!this.cells.has(key))this.cells.set(key,[]);
          this.cells.get(key)!.push({edge:e,side,at,lo,hi,lateral,x,z,seed:Math.floor(rand()*65535)});
        }
      }
    }
  }
  nearby(x:number,z:number,r:number){
    const out:StreetSpace[]=[];
    const dist=(o:StreetSpace)=>(o.x-x)**2+(o.z-z)**2;
    for(let a=cell(x-r);a<=cell(x+r);a++)for(let b=cell(z-r);b<=cell(z+r);b++){
      const list=this.cells.get(hash(a,b));if(list)for(const o of list)if(dist(o)<r*r)out.push(o);
    }
    return out.sort((a,b)=>dist(a)-dist(b));
  }
}
