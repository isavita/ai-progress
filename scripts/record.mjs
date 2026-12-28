// ---------------------------------------------------------------------------
// record.mjs — frame-stepped video recorder for DEADZONE.
//
// Drives the game in manual mode (?manual=1) with the autopilot bot
// (?bot=1), renders every frame deterministically via debug.frame(dt) and
// captures a screenshot per frame, then encodes the sequence with ffmpeg.
// Because each frame is rendered on demand, the output is perfectly smooth
// regardless of how fast the machine renders.
//
// Usage:
//   node scripts/record.mjs --seconds=60 --fps=30 --width=1280 --height=720 \
//       --quality=high --out=out/deadzone-demo.mp4
//   node scripts/record.mjs --software --seconds=10 --fps=24 --width=640 \
//       --height=360 --quality=medium --out=docs/sample.webm
//   node scripts/record.mjs --demo --seconds=60 --fps=30 --width=1280 \
//       --height=720 --quality=high --out=docs/demo-extraction.mp4
//       (records the scripted stage-9 demonstration with a fixed seed)
//
// Options:
//   --seconds=N     video length in seconds of game time (default 60)
//   --fps=N         frames per second (default 30)
//   --width/--height  viewport size (default 1280x720)
//   --quality=high|medium|low   (default high)
//   --skill=easy|normal|hard    bot skill (default normal)
//   --out=path      output file (.mp4 needs system ffmpeg w/ libx264,
//                   .webm works with the Playwright-bundled ffmpeg)
//   --software      force SwiftShader software WebGL (no GPU)
//   --keep-frames   keep the captured frame images
//   --port=N        preview server port (default 4180)
// ---------------------------------------------------------------------------

import { chromium } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// --- args -------------------------------------------------------------------
const args = {};
for (const a of process.argv.slice(2)) {
  const m = a.match(/^--([^=]+)(?:=(.*))?$/);
  if (m) args[m[1]] = m[2] === undefined ? true : m[2];
}
const SECONDS = parseFloat(args.seconds ?? '60');
const FPS = parseInt(args.fps ?? '30', 10);
const WIDTH = parseInt(args.width ?? '1280', 10);
const HEIGHT = parseInt(args.height ?? '720', 10);
const QUALITY = args.quality ?? 'high';
const SKILL = args.skill ?? 'normal';
const PORT = parseInt(args.port ?? '4180', 10);
const SOFTWARE = !!args.software;
const KEEP_FRAMES = !!args['keep-frames'];
const DEMO = !!args.demo; // scripted demonstration (?demo=1) instead of the bot
const SEED = parseInt(args.seed ?? '1337', 10);
const CRF = args.crf ?? '20';
const TOTAL_FRAMES = Math.round(SECONDS * FPS);

// --- ffmpeg discovery ---------------------------------------------------------
function findFfmpeg() {
  const which = spawnSync('which', ['ffmpeg'], { encoding: 'utf-8' });
  if (which.status === 0 && which.stdout.trim()) {
    return { bin: which.stdout.trim(), system: true };
  }
  const caches = [
    path.join(os.homedir(), 'Library/Caches/ms-playwright'),
    path.join(os.homedir(), '.cache/ms-playwright'),
  ];
  for (const c of caches) {
    if (!fs.existsSync(c)) continue;
    for (const d of fs.readdirSync(c)) {
      if (!d.startsWith('ffmpeg-')) continue;
      const dir = path.join(c, d);
      for (const f of fs.readdirSync(dir)) {
        if (f.startsWith('ffmpeg')) return { bin: path.join(dir, f), system: false };
      }
    }
  }
  return null;
}

const ffmpeg = findFfmpeg();
if (!ffmpeg) {
  console.error('ffmpeg not found. Install it (brew install ffmpeg) or use the Playwright-bundled one.');
  process.exit(1);
}

let OUT = args.out;
if (!OUT) OUT = path.join(ROOT, 'out', ffmpeg.system ? 'deadzone-demo.mp4' : 'deadzone-demo.webm');
const EXT = path.extname(OUT).toLowerCase();
if (EXT === '.mp4' && !ffmpeg.system) {
  console.error('MP4 output needs a system ffmpeg with libx264. Use --out=....webm instead.');
  process.exit(1);
}
fs.mkdirSync(path.dirname(OUT), { recursive: true });
const FRAMES_DIR = path.join(ROOT, 'out', `.frames-${Date.now()}`);
fs.mkdirSync(FRAMES_DIR, { recursive: true });

// --- build + serve -------------------------------------------------------------
console.log('Building...');
const build = spawnSync('npm', ['run', 'build'], { cwd: ROOT, encoding: 'utf-8' });
if (build.status !== 0) { console.error(build.stdout, build.stderr); process.exit(1); }

