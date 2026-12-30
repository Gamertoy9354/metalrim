# World building contract - for everyone who writes a chunk layer or a world material

Read after ARCHITECTURE.md, WORLD_DESIGN.md, `src/core/contracts/world.ts` and `docs/modules/world-core.md`. Goal: twelve specialists, one seamless island.

## 1. Who draws what (no holes, no z-fighting, no double work)
| Layer (file in `src/world/layers/`) | owns |
|---|---|
| `terrain` | natural ground everywhere except where a road, junction or urban lot covers it completely; cliffs, beaches, sea floor near the shore. Under paved areas the terrain lies >= 0.35 m below the surface or is left out. Cuts holes at tunnel portals. Ocean and lakes. |
| `roads` | everything from the outer edge of the left pavement to the outer edge of the right pavement: lanes, medians, kerbs, gutters, pavements, junction areas incl. corner pavements, shoulders, a 1.5 m ragged verge on country roads, markings and road decals. Outer edges get a 0.6 m vertical skirt down so that nothing shines through. |
| `structures` | what carries or encloses roads: viaduct decks from below, girders, pillars, abutments, retaining walls, tunnels with portals, all barriers, guard rails, sound walls, gantry frames, toll plazas. |
| `lots` (urban) | ground and content of lots in core, neon, midtown, park, industrial, harbor and beach districts that are not buildings: plazas, parks, parking lots, courtyards, yards, construction sites, promenade. |
| `outskirts` | the same for suburb, town, farmland, airfield, circuit, forest clearings: gardens, driveways, fences, fields, farmyards, runway surroundings, run-off areas. |
| `buildings` | every BuildingDef: walls, roofs, shopfronts, roof structures. Walls start 0.4 m below `y`. |
| `landmarks` | every Landmark. |
| `vegetation` | street trees, park trees, forests, bushes, grass, rocks. |
| `props` | street furniture along roads, lamps, signals, signs, wires, clutter on pavements, parked-car slots. |
| `signs` | shop fascias, blade signs, billboards, LED screens, roof neon, destination texts. |

Edges must meet: the outer edge of a pavement and the lot behind it have the same height; lots tuck 5 cm under neighbours. The height authority is `ctx.height(x,z)` for terrain incl. road shaping, `edge.pts` + bank for roads, `lot.y` for lots.
A thing belongs to the chunk that contains its reference point (building centre, prop position, middle of a road sample segment), so nothing is built twice. Large landmarks belong to one chunk and stay visible at all LODs.

## 2. Materials (`WorldMat`) and what the vertex attributes mean
Common: position (chunk-relative x,z), normal, uv in **metres**, colour rgb = tint (multiplies the albedo, 1 = unchanged), a = baked ambient occlusion, data = 4 bytes:

| mat | data.x | data.y | data.z | data.w | notes |
|---|---|---|---|---|---|
| `ground` | ground-set layer A | markings: profile id; blending: layer B | flags | wear, or blend A->B 0..255 | flags: 1 = road markings (uv.x = lateral metres from the centreline, + = left; uv.y = metres along the edge), 2 = blend A->B by w with height-aware noise, 4 = covered (tunnel, under a roof or deck: stays dry), 8 = steep, use projection along the normal, 16 = no puddles, 32 = polished (more reflective when dry: circuit, garage floors) |
| `building` | facade-set layer | columns offset / window phase | per-building seed | flags | uv.x = metres along the wall, uv.y = metres above the start of the tile zone. flags: 1 = windows can light up, 2 = ground-floor strip (shop interior), 4 = roof surface (use ground-set layer in x), 8 = never lit (blank), 16 = always lit, 32 = LED/curtain-wall accent at night. Owner: buildings agent; landmarks may use it. |
| `prop` ("solid") | roughness | metalness | emissive strength at night | ground-set layer for surface texture + 1, 0 = none | plain painted, metal and concrete geometry: structures, landmarks, containers. Textures are projected with uv in metres. Owner: structures agent (`src/render/materials/solid.ts`). |
| `decal` | atlas id | normal strength | wetness gain | opacity | uv = 0..1 inside the atlas. Alpha blended, polygon offset, drawn after ground. Owner: roads agent. |
| `neon` | atlas id | flicker / animation group | glow strength | mode | uv = 0..1 atlas (signs_a, signs_b). mode: 0 painted sign lit from outside, 1 back-lit box, 2 neon tubes, 3 LED screen (animated frames), 4 plain emissive colour (uses the tint). Owner: signs agent. |
| `foliage` | - | - | wind phase | wind strength | merged hedges, ivy, grass cards, uv = 0..1 in the tree atlas, alpha tested. Owner: vegetation agent. |
| `glass` | tint | opacity | lit at night | - | real transparency, use sparingly (bus shelters, skybridges, greenhouses). Owner: buildings agent. |
| `water` | depth 0..255 = 0..12 m | shore distance 0..255 = 0..30 m | flow | kind (0 lake, 1 pool, 2 fountain) | lakes, ponds, pools. The ocean is its own system. Owner: terrain agent. |

Layer indices come from the manifests (`ground.json`, `facade.json`); inside the worker use the name -> index maps offered by the world core. Never invent a second material for something that fits one of these: draw calls and shader programs are precious.

## 3. Colliders and drivable ground
* Only LOD 0 emits colliders and `out.ground(...)`. Roads, junctions, pavements (kerb faces become 45 degree ramps so that wheels climb them), lots and terrain emit their drivable triangles; keep them coarse (a 5 m road segment = a few triangles) and free of T-junctions wider than 2 cm.
* Boxes for buildings, wall strips for barriers, cylinders for pillars and big trees. Breakable things (lamps, signs, bins, benches, hydrants, fences ...) never become static colliders: the breakables system handles them.
* Nothing solid may stick into a driving lane; check the clearance against `edge.pts` and the lane widths.

## 4. Levels of detail
LOD0 to LOD1 happens only 200 m from the camera at LOW: silhouettes, colours, window patterns, road markings and lamp positions must be identical, only small geometry disappears. LOD1 to LOD2 at 640 m: massing, average colours and lit windows must match. Fog hides nothing at noon.
`detail` 0..3 adds geometry on stronger machines: 0 is the reference laptop and must already look great.
Lights: emit `out.light` for LOD 0, 1 and 2 (LOD2: street lamps, beacons and floodlights only; they become the sparkling carpet of the city seen from the mountain).

## 5. Beauty rules
* Real places have order first and mess second: align, repeat with rhythm, then break the rhythm on purpose. Every 50 m of street something should catch the eye.
* Scale is sacred: doors 2.1 m, floors 3-4 m, kerbs 15 cm, lamps 9 m, trees 8-16 m, lanes 3-3.5 m. Compare with a car in the picture.
* Colour: a restrained, slightly warm city (concrete, brick, glass, asphalt), saturated accents only from signs, vehicles, foliage, awnings and light. No pure greys, no neon-green grass.
* Contact: nothing floats, nothing is stuck in the ground; bake AO where walls meet floors, dirt where water would run.
* Judge from the driver's seat first: camera 1.2 m above the road at 60, 120 and 250 km/h, then from the chase camera, the drone and the mountain. Take pictures at noon, sunset and on a rainy night.
