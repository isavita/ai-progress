// ---------------------------------------------------------------------------
// EnemyManager — owns all enemies: wave-based spawning at map spawn points,
// hit raycasts against enemy hitboxes, hearing (gunshot alerts), explosion
// damage, local separation steering, and corpse cleanup.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import { Enemy, ENEMY_TYPES } from './enemy.js';
import { clamp, rand, pick } from '../core/utils.js';

export class EnemyManager {
  constructor(ctx) {
    // ctx: { scene, physics, navGrid, audio, effects, player, spawnPoints, textures,
    //        onEnemyKilled, onBarrelDamaged, onWaveStart, onWaveCleared, onPickup }
    this.ctx = ctx;
    this.enemies = [];
    this.pickups = [];
    this.time = 0;
    this._raycaster = new THREE.Raycaster();
    this._ray = new THREE.Ray();
    this._pickupGeo = new THREE.BoxGeometry(0.34, 0.22, 0.34);

    this.enemyCtx = {
      scene: ctx.scene,
      physics: ctx.physics,
      navGrid: ctx.navGrid,
      audio: ctx.audio,
      effects: ctx.effects,
      player: ctx.player,
      textures: ctx.textures,
      smokeClouds: ctx.smokeClouds,
      manager: this,
      time: 0,
      damageScale: 1,
    };

    this.wave = 0;
    this.waveActive = false;
    this.intermissionT = 0;
    this.killsThisWave = 0;
    this.killsNeeded = 0;
    this.targetAlive = 3;
    this.spawnInterval = 1.5;
    this.spawnTimer = 0;
    this.spawnScale = 1;
    this.totalKills = 0;
    this.enabled = true;
    // predefined cover positions; occupiedBy prevents shared occupation
    this.coverPoints = (ctx.coverPoints ?? []).map((c) => ({ ...c, occupiedBy: null }));
    // chance to relocate to cover when a burst ends
    this.coverRelocateChance = 0.45;
  }

  /**
   * Claim the nearest free cover position for an enemy. Releases any point
   * the enemy already holds. Only positions whose observation point can see
   * the player are eligible, so soldiers never take cover they cannot
   * fight from. Returns the claimed point or null.
   */
  claimCover(enemy, maxDist = 10) {
    this.releaseCover(enemy);
    const player = this.ctx.player;
    const eye = player.camera.position;
    let best = null, bestD = maxDist;
    for (const c of this.coverPoints) {
      if (c.occupiedBy !== null) continue;
      const d = Math.hypot(c.x - enemy.position.x, c.z - enemy.position.z);
      if (d >= bestD) continue;
      // the observation position must have line of sight to the player
      const from = new THREE.Vector3(c.ox ?? c.x, 1.5, c.oz ?? c.z);
      if (!this.ctx.physics.lineOfSight(from, eye)) continue;
      bestD = d;
      best = c;
    }
    if (best) {
      best.occupiedBy = enemy.id;
      enemy.coverPoint = best;
    }
    return best;
  }

  /** Release an enemy's cover claim (death, despawn, relocate). */
  releaseCover(enemy) {
    if (enemy.coverPoint) {
      if (enemy.coverPoint.occupiedBy === enemy.id) enemy.coverPoint.occupiedBy = null;
      enemy.coverPoint = null;
    }
  }

  /** Free every cover claim (restart / clear). */
  resetCover() {
    for (const c of this.coverPoints) c.occupiedBy = null;
  }

  get aliveCount() {
    let n = 0;
    for (const e of this.enemies) if (e.alive) n++;
    return n;
  }

  startWave(n) {
    this.wave = n;
    this.killsThisWave = 0;
    this.killsNeeded = 5 + n * 3;
    this.targetAlive = Math.min(2 + n, 9);
    this.spawnInterval = Math.max(0.65, 1.6 - n * 0.06) * (this.spawnScale ?? 1);
    this.spawnTimer = 0.8;
    this.waveActive = true;
    this.ctx.audio.waveStart(n);
    if (this.ctx.onWaveStart) this.ctx.onWaveStart(n);
    // boss wave: a juggernaut leads every fifth wave
    if (n % 5 === 0) this.spawnBoss();
  }

  /** Spawn a boss juggernaut at a spawn point far from the player. */
  spawnBoss() {
    const sp = this._pickSpawnPoint();
    return this.spawnAt('juggernaut', sp.x, sp.z);
  }

  /** Spawn a specific enemy type at an explicit position (operation mode). */
  spawnAt(typeId, x, z) {
    const type = ENEMY_TYPES[typeId] ?? ENEMY_TYPES.grunt;
    const pos = new THREE.Vector3(x, 0.05, z);
    const enemy = new Enemy(type, pos, this.enemyCtx);
    this.enemies.push(enemy);
    this.ctx.effects.spawnBeacon(pos);
    if (type.boss && this.ctx.onBossSpawn) this.ctx.onBossSpawn(enemy);
    return enemy;
  }

  reset() {
    this.clearEnemies();
    this.wave = 0;
    this.waveActive = false;
    this.totalKills = 0;
    this.startWave(1);
  }

