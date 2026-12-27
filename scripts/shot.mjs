// ---------------------------------------------------------------------------
// shot.mjs — reusable visual-check tool: boots the built game in headless
// Chromium (SwiftShader), runs a JS scenario against the debug API, and
// saves a screenshot. Usage:
//   node scripts/shot.mjs out.png "g.debug.teleport(0,20,0); g.debug.step(1);" [--width=960] [--height=540] [--quality=medium] [--wait=1500] [--url=?autostart=1]
// The scenario runs with `g` = window.__DEADZONE__ in scope.
// ---------------------------------------------------------------------------

import { chromium } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4199;
const BASE = `http://localhost:${PORT}`;

const args = process.argv.slice(2);
const out = args[0] || 'out/shot.png';
const scenario = args[1] || '';
const opt = (name, def) => {
  const a = args.find((x) => x.startsWith(`--${name}=`));
  return a ? a.split('=').slice(1).join('=') : def;
};
const width = parseInt(opt('width', '960'), 10);
const height = parseInt(opt('height', '540'), 10);
const quality = opt('quality', 'medium');
const wait = parseInt(opt('wait', '1500'), 10);
const url = opt('url', '?autostart=1');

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
  const useGpu = args.includes('--gpu');
  browser = await chromium.launch({
    channel: 'chromium',
    headless: true,
    args: useGpu
      ? []
      : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-sandbox', '--no-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.goto(`${BASE}/${url}&quality=${quality}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__DEADZONE__ && ['playing', 'menu'].includes(window.__DEADZONE__.state), null, { timeout: 120000, polling: 250 });
  if (scenario) {
    await page.evaluate((code) => {
      const g = window.__DEADZONE__;
      // eslint-disable-next-line no-new-func
      new Function('g', code)(g);
    }, scenario);
  }
  await sleep(wait);
  await page.screenshot({ path: path.resolve(ROOT, out), timeout: 180000 });
  const real = errors.filter((e) => !e.includes('AudioContext') && !e.includes('pointer lock') && !e.includes('PointerLock') && !e.includes('user gesture'));
  if (real.length) console.log('ERRORS:\n' + real.join('\n'));
  console.log(`Saved ${out}`);
} catch (e) {
  console.error('shot failed:', e.message);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  server.kill('SIGTERM');
}
