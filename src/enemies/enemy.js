// ---------------------------------------------------------------------------
// Enemy — a procedural low-poly soldier with a finite-state-machine brain
// (patrol / alert / chase / attack / search / dead), grid-A* navigation,
// line-of-sight perception, burst-fire combat and a death animation.
// Decision (FSM) / steering (seek + separation) / pathing (A*) are separate.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import { clamp, damp, rand, angleDelta } from '../core/utils.js';

export const ENEMY_TYPES = {
  grunt: {
    id: 'grunt', label: 'GRUNT', hp: 100, speed: 3.15, scale: 1.0,
    uniform: 0x6b6f5a, vest: 0x393d33, skin: 0x8a6a52,
    weapon: 'rifle', damage: 9, burst: 4, burstGap: 0.115, cooldown: [0.75, 1.35],
    viewRange: 52, preferredRange: [10, 30], spread: 0.03, reaction: 0.42,
    score: 100, turnSpeed: 5.5,
  },
  rusher: {
    id: 'rusher', label: 'RUSHER', hp: 75, speed: 4.5, scale: 0.94,
    uniform: 0x7a4038, vest: 0x2e2422, skin: 0x8a6a52,
    weapon: 'smg', damage: 5.5, burst: 6, burstGap: 0.085, cooldown: [0.5, 0.95],
    viewRange: 44, preferredRange: [3, 13], spread: 0.045, reaction: 0.28,
    score: 150, turnSpeed: 7.5,
  },
  heavy: {
    id: 'heavy', label: 'HEAVY', hp: 240, speed: 2.25, scale: 1.18,
    uniform: 0x3d4a3a, vest: 0x222820, skin: 0x7a5a44,
    weapon: 'heavy', damage: 11, burst: 8, burstGap: 0.1, cooldown: [1.0, 1.7],
    viewRange: 58, preferredRange: [14, 36], spread: 0.038, reaction: 0.55,
    score: 300, turnSpeed: 3.8,
  },
};

let _enemyId = 0;

