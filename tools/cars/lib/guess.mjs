// First guesses for a draft config: which material / island is paint, glass, lamp, badge, junk ... Every guess carries its reason, because an agent has to confirm it.
import { BVH } from './bvh.mjs';
import { GBuffer, VIEWS, makeCamera, project } from './raster.mjs';
import { hsv } from './rules.mjs';

const NAMES = [ // first hit wins; [regular expression on "material name", slot or 'drop', words]
  [/shadow|ground|floor.?plane|backdrop|studio|\bplane\b|podium|environment|skybox/i, 'drop', 'stage'], [/badge|logo|emblem|sticker|decal|letter|brand|livery/i, 'drop', 'badge'], [/licen[cs]e|number.?plate|\bplates?\b|nummern/i, 'drop', 'number plate (ours are generated)'],
  [/(tail|rear|brake|stop|back).?(light|lamp|glass|lens)|red.?(light|glass|lens|plastic)|glass.?red|lights?.?red/i, 'lampTail', 'name'], [/indicat|turn|blink|orange|amber|signal/i, 'lampInd', 'name'], [/revers/i, 'lampRev', 'name'],
  [/(head|front|lamp|light).{0,8}(glass|lens|cover)|glass.{0,6}(head|front|lamp|light)/i, 'lens', 'name'], [/head.?li|head.?lamp|reflect|bulb|xenon|\bdrl|\bled\b|\blights?\b|\blamps?\b/i, 'lampHead', 'name'],
  [/glass|window|windshield|windscreen|vidro|vitre|\bglas\b|cristal/i, 'glass', 'name'], [/carbon|\bcf\b|fib(re|er)/i, 'carbon', 'name'], [/chrom|crom|mirror/i, 'chrome', 'name'], [/leather|seat|interior|dash|carpet|fabric|alcantara|gauge|cockpit|cabin|steer/i, 'interior', 'name'],
  [/car.?paint|\bpaint|\bbody\b|carros|lack\b|clear.?coat|bodywork/i, 'paint', 'name'], [/under|chassis|bottom/i, 'under', 'name'], [/exhaust|muffler|engine|steel|alumin|\bmetal\b|\biron\b/i, 'metal', 'name'], [/rubber|plastic|trim|grill|grid|mesh|\bblack\b|gum/i, 'trim', 'name'],
];
const DIRS = [VIEWS.front34, VIEWS.front34r, VIEWS.rear34, VIEWS.rear34r, VIEWS.left, VIEWS.right, VIEWS.front, VIEWS.rear, VIEWS.top, VIEWS.low];

/** Pixels every island shows from outside (glass counts as solid) and from below. */
export function visibility(s, box, skip = () => false, px = 700) {
  const vis = new Float64Array(s.comps.length), under = new Float64Array(s.comps.length), keep = new Uint8Array(s.comps.length); s.comps.forEach((c, i) => { keep[i] = skip(c) ? 0 : 1; }); const P32 = Float32Array.from(s.pos), W = px, H = Math.round(px * 0.6), gb = new GBuffer(W, H);
  for (const [d, out] of [...DIRS.map((d) => [d, vis]), [VIEWS.under, under]]) { const cam = makeCamera(d, box, W, H), P = project(P32, cam); gb.clear().draw(P, s.idx, (f) => keep[s.faceComp[f]] === 1); const a = 1 / (cam.s * cam.s); for (const f of gb.face) if (f >= 0) out[s.faceComp[f]] += a; }
  return { vis, under };
}

/**
 * Returns { box, comps:[{ slot, why, sure }], mats: Map(matIndex -> { slot, why }), paintMat, notes }. hubs in car space, member = wheel index per island (-1 = body).
 */
