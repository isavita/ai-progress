// ---------------------------------------------------------------------------
// Game — orchestrates all systems: renderer + post-processing (main scene,
// viewmodel overlay pass, bloom), state machine (menu/playing/paused/dead),
// scoring with combo multipliers, waves, explosions, barrel chains, settings
// and the main loop.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';

import { Input } from './core/input.js';
import { AudioEngine } from './core/audio.js';
import { clamp } from './core/utils.js';
import { TextureLibrary } from './world/textures.js';
import { PhysicsWorld } from './world/physics.js';
import { createEnvironment, SUN_DIR } from './world/environment.js';
import { buildMap } from './world/map.js';
import { Player } from './player/player.js';
import { WeaponSystem } from './player/weapons.js';
import { Effects } from './fx/effects.js';
import { createGradePass } from './fx/grade.js';
import { EnemyManager } from './enemies/manager.js';
import { Enemy, ENEMY_TYPES } from './enemies/enemy.js';
import { HUD } from './ui/hud.js';
import { Menus } from './ui/menus.js';
import { Bot } from './bot/bot.js';
import { Operation } from './operation.js';
import { Extraction } from './extraction.js';

const WEAPON_LABELS = {
  rifle: 'VK-7', smg: 'PDW-9', shotgun: 'M12', melee: 'MELEE',
  grenade: 'FRAG', barrel: 'BARREL', heavy: 'LMG', enemy: 'HOSTILE',
  fuel: 'FUEL TANK', radar: 'RADAR DISH', juggernaut: 'JUGGERNAUT',
};

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

export class Game {
  constructor(canvas) {
    this.canvas = canvas;
    this.state = 'loading';
    this.time = 0;
    this.menuT = 0;

    // run stats
    this.score = 0;
    this.combo = 1;
    this.comboTimer = 0;
    this.kills = 0;
    this.headshots = 0;
    this.deaths = 0;
    this.runTime = 0;
    this.deathTimer = 0;
    this.lastDamageSource = null;
    this.lastAttackerLabel = 'HOSTILE';
    this.pendingExplosions = [];
    this.smokeClouds = [];
    this._heartbeatTimer = 0;
    this._musicTimer = 0;
    this.reduceShake = false;
    this.quality = 'high';
    this.noLock = false; // set by ?autostart for headless testing
    this.qualityOverride = null; // set by ?quality= for tests/demos
    this.bot = null;
    this.demo = null; // set by ?demo=1 (scripted demonstration, stage 9)
    this._sunTimer = 0;
    this.mode = 'waves'; // 'waves' | 'operation' | 'extraction'
    this.operation = new Operation(this);
    this.extraction = new Extraction(this);
    this.victoryTimer = 0;
  }