function buildSoldierModel(type) {
  const g = new THREE.Group();
  const mats = {
    uniform: new THREE.MeshStandardMaterial({ color: type.uniform, roughness: 0.92, metalness: 0.02 }),
    vest: new THREE.MeshStandardMaterial({ color: type.vest, roughness: 0.8, metalness: 0.1 }),
    skin: new THREE.MeshStandardMaterial({ color: type.skin, roughness: 0.9 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x1c1e22, roughness: 0.7, metalness: 0.3 }),
    gunmetal: new THREE.MeshStandardMaterial({ color: 0x26282e, roughness: 0.4, metalness: 0.8 }),
    visor: new THREE.MeshStandardMaterial({ color: 0x0a0c10, roughness: 0.25, metalness: 0.6, emissive: 0x223344, emissiveIntensity: 0.6 }),
  };
  const box = (w, h, d, mat, x, y, z, parent = g) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  // legs (pivot groups at the hip for walk animation)
  const legL = new THREE.Group();
  legL.position.set(-0.11, 0.92, 0);
  const legR = new THREE.Group();
  legR.position.set(0.11, 0.92, 0);
  g.add(legL, legR);
  box(0.17, 0.86, 0.19, mats.uniform, 0, -0.43, 0, legL);
  box(0.17, 0.86, 0.19, mats.uniform, 0, -0.43, 0, legR);
  box(0.19, 0.12, 0.28, mats.dark, 0, -0.86, 0.04, legL); // boots
  box(0.19, 0.12, 0.28, mats.dark, 0, -0.86, 0.04, legR);

  // torso + vest
  box(0.44, 0.56, 0.26, mats.uniform, 0, 1.2, 0);
  box(0.48, 0.42, 0.32, mats.vest, 0, 1.24, 0);
  box(0.2, 0.14, 0.1, mats.dark, -0.14, 1.28, 0.19); // pouches
  box(0.2, 0.14, 0.1, mats.dark, 0.14, 1.28, 0.19);
  box(0.3, 0.1, 0.2, mats.vest, 0, 1.47, 0); // shoulders

  // head + helmet (model faces +Z)
  const head = new THREE.Group();
  head.position.set(0, 1.56, 0);
  g.add(head);
  box(0.2, 0.22, 0.22, mats.skin, 0, 0, 0, head);
  box(0.25, 0.11, 0.27, mats.vest, 0, 0.13, 0, head);       // helmet
  box(0.21, 0.07, 0.05, mats.visor, 0, 0.02, 0.12, head);   // visor/goggles
  box(0.06, 0.08, 0.06, mats.dark, 0.13, 0.02, 0, head);    // headset

  // arms (pivot at shoulders)
  const armL = new THREE.Group();
  armL.position.set(-0.28, 1.42, 0);
  const armR = new THREE.Group();
  armR.position.set(0.28, 1.42, 0);
  g.add(armL, armR);
  box(0.13, 0.52, 0.15, mats.uniform, 0, -0.26, 0, armL);
  box(0.13, 0.52, 0.15, mats.uniform, 0, -0.26, 0, armR);
  box(0.11, 0.12, 0.12, mats.dark, 0, -0.55, 0, armL); // gloves
  box(0.11, 0.12, 0.12, mats.dark, 0, -0.55, 0, armR);

  // weapon held forward (+Z), attached to the right arm
  const gun = new THREE.Group();
  gun.position.set(0, -0.5, 0.18);
  armR.add(gun);
  const gunLen = type.weapon === 'heavy' ? 0.75 : type.weapon === 'smg' ? 0.45 : 0.6;
  box(0.07, 0.1, gunLen, mats.gunmetal, 0, 0, gunLen / 2, gun);
  box(0.04, 0.04, gunLen * 0.5, mats.dark, 0, 0.02, gunLen + gunLen * 0.2, gun);
  box(0.05, 0.14, 0.08, mats.dark, 0, -0.1, gunLen * 0.35, gun); // mag
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.02, gunLen + gunLen * 0.45);
  gun.add(muzzle);

  // aim pose: right arm forward, left arm supporting
  armR.rotation.x = -1.35;
  armL.rotation.x = -1.15;
  armL.rotation.z = 0.35;

  // hitboxes (invisible but raycastable)
  const hitMat = new THREE.MeshBasicMaterial({ visible: false });
  const hitboxes = [];
  const addHitbox = (w, h, d, y, part) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), hitMat);
    m.position.set(0, y, 0);
    m.userData.part = part;
    g.add(m);
    hitboxes.push(m);
    return m;
  };
  addHitbox(0.3, 0.3, 0.32, 1.62, 'head');
  addHitbox(0.56, 0.66, 0.4, 1.2, 'body');
  addHitbox(0.66, 0.92, 0.34, 0.46, 'limbs');

  g.scale.setScalar(type.scale);
  return { group: g, mats, legL, legR, armL, armR, head, muzzle, hitboxes, gun };
}

export class Enemy {
  constructor(type, position, ctx) {
    this.id = ++_enemyId;
    this.type = type;
    this.ctx = ctx; // { scene, physics, navGrid, audio, effects, player, manager }
    this.maxHp = type.hp;
    this.hp = type.hp;
    this.alive = true;
    this.state = 'patrol';
    this.stateT = 0;

    this.position = position.clone();
    this.position.y = 0.05;
    this.velocity = new THREE.Vector3();
    this.body = {
      pos: this.position, vel: this.velocity,
      radius: 0.38 * type.scale, height: 1.8 * type.scale,
      stepHeight: 0.5, onGround: false,
    };
    this.yaw = rand(0, Math.PI * 2);
    this.aimYaw = this.yaw;

    const model = buildSoldierModel(type);
    this.model = model;
    this.group = model.group;
    this.group.position.copy(this.position);
    ctx.scene.add(this.group);
    for (const hb of model.hitboxes) hb.userData.enemy = this;

    // perception
    this.canSeePlayer = false;
    this.lastKnownPos = null;
    this.lastSeenTime = -99;
    this.aimTime = 0;
    this._perceptionTimer = rand(0, 0.15);

    // pathing
    this.path = null;
    this.pathIndex = 0;
    this.repathTimer = 0;
    this.stuckTimer = 0;
    this._lastPos = this.position.clone();

    // combat
    this.burstLeft = 0;
    this.burstTimer = 0;
    this.cooldownTimer = rand(0.3, 1.0);
    this.strafeDir = Math.random() > 0.5 ? 1 : -1;
    this.strafeTimer = rand(0.8, 1.8);
    this.flinchT = 0;
    this.spawnProtect = 0.6;
    this.lastShotTime = -99;
    this.lastWeaponId = 'rifle';

    // animation
    this.walkPhase = rand(0, Math.PI * 2);
    this.deathT = 0;
    this.removeMe = false;

    // patrol
    this.patrolWait = rand(0, 1);
    this._pickPatrolPoint();
  }

