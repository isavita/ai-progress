// ---------------------------------------------------------------------------
// WeaponSystem — three hitscan weapons with procedural first-person
// viewmodels (rendered in a separate overlay scene), ADS, recoil, spread,
// reloading, weapon switching, melee and frag grenades.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import { clamp, damp, lerp, rand } from '../core/utils.js';

export const WEAPON_DEFS = {
  rifle: {
    id: 'rifle', slot: 1, name: 'VK-7 VANGUARD', short: 'VK-7', class: 'ASSAULT RIFLE',
    damage: 27, headMult: 2.3, limbMult: 0.72, rpm: 700, auto: true,
    magSize: 30, reserveMax: 240, reloadTime: 2.05,
    hipSpread: 0.0075, adsSpread: 0.0016, moveSpread: 0.028, airSpread: 0.05,
    recoilPitch: 0.0125, recoilYaw: 0.0042, adsRecoilMult: 0.68,
    range: 140, falloffStart: 32, falloffEnd: 95, minDamageMult: 0.68,
    pellets: 1, adsFov: 54, adsSpeedMult: 0.55, switchTime: 0.42,
    audio: 'rifle', tracerColor: 0xffdd99,
    hipPos: [0.32, -0.28, -0.62], adsPos: [0, -0.096, -0.68],
  },
  smg: {
    id: 'smg', slot: 2, name: 'PDW-9 VIPER', short: 'PDW-9', class: 'SUBMACHINE GUN',
    damage: 19, headMult: 1.9, limbMult: 0.75, rpm: 920, auto: true,
    magSize: 32, reserveMax: 288, reloadTime: 1.75,
    hipSpread: 0.011, adsSpread: 0.0035, moveSpread: 0.02, airSpread: 0.045,
    recoilPitch: 0.0082, recoilYaw: 0.0052, adsRecoilMult: 0.75,
    range: 90, falloffStart: 18, falloffEnd: 55, minDamageMult: 0.55,
    pellets: 1, adsFov: 60, adsSpeedMult: 0.62, switchTime: 0.36,
    audio: 'smg', tracerColor: 0xffe0a0,
    hipPos: [0.30, -0.26, -0.55], adsPos: [0, -0.092, -0.6],
  },
  shotgun: {
    id: 'shotgun', slot: 3, name: 'M12 BREACHER', short: 'M12', class: 'PUMP SHOTGUN',
    damage: 15, headMult: 1.6, limbMult: 0.8, rpm: 72, auto: false,
    magSize: 6, reserveMax: 60, reloadTime: 3.1,
    hipSpread: 0.06, adsSpread: 0.042, moveSpread: 0.02, airSpread: 0.03,
    recoilPitch: 0.05, recoilYaw: 0.012, adsRecoilMult: 0.8,
    range: 40, falloffStart: 7, falloffEnd: 24, minDamageMult: 0.22,
    pellets: 8, adsFov: 66, adsSpeedMult: 0.7, switchTime: 0.5,
    audio: 'shotgun', tracerColor: 0xffd090,
    hipPos: [0.33, -0.29, -0.62], adsPos: [0, -0.066, -0.7],
  },
};

const GRENADE_FUSE = 2.3;
const GRENADE_RADIUS = 6.5;
const GRENADE_DAMAGE = 135;

// --- viewmodel construction helpers -----------------------------------------

function gunMaterials() {
  return {
    metal: new THREE.MeshStandardMaterial({ color: 0x343941, metalness: 0.65, roughness: 0.38 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x1d1f24, metalness: 0.45, roughness: 0.55 }),
    polymer: new THREE.MeshStandardMaterial({ color: 0x26282d, metalness: 0.15, roughness: 0.82 }),
    tan: new THREE.MeshStandardMaterial({ color: 0x8a7a58, metalness: 0.2, roughness: 0.7 }),
    wood: new THREE.MeshStandardMaterial({ color: 0x5e4a32, metalness: 0.1, roughness: 0.8 }),
    glove: new THREE.MeshStandardMaterial({ color: 0x2e2a26, metalness: 0.05, roughness: 0.95 }),
    sleeve: new THREE.MeshStandardMaterial({ color: 0x3a3f32, metalness: 0.05, roughness: 0.95 }),
    tritium: new THREE.MeshStandardMaterial({ color: 0x113311, emissive: 0x66ff88, emissiveIntensity: 2.4 }),
    shell: new THREE.MeshStandardMaterial({ color: 0xa03028, metalness: 0.4, roughness: 0.5 }),
  };
}

function addPart(group, geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  group.add(m);
  return m;
}

