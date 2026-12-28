// ---------------------------------------------------------------------------
// HUD — DOM-based heads-up display: health, ammo, weapon slots, dynamic
// crosshair, hitmarkers, damage direction indicators, killfeed, score/combo
// popups, wave announcements, and a canvas minimap.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import { clamp, lerp } from '../core/utils.js';

const MAP_WORLD = 32; // world half-size mapped onto the minimap

export class HUD {
  constructor(game) {
    this.game = game;
    this.root = document.getElementById('hud');
    this.el = {
      healthFill: document.getElementById('health-fill'),
      healthNum: document.getElementById('health-num'),
      healthIcon: document.getElementById('health-icon'),
      grenadeNum: document.getElementById('grenade-num'),
      smokeNum: document.getElementById('smoke-num'),
      ammoMag: document.getElementById('ammo-mag'),
      ammoReserve: document.getElementById('ammo-reserve'),
      weaponName: document.getElementById('weapon-name'),
      fireMode: document.getElementById('fire-mode'),
      weaponSlots: document.getElementById('weapon-slots'),
      crosshair: document.getElementById('crosshair'),
      hitmarker: document.getElementById('hitmarker'),
      damageIndicators: document.getElementById('damage-indicators'),
      damageFlash: document.getElementById('damage-flash'),
      lowHealth: document.getElementById('low-health'),
      reloadHint: document.getElementById('reload-hint'),
      reloadFill: document.getElementById('reload-fill'),
      killfeed: document.getElementById('killfeed'),
      waveLabel: document.getElementById('wave-label'),
      waveSub: document.getElementById('wave-sub'),
      scoreLabel: document.getElementById('score-label'),
      comboLabel: document.getElementById('combo-label'),
      announce: document.getElementById('announce'),
      announceMain: document.getElementById('announce-main'),
      announceSub: document.getElementById('announce-sub'),
      scorePopups: document.getElementById('score-popups'),
      fps: document.getElementById('fps'),
      minimap: document.getElementById('minimap'),
      objectivePanel: document.getElementById('objective-panel'),
      objectiveTitle: document.getElementById('objective-title'),
      objectiveDesc: document.getElementById('objective-desc'),
      objectiveBarFill: document.getElementById('objective-bar-fill'),
      objectiveProgressLabel: document.getElementById('objective-progress-label'),
      bossBar: document.getElementById('boss-bar'),
      bossName: document.getElementById('boss-name'),
      bossBarFill: document.getElementById('boss-bar-fill'),
      interactPrompt: document.getElementById('interact-prompt'),
    };
    this.mmCtx = this.el.minimap.getContext('2d');

    this.hitmarkerT = 0;
    this.flashT = 0;
    this.announceT = 0;
    this.indicators = [];
    this.kfEntries = [];
    this._fpsAccum = 0;
    this._fpsFrames = 0;
    this._slotEls = null;
    this._lastSlotKey = '';

    this._buildMinimapStatic();
  }

  show() { this.root.classList.remove('hidden'); }
  hide() { this.root.classList.add('hidden'); }

  setAutopilot(on) {
    const el = document.getElementById('autopilot');
    if (el) el.classList.toggle('hidden', !on);
  }

  reset() {
    this.hitmarkerT = 0;
    this.flashT = 0;
    this.announceT = 0;
    this.el.hitmarker.style.opacity = 0;
    this.el.damageFlash.style.opacity = 0;
    this.el.lowHealth.style.opacity = 0;
    this.el.killfeed.innerHTML = '';
    this.kfEntries.length = 0;
    this.el.damageIndicators.innerHTML = '';
    this.indicators.length = 0;
    this.el.scorePopups.innerHTML = '';
    this.el.announce.classList.add('hidden');
    document.body.classList.remove('announcing');
    this.el.comboLabel.classList.add('hidden');
    this.el.objectivePanel.classList.add('hidden');
    this.el.bossBar.classList.add('hidden');
    if (this.el.interactPrompt) this.el.interactPrompt.classList.add('hidden');
  }

  // --- minimap ---------------------------------------------------------------

