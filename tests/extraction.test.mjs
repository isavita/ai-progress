// ---------------------------------------------------------------------------
// Blacksite Extraction test (stage 7).
// Acceptance tests:
//  1. complete extraction through route A (trucks)
//  2. complete extraction through route B (containers)
//  3. timer pause/preserve: 2s in, 5s out, re-enter -> 4s remain, complete
//  4. extraction prevented before radio activation
//  5. restart after success restores initial state
//  6. restart after player death restores initial state
//  7. route A is shorter than route B at the same movement speed
//  8. cover positions are exclusively claimed; released on death
//  9. enemies claim cover and move between cover/observation positions
// 10. existing modes (waves, operation) remain functional
// Run: node tests/extraction.test.mjs
// ---------------------------------------------------------------------------

import { chromium } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4191;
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
  await page.goto(`${BASE}/?autostart=1&manual=1&quality=high&mode=extraction`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__DEADZONE__ && window.__DEADZONE__.state === 'playing', null, { timeout: 180000, polling: 250 });

  await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.debug.god();
    window.__x = {
      state: () => g.extraction.state,
      timer: () => g.extraction.timer,
      teleport: (x, z) => { g.debug.teleport(x, z, 0); g.debug.step(0.1); },
      press: (code) => { g.debug.key(code, true); g.debug.step(0.05); g.debug.key(code, false); g.debug.step(0.05); },
      /** Walk a waypoint route with teleports (simulates route traversal). */
      walkRoute(wps) {
        for (const [x, z] of wps) { g.debug.teleport(x, z, 0); g.debug.step(0.1); }
      },
      /** Nav-grid path length through waypoints (meters). */
      routeLength(wps) {
        const nav = g.map.navGrid;
        let total = 0;
        for (let i = 0; i < wps.length - 1; i++) {
          const path = nav.findPath(wps[i][0], wps[i][1], wps[i + 1][0], wps[i + 1][1]);
          if (!path || path.length === 0) return -1;
          let px = wps[i][0], pz = wps[i][1];
          for (const wp of path) {
            total += Math.hypot(wp.x - px, wp.z - pz);
            px = wp.x; pz = wp.z;
          }
        }
        return total;
      },
      activateRadio() {
        window.__x.teleport(-41, 3);
        g.debug.step(0.2);
        window.__x.press('KeyE');
        g.debug.step(0.1);
      },
      props() {
        const p = g.map.extractionProps;
        return {
          padLights: p.padLightMat.emissiveIntensity,
          ringVisible: p.ringMesh.visible,
          sweep: g.extraction.sweepT,
          radioLight: p.radioLightMat.emissiveIntensity,
          responseSent: g.extraction.responseSent,
        };
      },
    };
  });

  // ================= initial state =================
  console.log('\n--- initial state ---');
  const init = await page.evaluate(() => ({
    state: window.__x.state(),
    mode: window.__DEADZONE__.mode,
    enemies: window.__DEADZONE__.manager.enemies.length,
    marker: window.__DEADZONE__.extraction.marker,
    waveActive: window.__DEADZONE__.manager.waveActive,
  }));
  check('mode is extraction', init.mode === 'extraction');
  check('starts in REACH_BARRACKS', init.state === 'REACH_BARRACKS', init.state);
  check('approach guard spawned', init.enemies >= 1, `enemies=${init.enemies}`);
  check('marker at barracks', init.marker && Math.abs(init.marker.x + 41.5) < 0.1, JSON.stringify(init.marker));
  check('wave director disabled in extraction', init.waveActive === false);

  // ================= extraction prevented before radio =================
  console.log('\n--- radio gating ---');
  const gate = await page.evaluate(() => {
    window.__x.teleport(-14, 56); // straight to the helipad without the radio
    window.__DEADZONE__.debug.step(7.0);
    return { state: window.__x.state(), timer: window.__x.timer() };
  });
  check('extraction prevented before radio activation', gate.state !== 'EXTRACTING' && gate.state !== 'SUCCESS' && gate.timer === 0,
    JSON.stringify(gate));

  // ================= route measurement =================
  console.log('\n--- route measurement (same speed) ---');
  const routes = await page.evaluate(() => {
    const A = [[-37, -2], [-34, 14], [-24, 34], [-14, 50], [-14, 56]];
    const B = [[-37, -2], [-48, 6], [-47, 18], [-45, 27], [-48, 36], [-30, 44], [-14, 50], [-14, 56]];
    const walkSpeed = 5.4;
    const la = window.__x.routeLength(A);
    const lb = window.__x.routeLength(B);
    return { la, lb, ta: la / walkSpeed, tb: lb / walkSpeed };
  });
  check('route A path found', routes.la > 0, `len=${routes.la}`);
  check('route B path found', routes.lb > 0, `len=${routes.lb}`);
  check('route A is shorter than route B', routes.la < routes.lb, `A=${routes.la.toFixed(1)}m B=${routes.lb.toFixed(1)}m`);
  console.log(`  route A: ${routes.la.toFixed(1)}m (${routes.ta.toFixed(1)}s at walk speed)`);
  console.log(`  route B: ${routes.lb.toFixed(1)}m (${routes.tb.toFixed(1)}s at walk speed)`);

  // ================= complete extraction through route A =================
  console.log('\n--- route A completion ---');
  const routeA = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.startRun('extraction');
    g.debug.god();
    window.__x.walkRoute([[-37, -2], [-34, 14], [-24, 34], [-14, 50]]);
    const beforeRadio = window.__x.state();
    window.__x.activateRadio();
    const afterRadio = window.__x.state();
    const props = window.__x.props();
    window.__x.walkRoute([[-14, 50], [-14, 56]]);
    const inRing = window.__x.state();
    g.debug.step(6.5);
    return {
      beforeRadio, afterRadio, props, inRing,
      final: window.__x.state(),
      victoryTimer: g.victoryTimer,
      score: g.score,
    };
  });
  check('route A: reaches barracks state before radio', routeA.beforeRadio === 'ACTIVATE_RADIO' || routeA.beforeRadio === 'REACH_BARRACKS',
    routeA.beforeRadio);
  check('route A: radio activation advances to REACH_EXTRACTION', routeA.afterRadio === 'REACH_EXTRACTION', routeA.afterRadio);
  check('route A: pad lights activated', routeA.props.padLights > 1, `padLights=${routeA.props.padLights}`);
  check('route A: extraction ring visible', routeA.props.ringVisible === true);
  check('route A: watchtower sweep started', routeA.props.sweep >= 0, `sweep=${routeA.props.sweep}`);
  check('route A: enemy response sent once', routeA.props.responseSent === true);
  check('route A: entering ring starts EXTRACTING', routeA.inRing === 'EXTRACTING', routeA.inRing);
  check('route A: six accumulated seconds complete extraction', routeA.final === 'SUCCESS', routeA.final);
  check('route A: victory sequence scheduled', routeA.victoryTimer > 0, `timer=${routeA.victoryTimer}`);

  // ================= timer pause / preserve =================
  console.log('\n--- timer pause/preserve ---');
  const pause = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.startRun('extraction');
    g.debug.god();
    window.__x.activateRadio();
    window.__x.teleport(-14, 56);
    g.debug.step(2.0);                       // 2s inside
    const t1 = window.__x.timer();
    window.__x.teleport(-14, 40);            // leave the ring
    g.debug.step(5.0);                       // 5s outside
    const t2 = window.__x.timer();
    const stateOut = window.__x.state();
    window.__x.teleport(-14, 56);            // re-enter
    g.debug.step(0.1);
    const t3 = window.__x.timer();
    const remaining = 6 - t3;                // measured at re-entry
    g.debug.step(4.6);                       // finish the remaining time
    return { t1, t2, t3, remaining, stateOut, final: window.__x.state() };
  });
  check('timer: ~2s accumulated on first entry', Math.abs(pause.t1 - 2) < 0.3, `t1=${pause.t1}`);
  check('timer: preserved while outside (5s away)', Math.abs(pause.t2 - pause.t1) < 0.01, `t1=${pause.t1} t2=${pause.t2}`);
  check('timer: still EXTRACTING while outside', pause.stateOut === 'EXTRACTING', pause.stateOut);
  check('timer: ~4 seconds remain on re-entry', Math.abs(pause.remaining - 4) < 0.6, `remaining=${pause.remaining}`);
  check('timer: extraction completes after remaining time', pause.final === 'SUCCESS', pause.final);

  // ================= route B completion =================
  console.log('\n--- route B completion ---');
  const routeB = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.startRun('extraction');
    g.debug.god();
    window.__x.walkRoute([[-37, -2], [-48, 6], [-47, 18], [-45, 27], [-48, 36], [-30, 44], [-14, 50]]);
    window.__x.activateRadio();
    window.__x.walkRoute([[-14, 50], [-14, 56]]);
    g.debug.step(6.5);
    return { final: window.__x.state() };
  });
  check('route B: extraction completes through the container route', routeB.final === 'SUCCESS', routeB.final);

  // ================= doorway accessibility (on foot) =================
  // Regression guard: the barracks east door and the interior partition door
  // must leave a gap wider than the player diameter (2 x 0.38m). An earlier
  // map layout put the east door exactly on the partition line, leaving only
  // 0.6m gaps — the radio was unreachable without teleporting.
  console.log('\n--- doorway accessibility ---');
  const doors = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    const R = 0.38; // player radius
    // Widest physical gap along a sample line. A sample is blocked when the
    // player center would be within R of a collider, so the free run plus
    // 2R gives the physical clear width between obstructions.
    function maxGap(fixed, from, to, axis) {
      let best = 0;
      let run = 0;
      for (let v = from; v <= to; v += 0.05) {
        const x = axis === 'z' ? fixed : v;
        const z = axis === 'z' ? v : fixed;
        let blocked = false;
        for (const c of g.physics.colliders) {
          if (c.max.y < 0.1 || c.min.y > 1.8) continue; // walking body band
          const dx = Math.max(c.min.x - x, 0, x - c.max.x);
          const dz = Math.max(c.min.z - z, 0, z - c.max.z);
          if (Math.hypot(dx, dz) < R) { blocked = true; break; }
        }
        if (blocked) { run = 0; continue; }
        run += 0.05;
        if (run > best) best = run;
      }
      return +(best + 2 * R).toFixed(2); // physical clear width
    }
    return {
      // east wall door at z=-4 (wall plane x=-37), sample across z
      eastDoor: maxGap(-37, -5.2, -2.8, 'z'),
      // interior partition door at x=-41 (wall plane z=-2), sample across x
      partitionDoor: maxGap(-2, -42.2, -39.8, 'x'),
    };
  });
  check('east door gap wider than player diameter', doors.eastDoor >= 0.8, `gap=${doors.eastDoor}m`);
  check('partition door gap wider than player diameter', doors.partitionDoor >= 0.8, `gap=${doors.partitionDoor}m`);

  // ================= restart after success =================
  console.log('\n--- restart after success ---');
  const restart1 = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.startRun('extraction');
    const props = window.__x.props();
    return {
      state: window.__x.state(),
      timer: window.__x.timer(),
      props,
      enemies: g.manager.enemies.length,
      gameState: g.state,
      coverClaims: g.manager.coverPoints.filter((c) => c.occupiedBy !== null).length,
    };
  });
  check('restart: state back to REACH_BARRACKS', restart1.state === 'REACH_BARRACKS', restart1.state);
  check('restart: timer reset', restart1.timer === 0);
  check('restart: ring hidden, pad lights off', restart1.props.ringVisible === false && restart1.props.padLights < 0.1,
    JSON.stringify(restart1.props));
  check('restart: response flag reset', restart1.props.responseSent === false);
  check('restart: cover claims cleared', restart1.coverClaims === 0, `claims=${restart1.coverClaims}`);
  check('restart: game state playing', restart1.gameState === 'playing');

  // ================= restart after player death =================
  console.log('\n--- restart after death ---');
  const death = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.startRun('extraction');
    g.debug.god();
    window.__x.activateRadio();
    g.debug.ungod();
    g.debug.hurtPlayer(999);
    g.debug.step(2.5); // death sequence -> death screen
    const failedState = window.__x.state();
    const gameState = g.state;
    // restart via the death-screen restart path
    g.startRun('extraction');
    return {
      failedState, gameState,
      afterState: window.__x.state(),
      afterTimer: window.__x.timer(),
      afterGameState: g.state,
    };
  });
  check('death: extraction state FAILED', death.failedState === 'FAILED', death.failedState);
  check('death: death screen shown', death.gameState === 'dead', death.gameState);
  check('death: restart restores REACH_BARRACKS', death.afterState === 'REACH_BARRACKS', death.afterState);
  check('death: restart resets timer and game state', death.afterTimer === 0 && death.afterGameState === 'playing',
    JSON.stringify(death));

  // ================= cover exclusivity + movement =================
  console.log('\n--- enemy cover behavior ---');
  const cover = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.startRun('waves');
    g.debug.god();
    g.manager.clearEnemies();
    g.manager.enabled = false; // freeze wave spawns; drive enemies manually
    // two enemies next to the same cover point
    const id1 = g.debug.spawnEnemy(-4, 22, 'grunt');
    const id2 = g.debug.spawnEnemy(-3, 22.5, 'grunt');
    const e1 = g.manager.enemies.find((e) => e.id === id1);
    const e2 = g.manager.enemies.find((e) => e.id === id2);
    const c1 = g.manager.claimCover(e1, 10);
    const c2 = g.manager.claimCover(e2, 10);
    const exclusive = !c1 || !c2 || c1 !== c2;
    const occupied = g.manager.coverPoints.filter((c) => c.occupiedBy !== null).length;
    // death releases the claim
    e1.spawnProtect = 0;
    e1.takeDamage(9999, 'body', e1.position, null);
    const releasedAfterDeath = !c1 || c1.occupiedBy === null;
    // enemy claims cover after a burst ends and moves between positions
    g.manager.enabled = true;
    g.manager.clearEnemies();
    g.manager.coverRelocateChance = 1; // deterministic relocation for the test
    g.debug.teleport(0, 30, 0);
    const id3 = g.debug.spawnEnemy(0, 22, 'grunt');
    const e3 = g.manager.enemies.find((e) => e.id === id3);
    e3.spawnProtect = 0;
    e3._setState('attack');
    e3.canSeePlayer = true;
    e3.aimTime = 1;
    e3.yaw = 0; e3.aimYaw = 0; // face the player (+z)
    const pos0 = { x: e3.position.x, z: e3.position.z };
    g.debug.step(1.2); // first burst fires, then relocation triggers
    const claimed = !!e3.coverPoint;
    g.debug.step(2.5);
    const moved = Math.hypot(e3.position.x - pos0.x, e3.position.z - pos0.z);
    return { exclusive, occupied, releasedAfterDeath, claimed, moved, hasCover: !!e3.coverPoint };
  });
  check('cover: simultaneous claims are exclusive', cover.exclusive === true);
  check('cover: claims registered on the manager', cover.occupied >= 1, `occupied=${cover.occupied}`);
  check('cover: death releases the claim', cover.releasedAfterDeath === true);
  check('cover: enemy claims cover after a burst', cover.claimed === true);
  check('cover: enemy moves between positions', cover.moved > 0.8, `moved=${cover.moved.toFixed(2)}m`);

  // ================= existing modes remain functional =================
  console.log('\n--- existing modes ---');
  const modes = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.startRun('waves');
    const waves = { mode: g.mode, state: g.state, waveActive: g.manager.waveActive };
    g.debug.step(1.0);
    g.startRun('operation');
    const operation = { mode: g.mode, active: g.operation.active, state: g.state };
    g.startRun('extraction');
    const extraction = { mode: g.mode, state: window.__x.state() };
    return { waves, operation, extraction };
  });
  check('waves mode still starts', modes.waves.mode === 'waves' && modes.waves.state === 'playing' && modes.waves.waveActive);
  check('operation mode still starts', modes.operation.mode === 'operation' && modes.operation.active === true);
  check('extraction mode still starts after switching', modes.extraction.mode === 'extraction' && modes.extraction.state === 'REACH_BARRACKS');

  const real = errors.filter((e) => !e.includes('AudioContext') && !e.includes('pointer lock') && !e.includes('PointerLock'));
  check('no runtime errors during extraction tests', real.length === 0, real.join(' | '));
} catch (e) {
  failures++;
  console.error('extraction test failed:', e.message);
} finally {
  if (browser) await browser.close();
  server.kill('SIGTERM');
}

console.log(failures === 0 ? '\nALL EXTRACTION TESTS PASSED' : `\n${failures} EXTRACTION TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
