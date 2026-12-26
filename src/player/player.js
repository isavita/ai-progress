// ---------------------------------------------------------------------------
// Player — first-person controller: acceleration-based movement, sprint,
// crouch, jump with coyote time + input buffering, AABB move-and-slide with
// step-up, view bob, landing dip, recoil springs, trauma camera shake,
// health with delayed regeneration, and a death camera.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import { clamp, damp, lerp, wobble } from '../core/utils.js';

const STAND_HEIGHT = 1.8;
const CROUCH_HEIGHT = 1.25;
const STAND_EYE = 1.62;
const CROUCH_EYE = 1.06;
const RADIUS = 0.35;
const GRAVITY = 23;
const JUMP_VEL = 7.8;
const WALK_SPEED = 5.4;
const SPRINT_SPEED = 8.0;
const CROUCH_SPEED = 2.7;
const GROUND_ACCEL = 55;
const AIR_ACCEL = 14;
const FRICTION = 9;
const COYOTE_TIME = 0.12;
const JUMP_BUFFER = 0.15;
const REGEN_DELAY = 4.5;
const REGEN_RATE = 17;

export class Player {
  constructor(camera, physics, audio) {
    this.camera = camera;
    this.physics = physics;
    this.audio = audio;

    this.position = new THREE.Vector3();
    this.velocity = new THREE.Vector3();
    this.body = {
      pos: this.position,
      vel: this.velocity,
      radius: RADIUS,
      height: STAND_HEIGHT,
      stepHeight: 0.55,
      onGround: false,
    };

    this.yaw = 0;
    this.pitch = 0;
    this.recoil = { pitch: 0, yaw: 0, vp: 0, vy: 0 };
    this.trauma = 0;
    this.traumaScale = 1;
    this._shakeT = 0;

    this.maxHealth = 100;
    this.health = 100;
    this.alive = true;
    this.spawnProtect = 0;
    this.timeSinceDamage = 99;

    this.height = STAND_HEIGHT;
    this.eyeHeight = STAND_EYE;
    this.crouching = false;
    this.sprinting = false;
    this.speedMultiplier = 1;   // set by the weapon system (ADS etc.)
    this.sprintBlocked = false; // set by the weapon system
    this.baseFov = 80;
    this.fovTarget = 80;
    this.fovSpeed = 10;

    this._bobPhase = 0;
    this._bobAmount = 0;
    this._landDip = 0;
    this._landDipVel = 0;
    this._roll = 0;
    this._coyoteTimer = 0;
    this._jumpBufferTimer = 0;
    this._stepTimer = 0;
    this._wasOnGround = true;
    this._deathT = 0;

    this.onDeath = null;
    this.onDamage = null;
    this.onLand = null;

    camera.rotation.order = 'YXZ';
  }

  reset(spawn) {
    this.position.set(spawn.x, 0.1, spawn.z);
    this.velocity.set(0, 0, 0);
    this.yaw = spawn.yaw ?? 0;
    this.pitch = 0;
    this.recoil = { pitch: 0, yaw: 0, vp: 0, vy: 0 };
    this.trauma = 0;
    this.health = this.maxHealth;
    this.alive = true;
    this.spawnProtect = 2.0;
    this.timeSinceDamage = 99;
    this.height = STAND_HEIGHT;
    this.eyeHeight = STAND_EYE;
    this.crouching = false;
    this.sprinting = false;
    this._deathT = 0;
    this._landDip = 0;
    this._landDipVel = 0;
    this.fovTarget = this.baseFov;
    this.camera.fov = this.baseFov;
    this.camera.updateProjectionMatrix();
    this._updateCamera(0);
  }

  get eyePosition() {
    return this.camera.position;
  }

  /** Aim direction including recoil (matches what the camera sees). */
  getAimDirection(target = new THREE.Vector3()) {
    return this.camera.getWorldDirection(target);
  }

  addTrauma(amount) {
    this.trauma = clamp(this.trauma + amount * this.traumaScale, 0, 1);
  }

  addRecoil(pitchImpulse, yawImpulse) {
    this.recoil.vp += pitchImpulse;
    this.recoil.vy += yawImpulse;
  }

