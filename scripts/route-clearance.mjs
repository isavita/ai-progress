// Route clearance probe: measures the minimum distance from nav-path points
// to solid colliders along candidate demo glide routes.
import { chromium } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4187;
const BASE = `http://localhost:${PORT}`;

const build = spawnSync('npm', ['run', 'build'], { cwd: ROOT, encoding: 'utf-8' });
if (build.status !== 0) { console.error(build.stderr); process.exit(1); }
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { cwd: ROOT, stdio: 'pipe' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let browser;
try {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(BASE); if (r.ok) break; } catch {}
    await sleep(300);
  }
  browser = await chromium.launch({ channel: 'chromium', headless: true, args: [] });
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  await page.goto(`${BASE}/?autostart=1&manual=1&quality=low`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__DEADZONE__ && window.__DEADZONE__.state === 'playing', null, { timeout: 180000, polling: 250 });

  const result = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    const nav = g.map.navGrid;
    const colliders = g.physics.colliders;

    // distance from point to collider AABB in XZ. Only colliders overlapping
    // the camera band (y 1.3..2.1) count: lower objects pass under the view,
    // higher lintels pass over it.
    function clearance(x, z) {
      let best = Infinity;
      for (const c of colliders) {
        if (c.max.y < 1.3 || c.min.y > 2.1) continue;
        const dx = Math.max(c.min.x - x, 0, x - c.max.x);
        const dz = Math.max(c.min.z - z, 0, z - c.max.z);
        const d = Math.hypot(dx, dz);
        if (d < best) best = d;
      }
      return best;
    }

    function checkRoute(name, waypoints, start) {
      let cx = start[0], cz = start[1];
      const pts = [];
      for (const [tx, tz] of waypoints) {
        const seg = nav.findPath(cx, cz, tx, tz);
        if (seg && seg.length) {
          for (const p of seg) pts.push([p.x, p.z]);
        } else {
          // mirror the director fallback: sample the straight line
          const d = Math.hypot(tx - cx, tz - cz);
          const n = Math.max(1, Math.ceil(d / 0.25));
          for (let i = 1; i <= n; i++) {
            pts.push([cx + (tx - cx) * (i / n), cz + (tz - cz) * (i / n)]);
          }
        }
        cx = tx; cz = tz;
      }
      let minClear = Infinity;
      let minAt = null;
      const tight = [];
      for (const [x, z] of pts) {
        const c = clearance(x, z);
        if (c < minClear) { minClear = c; minAt = [ +x.toFixed(1), +z.toFixed(1) ]; }
        if (c < 1.2) tight.push([+x.toFixed(1), +z.toFixed(1), +c.toFixed(2)]);
      }
      return { name, points: pts.length, minClear: +minClear.toFixed(2), minAt, tight: tight.slice(0, 12) };
    }

    const routes = [
      checkRoute('toBarracks', [[-6, 22], [-16, 20], [-27, 17], [-33, 11], [-34, 2], [-35, -4],
        [-36.5, -4], [-38.5, -4], [-41, -4], [-41, -2.6], [-41, -1.2], [-41, 0.3]], [0, 24]),
      checkRoute('routeA', [[-41, -1.2], [-41, -2.6], [-41, -4], [-38.5, -4], [-36.5, -4],
        [-34, -2], [-32, 8], [-30, 20], [-24, 34], [-16, 50]], [-41, 0.3]),
      checkRoute('rewind', [[-36.5, -4]], [-16, 50]),
      checkRoute('routeB', [[-33, -4], [-32, 4], [-44, 7], [-53, 13], [-55, 24],
        [-55, 34], [-47, 40], [-36, 42], [-24, 48], [-16, 52]], [-36.5, -4]),
      checkRoute('intoRing', [[-17, 56]], [-16, 52]),
    ];
    return routes;
  });
  for (const r of result) console.log(JSON.stringify(r));
} finally {
  if (browser) await browser.close();
  server.kill();
}