/** Box limb stretched between two local points (always connects hand to elbow). */
function addLimb(group, mat, from, to, thickness = 0.07) {
  const a = new THREE.Vector3(...from);
  const b = new THREE.Vector3(...to);
  const dist = a.distanceTo(b);
  const m = new THREE.Mesh(new THREE.BoxGeometry(thickness, thickness, 1), mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.scale.z = dist;
  m.lookAt(b);
  group.add(m);
  return m;
}

function buildRifle(M) {
  const g = new THREE.Group();
  addPart(g, new THREE.BoxGeometry(0.07, 0.08, 0.36), M.metal, 0, 0, -0.14);            // receiver
  addPart(g, new THREE.BoxGeometry(0.062, 0.075, 0.24), M.polymer, 0, -0.008, -0.4);     // handguard
  addPart(g, new THREE.CylinderGeometry(0.013, 0.013, 0.34, 10), M.dark, 0, 0.012, -0.52, Math.PI / 2); // barrel
  addPart(g, new THREE.CylinderGeometry(0.021, 0.021, 0.07, 10), M.metal, 0, 0.012, -0.7, Math.PI / 2);  // brake
  const stock = addPart(g, new THREE.BoxGeometry(0.05, 0.085, 0.2), M.polymer, 0, -0.03, 0.1);         // stock
  addPart(g, new THREE.BoxGeometry(0.046, 0.13, 0.062), M.polymer, 0, -0.1, 0.03, -0.32); // grip
  addPart(g, new THREE.BoxGeometry(0.05, 0.17, 0.085), M.dark, 0, -0.12, -0.13, 0.22);   // magazine
  addPart(g, new THREE.BoxGeometry(0.032, 0.02, 0.34), M.metal, 0, 0.05, -0.2);          // top rail
  // aperture rear sight: base + two posts with a notch you look through
  addPart(g, new THREE.BoxGeometry(0.044, 0.014, 0.026), M.dark, 0, 0.066, -0.04);
  addPart(g, new THREE.BoxGeometry(0.011, 0.054, 0.024), M.dark, -0.0165, 0.093, -0.04);
  addPart(g, new THREE.BoxGeometry(0.011, 0.054, 0.024), M.dark, 0.0165, 0.093, -0.04);
  addPart(g, new THREE.SphereGeometry(0.005, 6, 6), M.tritium, -0.0165, 0.121, -0.04);
  addPart(g, new THREE.SphereGeometry(0.005, 6, 6), M.tritium, 0.0165, 0.121, -0.04);
  // front post framed by two ears, same top height as the rear posts
  addPart(g, new THREE.BoxGeometry(0.012, 0.06, 0.02), M.dark, 0, 0.09, -0.56);
  addPart(g, new THREE.BoxGeometry(0.008, 0.045, 0.018), M.dark, -0.016, 0.0925, -0.56);
  addPart(g, new THREE.BoxGeometry(0.008, 0.045, 0.018), M.dark, 0.016, 0.0925, -0.56);
  addPart(g, new THREE.SphereGeometry(0.005, 6, 6), M.tritium, 0, 0.121, -0.56);
  addPart(g, new THREE.BoxGeometry(0.05, 0.075, 0.1), M.glove, 0.008, -0.115, 0.045, -0.3);  // right hand
  addPart(g, new THREE.BoxGeometry(0.055, 0.07, 0.11), M.glove, -0.005, -0.06, -0.4);        // left hand
  addLimb(g, M.sleeve, [0.01, -0.12, 0.06], [0.20, -0.44, 0.36], 0.06);   // right forearm
  addLimb(g, M.sleeve, [-0.005, -0.07, -0.38], [-0.18, -0.45, 0.02], 0.06); // left forearm
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.012, -0.75);
  g.add(muzzle);
  return { group: g, muzzle, stock, stockZ: 0.1 };
}