const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { cwd: ROOT, stdio: 'pipe' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BASE = `http://localhost:${PORT}`;
for (let i = 0; i < 80; i++) {
  try { const r = await fetch(BASE); if (r.ok) break; } catch {}
  await sleep(300);
}

// --- capture ---------------------------------------------------------------------
const browser = await chromium.launch({
  channel: 'chromium',
  headless: true,
  args: SOFTWARE
    ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox']
    : [],
});

const t0 = Date.now();
try {
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } });
  page.on('pageerror', (e) => console.error('PAGEERROR:', e.message));
  // fixed seed in demo mode: identical random streams on every recording
  if (DEMO) {
    await page.addInitScript((seed) => {
      const mulberry32 = (a) => () => {
        a |= 0; a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
      let rng = mulberry32(seed);
      Math.random = () => rng();
    }, SEED);
  }
  const url = DEMO
    ? `${BASE}/?demo=1&cine=1&manual=1&quality=${QUALITY}`
    : `${BASE}/?autostart=1&bot=1&cine=1&manual=1&quality=${QUALITY}&skill=${SKILL}`;
  console.log(`Opening ${url}`);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => window.__DEADZONE__ && window.__DEADZONE__.state === 'playing',
    null, { timeout: 120000, polling: 250 }
  );

  // warm up: let the wave director spawn targets so the bot has action immediately
  // (skipped in demo mode: the director scripts its own spawns on the timeline)
  if (!DEMO) {
    await page.evaluate(() => {
      const g = window.__DEADZONE__;
      for (let i = 0; i < 40 && g.manager.aliveCount < 2; i++) g.debug.step(0.5);
    });
  }

  console.log(`Capturing ${TOTAL_FRAMES} frames (${SECONDS}s @ ${FPS}fps, ${WIDTH}x${HEIGHT}, ${QUALITY})...`);
  const captureStart = Date.now();
  for (let i = 0; i < TOTAL_FRAMES; i++) {
    await page.evaluate((dt) => window.__DEADZONE__.debug.frame(dt), 1 / FPS);
    await page.screenshot({
      path: path.join(FRAMES_DIR, `f_${String(i).padStart(5, '0')}.jpg`),
      type: 'jpeg',
      quality: 92,
      timeout: 180000,
    });
    if (i % FPS === 0 || i === TOTAL_FRAMES - 1) {
      const elapsed = (Date.now() - captureStart) / 1000;
      const perFrame = elapsed / (i + 1);
      const eta = perFrame * (TOTAL_FRAMES - i - 1);
      console.log(`  frame ${i + 1}/${TOTAL_FRAMES}  ${perFrame.toFixed(2)}s/frame  ETA ${eta.toFixed(0)}s`);
    }
  }

  // --- encode ----------------------------------------------------------------------
  // dump the demonstration event log for validation (demo mode only)
  if (DEMO) {
    const log = await page.evaluate(() => {
      const g = window.__DEADZONE__;
      return {
        events: g.demo ? g.demo.log : [],
        extractionState: g.extraction ? g.extraction.state : null,
        score: g.score,
        kills: g.kills,
      };
    });
    console.log('Demo event log:');
    for (const e of log.events) console.log(`  t=${e.t}s  ${e.event}`);
    console.log(`  final extraction state: ${log.extractionState}, score ${log.score}, kills ${log.kills}`);
  }
  console.log('Encoding...');
  const pattern = path.join(FRAMES_DIR, 'f_%05d.jpg');
  const encodeArgs = EXT === '.mp4'
    ? ['-y', '-framerate', String(FPS), '-i', pattern, '-c:v', 'libx264', '-preset', 'medium',
       '-crf', String(CRF), '-pix_fmt', 'yuv420p', '-movflags', '+faststart', OUT]
    : ['-y', '-framerate', String(FPS), '-i', pattern, '-c:v', 'libvpx', '-b:v', '8M',
       '-pix_fmt', 'yuv420p', OUT];
  const enc = spawnSync(ffmpeg.bin, encodeArgs, { encoding: 'utf-8' });
  if (enc.status !== 0) {
    console.error(enc.stderr);
    throw new Error('ffmpeg encode failed');
  }

  const size = fs.statSync(OUT).size;
  console.log(`\nDone: ${OUT} (${(size / 1024 / 1024).toFixed(1)} MB, ${SECONDS}s @ ${FPS}fps)`);
  console.log(`Total time: ${((Date.now() - t0) / 1000).toFixed(0)}s`);
} finally {
  await browser.close();
  server.kill('SIGTERM');
  if (!KEEP_FRAMES) fs.rmSync(FRAMES_DIR, { recursive: true, force: true });
}
