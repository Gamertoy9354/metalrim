// Building blocks for image effects: HDR targets and full-screen passes. Used by bloom.ts, composite.ts and every effect added with pipeline.addPost().
//
//   const pass = new ScreenPass('blur', 'uniform sampler2D tSource; void main() { gl_FragColor = texture2D(tSource, vUv); }', { tSource: { value: null } });
//   pass.u.tSource!.value = source.texture; pass.draw(renderer, target);
import {
  AddEquation, BufferAttribute, BufferGeometry, CustomBlending, HalfFloatType, LinearFilter, Mesh, NoBlending, OneFactor, OneMinusSrcAlphaFactor, OrthographicCamera, RGBAFormat, RGBFormat, Scene, ShaderMaterial, SrcAlphaFactor,
  UnsignedInt101111Type, WebGLRenderTarget, type WebGLRenderer,
} from 'three';
import { renderRaw } from '../globals.ts';

/** Packed float colour (4 bytes per pixel, half the bandwidth of half floats). Falls back when a driver cannot render to it. */
let packed = true;
export const usePackedFloat = (on: boolean): void => { packed = on; };
export const packedFloat = (): boolean => packed;
/** HDR colour target with bilinear filtering and no depth. alpha: true forces half float RGBA. */
export function hdrTarget(w: number, h: number, name: string, alpha = false): WebGLRenderTarget {
  const small = packed && !alpha, t = new WebGLRenderTarget(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)), { format: small ? RGBFormat : RGBAFormat, type: small ? UnsignedInt101111Type : HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, generateMipmaps: false, depthBuffer: false });
  t.texture.name = name; return t;
}

const triangle = new BufferGeometry(); triangle.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1); camera.matrixAutoUpdate = camera.matrixWorldAutoUpdate = false;
const scene = new Scene(); scene.matrixAutoUpdate = scene.matrixWorldAutoUpdate = false;
const mesh = new Mesh(triangle); mesh.frustumCulled = mesh.matrixAutoUpdate = false; scene.add(mesh);
const VERTEX = 'varying vec2 vUv;\nvoid main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }';

export type Blend = 'none' | 'alpha' | 'add';
type Uniforms = Record<string, { value: any }>;

export class ScreenPass {
  readonly material: ShaderMaterial; readonly u: Uniforms;
  /** fragment: GLSL with `varying vec2 vUv` already declared unless a vertex shader is given. The library of globals.ts is available through #include <mr_pars_fragment>. */
  constructor(name: string, fragment: string, uniforms: Uniforms, o: { vertex?: string; blend?: Blend; defines?: Record<string, unknown> } = {}) {
    this.u = uniforms;
    this.material = new ShaderMaterial({ name: `MetalRim ${name}`, vertexShader: o.vertex ?? VERTEX, fragmentShader: (o.vertex ? '' : 'varying vec2 vUv;\n') + fragment, uniforms, defines: o.defines ?? {}, depthTest: false, depthWrite: false, toneMapped: false, fog: false,
      ...(o.blend === 'alpha' ? { transparent: true, blending: CustomBlending, blendEquation: AddEquation, blendSrc: SrcAlphaFactor, blendDst: OneMinusSrcAlphaFactor } : o.blend === 'add' ? { transparent: true, blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneFactor } : { blending: NoBlending }) });
  }
  /** Fill a target (null = the canvas), or only its lower left w x h pixels. */
  draw(renderer: WebGLRenderer, target: WebGLRenderTarget | null, w = target?.width ?? 0, h = target?.height ?? 0): void {
    if (target) { target.viewport.set(0, 0, w, h); target.scissorTest = false; }
    const auto = renderer.autoClear; renderer.autoClear = false; renderer.setRenderTarget(target); mesh.material = this.material; renderRaw(renderer, scene, camera); renderer.autoClear = auto;
  }
  /** Switch a #define; recompiles only when the value really changes. */
  define(key: string, value: string | number | false): void { const d = this.material.defines as Record<string, unknown>, had = d[key]; if (value === false) { if (had === undefined) return; delete d[key]; } else { if (had === value) return; d[key] = value; } this.material.needsUpdate = true; }
  dispose(): void { this.material.dispose(); }
}
/** The parts that compile() needs to build a pass ahead of time. */
export const screenScene = (pass: ScreenPass): Scene => { mesh.material = pass.material; return scene; };
export const screenCamera = camera;