  damage(amount, sourcePos = null) {
    if (!this.alive || this.spawnProtect > 0) return false;
    this.health -= amount;
    this.timeSinceDamage = 0;
    this.addTrauma(clamp(0.18 + amount * 0.006, 0, 0.6));
    if (this.onDamage) this.onDamage(amount, sourcePos);
    if (this.health <= 0) {
      this.health = 0;
      this.die();
      return true;
    }
    return false;
  }

  die() {
    if (!this.alive) return;
    this.alive = false;
    this._deathT = 0;
    this.sprinting = false;
    if (this.onDeath) this.onDeath();
  }

  update(dt, input) {
    if (this.spawnProtect > 0) this.spawnProtect -= dt;
    this.timeSinceDamage += dt;

    if (!this.alive) {
      this._updateDeathCam(dt);
      return;
    }

    // --- look ---
    const look = input.consumeLook();
    this.yaw += look.yaw;
    this.pitch = clamp(this.pitch + look.pitch, -1.45, 1.45);

    // --- recoil spring (returns aim to where the player is holding) ---
    const r = this.recoil;
    const k = 55, c = 10.5;
    r.vp += (-k * r.pitch - c * r.vp) * dt;
    r.vy += (-k * r.yaw - c * r.vy) * dt;
    r.pitch += r.vp * dt;
    r.yaw += r.vy * dt;

    // --- crouch ---
    const wantCrouch = input.down('crouch');
    if (wantCrouch) this.crouching = true;
    else if (this.crouching) {
      // only stand when there is headroom
      if (this.physics._headroomClear(this.position.x, this.position.y, this.position.z, RADIUS, STAND_HEIGHT, null)) {
        this.crouching = false;
      }
    }
    const targetHeight = this.crouching ? CROUCH_HEIGHT : STAND_HEIGHT;
    this.height = damp(this.height, targetHeight, 12, dt);
    this.body.height = this.height;
    this.eyeHeight = damp(this.eyeHeight, this.crouching ? CROUCH_EYE : STAND_EYE, 12, dt);

    // --- movement input ---
    const move = input.moveVector();
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    // forward = (-sin, -cos), right = (cos, -sin)
    let wishX = -sin * move.y + cos * move.x;
    let wishZ = -cos * move.y - sin * move.x;
    const wishLen = Math.hypot(wishX, wishZ);
    if (wishLen > 1) { wishX /= wishLen; wishZ /= wishLen; }

    this.sprinting = input.down('sprint') && move.y > 0.2 && !this.sprintBlocked &&
      !this.crouching && this.alive;
    let speed = this.sprinting ? SPRINT_SPEED : this.crouching ? CROUCH_SPEED : WALK_SPEED;
    speed *= this.speedMultiplier;

    const onGround = this.body.onGround;
    const accel = onGround ? GROUND_ACCEL : AIR_ACCEL;
    if (wishLen > 0.01) {
      const targetVX = wishX * speed;
      const targetVZ = wishZ * speed;
      this.velocity.x = moveTowardsAccel(this.velocity.x, targetVX, accel * dt);
      this.velocity.z = moveTowardsAccel(this.velocity.z, targetVZ, accel * dt);
    } else if (onGround) {
      const f = Math.exp(-FRICTION * dt);
      this.velocity.x *= f;
      this.velocity.z *= f;
    }

    // --- jump with coyote time + buffering ---
    this._coyoteTimer = onGround ? COYOTE_TIME : this._coyoteTimer - dt;
    this._jumpBufferTimer -= dt;
    if (input.pressed('jump')) this._jumpBufferTimer = JUMP_BUFFER;
    if (this._jumpBufferTimer > 0 && this._coyoteTimer > 0) {
      this.velocity.y = JUMP_VEL;
      this.body.onGround = false;
      this._coyoteTimer = 0;
      this._jumpBufferTimer = 0;
    }

    // --- gravity + integrate with collisions ---
    this.velocity.y -= GRAVITY * dt;
    if (this.body.onGround && this.velocity.y < 0) this.velocity.y = -2;
    const wasGround = this.body.onGround;
    const fallSpeed = this.velocity.y;
    this.physics.moveBody(this.body, dt);

    if (!wasGround && this.body.onGround && fallSpeed < -4) {
      const impact = -fallSpeed;
      this._landDipVel -= Math.min(impact * 0.028, 0.55);
      this.addTrauma(clamp(impact * 0.012, 0, 0.22));
      if (this.onLand) this.onLand(impact);
    }

    // safety: fell out of the world
    if (this.position.y < -8) {
      this.position.set(0, 0.1, 24);
      this.velocity.set(0, 0, 0);
    }

    // --- footsteps ---
    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    if (this.body.onGround && horizSpeed > 1.2) {
      this._stepTimer -= dt * (horizSpeed / WALK_SPEED);
      if (this._stepTimer <= 0) {
        this._stepTimer = this.sprinting ? 0.34 : 0.46;
        const surface = this.position.y > 2.4 ? 'metal' : 'concrete';
        this.audio.footstep(this.sprinting ? 0.16 : 0.1, 0, surface);
      }
    } else {
      this._stepTimer = 0.15;
    }

    // --- health regen ---
    if (this.timeSinceDamage > REGEN_DELAY && this.health < this.maxHealth) {
      this.health = Math.min(this.maxHealth, this.health + REGEN_RATE * dt);
    }

    // --- view bob ---
    const speedFactor = clamp(horizSpeed / SPRINT_SPEED, 0, 1.2);
    this._bobAmount = damp(this._bobAmount, this.body.onGround ? speedFactor : 0, 8, dt);
    this._bobPhase += dt * (6 + horizSpeed * 1.15);

    // --- landing dip spring ---
    this._landDipVel += (-90 * this._landDip - 13 * this._landDipVel) * dt;
    this._landDip += this._landDipVel * dt;

    // --- strafe roll ---
    this._roll = damp(this._roll, -move.x * 0.022, 7, dt);

    // --- fov ---
    const targetFov = this.fovTarget + (this.sprinting ? 5 : 0);
    if (Math.abs(this.camera.fov - targetFov) > 0.01) {
      this.camera.fov = damp(this.camera.fov, targetFov, this.fovSpeed, dt);
      this.camera.updateProjectionMatrix();
    }

    // --- shake decay ---
    this.trauma = Math.max(0, this.trauma - 1.5 * dt);
    this._shakeT += dt;

    this._updateCamera(dt);
  }