  get eyePos() {
    return new THREE.Vector3(this.position.x, this.position.y + 1.55 * this.type.scale, this.position.z);
  }

  get forward() {
    return new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
  }

  _pickPatrolPoint() {
    const nav = this.ctx.navGrid;
    const B = 30;
    for (let i = 0; i < 12; i++) {
      const x = rand(-B, B), z = rand(-B, B);
      if (!nav.isBlockedWorld(x, z) && Math.hypot(x - this.position.x, z - this.position.z) > 6) {
        this.patrolPoint = { x, z };
        this.path = null;
        return;
      }
    }
    this.patrolPoint = { x: this.position.x + rand(-5, 5), z: this.position.z + rand(-5, 5) };
    this.path = null;
  }

  /** Called by the manager when the player fires unsuppressed nearby. */
  hearGunshot(pos) {
    if (!this.alive) return;
    if (this.state === 'patrol' || this.state === 'search') {
      this.lastKnownPos = { x: pos.x, z: pos.z };
      this._setState('search');
    } else if (this.state === 'chase' || this.state === 'attack') {
      // already engaged; sharpen the last known position
      if (!this.canSeePlayer) this.lastKnownPos = { x: pos.x, z: pos.z };
    }
  }

  _setState(s) {
    if (this.state === s) return;
    this.state = s;
    this.stateT = 0;
    if (s === 'chase' || s === 'search') this.path = null;
    if (s === 'attack') {
      this.burstLeft = 0;
      this.cooldownTimer = rand(0.15, 0.4);
    }
    if (s === 'alert') {
      this.aimTime = 0;
      this.ctx.audio.enemyAlert(this.ctx.audio.spatial(this.position, this.ctx.player));
    }
  }

  update(dt, time) {
    if (!this.alive) {
      this._updateDeath(dt);
      return;
    }
    this.stateT += dt;
    if (this.spawnProtect > 0) this.spawnProtect -= dt;
    if (this.flinchT > 0) this.flinchT -= dt;

    this._updatePerception(dt);
    this._updateBrain(dt);
    this._updateMovement(dt);
    this._updateCombat(dt);
    this._updateAnimation(dt);

    this.group.position.copy(this.position);
    this.group.rotation.y = this.yaw;
  }

  // --- perception -----------------------------------------------------------

  _updatePerception(dt) {
    this._perceptionTimer -= dt;
    if (this._perceptionTimer > 0) return;
    this._perceptionTimer = 0.12 + rand(0, 0.08);
    const player = this.ctx.player;
    if (!player.alive) {
      this.canSeePlayer = false;
      return;
    }
    const eye = this.eyePos;
    const target = player.camera.position;
    const dx = target.x - eye.x, dz = target.z - eye.z;
    const dist = Math.hypot(dx, dz);
    let sees = false;
    if (dist < this.type.viewRange) {
      const fwd = this.forward;
      const dot = (dx * fwd.x + dz * fwd.z) / (dist || 1);
      const inFov = dot > 0.2 || dist < 4; // ~156° cone, plus close awareness
      if (inFov) {
        sees = this.ctx.physics.lineOfSight(eye, target);
      }
    }
    if (sees) {
      if (!this.canSeePlayer && (this.state === 'patrol' || this.state === 'search')) {
        this._setState('alert');
      }
      this.canSeePlayer = true;
      this.lastKnownPos = { x: player.position.x, z: player.position.z };
      this.lastSeenTime = this.ctx.time;
    } else {
      this.canSeePlayer = false;
    }
  }

  // --- decision (FSM) --------------------------------------------------------

