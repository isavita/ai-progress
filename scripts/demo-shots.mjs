// Multi-screenshot demo probe: steps the demo timeline and captures frames
// at key moments for visual verification.
import { chromium } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4189;
const BASE = `http://localhost:${PORT}`;
const OUT = path.join(ROOT, 'out', 'stage9');
fs.mkdirSync(OUT, { recursive: true });

const build = spawnSync('npm', ['run', 'build'], { cwd: ROOT, encoding: 'utf-8' });
if (build.status !== 0) { console.error(build.stdout, build.stderr); process.exit(1); }
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { cwd: ROOT, stdio: 'pipe' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let browser;
try {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(BASE); if (r.ok) break; } catch {}
    await sleep(300);
  }
  browser = await chromium.launch({ channel: 'chromium', headless: true, args: [] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('pageerror', (e) => console.error('PAGEERROR:', e.message));
  await page.addInitScript((seed) => {
    const mulberry32 = (a) => () => {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    let rng = mulberry32(seed);
    Math.random = () => rng();
  }, 1337);
  await page.goto(`${BASE}/?demo=1&manual=1&cine=1&quality=high`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__DEADZONE__ && window.__DEADZONE__.state === 'playing', null, { timeout: 180000, polling: 250 });

  const shots = [2, 4.5, 8, 10, 13.5, 17, 19, 25, 31, 33, 37, 41, 44, 48, 51, 54, 57, 61, 66];
  let simT = 0;
  for (const target of shots) {
    await page.evaluate((dt) => {
      const g = window.__DEADZONE__;
      const steps = Math.round(dt * 30);
      for (let i = 0; i < steps; i++) g.debug.step(1 / 30);
      g.debug.frame(1 / 30);
    }, target - simT);
    simT = target;
    const name = `demo-t${String(target).replace('.', '_')}.png`;
    await page.screenshot({ path: path.join(OUT, name), timeout: 120000 });
    const info = await page.evaluate(() => {
      const g = window.__DEADZONE__;
      return {
        t: +g.demo.t.toFixed(1),
        st: g.extraction.state,
        pos: g.player.position.x.toFixed(1) + ',' + g.player.position.z.toFixed(1),
        alive: g.manager.enemies.filter((e) => e.alive).length,
        wp: g.weapons.def.id,
        ammo: g.weapons.ammo[g.weapons.current],
      };
    });
    console.log(name, JSON.stringify(info));
  }
  console.log('DONE');
} finally {
  if (browser) await browser.close();
  server.kill();
}
