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
  if (params.get('quality')) game.qualityOverride = params.get('quality');
  if (game.qualityOverride) game.quality = game.qualityOverride;

  await game.init(setLoading);
  game.start();

  if (params.get('autostart')) {
    // used by the automated smoke test: start without pointer lock
    game.noLock = true;
    game.startRun();
  }
}

boot().catch((err) => {
  console.error(err);
  setLoading(`FAILED TO START: ${err.message}`, 100);
});