  _updateBrain(dt) {
    const player = this.ctx.player;
    switch (this.state) {
      case 'patrol': {
        if (this.canSeePlayer) { this._setState('alert'); break; }
        if (!this.patrolPoint) { this._pickPatrolPoint(); break; }
        this.patrolWait -= dt; // always tick down so the agent never deadlocks
        const d = Math.hypot(this.patrolPoint.x - this.position.x, this.patrolPoint.z - this.position.z);
        if (d < 1.0 && this.patrolWait <= 0) {
          this.patrolWait = rand(1.5, 4); // pause at the waypoint before moving on
          this._pickPatrolPoint();
        }
        break;
      }
      case 'alert': {
        // stop and face the threat during the reaction window
        this.aimYaw = Math.atan2(
          (this.lastKnownPos?.x ?? player.position.x) - this.position.x,
          (this.lastKnownPos?.z ?? player.position.z) - this.position.z
        );
        if (this.stateT > this.type.reaction) {
          this._setState(this.canSeePlayer ? 'attack' : 'chase');
        }
        break;
      }
      case 'chase': {
        if (this.canSeePlayer && this._distToPlayer() < this.type.viewRange) {
          this._setState('attack');
          break;
        }
        if (!this.lastKnownPos) { this._setState('patrol'); break; }
        const d = Math.hypot(this.lastKnownPos.x - this.position.x, this.lastKnownPos.z - this.position.z);
        if (d < 1.2) {
          if (this.ctx.time - this.lastSeenTime > 2.5) this._setState('search');
        }
        if (this.ctx.time - this.lastSeenTime > 12) this._setState('patrol');
        break;
      }
      case 'attack': {
        if (!player.alive) { this._setState('patrol'); break; }
        if (this.canSeePlayer) {
          this.aimTime += dt;
          this.lastKnownPos = { x: player.position.x, z: player.position.z };
          this.lastSeenTime = this.ctx.time;
        } else if (this.ctx.time - this.lastSeenTime > 1.4) {
          this._setState('chase');
        }
        break;
      }
      case 'search': {
        if (this.canSeePlayer) { this._setState('alert'); break; }
        if (!this.lastKnownPos) { this._setState('patrol'); break; }
        const d = Math.hypot(this.lastKnownPos.x - this.position.x, this.lastKnownPos.z - this.position.z);
        if (d < 1.2) {
          // arrived: look around, then resume patrol
          this.aimYaw += dt * 1.6;
          if (this.stateT > 3.5) this._setState('patrol');
        }
        if (this.stateT > 14) this._setState('patrol');
        break;
      }
    }
  }

  _distToPlayer() {
    const p = this.ctx.player.position;
    return Math.hypot(p.x - this.position.x, p.z - this.position.z);
  }

  // --- steering + pathing ----------------------------------------------------