export function guessSlots(s, hubs, member) {
  const notes = [], track = Math.abs(hubs[0].c[0]) + hubs[0].w / 2, zF = hubs[0].c[2], zR = hubs[2].c[2], R = hubs[0].r, wb = zF - zR, out = s.comps.map(() => null), mName = (c) => s.materials[s.parts[c.part].mat].name, nName = (c) => s.parts[c.part].name;
  // stage, other vehicles, loose parts
  s.comps.forEach((c, i) => {
    if (member[i] >= 0) { out[i] = { slot: 'wheel', why: 'inside a wheel', sure: 1 }; return; } const d = c.max.map((v, k) => v - c.min[k]), byName = NAMES[0][0].test(mName(c) + ' ' + nName(c));
    if (Math.max(d[0], d[2]) > wb * 2.4 || (byName && d[1] < 0.06) || (d[1] < 0.03 && d[0] * d[2] > 2.2 && c.centre[1] < 0.06)) out[i] = { slot: 'drop', why: 'ground plane / stage', sure: 1 };
    else if (Math.abs(c.centre[0]) > track + 0.55 || c.centre[2] > zF + 1.45 || c.centre[2] < zR - 1.75 || c.min[1] > R * 7.5) out[i] = { slot: 'drop', why: 'stands beside the car', sure: 1 };
  });
  const box = { min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9] }; s.comps.forEach((c, i) => { if (out[i]?.slot === 'drop') return; for (let k = 0; k < 3; k++) { box.min[k] = Math.min(box.min[k], c.min[k]); box.max[k] = Math.max(box.max[k], c.max[k]); } });
  const H = box.max[1], { vis, under } = visibility(s, box, (c) => out[c.index]?.slot === 'drop'); s.comps.forEach((c, i) => { c.vis = vis[i]; c.visUnder = under[i]; });
  // which material do hood, doors, roof and rear quarters show? That one is the paint, whatever it is called.
  const list = []; for (let f = 0; f < s.facePart.length; f++) if (!['drop', 'wheel'].includes(out[s.faceComp[f]]?.slot)) list.push(s.idx[f * 3], s.idx[f * 3 + 1], s.idx[f * 3 + 2]); const map = []; for (let f = 0; f < s.facePart.length; f++) if (!['drop', 'wheel'].includes(out[s.faceComp[f]]?.slot)) map.push(f);
  const bvh = new BVH(s.pos, Uint32Array.from(list)), votes = new Map(), vote = (o, d) => { const t = bvh.closest(...o, ...d.map((v) => v || 1e-7), 20); if (t === Infinity) return; const m = s.parts[s.facePart[map[bvh.face]]].mat; votes.set(m, (votes.get(m) || 0) + 1); };
  for (const g of [1, -1]) { for (const z of [0.25, 0, -0.25, -0.5]) for (const y of [0.42, 0.5]) vote([4 * g, H * y, z], [-g, 0, 0]); for (const x of [0.2, 0.45]) for (const z of [zF - 0.15, zF + 0.1, zR + 0.05, zR - 0.2]) vote([x * g, 6, z], [0, -1, 0]); vote([3 * g, H * 0.5, zR + hubs[2].r * 1.35], [-g, 0, 0]); vote([0.2 * g, 6, (zF + zR) / 2 - 0.2], [0, -1, 0]); }
  const rank = [...votes].filter(([m]) => { const q = s.materials[m]; return !(q.color[3] < 0.85 || q.transmission > 0.3 || /glass|window/i.test(q.name)); }).sort((a, b) => b[1] - a[1]), paintMat = rank[0]?.[0] ?? -1, total = [...votes.values()].reduce((a, b) => a + b, 0); if (paintMat >= 0) notes.push(`paint = "${s.materials[paintMat].name}" (${rank[0][1]} of ${total} probes on hood, doors, roof and quarters${rank[1] ? `; next: "${s.materials[rank[1][0]].name}" ${rank[1][1]}` : ''})`);
  const [pr, pg, pb] = paintMat >= 0 ? meanColour(s, paintMat) : [0.5, 0.5, 0.5], tw = Math.max(...s.comps.filter((c, i) => out[i] === null).map((c) => c.area));
  s.comps.forEach((c, i) => {
    if (out[i]) return; const m = s.materials[s.parts[c.part].mat], mi = s.parts[c.part].mat, d = c.max.map((v, k) => v - c.min[k]), big = Math.max(...d), [x, y, z] = c.centre, [h, sat, val] = hsv(c.colour[0], c.colour[1], c.colour[2]), name = mName(c), node = nName(c), set = (slot, why, sure = 0.6) => { out[i] = { slot, why, sure }; };
    const clear = m.color[3] < 0.85 || m.transmission > 0.3 || (m.alphaMode === 'BLEND' && c.colour[3] < 0.85), house = y > H * 0.66 && z < zF - R * 0.6 && z > zR - 0.75, front = z > zF + R * 0.4, rear = z < zR - R * 0.4, red = sat > 0.55 && (h < 0.045 || h > 0.955), amber = sat > 0.6 && h >= 0.045 && h < 0.125, hidden = c.vis < Math.max(0.0004, c.area * 0.03), byName = NAMES.find(([re]) => re.test(name)) ?? NAMES.find(([re, t]) => t !== 'paint' && t !== 'metal' && t !== 'trim' && re.test(node));
    const lampish = (why) => (rear ? (red ? set('lampTail', why + ', red, rear', 0.8) : amber ? set('lampInd', why + ', amber') : set('lens', why + ', rear')) : amber ? set('lampInd', why + ', amber') : set('lens', why + ', front end'));
    if (mi === paintMat && !hidden) return set('paint', 'seen on hood, doors, roof', 0.9);
    if (byName) { const t = byName[1]; if (t === 'drop') return set('drop', byName[2] + ' by name', 0.8); if (t === 'glass' || (clear && t !== 'lampTail' && t !== 'lampInd')) { if (house || big > 0.75) return set('glass', 'glass by name', 0.9); if (/mirror/i.test(name + node)) return set('chrome', 'mirror glass'); return front || rear ? lampish('glass') : set('glass', 'glass by name', 0.5); } if (/^lamp/.test(t) && !front && !rear && !amber) { if (y > H * 0.55 && hidden) return set('interior', 'lamp name but inside'); } if (t === 'lampHead' && rear) return set(red ? 'lampTail' : amber ? 'lampInd' : 'lampRev', 'lamp by name, rear'); if (t === 'paint' && mi !== paintMat) return set(hidden ? 'under' : 'paint2', 'called paint but is not the main colour', 0.4); if (!(hidden && ['trim', 'chrome', 'metal'].includes(t))) return set(t, 'material name', 0.75); }
    if (clear) return house || big > 0.75 ? set('glass', 'transparent, greenhouse', 0.85) : front || rear ? lampish('transparent') : set(hidden ? 'interior' : 'glass', 'transparent', 0.4);
    if (Math.max(...m.emissive) > 0.08 && (front || rear) && big < 1.2) return set(rear ? (red || m.emissive[0] > 2 * m.emissive[1] ? 'lampTail' : 'lampRev') : 'lampHead', 'glows');
    if (mi === paintMat) return set(z > zR && z < zF && y > R ? 'interior' : 'under', 'paint material but hidden', 0.4); // inner faces
    if (red && rear && !hidden && big < 1.6 && Math.abs(pr - c.colour[0]) + Math.abs(pg - c.colour[1]) + Math.abs(pb - c.colour[2]) > 0.25) return set('lampTail', 'red, rear end', 0.7); if (amber && !hidden && big < 0.4) return set('lampInd', 'amber', 0.7);
    if (hidden) { if (c.visUnder > c.area * 0.05 && y < R * 1.5) return set('under', 'only seen from below', 0.6); if (y > R * 0.8 && z < zF - R * 0.7 && z > zR - 0.2) return set('interior', 'inside the cabin', 0.6); return set(m.metallic > 0.5 ? 'metal' : 'under', 'hidden', 0.4); }
    if (val < 0.35 && c.vis < c.area * 0.3 && big > 1.2 && c.min[1] < R * 0.9 && y < R * 2) return set('under', 'large, dark, mostly covered', 0.7);
    if (house && val < 0.12 && big > 0.4 && c.vis > 0.05 && m.roughness < 0.5 && c.area < tw * 0.5 && c.faces < 4000 && d[1] > 0.12) return set('glass', 'dark, smooth, greenhouse', 0.45);
    if (m.metallic > 0.6 && val > 0.45) return set(front && big < 0.3 && y > R * 1.4 ? 'lampHead' : 'chrome', 'bright metal', 0.4); if (m.metallic > 0.6) return set(rear && y < R * 1.4 ? 'metal' : val < 0.4 ? 'trim' : 'metal', 'dark metal', 0.4); if (val > 0.72 && sat < 0.15 && front && big < 0.4 && y > R * 1.3) return set('lampHead', 'bright, front corner', 0.35);
    if (c.visUnder > c.vis * 1.5 && y < R) return set('under', 'mostly seen from below', 0.6); if (val < 0.3) return set('trim', 'dark', 0.5); if (c.vis > 0.25 && sat > 0.2) return set('paint2', 'large, coloured', 0.35); set('trim', 'no better idea', 0.1);
  });
  // whatever sits behind a lamp glass is the inside of a lamp
  const lenses = s.comps.filter((c, i) => ['lens', 'lampTail'].includes(out[i].slot) && Math.abs(c.centre[2] - (zF + zR) / 2) > wb * 0.5 && Math.max(...c.max.map((v, k) => v - c.min[k])) < 1.9); s.comps.forEach((c, i) => {
    const g = out[i]; if (g.slot === 'wheel' || g.slot === 'drop' || g.slot === 'lens' || g.slot === 'lampTail' || g.slot === 'lampInd' || g.slot === 'paint') return; const front = c.centre[2] > 0; for (const l of lenses) { if ((l.centre[2] > 0) !== front || (out[l.index].slot === 'lampTail' && front)) continue; const e = 0.02, back = 0.16; if (c.min[0] < l.min[0] - e || c.max[0] > l.max[0] + e || c.min[1] < l.min[1] - e || c.max[1] > l.max[1] + e || (front ? c.max[2] > l.max[2] + e || c.min[2] < l.min[2] - back : c.min[2] < l.min[2] - e || c.max[2] > l.max[2] + back)) continue;
      const [h, sat, val] = hsv(c.colour[0], c.colour[1], c.colour[2]); out[i] = sat > 0.55 && (h < 0.045 || h > 0.955) ? { slot: 'lampTail', why: 'red, behind a lamp glass', sure: 0.7 } : sat > 0.6 && h < 0.125 ? { slot: 'lampInd', why: 'amber, behind a lamp glass', sure: 0.7 } : val > 0.4 ? { slot: front ? 'lampHead' : 'lampRev', why: 'bright, behind a lamp glass', sure: 0.7 } : { slot: 'trim', why: 'dark lamp housing', sure: 0.6 }; return; }
  });
  // material verdict = area-weighted majority of its islands
  const mats = new Map(); s.comps.forEach((c, i) => { const m = s.parts[c.part].mat, g = out[i]; if (g.slot === 'wheel' || (g.slot === 'drop' && /beside|plane/.test(g.why))) return; const e = mats.get(m) ?? new Map(); const w = (c.vis + c.area * 0.05) * (0.3 + g.sure), q = e.get(g.slot) ?? { w: 0, why: g.why }; q.w += w; e.set(g.slot, q); mats.set(m, e); });
  const verdict = new Map(); for (const [m, e] of mats) { const [slot, q] = [...e].sort((a, b) => b[1].w - a[1].w)[0]; verdict.set(m, { slot, why: q.why }); } return { box, comps: out, mats: verdict, paintMat, notes };
}
const meanColour = (s, m) => { const t = [0, 0, 0]; let a = 0; for (const c of s.comps) if (s.parts[c.part].mat === m) { a += c.area; for (let k = 0; k < 3; k++) t[k] += c.colour[k] * c.area; } return t.map((v) => v / (a || 1)); };

