// Wheel generator. A rim is a list of struts between hub and barrel; tyre, disc and caliper are built around it for any diameter and width.
import type { BufferGeometry } from 'three';
import { Shell, SLOT } from './geometry.ts';

type Style = 'spoke' | 'twin' | 'y' | 'mesh' | 'turbine' | 'dish' | 'star' | 'blade' | 'steel';
export interface RimDef { id: string; name: string; series: string; style: Style; n: number; w0: number; w1: number; lip: number; concave: number; twist?: number; deep?: number; split?: number; price?: number }
const R = (id: string, name: string, series: string, style: Style, n: number, w0: number, w1: number, lip: number, concave: number, o: Partial<RimDef> = {}): RimDef => ({ id, name, series, style, n, w0, w1, lip, concave, ...o });
// lengths are shares of the rim radius
export const RIM_DEFS: readonly RimDef[] = [
  R('kuro-6', 'Kuro Six', 'street', 'spoke', 6, 0.2, 0.17, 0.05, 0.25), R('te-37', 'Tanren T6', 'forged', 'spoke', 6, 0.23, 0.15, 0.03, 0.45), R('ce-10', 'Tanren C10', 'forged', 'spoke', 10, 0.11, 0.085, 0.03, 0.35), R('meister-5', 'Hanzo Star', 'show', 'spoke', 5, 0.24, 0.2, 0.2, 0.15, { deep: 1 }),
  R('touge-8', 'Touge Eight', 'race', 'spoke', 8, 0.14, 0.11, 0.04, 0.4), R('rally-15', 'Rally Fifteen', 'race', 'spoke', 15, 0.07, 0.06, 0.05, 0.2), R('banana-7', 'Banana Seven', 'show', 'turbine', 7, 0.16, 0.15, 0.14, 0.2, { twist: 0.35 }), R('steelie', 'Steelie', 'street', 'steel', 8, 0.5, 0.5, 0.12, 0.05),
  R('split-5', 'Split Five', 'street', 'twin', 5, 0.09, 0.08, 0.05, 0.3, { split: 0.17 }), R('split-6', 'Split Six', 'forged', 'twin', 6, 0.075, 0.065, 0.03, 0.4, { split: 0.14 }), R('split-10', 'Venturi Ten', 'forged', 'twin', 10, 0.05, 0.045, 0.03, 0.5, { split: 0.08 }), R('ypsilon-5', 'Ypsilon Five', 'street', 'y', 5, 0.17, 0.085, 0.04, 0.3, { split: 0.27 }),
  R('ypsilon-7', 'Ypsilon Seven', 'forged', 'y', 7, 0.13, 0.065, 0.03, 0.45, { split: 0.2 }), R('ypsilon-10', 'Kerf Ten', 'works', 'y', 10, 0.095, 0.05, 0.02, 0.55, { split: 0.14 }), R('mesh-16', 'Basket Sixteen', 'show', 'mesh', 16, 0.045, 0.04, 0.16, 0.12, { split: 0.39, deep: 1 }), R('mesh-20', 'Basket Twenty', 'show', 'mesh', 20, 0.036, 0.032, 0.12, 0.2, { split: 0.31, deep: 1 }),
  R('mesh-10', 'Cross Ten', 'race', 'mesh', 10, 0.06, 0.05, 0.05, 0.3, { split: 0.31 }), R('turbo-fan', 'Turbofan', 'race', 'turbine', 18, 0.1, 0.17, 0.05, 0.05, { twist: 0.5 }), R('turbine-12', 'Jet Twelve', 'works', 'turbine', 12, 0.11, 0.13, 0.03, 0.35, { twist: 0.6 }), R('blade-5', 'Blade Five', 'works', 'blade', 5, 0.3, 0.42, 0.02, 0.4, { twist: 0.2 }),
  R('blade-9', 'Saw Nine', 'works', 'blade', 9, 0.16, 0.2, 0.02, 0.5, { twist: 0.35 }), R('star-5', 'Nova Five', 'street', 'star', 5, 0.34, 0.1, 0.05, 0.25), R('star-6', 'Nova Six', 'race', 'star', 6, 0.28, 0.09, 0.04, 0.4), R('rota-4', 'Grid Four', 'race', 'spoke', 4, 0.3, 0.26, 0.06, 0.2),
  R('monoblock', 'Monoblock', 'show', 'dish', 5, 0.36, 0.4, 0.06, 0.1), R('aero-disc', 'Aero Disc', 'works', 'dish', 3, 0.7, 0.9, 0.02, 0.05), R('cinco', 'Cinco Doble', 'wide', 'twin', 5, 0.1, 0.12, 0.16, 0.5, { split: 0.2, deep: 1 }), R('deep-six', 'Deep Six', 'wide', 'spoke', 6, 0.18, 0.15, 0.26, 0.35, { deep: 1 }),
  R('deep-star', 'Deep Nova', 'wide', 'star', 5, 0.3, 0.12, 0.24, 0.4, { deep: 1 }), R('hive', 'Hive', 'crown', 'mesh', 14, 0.05, 0.05, 0.04, 0.6, { split: 0.22 }), R('crown-12', 'Crown Twelve', 'crown', 'y', 12, 0.075, 0.04, 0.03, 0.6, { split: 0.12 }), R('razor-20', 'Razor Twenty', 'crown', 'turbine', 20, 0.045, 0.05, 0.02, 0.6, { twist: 0.45 }),
];
export const rimDef = (id: string): RimDef | undefined => RIM_DEFS.find((r) => r.id === id);