function buildSmg(M) {
  const g = new THREE.Group();
  addPart(g, new THREE.BoxGeometry(0.062, 0.085, 0.26), M.metal, 0, 0, -0.1);
  addPart(g, new THREE.BoxGeometry(0.05, 0.06, 0.12), M.polymer, 0, -0.005, -0.28);
  addPart(g, new THREE.CylinderGeometry(0.012, 0.012, 0.14, 10), M.dark, 0, 0.012, -0.38, Math.PI / 2);
  addPart(g, new THREE.CylinderGeometry(0.019, 0.019, 0.05, 10), M.metal, 0, 0.012, -0.47, Math.PI / 2);
  const stock = addPart(g, new THREE.BoxGeometry(0.04, 0.07, 0.14), M.dark, 0, -0.025, 0.1);           // folded stock
  addPart(g, new THREE.BoxGeometry(0.042, 0.11, 0.055), M.polymer, 0, -0.085, 0.02, -0.3);
  addPart(g, new THREE.BoxGeometry(0.044, 0.2, 0.07), M.dark, 0, -0.13, -0.1, 0.08);     // long mag
  addPart(g, new THREE.BoxGeometry(0.03, 0.018, 0.26), M.metal, 0, 0.046, -0.14);
  // aperture rear sight
  addPart(g, new THREE.BoxGeometry(0.04, 0.012, 0.024), M.dark, 0, 0.06, -0.02);
  addPart(g, new THREE.BoxGeometry(0.01, 0.046, 0.022), M.dark, -0.015, 0.083, -0.02);
  addPart(g, new THREE.BoxGeometry(0.01, 0.046, 0.022), M.dark, 0.015, 0.083, -0.02);
  addPart(g, new THREE.SphereGeometry(0.0045, 6, 6), M.tritium, -0.015, 0.107, -0.02);
  addPart(g, new THREE.SphereGeometry(0.0045, 6, 6), M.tritium, 0.015, 0.107, -0.02);
  // front post
  addPart(g, new THREE.BoxGeometry(0.011, 0.052, 0.018), M.dark, 0, 0.079, -0.36);
  addPart(g, new THREE.SphereGeometry(0.0045, 6, 6), M.tritium, 0, 0.107, -0.36);
  addPart(g, new THREE.BoxGeometry(0.048, 0.07, 0.095), M.glove, 0.008, -0.1, 0.035, -0.3);
  addPart(g, new THREE.BoxGeometry(0.052, 0.065, 0.1), M.glove, -0.005, -0.055, -0.28);
  addLimb(g, M.sleeve, [0.01, -0.11, 0.05], [0.19, -0.42, 0.34], 0.055);
  addLimb(g, M.sleeve, [-0.005, -0.06, -0.26], [-0.17, -0.43, 0.08], 0.055);
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.012, -0.52);
  g.add(muzzle);
  return { group: g, muzzle, stock, stockZ: 0.1 };
}

function buildShotgun(M) {
  const g = new THREE.Group();
  addPart(g, new THREE.BoxGeometry(0.068, 0.09, 0.3), M.metal, 0, 0, -0.1);              // receiver
  addPart(g, new THREE.CylinderGeometry(0.017, 0.017, 0.56, 10), M.dark, 0, 0.022, -0.52, Math.PI / 2); // barrel
  addPart(g, new THREE.CylinderGeometry(0.014, 0.014, 0.44, 10), M.metal, 0, -0.018, -0.46, Math.PI / 2); // tube mag
  const pump = addPart(g, new THREE.BoxGeometry(0.062, 0.062, 0.16), M.tan, 0, -0.018, -0.42);          // pump slide
  const stock = addPart(g, new THREE.BoxGeometry(0.052, 0.085, 0.2), M.wood, 0, -0.035, 0.12, 0.12);   // stock
  addPart(g, new THREE.BoxGeometry(0.044, 0.11, 0.06), M.polymer, 0, -0.09, 0.04, -0.3); // grip
  addPart(g, new THREE.BoxGeometry(0.012, 0.045, 0.02), M.metal, 0, 0.0595, -0.78);       // bead sight
  addPart(g, new THREE.SphereGeometry(0.007, 6, 6), M.tritium, 0, 0.075, -0.78);
  // shell holder on receiver
  for (let i = 0; i < 3; i++) {
    addPart(g, new THREE.CylinderGeometry(0.011, 0.011, 0.05, 8), M.shell, 0.045, 0.01, -0.02 - i * 0.05, 0, 0, Math.PI / 2);
  }
  addPart(g, new THREE.BoxGeometry(0.05, 0.075, 0.1), M.glove, 0.008, -0.105, 0.05, -0.3);
  addPart(g, new THREE.BoxGeometry(0.058, 0.07, 0.12), M.glove, -0.005, -0.055, -0.42);
  addLimb(g, M.sleeve, [0.01, -0.11, 0.06], [0.20, -0.43, 0.36], 0.06);
  addLimb(g, M.sleeve, [-0.005, -0.06, -0.4], [-0.18, -0.44, 0.0], 0.06);
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.022, -0.82);
  g.add(muzzle);
  return { group: g, muzzle, pump, stock, stockZ: 0.12 };
}

// ---------------------------------------------------------------------------