  async init(onProgress = () => {}) {
    const step = async (text, pct) => {
      onProgress(text, pct);
      await nextFrame();
    };

    await step('STARTING RENDERER', 5);
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap; // r186 removed PCFSoftShadowMap
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(80, window.innerWidth / window.innerHeight, 0.05, 620);
    this.camera.position.set(0, 1.6, 24);
    this.viewScene = new THREE.Scene();

    await step('PAINTING TEXTURES', 15);
    this.textures = new TextureLibrary(this.renderer);

    await step('BUILDING ENVIRONMENT', 28);
    this.environment = createEnvironment(this.scene, this.renderer, this.quality, this.textures);
    // the viewmodel scene shares the environment map so gunmetal reflects the sky
    this.viewScene.environment = this.scene.environment;
    this.viewScene.environmentIntensity = 0.55;

    this.physics = new PhysicsWorld();

    await step('CONSTRUCTING BLACKSITE', 45);
    this.map = buildMap(this.scene, this.physics, this.textures, this.quality);
    // stage 8: broadphase grid over the static colliders
    this.physics.buildBroadphase(-70, -70, 70, 70, 4);

    await step('CALIBRATING WEAPONS', 62);
    this.audio = new AudioEngine();
    this.effects = new Effects(this.scene, this.textures);
    this.input = new Input(this.canvas, {
      onPause: () => this.togglePause(),
      onLockChange: (locked) => {
        if (!locked && this.state === 'playing') this.pause();
      },
    });
    this.input.onAnyInput(() => this.audio.ensure());

    this.player = new Player(this.camera, this.physics, this.audio);
    this.player.onDamage = (amount, sourcePos) => this.onPlayerDamaged(amount, sourcePos);
    this.player.onDeath = () => this.onPlayerDeath();
    this.player.onLand = () => this.audio.footstep(0.22, 0, 'concrete');

    this.weapons = new WeaponSystem({
      camera: this.camera,
      player: this.player,
      input: this.input,
      audio: this.audio,
      effects: this.effects,
      physics: this.physics,
      viewScene: this.viewScene,
      ctx: {
        scene: this.scene,
        raycastEnemies: (o, d, max) => this.manager.raycastEnemies(o, d, max),
        damageEnemy: (e, amt, part, point, dir, id) => this.manager.damageEnemy(e, amt, part, point, dir, id),
        explode: (pos, opts) => this.explode(pos, opts),
        smokeBurst: (pos) => this.smokeBurst(pos),
        damageBarrel: (b, amt, point) => this.damageBarrel(b, amt, point),
        onHit: (info) => this.onWeaponHit(info),
        onShotFired: (pos, id) => this.onPlayerShotFired(pos, id),
      },
    });
    this.weapons.weaponRoot.visible = false;

    await step('DEPLOYING HOSTILES', 76);
    this.manager = new EnemyManager({
      scene: this.scene,
      physics: this.physics,
      navGrid: this.map.navGrid,
      audio: this.audio,
      effects: this.effects,
      player: this.player,
      textures: this.textures,
      smokeClouds: this.smokeClouds,
      spawnPoints: this.map.spawnPoints,
      coverPoints: this.map.coverPoints,
      onEnemyKilled: (enemy, info) => this.onEnemyKilled(enemy, info),
      onBarrelDamaged: (b, amt, point) => this.damageBarrel(b, amt, point),
      onWaveStart: (n) => this.onWaveStart(n),
      onWaveCleared: (n) => this.onWaveCleared(n),
      onPickup: (kind, pos) => this.onPickup(kind, pos),
    });
    this.manager.enabled = false;

    await step('LINKING OPTICS', 86);
    this._setupComposer();

    this.hud = new HUD(this);
    this.menus = new Menus(this);
    if (this.qualityOverride) {
      this.menus.settings.quality = this.qualityOverride;
      this.applySettings(this.menus.settings);
    }

    window.addEventListener('resize', () => this.onResize());
    document.addEventListener('fullscreenchange', () => this.onResize());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.state === 'playing') this.pause();
    });

    this._installDebug();
    this.applySettings(this.menus.settings);

    await step('READY', 100);
    this.state = 'menu';
    this.menus.show('menu');
    this.menuT = 0;
  }

  _setupComposer() {
    // MSAA render target (WebGL2) — the composer bypasses canvas antialiasing
    const dbs = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(dbs.x, dbs.y, {
      type: THREE.HalfFloatType,
      samples: this.quality === 'high' ? 4 : 0,
    });
    this.composer = new EffectComposer(this.renderer, rt);
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.viewPass = new RenderPass(this.viewScene, this.weapons.viewCamera);
    this.viewPass.clear = false;
    this.viewPass.clearDepth = true;
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight), 0.32, 0.5, 0.85
    );
    this.outputPass = new OutputPass();
    this.gradePass = createGradePass();
    this.composer.addPass(this.renderPass);
    // GTAO contact shadows — high quality only; ?ao=0 opts out (software GL)
    const aoOff = new URLSearchParams(location.search).get('ao') === '0';
    if (this.quality === 'high' && !aoOff) {
      const gtao = new GTAOPass(this.scene, this.camera, window.innerWidth, window.innerHeight);
      gtao.output = GTAOPass.OUTPUT.Default;
      gtao.blendIntensity = 1.0;
      gtao.updateGtaoMaterial({
        radius: 0.8, distanceExponent: 1.5, thickness: 1.0, scale: 1.0,
        samples: 16, distanceFallOff: 1.0, screenSpaceRadius: false,
      });
      gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 4, radiusExponent: 1, rings: 2, samples: 16 });
      // keep sprites (smoke, dust, muzzle flashes) out of the AO G-buffer —
      // the stock pass only hides points/lines
      const origOverride = gtao._overrideVisibility.bind(gtao);
      gtao._overrideVisibility = () => {
        origOverride();
        gtao.scene.traverse((o) => {
          if (o.isSprite && o.visible) { o.visible = false; gtao._visibilityCache.push(o); }
        });
      };
      // The stock DepthStencilFormat/UnsignedInt248 depth texture samples as 0
      // on ANGLE/SwiftShader (AO degenerates to white). Swap in a plain 24-bit
      // depth texture and rebind the pass uniforms.
      {
        const w = window.innerWidth, h = window.innerHeight;
        const depthTex = new THREE.DepthTexture(w, h);
        depthTex.format = THREE.DepthFormat;
        depthTex.type = THREE.UnsignedIntType;
        gtao.depthTexture.dispose();
        gtao.depthTexture = depthTex;
        gtao.normalRenderTarget.dispose();
        gtao.normalRenderTarget = new THREE.WebGLRenderTarget(w, h, {
          minFilter: THREE.NearestFilter,
          magFilter: THREE.NearestFilter,
          type: THREE.HalfFloatType,
          depthTexture: depthTex,
        });
        gtao.normalTexture = gtao.normalRenderTarget.texture;
        gtao.gtaoMaterial.uniforms.tNormal.value = gtao.normalTexture;
        gtao.gtaoMaterial.uniforms.tDepth.value = depthTex;
        gtao.pdMaterial.uniforms.tNormal.value = gtao.normalTexture;
        gtao.pdMaterial.uniforms.tDepth.value = depthTex;
        gtao.depthRenderMaterial.uniforms.tDepth.value = depthTex;
      }
      this.gtaoPass = gtao;
      this.composer.addPass(gtao);
    }
    this.composer.addPass(this.viewPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(this.outputPass);
    this.composer.addPass(this.gradePass);
  }

  start() {
    this.timer = new THREE.Timer();
    this.timer.connect(document);
    this.renderer.setAnimationLoop((time) => {
      this.timer.update(time);
      const dt = Math.min(this.timer.getDelta(), 0.05);
      this.time += dt;
      this.update(dt);
      this.render();
    });
  }

  // --- state transitions ------------------------------------------------------

  startRun(mode = this.mode) {
    this.mode = ['operation', 'extraction'].includes(mode) ? mode : 'waves';
    this.audio.ensure();
    this.score = 0;
    this.combo = 1;
    this.comboTimer = 0;
    this.kills = 0;
    this.headshots = 0;
    this.deaths = 0;
    this.runTime = 0;
    this.victoryTimer = 0;
    this.pendingExplosions.length = 0;
    this.clearSmoke();
    this.player.reset(this.map.playerSpawn);
    this.weapons.resetLoadout();
    this.weapons.weaponRoot.visible = true;
    this.manager.enabled = true;
    this.manager.reset();
    // extraction mode uses placed guards + a one-time response, not waves
    if (this.mode === 'extraction') {
      this.manager.waveActive = false;
      this.manager.wave = 0;
    }
    this.hud.reset();
    this.hud.show();
    this.menus.hideAll();
    this.state = 'playing';
    this.input.enabled = true;
    if (this.mode === 'operation') this.operation.start();
    else this.operation.stop();
    if (this.mode === 'extraction') this.extraction.start();
    else this.extraction.stop();
    if (!this.noLock) this.input.requestLock();
  }

  restartRun() {
    this.startRun();
  }

  respawn() {
    // extraction mode ends the round on death — redeploy restarts the mission
    if (this.mode === 'extraction') {
      this.startRun('extraction');
      return;
    }
    this.deaths++;
    this.player.reset(this.map.playerSpawn);
    this.weapons.resupply();
    this.weapons.weaponRoot.visible = true;
    this.manager.enabled = true;
    this.manager.clearEnemies();
    this.manager.spawnTimer = 3.5; // grace period
    this.combo = 1;
    this.comboTimer = 0;
    this.pendingExplosions.length = 0;
    this.clearSmoke();
    this.hud.reset();
    this.hud.show();
    this.menus.hideAll();
    this.state = 'playing';
    this.input.enabled = true;
    this.audio.respawn();
    this.hud.announce('REDEPLOYED', 'SCORE KEPT — STAY SHARP', 2.2);
    if (this.mode === 'operation' && this.operation.active) this.operation.onRespawn();
    if (!this.noLock) this.input.requestLock();
  }

  pause() {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.input.enabled = false;
    this.input.exitLock();
    this.menus.show('pause');
  }

  resume() {
    if (this.state !== 'paused') return;
    this.audio.ensure();
    this.menus.hideAll();
    this.state = 'playing';
    this.input.enabled = true;
    if (!this.noLock) this.input.requestLock();
  }

  togglePause() {
    if (this.state === 'playing') this.pause();
    else if (this.state === 'paused') this.resume();
  }

  quitToMenu() {
    this.state = 'menu';
    this.input.enabled = false;
    this.input.exitLock();
    this.hud.hide();
    this.manager.enabled = false;
    this.manager.clearEnemies();
    this.manager.wave = 0;
    this.manager.waveActive = false;
    this.weapons.weaponRoot.visible = false;
    this.clearSmoke();
    this.operation.stop();
    this.extraction.stop();
    this.victoryTimer = 0;
    this.menuT = 0;
    this.menus.show('menu');
  }

  onPlayerDamaged(amount, sourcePos) {
    this.hud.damageFlash();
    this.hud.damageIndicator(sourcePos, this.player);
    this.audio.hurt();
    if (sourcePos) this.lastDamageSource = sourcePos;
  }

  onPlayerDeath() {
    this.audio.death();
    this.combo = 1;
    this.comboTimer = 0;
    this.deathTimer = 1.7;
    this.manager.enabled = false;
    if (this.mode === 'extraction') this.extraction.onPlayerDeath();
    // identify the attacker for the killfeed
    let label = 'HOSTILE';
    if (this.lastDamageSource) {
      let best = null, bestD = 20;
      for (const e of this.manager.enemies) {
        if (!e.alive) continue;
        const d = e.position.distanceTo(this.lastDamageSource);
        if (d < bestD) { bestD = d; best = e; }
      }
      if (best) label = best.type.label;
    }
    this.lastAttackerLabel = label;
  }

  finishDeath() {
    this.state = 'dead';
    this.input.enabled = false;
    this.input.exitLock();
    const acc = this.weapons.stats.shotsFired > 0
      ? Math.round((this.weapons.stats.shotsHit / this.weapons.stats.shotsFired) * 100)
      : 0;
    this.hud.killfeed(this.lastAttackerLabel, 'YOU', '—', { victimIsPlayer: true });
    this.menus.showDeath({
      score: this.score,
      kills: this.kills,
      wave: this.manager.wave,
      accuracy: acc,
      headshots: this.headshots,
      timeSurvived: this.runTime,
    });
  }

  // --- scoring / events ---------------------------------------------------------

  onEnemyKilled(enemy, info) {
    this.kills++;
    if (info.headshot) this.headshots++;
    if (this.comboTimer > 0) this.combo = Math.min(this.combo + 0.5, 5);
    else this.combo = 1;
    this.comboTimer = 4;
    const points = Math.round(enemy.type.score * this.combo * (info.headshot ? 1.5 : 1));
    this.score += points;
    const weaponLabel = WEAPON_LABELS[enemy.lastWeaponId] || 'VK-7';
    this.hud.killfeed('YOU', enemy.type.label, weaponLabel, {
      headshot: info.headshot,
      killerIsPlayer: true,
    });
    this.hud.scorePopup(`+${points}${info.headshot ? ' ⌖' : ''}`, info.headshot);
    this.audio.killConfirm(info.headshot);
    if (this.mode === 'operation') this.operation.onEnemyKilled(enemy);
  }

  onWeaponHit({ headshot, killed }) {
    if (killed) this.hud.hitmarker(headshot ? 'headkill' : 'kill');
    else this.hud.hitmarker(headshot ? 'head' : 'hit');
    this.audio.hitmarker(headshot);
  }

  onPlayerShotFired(pos, weaponId) {
    const hearing = weaponId === 'shotgun' ? 55 : 42;
    this.manager.alertEnemies(pos, hearing);
  }

  /** Care-package pickup collected by walking over it. Returns false to leave it. */
  onPickup(kind, pos) {
    if (kind === 'health') {
      if (this.player.health >= this.player.maxHealth) return false;
      this.player.health = Math.min(this.player.maxHealth, this.player.health + 35);
      this.hud.scorePopup('+35 HP');
      this.audio.pickup('health');
    } else {
      this.weapons.addReserve(0.5);
      this.hud.scorePopup('+AMMO');
      this.audio.pickup('ammo');
    }
    return true;
  }

  onWaveStart(n) {
    this.weapons.resupply();
    this.hud.announce(`WAVE ${n}`, n === 1 ? 'HOSTILES INBOUND' : 'ENEMY REINFORCEMENTS INBOUND', 2.6);
  }

  onWaveCleared(n) {
    const bonus = 500 + n * 250;
    this.score += bonus;
    this.hud.announce('WAVE CLEARED', `BONUS +${bonus}`, 3);
    this.hud.scorePopup(`WAVE BONUS +${bonus}`);
  }

  // --- explosions + barrels ------------------------------------------------------

  explode(pos, { radius = 6, damage = 120, source = 'player', kind = 'grenade' } = {}) {
    this.effects.explosion(pos, radius);
    this.audio.explosion(this.audio.spatial(pos, this.player));
    const distToPlayer = pos.distanceTo(this.player.position);
    this.player.addTrauma(clamp(1 - distToPlayer / (radius * 3), 0, 1) * 0.75);

    const label = kind === 'grenade' ? 'grenade' : kind;
    this.manager.explosionDamage(pos, radius, damage, label);

    // player damage (self-damage reduced for own grenades)
    if (this.player.alive && distToPlayer < radius) {
      const chest = this.player.position.clone();
      chest.y += 1;
      if (this.physics.lineOfSight(pos.clone().setY(pos.y + 0.4), chest)) {
        const dmg = damage * Math.pow(1 - distToPlayer / radius, 1.2) * (source === 'player' ? 0.35 : 1);
        this.player.damage(dmg, pos);
      }
    }

    // chain-react other barrels with a short delay
    for (const b of this.map.barrels) {
      if (!b.alive) continue;
      const d = b.pos.distanceTo(pos);
      if (d < radius * 0.95 && d > 0.5) {
        this.pendingExplosions.push({ t: 0.08 + Math.random() * 0.18, barrel: b });
      }
    }
  }

  // --- smoke grenades ----------------------------------------------------------

  /** Pop a smoke canister: billowing sprites + a LOS-blocking cloud volume. */
  smokeBurst(pos) {
    const tex = this.textures.sprite('smoke');
    const puffs = [];
    for (let i = 0; i < 26; i++) {
      const mat = new THREE.SpriteMaterial({
        map: tex, color: 0xe8ecf2, transparent: true, opacity: 0, depthWrite: false,
      });
      const sp = new THREE.Sprite(mat);
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 1.1;
      sp.position.set(pos.x + Math.cos(a) * r, pos.y + 0.3 + Math.random() * 1.0, pos.z + Math.sin(a) * r);
      const s = 2.2 + Math.random() * 1.8;
      sp.scale.set(s, s, 1);
      this.scene.add(sp);
      puffs.push({
        sprite: sp, mat,
        vel: new THREE.Vector3(
          Math.cos(a) * (0.5 + Math.random() * 0.8),
          0.35 + Math.random() * 0.5,
          Math.sin(a) * (0.5 + Math.random() * 0.8)
        ),
        baseScale: s,
        phase: Math.random() * Math.PI * 2,
      });
    }
    this.smokeClouds.push({
      pos: pos.clone(),
      center: pos.clone().setY(pos.y + 1.6),
      radius: 1.6, maxRadius: 4.6,
      life: 14, maxLife: 14, age: 0, puffs,
    });
    this.audio.smokePop(this.audio.spatial(pos, this.player));
  }

  updateSmoke(dt) {
    for (let i = this.smokeClouds.length - 1; i >= 0; i--) {
      const c = this.smokeClouds[i];
      c.life -= dt;
      c.age += dt;
      c.radius = c.maxRadius * clamp(0.35 + c.age / 2.5, 0, 1);
      c.center.set(c.pos.x, c.pos.y + 1.6 + c.age * 0.12, c.pos.z);
      const fadeIn = clamp(c.age / 0.8, 0, 1);
      const fadeOut = clamp(c.life / 3.5, 0, 1);
      const opacity = 0.85 * fadeIn * fadeOut;
      for (const p of c.puffs) {
        p.sprite.position.addScaledVector(p.vel, dt);
        p.vel.multiplyScalar(Math.exp(-0.35 * dt));
        const s = p.baseScale * (1 + c.age * 0.22);
        p.sprite.scale.set(s, s, 1);
        p.mat.opacity = opacity * (0.75 + 0.25 * Math.sin(c.age * 1.7 + p.phase));
      }
      if (c.life <= 0) {
        for (const p of c.puffs) {
          this.scene.remove(p.sprite);
          p.mat.dispose();
        }
        this.smokeClouds.splice(i, 1);
      }
    }
  }

  clearSmoke() {
    for (const c of this.smokeClouds) {
      for (const p of c.puffs) {
        this.scene.remove(p.sprite);
        p.mat.dispose();
      }
    }
    this.smokeClouds.length = 0;
  }

  damageBarrel(barrel, amount, point) {
    if (!barrel || !barrel.alive) return;
    barrel.health -= amount;
    if (point) {
      this.effects.impact(point, new THREE.Vector3(0, 1, 0), 'metal');
      this.audio.impact('metal', this.audio.spatial(barrel.pos, this.player));
    }
    if (barrel.health <= 0) {
      const pos = barrel.pos.clone();
      this.map.removeBarrel(barrel);
      this.map.rebuildNav();
      this.physics.buildBroadphase(); // collider removed — refresh the grid
      this.explode(pos, {
        radius: barrel.blastRadius ?? 6,
        damage: barrel.blastDamage ?? 125,
        source: 'barrel',
        kind: barrel.kind ?? 'barrel',
      });
      if (this.mode === 'operation') this.operation.onPropDestroyed(barrel);
    }
  }

  /** Operation mode: all objectives done — roll the victory screen. */
  finishOperation() {
    this.victoryTimer = 4.5;
    this._victoryTitle = 'OPERATION COMPLETE';
    this._victorySub = 'EXFILTRATION SUCCESSFUL — BLACKSITE SECURED';
  }

  /** Extraction mode: ring held for six seconds — roll the victory screen. */
  finishExtraction() {
    this.victoryTimer = 4.5;
    this._victoryTitle = 'EXTRACTION COMPLETE';
    this._victorySub = 'BLACKSITE EXFILTRATED — MISSION ACCOMPLISHED';
  }

  _showVictory() {
    this.state = 'victory';
    this.input.enabled = false;
    this.input.exitLock();
    this.weapons.weaponRoot.visible = false;
    const acc = this.weapons.stats.shotsFired > 0
      ? Math.round((this.weapons.stats.shotsHit / this.weapons.stats.shotsFired) * 100)
      : 0;
    this.menus.showVictory({
      score: this.score,
      kills: this.kills,
      wave: this.manager.wave,
      accuracy: acc,
      headshots: this.headshots,
      timeSurvived: this.runTime,
      title: this._victoryTitle,
      sub: this._victorySub,
    });
  }

  // --- settings --------------------------------------------------------------------

  applySettings(s) {
    if (this.input) {
      this.input.sensitivity = s.sensitivity;
      this.input.invertY = s.invertY;
    }
    if (this.player) {
      this.player.baseFov = s.fov;
      this.player.traumaScale = s.reduceShake ? 0.3 : 1;
    }
    this.reduceShake = s.reduceShake;
    // difficulty: scales enemy damage and spawn pressure
    this.difficulty = s.difficulty ?? 'regular';
    const dmgScale = this.difficulty === 'recruit' ? 0.6 : this.difficulty === 'veteran' ? 1.35 : 1;
    const spawnScale = this.difficulty === 'recruit' ? 1.3 : this.difficulty === 'veteran' ? 0.8 : 1;
    if (this.manager) {
      this.manager.enemyCtx.damageScale = dmgScale;
      this.manager.spawnScale = spawnScale;
    }
    if (this.audio) {
      this.audio.setVolumes({
        master: s.volMaster,
        sfx: s.volSfx,
        music: s.volMusic,
        ambient: s.volSfx * 0.7,
      });
    }
    if (this.renderer && s.quality !== this.quality) this.setQuality(s.quality);
  }

  setQuality(q) {
    this.quality = q;
    const high = q === 'high';
    if (this.bloomPass) this.bloomPass.enabled = q !== 'low';
    this.renderer.setPixelRatio(
      high ? Math.min(window.devicePixelRatio, 1.75)
        : q === 'medium' ? Math.min(window.devicePixelRatio, 1.25)
        : 1
    );
    if (this.environment) this.environment.setQuality(q);
    if (this.composer) {
      const samples = high ? 4 : 0;
      for (const rt of [this.composer.renderTarget1, this.composer.renderTarget2]) {
        if (rt && rt.samples !== samples) {
          rt.samples = samples;
          rt.dispose();
        }
      }
    }
    this.onResize();
  }

  onResize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    // device pixel ratio can change when the window moves between displays
    const cap = this.quality === 'high' ? 1.75 : this.quality === 'medium' ? 1.25 : 1;
    const dpr = Math.min(window.devicePixelRatio || 1, cap);
    if (this.renderer.getPixelRatio() !== dpr) this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h);
    if (this.composer) this.composer.setSize(w, h);
    if (this.gradePass) this.gradePass.uniforms.uResolution.value.set(w, h);
    // keep the viewmodel camera projection in sync even while paused
    if (this.weapons) {
      this.weapons.viewCamera.aspect = this.camera.aspect;
      this.weapons.viewCamera.updateProjectionMatrix();
    }
  }

  // --- loop ------------------------------------------------------------------------

  update(dt) {
    // autopilot bot (demo reels / attract mode) drives the same input layer
    if (this.bot && this.bot.enabled && (this.state === 'playing' || this.state === 'dead')) {
      this.bot.update(dt);
    }
    // scripted demonstration director (stage 9, ?demo=1)
    if (this.demo && this.demo.active && this.state === 'playing') {
      this.demo.update(dt);
    }
    // sun occlusion for the lens flare (throttled raycast)
    this._sunTimer -= dt;
    if (this._sunTimer <= 0) {
      this._sunTimer = 0.25;
      const hit = this.physics.raycast(this.camera.position, SUN_DIR, 500);
      this.environment.sunOccluded = !!hit;
    }
    if (this.gradePass) this.gradePass.uniforms.uTime.value = this.time;

    switch (this.state) {
      case 'menu':
      case 'loading':
        this.menuT += dt * 0.06;
        this._updateMenuCamera();
        this.map.update(dt, this.time);
        this.effects.update(dt);
        break;
      case 'playing':
        this._updatePlaying(dt);
        break;
      case 'paused':
        break;
      case 'dead':
      case 'victory':
        this.map.update(dt, this.time);
        this.effects.update(dt);
        break;
    }
    this.environment.update(this.camera, dt);
    this.input.endFrame();
  }

  _updateMenuCamera() {
    const t = this.menuT;
    const r = 34;
    this.camera.position.set(Math.cos(t) * r, 10 + Math.sin(t * 0.7) * 2.5, Math.sin(t) * r - 2);
    this.camera.lookAt(2, 2.2, -4);
    if (this.camera.fov !== 60) {
      this.camera.fov = 60;
      this.camera.updateProjectionMatrix();
    }
  }

  _updatePlaying(dt) {
    this.runTime += dt;
    this.player.update(dt, this.input);
    this.weapons.update(dt);
    this.manager.update(dt);
    this.map.update(dt, this.time);
    this.effects.update(dt);
    this.updateSmoke(dt);
    if (this.mode === 'operation') this.operation.update(dt);
    if (this.mode === 'extraction') this.extraction.update(dt);
    if (this.victoryTimer > 0) {
      this.victoryTimer -= dt;
      if (this.victoryTimer <= 0) this._showVictory();
    }

    // combo decay
    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) this.combo = 1;
    }

    // chain explosions
    for (let i = this.pendingExplosions.length - 1; i >= 0; i--) {
      const p = this.pendingExplosions[i];
      p.t -= dt;
      if (p.t <= 0) {
        this.pendingExplosions.splice(i, 1);
        if (p.barrel.alive) this.damageBarrel(p.barrel, 999, p.barrel.pos);
      }
    }

    // low-health heartbeat
    if (this.player.alive && this.player.health < 35) {
      this._heartbeatTimer -= dt;
      if (this._heartbeatTimer <= 0) {
        this.audio.heartbeat();
        this._heartbeatTimer = 0.5 + (this.player.health / 100) * 0.6;
      }
    }

    // adaptive combat music
    this._musicTimer -= dt;
    if (this._musicTimer <= 0) {
      this._musicTimer = 0.4;
      const target = this.manager.waveActive
        ? clamp(0.2 + this.manager.aliveCount * 0.16, 0, 1)
        : 0.08;
      this.audio.setCombatIntensity(target);
    }

    // death sequence
    if (!this.player.alive) {
      this.deathTimer -= dt;
      if (this.deathTimer <= 0) this.finishDeath();
    }

    const objective = this.mode === 'operation' ? this.operation.getHudState()
      : this.mode === 'extraction' ? this.extraction.getHudState() : null;
    this.hud.update(dt, {
      player: this.player,
      weaponState: this.weapons.getHudState(),
      manager: this.manager,
      score: this.score,
      combo: this.combo,
      time: this.time,
      objective,
    });
  }

  render() {
    const showViewmodel = this.state === 'playing' || this.state === 'paused' || this.state === 'dead';
    this.viewPass.enabled = showViewmodel && this.weapons.weaponRoot.visible;
    this.composer.render();
  }

  /** Enable the autopilot bot (demo reels, attract mode, tests). */
  enableBot(skill) {
    if (!this.bot) this.bot = new Bot(this, skill);
    this.bot.enabled = true;
    if (this.hud) this.hud.setAutopilot(true);
  }

  disableBot() {
    if (this.bot) {
      this.bot.enabled = false;
      this.bot._clearVirtualInput(); // don't leave virtual keys held
    }
    if (this.hud) this.hud.setAutopilot(false);
  }

  // --- debug / test hooks ------------------------------------------------------------

  _installDebug() {
    window.__DEADZONE__ = this;
    this.debug = {
      start: () => { this.startRun(); this.input.exitLock(); },
      state: () => this.state,
      god: () => { this.player.spawnProtect = 99999; },
      ungod: () => { this.player.spawnProtect = 0; },
      teleport: (x, z, yaw = 0) => {
        this.player.position.set(x, 0.1, z);
        this.player.velocity.set(0, 0, 0);
        this.player.yaw = yaw;
      },
      look: (yaw, pitch = 0) => { this.player.yaw = yaw; this.player.pitch = pitch; },
      key: (code, down) => {
        window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code, bubbles: true }));
      },
      mouse: (button, down) => {
        this.input.mouseDown[button] = down;
        if (down) this.input.mousePressed[button] = true;
        else this.input.mouseReleased[button] = true;
      },
      spawnEnemy: (x, z, type = 'grunt') => {
        const e = new Enemy(ENEMY_TYPES[type], new THREE.Vector3(x, 0.05, z), this.manager.enemyCtx);
        this.manager.enemies.push(e);
        return e.id;
      },
      hurtPlayer: (n) => this.player.damage(n, null),
      killAllEnemies: () => {
        for (const e of this.manager.enemies) {
          if (e.alive) e.takeDamage(9999, 'body', e.position, new THREE.Vector3(0, 0, 1));
        }
      },
      setWave: (n) => { this.manager.startWave(n); },
      enableBot: (skill) => this.enableBot(skill),
      disableBot: () => this.disableBot(),
      /** Render one frame with a fixed dt — used by the video recorder. */
      frame: (dt = 1 / 60) => {
        this.time += dt;
        this.update(dt);
        this.render();
      },
      /** Advance the simulation deterministically without waiting on rendering. */
      step: (seconds, dt = 1 / 60) => {
        const n = Math.max(1, Math.ceil(seconds / dt));
        for (let i = 0; i < n; i++) {
          this.time += dt;
          this.update(dt);
        }
      },
      /** Snap the player's aim onto an enemy (used by tests). */
      aimAt: (id) => {
        const e = this.manager.enemies.find((x) => x.id === id && x.alive);
        if (!e) return false;
        const dx = e.position.x - this.player.position.x;
        const dz = e.position.z - this.player.position.z;
        this.player.yaw = Math.atan2(-dx, -dz);
        const dy = (e.position.y + 1.25) - this.camera.position.y;
        this.player.pitch = Math.atan2(dy, Math.hypot(dx, dz));
        return true;
      },
      /**
       * Front-sight alignment error in CSS pixels (stage 4 diagnostic).
       * Projects the weapon's front-sight anchor through the camera that
       * renders the weapon (viewCamera) and measures the offset from the
       * viewport center. Recoil and spread are zero at rest.
       */
      sightError: () => {
        const w = this.weapons;
        const anchor = w.model.sightAnchor;
        if (!anchor) return -1;
        const cam = w.viewCamera;
        const W = this.renderer.domElement.clientWidth;
        const H = this.renderer.domElement.clientHeight;
        w.weaponRoot.updateMatrixWorld(true);
        cam.updateMatrixWorld(true);
        const v = new THREE.Vector3();
        anchor.getWorldPosition(v).project(cam);
        return Math.hypot((v.x * W) / 2, (v.y * H) / 2);
      },
      info: () => ({
        state: this.state,
        hp: Math.round(this.player.health * 10) / 10,
        alive: this.player.alive,
        pos: this.player.position.toArray().map((v) => Math.round(v * 100) / 100),
        yaw: Math.round(this.player.yaw * 100) / 100,
        enemies: this.manager.aliveCount,
        wave: this.manager.wave,
        score: this.score,
        kills: this.kills,
        ammo: this.weapons.getHudState().ammo,
        weapon: this.weapons.current,
        grenades: this.weapons.grenades,
        onGround: this.player.body.onGround,
      }),
    };
  }
}
