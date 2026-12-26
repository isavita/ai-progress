// ---------------------------------------------------------------------------
// Bot — an autopilot that plays the game through the same Input action layer
// a human uses (virtual keys + mouse deltas), so everything it does is subject
// to the same movement/aim/weapon rules as the player. Built for demo reels:
// it hunts enemies with A* navigation, aims with human-like smoothing + noise
// (closed-loop, so it compensates recoil), fires in bursts, picks weapons by
// range, throws grenades at clusters, strafes, jumps for flair and
// auto-respawns after death.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import { clamp, angleDelta } from '../core/utils.js';
import { WEAPON_DEFS } from '../player/weapons.js';

const PREFERRED_RANGE = {
  rifle: [8, 26],
  smg: [4, 14],
  shotgun: [2.5, 8],
};

const MOVE_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft'];

export class Bot {
  constructor(game, skill = {}) {
    this.game = game;
    this.enabled = false;
    this.skill = {
      reaction: 0.22,      // seconds before opening fire on a new target
      aimError: 0.014,     // radians of aim wobble
      turnRate: 9,         // rad/s max turn speed (human-like)
      headshotChance: 0.35,
      burstMin: 0.3, burstMax: 0.65,
      pauseMin: 0.12, pauseMax: 0.28,
      ...skill,
    };

    this.state = 'hunt';
    this.target = null;         // { enemy, dist, visible }
    this.lastSeenPos = null;
    this.decisionTimer = 0;
    this.aimNoise = { x: 0, y: 0 };
    this.noiseTimer = 0;
    this.targetAge = 0;
    this.fireTimer = 0;
    this.burstOn = false;
    this.strafeDir = 1;
    this.strafeTimer = 0;
    this.path = null;
    this.pathIndex = 0;
    this.repathTimer = 0;
    this.stuckTimer = 0;
    this.lastPos = new THREE.Vector3();
    this.grenadeCooldown = 4;
    this.grenadeAim = null;
    this.jumpTimer = 2;
    this.respawnTimer = 0;
    this.adsWanted = false;
    this.scanPhase = Math.random() * 10;
    this._v = new THREE.Vector3();
    this._v2 = new THREE.Vector3();
  }

  update(dt) {
    if (!this.enabled) return;
    const g = this.game;
    const p = g.player;

    // auto-respawn so demo reels keep rolling
    if (!p.alive) {
      if (this.respawnTimer <= 0) this.respawnTimer = 3.4;
      this.respawnTimer -= dt;
      if (this.respawnTimer <= 0) {
        this.respawnTimer = 0;
        this.path = null;
        this.target = null;
        g.respawn();
      }
      return;
    }

    this._clearVirtualInput();
    this.decisionTimer -= dt;
    this.grenadeCooldown -= dt;
    this.jumpTimer -= dt;
    this.targetAge += dt;

    this._perceive();
    if (this.decisionTimer <= 0) {
      this.decisionTimer = 0.12 + Math.random() * 0.1;
      this._decide(dt);
    }
    this._act(dt);
  }

  // --- input plumbing ------------------------------------------------------

  _clearVirtualInput() {
    const input = this.game.input;
    for (const c of MOVE_KEYS) input.keysDown.delete(c);
    input.mouseDown[0] = false;
    input.mouseDown[2] = false;
  }