  _buildMinimapStatic() {
    const size = 176;
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const ctx = c.getContext('2d');
    const scale = size / (MAP_WORLD * 2);
    const toMap = (v) => (v + MAP_WORLD) * scale;

    ctx.fillStyle = '#0a0e12';
    ctx.fillRect(0, 0, size, size);

    // grid
    ctx.strokeStyle = 'rgba(255,176,84,0.06)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 8; i++) {
      const p = (i / 8) * size;
      ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, size); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, p); ctx.lineTo(size, p); ctx.stroke();
    }

    const colliders = this.game.physics.colliders;
    for (const col of colliders) {
      if (col.tag === 'barrel') continue;
      if (col.max.y < 0.7 || col.min.y > 2.2) continue; // ground-level obstacles only
      const x = toMap(col.min.x);
      const y = toMap(col.min.z);
      const w = (col.max.x - col.min.x) * scale;
      const h = (col.max.z - col.min.z) * scale;
      if (col.surface === 'metal') ctx.fillStyle = '#41505e';
      else if (col.surface === 'wood') ctx.fillStyle = '#5a4a32';
      else if (col.surface === 'sand') ctx.fillStyle = '#5e5638';
      else ctx.fillStyle = '#3a4048';
      ctx.fillRect(x, y, Math.max(w, 1), Math.max(h, 1));
    }

    // border
    ctx.strokeStyle = 'rgba(255,176,84,0.5)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, size - 2, size - 2);

    // north marker
    ctx.fillStyle = 'rgba(255,176,84,0.8)';
    ctx.font = 'bold 10px monospace';
    ctx.fillText('N', size / 2 - 3, 12);

    this.mmStatic = c;
    this.mmScale = scale;
  }

  _drawMinimap(player, manager, time, objective = null) {
    const ctx = this.mmCtx;
    const size = 176;
    const scale = this.mmScale;
    const toMap = (v) => (v + MAP_WORLD) * scale;
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(this.mmStatic, 0, 0);

    // barrels (known hazards) — objective props in gold
    for (const b of this.game.map.barrels) {
      if (!b.alive) continue;
      ctx.fillStyle = b.objective ? '#ffd34d' : '#ff9040';
      ctx.beginPath();
      ctx.arc(toMap(b.pos.x), toMap(b.pos.z), b.objective ? 3.2 : 2.4, 0, 7);
      ctx.fill();
    }

    // operation objective marker: pulsing gold diamond
    if (objective && objective.marker) {
      const mx = toMap(objective.marker.x);
      const my = toMap(objective.marker.z);
      const pulse = 5 + Math.sin(time * 5) * 1.8;
      ctx.save();
      ctx.translate(mx, my);
      ctx.rotate(Math.PI / 4);
      ctx.strokeStyle = '#ffd34d';
      ctx.lineWidth = 2;
      ctx.strokeRect(-pulse, -pulse, pulse * 2, pulse * 2);
      ctx.restore();
    }

    // enemies: visible close-up or recently fired
    const eye = player.camera.position;
    for (const e of manager.enemies) {
      if (!e.alive) continue;
      const d = Math.hypot(e.position.x - player.position.x, e.position.z - player.position.z);
      const recentlyFired = time - (e.lastShotTime ?? -99) < 3;
      let visible = recentlyFired;
      if (!visible && d < 30) {
        const chest = new THREE.Vector3(e.position.x, e.position.y + 1.2, e.position.z);
        visible = this.game.physics.lineOfSight(eye, chest);
      }
      if (!visible) continue;
      ctx.fillStyle = recentlyFired ? '#ff5544' : '#ff8866';
      ctx.beginPath();
      ctx.arc(toMap(e.position.x), toMap(e.position.z), recentlyFired ? 3.4 : 2.8, 0, 7);
      ctx.fill();
    }

    // player arrow + view cone
    const px = toMap(player.position.x);
    const py = toMap(player.position.z);
    // world forward = (-sin yaw, -cos yaw); canvas x = world x, canvas y = world z
    const fx = -Math.sin(player.yaw);
    const fy = -Math.cos(player.yaw);
    const angle = Math.atan2(fy, fx);

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(angle);
    // view cone
    const grad = ctx.createRadialGradient(0, 0, 2, 0, 0, 34);
    grad.addColorStop(0, 'rgba(255,255,255,0.22)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 34, -0.5, 0.5);
    ctx.closePath();
    ctx.fill();
    // arrow
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(7, 0);
    ctx.lineTo(-4, 4.5);
    ctx.lineTo(-2, 0);
    ctx.lineTo(-4, -4.5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // --- events ----------------------------------------------------------------

  hitmarker(type = 'hit') {
    this.hitmarkerT = 0.24;
    const hm = this.el.hitmarker;
    hm.classList.remove('kill', 'head');
    if (type === 'kill') hm.classList.add('kill');
    else if (type === 'head') hm.classList.add('head');
    else if (type === 'headkill') { hm.classList.add('kill'); hm.classList.add('head'); }
  }

  damageFlash() {
    this.flashT = 0.5;
  }

  damageIndicator(sourcePos, player) {
    if (!sourcePos) return;
    const dx = sourcePos.x - player.position.x;
    const dz = sourcePos.z - player.position.z;
    const len = Math.hypot(dx, dz) || 1;
    const nx = dx / len, nz = dz / len;
    const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
    const rx = Math.cos(player.yaw), rz = -Math.sin(player.yaw);
    const forward = nx * fx + nz * fz;
    const right = nx * rx + nz * rz;
    const angle = Math.atan2(right, forward);
    const el = document.createElement('div');
    el.className = 'dmg-ind';
    el.style.transform = `rotate(${angle}rad)`;
    this.el.damageIndicators.appendChild(el);
    this.indicators.push({ el, t: 1.1 });
    if (this.indicators.length > 8) {
      const old = this.indicators.shift();
      old.el.remove();
    }
  }

  killfeed(killer, victim, weapon, { headshot = false, killerIsPlayer = false, victimIsPlayer = false } = {}) {
    const entry = document.createElement('div');
    entry.className = 'kf-entry';
    entry.innerHTML = `
      <span class="kf-killer ${killerIsPlayer ? '' : 'enemy'}">${killer}</span>
      <span class="kf-weapon">${weapon}</span>
      ${headshot ? '<span class="kf-hs">⌖</span>' : ''}
      <span class="kf-victim ${victimIsPlayer ? 'player' : ''}">${victim}</span>`;
    this.el.killfeed.appendChild(entry);
    this.kfEntries.push({ el: entry, t: 5 });
    while (this.kfEntries.length > 6) {
      const old = this.kfEntries.shift();
      old.el.remove();
    }
  }

  announce(main, sub = '', duration = 2.6) {
    this.el.announceMain.textContent = main;
    this.el.announceSub.textContent = sub;
    this.el.announce.classList.remove('hidden', 'fading');
    // hide the objective panel while an announce shows (prevents overlap)
    document.body.classList.add('announcing');
    this.announceT = duration;
  }

  scorePopup(text, headshot = false) {
    const el = document.createElement('div');
    el.className = `score-pop${headshot ? ' head' : ''}`;
    el.textContent = text;
    el.style.top = `${(Math.random() - 0.5) * 20}px`;
    this.el.scorePopups.appendChild(el);
    setTimeout(() => el.remove(), 1000);
  }

  // --- per-frame update --------------------------------------------------------

  update(dt, s) {
    const { player, weaponState, manager, score, combo, time, objective } = s;

    // health
    const hp = Math.max(0, Math.round(player.health));
    const hpPct = clamp(player.health / player.maxHealth, 0, 1);
    this.el.healthFill.style.width = `${hpPct * 100}%`;
    this.el.healthFill.className = hpPct < 0.3 ? 'low' : hpPct < 0.6 ? 'mid' : '';
    this.el.healthNum.textContent = hp;
    this.el.healthNum.style.color = hpPct < 0.3 ? '#ff7d7d' : '#fff';
    this.el.healthIcon.style.color = hpPct < 0.3 ? '#ff5d5d' : hpPct < 0.6 ? '#ffd34d' : '#7dff9a';

    // low health vignette pulse
    if (hpPct < 0.35 && player.alive) {
      const intensity = (0.35 - hpPct) / 0.35;
      this.el.lowHealth.style.opacity = (0.35 + Math.sin(time * 5) * 0.15) * intensity;
    } else {
      this.el.lowHealth.style.opacity = 0;
    }

    // damage flash decay
    if (this.flashT > 0) {
      this.flashT -= dt;
      this.el.damageFlash.style.opacity = Math.max(0, this.flashT / 0.5) * 0.9;
    }

    // ammo / weapon
    const w = weaponState;
    this.el.ammoMag.textContent = w.ammo;
    this.el.ammoMag.className = w.ammo === 0 ? 'empty' : '';
    this.el.ammoReserve.textContent = `/ ${w.reserve}`;
    this.el.weaponName.textContent = w.name;
    this.el.fireMode.textContent = w.fireMode;
    this.el.grenadeNum.textContent = w.grenades;
    if (this.el.smokeNum) this.el.smokeNum.textContent = w.smoke ?? 0;

    // weapon slots
    const slotKey = w.slots.map((sl) => `${sl.id}${sl.active}${sl.ammo}`).join('|');
    if (slotKey !== this._lastSlotKey) {
      this._lastSlotKey = slotKey;
      this.el.weaponSlots.innerHTML = w.slots.map((sl) =>
        `<div class="wslot ${sl.active ? 'active' : ''}"><span class="wslot-key">${sl.slot}</span>${sl.short} ${sl.ammo}</div>`
      ).join('');
    }

    // reload
    if (w.reloading) {
      this.el.reloadHint.classList.remove('hidden');
      this.el.reloadFill.style.width = `${clamp(w.reloadProgress, 0, 1) * 100}%`;
    } else {
      this.el.reloadHint.classList.add('hidden');
    }

    // crosshair spread (radians -> pixels)
    const fovRad = (this.game.camera.fov * Math.PI) / 180;
    const px = Math.tan(w.spread) / Math.tan(fovRad / 2) * (window.innerHeight / 2);
    const gap = clamp(px, 3, 46);
    this.el.crosshair.style.setProperty('--gap', `${gap.toFixed(1)}px`);
    const chOpacity = player.alive ? clamp(1 - w.adsT * 1.6, 0, 1) : 0;
    this.el.crosshair.style.opacity = chOpacity;

    // hitmarker decay
    if (this.hitmarkerT > 0) {
      this.hitmarkerT -= dt;
      const t = clamp(this.hitmarkerT / 0.24, 0, 1);
      this.el.hitmarker.style.opacity = t;
      this.el.hitmarker.style.transform = `scale(${lerp(1.25, 1, 1 - t)})`;
    } else {
      this.el.hitmarker.style.opacity = 0;
    }

    // damage indicators
    for (let i = this.indicators.length - 1; i >= 0; i--) {
      const ind = this.indicators[i];
      ind.t -= dt;
      ind.el.style.opacity = clamp(ind.t / 1.1, 0, 1);
      if (ind.t <= 0) {
        ind.el.remove();
        this.indicators.splice(i, 1);
      }
    }

    // killfeed fade
    for (let i = this.kfEntries.length - 1; i >= 0; i--) {
      const kf = this.kfEntries[i];
      kf.t -= dt;
      if (kf.t < 0.6) kf.el.classList.add('fade');
      if (kf.t <= 0) {
        kf.el.remove();
        this.kfEntries.splice(i, 1);
      }
    }

    // announcements
    if (this.announceT > 0) {
      this.announceT -= dt;
      if (this.announceT < 0.5) this.el.announce.classList.add('fading');
      if (this.announceT <= 0) {
        this.el.announce.classList.add('hidden');
        document.body.classList.remove('announcing');
      }
    }

    // wave / score / combo
    if (this.game.mode === 'extraction') {
      this.el.waveLabel.textContent = 'EXTRACTION';
      this.el.waveSub.textContent = `HOSTILES: ${manager.aliveCount}`;
    } else {
      this.el.waveLabel.textContent = `WAVE ${manager.wave}`;
      if (manager.waveActive) {
        this.el.waveSub.textContent = `HOSTILES: ${manager.aliveCount}  //  KILLS ${manager.killsThisWave}/${manager.killsNeeded}`;
      } else {
        this.el.waveSub.textContent = `WAVE CLEARED — NEXT IN ${Math.max(0, Math.ceil(manager.intermissionT))}`;
      }
    }
    this.el.scoreLabel.textContent = Math.floor(score).toLocaleString('en-US');
    if (combo > 1) {
      this.el.comboLabel.classList.remove('hidden');
      this.el.comboLabel.textContent = `x${combo.toFixed(1)} COMBO`;
    } else {
      this.el.comboLabel.classList.add('hidden');
    }

    // objective panel (operation + extraction modes share it)
    if (objective) {
      this.el.objectivePanel.classList.remove('hidden');
      this.el.objectiveTitle.textContent = `OBJECTIVE ${objective.index + 1}/${objective.total}`;
      this.el.objectiveDesc.textContent = objective.title;
      if (objective.progress) {
        const pct = clamp(objective.progress.value / objective.progress.need, 0, 1);
        this.el.objectiveBarFill.style.width = `${pct * 100}%`;
        this.el.objectiveProgressLabel.textContent = objective.progress.label;
      } else {
        this.el.objectiveBarFill.style.width = '0%';
        this.el.objectiveProgressLabel.textContent = objective.desc;
      }
    } else {
      this.el.objectivePanel.classList.add('hidden');
    }

    // interaction prompt (extraction radio)
    if (this.el.interactPrompt) {
      const prompt = objective && objective.prompt ? objective.prompt : null;
      this.el.interactPrompt.classList.toggle('hidden', !prompt);
      if (prompt) this.el.interactPrompt.textContent = prompt;
    }

    // boss health bar
    const boss = manager.enemies.find((e) => e.alive && e.type.boss);
    if (boss) {
      this.el.bossBar.classList.remove('hidden');
      this.el.bossName.textContent = boss.type.label;
      this.el.bossBarFill.style.width = `${clamp(boss.hp / boss.maxHp, 0, 1) * 100}%`;
    } else {
      this.el.bossBar.classList.add('hidden');
    }

    // minimap
    this._drawMinimap(player, manager, time, objective);

    // fps (measured against the real clock, not the clamped game dt)
    const now = performance.now();
    if (!this._fpsLast) this._fpsLast = now;
    this._fpsFrames++;
    if (now - this._fpsLast > 500) {
      const fps = Math.round((this._fpsFrames * 1000) / (now - this._fpsLast));
      this.el.fps.textContent = `${fps} FPS`;
      this._fpsFrames = 0;
      this._fpsLast = now;
    }
  }
}
