// ---------------------------------------------------------------------------
// HUD + camera regression test (stage 2).
// Verifies at 1280x720, 1920x1080, 2560x1440, 1024x768 and mobile landscape:
// - all HUD elements stay inside the visible viewport (letterbox aware)
// - proportional margins of 16-24 px at 720p
// - the reticle stays at the viewport center
// - no HUD element overlaps another element
// - camera projection follows window resizing
// - device pixel ratio handling
// Run: node tests/hud.test.mjs
// ---------------------------------------------------------------------------

import { chromium } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4196;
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

const VIEWPORTS = [
  { name: '1280x720', width: 1280, height: 720 },
  { name: '1920x1080', width: 1920, height: 1080 },
  { name: '2560x1440', width: 2560, height: 1440 },
  { name: '1024x768', width: 1024, height: 768 },
  { name: 'mobile-landscape', width: 844, height: 390 },
];

// Runs inside the page. Returns layout measurements for the current viewport.
function measureLayout() {
  const g = window.__DEADZONE__;
  const W = window.innerWidth, H = window.innerHeight;
  const hud = document.getElementById('hud');
  const barH = parseFloat(getComputedStyle(hud, '::before').height) || 0;
  const ids = ['minimap-wrap', 'top-center', 'killfeed', 'health-wrap', 'ammo-wrap'];
  const rects = {};
  for (const id of ids) {
    const el = document.getElementById(id);
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    rects[id] = {
      left: r.left, top: r.top, right: r.right, bottom: r.bottom,
      width: r.width, height: r.height,
      visible: cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0,
    };
  }
  const ch = document.getElementById('crosshair').getBoundingClientRect();
  // probe the resolved --hud-margin length (getPropertyValue returns the token)
  const probe = document.createElement('div');
  probe.style.cssText = 'position:absolute;left:var(--hud-margin);top:0;width:0;height:0;pointer-events:none;';
  document.body.appendChild(probe);
  const margin = probe.getBoundingClientRect().left;
  probe.remove();
  return {
    W, H, barH, margin, rects,
    reticle: { x: ch.left + ch.width / 2, y: ch.top + ch.height / 2 },
    cameraAspect: g.camera.aspect,
    viewAspect: g.weapons.viewCamera.aspect,
    pixelRatio: g.renderer.getPixelRatio(),
    canvasCssW: g.renderer.domElement.clientWidth,
    canvasCssH: g.renderer.domElement.clientHeight,
    drawW: g.renderer.domElement.width,
    drawH: g.renderer.domElement.height,
    cine: document.body.classList.contains('cine'),
  };
}

