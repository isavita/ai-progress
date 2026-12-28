// ---------------------------------------------------------------------------
// Weapon reload + recoil test (stage 5).
// - complete reload transfers ammo once at the defined animation event
// - weapon change before the transfer: no ammo moves, no delayed events
// - weapon change after the transfer: totals stay conserved
// - reload pose animates (magazine drops, support hand moves) and resets
// - recoil recovery is frame-rate independent (30 vs 60 FPS)
// - the PDW-9 recovers faster than the VK-7
// - stage 4 sight alignment still holds after the transform refactor
// Run: node tests/reload.test.mjs
// ---------------------------------------------------------------------------

import { chromium } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4193;
const BASE = `http://localhost:${PORT}`;
const SHOTS = path.join(ROOT, 'out', 'stage5');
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

  await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.debug.god();
    g.manager.clearEnemies();
    g.manager.enabled = false;
    g.debug.teleport(0, 24, 0);
    window.__r = {
      fireShots(n) {
        for (let i = 0; i < n; i++) {
          g.debug.mouse(0, true);
          g.debug.step(0.1);
          g.debug.mouse(0, false);
          g.debug.step(0.05);
        }
      },
      ammo() {
        return {
          mag: g.weapons.ammo[g.weapons.current],
          reserve: Math.floor(g.weapons.reserve[g.weapons.current]),
          weapon: g.weapons.current,
          state: g.weapons.state,
        };
      },
      startReload() {
        g.debug.key('KeyR', true);
        g.debug.step(0.05);
        g.debug.key('KeyR', false);
        g.debug.step(0.05);
      },
      switchTo(key) {
        g.debug.key(key, true);
        g.debug.step(0.05);
        g.debug.key(key, false);
        g.debug.step(0.7);
      },
      /** Fire exactly one shot with timestep dt, then decay for `seconds`. */
      recoilFraction(dt, seconds) {
        g.weapons.resupply();
        g.weapons.kickZ = 0;
        g.weapons.kickRot = 0;
        g.weapons.nextFireTime = 0;
        g.debug.mouse(0, true);
        g.debug.step(dt, dt); // exactly one frame -> one shot
        g.debug.mouse(0, false);
        const k0 = g.weapons.kickZ;
        g.debug.step(seconds, dt);
        const k1 = g.weapons.kickZ;
        return { k0, k1, fraction: k0 > 0 ? k1 / k0 : 0 };
      },
    };
  });

  // ================= complete reload =================
  console.log('\n--- complete reload ---');
  const full = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.weapons.resupply();
    g.weapons.equip('rifle', true);
    window.__r.fireShots(5);
    const before = window.__r.ammo();
    window.__r.startReload();
    const during = window.__r.ammo();
    g.debug.step(2.2); // full 2.05s reload + margin
    const after = window.__r.ammo();
    return { before, during, after };
  });
  check('reload: 5 shots leave 25 in the mag', full.before.mag === 25, JSON.stringify(full.before));
  check('reload: state is reloading during the animation', full.during.state === 'reloading');
  check('reload: complete reload fills the mag', full.after.mag === 30, JSON.stringify(full.after));
  check('reload: reserve reduced by 5', full.after.reserve === 235, `reserve=${full.after.reserve}`);
  check('reload: state returns to idle', full.after.state === 'idle');

  // ================= interrupt before the transfer event =================
  console.log('\n--- interrupt before transfer ---');
  const before1 = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.weapons.resupply();
    g.weapons.equip('rifle', true);
    window.__r.fireShots(5);
    window.__r.startReload();
    g.debug.step(0.5); // 0.5s < 0.65 * 2.05s = 1.33s transfer event
    const mid = window.__r.ammo();
    window.__r.switchTo('Digit2'); // weapon change cancels the reload
    const afterSwitch = { rifleMag: g.weapons.ammo.rifle, rifleReserve: Math.floor(g.weapons.reserve.rifle) };
    g.debug.step(3.0); // past the original reload end — no delayed event may fire
    const later = { rifleMag: g.weapons.ammo.rifle, rifleReserve: Math.floor(g.weapons.reserve.rifle) };
    return { mid, afterSwitch, later };
  });
  check('interrupt-before: reload had not transferred at 0.5s', before1.mid.mag === 25, JSON.stringify(before1.mid));
  check('interrupt-before: mag unchanged after weapon change', before1.afterSwitch.rifleMag === 25,
    JSON.stringify(before1.afterSwitch));
  check('interrupt-before: reserve unchanged after weapon change', before1.afterSwitch.rifleReserve === 240,
    JSON.stringify(before1.afterSwitch));
  check('interrupt-before: no delayed transfer after cancel',
    before1.later.rifleMag === 25 && before1.later.rifleReserve === 240, JSON.stringify(before1.later));

  // ================= interrupt after the transfer event =================
  console.log('\n--- interrupt after transfer ---');
  const after1 = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.weapons.resupply();
    g.weapons.equip('rifle', true);
    window.__r.fireShots(5);
    window.__r.startReload();
    g.debug.step(1.5); // 1.5s > 1.33s transfer event
    const mid = { mag: g.weapons.ammo.rifle, reserve: Math.floor(g.weapons.reserve.rifle) };
    window.__r.switchTo('Digit2');
    const afterSwitch = { mag: g.weapons.ammo.rifle, reserve: Math.floor(g.weapons.reserve.rifle) };
    g.debug.step(2.0);
    const later = { mag: g.weapons.ammo.rifle, reserve: Math.floor(g.weapons.reserve.rifle) };
    return { mid, afterSwitch, later };
  });
  check('interrupt-after: transfer happened at 1.5s', after1.mid.mag === 30 && after1.mid.reserve === 235,
    JSON.stringify(after1.mid));
  check('interrupt-after: totals conserved after weapon change',
    after1.afterSwitch.mag + after1.afterSwitch.reserve === 265, JSON.stringify(after1.afterSwitch));
  // the reserve trickle-regens +0.8/s by design; the magazine must not change
  // and the reserve may only grow by the trickle allowance (~2 rounds in 2.5s)
  check('interrupt-after: no delayed transfer later (mag fixed, reserve within trickle allowance)',
    after1.later.mag === after1.afterSwitch.mag &&
    after1.later.reserve >= after1.afterSwitch.reserve &&
    after1.later.reserve <= after1.afterSwitch.reserve + 3,
    JSON.stringify(after1.later));

  // ================= reload pose animation =================
  console.log('\n--- reload pose ---');
  const pose = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.weapons.resupply();
    g.weapons.equip('rifle', true);
    window.__r.fireShots(5);
    window.__r.startReload();
    const model = g.weapons.models.rifle;
    const restMagY = model.mag.position.y;
    g.debug.step(0.55); // t ~ 0.27 -> magazine dropping
    const dropY = model.mag.position.y;
    const handX = model.supportArm.position.x;
    const handZ = model.supportArm.position.z;
    g.debug.step(0.6); // t ~ 0.56 -> replacement rising
    const riseY = model.mag.position.y;
    g.debug.step(1.2); // reload complete
    const endMagY = model.mag.position.y;
    const endHand = model.supportArm.position.length();
    return { restMagY, dropY, riseY, endMagY, handX, handZ, endHand };
  });
  check('pose: magazine drops below its seat mid-reload', pose.dropY < pose.restMagY - 0.05,
    `rest=${pose.restMagY} drop=${pose.dropY}`);
  check('pose: support hand moves toward the mag well', Math.abs(pose.handZ) > 0.05 || Math.abs(pose.handX) > 0.01,
    `handX=${pose.handX} handZ=${pose.handZ}`);
  check('pose: magazine returns to its seat after reload', Math.abs(pose.endMagY - pose.restMagY) < 0.001,
    `end=${pose.endMagY} rest=${pose.restMagY}`);
  check('pose: support hand returns to rest after reload', pose.endHand < 0.001, `endHand=${pose.endHand}`);

  // reload screenshots for human evaluation
  await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.weapons.resupply();
    g.weapons.equip('rifle', true);
    window.__r.fireShots(5);
    window.__r.startReload();
    g.debug.step(0.55);
    for (let i = 0; i < 3; i++) g.debug.frame(1 / 60);
  });
  await page.screenshot({ path: path.join(SHOTS, 'reload-mag-drop.png'), timeout: 180000 });
  await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.debug.step(0.35);
    for (let i = 0; i < 3; i++) g.debug.frame(1 / 60);
  });
  await page.screenshot({ path: path.join(SHOTS, 'reload-mag-insert.png'), timeout: 180000 });
  console.log(`  screenshots saved to ${path.relative(ROOT, SHOTS)}/reload-*.png (human evaluation pending)`);

  // ================= recoil recovery: frame-rate independence =================
  console.log('\n--- recoil recovery ---');
  const rec = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.weapons.equip('rifle', true);
    const rifle30 = window.__r.recoilFraction(1 / 30, 0.5);
    const rifle60 = window.__r.recoilFraction(1 / 60, 0.5);
    g.weapons.equip('smg', true);
    const smg60 = window.__r.recoilFraction(1 / 60, 0.5);
    return { rifle30, rifle60, smg60 };
  });
  console.log(`  rifle @30fps: k0=${rec.rifle30.k0.toFixed(4)} k1=${rec.rifle30.k1.toFixed(5)} frac=${rec.rifle30.fraction.toFixed(5)}`);
  console.log(`  rifle @60fps: k0=${rec.rifle60.k0.toFixed(4)} k1=${rec.rifle60.k1.toFixed(5)} frac=${rec.rifle60.fraction.toFixed(5)}`);
  console.log(`  smg   @60fps: k0=${rec.smg60.k0.toFixed(4)} k1=${rec.smg60.k1.toFixed(5)} frac=${rec.smg60.fraction.toFixed(5)}`);
  check('recoil: recovery fraction matches at 30 and 60 FPS (within 0.002)',
    Math.abs(rec.rifle30.fraction - rec.rifle60.fraction) < 0.002,
    `30fps=${rec.rifle30.fraction} 60fps=${rec.rifle60.fraction}`);
  check('recoil: PDW-9 recovers faster than the VK-7',
    rec.smg60.fraction < rec.rifle60.fraction,
    `smg=${rec.smg60.fraction} rifle=${rec.rifle60.fraction}`);

  // ================= stage 4 repeat: sight alignment =================
  console.log('\n--- stage 4 repeat: sight alignment ---');
  for (const [key, name] of [['Digit1', 'rifle'], ['Digit2', 'smg'], ['Digit3', 'shotgun']]) {
    const err = await page.evaluate((k) => {
      const g = window.__DEADZONE__;
      window.__r.switchTo(k);
      g.debug.mouse(2, true);
      g.debug.step(0.8);
      let max = 0;
      for (let i = 0; i < 12; i++) { g.debug.frame(1 / 60); max = Math.max(max, g.debug.sightError()); }
      g.debug.mouse(2, false);
      g.debug.step(0.5);
      return max;
    }, key);
    check(`${name}: sight error still < 2 css px after refactor`, err < 2, `max=${err.toFixed(2)}px`);
    console.log(`  ${name}: max sight error ${err.toFixed(2)} px`);
  }

  const real = errors.filter((e) => !e.includes('AudioContext') && !e.includes('pointer lock') && !e.includes('PointerLock'));
  check('no runtime errors during reload tests', real.length === 0, real.join(' | '));
} catch (e) {
  failures++;
  console.error('reload test failed:', e.message);
} finally {
  if (browser) await browser.close();
  server.kill('SIGTERM');
}

console.log(failures === 0 ? '\nALL RELOAD TESTS PASSED' : `\n${failures} RELOAD TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
