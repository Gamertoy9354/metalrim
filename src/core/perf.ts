// Live performance numbers, exposed as window.__perf for the HUD, dynamic resolution and tools/shot.mjs --perf.
export const perf = { cpu: 0, gpu: 0, fixed: 0, update: 0, render: 0, draws: 0, tris: 0, programs: 0, scale: 1, fps: 0, geometries: 0, textures: 0, bodies: 0, chunks: 0 };
(globalThis as any).__perf = perf;
const marks: Record<string, number> = {};
export const mark = (k: string): void => { marks[k] = performance.now(); };
/** Exponentially smoothed ms since mark(k), stored in perf[key]. */
export const measure = (k: string, key: keyof typeof perf): void => { const v = performance.now() - (marks[k] ?? performance.now()); perf[key] += (v - perf[key]) * 0.1; };
