// ---------------------------------------------------------------------------
// Environment quality test (stage 6).
// - ground decals and wall details add no colliders (movement/shots unaffected)
// - decals are merged (bounded draw calls)
// - particle pools stay capped under heavy impact load
// - bloom reduced, fog depth tuned
// Run: node tests/environment.test.mjs
// ---------------------------------------------------------------------------

import { chromium } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4192;
const BASE = `http://localhost:${PORT}`;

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

  const stats = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    let decalMeshes = 0;
    g.scene.traverse((o) => { if (o.isMesh && o.renderOrder === 1) decalMeshes++; });
    return {
      colliders: g.physics.colliders.length,
      decalMeshes,
      bloomStrength: g.bloomPass.strength,
      bloomThreshold: g.bloomPass.threshold,
      fogNear: g.scene.fog.near,
      fogFar: g.scene.fog.far,
      fogColor: g.scene.fog.color.getHexString(),
    };
  });

  // stage 1 baseline had 797 colliders; stage 7 added 5 solid cover props
  // (3 route-B containers + 2 crates). All stage 6 decals/details are decorative.
  check('decals/details add no colliders (802 = 797 + 5 stage-7 cover props)', stats.colliders === 802, `colliders=${stats.colliders}`);
  check('decals merged into few draw calls (>=6, <=20 meshes)', stats.decalMeshes >= 6 && stats.decalMeshes <= 20,
    `decalMeshes=${stats.decalMeshes}`);
  check('bloom strength reduced to 0.32', Math.abs(stats.bloomStrength - 0.32) < 0.001, `strength=${stats.bloomStrength}`);
  check('bloom threshold raised to 0.85', Math.abs(stats.bloomThreshold - 0.85) < 0.001, `threshold=${stats.bloomThreshold}`);
  check('fog depth tuned (50/220), horizon-matched haze color',
    stats.fogNear === 50 && stats.fogFar === 220 && stats.fogColor === 'e8b088',
    JSON.stringify(stats));

  // particle pools stay capped under heavy load
  const pools = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    const p = g.player.position;
    const pt = p.clone(); pt.y += 1.2;
    const n = { x: 0, y: 1, z: 0 };
    for (let i = 0; i < 300; i++) {
      g.effects.impact(pt, n, 'concrete');
      g.effects.impact(pt, n, 'metal');
    }
    const count = (pool) => pool.particles.reduce((a, x) => a + (x.active ? 1 : 0), 0);
    return {
      sparks: count(g.effects.sparks), sparksMax: g.effects.sparks.max,
      smoke: count(g.effects.smoke), smokeMax: g.effects.smoke.max,
      decals: g.effects.decals.length,
    };
  });
  check('sparks pool capped under 600 impacts', pools.sparks <= pools.sparksMax, `${pools.sparks}/${pools.sparksMax}`);
  check('smoke pool capped under 600 impacts', pools.smoke <= pools.smokeMax, `${pools.smoke}/${pools.smokeMax}`);
  check('impact decals pooled (fixed 70)', pools.decals === 70, `decals=${pools.decals}`);

  // decorative geometry does not block movement: walk through a decal spot
  const walk = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.debug.god();
    g.debug.teleport(3, 56, 0); // on the worn road dashes
    g.debug.step(0.2);
    const p0 = g.debug.info().pos;
    g.debug.key('KeyW', true);
    g.debug.step(1.0);
    g.debug.key('KeyW', false);
    const p1 = g.debug.info().pos;
    return { p0, p1 };
  });
  const walked = Math.hypot(walk.p1[0] - walk.p0[0], walk.p1[2] - walk.p0[2]);
  check('walking over road decals is unobstructed', walked > 3, `walked=${walked.toFixed(2)}m`);

  const real = errors.filter((e) => !e.includes('AudioContext') && !e.includes('pointer lock') && !e.includes('PointerLock'));
  check('no runtime errors during environment tests', real.length === 0, real.join(' | '));
} catch (e) {
  failures++;
  console.error('environment test failed:', e.message);
} finally {
  if (browser) await browser.close();
  server.kill('SIGTERM');
}

console.log(failures === 0 ? '\nALL ENVIRONMENT TESTS PASSED' : `\n${failures} ENVIRONMENT TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
