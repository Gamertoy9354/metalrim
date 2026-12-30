import { BackSide, CanvasTexture, CylinderGeometry, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, Scene, SRGBColorSpace } from 'three';
import type { Game } from '../core/contracts/game.ts';
import type { ConfigPart, GarageApi } from '../core/contracts/systems.ts';
import type { CarConfig } from '../core/contracts/vehicle.ts';
import { G } from '../render/globals.ts';
import type { RenderPipeline } from '../render/pipeline.ts';
import { CarVisual } from '../vehicles/visual/car.ts';
import { CARS } from '../vehicles/specs.ts';

// A continuous wrap keeps the turntable at two draw calls regardless of the viewing angle.
function studio(floor:boolean){
  const canvas=document.createElement('canvas');
  const w=canvas.width=floor?1024:4096,h=canvas.height=floor?1024:512;
  const c=canvas.getContext('2d')!;
  if(floor){
    c.translate(512,512);
    const light=c.createRadialGradient(0,0,0,0,0,512);
    light.addColorStop(0,'#afbac2');light.addColorStop(.36,'#77818d');light.addColorStop(1,'#131821');
    c.fillStyle=light;c.fillRect(-512,-512,1024,1024);
    c.strokeStyle='#0a101738';
    for(let i=-512;i<=512;i+=64){c.strokeRect(i,-512,64,1024);c.strokeRect(-512,i,1024,64);}
    for(const [radius,color,width] of [[194,'#161a20',6],[198,'#ffb224',2],[207,'#646b72',2],[220,'#e3edf5',3]] as const){
      c.beginPath();c.arc(0,0,radius,0,2*Math.PI);c.strokeStyle=color;c.lineWidth=width;c.stroke();
    }
    c.setLineDash([1,9]);c.beginPath();c.arc(0,0,214,0,Math.PI*2);c.stroke();
  }else{
    const wall=c.createLinearGradient(0,0,0,h);
    wall.addColorStop(0,'#080b10');wall.addColorStop(.58,'#384353');wall.addColorStop(1,'#111822');
    c.fillStyle=wall;c.fillRect(0,0,w,h);
    for(let x=0;x<w;x+=64){
      c.fillStyle='#0a101988';c.fillRect(x,0,2,h);
      if(x%512===0){
        c.fillStyle='#11151c';c.fillRect(x,0,36,h);
        c.fillStyle='#ffae27';c.fillRect(x,340,36,94);
        c.fillStyle='#a7b3c1';c.font='italic 900 62px Arial';c.fillText('BAY    0'+(1+x/512),x+108,322);
        c.shadowColor='#bcdfff';c.shadowBlur=22;c.fillStyle='#f6fcff';
        c.fillRect(x+48,220,448,8);c.fillRect(x+12,102,10,205);c.fillRect(x+48,474,448,4);c.shadowBlur=0;
      }
    }
  }
  const map=new CanvasTexture(canvas);map.colorSpace=SRGBColorSpace;map.anisotropy=4;
  const m=new Mesh(floor?new PlaneGeometry(16,16):new CylinderGeometry(8,8,6.28,96,1,true),new MeshBasicMaterial({map,side:BackSide}));
  if(floor)m.rotation.x=Math.PI/2;else m.position.y=3.13;
  return m;
}
export class GarageSystem implements GarageApi{
  readonly name='garage';
  open=false;turntable=false;lights='studio' as const;
  car:CarVisual|null=null;
  draft!:CarConfig;
  section=0;
  angle=0; elevation=0.27;
  private g!:Game;
  private scene=new Scene();
  private camera=new PerspectiveCamera(32,1,.08,50);
  private surfaces:ReturnType<typeof studio>[]=[];
  private restore:(()=>void)[]=[];
  init(g:Game){this.g=g;}
  async enter(){
    const g=this.g;
    g.paused=true;
    this.section=0;this.turntable=false;this.focus('car');
    this.draft=structuredClone(g.player!.config);
    await this.show(this.draft);
    this.surfaces=[studio(true),studio(false)];
    this.scene.add(...this.surfaces);
    this.camera.aspect=g.camera.aspect;
    for(const u of [G.sunDir,G.sunColor,G.skyColor,G.groundColor,G.zenith,G.fogColor]){
      const old=u.value.clone();this.restore.push(()=>u.value.copy(old as typeof G.sunDir.value & typeof G.sunColor.value));
    }
    for(const u of [G.wet,G.rain,G.night,G.shadowStrength]){
      const old=u.value;this.restore.push(()=>u.value=old);u.value=0;
    }
    G.sunDir.value.set(.4,.75,.38).normalize();G.sunColor.value.setRGB(2.2,2.04,1.95);
    G.skyColor.value.setRGB(1.4,1.53,1.7);G.groundColor.value.setRGB(.28,.32,.4);
    G.zenith.value.setRGB(.06,.09,.14);G.fogColor.value.setRGB(1.6,1.8,2.1);
    this.open=true;this.update(0,0);
    g.get<RenderPipeline>('render')!.setScene({scene:this.scene,camera:this.camera});
  }
  async show(config:CarConfig,part:ConfigPart='all'){
    if(this.car?.spec.id===config.carId)await this.car.setConfig(config,part);
    else {
      this.car?.dispose();
      this.car=await CarVisual.create(CARS[config.carId],config);
      this.car.lamps.head=1;this.car.lamps.tail=true;
      this.scene.add(this.car.object);
    }
  }
  focus(area:Parameters<GarageApi['focus']>[0]){
    this.elevation=area==='top'?.88:.24;
    this.angle=area==='rear'||area==='wing'||area==='exhaust'||area==='plate'?2.5:area==='side'||area==='wheels'?1.56:.86;
  }
  update(_dt:number,real:number){
    if(!this.open)return;
    if(this.turntable)this.angle+=real*.36;
    const cam=this.camera,a=cam.aspect,vertical=a<1,dist=vertical?5.4:Math.max(5.45,8.9/a);
    cam.fov=vertical?Math.atan(.59/a)*360/Math.PI:32;
    cam.updateProjectionMatrix();
    // Shift the optical centre to leave room for the controls.
    cam.projectionMatrix.elements[8]=vertical?0:-.39;
    cam.projectionMatrix.elements[9]=vertical?-.44:0;
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    const r=dist*Math.cos(this.elevation);
    cam.position.set(Math.sin(this.angle)*r,.68+dist*Math.sin(this.elevation),Math.cos(this.angle)*r);
    cam.lookAt(0,.68,0);this.car!.update(null,real);
  }
  async leave(){
    if(!this.open)return;
    this.open=false;
    this.g.get<RenderPipeline>('render')!.setScene(null);
    for(const restore of this.restore)restore();this.restore=[];
    this.car?.dispose();this.car=null;
    for(const m of this.surfaces){m.geometry.dispose();m.material.map?.dispose();m.material.dispose();}
    this.surfaces=[];this.scene.clear();
  }
  dispose(){void this.leave();}
}
