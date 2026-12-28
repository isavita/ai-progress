// ---------------------------------------------------------------------------
// Menus — main menu, pause, death screen, settings and controls overlays.
// Settings persist to localStorage and apply live through game.applySettings.
// ---------------------------------------------------------------------------

import { formatTime } from '../core/utils.js';

const DEFAULT_SETTINGS = {
  sensitivity: 1.0,
  fov: 80,
  volMaster: 0.85,
  volSfx: 0.9,
  volMusic: 0.45,
  quality: 'high',
  difficulty: 'regular',
  invertY: false,
  reduceShake: false,
};

const TIPS = [
  'TIP: RED BARRELS EXPLODE WHEN SHOT. USE THEM AGAINST GROUPED ENEMIES.',
  'TIP: HEADSHOTS DEAL 2.3x DAMAGE WITH THE VK-7. AIM FOR THE HELMET.',
  'TIP: SPRINTING BLOCKS FIRING — RELEASE SHIFT BEFORE ENGAGING.',
  'TIP: HEALTH REGENERATES AFTER 4.5 SECONDS WITHOUT TAKING DAMAGE.',
  'TIP: THE SHOTGUN DEVASTATES AT CLOSE RANGE. USE DOORWAYS AND ALLEYS.',
  'TIP: GRENADES BOUNCE OFF WALLS. BANK THEM AROUND CORNERS.',
  'TIP: ENEMIES HEAR YOUR GUNFIRE. SUPPRESSED... YOU HAVE NO SUPPRESSOR. MOVE AFTER FIRING.',
  'TIP: CHAIN KILLS WITHIN 4 SECONDS TO BUILD YOUR SCORE MULTIPLIER.',
];

export class Menus {
  constructor(game) {
    this.game = game;
    this.screens = {
      menu: document.getElementById('menu'),
      pause: document.getElementById('pause'),
      death: document.getElementById('death'),
      victory: document.getElementById('victory'),
      settings: document.getElementById('settings'),
      controls: document.getElementById('controls'),
      loading: document.getElementById('loading'),
    };
    this.current = 'loading';
    this.returnTo = 'menu'; // where settings/controls BACK returns to

    this.settings = this._loadSettings();
    this.highScore = parseInt(localStorage.getItem('deadzone.highscore') || '0', 10) || 0;

    this._bindButtons();
    this._bindSettings();
    this._applySettingsToUI();
    document.getElementById('high-score').textContent = this.highScore.toLocaleString('en-US');
    document.getElementById('pause-tip').textContent = TIPS[Math.floor(Math.random() * TIPS.length)];
  }

  _loadSettings() {
    try {
      const raw = localStorage.getItem('deadzone.settings');
      if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
    } catch (e) { /* ignore */ }
    return { ...DEFAULT_SETTINGS };
  }

  saveSettings() {
    try {
      localStorage.setItem('deadzone.settings', JSON.stringify(this.settings));
    } catch (e) { /* ignore */ }
  }

  show(name) {
    for (const [key, el] of Object.entries(this.screens)) {
      el.classList.toggle('hidden', key !== name);
    }
    this.current = name;
    if (name === 'menu') {
      document.getElementById('high-score').textContent = this.highScore.toLocaleString('en-US');
    }
    if (name === 'pause') {
      document.getElementById('pause-tip').textContent = TIPS[Math.floor(Math.random() * TIPS.length)];
    }
  }

  hideAll() {
    for (const el of Object.values(this.screens)) el.classList.add('hidden');
    this.current = null;
  }

  setLoading(text, pct) {
    document.getElementById('loading-text').textContent = text;
    document.getElementById('loading-fill').style.width = `${pct}%`;
  }

  showDeath(stats) {
    document.getElementById('stat-score').textContent = Math.floor(stats.score).toLocaleString('en-US');
    document.getElementById('stat-kills').textContent = stats.kills;
    document.getElementById('stat-wave').textContent = stats.wave;
    document.getElementById('stat-acc').textContent = `${stats.accuracy}%`;
    document.getElementById('stat-hs').textContent = stats.headshots;
    document.getElementById('stat-time').textContent = formatTime(stats.timeSurvived);
    // extraction mode ends the round on death — hide redeploy, keep restart
    const extraction = this.game.mode === 'extraction';
    document.getElementById('btn-redeploy').classList.toggle('hidden', extraction);
    document.querySelector('.death-title').textContent = extraction ? 'EXTRACTION FAILED' : 'KILLED IN ACTION';
    const isHigh = stats.score > this.highScore;
    document.getElementById('new-highscore').classList.toggle('hidden', !isHigh);
    if (isHigh) {
      this.highScore = Math.floor(stats.score);
      try { localStorage.setItem('deadzone.highscore', String(this.highScore)); } catch (e) { /* ignore */ }
    }
    this.show('death');
  }

