// patch(material, options) connects a material to the shared lighting of the game: cascaded sun shadows, fog, light map, headlights,
// dynamic lights, sky reflections, rain. Every material that appears in the world goes through it, once, right after it was created.
//
//   const mat = patch(new MeshStandardMaterial({ map, roughness: 0.8 }), { wet: 1 });
//
// Options (all have sensible defaults per material type; every different combination is another shader program, so keep them few):
//   shadow     receive sun shadows                                        default true   (Lambert, Standard, Physical)
//   local      light map + the player's headlights                        default true   (Lambert, Standard, Physical)
//   points     the four dynamic lights (police flashers, explosions)      default true   (Lambert, Standard, Physical)
//   sky        analytic sky reflection instead of three's hemisphere one  default true   (Standard, Physical; ignored with an envMap)
//   wet        rain response = porosity 0..1 (1 asphalt, cloth, stone .. 0.01 metal, paint, glass); 0 / false = stays dry   default false
//   ao         vertex colour alpha is baked ambient occlusion (the 32-byte world vertex format)                             default false
//   transmit   0..1 light shining through from behind (leaves, banners, awnings)                                            default 0
//   soft       fade out over this many metres where the surface cuts through others (particles, light cones; LAYER.fx only)  default 0
//   fog        true | 'add' (additive blending: fade out instead of turning into fog) | false      default true, 'add' for AdditiveBlending
//
// Own shader code in a built-in material: assign onBeforeCompile (and customProgramCacheKey) BEFORE calling patch(); both are chained.
// ShaderMaterials: write the shader with the library from globals.ts, then call patch(material) to get the samplers and preset changes:
//   vertex:   #include <mr_pars_vertex> ... #include <begin_vertex> #include <project_vertex> #include <mr_vertex>
//   fragment: #include <mr_pars_fragment> ... gl_FragColor.rgb = mrFog(mrShade(surface, vMrPos, normalize(gCamPos - vMrPos)), vMrPos);
// material.clone() loses the connection (three does not copy onBeforeCompile): patch the clone again with the same options.
import { AdditiveBlending, Material, ShaderChunk, type ShaderMaterial, type WebGLProgramParametersWithUniforms, type WebGLRenderer } from 'three';
import { ensureGlobals, onShaderConfig, samplers, shaderConfig, softSampler } from './globals.ts';

export interface PatchOptions { shadow?: boolean; local?: boolean; points?: boolean; sky?: boolean; wet?: number | false; ao?: boolean; transmit?: number; soft?: number; fog?: boolean | 'add' }

const known = new WeakMap<Material, PatchOptions>(); let live: WeakRef<Material>[] = [];
onShaderConfig(() => { live = live.filter((r) => { const m = r.deref(); if (m) m.needsUpdate = true; return !!m; }); });
/** Options a material was patched with, undefined if it never was. */
export const patchedWith = (m: Material): PatchOptions | undefined => known.get(m);

const missing = new Set<string>();
function swap(src: string, from: string, to: string): string {
  if (!src.includes(from)) { if (!missing.has(from)) { missing.add(from); console.error(`patch(): three.js shader text not found, was three updated? "${from.slice(0, 90)}"`); } return src; }
  return src.replace(from, () => to);
}
const WORLD = '* mat3( viewMatrix )';                    // v * M = transpose(M) * v: view space -> world space for directions

