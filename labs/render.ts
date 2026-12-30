// Test bed of the render core: a piece of city made of simple shapes that exercises every feature of pipeline, shadows, patch and post.
// ~170 separate buildings (draw calls), instanced poles and trees with cut-out leaves, a batched mesh, moving cars, a glossy hero car, neon, headlights, police flashers, soft particles.
// URL: everything from _game.ts, plus ?ui=0 (no panel), ?still (no movement), ?empty (only the ground: measures the bare pipeline), ?lights=0
import {
  AdditiveBlending, BatchedMesh, BoxGeometry, BufferGeometry, CanvasTexture, Color, CylinderGeometry, DoubleSide, ExtrudeGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial, MeshPhysicalMaterial, MeshStandardMaterial,
  PlaneGeometry, Quaternion, RepeatWrapping, Shape, SphereGeometry, SRGBColorSpace, Vector3, type Texture,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { PresetName } from '../src/core/contracts/game.ts';
import { perf } from '../src/core/perf.ts';
import { RNG } from '../src/core/rng.ts';
import { G, LAYER, points, setHeadlights } from '../src/render/globals.ts';
import { patch } from '../src/render/patch.ts';
import { castShadow } from '../src/render/shadows.ts';
import type { DebugView } from '../src/render/pipeline.ts';
import { createGameLab, param } from './_game.ts';

const lab = await createGameLab({ hour: 16.6 }), { scene, pipeline } = lab, rnd = new RNG(7), empty = param('empty') !== '' || location.search.includes('empty');
const rand = (a: number, b: number): number => a + (b - a) * rnd.next(), static_ = <T extends Mesh | Group>(m: T): T => { m.updateMatrix(); m.matrixAutoUpdate = false; m.traverse((x) => { x.updateMatrix(); x.matrixAutoUpdate = false; }); scene.add(m); return m; };

/* ---- textures ---- */
function paint(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, colour = true): Texture { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d')!); const t = new CanvasTexture(c); t.wrapS = t.wrapT = RepeatWrapping; t.anisotropy = 8; if (colour) t.colorSpace = SRGBColorSpace; return t; }
const asphalt = paint(512, 512, (c) => { c.fillStyle = '#5a5b5d'; c.fillRect(0, 0, 512, 512); for (let i = 0; i < 26000; i++) { const v = 60 + rnd.next() * 70 | 0; c.fillStyle = `rgba(${v},${v},${v + 3},.5)`; c.fillRect(rnd.next() * 512, rnd.next() * 512, 1.6, 1.6); } c.strokeStyle = 'rgba(30,30,32,.35)'; for (let i = 0; i < 9; i++) { c.beginPath(); let x = rnd.next() * 512, y = rnd.next() * 512; c.moveTo(x, y); for (let k = 0; k < 14; k++) c.lineTo(x += rand(-26, 26), y += rand(-26, 26)); c.stroke(); } });
const WALLS = ['#b9ab98', '#8d8f94', '#a06d55', '#cfc8ba', '#6f7a85'];
const facade = (wall: string): Texture => paint(256, 256, (c) => { c.fillStyle = wall; c.fillRect(0, 0, 256, 256); for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) { c.fillStyle = 'rgba(0,0,0,.28)'; c.fillRect(x * 64 + 9, y * 64 + 9, 46, 46); c.fillStyle = '#27313c'; c.fillRect(x * 64 + 12, y * 64 + 12, 40, 40); c.fillStyle = 'rgba(150,180,210,.18)'; c.fillRect(x * 64 + 12, y * 64 + 12, 18, 40); c.fillStyle = 'rgba(255,255,255,.35)'; c.fillRect(x * 64 + 8, y * 64 + 53, 48, 3); } });
const lit = paint(512, 512, (c) => { c.fillStyle = '#000'; c.fillRect(0, 0, 512, 512); for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) if (rnd.next() < 0.36) { c.fillStyle = ['#ffcf8a', '#ffe2b8', '#ffb765', '#cfe4ff'][rnd.next() * 4 | 0]!; c.globalAlpha = rand(0.35, 1); c.fillRect(x * 64 + 12, y * 64 + 12, 40, 40); c.globalAlpha = 1; } });
const leaves = paint(256, 256, (c) => { c.clearRect(0, 0, 256, 256); for (let i = 0; i < 900; i++) { const a = rnd.next() * 6.283, r = Math.sqrt(rnd.next()) * 116, g = 70 + rnd.next() * 90 | 0; c.fillStyle = `rgb(${g * 0.55 | 0},${g},${g * 0.3 | 0})`; c.save(); c.translate(128 + Math.cos(a) * r, 128 + Math.sin(a) * r); c.rotate(rnd.next() * 6.3); c.fillRect(-7, -3, 14, 6); c.restore(); } });
const puff = paint(128, 128, (c) => { const g = c.createRadialGradient(64, 64, 4, 64, 64, 62); g.addColorStop(0, 'rgba(255,255,255,.9)'); g.addColorStop(0.5, 'rgba(255,255,255,.4)'); g.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = g; c.fillRect(0, 0, 128, 128); });