let browser;
try {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(BASE); if (r.ok) break; } catch {}
    await sleep(300);
  }
  browser = await chromium.launch({
    channel: 'chromium',
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox', '--no-sandbox'],
  });

  console.log('\n--- cinematic mode (letterbox) layout ---');
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  await page.goto(`${BASE}/?autostart=1&cine=1&quality=low&ao=0`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__DEADZONE__ && window.__DEADZONE__.state === 'playing', null, { timeout: 120000, polling: 250 });

  for (const vp of VIEWPORTS) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    // wait until the game has applied the resize (software frames can block
    // the main thread for seconds at large viewports)
    await page.waitForFunction(() => {
      const g = window.__DEADZONE__;
      return g.renderer.domElement.clientWidth === window.innerWidth &&
        Math.abs(g.camera.aspect - window.innerWidth / window.innerHeight) < 0.01;
    }, null, { timeout: 60000, polling: 250 });
    const m = await page.evaluate(measureLayout);
    const tag = vp.name;

    // visible viewport bounds (letterbox aware)
    const visTop = m.barH, visBottom = m.H - m.barH;
    check(`${tag}: letterbox bar detected`, m.cine && m.barH > 0, `barH=${m.barH}`);

    for (const [id, r] of Object.entries(m.rects)) {
      if (!r.visible) continue;
      check(`${tag}: #${id} inside visible viewport`,
        r.top >= visTop - 1 && r.bottom <= visBottom + 1 && r.left >= -1 && r.right <= m.W + 1,
        `rect=${JSON.stringify(r)} vis=[${visTop},${visBottom}]`);
      check(`${tag}: #${id} clears letterbox by >=15px`,
        r.top >= visTop + 15 - 1 && r.bottom <= visBottom - 15 + 1,
        `top=${r.top.toFixed(1)} bottom=${r.bottom.toFixed(1)}`);
    }

    // reticle at viewport center
    check(`${tag}: reticle centered`,
      Math.abs(m.reticle.x - m.W / 2) <= 1 && Math.abs(m.reticle.y - m.H / 2) <= 1,
      `reticle=${JSON.stringify(m.reticle)} center=${m.W / 2},${m.H / 2}`);

    // pairwise overlap among persistent elements
    const entries = Object.entries(m.rects).filter(([, r]) => r.visible);
    for (let i = 0; i < entries.length; i++) {
      for (let j = i + 1; j < entries.length; j++) {
        const [ia, a] = entries[i];
        const [ib, b] = entries[j];
        const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        check(`${tag}: #${ia} vs #${ib} no overlap`, !(ox > 1 && oy > 1), `ox=${ox.toFixed(1)} oy=${oy.toFixed(1)}`);
      }
    }

    // camera projection follows the resize
    check(`${tag}: camera aspect matches viewport`,
      Math.abs(m.cameraAspect - m.W / m.H) < 0.01, `aspect=${m.cameraAspect} expected=${m.W / m.H}`);
    check(`${tag}: viewmodel camera aspect matches`,
      Math.abs(m.viewAspect - m.W / m.H) < 0.01, `aspect=${m.viewAspect}`);
    check(`${tag}: canvas css size matches viewport`,
      m.canvasCssW === m.W && m.canvasCssH === m.H, `${m.canvasCssW}x${m.canvasCssH}`);

    // proportional margin at 720p must be 16-24 px
    if (vp.name === '1280x720') {
      check('1280x720: hud margin within 16-24px', m.margin >= 16 && m.margin <= 24, `margin=${m.margin}`);
    }
  }

  // --- non-cinematic mode: margins from the window edges ---
  console.log('\n--- normal mode layout (1280x720) ---');
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate(() => document.body.classList.remove('cine'));
  await page.waitForFunction(() => {
    const g = window.__DEADZONE__;
    return g.renderer.domElement.clientWidth === window.innerWidth;
  }, null, { timeout: 60000, polling: 250 });
  await sleep(300);
  const m2 = await page.evaluate(measureLayout);
  check('normal: no letterbox bar', m2.barH === 0, `barH=${m2.barH}`);
  for (const [id, r] of Object.entries(m2.rects)) {
    if (!r.visible) continue;
    const edge = Math.min(r.left, m2.W - r.right, r.top, m2.H - r.bottom);
    check(`normal: #${id} margin >= 15px from edges`, edge >= 15, `edge=${edge.toFixed(1)}`);
  }
  check('normal: reticle centered',
    Math.abs(m2.reticle.x - 640) <= 1 && Math.abs(m2.reticle.y - 360) <= 1);

  // --- device pixel ratio ---
  console.log('\n--- device pixel ratio ---');
  const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 });
  const page2 = await ctx2.newPage();
  await page2.goto(`${BASE}/?autostart=1&quality=medium&ao=0`, { waitUntil: 'domcontentloaded' });
  await page2.waitForFunction(() => window.__DEADZONE__ && window.__DEADZONE__.state === 'playing', null, { timeout: 120000, polling: 250 });
  const dpr = await page2.evaluate(measureLayout);
  check('dpr=2: pixel ratio capped at 1.25 (medium)', Math.abs(dpr.pixelRatio - 1.25) < 0.01, `pr=${dpr.pixelRatio}`);
  check('dpr=2: drawing buffer scales with pixel ratio',
    Math.abs(dpr.drawW - 1280 * 1.25) <= 2 && Math.abs(dpr.drawH - 720 * 1.25) <= 2,
    `draw=${dpr.drawW}x${dpr.drawH}`);
  check('dpr=2: reticle still centered in css pixels',
    Math.abs(dpr.reticle.x - 640) <= 1 && Math.abs(dpr.reticle.y - 360) <= 1);
  await ctx2.close();

  // --- fullscreen transition ---
  console.log('\n--- fullscreen transition ---');
  const fs = await page.evaluate(async () => {
    try {
      await document.documentElement.requestFullscreen();
      await new Promise((r) => setTimeout(r, 500));
      const g = window.__DEADZONE__;
      const ok = Math.abs(g.camera.aspect - window.innerWidth / window.innerHeight) < 0.01;
      const result = { supported: true, aspectOk: ok, w: window.innerWidth, h: window.innerHeight };
      await document.exitFullscreen();
      return result;
    } catch (e) {
      return { supported: false, reason: e.message };
    }
  });
  if (fs.supported) {
    check('fullscreen: camera aspect follows transition', fs.aspectOk, JSON.stringify(fs));
  } else {
    console.log(`  pending fullscreen: headless rejects requestFullscreen (${fs.reason})`);
  }

  const real = errors.filter((e) => !e.includes('AudioContext') && !e.includes('pointer lock') && !e.includes('PointerLock'));
  check('no runtime errors during hud tests', real.length === 0, real.join(' | '));
} catch (e) {
  failures++;
  console.error('hud test failed:', e.message);
} finally {
  if (browser) await browser.close();
  server.kill('SIGTERM');
}

console.log(failures === 0 ? '\nALL HUD TESTS PASSED' : `\n${failures} HUD TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
