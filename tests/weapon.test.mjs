// ---------------------------------------------------------------------------
// Weapon alignment + collision accuracy test (stage 4).
// - front-sight alignment error < 2 CSS px at rest, all weapons, 720p + 1080p
// - hitscan impacts at lamp posts, barriers, container corners, trucks,
//   building corners, watchtower supports (point + surface verified)
// - tracers terminate at the impact point
// - solid cover prevents unintended damage
// - window resizing does not change the shot ray
// - weapon changes do not cause alignment errors
// Run: node tests/weapon.test.mjs
// ---------------------------------------------------------------------------

import { chromium } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4194;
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

  await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.debug.god();
    g.manager.clearEnemies();
    g.manager.enabled = false; // no wave spawns during weapon tests

    window.__w = {
      aimAtPoint(tx, ty, tz) {
        const p = g.player.position;
        const eyeY = p.y + g.player.eyeHeight;
        const dx = tx - p.x, dz = tz - p.z;
        g.player.yaw = Math.atan2(-dx, -dz);
        g.player.pitch = Math.atan2(ty - eyeY, Math.hypot(dx, dz));
        const r = g.player.recoil;
        r.pitch = 0; r.yaw = 0; r.vp = 0; r.vy = 0;
        g.player.trauma = 0; // no camera shake during precision tests
      },
      spy() {
        if (window.__spied) return;
        window.__spied = true;
        window.__impacts = [];
        window.__tracers = [];
        window.__rays = [];
        window.__bloods = [];
        const oi = g.effects.impact.bind(g.effects);
        g.effects.impact = (p, n, s) => { window.__impacts.push({ x: p.x, y: p.y, z: p.z, s }); oi(p, n, s); };
        const ot = g.effects.tracer.bind(g.effects);
        g.effects.tracer = (f, t, c, w) => {
          window.__tracers.push({ tx: t.x, ty: t.y, tz: t.z });
          ot(f, t, c, w);
        };
        const or = g.physics.raycast.bind(g.physics);
        g.physics.raycast = (o, d, m, f) => {
          window.__rays.push({ ox: o.x, oy: o.y, oz: o.z, dx: d.x, dy: d.y, dz: d.z });
          return or(o, d, m, f);
        };
        const ob = g.effects.bloodBurst.bind(g.effects);
        g.effects.bloodBurst = (p, d) => { window.__bloods.push({ x: p.x, y: p.y, z: p.z }); ob(p, d); };
      },
      clear() {
        window.__impacts.length = 0;
        window.__tracers.length = 0;
        window.__rays.length = 0;
        window.__bloods.length = 0;
        g.weapons._shotCounter = 0; // next shot shows a tracer (cosmetic counter)
      },
      fireOnce() {
        g.debug.mouse(0, true);
        g.debug.step(0.05);
        g.debug.mouse(0, false);
        g.debug.step(0.05);
      },
      holdAds(on) {
        g.debug.mouse(2, on);
        g.debug.step(on ? 0.8 : 0.5);
      },
      equip(slotKey) {
        g.debug.key(slotKey, true);
        g.debug.step(0.05);
        g.debug.key(slotKey, false);
        g.debug.step(0.7); // switch animation completes
      },
      result() {
        return {
          impacts: window.__impacts.slice(),
          tracers: window.__tracers.slice(),
          rays: window.__rays.slice(),
          bloods: window.__bloods.slice(),
          ammo: g.weapons.getHudState().ammo,
        };
      },
    };
    window.__w.spy();
  });

  // ================= sight alignment =================
  console.log('\n--- sight alignment (ADS, at rest) ---');
  const weapons = [['Digit1', 'rifle'], ['Digit2', 'smg'], ['Digit3', 'shotgun']];
  for (const [key, name] of weapons) {
    await page.evaluate((k) => { window.__w.equip(k); window.__w.holdAds(true); }, key);
    // max error over 12 settled frames (breathing sway included)
    const err = await page.evaluate(() => {
      const g = window.__DEADZONE__;
      let max = 0;
      for (let i = 0; i < 12; i++) {
        g.debug.frame(1 / 60);
        max = Math.max(max, g.debug.sightError());
      }
      return { max, adsT: g.weapons.adsT, weapon: g.weapons.current };
    });
    check(`${name}: ADS settled (adsT>0.95)`, err.adsT > 0.95, `adsT=${err.adsT}`);
    check(`${name}: sight error < 2 css px at 1280x720`, err.max < 2, `max=${err.max.toFixed(2)}px`);
    console.log(`  ${name}: max sight error ${err.max.toFixed(2)} px`);
    await page.evaluate(() => window.__w.holdAds(false));
  }

  // weapon changes do not cause alignment errors: cycle back to rifle
  await page.evaluate(() => { window.__w.equip('Digit1'); window.__w.holdAds(true); });
  const reRifle = await page.evaluate(() => window.__DEADZONE__.debug.sightError());
  check('rifle re-equipped: sight error still < 2 px', reRifle < 2, `err=${reRifle.toFixed(2)}px`);
  await page.evaluate(() => window.__w.holdAds(false));

  // 1080p check
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.waitForFunction(() => {
    const g = window.__DEADZONE__;
    return g.renderer.domElement.clientWidth === window.innerWidth;
  }, null, { timeout: 60000, polling: 250 });
  await page.evaluate(() => { window.__w.equip('Digit2'); window.__w.holdAds(true); });
  const err1080 = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    let max = 0;
    for (let i = 0; i < 12; i++) { g.debug.frame(1 / 60); max = Math.max(max, g.debug.sightError()); }
    return max;
  });
  check('smg: sight error < 2 css px at 1920x1080', err1080 < 2, `max=${err1080.toFixed(2)}px`);
  console.log(`  smg @1080p: max sight error ${err1080.toFixed(2)} px`);
  await page.evaluate(() => window.__w.holdAds(false));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.waitForFunction(() => {
    const g = window.__DEADZONE__;
    return g.renderer.domElement.clientWidth === window.innerWidth;
  }, null, { timeout: 60000, polling: 250 });

  // ================= hitscan impact locations =================
  console.log('\n--- hitscan impact locations ---');
  await page.evaluate(() => window.__w.equip('Digit1'));
  const targets = [
    { name: 'lamp post', px: 6, pz: 28, tx: 6, ty: 1.5, tz: 22, surface: 'metal' },
    { name: 'concrete barrier', px: 0, pz: 24, tx: 0, ty: 0.7, tz: 18.2, surface: 'concrete' },
    { name: 'container corner', px: 24, pz: -16, tx: 19.9, ty: 1.3, tz: -20.8, surface: 'metal' },
    { name: 'truck', px: 22, pz: 22, tx: 21.05, ty: 1.8, tz: 15.2, surface: 'metal' },
    { name: 'building corner', px: 16, pz: 6, tx: 12, ty: 1.5, tz: 0.7, surface: 'concrete' },
    { name: 'watchtower support', px: -19, pz: -19, tx: -23, ty: 1.5, tz: -23, surface: 'metal' },
  ];
  for (const t of targets) {
    const r = await page.evaluate((cfg) => {
      const g = window.__DEADZONE__;
      g.debug.teleport(cfg.px, cfg.pz, 0);
      g.debug.step(0.2);
      window.__w.aimAtPoint(cfg.tx, cfg.ty, cfg.tz);
      window.__w.holdAds(true);
      window.__w.aimAtPoint(cfg.tx, cfg.ty, cfg.tz); // re-aim after ads settle
      window.__w.clear();
      window.__w.fireOnce();
      window.__w.holdAds(false);
      return window.__w.result();
    }, t);
    const imp = r.impacts[r.impacts.length - 1];
    check(`${t.name}: shot produced a world impact`, !!imp, JSON.stringify(r.impacts));
    if (imp) {
      const d = Math.hypot(imp.x - t.tx, imp.y - t.ty, imp.z - t.tz);
      check(`${t.name}: impact within 0.35m of aim point`, d < 0.35, `d=${d.toFixed(2)} at ${JSON.stringify(imp)}`);
      check(`${t.name}: impact surface is ${t.surface}`, imp.s === t.surface, `got ${imp.s}`);
      const tr = r.tracers[r.tracers.length - 1];
      check(`${t.name}: tracer terminates at impact point`,
        !!tr && Math.hypot(tr.tx - imp.x, tr.ty - imp.y, tr.tz - imp.z) < 0.05,
        `tracer=${JSON.stringify(tr)} impact=${JSON.stringify(imp)}`);
    }
  }

  // ================= cover blocks damage =================
  console.log('\n--- cover blocks damage ---');
  const cover = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.manager.clearEnemies();
    const id = g.debug.spawnEnemy(17, -25, 'grunt');
    const e = g.manager.enemies.find((x) => x.id === id);
    e.update = () => {}; // freeze
    e.spawnProtect = 0;
    const hp0 = e.hp;
    // player south of the container, enemy north of it: container blocks
    g.debug.teleport(17, -16, 0);
    g.debug.step(0.2);
    window.__w.aimAtPoint(17, 1.2, -25);
    window.__w.holdAds(true);
    window.__w.aimAtPoint(17, 1.2, -25);
    window.__w.clear();
    for (let i = 0; i < 5; i++) window.__w.fireOnce();
    window.__w.holdAds(false);
    const hpAfterCover = e.hp;
    const impactsCover = window.__impacts.length;
    // player north of the enemy: clear line of sight
    g.debug.teleport(17, -28, 0);
    g.debug.step(0.2);
    window.__w.aimAtPoint(17, 1.2, -25);
    window.__w.holdAds(true);
    window.__w.aimAtPoint(17, 1.2, -25);
    window.__w.clear();
    window.__w.fireOnce();
    window.__w.holdAds(false);
    return {
      hp0, hpAfterCover, hpAfterClear: e.hp,
      impactsCover, bloods: window.__bloods.slice(),
      impacts: window.__impacts.slice(),
    };
  });
  check('cover: 5 shots through container leave enemy hp unchanged',
    cover.hpAfterCover === cover.hp0, `hp ${cover.hp0} -> ${cover.hpAfterCover}`);
  check('cover: shots impacted the container (world impacts recorded)',
    cover.impactsCover >= 5, `impacts=${cover.impactsCover}`);
  check('cover: clear shot damages the enemy', cover.hpAfterClear < cover.hp0,
    `hp ${cover.hp0} -> ${cover.hpAfterClear}`);
  check('cover: blood effect at the enemy hit point',
    cover.bloods.length > 0 && Math.abs(cover.bloods[cover.bloods.length - 1].y - 1.2) < 0.6,
    JSON.stringify(cover.bloods));

  // ================= resize invariance =================
  console.log('\n--- resize invariance ---');
  // The hitscan casts through the viewport center: the base ray is the camera
  // forward direction. Per-shot spread is random by design, so the invariant
  // is the camera forward + aim angles, not the post-spread ray.
  const before = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.manager.clearEnemies();
    g.debug.teleport(24, -16, 0);
    g.debug.step(0.2);
    window.__w.aimAtPoint(19.9, 1.3, -20.8);
    window.__w.holdAds(true);
    window.__w.aimAtPoint(19.9, 1.3, -20.8);
    window.__w.clear();
    window.__w.fireOnce();
    const impact = window.__impacts[window.__impacts.length - 1];
    window.__w.holdAds(false);
    const d = g.camera.getWorldDirection(new (g.camera.position.constructor)());
    return {
      yaw: g.player.yaw, pitch: g.player.pitch,
      dir: { x: d.x, y: d.y, z: d.z },
      aspect: g.camera.aspect, impact,
    };
  });
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.waitForFunction(() => {
    const g = window.__DEADZONE__;
    return g.renderer.domElement.clientWidth === window.innerWidth;
  }, null, { timeout: 60000, polling: 250 });
  const after = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    window.__w.aimAtPoint(19.9, 1.3, -20.8);
    window.__w.holdAds(true);
    window.__w.aimAtPoint(19.9, 1.3, -20.8);
    window.__w.clear();
    window.__w.fireOnce();
    const impact = window.__impacts[window.__impacts.length - 1];
    window.__w.holdAds(false);
    const d = g.camera.getWorldDirection(new (g.camera.position.constructor)());
    return {
      yaw: g.player.yaw, pitch: g.player.pitch,
      dir: { x: d.x, y: d.y, z: d.z },
      aspect: g.camera.aspect, impact,
    };
  });
  check('resize: aspect changed', Math.abs(before.aspect - after.aspect) > 0.1,
    `${before.aspect} -> ${after.aspect}`);
  check('resize: aim angles identical',
    before.yaw === after.yaw && before.pitch === after.pitch,
    `yaw ${before.yaw} vs ${after.yaw}`);
  const dirDelta = Math.hypot(
    before.dir.x - after.dir.x, before.dir.y - after.dir.y, before.dir.z - after.dir.z
  );
  // aim angles are exact; the composed camera matrix carries sub-microradian
  // float noise from damped bob offsets, so allow 1e-5 (0.001 mm at 100 m).
  check('resize: camera forward (center ray) identical < 1e-5', dirDelta < 1e-5, `delta=${dirDelta}`);
  const di = Math.hypot(
    before.impact.x - after.impact.x,
    before.impact.y - after.impact.y,
    before.impact.z - after.impact.z
  );
  check('resize: impact point stable within 0.15m (spread noise)', di < 0.15, `d=${di.toFixed(3)}`);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.waitForFunction(() => {
    const g = window.__DEADZONE__;
    return g.renderer.domElement.clientWidth === window.innerWidth;
  }, null, { timeout: 60000, polling: 250 });

  const real = errors.filter((e) => !e.includes('AudioContext') && !e.includes('pointer lock') && !e.includes('PointerLock'));
  check('no runtime errors during weapon tests', real.length === 0, real.join(' | '));
} catch (e) {
  failures++;
  console.error('weapon test failed:', e.message);
} finally {
  if (browser) await browser.close();
  server.kill('SIGTERM');
}

console.log(failures === 0 ? '\nALL WEAPON TESTS PASSED' : `\n${failures} WEAPON TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
