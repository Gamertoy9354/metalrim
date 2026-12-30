# World design - CALDERA ISLAND and RIM CITY

The map is the star of the game: big, dense, beautiful, readable at 300 km/h and rewarding at walking pace. Fiction: a volcanic island in the Pacific. The dead volcano, Mt. Kurogane ("black metal"), gave the
city its iron foundries, its car culture and its name. The expressway that circles the island is simply called **The Rim**. Mood references (feeling only): Tokyo's Shuto expressway at 2 a.m., Hong Kong side streets,
LA palms at golden hour, Akina's hairpins, San Francisco hills, a sleepy American main street.

8192 x 8192 m, x east, z south (north = -z). Coordinates below are design targets; the generator may shift them a little for good flow, never the overall composition.

## 1. Geography
* Island about 7.2 km across, irregular coast with bays, headlands, cliffs in the north-west, beaches in the south. Sea floor falls to -30 m. Everything outside is ocean to the horizon.
* **Mt. Kurogane** (-1750, -1900): caldera, crater rim radius ~600 m at 430-520 m altitude, crater lake at 350 m inside, ridged outer slopes to ~1800 m radius, basalt cliffs, pine forest below 300 m, bare rock and scree above.
* **Iron Bay**: inlet from the west between the mountain and the harbour, centre (-2850, 500), reaching x = -1800.
* **Mirror Lake** reservoir (200, -950), ~600 x 380 m, held by a curved concrete dam on its south side with a road on the crest. Foothills between city and mountain, 40-160 m.
* **Cedar Heights** hills 20-95 m around (1950, 700) with steep straight streets: crests for jumps.
* City plateau 5-14 m, gently falling to the sea. Eastern farmland rolls between 15 and 60 m. Quarry pit at (600, -2550).

## 2. Districts (centre, rough size, character)
| District | Where | Character |
|---|---|---|
| **The Core** (core) | (250, 1150), 900 x 800 | Financial downtown. 30-70 storeys, tallest 310 m. Wide avenues, plazas, glass and stone, clean pavements, skybridges, underpass. |
| **Neon Ward** (neon) | (-480, 1550), 650 x 620 | Nightlife: 6-16 storeys, narrow streets, grid rotated ~17 deg, vertical signs, LED screens, scramble crossing, alleys, hanging wires, lanterns, vending machines. The most beautiful place at night in the rain. |
| **Midtown** (midtown) | ring around the Core | 4-14 storeys brick, stone, art deco; shops at street level, water tanks, fire escapes, corner cafes, small parking lots. |
| **Ashford Park** (park) | (330, 520), 640 x 340 | Big city park: pond, loop road, old trees, bandstand, food trucks. |
| **Old Foundry** (industrial) | (-1200, 950), 720 x 820 | Brick factories, sawtooth roofs, chimneys, rail yard, silos, pipes, wide cracked roads, drift spots. |
| **Harbor Nine** (harbor) | (-2250, 2000), 1300 x 1050 | Container terminal with gantry cranes, warehouses, fuel tanks, dry dock, ferry. Huge open concrete: the drift playground. |
| **Palm Strand** (beach) | z 2700-3150, x -1100..1700 | Ocean boulevard, hotels, pastel art deco, palms, promenade, pier with Ferris wheel, volleyball, lifeguard towers. |
| **Cedar Heights** (suburb) | (1950, 700), 1150 x 1100 | Hilly villas and terraces, gardens, garages, big trees, switchback Lombard-style street. |
| **Eastlake** (suburb) | (1650, 1850), 900 x 900 | Flat suburb: curving streets, cul-de-sacs, school, mall with parking lot, sports fields. |
| **Millbrook** (town) | (1950, -1900), 850 x 700 | The small town: main street with brick shops, church, town hall, diner, water tower, gas station, motel, wooden houses, railway crossing. |
| **Goldfields** (farmland) | around Millbrook | Wheat, vineyards, barns, silos, wind turbines, long straight country roads with crests. |
| **Vulcan Field** (airfield) | (2900, -500), runway 1600 m N-S | Half-abandoned airfield: hangars, tower, parked planes, drag strip, top-speed runs. |
| **Obsidian Ring** (circuit) | (2650, 2100), 3.2 km lap | Race track with pit lane, grandstands, kerbs, gravel traps, tyre walls. |
| **Kurogane Pass** (mountain) | mountain | Touge road with hairpins, viewpoints, observatory, shrine gate, tea house, cable car station, tunnel through the crater wall. |
| **Northwood** (forest) | x -700..1300, z -3200..-1300 | Pine and mixed forest, log cabins, sawmill, quarry with ramps, gravel roads. |