/** outer radius of the tyre, rim radius, width (m), outer side towards +X, hub plane at x = 0 */
export function buildWheel(d: RimDef, tyreR: number, rimR: number, width: number, lod: 0 | 1 | 2 = 0): BufferGeometry {
  const s = new Shell(), H = width / 2, r = rimR, seg = lod === 0 ? 48 : lod === 1 ? 24 : 14, TAU = Math.PI * 2, face = H * 0.86, deep = d.deep ? H * 0.75 : 0;
  const lathe = (prof: [number, number][], n = seg): void => { for (let k = 0; k < prof.length - 1; k++) { const [x0, r0] = prof[k]!, [x1, r1] = prof[k + 1]!, nx = -(r1 - r0), nr = x1 - x0; if (Math.hypot(nx, nr) < 1e-6) continue; const base = s.count; for (let i = 0; i <= n; i++) { const a = (i / n) * TAU, y = Math.cos(a), z = Math.sin(a); s.v(x0, r0 * y, r0 * z, nx, nr * y, nr * z); s.v(x1, r1 * y, r1 * z, nx, nr * y, nr * z); } for (let i = 0; i < n; i++) { const o = base + i * 2; s.tri(o, o + 1, o + 2); s.tri(o + 1, o + 3, o + 2); } } };
  // tyre: rounded shoulders, bulged side wall
  s.slot = SLOT.tyre; const sw = tyreR - r; lathe([[-H * 0.9, r * 0.985], [-H * 1.03, r + sw * 0.3], [-H * 1.04, r + sw * 0.6], [-H * 0.96, r + sw * 0.86], [-H * 0.82, tyreR * 0.996], [-H * 0.3, tyreR], [H * 0.3, tyreR], [H * 0.82, tyreR * 0.996], [H * 0.96, r + sw * 0.86], [H * 1.04, r + sw * 0.6], [H * 1.03, r + sw * 0.3], [H * 0.9, r * 0.985]]);
  // barrel seen from inside: profile runs from the outer lip inwards
  const lipD = r * d.lip; s.slot = d.lip > 0.09 ? SLOT.lip : SLOT.rim; lathe([[H * 0.9, r * 1.01], [H * 0.95, r * 0.985], [H * 0.9, r * 0.955], [H * 0.86, r * 0.945], [H * 0.86 - lipD - deep, r * 0.915]]); s.slot = SLOT.rim; s.ao = 0.45; lathe([[H * 0.86 - lipD - deep, r * 0.915], [-H * 0.8, r * 0.9]]); s.ao = 1;
  const xr = H * 0.84 - lipD - deep, dep = H * 0.9 * d.concave, xAt = (q: number): number => xr - dep * (1 - q) * (1 - q) - 0.004, rh = r * 0.2, r1 = r * 0.93, th = r * 0.085;
  const strut = (a0: number, a1: number, w0: number, w1: number, q0 = 0, q1 = 1, n = lod === 0 ? 5 : 2): void => {
    const rings: number[][][] = []; for (let k = 0; k <= n; k++) { const t = k / n, q = q0 + (q1 - q0) * t, rr = rh + (r1 - rh) * q, a = a0 + (a1 - a0) * t, w = (w0 + (w1 - w0) * t) * r * 0.5, x = xAt(q), ca = Math.cos(a), sa = Math.sin(a), P = (u: number, xx: number): number[] => [xx, rr * ca - u * sa, rr * sa + u * ca], bv = Math.min(w * 0.35, 0.008); rings.push(lod < 2 ? [P(-w, x - th), P(-w, x - bv), P(-w + bv, x), P(w - bv, x), P(w, x - bv), P(w, x - th)] : [P(-w, x - th), P(-w, x), P(w, x), P(w, x - th)]); } s.loft(rings, true, false);
  };
  const st = TAU / d.n, sp = d.split ?? 0; for (let i = 0; i < d.n; i++) { const a = i * st; switch (d.style) {
    case 'spoke': strut(a, a, d.w0, d.w1); break; case 'star': strut(a, a, d.w0, d.w1); break; case 'dish': strut(a, a, d.w0, d.w1); break; case 'twin': strut(a - sp * 0.5, a - sp * 0.62, d.w0, d.w1); strut(a + sp * 0.5, a + sp * 0.62, d.w0, d.w1); break;
    case 'y': strut(a, a, d.w0, d.w1 * 1.5, 0, 0.45); strut(a, a - sp, d.w1 * 1.2, d.w1, 0.4, 1); strut(a, a + sp, d.w1 * 1.2, d.w1, 0.4, 1); break; case 'mesh': strut(a, a + sp, d.w0, d.w1); strut(a, a - sp, d.w0, d.w1); break;
    case 'turbine': case 'blade': strut(a, a + (d.twist ?? 0.3), d.w0, d.w1); break; case 'steel': strut(a, a, 0.3, 0.42); break; } }
  // hub, cap, bolts
  lathe([[xAt(0) - th, r * 0.27], [xAt(0) + 0.002, r * 0.26], [xAt(0) + 0.006, r * 0.23], [xAt(0) + 0.006, r * 0.09]], lod ? 12 : 24); s.slot = SLOT.bolt; lathe([[xAt(0) + 0.006, r * 0.09], [xAt(0) + 0.012, r * 0.08], [xAt(0) + 0.014, 0.0001]], lod ? 10 : 20); if (lod === 0) for (let i = 0; i < 5; i++) { const a = (i / 5) * TAU + 0.3, y = Math.cos(a) * r * 0.17, z = Math.sin(a) * r * 0.17; s.box(xAt(0) + 0.008, y, z, 0.009, 0.0085, 0.0085); }
  brakes(s, r, H, lod); return s.build();
}
function brakes(s: Shell, r: number, H: number, lod: number): void {
  const TAU = Math.PI * 2, n = lod ? 16 : 36, x = -H * 0.35, R1 = r * 0.8, R0 = r * 0.42; s.slot = SLOT.disc; for (const side of [1, -1]) { const base = s.count; for (let i = 0; i <= n; i++) { const a = (i / n) * TAU, y = Math.cos(a), z = Math.sin(a); s.v(x + side * 0.013, R0 * y, R0 * z, side, 0, 0); s.v(x + side * 0.013, R1 * y, R1 * z, side, 0, 0); } for (let i = 0; i < n; i++) { const o = base + i * 2; if (side > 0) { s.tri(o, o + 1, o + 2); s.tri(o + 1, o + 3, o + 2); } else { s.tri(o, o + 2, o + 1); s.tri(o + 1, o + 2, o + 3); } } }
  s.slot = SLOT.caliper; const rings: number[][][] = []; for (let k = 0; k <= 6; k++) { const a = TAU * 0.25 + (k / 6 - 0.5) * 1.15, c = Math.cos(a), q = Math.sin(a), P = (rr: number, xx: number): number[] => [xx, rr * c, rr * q]; rings.push([P(R1 * 0.72, x + 0.045), P(R1 * 1.06, x + 0.045), P(R1 * 1.1, x + 0.02), P(R1 * 1.1, x - 0.045), P(R1 * 0.72, x - 0.045)].reverse()); } s.loft(rings);
}
