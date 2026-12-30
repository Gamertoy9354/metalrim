// Where the real city sits: the 8192 m map square on the globe. +X east, +Z south, like the rest of the game.
// The plan is drawn at 96 %, so that the Golden Gate Bridge, Twin Peaks and the whole Embarcadero fit on one map. Heights are not scaled.
export const PLACE = { id: 'sf', name: 'San Francisco', lat: 37.7899, lon: -122.4341, scale: 0.96 };
const R = 6378137, RAD = Math.PI / 180, KX = R * RAD * Math.cos(PLACE.lat * RAD) * PLACE.scale, KZ = R * RAD * 0.99777 * PLACE.scale;
export const toXZ = (lat, lon) => [(lon - PLACE.lon) * KX, (PLACE.lat - lat) * KZ];
export const toLL = (x, z) => [PLACE.lat - z / KZ, PLACE.lon + x / KX];
export const box = (half) => { const [n, w] = toLL(-half, -half), [s, e] = toLL(half, half); return [s, w, n, e]; };
export const SRC = `assets-src/city/${PLACE.id}`;