## 3. Roads (about 200 km, all connected, drivable without a single dead physics edge)
* **R1 The Rim** - 23 km ring expressway, 2 x 3 lanes near the city, 2 x 2 elsewhere, median barrier, sound walls, gantry signs, lamps. Control points (clockwise from the bridge's south landing): (-2850,1400) (-2720,2300) (-2100,2780)
  (-1200,2700) (0,2660) (1100,2650) (1900,2620) (2500,2950) (3150,2500) (3350,1700) (3300,800) (3450,-100) (3500,-900) (3300,-1800) (2900,-2600) (2100,-3100) (1000,-3250) (0,-3200) (-800,-3250) then the **North Rim Tunnel** (-1300,-3200)->(-2200,-3000),
  (-2900,-2500) (-3250,-1700) (-3250,-900) (-2950,-350), then the **Iron Bay Bridge** (1.7 km suspension bridge, deck at 48 m, towers 170 m) back to the start. Elevated on pillars behind Palm Strand (x -2000..1900).
* **C1 Inner Loop** - elevated 2 x 2 expressway around downtown, 5.8 km, deck 10-14 m above the street, rounded rectangle x -900..1100, z 500..2050 with esses, a dip under a skyscraper and a short tunnel. THE place for traffic weaving.
* **R5 Crosstown** - expressway from the bridge landing via C1 to the east coast. **Link South** (100,2050)->(100,2650). **R7 Parkway** - 2 x 2 at grade north from (200,500) past Mirror Lake to the Rim near (2100,-3100), wooded median.
* **~14 interchanges** (ramps, merges, one spiral) and 5 toll-plaza/parking areas; one rest area on the Rim with a car meet.
* **City grid**: avenues (2 x 2 + turn lanes, medians) every 250-300 m, streets between them, one-way lanes and alleys in Neon Ward, waterfront road along the harbour, diagonal boulevard from the Core to the pier. Blocks 80-140 m, never a perfect chessboard:
  jogs, diagonals, plazas, T-junctions, rotated districts.
* **Kurogane Pass** - from (-700,-900) up the south-east slope with 9 hairpins to the crater rim, 3.5 km along the rim, down the north-west side to the Rim road at (-2700,-2650). 7 m wide, stone walls and guardrail, camber, drift heaven.
* **Cliffside Drive** along the west and north-west coast, **country roads** through Goldfields, **gravel roads** in Northwood, the **circuit**, the **runway**, pier and beach access, multi-storey car park with a drivable spiral, underpasses.
* Limits: grade <= 5 % expressway, 8 % streets (18 % on two Cedar Heights hills), 11 % touge; vertical curves smooth (no kinks: constant-radius crests); plan radius >= 280 m expressway, 60 m ramps, 9 m hairpins. Superelevation in fast bends (up to 6 deg), 3 deg touge.

## 4. Streetscape detail (this is what makes it look real)
* Road surface: several asphalts, patches, cracks, sealed joints, tyre-darkened wheel tracks, oil spots, manholes, drains, expansion joints on bridges, cat's eyes. Markings from the shader (lane lines, edge lines) plus decals (crosswalks, stop lines,
  arrows, bus lanes, bike lanes, yellow boxes, parking bays, school/speed text). Worn paint. Puddles and full reflections when wet.