export class WeaponSystem {
  constructor({ camera, player, input, audio, effects, physics, viewScene, ctx }) {
    this.camera = camera;
    this.player = player;
    this.input = input;
    this.audio = audio;
    this.effects = effects;
    this.physics = physics;
    this.ctx = ctx; // { raycastEnemies, damageEnemy, explode, onHit, onKill, onShotFired, hud }

    this.viewScene = viewScene;
    this.viewCamera = new THREE.PerspectiveCamera(58, 1, 0.01, 10);
    this.viewScene.add(this.viewCamera);

    // viewmodel lighting (independent of world time-of-day)
    const amb = new THREE.AmbientLight(0xbfc8d8, 1.15);
    this.viewScene.add(amb);
    const key = new THREE.DirectionalLight(0xffe0b8, 2.2);
    key.position.set(-0.5, 1, 0.6);
    this.viewScene.add(key);
    const rim = new THREE.DirectionalLight(0x88aaff, 0.7);
    rim.position.set(0.8, 0.4, -1);
    this.viewScene.add(rim);
    this.viewFlashLight = new THREE.PointLight(0xffc070, 0, 3, 2);
    this.viewScene.add(this.viewFlashLight);

    this.M = gunMaterials();
    this.models = {
      rifle: buildRifle(this.M),
      smg: buildSmg(this.M),
      shotgun: buildShotgun(this.M),
    };
    this.weaponRoot = new THREE.Group();
    this.weaponRoot.scale.setScalar(0.8);
    this.viewScene.add(this.weaponRoot);
    for (const m of Object.values(this.models)) {
      m.group.visible = false;
      this.weaponRoot.add(m.group);
    }

    // muzzle flash sprite in view space
    this.flashMat = new THREE.SpriteMaterial({
      map: effects.textures.sprite('flash'), color: 0xffd9a0, transparent: true,
      blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, opacity: 0,
    });
    this.flashSprite = new THREE.Sprite(this.flashMat);
    this.flashSprite.scale.setScalar(0.22);
    this.viewScene.add(this.flashSprite); // viewScene space == camera-local space
    this._flashLife = 0;

    this.order = ['rifle', 'smg', 'shotgun'];
    this.slots = { rifle: null, smg: null, shotgun: null };
    this.current = null;
    this.previous = null;
    this.ammo = {};
    this.reserve = {};
    for (const id of this.order) {
      this.ammo[id] = WEAPON_DEFS[id].magSize;
      this.reserve[id] = WEAPON_DEFS[id].reserveMax;
    }

    this.state = 'idle'; // idle | reloading | switching | melee
    this.stateT = 0;
    this.nextFireTime = 0;
    this.time = 0;
    this.adsT = 0;
    this.aiming = false;
    this.reloadT = 0;
    this.switchT = 0;
    this.switchTo = null;
    this.meleeT = 0;
    this.meleeCooldown = 0;
    this.sprintBlockTimer = 0;
    this.kickZ = 0;
    this.kickRot = 0;
    this.kickZVel = 0;
    this.kickRotVel = 0;
    this.swayX = 0;
    this.swayY = 0;
    this._prevYaw = 0;
    this._prevPitch = 0;
    this._pumpT = 0;
    this._dryFireLatch = false;
    this._triggerLatch = false;

    this.grenades = 2;
    this.maxGrenades = 3;
    this.grenadeCooldown = 0;
    this.grenadeProjectiles = [];
    this.grenadeGeo = new THREE.SphereGeometry(0.09, 10, 8);
    this.grenadeMat = new THREE.MeshStandardMaterial({
      color: 0x2e3327, metalness: 0.5, roughness: 0.5, emissive: 0xff2200, emissiveIntensity: 0,
    });

    this.stats = { shotsFired: 0, shotsHit: 0 };

    this.equip('rifle', true);
  }

  get def() { return WEAPON_DEFS[this.current]; }
  get model() { return this.models[this.current]; }

  equip(id, instant = false) {
    if (!WEAPON_DEFS[id]) return;
    if (this.current === id && !instant) return;
    this.previous = this.current;
    this.current = id;
    for (const key of this.order) this.models[key].group.visible = key === id;
    this.state = instant ? 'idle' : 'switching';
    this.stateT = 0;
    this.switchT = instant ? 0 : WEAPON_DEFS[id].switchTime;
    this.reloadT = 0;
    this.adsT = 0;
    this.kickZ = 0; this.kickRot = 0; this.kickZVel = 0; this.kickRotVel = 0;
    if (!instant) this.audio.weaponSwap();
  }

  addGrenades(n) {
    this.grenades = Math.min(this.maxGrenades, this.grenades + n);
  }

  resupply() {
    for (const id of this.order) {
      this.reserve[id] = WEAPON_DEFS[id].reserveMax;
      this.ammo[id] = WEAPON_DEFS[id].magSize;
    }
    this.addGrenades(1);
  }

  resetLoadout() {
    for (const id of this.order) {
      this.ammo[id] = WEAPON_DEFS[id].magSize;
      this.reserve[id] = WEAPON_DEFS[id].reserveMax;
    }
    this.grenades = 2;
    this.stats = { shotsFired: 0, shotsHit: 0 };
    for (const g of this.grenadeProjectiles) {
      this.ctx.scene.remove(g.mesh);
      g.mesh.material.dispose();
    }
    this.grenadeProjectiles.length = 0;
    this.state = 'idle';
    this.adsT = 0;
    this.reloadT = 0;
    this.equip('rifle', true);
  }

