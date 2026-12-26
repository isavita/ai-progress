// ---------------------------------------------------------------------------
// AudioEngine — every sound in the game is synthesized at runtime with
// WebAudio (no audio files). Includes positional attenuation/stereo panning,
// an ambient wind bed and a two-layer adaptive music pad.
// ---------------------------------------------------------------------------

import { clamp, lerp, rand } from './utils.js';

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.volumes = { master: 0.85, sfx: 0.9, music: 0.45, ambient: 0.55 };
    this._noise = null;
    this._heartbeatTimer = 0;
    this._combatTarget = 0;
  }

  /** Must be called from a user gesture at least once. */
  ensure() {
    if (this.ready) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC();
    } catch (e) {
      return;
    }
    const ctx = this.ctx;

    this.master = ctx.createGain();
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -14;
    this.comp.knee.value = 22;
    this.comp.ratio.value = 5;
    this.comp.attack.value = 0.004;
    this.comp.release.value = 0.22;
    this.master.connect(this.comp);
    this.comp.connect(ctx.destination);

    this.sfxBus = ctx.createGain();
    this.uiBus = ctx.createGain();
    this.musicBus = ctx.createGain();
    this.ambientBus = ctx.createGain();
    for (const b of [this.sfxBus, this.uiBus, this.musicBus, this.ambientBus]) {
      b.connect(this.master);
    }
    this._applyVolumes();

    // Shared white-noise buffer.
    const len = ctx.sampleRate * 2;
    this._noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = this._noise.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

    this.ready = true;
    this._startAmbient();
    this._startMusic();
  }

  _applyVolumes() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.volumes.master, t, 0.05);
    this.sfxBus.gain.setTargetAtTime(this.volumes.sfx, t, 0.05);
    this.uiBus.gain.setTargetAtTime(this.volumes.sfx * 0.8, t, 0.05);
    this.musicBus.gain.setTargetAtTime(this.volumes.music, t, 0.05);
    this.ambientBus.gain.setTargetAtTime(this.volumes.ambient, t, 0.05);
  }

  setVolumes(v) {
    Object.assign(this.volumes, v);
    this._applyVolumes();
  }

  // -- building blocks ------------------------------------------------------

  _noiseSource() {
    const src = this.ctx.createBufferSource();
    src.buffer = this._noise;
    src.loop = true;
    src.loopStart = rand(0, 1);
    return src;
  }

  _panner(pan = 0) {
    if (this.ctx.createStereoPanner) {
      const p = this.ctx.createStereoPanner();
      p.pan.value = clamp(pan, -1, 1);
      return p;
    }
    return this.ctx.createGain();
  }

  /** Output chain with distance attenuation + lowpass + stereo pan. */
  _spatialOut({ dist = 0, pan = 0, bus } = {}) {
    const ctx = this.ctx;
    const out = ctx.createGain();
    const atten = 1 / (1 + dist * 0.09);
    out.gain.value = atten;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = lerp(9000, 500, clamp(dist / 70, 0, 1));
    const p = this._panner(pan);
    out.connect(lp);
    lp.connect(p);
    p.connect(bus || this.sfxBus);
    return out;
  }

  _envGain(t0, attack, decay, peak = 1) {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
    return g;
  }

  _osc(type, freq, t0, dur, dest, { attack = 0.002, peak = 0.3, freqEnd = null } = {}) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (freqEnd) o.frequency.exponentialRampToValueAtTime(Math.max(freqEnd, 1), t0 + dur);
    const g = this._envGain(t0, attack, dur, peak);
    o.connect(g);
    g.connect(dest);
    o.start(t0);
    o.stop(t0 + attack + dur + 0.05);
    return o;
  }

  _noiseBurst(t0, dur, dest, { type = 'bandpass', freq = 1000, q = 1, peak = 0.4, attack = 0.001, freqEnd = null } = {}) {
    const ctx = this.ctx;
    const src = this._noiseSource();
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t0);
    if (freqEnd) f.frequency.exponentialRampToValueAtTime(Math.max(freqEnd, 20), t0 + dur);
    f.Q.value = q;
    const g = this._envGain(t0, attack, dur, peak);
    src.connect(f);
    f.connect(g);
    g.connect(dest);
    src.start(t0, rand(0, 1.5));
    src.stop(t0 + attack + dur + 0.05);
  }

  _click(t0, dest, { freq = 1800, dur = 0.03, peak = 0.15, type = 'square' } = {}) {
    this._osc(type, freq, t0, dur, dest, { attack: 0.001, peak });
    this._noiseBurst(t0, dur * 0.8, dest, { freq: freq * 1.5, q: 2, peak: peak * 0.5 });
  }

  // -- weapons --------------------------------------------------------------

  shot(kind = 'rifle', spatial = {}) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const out = this._spatialOut(spatial);
    const cfg = {
      rifle: { crack: 2400, crackDur: 0.09, body: 150, bodyDur: 0.16, peak: 0.5, mech: 3200 },
      smg: { crack: 3200, crackDur: 0.06, body: 190, bodyDur: 0.09, peak: 0.38, mech: 4000 },
      shotgun: { crack: 1400, crackDur: 0.22, body: 90, bodyDur: 0.3, peak: 0.75, mech: 2200 },
      enemy: { crack: 1900, crackDur: 0.08, body: 130, bodyDur: 0.14, peak: 0.4, mech: 2800 },
      heavy: { crack: 1200, crackDur: 0.12, body: 80, bodyDur: 0.2, peak: 0.6, mech: 1800 },
      dmr: { crack: 2000, crackDur: 0.16, body: 110, bodyDur: 0.24, peak: 0.65, mech: 2400 },
    }[kind] || { crack: 2400, crackDur: 0.09, body: 150, bodyDur: 0.16, peak: 0.5, mech: 3200 };

    this._noiseBurst(t, cfg.crackDur, out, { freq: cfg.crack, q: 0.7, peak: cfg.peak, freqEnd: cfg.crack * 0.25 });
    this._noiseBurst(t, cfg.crackDur * 2.2, out, { type: 'lowpass', freq: 900, peak: cfg.peak * 0.5, freqEnd: 120 });
    this._osc('sine', cfg.body, t, cfg.bodyDur, out, { peak: cfg.peak * 0.9, freqEnd: cfg.body * 0.3 });
    this._click(t, out, { freq: cfg.mech, dur: 0.02, peak: 0.05 });
  }

  dryFire() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    this._click(t, this.sfxBus, { freq: 2400, dur: 0.025, peak: 0.12 });
  }

  reload(kind = 'rifle', duration = 2) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const out = this.sfxBus;
    if (kind === 'shotgun') {
      // pump-action: shell insertions then double pump clack
      for (let i = 0; i < 4; i++) {
        this._click(t + 0.15 + i * (duration - 0.9) / 4, out, { freq: 1500 + rand(-200, 200), dur: 0.04, peak: 0.12 });
      }
      this._click(t + duration - 0.45, out, { freq: 900, dur: 0.05, peak: 0.2, type: 'triangle' });
      this._click(t + duration - 0.25, out, { freq: 1200, dur: 0.05, peak: 0.2, type: 'triangle' });
      return;
    }
    this._click(t + 0.08, out, { freq: 1100, dur: 0.04, peak: 0.14 });          // mag release
    this._noiseBurst(t + 0.18, 0.12, out, { freq: 600, q: 1, peak: 0.08 });     // mag out
    this._click(t + duration * 0.55, out, { freq: 1400, dur: 0.05, peak: 0.16 }); // mag in
    this._click(t + duration * 0.8, out, { freq: 2000, dur: 0.04, peak: 0.14 });  // bolt
    this._noiseBurst(t + duration * 0.8, 0.08, out, { freq: 2500, q: 2, peak: 0.06 });
  }

  weaponSwap() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    this._noiseBurst(t, 0.12, this.sfxBus, { freq: 800, q: 0.8, peak: 0.08 });
    this._click(t + 0.16, this.sfxBus, { freq: 1600, dur: 0.04, peak: 0.12 });
  }

  // -- feedback -------------------------------------------------------------

  hitmarker(headshot = false) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    if (headshot) {
      this._osc('sine', 2650, t, 0.07, this.uiBus, { peak: 0.16 });
      this._osc('sine', 3950, t, 0.05, this.uiBus, { peak: 0.1 });
    } else {
      this._osc('square', 1750, t, 0.028, this.uiBus, { peak: 0.08 });
    }
  }

  killConfirm(headshot = false) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    this._osc('triangle', headshot ? 880 : 620, t, 0.09, this.uiBus, { peak: 0.14 });
    this._osc('triangle', headshot ? 1320 : 930, t + 0.06, 0.12, this.uiBus, { peak: 0.12 });
  }

  hurt() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    this._noiseBurst(t, 0.14, this.sfxBus, { type: 'lowpass', freq: 500, peak: 0.3, freqEnd: 100 });
    this._osc('sine', 95, t, 0.18, this.sfxBus, { peak: 0.3, freqEnd: 45 });
  }

  heartbeat() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    this._osc('sine', 60, t, 0.09, this.sfxBus, { peak: 0.22, freqEnd: 40 });
    this._osc('sine', 55, t + 0.16, 0.1, this.sfxBus, { peak: 0.16, freqEnd: 38 });
  }

  footstep(volume = 0.12, pan = 0, surface = 'concrete') {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const out = this._spatialOut({ dist: 0, pan });
    out.gain.value = volume * 6;
    const freq = surface === 'metal' ? rand(900, 1300) : rand(350, 650);
    this._noiseBurst(t, 0.07, out, { type: 'lowpass', freq, peak: 0.5, freqEnd: freq * 0.4 });
    this._osc('sine', rand(65, 90), t, 0.06, out, { peak: 0.25, freqEnd: 40 });
  }

  impact(surface = 'concrete', spatial = {}) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const out = this._spatialOut(spatial);
    if (surface === 'metal') {
      this._osc('sine', rand(2200, 3400), t, 0.09, out, { peak: 0.09, freqEnd: 1400 });
      this._noiseBurst(t, 0.05, out, { freq: 4000, q: 3, peak: 0.12 });
    } else if (surface === 'flesh') {
      this._noiseBurst(t, 0.09, out, { type: 'lowpass', freq: 700, peak: 0.25, freqEnd: 150 });
    } else {
      this._noiseBurst(t, 0.06, out, { freq: rand(1500, 2600), q: 1.5, peak: 0.14 });
      this._noiseBurst(t, 0.1, out, { type: 'lowpass', freq: 500, peak: 0.1, freqEnd: 120 });
    }
  }

  explosion(spatial = {}) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const out = this._spatialOut(spatial);
    out.gain.value *= 1.4;
    this._noiseBurst(t, 0.9, out, { type: 'lowpass', freq: 1600, peak: 0.9, freqEnd: 60 });
    this._noiseBurst(t, 0.25, out, { freq: 3000, q: 0.5, peak: 0.5, freqEnd: 400 });
    this._osc('sine', 100, t, 0.7, out, { peak: 0.8, freqEnd: 28 });
    for (let i = 0; i < 5; i++) {
      this._noiseBurst(t + 0.15 + rand(0, 0.7), 0.05, out, { freq: rand(800, 2500), q: 2, peak: 0.1 });
    }
  }

  grenadePin() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    this._click(t, this.sfxBus, { freq: 2800, dur: 0.03, peak: 0.12 });
    this._osc('sine', 3200, t + 0.02, 0.18, this.sfxBus, { peak: 0.05, freqEnd: 2600 });
  }

  /** Smoke canister pop + long hissing discharge. */
  smokePop(spatial = {}) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const out = this._spatialOut(spatial);
    this._noiseBurst(t, 0.12, out, { type: 'lowpass', freq: 900, peak: 0.5, freqEnd: 200 });
    this._osc('sine', 140, t, 0.15, out, { peak: 0.25, freqEnd: 60 });
    // hiss: filtered noise with a long decay
    this._noiseBurst(t + 0.05, 2.6, out, { type: 'highpass', freq: 2400, peak: 0.10, attack: 0.15, freqEnd: 1200 });
    this._noiseBurst(t + 0.05, 3.2, out, { type: 'bandpass', freq: 700, q: 0.6, peak: 0.08, attack: 0.3, freqEnd: 400 });
  }

  meleeSwing() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    this._noiseBurst(t, 0.14, this.sfxBus, { freq: 700, q: 0.7, peak: 0.12, freqEnd: 2600, attack: 0.04 });
  }

  enemyAlert(spatial = {}) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const out = this._spatialOut(spatial);
    out.gain.value *= 0.5;
    this._osc('square', 1400, t, 0.04, out, { peak: 0.05 });
    this._osc('square', 1900, t + 0.07, 0.05, out, { peak: 0.05 });
  }

  grenadeBounce(strength = 1, spatial = {}) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const out = this._spatialOut(spatial);
    this._osc('sine', rand(200, 320), t, 0.07, out, { peak: 0.12 * strength, freqEnd: 90 });
    this._click(t, out, { freq: 1400, dur: 0.02, peak: 0.05 * strength });
  }

  // -- UI / stingers --------------------------------------------------------

  uiClick() {
    if (!this.ready) return;
    this._click(this.ctx.currentTime, this.uiBus, { freq: 1300, dur: 0.03, peak: 0.1 });
  }

  uiHover() {
    if (!this.ready) return;
    this._osc('sine', 900, this.ctx.currentTime, 0.02, this.uiBus, { peak: 0.03 });
  }

  waveStart(wave = 1) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const out = this._spatialOut({});
    out.gain.value = 0.5;
    const root = 73.42 * Math.pow(2, ((wave - 1) % 4) / 12); // D2 with slight rise
    for (const [mult, peak] of [[1, 0.16], [1.5, 0.1], [2, 0.08], [2.99, 0.05]]) {
      this._osc('sawtooth', root * mult, t, 1.4, out, { attack: 0.04, peak, freqEnd: root * mult * 0.98 });
    }
    this._noiseBurst(t, 0.5, out, { type: 'lowpass', freq: 400, peak: 0.2, freqEnd: 2000, attack: 0.2 });
    this._osc('sine', 60, t, 0.8, out, { peak: 0.35, freqEnd: 35 });
  }

  death() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const out = this._spatialOut({});
    this._osc('sawtooth', 220, t, 1.4, out, { peak: 0.2, freqEnd: 40 });
    this._osc('sine', 110, t, 1.6, out, { peak: 0.3, freqEnd: 30 });
    this._noiseBurst(t, 1.2, out, { type: 'lowpass', freq: 800, peak: 0.2, freqEnd: 60 });
  }

  respawn() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const out = this._spatialOut({});
    this._osc('sine', 330, t, 0.12, out, { peak: 0.12 });
    this._osc('sine', 495, t + 0.09, 0.12, out, { peak: 0.12 });
    this._osc('sine', 660, t + 0.18, 0.2, out, { peak: 0.14 });
  }

  /** Care-package pickup chime. kind: 'health' | 'ammo' */
  pickup(kind = 'ammo') {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const out = this._spatialOut({});
    if (kind === 'health') {
      this._osc('sine', 520, t, 0.1, out, { peak: 0.14 });
      this._osc('sine', 780, t + 0.08, 0.16, out, { peak: 0.14 });
    } else {
      this._click(t, out, { freq: 900, dur: 0.04, peak: 0.12 });
      this._osc('square', 440, t + 0.05, 0.07, out, { peak: 0.08 });
      this._osc('square', 660, t + 0.12, 0.09, out, { peak: 0.08 });
    }
  }

  // -- ambient + music ------------------------------------------------------

  _startAmbient() {
    const ctx = this.ctx;
    // Wind: looped noise through a slowly wandering lowpass.
    const wind = this._noiseSource();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 420;
    lp.Q.value = 0.4;
    const g = ctx.createGain();
    g.gain.value = 0.05;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 180;
    lfo.connect(lfoGain);
    lfoGain.connect(lp.frequency);
    const lfo2 = ctx.createOscillator();
    lfo2.frequency.value = 0.11;
    const lfo2Gain = ctx.createGain();
    lfo2Gain.gain.value = 0.025;
    lfo2.connect(lfo2Gain);
    lfo2Gain.connect(g.gain);
    wind.connect(lp);
    lp.connect(g);
    g.connect(this.ambientBus);
    wind.start();
    lfo.start();
    lfo2.start();
  }

  _startMusic() {
    const ctx = this.ctx;
    // Dark pad: detuned saws on D minor, slowly filtered.
    this.padGain = ctx.createGain();
    this.padGain.gain.value = 0.05;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 320;
    lp.Q.value = 1.2;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.05;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 140;
    lfo.connect(lfoGain);
    lfoGain.connect(lp.frequency);
    lp.connect(this.padGain);
    this.padGain.connect(this.musicBus);
    for (const [f, det] of [[73.42, -6], [73.42, 5], [110, 3], [146.83, -4], [174.61, 6]]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.detune.value = det;
      const og = ctx.createGain();
      og.gain.value = 0.22;
      o.connect(og);
      og.connect(lp);
      o.start();
    }
    lfo.start();

    // Combat layer: pulsing bass + noise rhythm, crossfaded by intensity.
    this.combatGain = ctx.createGain();
    this.combatGain.gain.value = 0;
    this.combatGain.connect(this.musicBus);

    const bass = ctx.createOscillator();
    bass.type = 'square';
    bass.frequency.value = 36.71; // D1
    const bassLp = ctx.createBiquadFilter();
    bassLp.type = 'lowpass';
    bassLp.frequency.value = 160;
    const bassPulse = ctx.createGain();
    bassPulse.gain.value = 0;
    const pulseLfo = ctx.createOscillator();
    pulseLfo.type = 'sine';
    pulseLfo.frequency.value = 1.9;
    const pulseDepth = ctx.createGain();
    pulseDepth.gain.value = 0.5;
    pulseLfo.connect(pulseDepth);
    pulseDepth.connect(bassPulse.gain);
    bass.connect(bassLp);
    bassLp.connect(bassPulse);
    bassPulse.connect(this.combatGain);
    bass.start();
    pulseLfo.start();

    const hats = this._noiseSource();
    const hatBp = ctx.createBiquadFilter();
    hatBp.type = 'bandpass';
    hatBp.frequency.value = 6500;
    hatBp.Q.value = 1.5;
    const hatPulse = ctx.createGain();
    hatPulse.gain.value = 0;
    const hatLfo = ctx.createOscillator();
    hatLfo.type = 'triangle';
    hatLfo.frequency.value = 3.8;
    const hatDepth = ctx.createGain();
    hatDepth.gain.value = 0.5;
    hatLfo.connect(hatDepth);
    hatDepth.connect(hatPulse.gain);
    hats.connect(hatBp);
    hatBp.connect(hatPulse);
    hatPulse.connect(this.combatGain);
    hats.start();
    hatLfo.start();
  }

  /** 0 = exploration, 1 = full combat. Crossfades the combat music layer. */
  setCombatIntensity(v) {
    this._combatTarget = clamp(v, 0, 1);
    if (!this.ready) return;
    this.combatGain.gain.setTargetAtTime(this._combatTarget * 0.5, this.ctx.currentTime, 0.8);
    this.padGain.gain.setTargetAtTime(0.05 + this._combatTarget * 0.03, this.ctx.currentTime, 0.8);
  }

  /** Positional helper: distance + stereo pan of a world position relative to listener.
   *  `listener` may be a Player instance (uses position + eyeHeight + yaw) or {x,y,z,yaw}. */
  spatial(pos, listener) {
    const lp = listener.position || listener;
    const lx = lp.x || 0;
    const ly = (lp.y || 0) + (listener.eyeHeight || 0);
    const lz = lp.z || 0;
    const yaw = listener.yaw || 0;
    const dx = pos.x - lx;
    const dy = (pos.y || 0) - ly;
    const dz = pos.z - lz;
    const dist = Math.hypot(dx, dy, dz);
    // listener right vector for yaw convention forward=(-sin,-cos)
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    const flat = Math.hypot(dx, dz);
    const inv = flat > 0.001 ? 1 / flat : 0;
    const pan = clamp((dx * rx + dz * rz) * inv, -1, 1) * 0.85;
    return { dist, pan };
  }
}
