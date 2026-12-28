import { Game } from './game.js';

const canvas = document.getElementById('game');
const loadingText = document.getElementById('loading-text');
const loadingFill = document.getElementById('loading-fill');

function setLoading(text, pct) {
  if (loadingText) loadingText.textContent = text;
  if (loadingFill) loadingFill.style.width = `${pct}%`;
}

window.addEventListener('error', (e) => {
  setLoading(`ERROR: ${e.message}`, 100);
  console.error(e.error || e.message);
});

async function boot() {
  const game = new Game(canvas);
  const params = new URLSearchParams(location.search);
  if (params.get('quality')) {
    game.qualityOverride = params.get('quality');
    game.quality = game.qualityOverride;
  }
  const mode = params.get('mode');
  if (mode === 'operation' || mode === 'extraction') game.mode = mode;
  // ?demo=1 — scripted demonstration (stage 9): extraction mission on rails
  const demo = params.get('demo') === '1';
  if (demo) game.mode = 'extraction';

  await game.init(setLoading);

  if (params.get('difficulty')) {
    game.menus.settings.difficulty = params.get('difficulty');
    game.applySettings(game.menus.settings);
  }

  // ?manual=1 — don't run the rAF loop; frames are driven via debug.frame(dt)
  // (used by the frame-stepped video recorder for perfectly smooth output)
  const manual = params.get('manual') === '1';
  if (!manual) game.start();

  // ?autostart=1 / ?bot=1 — skip the menu and drop straight into a run
  if (params.get('autostart') || params.get('bot') || demo) {
    game.noLock = true;
    game.startRun();
  }
  // ?demo=1 — attach the scripted demonstration director
  if (demo) {
    const { DemoDirector } = await import('./demo.js');
    game.demo = new DemoDirector(game);
  }
  // ?bot=1 — enable the autopilot (optionally ?skill=easy|normal|hard)
  if (params.get('bot')) {
    const skillPresets = {
      easy: { aimError: 0.03, turnRate: 5, reaction: 0.45, headshotChance: 0.15 },
      normal: {},
      hard: { aimError: 0.007, turnRate: 14, reaction: 0.12, headshotChance: 0.55 },
    };
    game.enableBot(skillPresets[params.get('skill')] || {});
  }
  // ?cine=1 — letterbox bars + clean HUD for recordings
  if (params.get('cine')) document.body.classList.add('cine');
}

boot().catch((err) => {
  console.error(err);
  setLoading(`FAILED TO START: ${err.message}`, 100);
});
