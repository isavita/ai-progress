// ---------------------------------------------------------------------------
// TextureLibrary — all surface textures and particle sprites are painted
// procedurally onto canvases at load time (no image assets).
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import { mulberry32 } from '../core/utils.js';

function makeCanvas(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  draw(ctx, size);
  return c;
}

function noiseOverlay(ctx, size, rng, { count = 4000, alpha = 0.06, light = true } = {}) {
  for (let i = 0; i < count; i++) {
    const v = light ? 255 : 0;
    ctx.fillStyle = `rgba(${v},${v},${v},${alpha * rng()})`;
    const s = 1 + rng() * 2;
    ctx.fillRect(rng() * size, rng() * size, s, s);
  }
}

function stains(ctx, size, rng, count = 14, color = '0,0,0', maxAlpha = 0.12) {
  for (let i = 0; i < count; i++) {
    const x = rng() * size, y = rng() * size;
    const r = 8 + rng() * size * 0.22;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(${color},${maxAlpha * (0.4 + rng() * 0.6)})`);
    g.addColorStop(1, `rgba(${color},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
}

/**
 * Tileable FBM value-noise baked into a canvas (used for the sky cloud deck).
 * Baking once at load is dramatically cheaper than evaluating noise per pixel
 * in the sky shader every frame — on software renderers it's the difference
 * between 18s/frame and 0.5s/frame.
 */
function makeTileableNoise(size, baseFreq, octaves, rng) {
  const data = new Float32Array(size * size);
  let amp = 1;
  let totalAmp = 0;
  for (let o = 0; o < octaves; o++) {
    const freq = baseFreq << o;
    const lattice = new Float32Array(freq * freq);
    for (let i = 0; i < lattice.length; i++) lattice[i] = rng();
    for (let y = 0; y < size; y++) {
      const fy = (y / size) * freq;
      const y0 = Math.floor(fy) % freq;
      const y1 = (y0 + 1) % freq;
      let ty = fy - Math.floor(fy);
      ty = ty * ty * (3 - 2 * ty);
      for (let x = 0; x < size; x++) {
        const fx = (x / size) * freq;
        const x0 = Math.floor(fx) % freq;
        const x1 = (x0 + 1) % freq;
        let tx = fx - Math.floor(fx);
        tx = tx * tx * (3 - 2 * tx);
        const a = lattice[y0 * freq + x0];
        const b = lattice[y0 * freq + x1];
        const c = lattice[y1 * freq + x0];
        const d = lattice[y1 * freq + x1];
        const top = a + (b - a) * tx;
        const bot = c + (d - c) * tx;
        data[y * size + x] += amp * (top + (bot - top) * ty);
      }
    }
    totalAmp += amp;
    amp *= 0.5;
  }
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let i = 0; i < data.length; i++) {
    const v = Math.max(0, Math.min(255, Math.round((data[i] / totalAmp) * 255)));
    img.data[i * 4] = v;
    img.data[i * 4 + 1] = v;
    img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

const PAINTERS = {
  asphalt(ctx, size, rng) {
    ctx.fillStyle = '#4b4f57';
    ctx.fillRect(0, 0, size, size);
    noiseOverlay(ctx, size, rng, { count: 9000, alpha: 0.10 });
    noiseOverlay(ctx, size, rng, { count: 5000, alpha: 0.08, light: false });
    stains(ctx, size, rng, 10, '0,0,0', 0.18);
    // cracks
    ctx.strokeStyle = 'rgba(15,15,18,0.5)';
    for (let i = 0; i < 5; i++) {
      ctx.lineWidth = 0.7 + rng();
      ctx.beginPath();
      let x = rng() * size, y = rng() * size;
      ctx.moveTo(x, y);
      for (let j = 0; j < 8; j++) {
        x += (rng() - 0.5) * 40;
        y += (rng() - 0.5) * 40;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  },

  concrete(ctx, size, rng) {
    ctx.fillStyle = '#9a978f';
    ctx.fillRect(0, 0, size, size);
    noiseOverlay(ctx, size, rng, { count: 6000, alpha: 0.07 });
    noiseOverlay(ctx, size, rng, { count: 3000, alpha: 0.05, light: false });
    stains(ctx, size, rng, 16, '40,38,34', 0.14);
    // form-work panel seams
    ctx.strokeStyle = 'rgba(60,58,54,0.35)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(1, 1, size - 2, size - 2);
    ctx.beginPath();
    ctx.moveTo(size / 2, 0); ctx.lineTo(size / 2, size);
    ctx.moveTo(0, size / 2); ctx.lineTo(size, size / 2);
    ctx.stroke();
    // tie holes
    ctx.fillStyle = 'rgba(50,48,45,0.5)';
    for (const [x, y] of [[size * 0.25, size * 0.25], [size * 0.75, size * 0.25], [size * 0.25, size * 0.75], [size * 0.75, size * 0.75]]) {
      ctx.beginPath(); ctx.arc(x, y, 2.2, 0, 7); ctx.fill();
    }
  },

  concreteDark(ctx, size, rng) {
    PAINTERS.concrete(ctx, size, rng);
    ctx.fillStyle = 'rgba(30,32,36,0.45)';
    ctx.fillRect(0, 0, size, size);
    stains(ctx, size, rng, 10, '0,0,0', 0.2);
  },

  metal(ctx, size, rng) {
    ctx.fillStyle = '#7d848c';
    ctx.fillRect(0, 0, size, size);
    // brushed streaks
    for (let i = 0; i < 500; i++) {
      const y = rng() * size;
      ctx.strokeStyle = `rgba(${rng() > 0.5 ? '255,255,255' : '20,24,28'},${0.03 + rng() * 0.05})`;
      ctx.lineWidth = 0.6 + rng();
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y + (rng() - 0.5) * 4);
      ctx.stroke();
    }
    stains(ctx, size, rng, 8, '60,40,20', 0.12); // rust hints
    // rivets around border
    ctx.fillStyle = 'rgba(40,44,48,0.8)';
    for (let i = 0; i < 8; i++) {
      const p = (i + 0.5) * size / 8;
      for (const [x, y] of [[p, 6], [p, size - 6], [6, p], [size - 6, p]]) {
        ctx.beginPath(); ctx.arc(x, y, 2, 0, 7); ctx.fill();
      }
    }
  },

  hazard(ctx, size, rng) {
    ctx.fillStyle = '#e8b41c';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#1d1d1f';
    const w = size / 4;
    ctx.save();
    ctx.translate(size / 2, size / 2);
    ctx.rotate(-Math.PI / 4);
    for (let i = -4; i < 8; i += 2) ctx.fillRect(i * w, -size, w, size * 2);
    ctx.restore();
    noiseOverlay(ctx, size, rng, { count: 2500, alpha: 0.08, light: false });
    stains(ctx, size, rng, 8, '0,0,0', 0.15);
  },

  crate(ctx, size, rng) {
    ctx.fillStyle = '#7a5a34';
    ctx.fillRect(0, 0, size, size);
    // planks
    const planks = 5;
    for (let i = 0; i < planks; i++) {
      const y = (i * size) / planks;
      ctx.fillStyle = `rgba(${90 + rng() * 40},${65 + rng() * 30},${35 + rng() * 20},0.55)`;
      ctx.fillRect(0, y + 1, size, size / planks - 2);
      ctx.strokeStyle = 'rgba(40,26,12,0.6)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(0, y, size, size / planks);
    }
    // grain
    ctx.strokeStyle = 'rgba(50,32,14,0.25)';
    for (let i = 0; i < 60; i++) {
      const y = rng() * size;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(size * 0.3, y + rng() * 6 - 3, size * 0.6, y + rng() * 6 - 3, size, y);
      ctx.stroke();
    }
    // diagonal brace
    ctx.strokeStyle = 'rgba(60,40,18,0.9)';
    ctx.lineWidth = size * 0.06;
    ctx.beginPath();
    ctx.moveTo(0, 0); ctx.lineTo(size, size);
    ctx.stroke();
    // stencil
    ctx.fillStyle = 'rgba(20,20,20,0.55)';
    ctx.font = `bold ${size * 0.09}px monospace`;
    ctx.fillText('MIL-SPEC', size * 0.08, size * 0.2);
    ctx.fillText('7.62 x 51', size * 0.08, size * 0.32);
    noiseOverlay(ctx, size, rng, { count: 2000, alpha: 0.06, light: false });
  },

  sandbag(ctx, size, rng) {
    ctx.fillStyle = '#8a7a56';
    ctx.fillRect(0, 0, size, size);
    const rows = 4, cols = 3;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const w = size / cols, h = size / rows;
        const x = c * w + (r % 2 ? w * 0.5 : 0) - w * 0.25;
        const y = r * h;
        const g = ctx.createRadialGradient(x + w / 2, y + h / 2, 2, x + w / 2, y + h / 2, w * 0.7);
        g.addColorStop(0, `rgba(${150 + rng() * 30},${135 + rng() * 25},${95 + rng() * 20},1)`);
        g.addColorStop(1, 'rgba(90,78,52,1)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(x + w / 2, y + h / 2, w * 0.52, h * 0.46, 0, 0, 7);
        ctx.fill();
        ctx.strokeStyle = 'rgba(60,50,32,0.5)';
        ctx.stroke();
      }
    }
    noiseOverlay(ctx, size, rng, { count: 3000, alpha: 0.07, light: false });
  },

  roof(ctx, size, rng) {
    ctx.fillStyle = '#4c4a47';
    ctx.fillRect(0, 0, size, size);
    noiseOverlay(ctx, size, rng, { count: 12000, alpha: 0.12 });
    noiseOverlay(ctx, size, rng, { count: 6000, alpha: 0.1, light: false });
    stains(ctx, size, rng, 12, '0,0,0', 0.2);
    ctx.strokeStyle = 'rgba(30,30,32,0.4)';
    ctx.lineWidth = 2;
    ctx.strokeRect(0, 0, size, size);
  },

  container(ctx, size, rng, base = '#7a3b2e') {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, size, size);
    // vertical corrugation ribs
    const ribs = 16;
    for (let i = 0; i < ribs; i++) {
      const x = (i * size) / ribs;
      const g = ctx.createLinearGradient(x, 0, x + size / ribs, 0);
      g.addColorStop(0, 'rgba(0,0,0,0.28)');
      g.addColorStop(0.5, 'rgba(255,255,255,0.10)');
      g.addColorStop(1, 'rgba(0,0,0,0.28)');
      ctx.fillStyle = g;
      ctx.fillRect(x, 0, size / ribs, size);
    }
    // top/bottom rails
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(0, 0, size, size * 0.05);
    ctx.fillRect(0, size * 0.95, size, size * 0.05);
    // rust streaks
    for (let i = 0; i < 22; i++) {
      const x = rng() * size;
      const h = 10 + rng() * size * 0.5;
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, 'rgba(96,52,24,0.5)');
      g.addColorStop(1, 'rgba(96,52,24,0)');
      ctx.fillStyle = g;
      ctx.save();
      ctx.translate(x, rng() * size * 0.4);
      ctx.fillRect(-1.5, 0, 3, h);
      ctx.restore();
    }
    noiseOverlay(ctx, size, rng, { count: 3000, alpha: 0.07, light: false });
  },

  windowLit(ctx, size, rng) {
    const g = ctx.createLinearGradient(0, 0, 0, size);
    g.addColorStop(0, '#ffd9a0');
    g.addColorStop(0.6, '#e8a95c');
    g.addColorStop(1, '#8a5a2e');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    // window frame cross
    ctx.fillStyle = '#2a2c30';
    ctx.fillRect(size * 0.47, 0, size * 0.06, size);
    ctx.fillRect(0, size * 0.47, size, size * 0.06);
    ctx.strokeStyle = '#2a2c30';
    ctx.lineWidth = size * 0.05;
    ctx.strokeRect(0, 0, size, size);
    // silhouette blinds
    ctx.fillStyle = 'rgba(60,40,20,0.35)';
    for (let i = 0; i < 6; i++) ctx.fillRect(0, (i * size) / 6, size, size * 0.03);
  },

  bulletHole(ctx, size, rng) {
    ctx.clearRect(0, 0, size, size);
    const c = size / 2;
    const g = ctx.createRadialGradient(c, c, 1, c, c, size * 0.5);
    g.addColorStop(0, 'rgba(5,5,6,1)');
    g.addColorStop(0.18, 'rgba(12,12,14,0.95)');
    g.addColorStop(0.35, 'rgba(40,38,36,0.55)');
    g.addColorStop(0.6, 'rgba(60,58,54,0.18)');
    g.addColorStop(1, 'rgba(60,58,54,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    // cracks
    ctx.strokeStyle = 'rgba(20,20,22,0.5)';
    for (let i = 0; i < 7; i++) {
      const a = rng() * Math.PI * 2;
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(c + Math.cos(a) * size * 0.08, c + Math.sin(a) * size * 0.08);
      ctx.lineTo(c + Math.cos(a) * size * (0.2 + rng() * 0.25), c + Math.sin(a) * size * (0.2 + rng() * 0.25));
      ctx.stroke();
    }
  },

  // -- particle sprites ------------------------------------------------------

  spark(ctx, size) {
    const c = size / 2;
    const g = ctx.createRadialGradient(c, c, 0, c, c, c);
    g.addColorStop(0, 'rgba(255,255,235,1)');
    g.addColorStop(0.25, 'rgba(255,210,120,0.9)');
    g.addColorStop(0.6, 'rgba(255,140,40,0.35)');
    g.addColorStop(1, 'rgba(255,120,20,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  },

  smoke(ctx, size, rng) {
    const c = size / 2;
    const g = ctx.createRadialGradient(c, c, 0, c, c, c);
    g.addColorStop(0, 'rgba(190,190,195,0.55)');
    g.addColorStop(0.5, 'rgba(150,150,158,0.28)');
    g.addColorStop(1, 'rgba(120,120,130,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    // mottling
    for (let i = 0; i < 24; i++) {
      const x = rng() * size, y = rng() * size, r = 4 + rng() * size * 0.15;
      const gg = ctx.createRadialGradient(x, y, 0, x, y, r);
      gg.addColorStop(0, 'rgba(210,210,215,0.10)');
      gg.addColorStop(1, 'rgba(210,210,215,0)');
      ctx.fillStyle = gg;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
  },

  flash(ctx, size) {
    const c = size / 2;
    ctx.translate(c, c);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, c);
    g.addColorStop(0, 'rgba(255,255,240,1)');
    g.addColorStop(0.2, 'rgba(255,225,150,0.95)');
    g.addColorStop(0.5, 'rgba(255,160,60,0.4)');
    g.addColorStop(1, 'rgba(255,120,30,0)');
    ctx.fillStyle = g;
    // star spikes
    ctx.beginPath();
    const spikes = 7;
    for (let i = 0; i < spikes * 2; i++) {
      const a = (i / (spikes * 2)) * Math.PI * 2;
      const r = i % 2 === 0 ? c * (0.75 + Math.random() * 0.25) : c * 0.28;
      ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 0, c * 0.3, 0, 7);
    ctx.fill();
  },

  blood(ctx, size) {
    const c = size / 2;
    const g = ctx.createRadialGradient(c, c, 0, c, c, c);
    g.addColorStop(0, 'rgba(150,10,10,0.95)');
    g.addColorStop(0.4, 'rgba(120,8,8,0.6)');
    g.addColorStop(1, 'rgba(90,5,5,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  },

  ring(ctx, size) {
    const c = size / 2;
    ctx.strokeStyle = 'rgba(255,220,160,0.9)';
    ctx.lineWidth = size * 0.06;
    ctx.beginPath();
    ctx.arc(c, c, c * 0.8, 0, 7);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,180,90,0.4)';
    ctx.lineWidth = size * 0.12;
    ctx.beginPath();
    ctx.arc(c, c, c * 0.72, 0, 7);
    ctx.stroke();
  },

  flare(ctx, size) {
    const c = size / 2;
    const g = ctx.createRadialGradient(c, c, 0, c, c, c);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.15, 'rgba(255,240,200,0.8)');
    g.addColorStop(0.4, 'rgba(255,190,110,0.25)');
    g.addColorStop(1, 'rgba(255,160,60,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  },
};

export class TextureLibrary {
  constructor(renderer) {
    this.renderer = renderer;
    this.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    this.base = new Map();
    this.cache = new Map();
  }

  _base(name, variant) {
    const key = variant ? `${name}:${variant}` : name;
    if (this.base.has(key)) return this.base.get(key);
    const rng = mulberry32(1337 + key.length * 7919 + name.charCodeAt(0) * 131);
    const size = ['asphalt', 'concrete', 'concreteDark', 'roof', 'container', 'clouds'].includes(name) ? 512 : 256;
    const canvas = makeCanvas(size, (ctx, s) => {
      if (name === 'container') PAINTERS.container(ctx, s, rng, variant || '#7a3b2e');
      else if (name === 'clouds') ctx.drawImage(makeTileableNoise(s, 8, 5, rng), 0, 0);
      else PAINTERS[name](ctx, s, rng);
    });
    const tex = new THREE.CanvasTexture(canvas);
    // clouds are data (noise), not color — keep them linear
    tex.colorSpace = name === 'clouds' ? THREE.NoColorSpace : THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = this.anisotropy;
    this.base.set(key, tex);
    return tex;
  }

  /** Get a texture with a given repeat; clones are cached per (name, rx, ry). */
  get(name, rx = 1, ry = 1, variant) {
    const key = `${name}:${variant || ''}:${rx}:${ry}`;
    if (this.cache.has(key)) return this.cache.get(key);
    const t = this._base(name, variant).clone();
    t.needsUpdate = true;
    t.repeat.set(rx, ry);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = this.anisotropy;
    // clone() preserves the base colorSpace (clouds stay linear data)
    this.cache.set(key, t);
    return t;
  }

  sprite(name) {
    const key = `sprite:${name}`;
    if (this.cache.has(key)) return this.cache.get(key);
    const t = this._base(name);
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    this.cache.set(key, t);
    return t;
  }
}
