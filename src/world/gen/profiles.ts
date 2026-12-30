// Every kind of road cross-section on the island. The numbers here decide the character of a street: widths, lanes, trees, barriers.
import { SURFACE, type SurfaceName } from '../../core/surfaces.ts';
import type { BarrierKind, LampKind, RoadClass, RoadProfile } from '../../core/contracts/world.ts';

interface Def {
  cls: RoadClass; name: string; f: number; b?: number; w: number;                          // lanes a->b, lanes b->a, lane width
  med?: number; medKind?: RoadProfile['medianKind']; sh?: number; shL?: number; park?: number; // median, shoulder right (and left unless shL is given), parking strip
  walk?: number; walkL?: number; walkR?: number; kerb?: number; bar?: BarrierKind; barL?: BarrierKind; barR?: BarrierKind;
  surf?: SurfaceName; layer?: string; mark?: RoadProfile['marking']; limit: number; lamps?: LampKind; gap?: number;
}
const D = {
  // ---- expressways
  rimWide:      { cls: 'highway', name: 'Rim, 2 x 3', f: 3, b: 3, w: 3.6, med: 2.6, medKind: 'barrier', sh: 2.4, bar: 'jersey', mark: 'highway', limit: 120, lamps: 'highway', gap: 42 },
  rimWall:      { cls: 'highway', name: 'Rim, 2 x 3 with sound walls', f: 3, b: 3, w: 3.6, med: 2.6, medKind: 'barrier', sh: 2.4, bar: 'wall', mark: 'highway', limit: 120, lamps: 'highway', gap: 42 },
  rimCoast:     { cls: 'highway', name: 'Rim, 2 x 2 coast', f: 2, b: 2, w: 3.6, med: 3.0, medKind: 'barrier', sh: 2.6, bar: 'rail', mark: 'highway', limit: 130, lamps: 'highway', gap: 60 },
  rimBridge:    { cls: 'highway', name: 'Iron Bay Bridge deck', f: 3, b: 3, w: 3.5, med: 2.0, medKind: 'barrier', sh: 1.8, bar: 'cable', layer: 'asphalt_fine', mark: 'highway', limit: 110, lamps: 'highway', gap: 36 },
  rimTunnel:    { cls: 'highway', name: 'North Rim Tunnel', f: 2, b: 2, w: 3.5, med: 2.4, medKind: 'barrier', sh: 1.5, bar: 'wall', layer: 'asphalt_worn', mark: 'highway', limit: 100, lamps: 'none', gap: 12 },
  loop:         { cls: 'highway', name: 'Inner Loop deck', f: 2, b: 2, w: 3.4, med: 1.6, medKind: 'barrier', sh: 1.0, bar: 'wall', layer: 'asphalt_patched', mark: 'highway', limit: 80, lamps: 'highway', gap: 30 },
  loopTunnel:   { cls: 'highway', name: 'Inner Loop tunnel', f: 2, b: 2, w: 3.4, med: 1.6, medKind: 'barrier', sh: 1.0, bar: 'wall', layer: 'asphalt_worn', mark: 'highway', limit: 60, lamps: 'none', gap: 10 },
  crosstown:    { cls: 'highway', name: 'Crosstown', f: 2, b: 2, w: 3.5, med: 2.4, medKind: 'barrier', sh: 1.9, bar: 'jersey', mark: 'highway', limit: 100, lamps: 'highway', gap: 40 },
  parkway:      { cls: 'highway', name: 'Parkway, wooded median', f: 2, b: 2, w: 3.5, med: 8, medKind: 'planted', sh: 1.6, bar: 'none', mark: 'highway', limit: 100, lamps: 'none', gap: 60 },
  toll:         { cls: 'highway', name: 'Toll plaza', f: 5, b: 5, w: 3.6, med: 3, medKind: 'barrier', sh: 1.5, bar: 'jersey', surf: 'concrete', layer: 'concrete_slabs', mark: 'highway', limit: 40, lamps: 'flood', gap: 40 },
  ramp:         { cls: 'ramp', name: 'Ramp', f: 1, w: 4.4, sh: 1.8, shL: 1.0, bar: 'jersey', mark: 'highway', limit: 60, lamps: 'highway', gap: 38 },
  connector:    { cls: 'ramp', name: 'Two-lane connector', f: 2, w: 3.5, sh: 1.7, shL: 0.9, bar: 'jersey', mark: 'highway', limit: 70, lamps: 'highway', gap: 38 },
  countryRamp:  { cls: 'ramp', name: 'Country ramp', f: 1, w: 4.4, sh: 1.8, shL: 1.0, bar: 'rail', mark: 'highway', limit: 70, lamps: 'none', gap: 45 },
  spiral:       { cls: 'ramp', name: 'Spiral ramp', f: 1, w: 5.0, sh: 1.2, shL: 1.2, bar: 'wall', surf: 'concrete', layer: 'concrete', mark: 'highway', limit: 40, lamps: 'highway', gap: 24 },
  restArea:     { cls: 'lane', name: 'Parking area', f: 2, w: 4.4, park: 5.4, sh: 0.4, walk: 3, kerb: 0.12, mark: 'city', limit: 30, lamps: 'flood', gap: 40 },
  // ---- avenues
  grandBlvd:    { cls: 'avenue', name: 'Grand boulevard', f: 3, b: 3, w: 3.25, med: 6, medKind: 'planted', sh: 0.4, walk: 6.5, mark: 'city', limit: 60, lamps: 'city', gap: 28 },
  coreAvenue:   { cls: 'avenue', name: 'Downtown avenue', f: 2, b: 2, w: 3.3, med: 2.4, medKind: 'curb', sh: 0.3, park: 2.3, walk: 5.5, mark: 'city', limit: 60, lamps: 'city', gap: 28 },
  midAvenue:    { cls: 'avenue', name: 'Midtown avenue', f: 2, b: 2, w: 3.2, med: 0.6, medKind: 'paint', sh: 0.3, park: 2.2, walk: 4.2, layer: 'asphalt_patched', mark: 'city', limit: 60, lamps: 'city', gap: 30 },
  greenAvenue:  { cls: 'avenue', name: 'Tree-lined avenue', f: 2, b: 2, w: 3.2, med: 5, medKind: 'planted', sh: 0.3, park: 2.2, walk: 4.5, mark: 'city', limit: 60, lamps: 'city', gap: 30 },
  ringAvenue:   { cls: 'avenue', name: 'Avenue under the Inner Loop', f: 2, b: 2, w: 3.3, med: 4.4, medKind: 'curb', sh: 0.4, park: 2.2, walk: 3.6, layer: 'asphalt_patched', mark: 'city', limit: 60, lamps: 'city', gap: 30 },
  viaductAve:   { cls: 'avenue', name: 'Avenue under the Rim', f: 2, b: 2, w: 3.3, med: 10, medKind: 'curb', sh: 0.4, walk: 3.6, layer: 'asphalt_worn', mark: 'city', limit: 60, lamps: 'city', gap: 30 },
  diagonal:     { cls: 'avenue', name: 'Diagonal boulevard', f: 2, b: 2, w: 3.3, med: 4.5, medKind: 'planted', sh: 0.3, park: 2.3, walk: 6, mark: 'city', limit: 60, lamps: 'city', gap: 26 },
  oceanBlvd:    { cls: 'avenue', name: 'Ocean boulevard with palms', f: 2, b: 2, w: 3.3, med: 4, medKind: 'planted', sh: 0.2, park: 2.4, walkL: 4.5, walkR: 8, surf: 'concrete', layer: 'concrete', mark: 'city', limit: 60, lamps: 'city', gap: 26 },
  foundryAve:   { cls: 'avenue', name: 'Foundry avenue, wide and broken', f: 2, b: 2, w: 3.5, sh: 1.5, walk: 2.6, surf: 'asphaltWorn', layer: 'asphalt_worn', mark: 'old', limit: 60, lamps: 'city', gap: 40 },
  harbourAve:   { cls: 'avenue', name: 'Harbour truck avenue', f: 2, b: 2, w: 3.6, med: 1, medKind: 'paint', sh: 1.2, walk: 2, surf: 'concrete', layer: 'concrete_slabs', mark: 'city', limit: 60, lamps: 'flood', gap: 48 },
  underpass:    { cls: 'avenue', name: 'Underpass', f: 2, b: 2, w: 3.3, med: 0.8, medKind: 'barrier', sh: 0.8, bar: 'wall', surf: 'concrete', layer: 'concrete', mark: 'city', limit: 60, lamps: 'none', gap: 12 },
  // ---- city streets
  coreOneWay:   { cls: 'street', name: 'Downtown one-way street', f: 3, w: 3.2, park: 2.2, sh: 0.3, walk: 4.6, mark: 'city', limit: 50, lamps: 'city', gap: 28 },
  coreStreet:   { cls: 'street', name: 'Downtown street', f: 1, b: 1, w: 3.3, park: 2.3, sh: 0.3, walk: 4.6, mark: 'city', limit: 50, lamps: 'city', gap: 28 },
  coreAlley:    { cls: 'lane', name: 'Downtown service lane', f: 1, w: 3.8, sh: 0.7, walk: 1.6, layer: 'concrete_slabs', surf: 'concrete', mark: 'none', limit: 30, lamps: 'city', gap: 34 },
  midStreet:    { cls: 'street', name: 'Midtown street', f: 1, b: 1, w: 3.2, park: 2.2, sh: 0.25, walk: 3.4, layer: 'asphalt_patched', mark: 'city', limit: 50, lamps: 'city', gap: 30 },
  midOneWay:    { cls: 'street', name: 'Midtown one-way street', f: 2, w: 3.1, park: 2.1, sh: 0.25, walk: 3.2, layer: 'asphalt_worn', mark: 'city', limit: 50, lamps: 'city', gap: 30 },
  alley:        { cls: 'lane', name: 'Back alley', f: 1, w: 3.6, sh: 0.5, walk: 0.9, kerb: 0.06, surf: 'cobble', layer: 'cobble', mark: 'none', limit: 20, lamps: 'city', gap: 36 },
  neonMain:     { cls: 'street', name: 'Neon main street', f: 1, b: 1, w: 3.3, sh: 0.6, walk: 4.8, mark: 'city', limit: 40, lamps: 'neon', gap: 22 },
  neonStreet:   { cls: 'street', name: 'Neon street', f: 1, b: 1, w: 3.0, sh: 0.3, walk: 3.0, layer: 'asphalt_worn', mark: 'city', limit: 40, lamps: 'neon', gap: 22 },
  neonLane:     { cls: 'lane', name: 'Neon one-way lane', f: 1, w: 3.7, sh: 0.6, walk: 2.4, kerb: 0.08, surf: 'cobble', layer: 'pavers', mark: 'none', limit: 30, lamps: 'neon', gap: 20 },
  foundryStreet:{ cls: 'street', name: 'Foundry street', f: 1, b: 1, w: 3.8, sh: 1.3, walk: 1.9, surf: 'asphaltWorn', layer: 'asphalt_worn', mark: 'old', limit: 50, lamps: 'city', gap: 42 },
  harbourRoad:  { cls: 'street', name: 'Harbour road', f: 1, b: 1, w: 4.2, sh: 1.6, walk: 1.6, surf: 'concrete', layer: 'concrete_slabs', mark: 'old', limit: 50, lamps: 'flood', gap: 50 },
  quayRoad:     { cls: 'street', name: 'Quay apron', f: 1, b: 1, w: 5, sh: 3, kerb: 0, surf: 'concrete', layer: 'concrete_slabs', mark: 'old', limit: 40, lamps: 'flood', gap: 60 },
  beachStreet:  { cls: 'street', name: 'Palm Strand street', f: 1, b: 1, w: 3.2, park: 2.2, sh: 0.3, walk: 3.2, surf: 'concrete', layer: 'concrete', mark: 'city', limit: 50, lamps: 'city', gap: 30 },
  parkRoad:     { cls: 'street', name: 'Park road', f: 1, b: 1, w: 3.0, sh: 0.4, walk: 2.4, layer: 'asphalt_fine', mark: 'none', limit: 30, lamps: 'park', gap: 32 },
  // ---- suburbs and town
  suburbMain:   { cls: 'suburb', name: 'Suburban collector', f: 1, b: 1, w: 3.4, park: 2.0, sh: 0.3, walk: 2.2, mark: 'city', limit: 50, lamps: 'town', gap: 38 },
  suburbStreet: { cls: 'suburb', name: 'Residential street', f: 1, b: 1, w: 3.0, park: 1.9, sh: 0.2, walk: 1.8, layer: 'asphalt_patched', mark: 'none', limit: 40, lamps: 'town', gap: 40 },
  hillStreet:   { cls: 'suburb', name: 'Steep hill street', f: 1, b: 1, w: 3.2, park: 2.0, sh: 0.2, walk: 2.4, surf: 'concrete', layer: 'concrete', mark: 'city', limit: 50, lamps: 'town', gap: 34 },
  culDeSac:     { cls: 'suburb', name: 'Cul-de-sac', f: 1, b: 1, w: 3.0, sh: 0.3, walk: 1.6, layer: 'asphalt_worn', mark: 'none', limit: 30, lamps: 'town', gap: 44 },
  zigzag:       { cls: 'suburb', name: 'Switchback street', f: 1, w: 4.0, sh: 0.5, walk: 1.5, surf: 'cobble', layer: 'pavers', mark: 'none', limit: 15, lamps: 'park', gap: 22 },
  townMain:     { cls: 'street', name: 'Town main street, angled parking', f: 1, b: 1, w: 3.5, park: 4.7, sh: 0.2, walk: 3.8, layer: 'asphalt_patched', mark: 'city', limit: 40, lamps: 'town', gap: 28 },
  townStreet:   { cls: 'suburb', name: 'Town street', f: 1, b: 1, w: 3.1, park: 1.9, sh: 0.2, walk: 1.8, layer: 'asphalt_worn', mark: 'old', limit: 40, lamps: 'town', gap: 42 },
  // ---- country, coast, mountain
  countryRoad:  { cls: 'country', name: 'Country road', f: 1, b: 1, w: 3.4, sh: 0.6, kerb: 0, mark: 'country', limit: 90, lamps: 'none', gap: 60 },
  countryLane:  { cls: 'country', name: 'Country lane', f: 1, b: 1, w: 2.8, sh: 0.3, kerb: 0, surf: 'asphaltWorn', layer: 'asphalt_patched', mark: 'old', limit: 70, lamps: 'none', gap: 60 },
  coastRoad:    { cls: 'country', name: 'Cliffside drive', f: 1, b: 1, w: 3.3, sh: 0.7, kerb: 0, barR: 'stone', mark: 'country', limit: 80, lamps: 'none', gap: 60 },
  hillRoad:     { cls: 'country', name: 'Foothill road', f: 1, b: 1, w: 3.2, sh: 0.5, kerb: 0, barR: 'rail', mark: 'country', limit: 70, lamps: 'none', gap: 60 },
  damRoad:      { cls: 'country', name: 'Dam crest', f: 1, b: 1, w: 3.1, sh: 0.4, walk: 1.4, kerb: 0.15, bar: 'wall', surf: 'concrete', layer: 'concrete', mark: 'country', limit: 50, lamps: 'park', gap: 26 },
  touge:        { cls: 'mountain', name: 'Pass, railed both sides', f: 1, b: 1, w: 3.15, sh: 0.35, kerb: 0, bar: 'rail', mark: 'country', limit: 60, lamps: 'none', gap: 60 },
  tougeDropL:   { cls: 'mountain', name: 'Pass, drop on the left', f: 1, b: 1, w: 3.15, sh: 0.35, kerb: 0, barL: 'rail', barR: 'none', mark: 'country', limit: 60, lamps: 'none', gap: 60 },
  tougeDropR:   { cls: 'mountain', name: 'Pass, drop on the right', f: 1, b: 1, w: 3.15, sh: 0.35, kerb: 0, barL: 'none', barR: 'rail', mark: 'country', limit: 60, lamps: 'none', gap: 60 },
  rimRoad:      { cls: 'mountain', name: 'Crater rim road', f: 1, b: 1, w: 3.2, sh: 0.5, kerb: 0, bar: 'stone', layer: 'asphalt_patched', mark: 'country', limit: 60, lamps: 'none', gap: 60 },
  hillTunnel:   { cls: 'mountain', name: 'Crater tunnel', f: 1, b: 1, w: 3.4, sh: 0.9, kerb: 0, bar: 'wall', surf: 'asphaltWorn', layer: 'asphalt_worn', mark: 'country', limit: 50, lamps: 'none', gap: 14 },
  gravelRoad:   { cls: 'dirt', name: 'Gravel road', f: 1, b: 1, w: 2.9, sh: 0.4, kerb: 0, surf: 'gravel', layer: 'gravel', mark: 'none', limit: 60, lamps: 'none', gap: 60 },
  farmTrack:    { cls: 'dirt', name: 'Farm track', f: 1, b: 1, w: 2.3, sh: 0.2, kerb: 0, surf: 'dirt', layer: 'dirt', mark: 'none', limit: 40, lamps: 'none', gap: 60 },
  haulRoad:     { cls: 'dirt', name: 'Quarry haul road', f: 1, b: 1, w: 4.6, sh: 0.8, kerb: 0, surf: 'gravel', layer: 'gravel', mark: 'none', limit: 40, lamps: 'none', gap: 60 },
  // ---- special
  circuit:      { cls: 'track', name: 'Race track', f: 3, w: 4.0, sh: 0.5, kerb: 0, layer: 'asphalt_fine', mark: 'track', limit: 300, lamps: 'flood', gap: 90 },
  pitLane:      { cls: 'track', name: 'Pit lane', f: 1, w: 5.0, sh: 3.6, shL: 1.4, kerb: 0, layer: 'asphalt_fine', mark: 'track', limit: 60, lamps: 'flood', gap: 60 },
  runway:       { cls: 'runway', name: 'Runway', f: 2, b: 2, w: 10, sh: 2.5, kerb: 0, layer: 'asphalt_worn', surf: 'asphaltWorn', mark: 'runway', limit: 400, lamps: 'none', gap: 60 },
  taxiway:      { cls: 'runway', name: 'Taxiway', f: 1, b: 1, w: 6, sh: 1.5, kerb: 0, surf: 'concrete', layer: 'concrete_slabs', mark: 'old', limit: 60, lamps: 'none', gap: 60 },
  pier:         { cls: 'pier', name: 'Pier planks', f: 1, b: 1, w: 3.4, sh: 0.5, walk: 2.8, kerb: 0.1, bar: 'fence', surf: 'wood', layer: 'planks', mark: 'none', limit: 20, lamps: 'park', gap: 20 },
  service:      { cls: 'street', name: 'Service road', f: 1, b: 1, w: 3.1, sh: 0.5, walk: 1.2, surf: 'asphaltWorn', layer: 'asphalt_worn', mark: 'none', limit: 40, lamps: 'town', gap: 46 },
  // ---- the real city (appended: the order of this list is part of the map files)
  cityStreet:   { cls: 'street', name: 'City street', f: 1, b: 1, w: 3.2, park: 2.2, sh: 0.25, walk: 3.3, layer: 'asphalt_patched', mark: 'city', limit: 40, lamps: 'city', gap: 34 },
  cityHill:     { cls: 'street', name: 'Steep city street', f: 1, b: 1, w: 3.2, park: 2.2, sh: 0.2, walk: 3.0, surf: 'concrete', layer: 'concrete', mark: 'city', limit: 40, lamps: 'city', gap: 34 },
  cityLane:     { cls: 'lane', name: 'Small lane', f: 1, b: 1, w: 2.7, sh: 0.3, walk: 1.5, kerb: 0.1, layer: 'asphalt_worn', surf: 'asphaltWorn', mark: 'none', limit: 25, lamps: 'town', gap: 38 },
  cityAlley:    { cls: 'lane', name: 'One-way alley', f: 1, w: 3.6, sh: 0.5, walk: 1.5, kerb: 0.1, layer: 'asphalt_worn', surf: 'asphaltWorn', mark: 'none', limit: 25, lamps: 'town', gap: 38 },
  cityOne1:     { cls: 'street', name: 'One-way street, one lane', f: 1, w: 3.8, park: 2.2, sh: 0.3, walk: 3.2, layer: 'asphalt_patched', mark: 'city', limit: 40, lamps: 'city', gap: 34 },
  cityOne2:     { cls: 'street', name: 'One-way street, two lanes', f: 2, w: 3.3, park: 2.2, sh: 0.25, walk: 3.3, mark: 'city', limit: 50, lamps: 'city', gap: 32 },
  cityOne3:     { cls: 'street', name: 'One-way street, three lanes', f: 3, w: 3.2, park: 2.1, sh: 0.25, walk: 3.5, mark: 'city', limit: 50, lamps: 'city', gap: 30 },
  cityOne4:     { cls: 'street', name: 'One-way street, four lanes', f: 4, w: 3.2, park: 2.0, sh: 0.25, walk: 3.4, mark: 'city', limit: 60, lamps: 'city', gap: 30 },
  cityAve:      { cls: 'avenue', name: 'City avenue', f: 2, b: 2, w: 3.1, med: 0.6, medKind: 'paint', sh: 0.25, park: 2.1, walk: 3.5, mark: 'city', limit: 60, lamps: 'city', gap: 32 },
  cityGreen:    { cls: 'avenue', name: 'Avenue with trees in the middle', f: 2, b: 2, w: 3.2, med: 4.2, medKind: 'planted', sh: 0.3, park: 2.1, walk: 3.6, mark: 'city', limit: 60, lamps: 'city', gap: 32 },
  cityBlvd:     { cls: 'avenue', name: 'Six-lane boulevard', f: 3, b: 3, w: 3.2, med: 4.2, medKind: 'planted', sh: 0.3, walk: 4.2, mark: 'city', limit: 60, lamps: 'city', gap: 30 },
  cityMarket:   { cls: 'avenue', name: 'Market Street', f: 2, b: 2, w: 3.4, med: 1.6, medKind: 'curb', sh: 0.5, walk: 7.5, surf: 'asphalt', layer: 'asphalt_fine', mark: 'city', limit: 50, lamps: 'city', gap: 24 },
  cityFront:    { cls: 'avenue', name: 'Waterfront boulevard with palms', f: 3, b: 3, w: 3.2, med: 8, medKind: 'planted', sh: 0.5, walkL: 5, walkR: 5, mark: 'city', limit: 60, lamps: 'city', gap: 28 },
  cityTunnel:   { cls: 'avenue', name: 'City tunnel', f: 2, b: 2, w: 3.3, med: 0.8, medKind: 'barrier', sh: 0.5, bar: 'wall', layer: 'concrete', surf: 'concrete', mark: 'city', limit: 50, lamps: 'none', gap: 12 },
  ggBridge:     { cls: 'highway', name: 'Golden Gate Bridge deck', f: 3, b: 3, w: 3.3, med: 0.8, medKind: 'barrier', sh: 0.6, bar: 'cable', layer: 'asphalt_fine', mark: 'highway', limit: 80, lamps: 'highway', gap: 46 },
} satisfies Record<string, Def>;
export type ProfileKey = keyof typeof D;

