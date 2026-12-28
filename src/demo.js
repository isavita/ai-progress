// ---------------------------------------------------------------------------
// DemoDirector — deterministic scripted demonstration (stage 9).
//
// Drives the player through the Blacksite Extraction mission on a fixed
// timeline. Every input goes through the same layer a human uses
// (position, yaw/pitch, mouse buttons, key events), so the HUD, weapons,
// enemies and objectives all react exactly as in normal play.
//
// Timeline (seconds):
//   0.0 -  6.0  firefight at the spawn (first shot before t=5)
//   6.0 - 11.5  weapon showcase: SMG ADS burst, shotgun, back to rifle
//  11.5 - 15.0  complete reload with magazine animation
//  15.0 - 20.0  enemies advance between cover under suppressive fire
//  20.0 - 29.0  sprint to the barracks, enter through the east door
//  29.0 - 32.5  radio activation, look at the landing pad lights
//  32.5 - 42.0  route A glide (trucks, short and exposed)
//  42.0 - 45.5  smooth crane rewind to the barracks door
//  45.5 - 55.5  route B glide (western containers, long and covered)
//  55.5 - 64.0  enter the ring, grenade, hold six seconds
//  64.0 +       extraction success screen (recorder holds a few seconds)
//
// Enable with ?demo=1 (implies extraction mode). Frame-driven recorders
// call debug.frame(dt); the director advances inside game.update(dt).
// ---------------------------------------------------------------------------

const TAU = Math.PI * 2;

function angleDiff(a, b) {
  let d = (a - b) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}

function phaseAt(t) {
  if (t < 6) return 'firefight';
  if (t < 11.5) return 'weapons';
  if (t < 15) return 'reload';
  if (t < 20) return 'cover';
  if (t < 29) return 'toBarracks';
  if (t < 32.5) return 'radio';
  if (t < 42) return 'routeA';
  if (t < 45.5) return 'rewind';
  if (t < 55.5) return 'routeB';
  if (t < 64) return 'extract';
  return 'end';
}

export class DemoDirector {
  constructor(game) {
    this.game = game;
    this.t = 0;
    this.active = true;
    this.phase = '';
    this.log = [];
    this.wp = null;
    this.wpIndex = 0;
    this.glideSpeed = 6.5;
    this.vel = { x: 0, z: 0 };
    this.fireHeld = false;
    this.adsHeld = false;
    this.burstTimer = 0;
    this.burstOn = false;
    this.grenadeThrown = false;
    this.finished = false;
    this._lastPressSlot = -1;
    // god mode: the demonstration must always reach the extraction
    game.player.spawnProtect = 99999;
    this._event('demo-start');
  }

  _event(name) {
    this.log.push({ t: +this.t.toFixed(2), event: name });
  }

  _once(name, fn) {
    if (this.log.some((e) => e.event === name)) return;
    this._event(name);
    if (fn) fn();
  }