  /** Current spread in radians (for crosshair + shooting). */
  get currentSpread() {
    const d = this.def;
    const p = this.player;
    let spread = lerp(d.hipSpread, d.adsSpread, this.adsT);
    const horizSpeed = Math.hypot(p.velocity.x, p.velocity.z);
    const moveFactor = clamp(horizSpeed / 8, 0, 1);
    spread += d.moveSpread * moveFactor * (1 - this.adsT * 0.6);
    if (!p.body.onGround) spread += d.airSpread;
    if (p.crouching) spread *= 0.8;
    if (this.time - this.nextFireTime > 0.35 && this.adsT < 0.5) spread *= 0.65; // first-shot accuracy
    return spread;
  }

  update(dt) {
    this.time += dt;
    const input = this.input;
    const p = this.player;
    if (!p.alive) {
      this.weaponRoot.visible = false;
      this._updateGrenades(dt);
      return;
    }
    this.weaponRoot.visible = true;

    // --- weapon switching ---
    if (this.state !== 'switching') {
      if (input.pressed('weapon1')) this._requestSwitch('rifle');
      else if (input.pressed('weapon2')) this._requestSwitch('smg');
      else if (input.pressed('weapon3')) this._requestSwitch('shotgun');
      else if (input.pressed('lastWeapon') && this.previous) this._requestSwitch(this.previous);
      else {
        const wheel = input.consumeWheel();
        if (wheel !== 0) {
          const idx = this.order.indexOf(this.current);
          const next = this.order[(idx + (wheel > 0 ? 1 : this.order.length - 1)) % this.order.length];
          this._requestSwitch(next);
        }
      }
    }

    // --- state timers ---
    if (this.state === 'switching') {
      this.switchT -= dt;
      if (this.switchT <= 0) { this.state = 'idle'; this.stateT = 0; }
    } else if (this.state === 'reloading') {
      this.reloadT -= dt;
      if (this.reloadT <= 0) this._finishReload();
    } else if (this.state === 'melee') {
      this.meleeT -= dt;
      if (this.meleeT <= 0) this.state = 'idle';
    }
    this.meleeCooldown = Math.max(0, this.meleeCooldown - dt);
    this.grenadeCooldown = Math.max(0, this.grenadeCooldown - dt);
    this.sprintBlockTimer = Math.max(0, this.sprintBlockTimer - dt);

    // --- ADS ---
    const canAds = this.state === 'idle' && !p.sprinting;
    this.aiming = input.down('aim') && canAds;
    this.adsT = damp(this.adsT, this.aiming ? 1 : 0, 14, dt);
    const d = this.def;
    p.fovTarget = lerp(p.baseFov, d.adsFov, this.adsT);
    p.speedMultiplier = lerp(1, d.adsSpeedMult, this.adsT);
    p.sprintBlocked = this.adsT > 0.2 || this.state === 'reloading' || this.state === 'switching' || this.sprintBlockTimer > 0;

    // --- reload input ---
    if (input.pressed('reload') && this.state === 'idle') this._startReload();

    // --- fire input ---
    const wantFire = d.auto ? input.down('fire') : input.pressed('fire');
    if (wantFire && this.state === 'idle' && !p.sprinting) this._tryFire();
    if (!input.down('fire')) this._triggerLatch = false;

    // --- melee ---
    if (input.pressed('melee') && this.meleeCooldown <= 0 && this.state !== 'switching') this._melee();

    // --- grenade ---
    if (input.pressed('grenade') && this.grenadeCooldown <= 0 && this.grenades > 0 && this.state === 'idle') {
      this._throwGrenade();
    }

    // --- ammo trickle regen (keeps arena flow going) ---
    for (const id of this.order) {
      const max = WEAPON_DEFS[id].reserveMax;
      if (this.reserve[id] < max) this.reserve[id] = Math.min(max, this.reserve[id] + dt * 0.8);
    }

    this._updateViewmodel(dt);
    this._updateGrenades(dt);
  }

  _requestSwitch(id) {
    if (id === this.current || this.state === 'switching') return;
    if (this.state === 'reloading') this._cancelReload();
    this.equip(id);
  }

  _startReload() {
    const d = this.def;
    if (this.ammo[this.current] >= d.magSize) return;
    if (this.reserve[this.current] <= 0) return;
    this.state = 'reloading';
    this.reloadT = d.reloadTime;
    this.audio.reload(d.audio, d.reloadTime);
  }

  _cancelReload() {
    this.state = 'idle';
    this.reloadT = 0;
  }

