# Render core

`src/render/` pipeline, globals, patch, shadows, post/{bloom,composite,screen}. Test scene `labs/render.html`, lab factory `labs/_game.ts`.

One frame: pre-passes (shadow maps 100, light map 200, probe 300) -> scene in HDR (R11G11B10, reversed 32-bit float depth, MSAA by preset) -> particles
(`LAYER.fx`) -> post effects -> bloom -> composite (exposure, FXAA, film curve, grade, vignette, speed blur, grain, dither) -> canvas.

## Rules for every module
* Materials go through `patch(material, options)` right after creation, clones again (three does not copy `onBeforeCompile`). They output linear HDR radiance.
* Never add three.js lights, `scene.fog`, `castShadow`/`receiveShadow` or tone mapping. Never call `renderer.resetState()` (it switches reversed depth off).
* Cameras must be `PerspectiveCamera` or `OrthographicCamera`. For culling use `cameraFrustum(camera, frustum)` or `pipeline.frustum` (last drawn frame).
* Units: light = irradiance, so a white surface under `E` shows `E / PI`. Emissive = radiance: about 1 = white paper by day, 4..15 = glowing sign or lamp at night.
* Sky: draw it with `gl_Position.z = MR_FAR_Z * gl_Position.w`, `depthWrite: false`, a late `renderOrder` and `frustumCulled = false`. The horizon must equal `mrFogColor(dir)`.
* `if (pipeline.overridden) return;` in whatever writes sun, sky and fog into `G`: a scene override (garage) owns these values while it is active.

## Materials
```ts
import { patch } from '../render/patch.ts';
const wall = patch(new MeshStandardMaterial({ map }), { wet: 0.8, ao: true });
```
| option | meaning | default |
|---|---|---|
| shadow | receive sun shadows | true (lit types) |
| local | light map + the player's headlights | true (lit types) |
| points | the four dynamic lights | true (lit types) |
| sky | analytic reflection of sky and town instead of three's; skipped with an envMap | true (Standard, Physical) |
| wet | porosity in the rain: 1 asphalt, stone, cloth .. 0.01 paint, glass; false = dry | false |
| ao | vertex colour alpha = baked occlusion (world vertex format) | false |
| transmit | 0..1 light through leaves, awnings, banners | 0 |
| soft | fade out over n metres where a particle cuts through things (`LAYER.fx` only) | 0 |
| fog | true, `'add'` (additive: fade out) or false | true, `'add'` for AdditiveBlending |

Every different combination of options, maps and geometry type is one more shader program (budget 45 at LOW): reuse the combinations above, do not invent new `wet` values.
Own shader code in built-in materials: assign `onBeforeCompile` and `customProgramCacheKey` first, then call `patch()`.

Hand-written shaders use the library and call `patch(material)` to receive samplers and preset changes:
```glsl
// vertex                                           // fragment
#include <mr_pars_vertex>                           #include <mr_pars_fragment>
#include <begin_vertex>                             MrSurface s = mrSurface(albedo, normal, roughness);   // then set s.metal, s.ao, s.emissive, s.spec, s.geoNormal
#include <project_vertex>                           mrWetten(s.albedo, s.rough, s.normal, 1.0);
#include <mr_vertex>   // fills vMrPos              gl_FragColor = vec4(mrFog(mrShade(s, vMrPos, normalize(gCamPos - vMrPos)), vMrPos), 1.0);
```
Library (`src/render/globals.ts`): `gTime gDelta gCamPos gSunDir gSunColor gSkyColor gGroundColor gZenith gNight gWet gRain gWind gUser[8]`, `mrFog mrFogAdd mrFogColor mrTransmittance`,
`mrSunShadow mrHeadlights mrPoints mrLightMap mrLightMapSpec`, `mrSkyReflect mrCityReflect mrEnvBrdf mrSpec`, `mrWindSway mrHash mrNoise mrIgn mrLinearDepth`. Unused functions cost nothing.
Shared values live in one uniform buffer: write `G.x.value`, never add per-material uniforms for global state. `G.user[0..7]` are free; claim a slot here: (none taken).

## Light
* Environment writes `G.sunDir sunColor shadowStrength skyColor groundColor zenith skyline night wet rain wind fog*` once per frame in `update()`.
  `skyline` = colour and height (sin of elevation, 0.35 downtown, 0 country) of the buildings that glossy surfaces reflect.