  _updateMovement(dt) {
    const speed = this.type.speed * (this.flinchT > 0 ? 0.45 : 1);
    let moveX = 0, moveZ = 0;
    let moving = false;

    if (this.state === 'patrol' && this.patrolPoint && this.patrolWait <= 0) {
      this._followPath(this.patrolPoint, dt, speed * 0.55);
      moving = true;
    } else if (this.state === 'chase' && this.lastKnownPos) {
      this._followPath(this.lastKnownPos, dt, speed);
      moving = true;
    } else if (this.state === 'search' && this.lastKnownPos) {
      const d = Math.hypot(this.lastKnownPos.x - this.position.x, this.lastKnownPos.z - this.position.z);
      if (d > 1.2) {
        this._followPath(this.lastKnownPos, dt, speed * 0.8);
        moving = true;
      }
    } else if (this.state === 'attack') {
      // combat footwork: hold preferred range + strafe
      const player = this.ctx.player;
      const dx = player.position.x - this.position.x;
      const dz = player.position.z - this.position.z;
      const dist = Math.hypot(dx, dz) || 1;
      const [rmin, rmax] = this.type.preferredRange;
      if (dist > rmax) {
        // too far away: close in via A* so walls/windows don't block the approach
        this._followPath({ x: player.position.x, z: player.position.z }, dt, speed);
        this.aimYaw = Math.atan2(dx, dz); // keep facing the player while moving
        moving = true;
      } else {
        const nx = dx / dist, nz = dz / dist;
        const fwd = dist < rmin ? -1 : 0;
        this.strafeTimer -= dt;
        if (this.strafeTimer <= 0) {
          this.strafeTimer = rand(0.7, 1.8);
          this.strafeDir *= -1;
          if (Math.random() < 0.25) this.strafeDir = 0;
          else if (this.strafeDir === 0) this.strafeDir = Math.random() > 0.5 ? 1 : -1;
        }
        const strafe = this.strafeDir * 0.75;
        moveX = nx * fwd + -nz * strafe;
        moveZ = nz * fwd + nx * strafe;
        const len = Math.hypot(moveX, moveZ);
        if (len > 0.01) {
          moveX /= len; moveZ /= len;
          const sp = speed * (fwd !== 0 ? 0.85 : 0.6);
          this.velocity.x = damp(this.velocity.x, moveX * sp, 8, dt);
          this.velocity.z = damp(this.velocity.z, moveZ * sp, 8, dt);
          moving = true;
        }
        // face the player
        this.aimYaw = Math.atan2(dx, dz);
      }
    } else if (this.state === 'alert' || (this.state === 'search' && this.stateT > 0)) {
      if (this.state === 'alert' || this.state === 'search') {
        // face last known position while standing
        if (this.lastKnownPos) {
          this.aimYaw = Math.atan2(this.lastKnownPos.x - this.position.x, this.lastKnownPos.z - this.position.z);
        }
      }
    }

    if (!moving) {
      this.velocity.x = damp(this.velocity.x, 0, 10, dt);
      this.velocity.z = damp(this.velocity.z, 0, 10, dt);
    }

    // gravity + collision
    this.velocity.y -= 23 * dt;
    if (this.body.onGround && this.velocity.y < 0) this.velocity.y = -2;
    this.ctx.physics.moveBody(this.body, dt);

    // turn toward aim yaw
    const turn = this.type.turnSpeed * dt;
    const delta = angleDelta(this.yaw, this.aimYaw);
    this.yaw += clamp(delta, -turn, turn);

    // stuck detection
    const moved = Math.hypot(this.position.x - this._lastPos.x, this.position.z - this._lastPos.z);
    if (moving && moved < 0.02) {
      this.stuckTimer += dt;
      if (this.stuckTimer > 0.9) {
        this.stuckTimer = 0;
        this.path = null;
        this.repathTimer = 0;
        if (this.state === 'patrol') this._pickPatrolPoint();
        else if (this.state === 'attack') this._setState('chase'); // path around the obstacle
      }
    } else {
      this.stuckTimer = 0;
    }
    this._lastPos.copy(this.position);
  }