  _updateCamera(dt) {
    const cam = this.camera;
    const bobY = Math.sin(this._bobPhase * 2) * 0.028 * this._bobAmount;
    const bobX = Math.cos(this._bobPhase) * 0.02 * this._bobAmount;

    const shake = this.trauma * this.trauma;
    const t = this._shakeT;
    const shX = wobble(t * 22, 1) * 0.05 * shake;
    const shY = wobble(t * 19, 2) * 0.045 * shake;
    const shRoll = wobble(t * 15, 3) * 0.035 * shake;
    const shPitch = wobble(t * 17, 4) * 0.02 * shake;
    const shYaw = wobble(t * 13, 5) * 0.02 * shake;

    // camera-local right vector for bob X
    const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);

    cam.position.set(
      this.position.x + rx * (bobX + shX),
      this.position.y + this.eyeHeight + bobY + this._landDip + shY,
      this.position.z + rz * (bobX + shX)
    );
    cam.rotation.y = this.yaw + this.recoil.yaw + shYaw;
    cam.rotation.x = this.pitch + this.recoil.pitch + shPitch;
    cam.rotation.z = this._roll + shRoll;
  }

  _updateDeathCam(dt) {
    this._deathT += dt;
    const t = Math.min(this._deathT / 0.9, 1);
    const ease = 1 - Math.pow(1 - t, 3);
    const cam = this.camera;
    this.eyeHeight = lerp(this.eyeHeight, 0.32, ease * 0.2);
    this._roll = lerp(this._roll, 0.55, ease * 0.15);
    this.trauma = Math.max(0, this.trauma - 1.5 * dt);
    cam.position.set(this.position.x, this.position.y + this.eyeHeight, this.position.z);
    cam.rotation.y = this.yaw;
    cam.rotation.x = lerp(this.pitch, -0.25, ease * 0.1);
    cam.rotation.z = this._roll;
  }
}

function moveTowardsAccel(current, target, maxDelta) {
  const diff = target - current;
  if (Math.abs(diff) <= maxDelta) return target;
  return current + Math.sign(diff) * maxDelta;
}