function build(id: number, d: Def): RoadProfile {
  const b = d.b ?? 0, med = d.med ?? 0, sh = d.sh ?? 0, shL = d.shL ?? sh, park = d.park ?? 0, walk = d.walk ?? 0;
  // two-way roads: the centreline runs in the middle of the median. One-way roads: in the middle of the pavement.
  const half = (d.f * d.w + 2 * park + sh + shL) / 2, wL = b ? med / 2 + b * d.w + park + shL : half, wR = b ? med / 2 + d.f * d.w + park + sh : half, bar = d.bar ?? 'none';
  return { id, cls: d.cls, name: d.name, lanesF: d.f, lanesB: b, laneW: d.w, median: med, medianKind: d.medKind ?? 'none', shoulderL: shL, shoulderR: sh, parking: park, wL, wR, walkL: d.walkL ?? walk, walkR: d.walkR ?? walk, kerb: d.kerb ?? (walk || d.walkL ? 0.15 : 0),
    barrierL: d.barL ?? bar, barrierR: d.barR ?? bar, surface: SURFACE[d.surf ?? 'asphalt'], layer: d.layer ?? 'asphalt', marking: d.mark ?? 'none', limit: d.limit, lamps: d.lamps ?? 'none', lampGap: d.gap ?? 40 };
}
export const PROFILE_KEYS = Object.keys(D) as ProfileKey[];
export const PROFILES: RoadProfile[] = PROFILE_KEYS.map((k, i) => build(i, D[k]));
export const PROF = Object.fromEntries(PROFILE_KEYS.map((k, i) => [k, i])) as Record<ProfileKey, number>;