  _pressMove(dir, allowSprint) {
    const p = this.game.player;
    const input = this.game.input;
    const len = Math.hypot(dir.x, dir.z) || 1;
    const nx = dir.x / len, nz = dir.z / len;
    const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw); // forward
    const rx = Math.cos(p.yaw), rz = -Math.sin(p.yaw);  // right
    const f = nx * fx + nz * fz;
    const r = nx * rx + nz * rz;
    const k = input.keysDown;
    if (f > 0.25) k.add('KeyW'); else if (f < -0.25) k.add('KeyS');
    if (r > 0.25) k.add('KeyD'); else if (r < -0.25) k.add('KeyA');
    if (allowSprint && f > 0.7) k.add('ShiftLeft');
  }

  /** Closed-loop aim: corrects against the camera's actual direction, so
   *  recoil and shake are compensated automatically. */
  _aimAt(point, dt) {
    const p = this.game.player;
    const input = this.game.input;
    const cam = p.camera;
    const dir = cam.getWorldDirection(this._v);
    const curYaw = Math.atan2(-dir.x, -dir.z);
    const curPitch = Math.asin(clamp(dir.y, -1, 1));
    const dx = point.x - cam.position.x;
    const dy = point.y - cam.position.y;
    const dz = point.z - cam.position.z;
    const desYaw = Math.atan2(-dx, -dz);
    const desPitch = Math.atan2(dy, Math.hypot(dx, dz));
    let dyaw = angleDelta(curYaw, desYaw) + this.aimNoise.x;
    let dpitch = (desPitch - curPitch) + this.aimNoise.y;
    const maxStep = this.skill.turnRate * dt;
    dyaw = clamp(dyaw, -maxStep, maxStep);
    dpitch = clamp(dpitch, -maxStep, maxStep);
    const sens = 0.0022 * input.sensitivity;
    const inv = input.invertY ? -1 : 1;
    input.addLookDelta(-dyaw / sens, -dpitch / (sens * inv));
  }

  _aimErrorTo(point) {
    const cam = this.game.player.camera;
    const dir = cam.getWorldDirection(this._v);
    const to = this._v2.copy(point).sub(cam.position).normalize();
    return Math.acos(clamp(dir.dot(to), -1, 1));
  }

  _scan(dt) {
    const p = this.game.player;
    const input = this.game.input;
    this.scanPhase += dt;
    const desired = p.yaw + Math.sin(this.scanPhase * 0.7) * dt * 1.4;
    const dyaw = angleDelta(p.yaw, desired);
    const sens = 0.0022 * input.sensitivity;
    input.addLookDelta(-dyaw / sens, 0);
  }

  // --- perception + decisions ------------------------------------------------

  _perceive() {
    const g = this.game;
    const p = g.player;
    const eye = p.camera.position;
    const evalEnemy = (e) => {
      const dist = Math.hypot(e.position.x - p.position.x, e.position.z - p.position.z);
      const chest = this._v.set(e.position.x, e.position.y + 1.2 * e.type.scale, e.position.z);
      const visible = dist <= 60 && g.physics.lineOfSight(eye, chest);
      return { enemy: e, dist, visible, score: dist + (visible ? 0 : 100) };
    };
    let best = null;
    for (const e of g.manager.enemies) {
      if (!e.alive) continue;
      const cand = evalEnemy(e);
      if (cand.dist > 60) continue;
      if (!best || cand.score < best.score) best = cand;
    }
    // target stickiness: don't flip-flop between similar targets (which would
    // keep resetting the reaction timer and stop the bot from ever firing)
    if (this.target && this.target.enemy.alive) {
      const cur = evalEnemy(this.target.enemy);
      if (!best || cur.score <= best.score + 8) best = cur;
    }
    if (best && (!this.target || best.enemy !== this.target.enemy)) this.targetAge = 0;
    this.target = best;
    if (best && best.visible) {
      this.lastSeenPos = { x: best.enemy.position.x, z: best.enemy.position.z };
    }
  }

  _decide(dt) {
    const g = this.game;
    const p = g.player;
    const w = g.weapons;
    const input = g.input;

    // weapon choice by range (deterministic bands + switch cooldown, so the
    // bot doesn't oscillate between weapons and never get to fire)
    this.weaponHoldTimer = (this.weaponHoldTimer ?? 0) - dt;
    if (this.target) {
      const d = this.target.dist;
      let want = d < 8 ? 'shotgun' : d < 16 ? 'smg' : 'rifle';
      if (w.ammo[want] === 0) want = 'rifle';
      if (want !== w.current && w.state === 'idle' && this.weaponHoldTimer <= 0) {
        input.keysPressed.add(`Digit${WEAPON_DEFS[want].slot}`);
        this.weaponHoldTimer = 4;
      }
      this.adsWanted = d > 13 && want !== 'shotgun';
    } else {
      this.adsWanted = false;
    }

    // reload logic
    const cur = w.current;
    if (w.state === 'idle') {
      if (w.ammo[cur] === 0) input.keysPressed.add('KeyR');
      else if (w.ammo[cur] < WEAPON_DEFS[cur].magSize * 0.25 && !this.targetVisible) {
        input.keysPressed.add('KeyR');
      }
    }

    // grenade at clusters of enemies
    if (w.grenades > 0 && this.grenadeCooldown <= 0 && this.target && this.target.visible) {
      const t = this.target.enemy;
      let cluster = 0;
      for (const e of g.manager.enemies) {
        if (!e.alive) continue;
        if (Math.hypot(e.position.x - t.position.x, e.position.z - t.position.z) < 4.5) cluster++;
      }
      if (cluster >= 2 && this.target.dist > 7 && this.target.dist < 18 && Math.random() < 0.6) {
        this.grenadeAim = { x: t.position.x, z: t.position.z };
        this.grenadeCooldown = 9;
      }
    }

    // high-level state
    if (p.health < 32 && this.target && this.target.visible && this.target.dist < 20) {
      this.state = 'retreat';
    } else if (this.target && this.target.visible) {
      this.state = 'engage';
    } else {
      this.state = 'hunt';
    }

    if (Math.random() < 0.3) this.strafeDir = Math.random() < 0.5 ? -1 : 1;
  }

  get targetVisible() {
    return !!(this.target && this.target.visible);
  }

  _preferredRange() {
    return PREFERRED_RANGE[this.game.weapons.current] || PREFERRED_RANGE.rifle;
  }

  // --- moment-to-moment action ------------------------------------------------

  _act(dt) {
    const g = this.game;
    const p = g.player;
    const input = g.input;
    const w = g.weapons;
    let moveDir = null;
    let wantFire = false;
    let aimPoint = null;

    if (this.state === 'engage' && this.target) {
      const e = this.target.enemy;
      const dist = this.target.dist;

      // aim point: head or chest, with settling noise + slight target leading
      this.noiseTimer -= dt;
      if (this.noiseTimer <= 0) {
        this.noiseTimer = 0.25 + Math.random() * 0.3;
        const settle = clamp(1.4 - this.targetAge * 0.5, 0.35, 1.4);
        const err = this.skill.aimError * settle * (0.5 + Math.random());
        this.aimNoise.x = (Math.random() - 0.5) * 2 * err;
        this.aimNoise.y = (Math.random() - 0.5) * 2 * err;
      }
      const head = Math.random() < this.skill.headshotChance * dt * 8; // re-rolled smoothly
      const ty = e.position.y + (head ? 1.62 : 1.15) * e.type.scale;
      aimPoint = new THREE.Vector3(
        e.position.x + e.velocity.x * dist * 0.012,
        ty,
        e.position.z + e.velocity.z * dist * 0.012
      );

      // range keeping + strafing
      const dx = e.position.x - p.position.x;
      const dz = e.position.z - p.position.z;
      const len = Math.hypot(dx, dz) || 1;
      const nx = dx / len, nz = dz / len;
      const [rmin, rmax] = this._preferredRange();
      let fwd = 0;
      if (dist > rmax) fwd = 1;
      else if (dist < rmin) fwd = -0.8;
      this.strafeTimer -= dt;
      if (this.strafeTimer <= 0) {
        this.strafeTimer = 0.7 + Math.random() * 1.1;
        this.strafeDir *= -1;
      }
      moveDir = {
        x: nx * fwd + -nz * this.strafeDir * 0.8,
        z: nz * fwd + nx * this.strafeDir * 0.8,
      };

      // burst fire control (with reaction delay on fresh targets)
      const aimErr = this._aimErrorTo(aimPoint);
      const threshold = w.adsT > 0.5 ? 0.035 : 0.06;
      if (aimErr < threshold && w.state === 'idle' && this.targetAge > this.skill.reaction) {
        this.fireTimer -= dt;
        if (this.fireTimer <= 0) {
          this.burstOn = !this.burstOn;
          this.fireTimer = this.burstOn
            ? this.skill.burstMin + Math.random() * (this.skill.burstMax - this.skill.burstMin)
            : this.skill.pauseMin + Math.random() * (this.skill.pauseMax - this.skill.pauseMin);
        }
        wantFire = this.burstOn;
      } else {
        this.burstOn = false;
        this.fireTimer = Math.min(this.fireTimer, 0.05);
      }

      // grenade throw at a cluster
      if (this.grenadeAim) {
        aimPoint = new THREE.Vector3(this.grenadeAim.x, 0.9, this.grenadeAim.z);
        if (this._aimErrorTo(aimPoint) < 0.09) {
          input.keysPressed.add('KeyG');
          this.grenadeAim = null;
        }
      }
    } else if (this.state === 'retreat' && this.target) {
      const e = this.target.enemy;
      const dx = p.position.x - e.position.x;
      const dz = p.position.z - e.position.z;
      const len = Math.hypot(dx, dz) || 1;
      moveDir = { x: dx / len, z: dz / len };
      aimPoint = new THREE.Vector3(e.position.x, e.position.y + 1.15 * e.type.scale, e.position.z);
      wantFire = this._aimErrorTo(aimPoint) < 0.08;
    } else {
      // hunt: navigate toward the nearest enemy (noisy) or roam the map
      this._updatePath(dt);
      const wp = this._currentWaypoint();
      if (wp) {
        const dx = wp.x - p.position.x;
        const dz = wp.z - p.position.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.6) moveDir = { x: dx / d, z: dz / d };
        else this.pathIndex++;
      }
    }

    // aim + movement + trigger
    if (aimPoint) this._aimAt(aimPoint, dt);
    else if (this.state === 'hunt') this._scan(dt);

    if (moveDir) {
      moveDir = this._avoidObstacles(moveDir);
      this._pressMove(moveDir, this.state === 'hunt');
    }

    if (wantFire && w.state === 'idle' && !p.sprinting) {
      input.mouseDown[0] = true;
      if (!w.def.auto) input.mousePressed[0] = true; // semi-auto needs the edge
    }
    if (this.adsWanted && this.state === 'engage' && !p.sprinting) {
      input.mouseDown[2] = true;
    }

    // jump flair while moving + unstuck hop
    if (this.jumpTimer <= 0 && moveDir) {
      input.keysPressed.add('Space');
      this.jumpTimer = 2.5 + Math.random() * 4;
    }
    this._checkStuck(dt, moveDir);
  }

  // --- navigation ------------------------------------------------------------

  _updatePath(dt) {
    const g = this.game;
    const p = g.player;
    this.repathTimer -= dt;
    if (this.repathTimer > 0 && this.path) return;
    this.repathTimer = 0.9 + Math.random() * 0.5;

    let tx, tz;
    let nearest = null;
    let nd = Infinity;
    for (const e of g.manager.enemies) {
      if (!e.alive) continue;
      const d = Math.hypot(e.position.x - p.position.x, e.position.z - p.position.z);
      if (d < nd) { nd = d; nearest = e; }
    }
    if (nearest && nd < 70) {
      tx = nearest.position.x + (Math.random() - 0.5) * 4;
      tz = nearest.position.z + (Math.random() - 0.5) * 4;
    } else if (this.lastSeenPos) {
      tx = this.lastSeenPos.x;
      tz = this.lastSeenPos.z;
    } else {
      tx = (Math.random() - 0.5) * 40;
      tz = (Math.random() - 0.5) * 40;
    }
    const path = g.map.navGrid.findPath(p.position.x, p.position.z, tx, tz);
    if (path && path.length) {
      this.path = path;
      this.pathIndex = Math.min(1, path.length - 1);
    } else {
      this.path = null;
    }
  }

  _currentWaypoint() {
    return this.path && this.pathIndex < this.path.length ? this.path[this.pathIndex] : null;
  }

  /** Feeler rays: if the desired direction is blocked, steer toward the
   *  most open adjacent direction so the bot never hugs walls or crates. */
  _avoidObstacles(moveDir) {
    const g = this.game;
    const p = g.player;
    const len = Math.hypot(moveDir.x, moveDir.z);
    if (len < 0.01) return moveDir;
    const dx = moveDir.x / len, dz = moveDir.z / len;
    const eye = this._v.set(p.position.x, p.position.y + 0.6, p.position.z);
    const dist = 1.7;
    const dir = this._v2;
    if (!g.physics.raycast(eye, dir.set(dx, 0, dz), dist)) return moveDir;
    for (const ang of [0.55, -0.55, 1.0, -1.0, 1.5, -1.5]) {
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const rx = dx * ca - dz * sa;
      const rz = dx * sa + dz * ca;
      if (!g.physics.raycast(eye, dir.set(rx, 0, rz), dist)) return { x: rx, z: rz };
    }
    return { x: 0, z: 0 }; // fully boxed in: stop and repath
  }

  _checkStuck(dt, moveDir) {
    const p = this.game.player;
    if (!moveDir) {
      this.lastPos.copy(p.position);
      this.stuckTimer = 0;
      return;
    }
    this.stuckTimer += dt;
    if (this.stuckTimer > 0.7) {
      const moved = Math.hypot(p.position.x - this.lastPos.x, p.position.z - this.lastPos.z);
      if (moved < 0.15) {
        this.game.input.keysPressed.add('Space');
        this.repathTimer = 0;
        this.path = null;
        this.strafeDir *= -1;
      }
      this.stuckTimer = 0;
      this.lastPos.copy(p.position);
    }
  }
}
