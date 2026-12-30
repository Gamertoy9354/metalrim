// Light halos of lamps, sirens and flames: one point cloud for everything that glows, refilled every frame. glow.add() from any update() or lateUpdate().
import { AdditiveBlending, BufferAttribute, BufferGeometry, DynamicDrawUsage, Points, ShaderMaterial } from 'three';
import type { Object3D } from 'three';
import { LAYER } from '../render/globals.ts';
import { patch } from '../render/patch.ts';
const MAX = 900, pos = new Float32Array(MAX * 3), col = new Float32Array(MAX * 4); let n = 0, points: Points | null = null;
export const glow = {
  /** size = radius of the halo in metres, colour linear */
  add(x: number, y: number, z: number, r: number, g: number, b: number, size: number): void { if (n >= MAX) return; pos[n * 3] = x; pos[n * 3 + 1] = y; pos[n * 3 + 2] = z; col[n * 4] = r; col[n * 4 + 1] = g; col[n * 4 + 2] = b; col[n * 4 + 3] = size; n++; },
  object(): Object3D {
    if (points) return points; const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(pos, 3).setUsage(DynamicDrawUsage)); g.setAttribute('col', new BufferAttribute(col, 4).setUsage(DynamicDrawUsage));
    const m = patch(new ShaderMaterial({ name: 'halos', transparent: true, depthWrite: false, blending: AdditiveBlending, vertexShader: '#include <common>\n#include <mr_pars_vertex>\nattribute vec4 col; varying vec3 vC; void main() { vec4 mvPosition = modelViewMatrix * vec4(position, 1.0); mvPosition.xyz += normalize(-mvPosition.xyz) * 0.12; gl_Position = projectionMatrix * mvPosition; float d = max(0.5, -mvPosition.z), s = gScreen.y * projectionMatrix[1][1] * col.w / d; gl_PointSize = clamp(s, 1.5, 220.0); vC = col.rgb * min(1.0, 0.25 + s / 14.0); }', fragmentShader: 'varying vec3 vC; void main() { vec2 p = gl_PointCoord * 2.0 - 1.0; float d = dot(p, p); if (d > 1.0) discard; float k = pow(1.0 - d, 3.0) * 0.35 + exp(-d * 26.0); gl_FragColor = vec4(vC * k, 1.0); }' }), { fog: false });
    points = new Points(g, m); points.frustumCulled = false; points.renderOrder = 40; points.layers.set(LAYER.fx); return points;
  },
  /** end of the frame: hands the collected halos to the renderer */
  flush(): void { if (!points) { n = 0; return; } const g = points.geometry; g.setDrawRange(0, n); const a = g.getAttribute('position') as BufferAttribute, b = g.getAttribute('col') as BufferAttribute; a.clearUpdateRanges(); a.addUpdateRange(0, n * 3); b.clearUpdateRanges(); b.addUpdateRange(0, n * 4); a.needsUpdate = b.needsUpdate = true; n = 0; },
};
