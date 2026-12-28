// ---------------------------------------------------------------------------
// perf.mjs — repeatable performance comparison.
// Fixed random seed. Fixed camera route. One warm-up run, then N measured
// runs. Measures frame intervals, draw calls, triangles, geometries,
// textures, active enemies and active particles. Saves reference screenshots.
// Usage:
//   node scripts/perf.mjs --label=baseline --out=docs/perf-baseline.json --shots=out/stage1
//   node scripts/perf.mjs --software   (SwiftShader fallback)
// ---------------------------------------------------------------------------

import { chromium } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4198;
const BASE = `http://localhost:${PORT}`;

const args = process.argv.slice(2);
const opt = (name, def) => {
  const a = args.find((x) => x.startsWith(`--${name}=`));
  return a ? a.split('=').slice(1).join('=') : def;
};
const LABEL = opt('label', 'baseline');
const OUT = opt('out', 'docs/perf-baseline.json');
const SHOTS = opt('shots', '');
const RUNS = parseInt(opt('runs', '3'), 10);
const SEED = parseInt(opt('seed', '1337'), 10);
const WIDTH = parseInt(opt('width', '1280'), 10);
const HEIGHT = parseInt(opt('height', '720'), 10);
const QUALITY = opt('quality', 'high');
const SOFTWARE = args.includes('--software');

// Fixed camera route. Same waypoints for every comparison.
// yaw convention: forward = (-sin yaw, -cos yaw).
const ROUTE = [
  { name: 'truck-yard', x: 22, z: 22, yaw: 0, pitch: -0.05 },
  { name: 'watchtower', x: -25, z: -18, yaw: 0, pitch: 0.15 },
  { name: 'red-barracks', x: -30, z: -2, yaw: Math.PI / 2, pitch: 0.02 },
  { name: 'container-area', x: 17, z: -12, yaw: 0, pitch: 0.0 },
  { name: 'landing-pad', x: -14, z: 48, yaw: Math.PI, pitch: -0.03 },
  { name: 'storage-tanks', x: -43, z: 38, yaw: 2.48, pitch: 0.05 },
  { name: 'perimeter-wall', x: 0, z: 58, yaw: Math.PI, pitch: 0.06 },
  { name: 'hq-rooftop', x: 4, z: 8, yaw: 0, pitch: -0.1 },
  { name: 'central-yard', x: 0, z: 24, yaw: 0, pitch: 0.0 },
];

// Fixed enemy load for every run (deterministic with the seed).
const ENEMY_LOAD = [
  [10, 10, 'grunt'], [-10, 5, 'grunt'], [20, -5, 'rusher'],
  [-20, 20, 'grunt'], [5, -15, 'marksman'], [-30, 10, 'heavy'],
];

