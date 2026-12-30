// Tiny playground used by every /labs/*.html page: a renderer, neutral studio light, a loop and a scripted camera.
// Use createLab() for isolated module work. Labs that need the real game renderer use createGameLab() from labs/_game.ts.
import { ACESFilmicToneMapping, Color, DirectionalLight, Fog, HemisphereLight, Mesh, MeshStandardMaterial, PerspectiveCamera, PlaneGeometry, PMREMGenerator, Scene, SRGBColorSpace, Vector3, WebGLRenderer } from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { perf } from '../src/core/perf.ts';
export interface Lab { scene: Scene; camera: PerspectiveCamera; gl: WebGLRenderer; sun: DirectionalLight; onFrame(f: (dt: number, t: number) => void): void; cam(px: number, py: number, pz: number, tx?: number, ty?: number, tz?: number, fov?: number): void; ready(): void; time: number }
export function createLab(o: { ground?: boolean; bg?: number; shadows?: boolean; antialias?: boolean; env?: boolean } = {}): Lab {
  const gl = new WebGLRenderer({ antialias: o.antialias ?? true, powerPreference: 'high-performance', preserveDrawingBuffer: true });
  gl.setPixelRatio(1); gl.setSize(innerWidth, innerHeight); gl.toneMapping = ACESFilmicToneMapping; gl.outputColorSpace = SRGBColorSpace; document.body.style.cssText = 'margin:0;background:#111;overflow:hidden'; document.body.appendChild(gl.domElement);
  const scene = new Scene(); scene.background = new Color(o.bg ?? 0x9fb2c4); scene.fog = new Fog(o.bg ?? 0x9fb2c4, 200, 2500);
  const camera = new PerspectiveCamera(50, innerWidth / innerHeight, 0.05, 6000); camera.position.set(5, 2.2, 6); camera.lookAt(0, 0.6, 0);
  scene.add(new HemisphereLight(0xcfe0f5, 0x6b6257, 1.1)); const sun = new DirectionalLight(0xfff1dd, 3); sun.position.set(6, 12, 8); scene.add(sun, sun.target);
  if (o.env !== false) { const pm = new PMREMGenerator(gl); scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.7; }
  if (o.shadows !== false) { gl.shadowMap.enabled = true; sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); const c = sun.shadow.camera; c.left = c.bottom = -12; c.right = c.top = 12; c.far = 60; sun.shadow.normalBias = 0.02; }
  if (o.ground !== false) { const g = new Mesh(new PlaneGeometry(400, 400), new MeshStandardMaterial({ color: 0x5b6066, roughness: 0.9 })); g.rotation.x = -Math.PI / 2; g.receiveShadow = true; scene.add(g); }
  const fs: ((dt: number, t: number) => void)[] = []; let last = performance.now(); const target = new Vector3(0, 0.6, 0);
  const lab: Lab = { scene, camera, gl, sun, time: 0, onFrame: (f) => { fs.push(f); }, ready: () => { (window as any).__ready = true; }, cam: (px, py, pz, tx = 0, ty = 0.6, tz = 0, fov = 50) => { camera.position.set(px, py, pz); target.set(tx, ty, tz); camera.fov = fov; camera.updateProjectionMatrix(); camera.lookAt(target); } };
  addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); gl.setSize(innerWidth, innerHeight); });
  gl.setAnimationLoop(() => { const n = performance.now(), dt = Math.min(0.1, (n - last) / 1000); last = n; lab.time += dt; for (const f of fs) f(dt, lab.time); gl.render(scene, camera); perf.draws = gl.info.render.calls; perf.tris = gl.info.render.triangles; perf.programs = gl.info.programs?.length ?? 0; perf.fps += (1 / Math.max(dt, 1e-3) - perf.fps) * 0.05; });
  (window as any).__lab = lab; return lab;
}
/** Read a query parameter. */
export const q = (k: string, d = ''): string => new URLSearchParams(location.search).get(k) ?? d;