  _finishReload() {
    const d = this.def;
    const need = d.magSize - this.ammo[this.current];
    const take = Math.min(need, Math.floor(this.reserve[this.current]));
    this.ammo[this.current] += take;
    this.reserve[this.current] -= take;
    this.state = 'idle';
  }

  _tryFire() {
    const d = this.def;
    if (this.time < this.nextFireTime) return;
    if (this.ammo[this.current] <= 0) {
      if (!this._dryFireLatch) {
        this.audio.dryFire();
        this._dryFireLatch = true;
        this._startReload();
      }
      return;
    }
    this._dryFireLatch = false;
    this.ammo[this.current]--;
    this.nextFireTime = this.time + 60 / d.rpm;
    this.stats.shotsFired++;
    this.sprintBlockTimer = 0.35;

    const origin = this.camera.position.clone();
    const baseDir = this.camera.getWorldDirection(new THREE.Vector3());
    const spread = this.currentSpread;
    const muzzleWorld = this._muzzleWorldPosition();

    let anyHit = null;
    for (let i = 0; i < d.pellets; i++) {
      const dir = applySpread(baseDir, spread * (d.pellets > 1 ? rand(0.35, 1) : 1));
      const worldHit = this.physics.raycast(origin, dir, d.range);
      const enemyHit = this.ctx.raycastEnemies(origin, dir, worldHit ? worldHit.dist : d.range);
      const hit = enemyHit && (!worldHit || enemyHit.dist < worldHit.dist) ? enemyHit : worldHit;
      const end = hit ? hit.point : origin.clone().addScaledVector(dir, d.range);

      if (d.pellets === 1 || i % 3 === 0) {
        this.effects.tracer(muzzleWorld, end, d.tracerColor, d.pellets > 1 ? 0.014 : 0.02);
      }

      if (hit) {
        if (hit.enemy) {
          const falloff = damageFalloff(d, hit.dist);
          let dmg = d.damage * falloff;
          if (hit.part === 'head') dmg *= d.headMult;
          else if (hit.part === 'limbs') dmg *= d.limbMult;
          const result = this.ctx.damageEnemy(hit.enemy, dmg, hit.part, hit.point, dir, d.id);
          this.effects.bloodBurst(hit.point, dir);
          this.stats.shotsHit++;
          anyHit = { headshot: hit.part === 'head', killed: result.killed, point: hit.point };
        } else {
          this.effects.impact(hit.point, hit.normal, hit.collider.surface);
          this.audio.impact(hit.collider.surface, this.audio.spatial(hit.point, this.player));
          if (hit.collider.barrel) this.ctx.damageBarrel(hit.collider.barrel, d.damage, hit.point);
        }
      }
    }

    if (anyHit) this.ctx.onHit(anyHit);

    // recoil + feel
    const adsMult = lerp(1, d.adsRecoilMult, this.adsT);
    this.player.addRecoil(d.recoilPitch * adsMult * rand(0.85, 1.15), d.recoilYaw * adsMult * rand(-1, 1));
    this.player.addTrauma(d.id === 'shotgun' ? 0.16 : 0.05);
    this.kickZVel += d.id === 'shotgun' ? 1.6 : 0.9;
    this.kickRotVel += d.id === 'shotgun' ? 5 : 2.6;
    this._flashLife = 0.055;
    this.audio.shot(d.audio, { dist: 0, pan: 0 });
    this.ctx.onShotFired(this.player.position, d.id);

    // shell eject (not for shotgun which keeps shells until pump)
    if (d.id !== 'shotgun') {
      const right = new THREE.Vector3(Math.cos(this.player.yaw), 0.4, -Math.sin(this.player.yaw));
      this.effects.casing(this._muzzleWorldPosition().add(new THREE.Vector3(0, -0.05, 0.25)), right);
    } else {
      this._pumpT = 0.55;
    }
  }

  _melee() {
    this.state = 'melee';
    this.meleeT = 0.32;
    this.meleeCooldown = 0.85;
    this.audio.meleeSwing();
    const origin = this.camera.position.clone();
    const dir = this.camera.getWorldDirection(new THREE.Vector3());
    const worldHit = this.physics.raycast(origin, dir, 2.4);
    const enemyHit = this.ctx.raycastEnemies(origin, dir, worldHit ? worldHit.dist : 2.4);
    const hit = enemyHit && (!worldHit || enemyHit.dist < worldHit.dist) ? enemyHit : null;
    if (hit && hit.enemy) {
      const result = this.ctx.damageEnemy(hit.enemy, 110, hit.part === 'head' ? 'head' : 'body', hit.point, dir, 'melee');
      this.effects.bloodBurst(hit.point, dir);
      this.audio.impact('flesh', { dist: 0, pan: 0 });
      this.ctx.onHit({ headshot: false, killed: result.killed, point: hit.point, melee: true });
      this.player.addTrauma(0.12);
    }
  }