* Kerbs with granite edge and painted segments, lowered kerbs at crossings, tree grates, pavers changing per district, gutters.
* Street furniture everywhere, sensibly aligned and spaced: lamps, signals on mast arms, signs, gantries with real destination names, bins, benches, hydrants, mailboxes, parking meters, bus shelters, vending machines, planters, cafe tables, bike racks,
  dumpsters, crates, cones, barriers, scaffolding, power poles with wires, AC units, roof tanks, antennas, billboards. Most of it is breakable.
* Buildings: base / shaft / crown composition, ground floors 4.5-5 m tall with real shopfronts, entrances, awnings, projecting and rooftop signs; parapets, ledges, balconies, pilasters, setbacks, stair cores, roof clutter. No two neighbours alike, no blank fronts to
  streets, party walls plain. Corner buildings address both streets. Footprints follow the block, courtyards inside.
* Night: warm and cool windows switching on over time, shop light spilling on the pavement, neon, LED screens, lamp pools, blinking aircraft beacons, lit bridge cables, tunnels in sodium orange and white.
* Water with foam at the shore, boats, buoys, lighthouse beam. Clouds, birds, steam from manholes, blowing paper and leaves.

## 5. Facade texture set (`public/assets/world/facade`, manifest `facade.json`, one tile = `metres` wide and `tall` metres high)
Shaft tiles (tile in both directions): glass_blue, glass_dark, glass_green, glass_fins, office_concrete, office_ribbon, office_stone, artdeco, brick_red, brick_brown, brick_white, plaster_warm, plaster_white, apartment_balcony, apartment_asia, neon_mixed,
panel_block, warehouse_brick, corrugated, concrete_blank, brick_blank, house_siding, house_brick, house_stucco, parking_deck. Ground-floor strips (tile horizontally, 4.8 m tall): shop_modern, shop_classic, shop_neon, lobby_tower, shop_town, garage_doors,
entrance_apartment. Each has `cols` x `rows` windows so the shader can light windows individually.

## 6. Chunk layers and budgets
256 m chunks, built in the worker. Layers in order: terrain, roads (surfaces, junctions, kerbs, pavements, markings), structures (bridges, tunnels, pillars, barriers), buildings, landmarks, vegetation, props, lights.
| | build time (ref. laptop) | vertices |
|---|---|---|
| LOD0, detail 0 | <= 70 ms | <= 45 k typical, 70 k dense downtown |
| LOD0, detail 3 | <= 250 ms | <= 160 k |
| LOD1 | <= 15 ms | <= 7 k - same massing and textures as LOD0, no small geometry, so the switch is invisible |
| LOD2 | <= 3 ms | <= 700 - skyline silhouette, coarse terrain, main roads |
Loaded sets: LOD0 within `quality.p.lod0`, LOD1 within `lod1`, LOD2 for the whole island at start (one or two multi-draw batches). Terrain LODs meet without cracks (skirts).

## 7. Landmarks (each one must be recognisable on the horizon)
Iron Bay Bridge · Kurogane Tower (290 m lattice/TV tower in the Core, lit at night) · twin Anvil Towers with skybridge · Neon Ward scramble with four LED facades · Ashford Park · St. Ember cathedral · Foundry chimneys and blast furnace · container cranes of Harbor Nine ·
ferry and tanker · Caldera Pier with Ferris wheel and roller coaster · RIM CITY hillside sign (letters 14 m) on the foothill facing the city · dam · observatory dome on the crater rim · red shrine gate on the pass · Millbrook church and water tower ·
wind turbines · control tower and hangars · circuit grandstands · lighthouse on the north-west cape · stadium in Eastlake · multi-storey car park.

## 8. Points of interest (ids go to `pois`)
1 home garage (Old Foundry), 2 more garages, 1 dealership (Core), 6 gas stations (drive-through repair), 9 circuit/sprint starts, 6 drift zones, 5 touge time trials, 2 drag strips, 14 speed traps, 8 speed zones, 16 jumps (ramps, crests, broken bridge, quarry, car park roof),
24 smashable billboards, 40 hidden golden rims, 10 viewpoints, 6 spawn points.
