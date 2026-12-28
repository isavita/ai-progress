// ---------------------------------------------------------------------------
// Extraction — "Blacksite Extraction" mission mode (stage 7).
// Explicit state machine:
//   REACH_BARRACKS -> ACTIVATE_RADIO -> REACH_EXTRACTION -> EXTRACTING
//   -> SUCCESS | FAILED
// The player crosses the map from the red barracks to the helipad, activates
// a radio inside the barracks, then holds the extraction ring for six
// accumulated seconds. Two routes exist: route A passes the trucks (short,
// little cover), route B passes the containers (long, more cover).
// Player death ends the round (FAILED). Progress on the extraction timer
// persists when the player leaves the ring.
// ---------------------------------------------------------------------------

import * as THREE from 'three';

export const EXTRACTION_STATES = [
  'REACH_BARRACKS', 'ACTIVATE_RADIO', 'REACH_EXTRACTION', 'EXTRACTING', 'SUCCESS', 'FAILED',
];

const EXTRACT_TIME = 6.0;      // accumulated seconds inside the ring
const RING_RADIUS = 6.0;       // extraction ring radius (matches the ring mesh)
const BARRACKS_RADIUS = 9.0;   // "reached the barracks" radius
const RADIO_RADIUS = 2.2;      // interaction radius for the radio
const SWEEP_TIME = 4.0;        // watchtower light sweep duration

export class Extraction {
  constructor(game) {
    this.game = game;
    this.state = 'IDLE';
    this.timer = 0;            // accumulated extraction seconds
    this.sweepT = -1;          // watchtower sweep progress (-1 = idle)
    this.responseSent = false; // one-time enemy response flag
    this.promptText = null;    // interaction prompt for the HUD
    this.marker = null;        // minimap marker {x, z}
  }

  get active() {
    return this.state !== 'IDLE' && this.state !== 'SUCCESS' && this.state !== 'FAILED';
  }

  start() {
    const g = this.game;
    const props = g.map.extractionProps;
    this.state = 'REACH_BARRACKS';
    this.timer = 0;
    this.sweepT = -1;
    this.responseSent = false;
    this.promptText = null;
    this.marker = { ...g.map.sites.barracks };
    // reset props
    props.radioLightMat.emissiveIntensity = 0.15;
    props.padLightMat.emissiveIntensity = 0.04;
    for (const pl of props.padPointLights) { pl.intensity = 0; pl.visible = false; }
    props.ringMesh.visible = false;
    props.ringMat.opacity = 0;
    props.sweepLight.intensity = 0;
    props.sweepLight.visible = false;
    // guard near the barracks approach
    g.manager.spawnAt('grunt', -30, -2);
    g.hud.announce('BLACKSITE EXTRACTION', 'REACH THE BARRACKS', 3.5);
  }

  stop() {
    const props = this.game.map.extractionProps;
    this.state = 'IDLE';
    this.promptText = null;
    this.marker = null;
    props.ringMesh.visible = false;
    props.ringMat.opacity = 0;
    props.sweepLight.intensity = 0;
    props.sweepLight.visible = false;
    for (const pl of props.padPointLights) { pl.intensity = 0; pl.visible = false; }
    props.padLightMat.emissiveIntensity = 0.04;
    props.radioLightMat.emissiveIntensity = 0.15;
  }

  /** Player died — the round ends. */
  onPlayerDeath() {
    if (this.active) {
      this.state = 'FAILED';
      this.promptText = null;
    }
  }

  update(dt) {
    if (!this.active) return;
    const g = this.game;
    const p = g.player.position;
    const props = g.map.extractionProps;
    const sites = g.map.sites;

    if (!g.player.alive) {
      this.onPlayerDeath();
      return;
    }

    // watchtower light sweep (one-shot animation)
    if (this.sweepT >= 0) {
      this.sweepT += dt;
      const t = Math.min(1, this.sweepT / SWEEP_TIME);
      // sweep the beam from the west side of the yard to the east
      props.sweepTarget.position.set(-45 + t * 55, 0, 8 + t * 26);
      props.sweepLight.visible = true;
      props.sweepLight.intensity = Math.sin(Math.PI * t) * 900;
      if (t >= 1) {
        this.sweepT = -1;
        props.sweepLight.intensity = 0;
        props.sweepLight.visible = false;
      }
    }

    // extraction ring pulse
    if (props.ringMesh.visible) {
      props.ringMat.opacity = 0.35 + Math.abs(Math.sin(g.time * 3)) * 0.4;
    }

    switch (this.state) {
      case 'REACH_BARRACKS': {
        const d = Math.hypot(p.x - sites.barracks.x, p.z - sites.barracks.z);
        this.marker = { ...sites.barracks };
        if (d < BARRACKS_RADIUS) {
          this.state = 'ACTIVATE_RADIO';
          this.marker = { ...sites.radio };
          g.hud.announce('ACTIVATE THE RADIO', 'PRESS E AT THE RADIO INSIDE BARRACKS B', 3.5);
        }
        break;
      }
      case 'ACTIVATE_RADIO': {
        this.marker = { ...sites.radio };
        const d = Math.hypot(p.x - sites.radio.x, p.z - sites.radio.z);
        const near = d < RADIO_RADIUS && Math.abs(p.y - 0) < 2.5;
        this.promptText = near ? 'PRESS E — ACTIVATE RADIO' : null;
        if (near && g.input.pressed('interact')) this._activateRadio();
        break;
      }
      case 'REACH_EXTRACTION': {
        this.promptText = null;
        this.marker = { ...sites.helipad };
        const d = Math.hypot(p.x - sites.helipad.x, p.z - sites.helipad.z);
        if (d < RING_RADIUS) {
          this.state = 'EXTRACTING';
          g.hud.announce('EXTRACTION IN PROGRESS', 'HOLD THE RING — 6 SECONDS', 2.5);
        }
        break;
      }
      case 'EXTRACTING': {
        this.marker = { ...sites.helipad };
        const d = Math.hypot(p.x - sites.helipad.x, p.z - sites.helipad.z);
        if (d < RING_RADIUS) {
          this.timer += dt; // accumulates; leaving pauses but preserves progress
          if (this.timer >= EXTRACT_TIME) this._succeed();
        }
        break;
      }
      default:
        break;
    }
  }