  showVictory(stats) {
    document.getElementById('vstat-score').textContent = Math.floor(stats.score).toLocaleString('en-US');
    document.getElementById('vstat-kills').textContent = stats.kills;
    document.getElementById('vstat-wave').textContent = stats.wave;
    document.getElementById('vstat-acc').textContent = `${stats.accuracy}%`;
    document.getElementById('vstat-hs').textContent = stats.headshots;
    document.getElementById('vstat-time').textContent = formatTime(stats.timeSurvived);
    if (stats.title) document.querySelector('.victory-title').textContent = stats.title;
    if (stats.sub) document.querySelector('.victory-sub').textContent = stats.sub;
    // restart button repeats the mode that was just completed
    const again = this.game.mode === 'extraction' ? 'extraction' : 'operation';
    document.getElementById('btn-victory-restart').textContent =
      again === 'extraction' ? 'NEW EXTRACTION' : 'NEW OPERATION';
    this._victoryAgain = again;
    const isHigh = stats.score > this.highScore;
    document.getElementById('vnew-highscore').classList.toggle('hidden', !isHigh);
    if (isHigh) {
      this.highScore = Math.floor(stats.score);
      try { localStorage.setItem('deadzone.highscore', String(this.highScore)); } catch (e) { /* ignore */ }
    }
    this.show('victory');
  }

  // --- wiring -----------------------------------------------------------------

  _bindButtons() {
    const click = (id, fn) => {
      const el = document.getElementById(id);
      el.addEventListener('click', () => {
        this.game.audio.ensure();
        this.game.audio.uiClick();
        fn();
      });
      el.addEventListener('mouseenter', () => this.game.audio.uiHover());
    };

    click('btn-deploy', () => this.game.startRun('waves'));
    click('btn-operation', () => this.game.startRun('operation'));
    click('btn-extraction', () => this.game.startRun('extraction'));
    click('btn-controls', () => { this.returnTo = 'menu'; this.show('controls'); });
    click('btn-settings', () => { this.returnTo = 'menu'; this.show('settings'); });
    click('btn-resume', () => this.game.resume());
    click('btn-pause-settings', () => { this.returnTo = 'pause'; this.show('settings'); });
    click('btn-restart', () => this.game.restartRun());
    click('btn-quit', () => this.game.quitToMenu());
    click('btn-redeploy', () => this.game.respawn());
    click('btn-death-restart', () => this.game.restartRun());
    click('btn-death-quit', () => this.game.quitToMenu());
    click('btn-victory-restart', () => this.game.startRun(this._victoryAgain ?? 'operation'));
    click('btn-victory-quit', () => this.game.quitToMenu());
    click('btn-settings-back', () => {
      this.saveSettings();
      this.show(this.returnTo);
      if (this.returnTo === 'pause') this.game.state = 'paused';
    });
    click('btn-controls-back', () => this.show(this.returnTo));
  }

  _bindSettings() {
    const s = this.settings;
    const bindRange = (id, key, fmt, onChange) => {
      const el = document.getElementById(id);
      const val = document.getElementById(`${id}-val`);
      el.value = s[key];
      val.textContent = fmt(s[key]);
      el.addEventListener('input', () => {
        s[key] = parseFloat(el.value);
        val.textContent = fmt(s[key]);
        this.game.applySettings(s);
        if (onChange) onChange(s[key]);
      });
    };
    bindRange('set-sens', 'sensitivity', (v) => v.toFixed(2));
    bindRange('set-fov', 'fov', (v) => String(Math.round(v)));
    bindRange('set-vol-master', 'volMaster', (v) => `${Math.round(v * 100)}%`);
    bindRange('set-vol-sfx', 'volSfx', (v) => `${Math.round(v * 100)}%`);
    bindRange('set-vol-music', 'volMusic', (v) => `${Math.round(v * 100)}%`);

    const quality = document.getElementById('set-quality');
    quality.value = s.quality;
    quality.addEventListener('change', () => {
      s.quality = quality.value;
      this.game.applySettings(s);
    });

    const difficulty = document.getElementById('set-difficulty');
    difficulty.value = s.difficulty ?? 'regular';
    difficulty.addEventListener('change', () => {
      s.difficulty = difficulty.value;
      this.game.applySettings(s);
    });

    const invert = document.getElementById('set-invert');
    invert.checked = s.invertY;
    invert.addEventListener('change', () => {
      s.invertY = invert.checked;
      this.game.applySettings(s);
    });

    const shake = document.getElementById('set-shake');
    shake.checked = s.reduceShake;
    shake.addEventListener('change', () => {
      s.reduceShake = shake.checked;
      this.game.applySettings(s);
    });
  }

  _applySettingsToUI() {
    // settings inputs are initialized in _bindSettings; this applies them to the game
    this.game.applySettings(this.settings);
  }
}