  /** Press and release a key through the window event layer. */
  _press(code) {
    window.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true }));
  }

  _setFire(on) {
    const input = this.game.input;
    if (on === this.fireHeld) return;
    this.fireHeld = on;
    input.mouseDown[0] = on;
    if (on) input.mousePressed[0] = true;
    else input.mouseReleased[0] = true;
  }

  _setAds(on) {
    const input = this.game.input;
    if (on === this.adsHeld) return;
    this.adsHeld = on;
    input.mouseDown[2] = on;
    if (on) input.mousePressed[2] = true;
    else input.mouseReleased[2] = true;
  }

  /** Damped aim toward a world point. */
  _aimAt(x, y, z, dt, rate = 7) {
    const g = this.game;
    const eye = g.camera.position;
    const dx = x - eye.x;
    const dy = y - eye.y;
    const dz = z - eye.z;
    const desiredYaw = Math.atan2(-dx, -dz);
    const desiredPitch = Math.atan2(dy, Math.hypot(dx, dz));
    const k = 1 - Math.exp(-rate * dt);
    g.player.yaw += angleDiff(desiredYaw, g.player.yaw) * k;
    g.player.pitch += (desiredPitch - g.player.pitch) * k;
  }

  /** Nearest living enemy to the player, or null. */
  _nearestEnemy(maxDist = 60) {
    const g = this.game;
    let best = null;
    let bestD = maxDist * maxDist;
    for (const e of g.manager.enemies) {
      if (!e.alive) continue;
      const dx = e.position.x - g.player.position.x;
      const dz = e.position.z - g.player.position.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD) { bestD = d2; best = e; }
    }
    return best;
  }

  _aimAtNearest(dt, rate = 7) {
    const e = this._nearestEnemy();
    if (!e) return false;
    this._aimAt(e.position.x, e.position.y + 1.15, e.position.z, dt, rate);
    return true;
  }

  /** Burst fire controller: toggles the trigger on a fixed duty cycle. */
  _bursts(dt, onTime = 0.45, offTime = 0.3) {
    this.burstTimer -= dt;
    if (this.burstTimer <= 0) {
      this.burstOn = !this.burstOn;
      this.burstTimer = this.burstOn ? onTime : offTime;
      this._setFire(this.burstOn);
    }
  }

  /** Start a waypoint glide. Each leg follows the nav grid so the camera
   *  never clips through walls. String-pulling runs per leg only, so
   *  scripted waypoints (route shape) are always visited. */
  _glide(waypoints, speed = 6.5) {
    const g = this.game;
    const nav = g.map.navGrid;
    const pts = [];
    let cx = g.player.position.x;
    let cz = g.player.position.z;
    for (const [tx, tz] of waypoints) {
      const seg = nav ? nav.findPath(cx, cz, tx, tz) : null;
      let segPts;
      if (seg && seg.length) {
        segPts = seg.map((p) => [p.x, p.z]);
      } else {
        // fallback: sample the straight line (interiors are not nav-meshed)
        const d = Math.hypot(tx - cx, tz - cz);
        const n = Math.max(1, Math.ceil(d / 0.5));
        segPts = [];
        for (let i = 1; i <= n; i++) {
          segPts.push([cx + (tx - cx) * (i / n), cz + (tz - cz) * (i / n)]);
        }
      }
      pts.push(...this._smoothPath(segPts));
      cx = tx; cz = tz;
    }
    this.wp = pts;
    this.wpIndex = 0;
    this.glideSpeed = speed;
  }

  /** String-pulling: keep only points that need a turn (line-of-sight test). */
  _smoothPath(pts) {
    const g = this.game;
    if (pts.length < 3) return pts;
    const out = [pts[0]];
    let i = 0;
    let guard = 0;
    while (i < pts.length - 1 && guard++ < 500) {
      let j = pts.length - 1;
      for (; j > i + 1; j--) {
        const a = pts[i];
        const b = pts[j];
        if (g.physics.lineOfSight(
          { x: a[0], y: 1.0, z: a[1] },
          { x: b[0], y: 1.0, z: b[1] }
        )) break;
      }
      out.push(pts[j]);
      i = j;
    }
    return out;
  }

  /**
   * Advance along the current waypoint list. Sets position kinematically
   * with damped velocity so starts and stops stay smooth.
   * Returns true when the final waypoint is reached.
   */
  _followGlide(dt) {
    const g = this.game;
    if (!this.wp || this.wpIndex >= this.wp.length) return true;
    const [tx, tz] = this.wp[this.wpIndex];
    const px = g.player.position.x;
    const pz = g.player.position.z;
    const dx = tx - px;
    const dz = tz - pz;
    const dist = Math.hypot(dx, dz);
    // the final waypoint uses a tighter radius so scripted interactions
    // (radio, extraction ring) trigger reliably
    const arriveR = this.wpIndex === this.wp.length - 1 ? 0.25 : 0.6;
    if (dist < arriveR) {
      this.wpIndex++;
      if (this.wpIndex >= this.wp.length) {
        this.vel.x = 0; this.vel.z = 0;
        return true;
      }
      return false;
    }
    // arrive slowly: scale speed down inside 2.5m of the waypoint
    const speed = this.glideSpeed * Math.min(1, Math.max(0.25, dist / 2.5));
    const desiredX = (dx / dist) * speed;
    const desiredZ = (dz / dist) * speed;
    const k = 1 - Math.exp(-6 * dt);
    this.vel.x += (desiredX - this.vel.x) * k;
    this.vel.z += (desiredZ - this.vel.z) * k;
    g.player.position.x += this.vel.x * dt;
    g.player.position.z += this.vel.z * dt;
    g.player.velocity.set(0, 0, 0);
    // face the direction of travel unless actively aiming at an enemy
    if (!this.fireHeld) {
      const desiredYaw = Math.atan2(-this.vel.x, -this.vel.z);
      const kk = 1 - Math.exp(-4 * dt);
      g.player.yaw += angleDiff(desiredYaw, g.player.yaw) * kk;
      g.player.pitch += (0 - g.player.pitch) * kk * 0.5;
    }
    return false;
  }

  update(dt) {
    if (!this.active) return;
    const g = this.game;
    this.t += dt;
    const t = this.t;

    // phase transitions release all inputs so no phase inherits another's trigger
    const phase = phaseAt(t);
    if (phase !== this.phase) {
      this._setFire(false);
      this._setAds(false);
      this.burstOn = false;
      this.burstTimer = 0;
      this.phase = phase;
      this._event(`phase-${phase}`);
    }

    switch (phase) {
      // ---- opening firefight (0 - 6s) ------------------------------------
      case 'firefight': {
        if (t >= 0.3) {
          this._once('spawn-opening-enemies', () => {
            g.debug.spawnEnemy(5, 13, 'grunt');
            g.debug.spawnEnemy(-5, 11, 'grunt');
          });
        }
        if (t < 0.8) {
          this._aimAt(0, 1.4, 8, dt, 3); // settle aim down the yard
        } else {
          this._aimAtNearest(dt, 9);
          this._bursts(dt, 0.6, 0.22);
          if (t >= 1.0) this._once('first-shot');
        }
        break;
      }

      // ---- weapon showcase (6 - 11.5s) ------------------------------------
      case 'weapons': {
        if (t < 6.6) {
          this._once('equip-smg', () => g.weapons.equip('smg'));
          this._aimAtNearest(dt, 6);
        } else if (t < 9.0) {
          this._once('ads-smg', () => this._setAds(true));
          this._aimAtNearest(dt, 9);
          this._bursts(dt, 0.5, 0.3);
        } else if (t < 10.4) {
          this._once('ads-off', () => this._setAds(false));
          this._once('equip-shotgun', () => g.weapons.equip('shotgun'));
          this._aimAtNearest(dt, 7);
          if (t >= 9.7) this._once('shotgun-fire-1', () => this._setFire(true));
          if (t >= 9.85) this._once('shotgun-release-1', () => this._setFire(false));
          if (t >= 10.05) this._once('shotgun-fire-2', () => this._setFire(true));
          if (t >= 10.2) this._once('shotgun-release-2', () => this._setFire(false));
        } else {
          this._once('equip-rifle', () => g.weapons.equip('rifle'));
          this._aimAtNearest(dt, 6);
        }
        break;
      }

      // ---- complete reload (11.5 - 15s) ------------------------------------
      case 'reload': {
        this._aimAtNearest(dt, 5);
        if (t < 12.6) {
          this._bursts(dt, 0.6, 0.18); // spend ammunition first
        } else {
          this._once('reload-start', () => this._press('KeyR'));
          if (t >= 14.8) this._once('reload-complete');
        }
        break;
      }

      // ---- enemies move between cover (15 - 20s) ---------------------------
      case 'cover': {
        if (t >= 15.2) {
          this._once('spawn-cover-enemies', () => {
            g.debug.spawnEnemy(7, 12, 'grunt');
            g.debug.spawnEnemy(-7, 10, 'rusher');
          });
        }
        this._aimAtNearest(dt, 9);
        this._bursts(dt, 0.6, 0.3); // suppressive fire drives cover moves
        break;
      }

      // ---- sprint to the barracks (20 - 28.5s) ------------------------------
      case 'toBarracks': {
        this._once('glide-to-barracks', () => this._glide([
          [-6, 22], [-16, 20], [-27, 17], [-33, 11], [-34, 2], [-35, -4],
          [-36.5, -4], [-38.5, -4], [-41, -4], [-41, -2.6], [-41, -1.2], [-41, 0.3],
        ], 8.5));
        const done = this._followGlide(dt);
        if (done) this._once('at-barracks');
        break;
      }

      // ---- radio activation (29 - 32.5s) ------------------------------------
      case 'radio': {
        if (g.extraction.state === 'ACTIVATE_RADIO') {
          const d = Math.hypot(g.player.position.x + 41, g.player.position.z - 1.5);
          // finish the approach: continue the entry glide, or step the last
          // meters closer when it stopped short of interaction range
          if (d > 1.6) {
            if (!this.wp || this.wpIndex >= this.wp.length) {
              this._glide([[-41, 0.9]], 2.5);
            }
            this._followGlide(dt);
          }
          this._aimAt(-41, 1.25, 1.5, dt, 5);
          // press E every 0.5s until the radio activates (deterministic)
          const slot = Math.floor((t - 29) / 0.5);
          if (t >= 29.5 && slot !== this._lastPressSlot) {
            this._lastPressSlot = slot;
            this._press('KeyE');
            this._once('radio-press');
          }
        } else {
          // activated: watch the landing pad lights come on
          this._aimAt(-14, 2.0, 56, dt, 2.5);
          this._once('look-at-pad');
          this._once('radio-activate');
        }
        break;
      }

      // ---- route A glide (32.5 - 42s) ---------------------------------------
      case 'routeA': {
        this._once('glide-route-a', () => this._glide([
          [-41, -1.2], [-41, -2.6], [-41, -4], [-38.5, -4], [-36.5, -4],
          [-34, -2], [-32, 8], [-30, 20], [-24, 34], [-16, 50],
        ], 7.5));
        this._followGlide(dt);
        if (this._nearestEnemy(40)) {
          this._aimAtNearest(dt, 6);
          this._bursts(dt, 0.45, 0.5);
        }
        break;
      }

      // ---- crane rewind (42 - 45.5s) ----------------------------------------
      case 'rewind': {
        this._once('glide-rewind', () => this._glide([[-36.5, -4]], 18.0));
        this._followGlide(dt);
        break;
      }

      // ---- route B glide (45.5 - 55.5s) ---------------------------------------
      case 'routeB': {
        this._once('glide-route-b', () => this._glide([
          [-33, -4], [-32, 4], [-44, 7], [-53, 13], [-55, 24],
          [-55, 34], [-47, 40], [-36, 42], [-24, 48], [-16, 52],
        ], 10.5));
        this._followGlide(dt);
        if (this._nearestEnemy(40)) {
          this._aimAtNearest(dt, 6);
          this._bursts(dt, 0.45, 0.55);
        }
        break;
      }

      // ---- extraction (55.5 - 64s) -------------------------------------------
      case 'extract': {
        // stand west of the parked helicopter, inside the ring
        this._once('glide-into-ring', () => this._glide([[-17, 56]], 5.0));
        const inRing = this._followGlide(dt);
        if (inRing) this._once('in-ring');
        if (this._nearestEnemy(45)) {
          this._aimAtNearest(dt, 7);
          this._bursts(dt, 0.55, 0.35);
        } else {
          this._aimAt(-14, 1.6, 40, dt, 2);
        }
        // one grenade for the environmental effects showcase
        if (t >= 58 && !this.grenadeThrown) {
          this.grenadeThrown = true;
          const e = this._nearestEnemy(45);
          if (e) this._aimAt(e.position.x, 0.2, e.position.z, dt, 20);
          this._event('grenade-throw');
          this._press('KeyG');
        }
        if (g.extraction && g.extraction.state === 'SUCCESS') {
          this._once('extraction-success');
        }
        break;
      }

      // ---- end ----------------------------------------------------------------
      case 'end': {
        if (!this.finished) {
          this.finished = true;
          this._event('demo-end');
          this.active = false;
        }
        break;
      }
    }
  }
}