  _activateRadio() {
    const g = this.game;
    const props = g.map.extractionProps;
    this.state = 'REACH_EXTRACTION';
    this.promptText = null;
    this.marker = { ...g.map.sites.helipad };
    // radio confirms
    props.radioLightMat.emissiveIntensity = 2.2;
    g.audio.killConfirm(true);
    // landing pad lights on
    props.padLightMat.emissiveIntensity = 2.0;
    for (const pl of props.padPointLights) { pl.visible = true; pl.intensity = 14; }
    // extraction ring visible
    props.ringMesh.visible = true;
    // watchtower light sweeps the yard once
    this.sweepT = 0;
    g.hud.announce('RADIO ACTIVE', 'REACH THE LANDING PAD', 3.5);
    // one-time enemy response: one guard from the yard, one around the containers
    if (!this.responseSent) {
      this.responseSent = true;
      const p = g.player.position;
      const yard = g.manager.spawnAt('rusher', Math.max(-20, Math.min(20, p.x + 14)), p.z - 18);
      const containers = g.manager.spawnAt('grunt', -45, 27);
      for (const e of [yard, containers]) {
        if (!e) continue;
        e.lastKnownPos = { x: p.x, z: p.z };
        e._setState('alert'); // reaction delay + alert sound before attacking
      }
      g.hud.announce('ENEMY RESPONSE INBOUND', 'THEY KNOW YOU ARE HERE', 3);
    }
  }

  _succeed() {
    const g = this.game;
    this.state = 'SUCCESS';
    this.promptText = null;
    this.marker = null;
    g.score += 3000;
    g.hud.announce('EXTRACTION COMPLETE', 'BLACKSITE EXFILTRATED   +3000', 5);
    g.finishExtraction();
  }

  /** HUD state — shares the objective panel with operation mode. */
  getHudState() {
    if (this.state === 'IDLE') return null;
    const total = 4;
    const idx = { REACH_BARRACKS: 0, ACTIVATE_RADIO: 1, REACH_EXTRACTION: 2, EXTRACTING: 3, SUCCESS: 3, FAILED: 3 }[this.state] ?? 0;
    const titles = {
      REACH_BARRACKS: 'REACH THE BARRACKS',
      ACTIVATE_RADIO: 'ACTIVATE THE RADIO',
      REACH_EXTRACTION: 'REACH THE LANDING PAD',
      EXTRACTING: 'HOLD THE EXTRACTION RING',
      SUCCESS: 'EXTRACTION COMPLETE',
      FAILED: 'EXTRACTION FAILED',
    };
    const descs = {
      REACH_BARRACKS: 'Cross the compound to Barracks B (red B marker)',
      ACTIVATE_RADIO: 'Press E at the radio inside the barracks',
      REACH_EXTRACTION: 'Route A: past the trucks (short). Route B: through the containers (covered)',
      EXTRACTING: 'Stay inside the ring — progress is kept if you leave',
      SUCCESS: 'Exfiltration successful',
      FAILED: 'Killed in action — restart the round',
    };
    let progress = null;
    if (this.state === 'EXTRACTING') {
      progress = { value: this.timer, need: EXTRACT_TIME, label: `${Math.max(0, EXTRACT_TIME - this.timer).toFixed(1)}s REMAINING` };
    }
    return {
      index: idx,
      total,
      title: titles[this.state],
      desc: descs[this.state],
      progress,
      marker: this.marker,
      state: this.state,
      prompt: this.promptText,
      completed: this.state === 'SUCCESS',
    };
  }
}