/* ---- ground ---- */
asphalt.repeat.set(260, 260); const groundMat = patch(new MeshStandardMaterial({ map: asphalt, roughness: 0.92 }), { wet: 1 });
const ground = new Mesh(new PlaneGeometry(2600, 2600), groundMat); ground.rotation.x = -Math.PI / 2; static_(ground);
const lineMat = patch(new MeshStandardMaterial({ color: 0xcfcfc8, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }), { wet: 0.5 });
const neonMats: MeshBasicMaterial[] = [], windowMats: MeshStandardMaterial[] = []; let hero: Group | null = null, lampMat: MeshBasicMaterial | null = null, tail: MeshBasicMaterial | null = null, front: MeshBasicMaterial | null = null; const movers: { g: Group; lane: number; v: number; z: number }[] = [];

if (!empty) {
  const dash = new InstancedMesh(new PlaneGeometry(0.16, 3).rotateX(-Math.PI / 2), lineMat, 160), m4 = new Matrix4(); for (let i = 0; i < 160; i++) dash.setMatrixAt(i, m4.makeTranslation(i % 2 ? 3.6 : -3.6, 0.012, (i >> 1) * 9 - 360)); static_(dash);
  for (const x of [-0.14, 0.14, -10.6, 10.6]) { const l = new Mesh(new PlaneGeometry(0.12, 900).rotateX(-Math.PI / 2), lineMat); l.position.set(x, 0.012, 0); static_(l); }
  const kerbMat = patch(new MeshStandardMaterial({ color: 0x9a978f, roughness: 0.9 }), { wet: 0.9 }); for (const s of [-1, 1]) { const k = new Mesh(new BoxGeometry(5, 0.16, 900), kerbMat); k.position.set(s * 13.6, 0.08, 0); castShadow(static_(k), 'small'); }

  /* ---- buildings: one draw call each ---- */
  const mats = WALLS.map((w) => { const m = patch(new MeshStandardMaterial({ map: facade(w), roughness: 0.82, emissive: 0xffffff, emissiveMap: lit, emissiveIntensity: 0 }), { wet: 0.7 }); windowMats.push(m); return m; }), roof = patch(new MeshStandardMaterial({ color: 0x55565a, roughness: 0.95 }), { wet: 1 });
  let n = 0; for (let ix = -6; ix <= 6; ix++) for (let iz = -7; iz <= 7; iz++) {
    if (ix === 0) continue; const w = rand(15, 24), d = rand(16, 25), tall = Math.abs(ix) < 3 && rnd.next() < 0.45, h = tall ? rand(38, 105) : rand(9, 30), x = ix * 31 + (ix > 0 ? -2 : 2), z = iz * 31 + rand(-2, 2);
    const g = new BoxGeometry(w, h, d), uv = g.attributes.uv!; for (let i = 0; i < uv.count; i++) { const side = i < 8 ? d : w, top = i >= 8 && i < 16; uv.setXY(i, top ? 0 : Math.round(side / 3.2) / 4 * uv.getX(i), top ? 0 : Math.round(h / 3.2) / 4 * uv.getY(i)); }
    const b = new Mesh(g, [0, 1, 2, 3, 4, 5].map((s) => s === 2 || s === 3 ? roof : mats[(n * 7 + 3) % 5]!) as any); g.clearGroups(); g.addGroup(0, 12, 0); g.addGroup(12, 12, 2); g.addGroup(24, 12, 4); b.position.set(x, h / 2, z); castShadow(static_(b), 'static'); n++;
    if (tall) { const c = new Mesh(new BoxGeometry(w * 0.5, 5, d * 0.5), roof); c.position.set(x, h + 2.5, z); castShadow(static_(c), 'static'); }
  }
  /* ---- instanced lamp posts and trees ---- */
  const post = mergeGeometries([new CylinderGeometry(0.07, 0.1, 8, 7).translate(0, 4, 0), new BoxGeometry(1.8, 0.08, 0.08).translate(0.85, 7.95, 0), new BoxGeometry(0.55, 0.1, 0.24).translate(1.75, 7.9, 0)])!, posts = new InstancedMesh(post, patch(new MeshStandardMaterial({ color: 0x3b4046, roughness: 0.5, metalness: 0.6 }), { wet: 0.05 }), 60), lamps = new InstancedMesh(new BoxGeometry(0.46, 0.04, 0.2), lampMat = patch(new MeshBasicMaterial({ color: 0xffffff })), 60);
  const q = new Quaternion(), up = new Vector3(0, 1, 0), one = new Vector3(1, 1, 1); for (let i = 0; i < 60; i++) { const s = i % 2 ? 1 : -1, z = (i >> 1) * 28 - 400; q.setFromAxisAngle(up, s > 0 ? Math.PI : 0); posts.setMatrixAt(i, m4.compose(new Vector3(s * 11.6, 0.1, z), q, one)); lamps.setMatrixAt(i, m4.compose(new Vector3(s * 9.85, 7.93, z), q, one)); } castShadow(static_(posts), 'small'); static_(lamps);
  const cross: BufferGeometry[] = []; for (let i = 0; i < 9; i++) { const p = new PlaneGeometry(2.7, 2.7); p.rotateX(rand(-0.5, 0.5)); p.rotateY(i * 0.7); p.translate(rand(-0.7, 0.7), rand(3, 5.2), rand(-0.7, 0.7)); cross.push(p); }
  const crown = mergeGeometries(cross)!, nrm = crown.attributes.normal!, pos = crown.attributes.position!, v = new Vector3(); for (let i = 0; i < pos.count; i++) { v.set(pos.getX(i), pos.getY(i) - 3.6, pos.getZ(i)).normalize(); nrm.setXYZ(i, v.x, v.y, v.z); }
  const tree = new InstancedMesh(crown, patch(new MeshLambertMaterial({ map: leaves, alphaTest: 0.5, side: DoubleSide }), { transmit: 0.5, wet: 0.4 }), 60), trunk = new InstancedMesh(new CylinderGeometry(0.09, 0.15, 3.6, 6).translate(0, 1.8, 0), patch(new MeshLambertMaterial({ color: 0x4d3b2c }), { wet: 1 }), 60);
  for (let i = 0; i < 60; i++) { const s = i % 2 ? 1 : -1; m4.compose(new Vector3(s * 13.8, 0.15, (i >> 1) * 28 - 386), q.setFromAxisAngle(up, rand(0, 6)), new Vector3(1, 1, 1).multiplyScalar(rand(0.85, 1.25))); tree.setMatrixAt(i, m4); trunk.setMatrixAt(i, m4); } castShadow(static_(tree), 'small'); castShadow(static_(trunk), 'small');
  /* ---- batched crates: BatchedMesh has its own path through every pass ---- */
  const batch = new BatchedMesh(80, 400, 900, patch(new MeshStandardMaterial({ color: 0x9c7a4d, roughness: 0.85 }), { wet: 0.8 })), ids = [batch.addGeometry(new BoxGeometry(1, 1, 1)), batch.addGeometry(new CylinderGeometry(0.45, 0.45, 1.2, 12)), batch.addGeometry(new BoxGeometry(1.6, 0.6, 1))];
  for (let i = 0; i < 80; i++) { const k = batch.addInstance(ids[i % 3]!), y = i % 3 === 1 ? 0.6 : i % 3 === 2 ? 0.3 : 0.5; batch.setMatrixAt(k, m4.compose(new Vector3(rand(-18, -7.5), y, rand(-46, -12)), q.setFromAxisAngle(up, rand(0, 6)), one)); } castShadow(static_(batch as any), 'small');
  /* ---- thin things: what anti-aliasing has to survive ---- */
  const wire = patch(new MeshStandardMaterial({ color: 0x22262b, roughness: 0.6 })), parts: BufferGeometry[] = []; for (let i = 0; i < 24; i++) parts.push(new BoxGeometry(0.035, 1.1, 0.035).translate(i * 0.42, 0.7, 0)); for (const y of [0.35, 0.8, 1.22]) parts.push(new BoxGeometry(10, 0.035, 0.035).translate(4.9, y, 0));
  const fence = new Mesh(mergeGeometries(parts)!, wire); fence.position.set(11.4, 0.1, -9); fence.rotation.y = 1.1; castShadow(static_(fence), 'small');
  const cable = new Mesh(new CylinderGeometry(0.018, 0.018, 24, 5).rotateZ(Math.PI / 2 - 0.05), wire); cable.position.set(0, 7.4, -16); castShadow(static_(cable), 'small');
  /* ---- roughness and metalness scale ---- */
  const ball = new SphereGeometry(0.45, 32, 20); for (let i = 0; i < 6; i++) for (let j = 0; j < 2; j++) { const b = new Mesh(ball, patch(new MeshStandardMaterial({ color: j ? 0xd8b46a : 0xb8302a, metalness: j, roughness: 0.05 + i * 0.18 }))); b.position.set(-6.2 + i * 1.1, 0.45, 9 + j * 1.1); castShadow(static_(b), 'small'); }
  /* ---- neon ---- */
  for (let i = 0; i < 14; i++) { const col = new Color().setHSL([0.92, 0.55, 0.08, 0.62, 0.78][i % 5]!, 1, 0.5), m = patch(new MeshBasicMaterial({ color: col })); m.userData.base = col.clone(); neonMats.push(m); const s = i % 2 ? 1 : -1, b = new Mesh(new BoxGeometry(0.18, i % 3 ? 5 : 1.1, i % 3 ? 0.9 : 6), m); b.position.set(s * 16.6, i % 3 ? 7.5 : 4.4, i * 16 - 118); static_(b); }

  /* ---- cars ---- */
  const side = new Shape(); side.moveTo(-2.2, 0.32); side.lineTo(-2.28, 0.62); side.quadraticCurveTo(-2.25, 0.86, -1.95, 0.9); side.lineTo(-1.35, 0.95); side.quadraticCurveTo(-0.85, 1.3, -0.2, 1.33); side.quadraticCurveTo(0.4, 1.32, 1.05, 0.93); side.quadraticCurveTo(1.8, 0.84, 2.18, 0.66); side.lineTo(2.26, 0.4); side.lineTo(2.1, 0.28); side.lineTo(-2.2, 0.32);
  const body = new ExtrudeGeometry(side, { depth: 1.5, bevelEnabled: true, bevelThickness: 0.17, bevelSize: 0.13, bevelSegments: 5, curveSegments: 14 }).translate(0, 0, -0.75).rotateY(-Math.PI / 2);
  const tyre = patch(new MeshStandardMaterial({ color: 0x15161a, roughness: 0.85 })), rim = patch(new MeshStandardMaterial({ color: 0xc8ccd2, roughness: 0.22, metalness: 1 })), glass = patch(new MeshPhysicalMaterial({ color: 0x0a0d11, roughness: 0.04, clearcoat: 1, clearcoatRoughness: 0.03 })); tail = patch(new MeshBasicMaterial({ color: 0xff1408 })); front = patch(new MeshBasicMaterial({ color: 0xfff3dc }));
  const wheel = new CylinderGeometry(0.33, 0.33, 0.24, 22).rotateZ(Math.PI / 2), disc = new CylinderGeometry(0.22, 0.22, 0.26, 10).rotateZ(Math.PI / 2), pane = mergeGeometries([new BoxGeometry(1.74, 0.26, 1.5).translate(0, 1.08, -0.35)])!;
  const car = (colour: number, flake = 0.25): Group => {
    const g = new Group(), add = (geo: BufferGeometry, m: any, x: number, y: number, z: number): void => { const k = new Mesh(geo, m); k.position.set(x, y, z); g.add(k); };
    add(body, patch(new MeshPhysicalMaterial({ color: colour, metalness: flake, roughness: 0.38, clearcoat: 1, clearcoatRoughness: 0.04 }), { wet: 0.01 }), 0, 0, 0); add(pane, glass, 0, 0, 0); for (const x of [-0.86, 0.86]) for (const z of [-1.38, 1.42]) { add(wheel, tyre, x, 0.33, z); add(disc, rim, x * 1.01, 0.33, z); }
    for (const x of [-0.62, 0.62]) { add(new BoxGeometry(0.42, 0.1, 0.06), tail, x, 0.78, -2.33); add(new BoxGeometry(0.4, 0.1, 0.06), front, x, 0.6, 2.33); } castShadow(g, 'dynamic'); return g;
  };
  hero = car(0xb01217, 0.45); hero.position.set(1.8, 0, 0); hero.rotation.y = Math.PI; scene.add(hero);
  [0x1d4f8f, 0xd8d9dc, 0xe0a21a, 0x15181c, 0x3f7d57, 0x8c8f94, 0x7a1f63, 0xd35a1c].forEach((c, i) => { const g = car(c), lane = [-1.8, -5.4, 5.4, 1.8][i % 4]!; g.rotation.y = lane > 0 ? Math.PI : 0; movers.push({ g, lane, v: 0, z: i * 21 - 70 }); g.position.set(lane, 0, i * 21 - 70); scene.add(g); });
  /* ---- soft particles ---- */
  const smoke = patch(new MeshLambertMaterial({ map: puff, transparent: true, depthWrite: false, opacity: 0.3 }), { soft: 0.7, shadow: false }), glow = patch(new MeshBasicMaterial({ map: puff, transparent: true, depthWrite: false, blending: AdditiveBlending, color: new Color(1.2, 0.5, 0.15) }), { soft: 0.4 });
  for (let i = 0; i < 10; i++) { const p = new Mesh(new PlaneGeometry(1.3, 1.3), i < 7 ? smoke : glow); p.position.set(8.6 + rand(-0.5, 0.5), i < 7 ? 0.3 + i * 0.28 : 0.2, 5.5 + rand(-0.5, 0.5)); p.scale.setScalar(i < 7 ? 0.8 + i * 0.16 : 0.7); p.layers.set(LAYER.fx); p.onBeforeRender = (_r, _s, cam) => { p.quaternion.copy((cam as any).quaternion); }; scene.add(p); }
}