  /** Follow an A* path to target {x,z}; repaths on a timer. */
  _followPath(target, dt, speed) {
    this.repathTimer -= dt;
    const targetMoved = !this._pathTarget ||
      Math.hypot(target.x - this._pathTarget.x, target.z - this._pathTarget.z) > 2.0;
    if (!this.path || this.repathTimer <= 0 || targetMoved) {
      this.repathTimer = rand(0.5, 0.9);
      this._pathTarget = { x: target.x, z: target.z };
      const path = this.ctx.navGrid.findPath(this.position.x, this.position.z, target.x, target.z);
      if (path && path.length > 0) {
        this.path = path;
        this.pathIndex = path.length > 1 ? 1 : 0;
      } else {
        this.path = null;
      }
    }

    let wx = target.x, wz = target.z;
    if (this.path && this.pathIndex < this.path.length) {
      const wp = this.path[this.pathIndex];
      wx = wp.x; wz = wp.z;
      const d = Math.hypot(wx - this.position.x, wz - this.position.z);
      if (d < 0.55 && this.pathIndex < this.path.length - 1) {
        this.pathIndex++;
      }
    }
    const dx = wx - this.position.x;
    const dz = wz - this.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 0.05) {
      const sp = speed * clamp(dist / 1.2, 0.35, 1); // arrive slowdown
      this.velocity.x = damp(this.velocity.x, (dx / dist) * sp, 9, dt);
      this.velocity.z = damp(this.velocity.z, (dz / dist) * sp, 9, dt);
      this.aimYaw = Math.atan2(dx, dz);
    }
  }

  // --- combat -----------------------------------------------------------------

  _updateCombat(dt) {
    if (this.state !== 'attack' || !this.canSeePlayer || this.spawnProtect > 0) return;
    const player = this.ctx.player;
    if (!player.alive) return;

    // only fire when roughly aimed at the player
    const dx = player.position.x - this.position.x;
    const dz = player.position.z - this.position.z;
    const targetYaw = Math.atan2(dx, dz);
    const aimError = Math.abs(angleDelta(this.yaw, targetYaw));
    if (aimError > 0.14) return;
    if (this.aimTime < this.type.reaction) return;

    this.cooldownTimer -= dt;
    if (this.burstLeft > 0) {
      this.burstTimer -= dt;
      if (this.burstTimer <= 0) {
        this.burstTimer = this.type.burstGap;
        this.burstLeft--;
        this._shoot();
        if (this.burstLeft === 0) {
          this.cooldownTimer = rand(this.type.cooldown[0], this.type.cooldown[1]);
        }
      }
    } else if (this.cooldownTimer <= 0) {
      this.burstLeft = this.type.burst;
      this.burstTimer = 0;
    }
  }

  _shoot() {
    const player = this.ctx.player;
    this.lastShotTime = this.ctx.time;
    const muzzleWorld = new THREE.Vector3();
    this.model.muzzle.getWorldPosition(muzzleWorld);
    const target = player.camera.position.clone();
    // aim at the chest, with spread that tightens as aim time grows
    target.y = player.position.y + 1.1;
    const dir = target.sub(muzzleWorld).normalize();
    const aimFactor = clamp(1.6 - this.aimTime * 0.5, 0.7, 1.6);
    const moveFactor = 1 + clamp(Math.hypot(player.velocity.x, player.velocity.z) / 8, 0, 1) * 0.6;
    const spread = this.type.spread * aimFactor * moveFactor * (this.flinchT > 0 ? 1.8 : 1);
    // random cone
    dir.x += rand(-spread, spread);
    dir.y += rand(-spread, spread) * 0.6;
    dir.z += rand(-spread, spread);
    dir.normalize();

    const distToPlayer = muzzleWorld.distanceTo(player.camera.position);
    const worldHit = this.ctx.physics.raycast(muzzleWorld, dir, 120);
    const maxDist = worldHit ? worldHit.dist : 120;

    // player hit test (AABB around the player capsule)
    const box = new THREE.Box3(
      new THREE.Vector3(player.position.x - 0.34, player.position.y, player.position.z - 0.34),
      new THREE.Vector3(player.position.x + 0.34, player.position.y + (player.crouching ? 1.25 : 1.8), player.position.z + 0.34)
    );
    const ray = new THREE.Ray(muzzleWorld, dir);
    const hitPoint = new THREE.Vector3();
    const playerHit = ray.intersectBox(box, hitPoint);
    const playerDist = playerHit ? muzzleWorld.distanceTo(playerHit) : Infinity;

    let end;
    if (playerHit && playerDist < maxDist) {
      end = playerHit;
      const falloff = clamp(1 - (playerDist / 70) * 0.4, 0.6, 1);
      player.damage(this.type.damage * falloff, this.position);
      this.ctx.effects.bloodBurst(playerHit, dir);
    } else if (worldHit) {
      end = worldHit.point;
      this.ctx.effects.impact(worldHit.point, worldHit.normal, worldHit.collider.surface);
      if (worldHit.collider.barrel) {
        this.ctx.manager.damageBarrel(worldHit.collider.barrel, this.type.damage, worldHit.point);
      }
    } else {
      end = muzzleWorld.clone().addScaledVector(dir, 60);
    }

    this.ctx.effects.tracer(muzzleWorld, end, 0xff8866, 0.016);
    this.ctx.effects.muzzleWorld(muzzleWorld, dir, 0.9);
    this.ctx.audio.shot(this.type.weapon === 'heavy' ? 'heavy' : 'enemy',
      this.ctx.audio.spatial(this.position, this.ctx.player));
  }

  // --- damage + death -----------------------------------------------------------

  takeDamage(amount, part, point, dir) {
    if (!this.alive || this.spawnProtect > 0) return { killed: false, headshot: false };
    this.hp -= amount;
    this.flinchT = part === 'head' ? 0.25 : 0.14;
    // getting shot alerts the enemy to the player's position
    if (!this.canSeePlayer) {
      this.lastKnownPos = { x: this.ctx.player.position.x, z: this.ctx.player.position.z };
      if (this.state === 'patrol') this._setState('search');
    }
    if (this.hp <= 0) {
      this.die(part === 'head', dir);
      return { killed: true, headshot: part === 'head' };
    }
    return { killed: false, headshot: part === 'head' };
  }

  die(headshot, dir) {
    if (!this.alive) return;
    this.alive = false;
    this.state = 'dead';
    this.deathT = 0;
    this.velocity.set(0, 0, 0);
    // fall backward, or forward if shot in the head from the front
    this.deathDir = headshot && dir ? (dir.x * Math.sin(this.yaw) + dir.z * Math.cos(this.yaw)) > 0 ? 1 : -1 : -1;
    for (const hb of this.model.hitboxes) hb.userData.enemy = null;
    this.ctx.manager.onEnemyKilled(this, { headshot });
  }

  _updateDeath(dt) {
    this.deathT += dt;
    const t = clamp(this.deathT / 0.55, 0, 1);
    const ease = 1 - Math.pow(1 - t, 3);
    this.group.rotation.x = this.deathDir * ease * Math.PI * 0.48;
    this.group.position.y = this.position.y + ease * 0.18;
    // limbs go limp
    this.model.legL.rotation.x = damp(this.model.legL.rotation.x, 0.3, 6, dt);
    this.model.legR.rotation.x = damp(this.model.legR.rotation.x, -0.2, 6, dt);
    this.model.armL.rotation.x = damp(this.model.armL.rotation.x, 0.4, 6, dt);
    this.model.armR.rotation.x = damp(this.model.armR.rotation.x, 0.2, 6, dt);
    if (this.deathT > 3.5) {
      // sink into the ground, then remove
      this.group.position.y -= dt * 0.5;
      if (this.deathT > 5) this.removeMe = true;
    }
  }

  // --- animation ----------------------------------------------------------------

  _updateAnimation(dt) {
    const speed = Math.hypot(this.velocity.x, this.velocity.z);
    const moving = speed > 0.4 && this.body.onGround;
    if (moving) this.walkPhase += dt * (4 + speed * 1.6);
    const swing = moving ? Math.sin(this.walkPhase) * clamp(speed / 4, 0.25, 0.75) : 0;
    this.model.legL.rotation.x = damp(this.model.legL.rotation.x, swing, 12, dt);
    this.model.legR.rotation.x = damp(this.model.legR.rotation.x, -swing, 12, dt);
    // torso bob
    this.group.position.y = this.position.y + (moving ? Math.abs(Math.sin(this.walkPhase)) * 0.03 : 0);
    // aiming arms track pitch a little
    if (this.state === 'attack' || this.state === 'alert') {
      this.model.armR.rotation.x = damp(this.model.armR.rotation.x, -1.35, 8, dt);
      this.model.armL.rotation.x = damp(this.model.armL.rotation.x, -1.15, 8, dt);
    } else {
      this.model.armR.rotation.x = damp(this.model.armR.rotation.x, -0.9 + swing * 0.3, 6, dt);
      this.model.armL.rotation.x = damp(this.model.armL.rotation.x, -0.7 - swing * 0.3, 6, dt);
    }
    // flinch jerk
    if (this.flinchT > 0) {
      this.model.head.rotation.z = Math.sin(this.flinchT * 60) * this.flinchT * 0.5;
    } else {
      this.model.head.rotation.z = damp(this.model.head.rotation.z, 0, 10, dt);
    }
  }

  dispose() {
    this.ctx.scene.remove(this.group);
    this.group.traverse((o) => {
      if (o.isMesh) {
        o.geometry.dispose();
        if (o.material && o.material.visible !== false) o.material.dispose();
      }
    });
  }
}
