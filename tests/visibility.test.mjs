// ---------------------------------------------------------------------------
// Enemy identification test (stage 3).
// One-second identification captures at two locations:
//   A) truck yard, enemy in direct sunlight
//   B) container area, enemy in container shadow
// Captures frames at t=0 and t=+1s, measures automated luminance contrast
// between the enemy pixels and the surrounding background, and saves
// screenshots. Human evaluation remains pending (no player available).
// Run: node tests/visibility.test.mjs
// ---------------------------------------------------------------------------

import { chromium } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4195;
const BASE = `http://localhost:${PORT}`;
const SHOTS = path.join(ROOT, 'out', 'stage3');
fs.mkdirSync(SHOTS, { recursive: true });

let failures = 0;
function check(name, cond, extra = '') {
  if (cond) console.log(`  ok    ${name}`);
  else { failures++; console.error(`  FAIL  ${name} ${extra}`); }
}

console.log('Building...');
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
  browser = await chromium.launch({ channel: 'chromium', headless: true, args: [] }); // GPU
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  await page.goto(`${BASE}/?autostart=1&manual=1&quality=high`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__DEADZONE__ && window.__DEADZONE__.state === 'playing', null, { timeout: 180000, polling: 250 });

  // Installs the scenario helper inside the page.
  await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.debug.god();
    // Half-float decode for readRenderTargetPixels on HalfFloatType targets.
    const h2f = (h) => {
      const s = (h & 0x8000) >> 15;
      const e = (h & 0x7c00) >> 10;
      const f = h & 0x03ff;
      if (e === 0) return (s ? -1 : 1) * Math.pow(2, -14) * (f / 1024);
      if (e === 0x1f) return f ? NaN : (s ? -Infinity : Infinity);
      return (s ? -1 : 1) * Math.pow(2, e - 15) * (1 + f / 1024);
    };
    window.__visSetup = (cfg) => {
      g.manager.clearEnemies();
      const id = g.debug.spawnEnemy(cfg.ex, cfg.ez, 'grunt');
      const e = g.manager.enemies.find((x) => x.id === id);
      e.update = () => {}; // freeze the soldier for a stable capture
      e.yaw = Math.atan2(cfg.px - cfg.ex, cfg.pz - cfg.ez); // face the player
      e.group.rotation.y = e.yaw;
      g.debug.teleport(cfg.px, cfg.pz, 0);
      const dx = cfg.ex - cfg.px, dz = cfg.ez - cfg.pz;
      const yaw = Math.atan2(-dx, -dz);
      const dy = 1.15 - 1.62;
      const pitch = Math.atan2(dy, Math.hypot(dx, dz));
      g.debug.look(yaw, pitch);
      for (let i = 0; i < 30; i++) g.debug.frame(1 / 60); // settle + fade beacon
      g.state = 'paused'; // freeze the simulation; rendering continues
      // clear line of sight from the player eye to the enemy chest
      const eye = g.camera.position.clone();
      const chest = e.position.clone();
      chest.y += 1.15;
      const los = g.physics.lineOfSight(eye, chest);
      return { id, yaw, pitch, los };
    };

    // Projects the enemy chest to css pixels and measures luminance contrast
    // between the enemy rect and a surrounding background ring.
    window.__visMeasure = (enemyId) => {
      const g = window.__DEADZONE__;
      const e = g.manager.enemies.find((x) => x.id === enemyId);
      const W = window.innerWidth, H = window.innerHeight;
      const pr = g.renderer.getPixelRatio();
      const chest = e.position.clone();
      chest.y += 1.15;
      const ndc = chest.project(g.camera);
      const cx = (ndc.x * 0.5 + 0.5) * W;
      const cy = (-ndc.y * 0.5 + 0.5) * H;

      // capture the final image into a readable buffer
      g.gradePass.renderToScreen = false;
      g.composer.render(0.016);
      const rb = g.composer.readBuffer;
      const bw = rb.width, bh = rb.height;
      const read = (x, y, w, h) => {
        const buf = new Uint16Array(w * h * 4);
        g.renderer.readRenderTargetPixels(rb, x, y, w, h, buf);
        let sum = 0, n = 0;
        for (let i = 0; i < buf.length; i += 4) {
          const r = h2f(buf[i]), gg = h2f(buf[i + 1]), b = h2f(buf[i + 2]);
          sum += 0.2126 * r + 0.7152 * gg + 0.0722 * b;
          n++;
        }
        return sum / Math.max(1, n);
      };
      // device-pixel rect around the enemy (enemy is ~90 css px tall at 8m)
      const ew = Math.round(46 * pr), eh = Math.round(96 * pr);
      const ex = Math.round(cx * pr - ew / 2);
      const ey = Math.round((H - cy) * pr - eh / 2); // gl origin is bottom-left
      const inner = read(ex, ey, ew, eh);
      // background ring: expanded rect minus inner rect (sampled as 4 bands)
      const pad = Math.round(36 * pr);
      const ox = ex - pad, oy = ey - pad, ow = ew + pad * 2, oh = eh + pad * 2;
      const bandL = read(ox, oy, pad, oh);
      const bandR = read(ox + ow - pad, oy, pad, oh);
      const bandB = read(ox + pad, oy, ow - pad * 2, pad);
      const bandT = read(ox + pad, oy + oh - pad, ow - pad * 2, pad);
      const outer = (bandL + bandR + bandB + bandT) / 4;
      g.gradePass.renderToScreen = true;
      return {
        screen: { x: Math.round(cx), y: Math.round(cy) },
        enemyLum: +inner.toFixed(4),
        bgLum: +outer.toFixed(4),
        contrast: +((inner + 0.02) / (outer + 0.02)).toFixed(3),
        onScreen: ndc.x > -1 && ndc.x < 1 && ndc.y > -1 && ndc.y < 1 && ndc.z < 1,
      };
    };
  });

  const scenarios = [
    { name: 'truck-sun', px: 16, pz: 26, ex: 16, ez: 18, desc: 'truck yard, direct sunlight' },
    { name: 'container-shadow', px: 33.5, pz: -19, ex: 28.5, ez: -19, desc: 'container area, shadow side' },
  ];

  for (const sc of scenarios) {
    console.log(`\n--- scenario: ${sc.name} (${sc.desc}) ---`);
    const setup = await page.evaluate((cfg) => window.__visSetup(cfg), sc);
    check(`${sc.name}: clear line of sight to enemy`, setup.los === true);
    const m0 = await page.evaluate((id) => window.__visMeasure(id), setup.id);
    check(`${sc.name}: enemy on screen`, m0.onScreen, JSON.stringify(m0.screen));
    await page.screenshot({ path: path.join(SHOTS, `vis-${sc.name}-t0.png`), timeout: 180000 });

    // one second later (simulation frozen; only the capture clock advances)
    await page.evaluate(() => { for (let i = 0; i < 60; i++) window.__DEADZONE__.debug.frame(1 / 60); });
    const m1 = await page.evaluate((id) => window.__visMeasure(id), setup.id);
    await page.screenshot({ path: path.join(SHOTS, `vis-${sc.name}-t1s.png`), timeout: 180000 });

    console.log(`  enemy luminance ${m0.enemyLum} vs background ${m0.bgLum} -> contrast ${m0.contrast}`);
    console.log(`  t+1s: enemy luminance ${m1.enemyLum} vs background ${m1.bgLum} -> contrast ${m1.contrast}`);
    // identifiable when the enemy differs from its background by >= 20%
    check(`${sc.name}: automated contrast >= 1.2 or <= 0.83 at t0`,
      m0.contrast >= 1.2 || m0.contrast <= 0.83, `contrast=${m0.contrast}`);
    check(`${sc.name}: automated contrast holds at t+1s`,
      m1.contrast >= 1.2 || m1.contrast <= 0.83, `contrast=${m1.contrast}`);
    await page.evaluate(() => { window.__DEADZONE__.state = 'playing'; });
  }

  console.log('\n  pending human evaluation: no player available in this environment.');
  console.log(`  captures saved to ${path.relative(ROOT, SHOTS)}/vis-*.png`);

  const real = errors.filter((e) => !e.includes('AudioContext') && !e.includes('pointer lock') && !e.includes('PointerLock'));
  check('no runtime errors during visibility test', real.length === 0, real.join(' | '));
} catch (e) {
  failures++;
  console.error('visibility test failed:', e.message);
} finally {
  if (browser) await browser.close();
  server.kill('SIGTERM');
}

console.log(failures === 0 ? '\nALL VISIBILITY TESTS PASSED' : `\n${failures} VISIBILITY TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
