// ---------------------------------------------------------------------------
// Memory growth test (stage 8).
// - repeated restarts must not grow GPU geometry/texture counts
// - shader program count must stay stable
// - JS heap growth stays bounded after warm-up
// Run: node tests/memory.test.mjs
// ---------------------------------------------------------------------------

import { chromium } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4190;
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
  // fixed seed: identical random streams make runs reproducible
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
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  await page.goto(`${BASE}/?autostart=1&manual=1&quality=high`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__DEADZONE__ && window.__DEADZONE__.state === 'playing', null, { timeout: 180000, polling: 250 });

  const snapshot = () => page.evaluate(() => {
    const g = window.__DEADZONE__;
    // render one frame so info.memory reflects current GPU resources
    g.debug.frame(1 / 60);
    const info = g.renderer.info;
    return {
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      programs: info.programs ? info.programs.length : -1,
      heapMB: performance.memory ? performance.memory.usedJSHeapSize / 1048576 : -1,
      enemies: g.manager.enemies.length,
      sceneChildren: g.scene.children.length,
      colliders: g.physics.colliders.length,
    };
  });

  // warm-up: touch every pre-allocated pool and every enemy/weapon template so
  // all lazy GPU uploads happen BEFORE the baseline snapshot. Without this,
  // first-use uploads (fireballs, scorches, enemy templates) look like leaks.
  await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.debug.god();
    // all enemy type templates
    for (const t of ['grunt', 'rusher', 'heavy', 'marksman', 'juggernaut']) {
      g.debug.spawnEnemy(6, 18, t);
    }
    g.debug.step(0.5);
    g.debug.killAllEnemies();
    g.debug.step(4.0); // corpse disposal
    // all weapon viewmodels + tracer/casing/decal pools
    for (const w of ['rifle', 'smg', 'shotgun']) {
      g.weapons.equip(w, true);
      g.debug.mouse(0, true); g.debug.step(0.3); g.debug.mouse(0, false);
      g.debug.step(0.2);
    }
    g.weapons.equip('rifle', true);
    // explosion pools: fireballs(3) scorches(8) rings(4) debris(20) sparks smoke
    // (detonated high in the air: no barrel chain reactions, no player damage)
    for (let i = 0; i < 12; i++) {
      const p = g.player.position.clone();
      p.x += (i % 5) * 2 - 4; p.z += Math.floor(i / 5) * 2 - 2; p.y = 30;
      g.explode(p, { radius: 6, damage: 0, source: 'player', kind: 'grenade' });
      g.debug.step(0.4);
    }
    g.debug.step(3.0);
    // pickup + smoke cloud pools
    g.manager._dropPickup('health', g.player.position.clone());
    g.manager._dropPickup('ammo', g.player.position.clone());
    g.smokeBurst(g.player.position.clone());
    g.debug.step(0.5);
    g.clearSmoke();
    g.debug.step(0.5);
  });
  await sleep(500);
  const base = await snapshot();
  console.log('  baseline after warm-up:', JSON.stringify(base));

  const runs = [];
  for (let i = 0; i < 5; i++) {
    await page.evaluate(() => {
      const g = window.__DEADZONE__;
      g.restartRun();
      g.debug.god();
      // exercise allocation paths each cycle
      g.debug.spawnEnemy(6, 18, 'grunt');
      g.debug.spawnEnemy(-8, 20, 'heavy');
      g.debug.spawnEnemy(10, -14, 'marksman');
      g.debug.step(1.2);
      g.debug.mouse(0, true); g.debug.step(0.5); g.debug.mouse(0, false);
      g.debug.key('KeyR', true); g.debug.step(0.05); g.debug.key('KeyR', false);
      g.debug.step(2.5);
      g.debug.key('KeyG', true); g.debug.step(0.05); g.debug.key('KeyG', false);
      g.debug.step(3.0);
      g.debug.killAllEnemies();
      g.debug.step(4.0); // let corpses finish and dispose before snapshot
    });
    await sleep(300);
    const s = await snapshot();
    runs.push(s);
    console.log(`  restart ${i + 1}:`, JSON.stringify(s));
  }

  const last = runs[runs.length - 1];
  const first = runs[0];
  console.log('--- memory growth checks ---');
  // Steady-state criterion: compare the first restart against the last.
  // Both run the identical scripted cycle, so any delta is growth.
  // One-time lazy uploads (texture variants rolled by random spawns, first
  // pickup icons) happen before or during early restarts; they are bounded
  // by the finite cache key space and show up as base->first deltas only.
  check('geometry count stable across restarts (first vs last)',
    Math.abs(last.geometries - first.geometries) <= 4,
    `first=${first.geometries} last=${last.geometries}`);
  check('geometry count bounded vs warm-up baseline',
    last.geometries <= base.geometries + 24,
    `base=${base.geometries} last=${last.geometries}`);
  check('texture count stable across restarts (first vs last)',
    Math.abs(last.textures - first.textures) <= 3,
    `first=${first.textures} last=${last.textures}`);
  check('texture count bounded vs warm-up baseline',
    last.textures <= base.textures + 6,
    `base=${base.textures} last=${last.textures}`);
  // Shader programs compile lazily per material x light-state combination.
  // Toggling flash/explosion/pad lights adds permutations on first use, so the
  // warm-up cannot cover every combination. The leak criterion is steady
  // state: first restart vs last restart must match. The absolute bound only
  // rejects unbounded growth.
  check('shader program count stable (steady state)',
    Math.abs(last.programs - first.programs) <= 2,
    `first=${first.programs} last=${last.programs}`);
  check('shader program count bounded vs warm-up baseline',
    last.programs <= base.programs + 20,
    `base=${base.programs} last=${last.programs}`);
  check('scene child count stable (first vs last)',
    Math.abs(last.sceneChildren - first.sceneChildren) <= 3,
    `first=${first.sceneChildren} last=${last.sceneChildren}`);
  check('collider count stable',
    last.colliders === base.colliders && first.colliders === base.colliders,
    `base=${base.colliders} first=${first.colliders} last=${last.colliders}`);
  // late-run spread: no oscillation or progressive drift in runs 2..5
  const late = runs.slice(1);
  const geoSpread = Math.max(...late.map((r) => r.geometries)) - Math.min(...late.map((r) => r.geometries));
  check('late-run geometry spread bounded (<= 4)', geoSpread <= 4,
    `spread=${geoSpread} runs=${late.map((r) => r.geometries).join(',')}`);
  // heap: allow cache warm-up growth, reject progressive leak (>4MB per restart)
  if (base.heapMB >= 0 && last.heapMB >= 0) {
    const growth = last.heapMB - base.heapMB;
    check('JS heap growth bounded (< 24MB over 5 restarts)', growth < 24,
      `base=${base.heapMB.toFixed(1)}MB last=${last.heapMB.toFixed(1)}MB growth=${growth.toFixed(1)}MB`);
  } else {
    console.log('  skip  JS heap check (performance.memory unavailable)');
  }

  check('no runtime errors during memory test', errors.length === 0, errors.join(' | '));
} finally {
  if (browser) await browser.close();
  server.kill();
}

if (failures > 0) {
  console.error(`\n${failures} MEMORY TEST(S) FAILED`);
  process.exit(1);
}
console.log('\nALL MEMORY TESTS PASSED');