const SETTLE_FRAMES = 5;
const MEASURE_FRAMES = 20;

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
  browser = await chromium.launch({
    channel: 'chromium',
    headless: true,
    args: SOFTWARE
      ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox', '--no-sandbox']
      : [],
  });
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  // Fixed random seed for the whole session; window.__reseed resets the stream.
  await page.addInitScript((seed) => {
    const mulberry32 = (a) => () => {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    let rng = mulberry32(seed);
    Math.random = () => rng();
    window.__reseed = (s) => { rng = mulberry32(s); };
  }, SEED);

  const aoParam = SOFTWARE ? '&ao=0' : '';
  await page.goto(`${BASE}/?autostart=1&manual=1&quality=${QUALITY}${aoParam}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__DEADZONE__ && window.__DEADZONE__.state === 'playing', null, { timeout: 180000, polling: 250 });

  // Install the measurement harness inside the page.
  await page.evaluate(({ route, enemyLoad, settle, measure }) => {
    const g = window.__DEADZONE__;
    g.debug.god();
    g.renderer.info.autoReset = false;

    window.__perfReset = (seed) => {
      window.__reseed(seed);
      g.manager.clearEnemies();
      for (const [x, z, type] of enemyLoad) g.debug.spawnEnemy(x, z, type);
      g.player.health = g.player.maxHealth;
    };

    window.__perfRunRoute = () => {
      const results = [];
      for (const wp of route) {
        g.debug.teleport(wp.x, wp.z, wp.yaw);
        g.debug.look(wp.yaw, wp.pitch);
        for (let i = 0; i < settle; i++) g.debug.frame(1 / 60);
        const intervals = [];
        let calls = 0, tris = 0;
        for (let i = 0; i < measure; i++) {
          g.renderer.info.reset();
          const t0 = performance.now();
          g.debug.frame(1 / 60);
          const t1 = performance.now();
          intervals.push(t1 - t0);
          calls += g.renderer.info.render.calls;
          tris += g.renderer.info.render.triangles;
        }
        let particles = 0;
        for (const pool of [g.effects.sparks, g.effects.smoke, g.effects.blood, g.effects.glow]) {
          for (const p of pool.particles) if (p.active) particles++;
        }
        results.push({
          name: wp.name,
          intervals,
          avgCalls: calls / measure,
          avgTris: tris / measure,
          enemies: g.manager.aliveCount,
          particles,
        });
      }
      return results;
    };

    window.__perfMemory = () => ({
      geometries: g.renderer.info.memory.geometries,
      textures: g.renderer.info.memory.textures,
      colliders: g.physics.colliders.length,
      programs: g.renderer.info.programs?.length ?? -1,
    });
  }, { route: ROUTE, enemyLoad: ENEMY_LOAD, settle: SETTLE_FRAMES, measure: MEASURE_FRAMES });

  const stats = (arr) => {
    const s = [...arr].sort((a, b) => a - b);
    const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
    return {
      meanMs: +mean.toFixed(2),
      medianMs: +s[Math.floor(s.length / 2)].toFixed(2),
      p95Ms: +s[Math.min(s.length - 1, Math.floor(s.length * 0.95))].toFixed(2),
      avgFps: +(1000 / mean).toFixed(1),
    };
  };

  // One warm-up run (discarded), then RUNS measured runs.
  await page.evaluate((seed) => window.__perfReset(seed), SEED);
  await page.evaluate(() => window.__perfRunRoute());
  console.log('Warm-up run complete.');

  const runs = [];
  for (let r = 0; r < RUNS; r++) {
    await page.evaluate((seed) => window.__perfReset(seed), SEED);
    const routeResults = await page.evaluate(() => window.__perfRunRoute());
    const memory = await page.evaluate(() => window.__perfMemory());
    const allIntervals = routeResults.flatMap((w) => w.intervals);
    runs.push({
      run: r + 1,
      frame: stats(allIntervals),
      avgCalls: +(routeResults.reduce((a, w) => a + w.avgCalls, 0) / routeResults.length).toFixed(1),
      avgTris: Math.round(routeResults.reduce((a, w) => a + w.avgTris, 0) / routeResults.length),
      enemies: routeResults[0].enemies,
      particles: routeResults[0].particles,
      memory,
      waypoints: routeResults.map((w) => ({ name: w.name, ...stats(w.intervals), avgCalls: +w.avgCalls.toFixed(1) })),
    });
    console.log(`Run ${r + 1}: ${runs[runs.length - 1].frame.avgFps} fps, ` +
      `median ${runs[runs.length - 1].frame.medianMs} ms, p95 ${runs[runs.length - 1].frame.p95Ms} ms, ` +
      `${runs[runs.length - 1].avgCalls} calls, ${runs[runs.length - 1].avgTris} tris`);
  }

  // Reference screenshots at the required locations.
  if (SHOTS) {
    fs.mkdirSync(path.resolve(ROOT, SHOTS), { recursive: true });
    await page.evaluate((seed) => window.__perfReset(seed), SEED);
    for (const wp of ROUTE.slice(0, 7)) {
      await page.evaluate((w) => {
        const g = window.__DEADZONE__;
        g.debug.teleport(w.x, w.z, w.yaw);
        g.debug.look(w.yaw, w.pitch);
        for (let i = 0; i < 8; i++) g.debug.frame(1 / 60);
      }, wp);
      await page.screenshot({ path: path.resolve(ROOT, SHOTS, `ref-${wp.name}.png`), timeout: 180000 });
      console.log(`Saved ${SHOTS}/ref-${wp.name}.png`);
    }
  }

  const summary = {
    label: LABEL,
    seed: SEED,
    viewport: { width: WIDTH, height: HEIGHT },
    quality: QUALITY,
    renderer: SOFTWARE ? 'swiftshader' : 'gpu',
    method: 'manual frame stepping (debug.frame), renderer.info manual reset per frame',
    route: ROUTE.map((w) => w.name),
    enemyLoad: ENEMY_LOAD,
    runs,
    errors,
  };
  fs.mkdirSync(path.dirname(path.resolve(ROOT, OUT)), { recursive: true });
  fs.writeFileSync(path.resolve(ROOT, OUT), JSON.stringify(summary, null, 2));
  console.log(`\nSaved ${OUT}`);
  const real = errors.filter((e) => !e.includes('AudioContext') && !e.includes('pointer lock') && !e.includes('PointerLock'));
  if (real.length) console.log('ERRORS:\n' + real.join('\n'));
} catch (e) {
  console.error('perf failed:', e.message);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  server.kill('SIGTERM');
}