/** Lateral offsets of all lane centres (+ = left of the edge direction). Index 0 = innermost (leftmost for one-way roads). THE definition of where lanes are. */
export function laneOffsets(p: RoadProfile): { f: number[]; b: number[] } {
  const f: number[] = [], b: number[] = [];
  if (p.lanesB) { for (let i = 0; i < p.lanesF; i++) f.push(-(p.median / 2 + (i + 0.5) * p.laneW)); for (let i = 0; i < p.lanesB; i++) b.push(p.median / 2 + (i + 0.5) * p.laneW); }
  else for (let i = 0; i < p.lanesF; i++) f.push(p.wL - p.shoulderL - p.parking - (i + 0.5) * p.laneW);
  return { f, b };
}
/* Limits per class: steepest grade, smallest plan radius, smallest vertical curve radius (metres). `soft` grade is what the solver aims for. */
export interface Limits { grade: number; radius: number; vertical: number }
export const LIMITS: Record<RoadClass, Limits> = {
  highway: { grade: 0.05, radius: 280, vertical: 1400 }, ramp: { grade: 0.07, radius: 55, vertical: 420 }, avenue: { grade: 0.07, radius: 60, vertical: 600 }, street: { grade: 0.08, radius: 14, vertical: 300 }, lane: { grade: 0.08, radius: 9, vertical: 200 },
  suburb: { grade: 0.18, radius: 9, vertical: 110 }, country: { grade: 0.09, radius: 45, vertical: 400 }, mountain: { grade: 0.11, radius: 9, vertical: 220 }, dirt: { grade: 0.12, radius: 11, vertical: 150 }, track: { grade: 0.06, radius: 18, vertical: 600 }, runway: { grade: 0.015, radius: 30, vertical: 6000 }, pier: { grade: 0.05, radius: 30, vertical: 400 },
};