  clearEnemies() {
    for (const e of this.enemies) e.dispose();
    this.enemies.length = 0;
    this.clearPickups();
    this.resetCover();
  }

  clearPickups() {
    for (const p of this.pickups) this._disposePickup(p);
    this.pickups.length = 0;
  }

  _pickType() {
    const w = this.wave;
    const roll = Math.random();
    if (w >= 4 && roll < 0.15) return ENEMY_TYPES.heavy;
    if (w >= 3 && roll < 0.15 + 0.13) return ENEMY_TYPES.marksman;
    if (w >= 2 && roll < 0.28 + 0.32) return ENEMY_TYPES.rusher;
    return ENEMY_TYPES.grunt;
  }

  /** Enemies lose track of the player (used on respawn). */
  resetThreat() {
    for (const e of this.enemies) {
      if (!e.alive) continue;
      e.canSeePlayer = false;
      e.lastKnownPos = null;
      e._setState('patrol');
      e._pickPatrolPoint();
    }
  }

  _pickSpawnPoint() {
    const player = this.ctx.player;
    const pts = this.ctx.spawnPoints;
    const eye = player.camera.position;
    const candidates = [];
    for (const p of pts) {
      const d = Math.hypot(p.x - player.position.x, p.z - player.position.z);
      if (d < 16) continue;
      const visible = !this.ctx.physics.lineOfSight(eye, new THREE.Vector3(p.x, 1.6, p.z));
      candidates.push({ p, d, visible });
    }
    if (candidates.length === 0) return pick(pts);
    // prefer spawns the player cannot see, then farthest
    const hidden = candidates.filter((c) => c.visible);
    const pool = hidden.length > 0 ? hidden : candidates;
    pool.sort((a, b) => b.d - a.d);
    const top = pool.slice(0, Math.min(4, pool.length));
    return pick(top).p;
  }

  spawnOne() {
    const type = this._pickType();
    const sp = this._pickSpawnPoint();
    const pos = new THREE.Vector3(sp.x, 0.05, sp.z);
    const enemy = new Enemy(type, pos, this.enemyCtx);
    // wave scaling after wave 5
    if (this.wave > 5) {
      const scale = 1 + (this.wave - 5) * 0.08;
      enemy.maxHp *= scale;
      enemy.hp = enemy.maxHp;
    }
    this.enemies.push(enemy);
    this.ctx.effects.spawnBeacon(pos);
    return enemy;
  }

  update(dt) {
    this.time += dt;
    this.enemyCtx.time = this.time;
    if (!this.enabled) return;

    // stage 8: flag distant enemies so they can throttle animation updates
    const p = this.enemyCtx.player ? this.enemyCtx.player.position : null;
    for (const e of this.enemies) {
      let far = false;
      if (p && e.alive) {
        const dx = e.position.x - p.x;
        const dz = e.position.z - p.z;
        far = dx * dx + dz * dz > 70 * 70;
      }
      e.update(dt, this.time, far);
    }

    // local separation so soldiers don't stack into one another
    for (let i = 0; i < this.enemies.length; i++) {
      const a = this.enemies[i];
      if (!a.alive) continue;
      for (let j = i + 1; j < this.enemies.length; j++) {
        const b = this.enemies[j];
        if (!b.alive) continue;
        const dx = b.position.x - a.position.x;
        const dz = b.position.z - a.position.z;
        const d = Math.hypot(dx, dz);
        const minD = (a.body.radius + b.body.radius) * 1.1;
        if (d > 0.001 && d < minD) {
          const push = (minD - d) * 0.5;
          const nx = dx / d, nz = dz / d;
          a.position.x -= nx * push;
          a.position.z -= nz * push;
          b.position.x += nx * push;
          b.position.z += nz * push;
        }
      }
    }

    // corpse cleanup
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      if (this.enemies[i].removeMe) {
        this.enemies[i].dispose();
        this.enemies.splice(i, 1);
      }
    }

    this._updatePickups(dt);

