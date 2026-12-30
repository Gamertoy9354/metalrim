// The playable maps. A map is one packed file made by tools/world/build.mjs; ?map= in the address wins over the saved setting.
export interface MapInfo { id: string; file: string; name: string; short: string; raising: string; credit: string }
export const MAPS: readonly MapInfo[] = [
  { id: 'sf', file: 'assets/world/map/sf.bin', name: 'San Francisco', short: 'San Francisco', raising: 'Rolling in the fog', credit: 'Map data © OpenStreetMap contributors' },
  { id: 'caldera', file: 'assets/world/map/world.bin', name: 'Caldera Island', short: 'Caldera', raising: 'Raising Caldera Island', credit: '' },
];
const wanted = (): string => { try { return new URLSearchParams(location.search).get('map') ?? JSON.parse(localStorage.getItem('metalrim.map') ?? '"sf"'); } catch { return 'sf'; } };
export const currentMap: MapInfo = MAPS.find((m) => m.id === wanted()) ?? MAPS[0];
/** Remembers the choice and starts again on that map. */
export function switchMap(id: string): void { try { localStorage.setItem('metalrim.map', JSON.stringify(id)); } catch { /* private mode: the address carries it */ } const u = new URL(location.href); u.searchParams.delete('pos'); u.searchParams.set('map', id); location.href = u.href; }