/** Small, flat, detailed things on nose, tail and flanks: lettering, emblems, model badges. Only suspects, somebody has to look at them. */
export function badgeSuspects(s, guess, L) {
  return s.comps.filter((c, i) => { const g = guess[i], d = c.max.map((v, k) => v - c.min[k]), q = [...d].sort((a, b) => a - b); if (['wheel', 'glass', 'lens', 'lampTail', 'lampInd', 'under', 'interior'].includes(g.slot) || c.vis < 0.00001 || q[2] < 0.012 || q[2] > 0.5 || q[0] > 0.03 || q[0] > q[2] * 0.5 || c.faces < 24) return false; const nose = c.centre[2] > L.zMax - 0.32, tail = c.centre[2] < L.zMin + 0.4, x = Math.abs(c.centre[0]); if ((nose || tail) && x < 0.55 && q[1] < 0.14) return c.faces / (q[1] * q[2]) > 9000 || (x < 0.03 && q[2] < 0.16); return x > L.half * 0.8 && q[2] < 0.22 && c.faces / (q[1] * q[2]) > 14000 && g.slot !== 'paint'; });
}

/** Islands that are mirror images of each other become one group: [{ ids:[..], comps:[..], vis }]. */
export function groupPairs(s, comps) {
  const used = new Set(), out = []; const key = (c) => `${s.parts[c.part].mat}:${Math.round(c.centre[1] / 0.02)}:${Math.round(c.centre[2] / 0.02)}`, by = new Map(); for (const c of comps) { const k = key(c); (by.get(k) ?? by.set(k, []).get(k)).push(c); }
  for (const c of comps) { if (used.has(c)) continue; used.add(c); const g = [c]; if (Math.abs(c.centre[0]) > 0.03) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) for (const q of by.get(`${s.parts[c.part].mat}:${Math.round(c.centre[1] / 0.02) + dy}:${Math.round(c.centre[2] / 0.02) + dz}`) ?? []) if (!used.has(q) && g.length < 2 && Math.abs(q.centre[0] + c.centre[0]) < 0.03 && Math.abs(q.centre[1] - c.centre[1]) < 0.012 && Math.abs(q.centre[2] - c.centre[2]) < 0.015 && Math.abs(q.faces - c.faces) <= Math.max(2, c.faces * 0.03)) { used.add(q); g.push(q); } g.sort((a, b) => b.centre[0] - a.centre[0]); out.push({ comps: g, ids: g.map((q) => q.id), vis: g.reduce((t, q) => t + (q.vis ?? 0), 0), area: g.reduce((t, q) => t + q.area, 0), faces: g.reduce((t, q) => t + q.faces, 0) }); }
  return out;
}