/* ---- life ---- */
const still = location.search.includes('still'), withLights = param('lights', '1') !== '0', lampPos = { x: 0.62, y: 0.6, z: 2.33 };
lab.onFrame((dt, t) => {
  const night = G.night.value; for (const m of windowMats) m.emissiveIntensity = night * 1.5; for (const m of neonMats) m.color.copy(m.userData.base).multiplyScalar(0.5 + night * 4.5);
  lampMat?.color.setRGB(0.5, 0.48, 0.45).multiplyScalar(1).lerp(new Color(16, 10.5, 5), night); tail?.color.setRGB(0.55, 0.02, 0.01).multiplyScalar(1 + night * 9); front?.color.setRGB(1, 0.95, 0.86).multiplyScalar(0.8 + night * 11);
  if (!still) for (const m of movers) { m.z += (m.lane > 0 ? -13 : 13) * dt; if (m.z > 130) m.z -= 260; if (m.z < -130) m.z += 260; m.g.position.z = m.z; }
  setHeadlights(hero && night > 0.2 ? hero : null, lampPos, 1.2, 0);
  if (withLights && night > 0.2 && !empty) { const k = still ? 0.1 : t % 0.9, a = k < 0.45; points.add(-7, 1.6, -4, a ? 26 : 0, 0.5, a ? 0 : 30, 18); points.add(12, 3.4, -10, 1, 9, 12, 14); points.add(-14, 4, 10, 14, 1, 9, 16); points.add(4.6, 0.8, 3.8, 14, 5, 1, 9); }
});
Object.assign(window as any, { __G: G, __perf: perf });