/* Lighting chunks of three r188 with our terms spliced in. Built once, on first use. */
let begin = '', maps = '';
function lightChunks(): void {
  const C = ShaderChunk as unknown as Record<string, string>;
  begin = swap(C.lights_fragment_begin!, 'getDirectionalLightInfo( directionalLight, directLight );', `getDirectionalLightInfo( directionalLight, directLight );
		#ifdef MR_SHADOW
		directLight.color *= mrSunVis;
		#endif
		#ifdef MR_TRANSMIT
		reflectedLight.directDiffuse += directLight.color * saturate( - dot( geometryNormal, directLight.direction ) * 0.8 + 0.2 ) * MR_TRANSMIT * BRDF_Lambert( material.diffuseColor );
		#endif`);
  begin = swap(begin, 'vec3 radiance = getIndirectLightRadiance( reflect( - geometryViewDir, radianceNormal ), radianceNormal, material.roughness );', `vec3 mrRay = normalize( reflect( - geometryViewDir, radianceNormal ) ${WORLD} );
	#ifdef MR_SKY
		#ifdef USE_ENVMAP
			vec3 radiance = vec3( 0.0 );
		#else
			vec3 radiance = mrSkyReflect( mrRay, material.roughness );
		#endif
	#else
		vec3 radiance = getIndirectLightRadiance( reflect( - geometryViewDir, radianceNormal ), radianceNormal, material.roughness );
	#endif`);
  begin = swap(begin, 'clearcoatRadiance += getIndirectLightRadiance( reflect( - geometryViewDir, geometryClearcoatNormal ), geometryClearcoatNormal, material.clearcoatRoughness );', `#ifndef USE_ENVMAP
			clearcoatRadiance += mrCityReflect( normalize( reflect( - geometryViewDir, geometryClearcoatNormal ) ${WORLD} ), material.clearcoatRoughness );
		#endif`);
  // The hemisphere already is the ambient light: an environment map only adds reflections, otherwise cars would be lit twice.
  maps = swap(C.lights_fragment_maps!, 'irradiance += getIBLIrradiance( geometryNormal );', '#if NUM_HEMI_LIGHTS == 0\n\t\t\tirradiance += getIBLIrradiance( geometryNormal );\n\t\t\t#endif') + /* glsl */`
#ifdef MR_AO
	irradiance *= mrAo;
	#ifdef RE_IndirectSpecular
		radiance *= mrAo;
	#endif
#endif
#ifdef MR_LOCAL
	{
		vec3 mrE = mrLightMap( vMrPos, mrN ) + mrHeadlights( vMrPos, mrN );
		irradiance += mrE;
		#ifdef RE_IndirectSpecular
			radiance += mrE * ( RECIPROCAL_PI * 0.5 ) + mrLightMapSpec( vMrPos, mrRay, material.roughness );
			#ifdef USE_CLEARCOAT
				clearcoatRadiance += mrLightMapSpec( vMrPos, mrRay, material.clearcoatRoughness );
			#endif
		#endif
	}
#endif
#ifdef MR_POINTS
	for ( int i = 0; i < 4; i ++ ) {
		if ( float( i ) >= mrCounts.x ) break;
		vec3 mrL; directLight.color = mrPoint( i, vMrPos, mrL ); directLight.direction = ( viewMatrix * vec4( mrL, 0.0 ) ).xyz; directLight.visible = true;
		RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
	}
#endif
`;
}

