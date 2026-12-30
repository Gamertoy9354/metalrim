// Reads the array dumps written by extract.py / unwrap.py and writes the same format back.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
export const SRC = resolve(ROOT, 'assets-src/people'), WORK = resolve(SRC, 'work'), RAW = resolve(SRC, 'raw'), OUT = resolve(ROOT, 'public/assets/people');
const T = { float32: Float32Array, uint32: Uint32Array, uint16: Uint16Array, uint8: Uint8Array, int32: Int32Array };
/** { ...header, <array name>: typed array } */
export function load(base) {
  const h = JSON.parse(readFileSync(base + '.json', 'utf8')), b = readFileSync(base + '.bin'), buf = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); let o = 0; const r = { ...h };
  for (const a of h.arrays) { const C = T[a.type], n = a.shape.reduce((x, y) => x * y, 1), bytes = n * C.BYTES_PER_ELEMENT; r[a.name] = o % C.BYTES_PER_ELEMENT ? new C(buf.slice(o, o + bytes)) : new C(buf, o, n); o += bytes; }
  return r;
}
export function save(base, header, arrays) {
  const list = Object.entries(arrays).map(([name, a]) => ({ name, a: a.a ?? a, shape: a.shape ?? [(a.a ?? a).length] }));
  writeFileSync(base + '.json', JSON.stringify({ ...header, arrays: list.map(({ name, a, shape }) => ({ name, type: a.constructor.name.replace('Array', '').toLowerCase(), shape })) }));
  writeFileSync(base + '.bin', Buffer.concat(list.map(({ a }) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))));
}