  _throwGrenade() {
    this.grenades--;
    this.grenadeCooldown = 1.0;
    this.audio.grenadePin();
    const dir = this.camera.getWorldDirection(new THREE.Vector3());
    const pos = this.camera.position.clone().addScaledVector(dir, 0.5).add(new THREE.Vector3(0, -0.1, 0));
    const mesh = new THREE.Mesh(this.grenadeGeo, this.grenadeMat.clone());
    mesh.position.copy(pos);
    mesh.castShadow = true;
    this.ctx.scene.add(mesh);
    const vel = dir.clone().multiplyScalar(15);
    vel.y += 4.2;
    vel.x += this.player.velocity.x * 0.5;
    vel.z += this.player.velocity.z * 0.5;
    this.grenadeProjectiles.push({
      mesh,
      body: { pos: pos.clone(), vel, radius: 0.09, restitution: 0.42, friction: 0.66 },
      fuse: GRENADE_FUSE,
    });
    this.kickRotVel += 3;
  }

  _updateGrenades(dt) {
    for (let i = this.grenadeProjectiles.length - 1; i >= 0; i--) {
      const g = this.grenadeProjectiles[i];
      g.fuse -= dt;
      const impact = this.physics.moveSphere(g.body, dt);
      g.mesh.position.copy(g.body.pos);
      g.mesh.rotation.x += dt * 6;
      g.mesh.rotation.z += dt * 4;
      if (impact > 2.2) {
        this.audio.grenadeBounce(clamp(impact / 8, 0.2, 1), this.audio.spatial(g.body.pos, this.player));
      }
      // blink faster as the fuse runs out
      const blinkRate = lerp(4, 22, 1 - g.fuse / GRENADE_FUSE);
      g.mesh.material.emissiveIntensity = Math.max(0, Math.sin(this.time * blinkRate)) * 3;
      if (g.fuse <= 0) {
        this.ctx.explode(g.body.pos.clone(), {
          radius: GRENADE_RADIUS, damage: GRENADE_DAMAGE, source: 'player', kind: 'grenade',
        });
        this.ctx.scene.remove(g.mesh);
        g.mesh.material.dispose();
        this.grenadeProjectiles.splice(i, 1);
      }
    }
  }

  _muzzleWorldPosition() {
    // muzzle position in camera-local space -> world space
    const local = new THREE.Vector3();
    this.model.muzzle.getWorldPosition(local); // viewScene is identity => camera-local
    this.camera.updateMatrixWorld();
    return this.camera.localToWorld(local);
  }

