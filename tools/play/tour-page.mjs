// Runs inside tools/shot.mjs (--script): moves through the views of shots/tour/_job.json and takes one picture each.
import { readFileSync } from 'node:fs';
export default async ({ page, shot, sleep, log }) => {
  const job = JSON.parse(readFileSync('shots/tour/_job.json', 'utf8'));
  await page.evaluate(() => {
    const g = window.__game, D = Math.PI / 180; const cam = { on: false, p: [0, 0, 0], t: [0, 0, 0], fov: 55 };
    window.__tour = { cam, go: async (v) => {
      const w = g.world, at = v.road ?? v.walk ?? v.air; const t0 = performance.now(); let info = '';
      await w.warp(at[0], v.air ? at[2] : at[1]);
      if (v.air) { const base = v.agl ? w.ground.height(at[0], at[2]) : 0; cam.p = [at[0], at[1] + base, at[2]]; cam.t = v.at; cam.on = true; cam.fov = v.fov ?? 50; }
      else {
        const yaw = (at[2] ?? 0) * D, s = w.roads?.safeSpot?.(at[0], at[1], yaw, v.y) ?? { x: at[0], y: w.ground.height(at[0], at[1], v.y ?? 1e4), z: at[1], yaw }; info = `${s.x.toFixed(0)},${s.y.toFixed(1)},${s.z.toFixed(0)} yaw ${(s.yaw / D).toFixed(0)}`;
        const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw), lx = fz, lz = -fx;
        if (v.road) {
          if (g.player) { g.player.teleport(g.player.state.pos.clone().set(s.x, s.y, s.z), s.yaw, 0); }
          cam.p = [s.x - fx * 6.6 + lx * 0.6, s.y + 2.0, s.z - fz * 6.6 + lz * 0.6]; cam.t = [s.x + fx * 14, s.y + 1.0, s.z + fz * 14]; cam.fov = 58; cam.on = true;
        } else {
          const hit = { edge: 0, dist: 0, along: 0, lateral: 0, x: 0, y: 0, z: 0, heading: 0, onRoad: false }; let off = 7;
          if (w.roads?.nearest?.(s.x, s.z, 40, hit, s.y)) { const e = w.data.edges[hit.edge], p = w.data.profiles[e.profile], same = Math.cos(hit.heading - s.yaw) > 0; const left = (v.side > 0) === same; off = (left ? p.wL - hit.lateral : p.wR + hit.lateral) + Math.min(2.2, Math.max(1.2, (left ? p.walkL : p.walkR) * 0.55)); }
          const px = s.x + lx * v.side * off, pz = s.z + lz * v.side * off, py = w.ground.height(px, pz, s.y + 1) + 1.65, y2 = s.yaw + (v.look ?? 0) * D, pi = (v.pitch ?? 0) * D;
          cam.p = [px, py, pz]; cam.t = [px + Math.sin(y2) * Math.cos(pi) * 20, py + Math.sin(pi) * 20, pz + Math.cos(y2) * Math.cos(pi) * 20]; cam.fov = 60; cam.on = true;
        }
      }
      return `${info} loaded in ${Math.round(performance.now() - t0)} ms`;
    } };
    void g.add({ name: 'tourcam', lateUpdate() { if (!cam.on) return; const c = g.camera; c.position.set(...cam.p); c.up.set(0, 1, 0); c.lookAt(...cam.t); if (Math.abs(c.fov - cam.fov) > 0.01) { c.fov = cam.fov; c.updateProjectionMatrix(); } c.updateMatrixWorld(true); } });
    const ui = g.get('ui'); if (ui?.hud) ui.hud.visible = false;
  });
  for (const v of job.views) {
    try {
      const info = await page.evaluate((x) => window.__tour.go(x), v); await sleep(job.settle);
      const p = await page.evaluate(() => { const q = window.__perf ?? {}; return `fps ${q.fps?.toFixed(0)} cpu ${q.cpu?.toFixed(1)} draws ${q.draws} tris ${Math.round((q.tris ?? 0) / 1000)}k chunks ${q.chunks}`; });
      await shot(v.name); log(`[${v.name}] ${info} | ${p}`);
    } catch (e) { log(`[${v.name}] FAILED ${String(e.message).slice(0, 300)}`); }
  }
};