/* ---- panel ---- */
if (param('ui', '1') !== '0') {
  const box = document.createElement('div'); box.style.cssText = 'position:fixed;left:12px;top:12px;z-index:5;padding:12px 14px;width:230px;background:rgba(14,15,18,.82);color:#EDEAE4;font:13px/1.5 system-ui;border-radius:6px;display:grid;gap:7px'; document.body.appendChild(box);
  const row = (label: string, el: HTMLElement): void => { const r = document.createElement('label'); r.style.cssText = 'display:grid;grid-template-columns:70px 1fr;align-items:center;gap:8px'; r.append(label, el); box.append(r); };
  const choose = (label: string, list: string[], now: string, f: (v: string) => void): void => { const s = document.createElement('select'); for (const v of list) s.add(new Option(v || 'final', v)); s.value = now; s.onchange = () => f(s.value); row(label, s); };
  const slide = (label: string, a: number, b: number, now: number, f: (v: number) => void): void => { const s = document.createElement('input'); s.type = 'range'; s.min = String(a); s.max = String(b); s.step = String((b - a) / 200); s.value = String(now); s.oninput = () => f(Number(s.value)); row(label, s); };
  choose('preset', ['low', 'medium', 'high', 'ultra'], lab.game.quality.name, (v) => lab.quality(v as PresetName)); choose('view', ['', 'depth', 'shadow-near', 'shadow-world', 'bloom'], pipeline.view, (v) => { pipeline.view = v as DebugView; });
  slide('hour', 0, 24, Number(param('hour', '16.6')), (v) => lab.hour(v)); slide('wet', 0, 1, G.wet.value, (v) => { G.wet.value = v; }); slide('exposure', -2, 2, 0, (v) => { extra.exposure = v; }); slide('blur', 0, 1, 0, (v) => { extra.blur = v; });
  const text = document.createElement('div'); text.style.cssText = 'font:12px/1.45 ui-monospace,monospace;color:#9aa4b0;white-space:pre'; box.append(text); const extra = { exposure: 0, blur: 0 };
  lab.onFrame(() => { pipeline.accent.blur += extra.blur; pipeline.accent.exposure += extra.exposure; const g = pipeline.gpu; text.textContent = `${perf.fps.toFixed(0)} fps   cpu ${perf.render.toFixed(1)}\ngpu ${g.total.toFixed(1)}  shadow ${g.shadow.toFixed(2)}\nmain ${g.main.toFixed(1)}  post ${g.post.toFixed(2)}\n${pipeline.w} x ${pipeline.h}\n${perf.draws} draws ${(perf.tris / 1000).toFixed(0)}k\n${perf.programs} programs`; });
}
lab.cam(6.4, 1.7, 7.4, 0.6, 0.9, -3, 55); await lab.ready();
