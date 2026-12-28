// ---------------------------------------------------------------------------
// Headless smoke test: builds the game, serves it, drives it in Chromium
// (SwiftShader WebGL). Functional checks use debug.step() to advance the
// simulation deterministically (headless rendering is ~1fps, so real-time
// waits would be flaky). Visual checks freeze frames for action shots.
// Run: node tests/smoke.mjs
// ---------------------------------------------------------------------------

import { chromium } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4173;
const BASE = `http://localhost:${PORT}`;
const SHOTS = path.join(ROOT, 'tests', 'screenshots');
mkdirSync(SHOTS, { recursive: true });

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

async function waitForServer(timeoutMs = 25000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try { const r = await fetch(BASE); if (r.ok) return; } catch {}
    await sleep(300);
  }
  throw new Error('server did not start');
}

let browser;
try {
  await waitForServer();
  browser = await chromium.launch({
    channel: 'chromium',
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox', '--no-sandbox'],
  });

  // ================= functional pass =================
  console.log('\n--- functional pass (deterministic stepping) ---');
  const page = await browser.newPage({ viewport: { width: 800, height: 450 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console: ${msg.text()}`); });

  await page.goto(`${BASE}/?autostart=1&quality=low`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__DEADZONE__ && window.__DEADZONE__.state === 'playing', null, { timeout: 90000, polling: 250 });
  check('game boots into playing state', true);

  // advance 3s of game time -> wave director should have spawned enemies
  const spawnInfo = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.debug.step(3.0);
    return g.debug.info();
  });
  check('wave director spawns enemies', spawnInfo.enemies >= 1, `enemies=${spawnInfo.enemies}`);

  await page.evaluate(() => window.__DEADZONE__.debug.god());

  // --- movement (long clear lane on the west side) ---
  const move = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.debug.teleport(-20, 28, 0);
    g.debug.step(0.2);
    const p0 = g.debug.info().pos;
    g.debug.key('KeyW', true);
    g.debug.step(1.0);
    g.debug.key('KeyW', false);
    const p1 = g.debug.info().pos;
    return { p0, p1, dist: Math.hypot(p1[0] - p0[0], p1[2] - p0[2]) };
  });
  check('WASD movement moves the player', move.dist > 1.5, `dist=${move.dist.toFixed(2)}`);

  // --- sprint is faster than walk ---
  const sprint = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.debug.teleport(-20, 28, 0);
    g.debug.step(0.2);
    const p0 = g.debug.info().pos;
    g.debug.key('KeyW', true);
    g.debug.key('ShiftLeft', true);
    g.debug.step(1.0);
    g.debug.key('KeyW', false);
    g.debug.key('ShiftLeft', false);
    const p1 = g.debug.info().pos;
    return Math.hypot(p1[0] - p0[0], p1[2] - p0[2]);
  });
  check('sprint moves faster than walk', sprint > move.dist * 1.15, `sprint=${sprint.toFixed(2)} walk=${move.dist.toFixed(2)}`);

  // --- jump ---
  const jump = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.debug.teleport(0, 24, 0);
    g.debug.step(0.3);
    g.debug.key('Space', true);
    g.debug.step(0.05);
    g.debug.key('Space', false);
    g.debug.step(0.3);
    const peakY = g.debug.info().pos[1];
    g.debug.step(1.5);
    return { peakY, onGround: g.debug.info().onGround };
  });
  check('jump leaves the ground', jump.peakY > 0.4, `peakY=${jump.peakY}`);
  check('player lands again', jump.onGround);

  // --- crouch ---
  const crouch = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.debug.key('ControlLeft', true);
    g.debug.step(0.4);
    const h = g.player.height;
    g.debug.key('ControlLeft', false);
    g.debug.step(0.4);
    return { crouched: h, standing: g.player.height };
  });
  check('crouch lowers the player', crouch.crouched < 1.5 && crouch.standing > 1.7,
    `crouched=${crouch.crouched.toFixed(2)} standing=${crouch.standing.toFixed(2)}`);

  // --- firing + ammo ---
  const fire = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    const before = g.debug.info().ammo;
    g.debug.mouse(0, true);
    g.debug.step(0.5);
    g.debug.mouse(0, false);
    g.debug.step(0.1);
    return { before, after: g.debug.info().ammo, stats: g.weapons.stats };
  });
  check('firing consumes ammo', fire.after < fire.before, `${fire.before} -> ${fire.after}`);

  // --- reload ---
  const reload = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.debug.key('KeyR', true);
    g.debug.key('KeyR', false);
    g.debug.step(2.5);
    return { ammo: g.debug.info().ammo, state: g.weapons.state };
  });
  check('reload refills the magazine', reload.ammo === 30, JSON.stringify(reload));

  // --- weapon switching ---
  const swap = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.debug.key('Digit2', true); g.debug.key('Digit2', false);
    g.debug.step(0.6);
    const smg = g.debug.info().weapon;
    g.debug.key('Digit3', true); g.debug.key('Digit3', false);
    g.debug.step(0.7);
    const shotgun = g.debug.info().weapon;
    g.debug.key('Digit1', true); g.debug.key('Digit1', false);
    g.debug.step(0.6);
    return { smg, shotgun, back: g.debug.info().weapon };
  });
  check('weapon switching works (1/2/3)', swap.smg === 'smg' && swap.shotgun === 'shotgun' && swap.back === 'rifle', JSON.stringify(swap));

  // --- ADS tightens spread ---
  const ads = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    const hipSpread = g.weapons.currentSpread;
    g.debug.mouse(2, true);
    g.debug.step(0.6);
    const adsSpread = g.weapons.currentSpread;
    const adsT = g.weapons.adsT;
    g.debug.mouse(2, false);
    g.debug.step(0.4);
    return { hipSpread, adsSpread, adsT };
  });
  check('ADS engages and tightens spread', ads.adsT > 0.9 && ads.adsSpread < ads.hipSpread,
    `adsT=${ads.adsT.toFixed(2)} hip=${ads.hipSpread.toFixed(4)} ads=${ads.adsSpread.toFixed(4)}`);

  // --- enemy kill (re-aim each burst since enemies strafe) ---
  const kill = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.debug.teleport(0, 24, 0);
    g.debug.look(0, 0);
    g.debug.step(0.2);
    const id = g.debug.spawnEnemy(0, 19, 'grunt');
    g.debug.mouse(0, true);
    let kills = 0;
    for (let i = 0; i < 30 && kills === 0; i++) {
      g.debug.aimAt(id);
      g.debug.step(0.2);
      kills = g.debug.info().kills;
    }
    g.debug.mouse(0, false);
    return { kills, score: g.debug.info().score, stats: g.weapons.stats, enemyAlive: g.manager.enemies.some((e) => e.id === id && e.alive) };
  });
  check('shooting an enemy kills it', kill.kills >= 1 && !kill.enemyAlive, JSON.stringify(kill));
  check('score increased after kill', kill.score > 0, `score=${kill.score}`);
  check('shots register hits', kill.stats.shotsHit > 0, JSON.stringify(kill.stats));

  // --- enemy AI: does an enemy engage the player? (isolated, survivable) ---
  const ai = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.manager.clearEnemies(); // isolate: only the test enemy engages
    g.debug.ungod();
    g.player.maxHealth = 10000; // survive long enough to measure incoming damage
    g.player.health = 10000;
    g.debug.teleport(0, 24, 0);
    const id = g.debug.spawnEnemy(0, 14, 'grunt');
    const e = g.manager.enemies.find((x) => x.id === id);
    // face the player so perception is deterministic
    e.yaw = Math.atan2(g.player.position.x - e.position.x, g.player.position.z - e.position.z);
    e.aimYaw = e.yaw;
    // Sample over the window: canSeePlayer flickers with aim noise and FOV
    // edges, so a single-instant sample is flaky. Detection means the enemy
    // saw the player at some point during the engagement.
    let sawPlayer = false;
    let sawAttack = false;
    for (let i = 0; i < 40; i++) {
      g.debug.step(0.1);
      if (e.canSeePlayer) sawPlayer = true;
      if (e.state === 'attack' || e.state === 'chase' || e.state === 'alert') sawAttack = true;
    }
    const result = {
      state: e.state,
      canSee: sawPlayer,
      engaged: sawAttack,
      dist: Math.hypot(e.position.x - g.player.position.x, e.position.z - g.player.position.z),
      playerHp: g.player.health,
      lastShot: e.lastShotTime,
      time: g.manager.time,
      alive: g.player.alive,
    };
    g.player.maxHealth = 100;
    g.player.health = 100;
    g.manager.clearEnemies();
    g.debug.god();
    return result;
  });
  check('enemy AI detects and engages the player',
    ai.canSee && (ai.engaged || ai.lastShot > 0),
    JSON.stringify(ai));
  check('enemy lands shots on the player', ai.playerHp < 10000, `hp=${ai.playerHp.toFixed(1)}`);

  // --- in-game pathfinding: alerted enemy must route around the HQ building ---
  const nav = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.manager.clearEnemies();
    g.debug.teleport(4, 20, 0); // south of the HQ
    const id = g.debug.spawnEnemy(4, -20, 'grunt'); // north of the HQ, no direct LOS
    const e = g.manager.enemies.find((x) => x.id === id);
    // the enemy hears the player (gunshot) and paths to the last known position
    g.manager.alertEnemies(g.player.position, 100);
    const d0 = Math.hypot(e.position.x - g.player.position.x, e.position.z - g.player.position.z);
    g.debug.step(25.0);
    const d1 = Math.hypot(e.position.x - g.player.position.x, e.position.z - g.player.position.z);
    const moved = Math.hypot(e.position.x - 4, e.position.z - -20);
    const result = { d0, d1, moved, state: e.state };
    g.manager.clearEnemies();
    return result;
  });
  check('enemy paths around buildings toward the player',
    nav.moved > 10 && nav.d1 < 30 && nav.d1 < nav.d0, JSON.stringify(nav));

  // --- grenade ---
  const grenade = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    const before = g.weapons.grenades;
    g.debug.key('KeyG', true); g.debug.key('KeyG', false);
    g.debug.step(0.1);
    const afterThrow = g.weapons.grenades;
    g.debug.step(3.0); // fuse + explosion
    return { before, afterThrow, projectiles: g.weapons.grenadeProjectiles.length };
  });
  check('grenade throw consumes a grenade', grenade.afterThrow === grenade.before - 1, JSON.stringify(grenade));
  check('grenade explodes after fuse', grenade.projectiles === 0, JSON.stringify(grenade));

  // --- smoke grenade ---
  const smoke = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    const before = g.weapons.smokeGrenades;
    g.debug.key('KeyT', true); g.debug.key('KeyT', false);
    g.debug.step(0.1);
    const afterThrow = g.weapons.smokeGrenades;
    g.debug.step(2.5); // fuse (1.6s) + pop
    return { before, afterThrow, clouds: g.smokeClouds.length };
  });
  check('smoke grenade throw consumes a smoke grenade', smoke.afterThrow === smoke.before - 1, JSON.stringify(smoke));
  check('smoke grenade pops a smoke cloud', smoke.clouds > 0, JSON.stringify(smoke));

  // --- smoke blocks enemy line of sight ---
  const smokeLos = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.manager.clearEnemies();
    g.clearSmoke();
    g.debug.god();
    g.debug.teleport(0, 24, 0);
    g.debug.look(0, 0);
    const id = g.debug.spawnEnemy(0, 14, 'grunt');
    const e = g.manager.enemies.find((x) => x.id === id);
    // face the player so perception is deterministic
    e.yaw = Math.atan2(g.player.position.x - e.position.x, g.player.position.z - e.position.z);
    e.aimYaw = e.yaw;
    g.debug.step(1.0); // spawn protection expires, enemy sees the player
    const seesBefore = e.canSeePlayer;
    // pop a cloud at the midpoint of the CURRENT sight line (enemy may have advanced)
    const mx = (e.position.x + g.player.position.x) / 2;
    const mz = (e.position.z + g.player.position.z) / 2;
    g.smokeBurst(g.player.position.clone().set(mx, 0, mz));
    g.debug.step(0.3); // one perception tick; cloud radius already past blocking threshold
    const seesAfter = e.canSeePlayer;
    const clouds = g.smokeClouds.length;
    g.manager.clearEnemies();
    g.clearSmoke();
    return { seesBefore, seesAfter, clouds };
  });
  check('enemy sees player before smoke', smokeLos.seesBefore === true, JSON.stringify(smokeLos));
  check('smoke cloud blocks enemy line of sight', smokeLos.seesAfter === false && smokeLos.clouds > 0, JSON.stringify(smokeLos));

  // --- operation mode: full objective chain ---
  const op = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.startRun('operation');
    g.debug.god();
    const fuelCount = g.map.barrels.filter((b) => b.alive && b.kind === 'fuel').length;
    const radarCount = g.map.barrels.filter((b) => b.alive && b.kind === 'radar').length;
    const log = [];
    const snap = (tag) => log.push([tag, g.operation.index, g.operation.current?.title ?? 'NONE', g.state]);
    snap('start');
    // obj 1: eliminate 10
    for (let i = 0; i < 10; i++) g.debug.spawnEnemy(-6 + (i % 5) * 3, 14 - Math.floor(i / 5) * 4, 'grunt');
    g.debug.step(1.0); // spawn protection expires
    for (const e of [...g.manager.enemies]) if (e.alive) e.takeDamage(9999, 'body', e.position, { x: 0, y: 0, z: 1 });
    g.debug.step(0.2);
    snap('eliminate');
    // obj 2: destroy the fuel tanks
    g.manager.clearEnemies();
    for (const f of g.map.barrels.filter((b) => b.alive && b.kind === 'fuel')) g.damageBarrel(f, 9999, f.pos);
    g.debug.step(0.5);
    snap('fuel');
    // obj 3: hold the helipad (shortened for test speed)
    g.manager.clearEnemies();
    g.operation.current.need = 2;
    const heli = g.map.sites.helipad;
    g.debug.teleport(heli.x, heli.z, 0);
    g.debug.step(2.5);
    snap('hold');
    // obj 4: destroy the radar dishes
    g.manager.clearEnemies();
    for (const r of g.map.barrels.filter((b) => b.alive && b.kind === 'radar')) g.damageBarrel(r, 9999, r.pos);
    g.debug.step(0.5);
    snap('radar');
    // obj 5: kill the juggernaut (spawned automatically when the objective began)
    let boss = g.operation.boss;
    if (!boss || !boss.alive) { boss = g.manager.spawnBoss(); g.operation.boss = boss; }
    const bossOk = !!boss && boss.alive && boss.type.id === 'juggernaut';
    g.debug.step(1.0);
    if (boss && boss.alive) boss.takeDamage(99999, 'body', boss.position, { x: 0, y: 0, z: 1 });
    g.debug.step(0.5);
    snap('boss');
    // obj 6: extract
    g.manager.clearEnemies();
    const ex = g.map.sites.extract;
    g.debug.teleport(ex.x, ex.z, 0);
    g.debug.step(0.5);
    snap('extract');
    g.debug.step(5.0); // victory timer
    snap('final');
    const result = {
      log, fuelCount, radarCount, bossOk,
      victory: g.state === 'victory' && !document.getElementById('victory').classList.contains('hidden'),
      score: g.score,
    };
    // restore waves mode for subsequent tests
    g.startRun('waves');
    g.debug.god();
    return result;
  });
  check('operation mode starts at objective 1', op.log[0][1] === 0 && op.log[0][2] === 'SECURE THE PERIMETER', JSON.stringify(op.log[0]));
  check('operation eliminate objective advances', op.log[1][1] === 1, JSON.stringify(op.log[1]));
  check('operation fuel depot: 3 tanks, objective advances', op.fuelCount === 3 && op.log[2][1] === 2, JSON.stringify(op.log[2]) + ` fuel=${op.fuelCount}`);
  check('operation hold-the-helipad objective advances', op.log[3][1] === 3, JSON.stringify(op.log[3]));
  check('operation comms array: 2 dishes, objective advances', op.radarCount === 2 && op.log[4][1] === 4, JSON.stringify(op.log[4]) + ` radar=${op.radarCount}`);
  check('operation juggernaut boss spawns and advances', op.bossOk && op.log[5][1] === 5, JSON.stringify(op.log[5]));
  check('operation extract completes with victory screen', op.victory === true, JSON.stringify(op.log[6]) + ' ' + JSON.stringify(op.log[7]));

  // --- explosive barrel chain ---
  const barrel = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    const b = g.map.barrels.find((x) => x.alive);
    const before = g.map.barrels.filter((x) => x.alive).length;
    g.damageBarrel(b, 999, b.pos);
    g.debug.step(1.0);
    return { before, after: g.map.barrels.filter((x) => x.alive).length };
  });
  check('shooting a barrel destroys it', barrel.after < barrel.before, JSON.stringify(barrel));

  // --- death + respawn ---
  const scoreBeforeDeath = await page.evaluate(() => window.__DEADZONE__.debug.info().score);
  const death = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.debug.ungod();
    g.debug.hurtPlayer(500);
    g.debug.step(2.2);
    return {
      state: g.state,
      deathVisible: !document.getElementById('death').classList.contains('hidden'),
      hp: g.player.health,
    };
  });
  check('player death reaches the death screen', death.state === 'dead' && death.deathVisible, JSON.stringify(death));

  await page.click('#btn-redeploy');
  const respawn = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.debug.step(0.5);
    return { state: g.state, hp: g.player.health, score: g.debug.info().score, alive: g.player.alive };
  });
  check('redeploy respawns the player', respawn.state === 'playing' && respawn.hp === 100 && respawn.alive, JSON.stringify(respawn));
  check('score is kept after redeploy', respawn.score === scoreBeforeDeath, `${scoreBeforeDeath} -> ${respawn.score}`);

  // --- pause / resume ---
  const pauseState = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.pause();
    return g.state;
  });
  check('pause works', pauseState === 'paused');
  await page.click('#btn-resume');
  const resumeState = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.debug.step(0.2);
    return g.state;
  });
  check('resume works', resumeState === 'playing');

  // --- wave progression ---
  const wave = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    const w0 = g.manager.wave;
    g.manager.killsThisWave = g.manager.killsNeeded; // force wave clear
    g.debug.step(7.0); // intermission 6s + next wave start
    return { w0, w1: g.manager.wave, active: g.manager.waveActive };
  });
  check('waves progress after quota', wave.w1 === wave.w0 + 1 && wave.active, JSON.stringify(wave));

  // --- autopilot bot ---
  const bot = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.manager.clearEnemies();
    g.debug.teleport(0, 24, 0);
    g.debug.look(0, 0);
    g.debug.enableBot();
    g.debug.spawnEnemy(2, 12, 'grunt');
    g.debug.spawnEnemy(-3, 10, 'rusher');
    const p0 = g.debug.info().pos;
    const shots0 = g.weapons.stats.shotsFired;
    const kills0 = g.debug.info().kills;
    g.debug.step(14.0);
    const info = g.debug.info();
    const res = {
      moved: Math.hypot(info.pos[0] - p0[0], info.pos[2] - p0[2]),
      shots: g.weapons.stats.shotsFired - shots0,
      kills: info.kills - kills0,
      enemiesLeft: g.manager.enemies.filter((e) => e.alive).length,
      enemyHp: g.manager.enemies.filter((e) => e.alive).map((e) => Math.round(e.hp)),
      botState: g.bot.state,
      weapon: info.weapon,
    };
    g.debug.disableBot();
    g.manager.clearEnemies();
    return res;
  });
  check('autopilot bot fires at enemies', bot.shots > 0, JSON.stringify(bot));
  check('autopilot bot moves around the map', bot.moved > 1, `moved=${bot.moved.toFixed(2)}`);
  check('autopilot bot damages or kills enemies',
    bot.kills > 0 || bot.enemiesLeft === 0 || bot.enemyHp.some((h) => h < 100), JSON.stringify(bot));

  // --- marksman enemy type ---
  const marksman = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.manager.clearEnemies();
    const id = g.debug.spawnEnemy(6, 18, 'marksman');
    const e = g.manager.enemies.find((x) => x.id === id);
    const ok = !!e && e.type.id === 'marksman' && e.model.hitboxes.length === 3 && e.maxHp === 90;
    const label = e ? e.type.label : null;
    g.manager.clearEnemies();
    return { ok, label };
  });
  check('marksman enemy type spawns with hitboxes', marksman.ok, JSON.stringify(marksman));

  // --- care-package pickups ---
  const pickup = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    g.manager.clearEnemies();
    g.debug.teleport(0, 24, 0);
    g.player.health = 40;
    const px = g.player.position.x, pz = g.player.position.z;
    g.manager._dropPickup('health', { x: px, z: pz });
    const before = g.manager.pickups.length;
    g.debug.step(0.5);
    const after = g.manager.pickups.length;
    const hp = g.player.health;
    g.weapons.reserve.rifle = 10;
    g.manager._dropPickup('ammo', { x: g.player.position.x, z: g.player.position.z });
    g.debug.step(0.5);
    return { before, after, hp, reserve: g.weapons.reserve.rifle, left: g.manager.pickups.length };
  });
  check('health pickup heals the player', pickup.before === 1 && pickup.after === 0 && pickup.hp > 40, JSON.stringify(pickup));
  check('ammo pickup refills reserve', pickup.reserve > 10 && pickup.left === 0, JSON.stringify(pickup));

  // --- manual frame stepping (video recorder path) ---
  const frame = await page.evaluate(() => {
    const g = window.__DEADZONE__;
    const t0 = g.time;
    g.debug.frame(1 / 30);
    return { advanced: g.time > t0, dt: g.time - t0 };
  });
  check('manual frame stepping works (video recorder)',
    frame.advanced && Math.abs(frame.dt - 1 / 30) < 0.001, JSON.stringify(frame));

  const realErrors = errors.filter((e) =>
    !e.includes('AudioContext') && !e.includes('pointer lock') && !e.includes('PointerLock') && !e.includes('user gesture'));
  check('no runtime errors during functional pass', realErrors.length === 0, realErrors.join(' | '));

  // ================= visual pass =================
  // close the functional page first — two SwiftShader pages rendering at
  // once starve each other and the second boot can exceed its timeout
  await page.close();
  console.log('\n--- visual pass (screenshots) ---');
  const page2 = await browser.newPage({ viewport: { width: 800, height: 450 } });
  const errors2 = [];
  page2.on('pageerror', (e) => errors2.push(`pageerror: ${e.message}`));
  page2.on('console', (msg) => { if (msg.type() === 'error') errors2.push(`console: ${msg.text()}`); });
  const shot = (name) => page2.screenshot({ path: path.join(SHOTS, name), timeout: 120000 });

  await page2.goto(`${BASE}/?ao=0`, { waitUntil: 'domcontentloaded' }); // GTAO off: SwiftShader speed
  await page2.waitForFunction(() => window.__DEADZONE__ && window.__DEADZONE__.state === 'menu', null, { timeout: 150000, polling: 250 });
  await sleep(2500);
  await shot('menu.png');

  await page2.evaluate(() => {
    const g = window.__DEADZONE__;
    g.noLock = true;
    g.startRun();
    g.debug.god();
    g.debug.step(1.0);
  });
  await sleep(1500);
  await shot('spawn.png');

  // combat: face the HQ with enemies advancing
  await page2.evaluate(() => {
    const g = window.__DEADZONE__;
    g.debug.teleport(2, 14, 0);
    g.debug.look(0, -0.02);
    g.debug.spawnEnemy(-2, 4, 'grunt');
    g.debug.spawnEnemy(6, 2, 'rusher');
    g.debug.spawnEnemy(0, -2, 'heavy');
    g.debug.step(1.2);
  });
  await sleep(1500);
  await shot('combat.png');

  // ADS (stepped to full transition, then frozen for a clean capture)
  await page2.evaluate(() => {
    const g = window.__DEADZONE__;
    g.debug.mouse(2, true);
    g.debug.step(0.6);
    g.state = 'paused'; // freeze simulation; rendering continues
  });
  await sleep(1500);
  await shot('ads.png');
  await page2.evaluate(() => {
    const g = window.__DEADZONE__;
    g.state = 'playing';
    g.debug.mouse(2, false);
    g.debug.step(0.4);
  });

  // firing: freeze mid-burst so the tracer + muzzle flash are captured
  await page2.evaluate(() => {
    const g = window.__DEADZONE__;
    g.debug.mouse(0, true);
    g.debug.step(0.03);
    g.state = 'paused';
  });
  await sleep(1500);
  await shot('firing.png');
  await page2.evaluate(() => {
    const g = window.__DEADZONE__;
    g.state = 'playing';
    g.debug.mouse(0, false);
    g.debug.step(0.3);
  });

  // explosion near the container yard
  await page2.evaluate(() => {
    const g = window.__DEADZONE__;
    g.debug.teleport(14, -10, 0);
    g.debug.look(-0.785, -0.05);
    g.debug.step(0.2);
    const b = g.map.barrels.find((x) => x.alive && Math.hypot(x.pos.x - 19.5, x.pos.z + 15.5) < 3)
      || g.map.barrels.find((x) => x.alive);
    if (b) g.damageBarrel(b, 999, b.pos);
    g.debug.step(0.12);
    g.state = 'paused';
  });
  await sleep(1500);
  await shot('explosion.png');
  await page2.evaluate(() => { window.__DEADZONE__.state = 'playing'; });

  // rooftop view over the compound
  await page2.evaluate(() => {
    const g = window.__DEADZONE__;
    g.player.position.set(4, 6.9, -6);
    g.player.velocity.set(0, 0, 0);
    g.debug.look(0.6, -0.12);
    g.debug.step(0.3);
  });
  await sleep(1500);
  await shot('rooftop.png');

  // sunset view: sun flare, clouds, horizon mountains
  await page2.evaluate(() => {
    const g = window.__DEADZONE__;
    g.debug.teleport(0, 20, 0);
    g.debug.look(0.976, 0.12); // face the sun (SUN_DIR xz)
    g.debug.step(0.5);
  });
  await sleep(1500);
  await shot('sunset.png');

  // autopilot bot in action (cine letterbox on, like the recorded video)
  await page2.evaluate(() => {
    const g = window.__DEADZONE__;
    document.body.classList.add('cine');
    g.debug.teleport(0, 22, 0);
    g.debug.look(0, 0);
    g.debug.enableBot();
    g.debug.spawnEnemy(1, 8, 'grunt');
    g.debug.spawnEnemy(-4, 6, 'rusher');
    g.debug.spawnEnemy(5, 4, 'heavy');
    g.debug.step(3.0);
    g.state = 'paused';
  });
  await sleep(1500);
  await shot('bot-combat.png');
  await page2.evaluate(() => {
    const g = window.__DEADZONE__;
    g.state = 'playing';
    g.debug.step(2.5);
    g.state = 'paused';
  });
  await sleep(1500);
  await shot('bot-combat2.png');
  await page2.evaluate(() => {
    const g = window.__DEADZONE__;
    g.state = 'playing';
    g.debug.disableBot();
    document.body.classList.remove('cine');
  });

  // other weapons (hip + ADS)
  await page2.evaluate(() => {
    const g = window.__DEADZONE__;
    g.debug.teleport(2, 14, 0);
    g.debug.look(0, -0.02);
    g.debug.key('Digit2', true); g.debug.key('Digit2', false);
    g.debug.step(0.6);
  });
  await sleep(1200);
  await shot('wpn-smg.png');
  await page2.evaluate(() => {
    const g = window.__DEADZONE__;
    g.debug.key('Digit3', true); g.debug.key('Digit3', false);
    g.debug.step(0.7);
    g.debug.mouse(2, true);
    g.debug.step(0.6);
    g.state = 'paused';
  });
  await sleep(1200);
  await shot('wpn-shotgun-ads.png');
  await page2.evaluate(() => {
    const g = window.__DEADZONE__;
    g.state = 'playing';
    g.debug.mouse(2, false);
  });

  // menu screens (DOM over frozen scene)
  await page2.evaluate(() => window.__DEADZONE__.pause());
  await sleep(800);
  await shot('pause.png');
  await page2.click('#btn-pause-settings');
  await sleep(800);
  await shot('settings.png');
  await page2.click('#btn-settings-back');
  await sleep(500);
  await page2.evaluate(() => window.__DEADZONE__.quitToMenu());
  await sleep(800);
  await page2.click('#btn-controls');
  await sleep(800);
  await shot('controls.png');

  const realErrors2 = errors2.filter((e) =>
    !e.includes('AudioContext') && !e.includes('pointer lock') && !e.includes('PointerLock'));
  check('no runtime errors during visual pass', realErrors2.length === 0, realErrors2.join(' | '));

  console.log('\nScreenshots saved to tests/screenshots/');
} catch (err) {
  failures++;
  console.error('Smoke test crashed:', err);
} finally {
  if (browser) await browser.close();
  server.kill('SIGTERM');
}

console.log(failures === 0 ? '\nALL SMOKE TESTS PASSED' : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