    // wave director
    if (this.waveActive) {
      this.spawnTimer -= dt;
      if (this.aliveCount < this.targetAlive && this.spawnTimer <= 0) {
        this.spawnOne();
        this.spawnTimer = this.spawnInterval * rand(0.7, 1.3);
      }
      if (this.killsThisWave >= this.killsNeeded) {
        this.waveActive = false;
        this.intermissionT = 6;
        if (this.ctx.onWaveCleared) this.ctx.onWaveCleared(this.wave);
      }
    } else if (this.wave > 0) {
      this.intermissionT -= dt;
      if (this.intermissionT <= 0) this.startWave(this.wave + 1);
    }
  }

  /** Nearest enemy hitbox intersected by the ray, within maxDist. */
  raycastEnemies(origin, dir, maxDist) {
    this._raycaster.set(origin, dir);
    this._raycaster.near = 0;
    this._raycaster.far = maxDist;
    let best = null;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      e.group.updateMatrixWorld(true);
      const hits = this._raycaster.intersectObjects(e.model.hitboxes, false);
      if (hits.length > 0) {
        const h = hits[0];
        if (h.distance <= maxDist && (!best || h.distance < best.dist)) {
          best = {
            dist: h.distance,
            point: h.point.clone(),
            enemy: e,
            part: h.object.userData.part || 'body',
          };
        }
      }
    }
    return best;
  }

  damageEnemy(enemy, amount, part, point, dir, weaponId) {
    if (!enemy || !enemy.alive) return { killed: false, headshot: false };
    enemy.lastWeaponId = weaponId;
    const res = enemy.takeDamage(amount, part, point, dir);
    return { ...res, weaponId };
  }

  onEnemyKilled(enemy, info) {
    this.killsThisWave++;
    this.totalKills++;
    // care-package drops keep the arena flow going
    const roll = Math.random();
    if (roll < 0.10) this._dropPickup('health', enemy.position);
    else if (roll < 0.24) this._dropPickup('ammo', enemy.position);
    if (this.ctx.onEnemyKilled) this.ctx.onEnemyKilled(enemy, info);
  }

  // --- pickups -----------------------------------------------------------------

  _dropPickup(kind, pos) {
    const isHealth = kind === 'health';
    const color = isHealth ? 0x2e8a3e : 0xb08a2e;
    const group = new THREE.Group();
    const boxMat = new THREE.MeshStandardMaterial({
      color, emissive: color, emissiveIntensity: 0.55, roughness: 0.5, metalness: 0.2,
    });
    const box = new THREE.Mesh(this._pickupGeo, boxMat);
    box.castShadow = true;
    group.add(box);
    let iconMat = null;
    if (this.ctx.textures) {
      iconMat = new THREE.SpriteMaterial({
        map: this.ctx.textures.sprite(isHealth ? 'pickupHealth' : 'pickupAmmo'),
        transparent: true, depthWrite: false,
      });
      const icon = new THREE.Sprite(iconMat);
      icon.scale.setScalar(0.34);
      icon.position.y = 0.40;
      group.add(icon);
    }
    const p = {
      kind, group, boxMat, iconMat,
      pos: new THREE.Vector3(pos.x, 0, pos.z),
      baseY: 0.28, life: 25, seed: Math.random() * 10,
    };
    group.position.set(pos.x, p.baseY, pos.z);
    this.ctx.scene.add(group);
    this.pickups.push(p);
  }

  _disposePickup(p) {
    this.ctx.scene.remove(p.group);
    p.boxMat.dispose();
    if (p.iconMat) p.iconMat.dispose();
  }

  _updatePickups(dt) {
    const pl = this.ctx.player;
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const p = this.pickups[i];
      p.life -= dt;
      p.group.position.y = p.baseY + Math.sin(this.time * 2.5 + p.seed) * 0.07;
      p.group.rotation.y += dt * 1.6;
      // blink faster when about to despawn
      p.boxMat.emissiveIntensity = p.life < 5
        ? 0.3 + Math.abs(Math.sin(this.time * 8)) * 0.6
        : 0.55;
      if (p.life <= 0) {
        this._disposePickup(p);
        this.pickups.splice(i, 1);
        continue;
      }
      if (pl.alive) {
        const d = Math.hypot(pl.position.x - p.pos.x, pl.position.z - p.pos.z);
        if (d < 1.4 && Math.abs(pl.position.y - p.pos.y) < 2) {
          // onPickup returns false when the player can't use it (e.g. full HP)
          if (this.ctx.onPickup && this.ctx.onPickup(p.kind, p.pos)) {
            this._disposePickup(p);
            this.pickups.splice(i, 1);
          }
        }
      }
    }
  }

  damageBarrel(barrel, amount, point) {
    if (this.ctx.onBarrelDamaged) this.ctx.onBarrelDamaged(barrel, amount, point);
  }

  /** Gunshot hearing: enemies within radius investigate. */
  alertEnemies(pos, radius) {
    for (const e of this.enemies) {
      if (!e.alive) continue;
      const d = Math.hypot(e.position.x - pos.x, e.position.z - pos.z);
      if (d < radius) e.hearGunshot(pos);
    }
  }

  /** Explosion damage against enemies with LOS check + distance falloff. */
  explosionDamage(pos, radius, maxDamage, weaponLabel = 'grenade') {
    const results = [];
    for (const e of this.enemies) {
      if (!e.alive) continue;
      const chest = new THREE.Vector3(e.position.x, e.position.y + 1.0, e.position.z);
      const d = chest.distanceTo(pos);
      if (d > radius) continue;
      const from = pos.clone();
      from.y += 0.4;
      if (!this.ctx.physics.lineOfSight(from, chest)) continue;
      const dmg = maxDamage * Math.pow(clamp(1 - d / radius, 0, 1), 1.15);
      const dir = chest.clone().sub(pos).normalize();
      e.lastWeaponId = weaponLabel;
      const res = e.takeDamage(dmg, 'body', chest, dir);
      results.push({ enemy: e, damage: dmg, killed: res.killed });
    }
    return results;
  }
}