  _updateViewmodel(dt) {
    const d = this.def;
    const model = this.model;
    const p = this.player;

    // sway from look delta
    const lookDX = this.player.yaw - this._prevYaw;
    const lookDY = this.player.pitch - this._prevPitch;
    this._prevYaw = this.player.yaw;
    this._prevPitch = this.player.pitch;
    this.swayX = damp(this.swayX, clamp(-lookDX * 2.2, -0.06, 0.06), 9, dt);
    this.swayY = damp(this.swayY, clamp(lookDY * 2.2, -0.05, 0.05), 9, dt);

    // kick spring
    this.kickZVel += (-120 * this.kickZ - 14 * this.kickZVel) * dt;
    this.kickZ += this.kickZVel * dt;
    this.kickRotVel += (-120 * this.kickRot - 14 * this.kickRotVel) * dt;
    this.kickRot += this.kickRotVel * dt;

    // base position: hip <-> ads
    const hip = d.hipPos, ads = d.adsPos;
    let px = lerp(hip[0], ads[0], this.adsT);
    let py = lerp(hip[1], ads[1], this.adsT);
    let pz = lerp(hip[2], ads[2], this.adsT);

    // bob + breathing
    const bob = p._bobAmount;
    const phase = p._bobPhase;
    px += Math.cos(phase) * 0.012 * bob * (1 - this.adsT * 0.7);
    py += Math.sin(phase * 2) * 0.01 * bob * (1 - this.adsT * 0.7);
    py += Math.sin(this.time * 1.4) * 0.0035 * (1 - this.adsT * 0.8);
    px += this.swayX * (1 - this.adsT * 0.6);
    py += this.swayY * (1 - this.adsT * 0.6);

    // state animations
    let rotZ = 0, rotX = 0, rotY = lerp(0.045, 0, this.adsT);
    if (this.state === 'reloading') {
      const t = 1 - this.reloadT / d.reloadTime;
      const s = Math.sin(Math.PI * clamp(t, 0, 1));
      py -= s * 0.14;
      rotZ += s * 0.55;
      rotX += s * 0.35;
      px -= s * 0.03;
    } else if (this.state === 'switching') {
      const total = d.switchTime;
      const t = clamp(this.switchT / total, 0, 1);
      py -= t * 0.32;
      rotX += t * 0.5;
    } else if (this.state === 'melee') {
      const t = 1 - this.meleeT / 0.32;
      const s = Math.sin(Math.PI * clamp(t, 0, 1));
      pz -= s * 0.22;
      rotY -= s * 0.5;
      rotX -= s * 0.25;
    }

    // sprint pose (gun lowered)
    if (p.sprinting) {
      py -= 0.08;
      rotZ += 0.25;
      rotY += 0.35;
      px -= 0.05;
    }

    // recoil kick
    pz += this.kickZ * 0.06;
    rotX += this.kickRot * 0.06;

    // shotgun pump slide
    if (this._pumpT > 0) {
      this._pumpT -= dt;
      const t = 1 - this._pumpT / 0.55;
      const slide = Math.sin(Math.PI * clamp(t * 1.4, 0, 1));
      if (model.pump) model.pump.position.z = -0.42 + slide * 0.09;
    } else if (model.pump) {
      model.pump.position.z = -0.42;
    }

    // collapsing stock while aiming down sights (keeps the sight picture clear)
    if (model.stock) {
      model.stock.scale.z = Math.max(0.08, 1 - this.adsT * 1.15);
      model.stock.position.z = model.stockZ - this.adsT * 0.09;
    }

    this.weaponRoot.position.set(px, py, pz);
    this.weaponRoot.rotation.set(rotX, rotY, rotZ);

    // muzzle flash sprite follows the muzzle
    if (this._flashLife > 0) {
      this._flashLife -= dt;
      const local = new THREE.Vector3();
      model.muzzle.getWorldPosition(local);
      this.flashSprite.position.copy(local);
      this.flashSprite.material.opacity = Math.max(0, this._flashLife / 0.055);
      this.flashSprite.material.rotation = rand(0, Math.PI * 2);
      this.flashSprite.scale.setScalar(rand(0.22, 0.34));
      this.viewFlashLight.position.copy(local);
      this.viewFlashLight.intensity = 6;
      // world-space flash so the environment lights up too
      if (this._flashLife > 0.03) {
        this.effects.muzzleWorld(this._muzzleWorldPosition(), this.camera.getWorldDirection(new THREE.Vector3()), 0.8);
      }
    } else {
      this.flashSprite.material.opacity = 0;
      this.viewFlashLight.intensity = 0;
    }

    // sync overlay camera with the main camera (narrower fov = classic viewmodel look)
    this.viewCamera.fov = lerp(58, 48, this.adsT);
    this.viewCamera.aspect = this.camera.aspect;
    this.viewCamera.updateProjectionMatrix();
  }

  /** Data for the HUD. */
  getHudState() {
    const d = this.def;
    return {
      name: d.name,
      short: d.short,
      className: d.class,
      ammo: this.ammo[this.current],
      reserve: Math.floor(this.reserve[this.current]),
      magSize: d.magSize,
      reloading: this.state === 'reloading',
      reloadProgress: this.state === 'reloading' ? 1 - this.reloadT / d.reloadTime : 0,
      adsT: this.adsT,
      spread: this.currentSpread,
      grenades: this.grenades,
      fireMode: d.auto ? 'AUTO' : 'PUMP',
      slots: this.order.map((id) => ({
        id,
        slot: WEAPON_DEFS[id].slot,
        short: WEAPON_DEFS[id].short,
        active: id === this.current,
        ammo: this.ammo[id],
      })),
    };
  }
}

// --- helpers -----------------------------------------------------------------

const _spreadV = new THREE.Vector3();
function applySpread(dir, spread) {
  if (spread <= 0) return dir.clone();
  // build an orthonormal basis around dir and offset within a cone
  const up = Math.abs(dir.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const right = new THREE.Vector3().crossVectors(dir, up).normalize();
  const realUp = new THREE.Vector3().crossVectors(right, dir).normalize();
  const r = Math.sqrt(Math.random()) * spread;
  const theta = Math.random() * Math.PI * 2;
  _spreadV.copy(dir)
    .addScaledVector(right, Math.cos(theta) * r)
    .addScaledVector(realUp, Math.sin(theta) * r)
    .normalize();
  return _spreadV.clone();
}

function damageFalloff(def, dist) {
  if (dist <= def.falloffStart) return 1;
  if (dist >= def.falloffEnd) return def.minDamageMult;
  const t = (dist - def.falloffStart) / (def.falloffEnd - def.falloffStart);
  return lerp(1, def.minDamageMult, t);
}