* `points.add(x, y, z, r, g, b, radius)` every frame in `update()`: police, explosions, sparks. The four strongest seen from the camera are used.
* `setHeadlights(carObject, leftLamp, low, high)` for the player's car: low beam with cut-off and kerb kink, high beam. `setHeadlights(null)` = off.
* `provideLightMap(glsl, uniforms)` once: replaces the stub `mrLightMap(p, n)` (irradiance) and `mrLightMapSpec(p, r, rough)` (radiance) in all programs.

## Shadows
`castShadow(object, kind, { deep, proxy, material })`; nothing casts by default.
| kind | for | cost |
|---|---|---|
| `dynamic` (near) | cars, people, debris | drawn every frame, +-38 m (LOW) .. +-70 m (ULTRA) ahead of the camera |
| `static` (far, both) | buildings, bridges, terrain | cached: +-90..140 m at about 9 cm per texel, +-420..640 m coarse |
| `small` | lamp posts, trees, fences | cached, only in the sharp +-90 m map |

* Cached maps follow the camera and sun by themselves (redrawn in the background, at most 60 k triangles per frame at LOW, cross-faded).
  After adding, removing or moving static casters call `pipeline.shadows.markDirty()` once per batch.
* Objects with 10 k+ triangles: give the shadow a few boxes, `castShadow(boxes, 'static', { proxy: true })`. Proxies are never visible.
* Alpha-tested built-in materials, instancing, batching, skinning and morphing work as they are. Hand-written vertex motion needs `material: ShaderMaterial` ending in `#include <mr_caster_vertex>`.
* A static object that starts to move (a lamp post is hit): `castShadow(o, 'dynamic')` and `markDirty('mid')`.

## Picture
* `pipeline.look` is the lasting style (exposure, contrast, saturation, temperature, lift / gamma / gain, bloom, vignette, eye adaptation). The environment owns it, photo mode may borrow it. All grading is free: it is baked into a table.
* `pipeline.accent` is for one frame, any system adds to it in `update()`: `accent.blur += 0.6 * speed01; accent.flash = Math.max(accent.flash, 0.8);`
  `accent.clear` = ellipse that stays sharp in the speed blur (the car on screen).
* After a camera cut or teleport: `pipeline.composite.resetEye()`.

## Pipeline
* `addPrePass(draw, order)`, `addPost({ name, order, kind, active, render, resize, passes })`; both return a function that removes them. `'replace'` reads `c.color` and writes the whole
  picture to `c.output`; `'over'` blends on top. Only the lower left `c.width x c.height` pixels are in use: sample at `vUv * c.uv`, draw with `pass.draw(c.renderer, c.output, c.width, c.height)` (`ScreenPass` in `post/screen.ts`).
* `await pipeline.warmup(scene, extra)` before the first frame; put things that appear later (sparks, smoke, police lights) into `extra`.
* `setScene({ scene, camera })` draws the garage instead of the world, `null` goes back. `capture(w, h)` gives a PNG at any size with 4x MSAA.
* `lockScale(s)` pins the resolution for comparisons, `view = 'depth' | 'shadow-near' | 'shadow-world' | 'bloom'` shows the buffers.
* Resolution scale moves between `quality.p.scaleMin` and `scaleMax` only when frames are late and the GPU is the reason. Targets are never reallocated for it.

## Test
```
node tools/shot.mjs --url "/labs/render.html?q=low&ui=0&still&hour=18" --out shots/x.png --shots "a:__lab.cam(6,1.6,6,1,0.8,-2,50);;b:__lab.hour(22)"
```
`?empty` leaves only sky and ground (pipeline cost), `?lights=0`, `?wet=1`, `?scale=1`, `?view=depth`. Without `ui=0` a panel offers all switches. `__lab.pipeline.gpu` = milliseconds per section.
Measured on the reference laptop (LOW, GPU saturated, both lanes of the lock): NUMBERS

## Known limits
* Shadows end at 420 m (LOW) and fade out before; nothing thinner than about 9 cm casts a continuous shadow (cables, wires: leave them out).
* Only the player's headlights light the road; the lamps of other cars need sprites or light map entries.
* `wet` darkens and polishes surfaces, puddles and ripples belong to the ground material. Contact shadows under cars belong to the car module (blob or AO).
* GPU timers do not exist in Safari and Firefox: there the resolution follows the frame rate alone.