function inject(shader: WebGLProgramParametersWithUniforms, o: PatchOptions, lit: boolean, standard: boolean, premultiplied: boolean): void {
  let v = shader.vertexShader, f = shader.fragmentShader; const fog = o.fog !== false; Object.assign(shader.uniforms, samplers);
  v = swap(v, '#include <common>', '#include <common>\n#include <mr_pars_vertex>'); v = swap(v, '#include <fog_vertex>', '#include <mr_vertex>');
  const def = [o.shadow && 'MR_SHADOW', o.local && 'MR_LOCAL', o.points && 'MR_POINTS', o.sky && 'MR_SKY', o.ao && 'MR_AO', o.transmit && `MR_TRANSMIT ${o.transmit.toFixed(3)}`].filter(Boolean).map((d) => `#define ${d}\n`).join('');
  f = def + swap(f, '#include <common>', '#include <common>\n#include <mr_pars_fragment>');
  f = f.replace('#include <fog_fragment>', '');
  // Before tone mapping, so that patched materials also look right in a plain renderer that tone-maps in the material.
  if (fog) f = swap(f, '#include <tonemapping_fragment>', (o.fog === 'add' ? 'gl_FragColor.rgb = mrFogAdd( gl_FragColor.rgb, vMrPos );' : '#include <mr_fog_fragment>') + '\n#include <tonemapping_fragment>');
  if (o.soft) {
    Object.assign(shader.uniforms, softSampler); f = swap(f, '#include <mr_pars_fragment>', '#include <mr_pars_fragment>\n#include <mr_pars_soft>');
    f = swap(f, '#include <tonemapping_fragment>', `gl_FragColor${premultiplied ? '' : '.a'} *= mrSoft( ${o.soft.toFixed(3)} );\n#include <tonemapping_fragment>`);
  }
  if (lit) {
    if (!begin) lightChunks();
    if (o.ao) f = swap(f, '#include <color_fragment>', '#if defined( USE_COLOR_ALPHA )\n\tfloat mrAo = vColor.a; diffuseColor.rgb *= vColor.rgb;\n#else\n\tfloat mrAo = 1.0;\n\t#include <color_fragment>\n#endif');
    const wet = o.wet ? (standard ? `mrWetten( diffuseColor.rgb, roughnessFactor, mrN, ${Number(o.wet).toFixed(3)} );` : `float mrRough = 1.0; mrWetten( diffuseColor.rgb, mrRough, mrN, ${Number(o.wet).toFixed(3)} );`) : '';
    f = swap(f, '#include <normal_fragment_maps>', `#include <normal_fragment_maps>
	vec3 mrN = normalize( normal ${WORLD} ), mrGeoN = normalize( nonPerturbedNormal ${WORLD} );
	${wet}`);
    f = swap(f, '#include <lights_fragment_begin>', `#ifdef MR_SHADOW
	#ifdef MR_TRANSMIT
	float mrSunVis = mrSunShadow( vMrPos, mrGeoN );
	#else
	float mrSunVis = dot( mrGeoN, gSunDir ) > 0.0 ? mrSunShadow( vMrPos, mrGeoN ) : 0.0;
	#endif
	#endif
	` + begin);
    f = swap(f, '#include <lights_fragment_maps>', maps);
  }
  shader.vertexShader = v; shader.fragmentShader = f;
}

/** Connect a material to the shared lighting, fog and weather. Returns the same material. Calling it twice is harmless. */
export function patch<T extends Material>(material: T, options: PatchOptions = {}): T {
  if (known.has(material)) return material;
  const m = material as any, standard = !!m.isMeshStandardMaterial, lit = standard || !!m.isMeshLambertMaterial, custom = !!m.isShaderMaterial;
  const o: PatchOptions = { shadow: lit, local: lit, points: lit, sky: standard, wet: false, ao: false, transmit: 0, soft: 0, fog: material.blending === AdditiveBlending ? 'add' : true, ...options };
  known.set(material, o); live.push(new WeakRef(material));
  const prev = material.onBeforeCompile, own = prev !== Material.prototype.onBeforeCompile, keyed = material.customProgramCacheKey !== Material.prototype.customProgramCacheKey;
  const prevKey = keyed ? material.customProgramCacheKey.bind(material) : own ? (): string => prev.toString() : (): string => '';
  if (custom) {
    const sm = material as unknown as ShaderMaterial, all = sm.fragmentShader.includes('mr_pars_soft') ? { ...samplers, ...softSampler } : samplers; Object.assign(sm.uniforms, all);
    material.onBeforeCompile = (shader, renderer) => { prev.call(material, shader, renderer); ensureGlobals(renderer); Object.assign(shader.uniforms, all, samplers); };
    material.customProgramCacheKey = () => `mr${shaderConfig()}|${prevKey()}`; return material;
  }
  if (m.fog !== undefined) m.fog = false;                // three's own fog must never be compiled in
  const key = `mr${standard ? 'S' : lit ? 'L' : 'B'}${o.shadow ? 's' : ''}${o.local ? 'l' : ''}${o.points ? 'p' : ''}${o.sky ? 'y' : ''}${o.ao ? 'a' : ''}${o.fog === 'add' ? 'F' : o.fog ? 'f' : ''}w${Number(o.wet || 0).toFixed(3)}t${Number(o.transmit || 0).toFixed(3)}s${Number(o.soft || 0).toFixed(3)}`;
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms, renderer: WebGLRenderer) => { prev.call(material, shader, renderer); ensureGlobals(renderer); inject(shader, o, lit, standard, material.premultipliedAlpha); };
  material.customProgramCacheKey = () => `${key}|${shaderConfig()}|${prevKey()}`;
  return material;
}
