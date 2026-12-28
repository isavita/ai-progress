import {
  clamp, lerp, damp, rand, randInt, pick, chance, TAU, DEG,
  mulberry32, angleDelta, moveTowards, easeOutCubic, easeInCubic,
  easeOutBack, formatTime, dist2D, dist2DSq,
} from './utils.js';

// ---------------------------------------------------------------------------
// Input: physical devices -> named actions. Gameplay only ever reads actions.
// ---------------------------------------------------------------------------

export const DEFAULT_BINDINGS = {
  forward: ['KeyW', 'ArrowUp'],
  back: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  sprint: ['ShiftLeft', 'ShiftRight'],
  jump: ['Space'],
  crouch: ['ControlLeft', 'ControlRight', 'KeyC'],
  reload: ['KeyR'],
  fire: ['Mouse0'],
  aim: ['Mouse2'],
  weapon1: ['Digit1'],
  weapon2: ['Digit2'],
  weapon3: ['Digit3'],
  lastWeapon: ['KeyQ'],
  grenade: ['KeyG'],
  smoke: ['KeyT'],
  melee: ['KeyV'],
  interact: ['KeyE'],
  scoreboard: ['Tab'],
  pause: ['Escape'],
};

const MOUSE_CODES = { Mouse0: 0, Mouse1: 1, Mouse2: 2 };

export class Input {
  constructor(canvas, { onPause, onLockChange } = {}) {
    this.canvas = canvas;
    this.bindings = DEFAULT_BINDINGS;
    this.keysDown = new Set();
    this.keysPressed = new Set();
    this.mouseDown = [false, false, false];
    this.mousePressed = [false, false, false];
    this.mouseReleased = [false, false, false];
    this.lookDX = 0;
    this.lookDY = 0;
    this.wheelDelta = 0;
    this.locked = false;
    this.enabled = false;       // gameplay input only counts while enabled
    this.sensitivity = 1.0;
    this.invertY = false;
    this.onPause = onPause || (() => {});
    this.onLockChange = onLockChange || (() => {});
    this._anyInputCallbacks = [];

    this._bind();
  }

  _bind() {
    window.addEventListener('keydown', (e) => {
      if (e.repeat) {
        if (this.enabled && this._isGameKey(e.code)) e.preventDefault();
        return;
      }
      this.keysDown.add(e.code);
      this.keysPressed.add(e.code);
      this._emitAny();
      if (this.enabled && this._isGameKey(e.code)) e.preventDefault();
      if (e.code === 'Escape') this.onPause();
    });
    window.addEventListener('keyup', (e) => {
      this.keysDown.delete(e.code);
    });
    window.addEventListener('blur', () => {
      this.keysDown.clear();
      this.mouseDown = [false, false, false];
    });

    window.addEventListener('mousedown', (e) => {
      if (e.target !== this.canvas && this.locked) return;
      if (e.button <= 2) {
        this.mouseDown[e.button] = true;
        this.mousePressed[e.button] = true;
      }
      this._emitAny();
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button <= 2) {
        this.mouseDown[e.button] = false;
        this.mouseReleased[e.button] = true;
      }
    });
    window.addEventListener('contextmenu', (e) => {
      if (e.target === this.canvas) e.preventDefault();
    });
    window.addEventListener('mousemove', (e) => {
      if (!this.locked || !this.enabled) return;
      this.lookDX += e.movementX || 0;
      this.lookDY += e.movementY || 0;
    });
    window.addEventListener('wheel', (e) => {
      if (!this.enabled) return;
      this.wheelDelta += Math.sign(e.deltaY);
      if (this.locked) e.preventDefault();
    }, { passive: false });

    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.canvas;
      if (!this.locked) {
        this.keysDown.clear();
        this.mouseDown = [false, false, false];
      }
      this.onLockChange(this.locked);
    });
  }

  _isGameKey(code) {
    return ['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
      'ControlLeft', 'ControlRight'].includes(code);
  }

  _emitAny() {
    for (const cb of this._anyInputCallbacks) cb();
  }

  onAnyInput(cb) { this._anyInputCallbacks.push(cb); }

  requestLock() {
    if (this.locked) return;
    const p = this.canvas.requestPointerLock?.();
    if (p && p.catch) p.catch(() => {});
  }

  exitLock() {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  _bindingMatches(action, code) {
    const b = this.bindings[action];
    return !!b && b.includes(code);
  }

  /** Held state of an action (level trigger). */
  down(action) {
    if (!this.enabled) return false;
    const b = this.bindings[action];
    if (!b) return false;
    for (const code of b) {
      if (code.startsWith('Mouse')) {
        if (this.mouseDown[MOUSE_CODES[code]]) return true;
      } else if (this.keysDown.has(code)) return true;
    }
    return false;
  }

  /** Edge state: true only on the frame the action went down. */
  pressed(action) {
    if (!this.enabled) return false;
    const b = this.bindings[action];
    if (!b) return false;
    for (const code of b) {
      if (code.startsWith('Mouse')) {
        if (this.mousePressed[MOUSE_CODES[code]]) return true;
      } else if (this.keysPressed.has(code)) return true;
    }
    return false;
  }

  released(action) {
    if (!this.enabled) return false;
    const b = this.bindings[action];
    if (!b) return false;
    for (const code of b) {
      if (code.startsWith('Mouse')) {
        if (this.mouseReleased[MOUSE_CODES[code]]) return true;
      }
    }
    return false;
  }

  /** Movement vector in local space: x = strafe (right+), y = forward (forward+). */
  moveVector() {
    let x = 0, y = 0;
    if (this.down('forward')) y += 1;
    if (this.down('back')) y -= 1;
    if (this.down('right')) x += 1;
    if (this.down('left')) x -= 1;
    const len = Math.hypot(x, y);
    if (len > 1) { x /= len; y /= len; }
    return { x, y };
  }

  /** Consume accumulated mouse look. Returns radians of yaw/pitch. */
  consumeLook() {
    const sens = 0.0022 * this.sensitivity;
    const yaw = -this.lookDX * sens;
    const pitch = -this.lookDY * sens * (this.invertY ? -1 : 1);
    this.lookDX = 0;
    this.lookDY = 0;
    return { yaw, pitch };
  }

  addLookDelta(dx, dy) { // used by tests / alternative devices
    this.lookDX += dx;
    this.lookDY += dy;
  }

  consumeWheel() {
    const w = this.wheelDelta;
    this.wheelDelta = 0;
    return w;
  }

  /** Clear per-frame edge state. Call once at the end of each frame. */
  endFrame() {
    this.keysPressed.clear();
    this.mousePressed = [false, false, false];
    this.mouseReleased = [false, false, false];
    this.lookDX = 0;
    this.lookDY = 0;
    this.wheelDelta = 0;
  }
}

// Re-export commonly used helpers so gameplay modules have one import site.
export {
  clamp, lerp, damp, rand, randInt, pick, chance, TAU, DEG,
  mulberry32, angleDelta, moveTowards, easeOutCubic, easeInCubic,
  easeOutBack, formatTime, dist2D, dist2DSq,
};
