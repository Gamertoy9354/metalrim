import { BoxGeometry, Mesh, MeshStandardMaterial } from 'three';
import { createLab } from './_lab.ts';
const lab = createLab(); const m = new Mesh(new BoxGeometry(2, 1, 4), new MeshStandardMaterial({ color: 0xc0392b, metalness: 0.6, roughness: 0.25 })); m.position.y = 0.6; m.castShadow = true; lab.scene.add(m);
lab.onFrame((dt) => { m.rotation.y += dt * 0.4; }); lab.ready();
