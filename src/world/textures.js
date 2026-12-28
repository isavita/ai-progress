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

/**
 * Sobel height→normal map baker. Reads the luminance of a painted canvas as a
 * height field and produces a tangent-space normal map (OpenGL convention,
 * matching three.js' flipY canvas upload: +green tilts toward +v). Wrapped
 * sampling keeps the result tileable. Baked once per texture at load — adds
 * rivets, plank gaps, corrugation and cracks real shading detail without
 * any extra geometry.
 */
function heightToNormal(canvas, strength = 4) {
  const size = canvas.width;
  const src = canvas.getContext('2d').getImageData(0, 0, size, size).data;
  const h = new Float32Array(size * size);
  for (let i = 0; i < h.length; i++) {
    h[i] = (src[i * 4] * 0.299 + src[i * 4 + 1] * 0.587 + src[i * 4 + 2] * 0.114) / 255;
  }
  const out = document.createElement('canvas');
  out.width = out.height = size;
  const octx = out.getContext('2d');
  const img = octx.createImageData(size, size);
  const at = (x, y) => h[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1))
               - (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1));
      const dy = (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1))
               - (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1));
      let nx = -dx * strength, ny = dy * strength, nz = 1;
      const inv = 1 / Math.hypot(nx, ny, nz);
      nx *= inv; ny *= inv; nz *= inv;
      const i = (y * size + x) * 4;
      img.data[i] = (nx * 0.5 + 0.5) * 255;
      img.data[i + 1] = (ny * 0.5 + 0.5) * 255;
      img.data[i + 2] = (nz * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  octx.putImageData(img, 0, 0);
  return out;
}

const PAINTERS = {
  // fine grain height field — only ever used through its normal map to give
  // flat-color materials (polymer, rubber, painted metal) a subtle surface.
  // Smooth tileable value noise (NOT per-pixel static — that would bake
  // extreme normals and shimmer under minification).
  micro(ctx, size, rng) {
    ctx.drawImage(makeTileableNoise(size, 16, 3, rng), 0, 0);
    // compress contrast toward mid-gray so the baked normals stay gentle
    ctx.fillStyle = 'rgba(128,128,128,0.6)';
    ctx.fillRect(0, 0, size, size);
  },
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
    ctx.fillStyle = '#7a6c4c';
    ctx.fillRect(0, 0, size, size);
    const rows = 6, cols = 4;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const w = size / cols, h = size / rows;
        const x = c * w + (r % 2 ? w * 0.5 : 0) - w * 0.25;
        const y = r * h;
        // individual bag: rounded body with a pinched seam
        const g = ctx.createRadialGradient(x + w / 2, y + h * 0.42, 2, x + w / 2, y + h / 2, w * 0.62);
        const tone = 128 + rng() * 26;
        g.addColorStop(0, `rgba(${tone + 18},${tone + 4},${tone * 0.72},1)`);
        g.addColorStop(0.75, `rgba(${tone - 18},${tone - 26},${tone * 0.55},1)`);
        g.addColorStop(1, 'rgba(72,62,42,1)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(x + w / 2, y + h / 2, w * 0.47, h * 0.42, 0, 0, 7);
        ctx.fill();
        // seam shadow between bags
        ctx.strokeStyle = 'rgba(48,40,26,0.65)';
        ctx.lineWidth = 1.6;
        ctx.stroke();
        // burlap weave hint
        ctx.strokeStyle = 'rgba(60,50,32,0.18)';
        ctx.lineWidth = 0.7;
        for (let i = 1; i < 4; i++) {
          ctx.beginPath();
          ctx.ellipse(x + w / 2, y + h / 2, w * 0.47 * (i / 4), h * 0.42 * (i / 4), 0, 0, 7);
          ctx.stroke();
        }
      }
    }
    noiseOverlay(ctx, size, rng, { count: 3500, alpha: 0.07, light: false });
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

  flash(ctx, size, rng) {
    const c = size / 2;
    ctx.translate(c, c);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, c * 0.85);
    g.addColorStop(0, 'rgba(255,255,240,1)');
    g.addColorStop(0.25, 'rgba(255,225,150,0.9)');
    g.addColorStop(0.55, 'rgba(255,160,60,0.35)');
    g.addColorStop(1, 'rgba(255,120,30,0)');
    ctx.fillStyle = g;
    // irregular burst: uneven lobes, no symmetric star spikes
    const r = rng || Math.random;
    ctx.beginPath();
    const lobes = 9;
    for (let i = 0; i <= lobes; i++) {
      const a = (i / lobes) * Math.PI * 2;
      const rad = c * (0.30 + r() * 0.28) * (i % 2 === 0 ? 1 : 0.55);
      const x = Math.cos(a) * rad;
      const y = Math.sin(a) * rad;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    // hot core, slightly off-center for an organic look
    ctx.beginPath();
    ctx.arc(c * 0.06 * (r() - 0.5), c * 0.06 * (r() - 0.5), c * 0.22, 0, 7);
    ctx.fill();
    // two short asymmetric tongues
    for (let i = 0; i < 2; i++) {
      const a = r() * Math.PI * 2;
      const len = c * (0.35 + r() * 0.25);
      ctx.beginPath();
      ctx.moveTo(Math.cos(a + 0.25) * c * 0.12, Math.sin(a + 0.25) * c * 0.12);
      ctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
      ctx.lineTo(Math.cos(a - 0.25) * c * 0.12, Math.sin(a - 0.25) * c * 0.12);
      ctx.closePath();
      ctx.fill();
    }
  },

  /**
   * Flame tongue for burning barrels: vertical teardrop, white-hot core at
   * the base fading through orange to a transparent wavy tip. Drawn upright
   * so billboard sprites read as rising fire.
   */
  flame(ctx, size, rng) {
    const r = rng || Math.random;
    const cx = size / 2;
    const baseY = size * 0.92;   // flame root near the bottom
    const tipY = size * 0.06;    // tip near the top
    const halfW = size * 0.24;
    const sway = (r() - 0.5) * size * 0.12;
    // outer tongue: teardrop with an S-curved tip
    const tongue = (w, h, x0, y0, alpha) => {
      const g = ctx.createLinearGradient(0, y0, 0, y0 - h);
      g.addColorStop(0, `rgba(255,236,180,${alpha})`);
      g.addColorStop(0.35, `rgba(255,170,60,${alpha * 0.9})`);
      g.addColorStop(0.75, `rgba(255,110,30,${alpha * 0.45})`);
      g.addColorStop(1, 'rgba(255,80,20,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(x0 - w, y0);
      ctx.bezierCurveTo(x0 - w * 1.15, y0 - h * 0.45, x0 - w * 0.5 + sway, y0 - h * 0.8, x0 + sway, y0 - h);
      ctx.bezierCurveTo(x0 + w * 0.5 + sway, y0 - h * 0.8, x0 + w * 1.15, y0 - h * 0.45, x0 + w, y0);
      ctx.quadraticCurveTo(x0, y0 + w * 0.35, x0 - w, y0);
      ctx.closePath();
      ctx.fill();
    };
    // side tongues first (behind the main body)
    tongue(halfW * 0.45, size * 0.42, cx - halfW * 0.75, baseY - size * 0.02, 0.5);
    tongue(halfW * 0.4, size * 0.34, cx + halfW * 0.8, baseY - size * 0.04, 0.45);
    // main body
    tongue(halfW, size * 0.84, cx, baseY, 0.95);
    // white-hot core near the root
    const core = ctx.createRadialGradient(cx, baseY - size * 0.12, 1, cx, baseY - size * 0.12, size * 0.2);
    core.addColorStop(0, 'rgba(255,255,235,0.95)');
    core.addColorStop(0.5, 'rgba(255,230,150,0.55)');
    core.addColorStop(1, 'rgba(255,200,90,0)');
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.ellipse(cx, baseY - size * 0.12, size * 0.17, size * 0.22, 0, 0, 7);
    ctx.fill();
  },

  // -- stage 6 ground decals ---------------------------------------------------
  /** Dark skid strip running vertically, soft edges, tread gaps. */
  tireMark(ctx, size, rng) {
    const g = ctx.createLinearGradient(0, 0, size, 0);
    g.addColorStop(0, 'rgba(20,18,16,0)');
    g.addColorStop(0.25, 'rgba(20,18,16,0.5)');
    g.addColorStop(0.5, 'rgba(15,13,12,0.72)');
    g.addColorStop(0.75, 'rgba(20,18,16,0.5)');
    g.addColorStop(1, 'rgba(20,18,16,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    ctx.globalCompositeOperation = 'destination-out';
    for (let y = 0; y < size; y += size / 14) {
      ctx.fillStyle = `rgba(0,0,0,${0.25 + rng() * 0.3})`;
      ctx.fillRect(size * 0.2, y + rng() * 4, size * 0.6, size * 0.02);
    }
    ctx.globalCompositeOperation = 'source-over';
  },

  /** Irregular dark oil stain blob with a soft edge. */
  oilStain(ctx, size, rng) {
    const c = size / 2;
    for (let i = 0; i < 7; i++) {
      const x = c + (rng() - 0.5) * size * 0.4;
      const y = c + (rng() - 0.5) * size * 0.4;
      const r = size * (0.12 + rng() * 0.2);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(12,10,9,0.5)');
      g.addColorStop(0.7, 'rgba(18,14,12,0.28)');
      g.addColorStop(1, 'rgba(20,16,14,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
  },

  /** Metal drainage grate: frame, bars, cross brace, rust hints. */
  drainGrate(ctx, size, rng) {
    ctx.fillStyle = '#1a1c1e';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = '#3a3d40';
    ctx.lineWidth = size * 0.06;
    ctx.strokeRect(size * 0.03, size * 0.03, size * 0.94, size * 0.94);
    ctx.fillStyle = '#4a4d50';
    const bars = 7;
    for (let i = 0; i < bars; i++) {
      const x = size * 0.1 + (i * (size * 0.8)) / (bars - 1);
      ctx.fillRect(x - size * 0.02, size * 0.08, size * 0.04, size * 0.84);
    }
    ctx.fillRect(size * 0.08, size * 0.47, size * 0.84, size * 0.05);
    for (let i = 0; i < 10; i++) {
      ctx.fillStyle = `rgba(120,70,40,${0.05 + rng() * 0.1})`;
      ctx.fillRect(rng() * size, rng() * size, size * 0.05, size * 0.03);
    }
  },

  /** Faded yellow road paint with chips (transparent background). */
  roadWear(ctx, size, rng) {
    ctx.fillStyle = 'rgba(214,178,74,0.55)';
    ctx.fillRect(size * 0.35, 0, size * 0.3, size);
    ctx.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 40; i++) {
      ctx.fillStyle = `rgba(0,0,0,${0.3 + rng() * 0.5})`;
      const x = size * 0.35 + rng() * size * 0.3;
      const y = rng() * size;
      ctx.fillRect(x, y, size * (0.02 + rng() * 0.06), size * (0.01 + rng() * 0.04));
    }
    ctx.globalCompositeOperation = 'source-over';
  },

  /** Soft dirt accumulation blotches (transparent edges). */
  dirtPatch(ctx, size, rng) {
    const c = size / 2;
    for (let i = 0; i < 9; i++) {
      const x = c + (rng() - 0.5) * size * 0.5;
      const y = c + (rng() - 0.5) * size * 0.5;
      const r = size * (0.1 + rng() * 0.22);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(52,42,32,0.30)');
      g.addColorStop(1, 'rgba(52,42,32,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
  },

  /** Radial contact shadow blob (transparent edge). */
  blobShadow(ctx, size) {
    const c = size / 2;
    const g = ctx.createRadialGradient(c, c, 0, c, c, c);
    g.addColorStop(0, 'rgba(0,0,0,0.5)');
    g.addColorStop(0.6, 'rgba(0,0,0,0.28)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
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

  // -- expansion: new surface textures ---------------------------------------

  brick(ctx, size, rng) {
    ctx.fillStyle = '#8a8378'; // mortar
    ctx.fillRect(0, 0, size, size);
    const rows = 8, cols = 4;
    const bh = size / rows, bw = size / cols;
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * bw * 0.5;
      for (let c = -1; c < cols + 1; c++) {
        const x = c * bw + off + 1.5, y = r * bh + 1.5;
        const tone = 110 + rng() * 45;
        ctx.fillStyle = `rgb(${tone + 25},${tone * 0.62},${tone * 0.45})`;
        ctx.fillRect(x, y, bw - 3, bh - 3);
        // brick face shading
        ctx.fillStyle = 'rgba(0,0,0,0.12)';
        ctx.fillRect(x, y + bh - 5, bw - 3, 2.5);
        ctx.fillStyle = 'rgba(255,255,255,0.06)';
        ctx.fillRect(x, y, bw - 3, 1.5);
      }
    }
    noiseOverlay(ctx, size, rng, { count: 5000, alpha: 0.08, light: false });
    stains(ctx, size, rng, 10, '20,16,12', 0.16);
  },

  floorTile(ctx, size, rng) {
    ctx.fillStyle = '#6e6a62';
    ctx.fillRect(0, 0, size, size);
    const n = 4, t = size / n;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const v = 150 + rng() * 30;
        ctx.fillStyle = `rgb(${v},${v - 4},${v - 12})`;
        ctx.fillRect(x * t + 2, y * t + 2, t - 4, t - 4);
        ctx.fillStyle = 'rgba(0,0,0,0.08)';
        ctx.fillRect(x * t + 2, y * t + t - 6, t - 4, 3);
      }
    }
    noiseOverlay(ctx, size, rng, { count: 4000, alpha: 0.06, light: false });
    stains(ctx, size, rng, 12, '30,28,24', 0.14);
  },

  diamondPlate(ctx, size, rng) {
    ctx.fillStyle = '#6a7078';
    ctx.fillRect(0, 0, size, size);
    noiseOverlay(ctx, size, rng, { count: 3000, alpha: 0.08 });
    // raised diamond lugs in a staggered grid
    const n = 6, s = size / n;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const cx = x * s + s / 2 + (y % 2 ? s / 2 : 0);
        const cy = y * s + s / 2;
        ctx.save();
        ctx.translate(cx % size, cy);
        ctx.rotate(Math.PI / 4);
        const g = ctx.createLinearGradient(-s * 0.2, -s * 0.2, s * 0.2, s * 0.2);
        g.addColorStop(0, 'rgba(255,255,255,0.35)');
        g.addColorStop(0.5, 'rgba(160,168,178,0.9)');
        g.addColorStop(1, 'rgba(0,0,0,0.35)');
        ctx.fillStyle = g;
        ctx.fillRect(-s * 0.22, -s * 0.09, s * 0.44, s * 0.18);
        ctx.restore();
      }
    }
    stains(ctx, size, rng, 8, '50,36,20', 0.14);
  },

  chainlink(ctx, size, rng) {
    ctx.clearRect(0, 0, size, size);
    ctx.strokeStyle = 'rgba(150,158,168,0.95)';
    ctx.lineWidth = size * 0.022;
    const step = size / 8;
    // two diagonal wire families form the diamond mesh
    for (let i = -8; i < 16; i++) {
      ctx.beginPath();
      ctx.moveTo(i * step, 0);
      ctx.lineTo(i * step + size, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(i * step, size);
      ctx.lineTo(i * step + size, 0);
      ctx.stroke();
    }
    // slight rust tint variation
    ctx.strokeStyle = 'rgba(120,90,60,0.25)';
    ctx.lineWidth = size * 0.01;
    for (let i = 0; i < 10; i++) {
      const x = rng() * size, y = rng() * size;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + step, y + step);
      ctx.stroke();
    }
  },

  camo(ctx, size, rng, variant = 'green') {
    const palettes = {
      green: ['#6b7358', '#565f45', '#7d8763', '#454c38', '#8a9270'],
      tan: ['#9c8a68', '#7e6f4e', '#b0a17c', '#6a5a3e', '#c0b28e'],
      gray: ['#5c626a', '#4a4f57', '#6e747c', '#3e434a', '#828892'],
      black: ['#3e424a', '#33373e', '#4c505a', '#2a2d33', '#5a5f68'],
    };
    const pal = palettes[variant] || palettes.green;
    ctx.fillStyle = pal[0];
    ctx.fillRect(0, 0, size, size);
    // organic blobs of the other colors
    for (let i = 1; i < pal.length; i++) {
      ctx.fillStyle = pal[i];
      const blobs = 14 + Math.floor(rng() * 8);
      for (let b = 0; b < blobs; b++) {
        const x = rng() * size, y = rng() * size;
        const r = size * (0.04 + rng() * 0.09);
        ctx.beginPath();
        const points = 7 + Math.floor(rng() * 4);
        for (let p = 0; p <= points; p++) {
          const a = (p / points) * Math.PI * 2;
          const rr = r * (0.6 + rng() * 0.7);
          const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr * 0.8;
          if (p === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
      }
    }
    // fabric weave
    noiseOverlay(ctx, size, rng, { count: 6000, alpha: 0.05, light: false });
    noiseOverlay(ctx, size, rng, { count: 3000, alpha: 0.04 });
  },

  gunmetal(ctx, size, rng) {
    ctx.fillStyle = '#4a5058';
    ctx.fillRect(0, 0, size, size);
    // fine machining lines
    for (let i = 0; i < 300; i++) {
      const y = rng() * size;
      ctx.strokeStyle = `rgba(${rng() > 0.5 ? '200,210,220' : '10,12,16'},${0.03 + rng() * 0.05})`;
      ctx.lineWidth = 0.5 + rng() * 0.8;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y + (rng() - 0.5) * 2);
      ctx.stroke();
    }
    // edge wear: bright scratches
    for (let i = 0; i < 40; i++) {
      const x = rng() * size, y = rng() * size;
      const len = 4 + rng() * 26;
      const a = rng() * Math.PI;
      ctx.strokeStyle = `rgba(190,198,208,${0.10 + rng() * 0.22})`;
      ctx.lineWidth = 0.6 + rng() * 1.1;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
      ctx.stroke();
    }
    // dark wear patches
    stains(ctx, size, rng, 10, '8,10,12', 0.2);
    noiseOverlay(ctx, size, rng, { count: 2500, alpha: 0.05, light: false });
  },

  woodPlanks(ctx, size, rng) {
    ctx.fillStyle = '#6e5236';
    ctx.fillRect(0, 0, size, size);
    const planks = 6;
    for (let i = 0; i < planks; i++) {
      const y = (i * size) / planks;
      const v = 90 + rng() * 40;
      ctx.fillStyle = `rgb(${v + 20},${v * 0.72},${v * 0.45})`;
      ctx.fillRect(0, y + 1, size, size / planks - 2);
      // grain
      ctx.strokeStyle = 'rgba(40,26,14,0.3)';
      for (let g = 0; g < 8; g++) {
        const gy = y + rng() * (size / planks);
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.bezierCurveTo(size * 0.3, gy + rng() * 4 - 2, size * 0.6, gy + rng() * 4 - 2, size, gy);
        ctx.stroke();
      }
      // plank gap
      ctx.fillStyle = 'rgba(20,12,6,0.8)';
      ctx.fillRect(0, y, size, 1.6);
      // nail heads
      ctx.fillStyle = 'rgba(30,30,34,0.9)';
      for (const nx of [size * 0.08, size * 0.92]) {
        ctx.beginPath(); ctx.arc(nx, y + size / planks / 2, 1.8, 0, 7); ctx.fill();
      }
    }
    noiseOverlay(ctx, size, rng, { count: 2000, alpha: 0.06, light: false });
  },

  rustMetal(ctx, size, rng) {
    ctx.fillStyle = '#5a5248';
    ctx.fillRect(0, 0, size, size);
    noiseOverlay(ctx, size, rng, { count: 4000, alpha: 0.1, light: false });
    // rust blooms
    for (let i = 0; i < 26; i++) {
      const x = rng() * size, y = rng() * size, r = 6 + rng() * size * 0.16;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(${120 + rng() * 40},${60 + rng() * 20},${28},${0.35 + rng() * 0.3})`);
      g.addColorStop(1, 'rgba(90,44,20,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    // streaks
    for (let i = 0; i < 14; i++) {
      const x = rng() * size;
      ctx.fillStyle = `rgba(110,56,24,${0.1 + rng() * 0.2})`;
      ctx.fillRect(x, rng() * size * 0.5, 1.5 + rng() * 2, size * (0.2 + rng() * 0.5));
    }
  },

  tarp(ctx, size, rng) {
    ctx.fillStyle = '#6b6d4f';
    ctx.fillRect(0, 0, size, size);
    // woven fabric grid
    ctx.strokeStyle = 'rgba(0,0,0,0.12)';
    ctx.lineWidth = 1;
    for (let i = 0; i < size; i += 6) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, size); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(size, i); ctx.stroke();
    }
    // folds
    for (let i = 0; i < 8; i++) {
      const x = rng() * size;
      const g = ctx.createLinearGradient(x, 0, x + 30, 0);
      g.addColorStop(0, 'rgba(255,255,255,0.06)');
      g.addColorStop(0.5, 'rgba(0,0,0,0.10)');
      g.addColorStop(1, 'rgba(255,255,255,0.05)');
      ctx.fillStyle = g;
      ctx.fillRect(x, 0, 30, size);
    }
    noiseOverlay(ctx, size, rng, { count: 3000, alpha: 0.06, light: false });
    stains(ctx, size, rng, 8, '20,22,16', 0.18);
  },

  windowDark(ctx, size, rng) {
    const g = ctx.createLinearGradient(0, 0, size, size);
    g.addColorStop(0, '#1a2430');
    g.addColorStop(0.5, '#2c3e50');
    g.addColorStop(1, '#141c26');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    // faint sky reflection streak
    ctx.fillStyle = 'rgba(160,190,220,0.10)';
    ctx.save();
    ctx.translate(size / 2, size / 2);
    ctx.rotate(-0.5);
    ctx.fillRect(-size, -size * 0.08, size * 2, size * 0.16);
    ctx.restore();
    // frame cross
    ctx.fillStyle = '#23262b';
    ctx.fillRect(size * 0.47, 0, size * 0.06, size);
    ctx.fillRect(0, size * 0.47, size, size * 0.06);
    ctx.strokeStyle = '#23262b';
    ctx.lineWidth = size * 0.05;
    ctx.strokeRect(0, 0, size, size);
  },

  ventGrille(ctx, size, rng) {
    ctx.fillStyle = '#3a3e44';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#14161a';
    const n = 10;
    for (let i = 0; i < n; i++) {
      ctx.fillRect(size * 0.08, (i + 0.5) * (size * 0.84 / n), size * 0.84, size * 0.84 / n * 0.55);
    }
    ctx.strokeStyle = '#565c64';
    ctx.lineWidth = size * 0.03;
    ctx.strokeRect(size * 0.04, size * 0.04, size * 0.92, size * 0.92);
    noiseOverlay(ctx, size, rng, { count: 1500, alpha: 0.08, light: false });
  },

  foliage(ctx, size, rng) {
    ctx.fillStyle = '#2e3d24';
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 420; i++) {
      const x = rng() * size, y = rng() * size;
      const r = 2 + rng() * 7;
      const v = 40 + rng() * 60;
      ctx.fillStyle = `rgba(${v * 0.55},${v + 20},${v * 0.4},${0.5 + rng() * 0.5})`;
      ctx.beginPath();
      ctx.ellipse(x, y, r, r * 0.7, rng() * 3, 0, 7);
      ctx.fill();
    }
    noiseOverlay(ctx, size, rng, { count: 3000, alpha: 0.08, light: false });
  },

  /** Shooting-range paper target: concentric rings on a white sheet. */
  target(ctx, size, rng) {
    ctx.fillStyle = '#e8e4d8';
    ctx.fillRect(0, 0, size, size);
    const c = size / 2;
    const rings = [
      [0.46, '#e8e4d8'], [0.38, '#1a1a1a'], [0.30, '#e8e4d8'],
      [0.22, '#1a1a1a'], [0.14, '#c83028'], [0.06, '#e8e4d8'],
    ];
    for (const [r, color] of rings) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(c, c, size * r, 0, 7);
      ctx.fill();
    }
    // bullet holes
    ctx.fillStyle = 'rgba(20,18,16,0.85)';
    for (let i = 0; i < 5; i++) {
      const a = rng() * Math.PI * 2, r = rng() * size * 0.3;
      ctx.beginPath();
      ctx.arc(c + Math.cos(a) * r, c + Math.sin(a) * r, 2 + rng() * 2.5, 0, 7);
      ctx.fill();
    }
    // sheet edges + grime
    ctx.strokeStyle = 'rgba(60,56,48,0.5)';
    ctx.lineWidth = size * 0.02;
    ctx.strokeRect(0, 0, size, size);
    stains(ctx, size, rng, 5, '40,36,30', 0.12);
  },

  /** Signage. variant = "LINE1|LINE2|bgColor|fgColor" */
  sign(ctx, size, rng, variant = 'BLACKSITE|AUTHORIZED ONLY|#1d2126|#e8b41c') {
    const [l1 = '', l2 = '', bg = '#1d2126', fg = '#e8b41c'] = variant.split('|');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = fg;
    ctx.lineWidth = size * 0.035;
    ctx.strokeRect(size * 0.05, size * 0.05, size * 0.9, size * 0.9);
    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `bold ${size * (l2 ? 0.17 : 0.22)}px monospace`;
    ctx.fillText(l1, size / 2, size * (l2 ? 0.40 : 0.5), size * 0.84);
    if (l2) {
      ctx.font = `bold ${size * 0.11}px monospace`;
      ctx.fillText(l2, size / 2, size * 0.62, size * 0.84);
    }
    // wear
    noiseOverlay(ctx, size, rng, { count: 2500, alpha: 0.07, light: false });
    stains(ctx, size, rng, 6, '0,0,0', 0.15);
  },

  pickupHealth(ctx, size, rng) {
    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = '#e8f0e8';
    ctx.fillRect(size * 0.1, size * 0.1, size * 0.8, size * 0.8);
    ctx.fillStyle = '#2e8a3e';
    ctx.fillRect(size * 0.42, size * 0.22, size * 0.16, size * 0.56);
    ctx.fillRect(size * 0.22, size * 0.42, size * 0.56, size * 0.16);
    ctx.strokeStyle = '#1c5c28';
    ctx.lineWidth = size * 0.03;
    ctx.strokeRect(size * 0.1, size * 0.1, size * 0.8, size * 0.8);
  },

  pickupAmmo(ctx, size, rng) {
    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = '#e8dcc0';
    ctx.fillRect(size * 0.1, size * 0.1, size * 0.8, size * 0.8);
    ctx.fillStyle = '#8a6a2e';
    // three bullet silhouettes
    for (let i = 0; i < 3; i++) {
      const x = size * (0.26 + i * 0.2);
      ctx.fillRect(x, size * 0.34, size * 0.1, size * 0.34);
      ctx.beginPath();
      ctx.moveTo(x, size * 0.34);
      ctx.quadraticCurveTo(x + size * 0.05, size * 0.2, x + size * 0.1, size * 0.34);
      ctx.fill();
    }
    ctx.strokeStyle = '#5c4a1e';
    ctx.lineWidth = size * 0.03;
    ctx.strokeRect(size * 0.1, size * 0.1, size * 0.8, size * 0.8);
  },

  /**
   * Distant-building facade with a window grid; some windows are lit warm.
   * Used as both map and emissiveMap so lit windows glow at dusk.
   * variant: 'office' | 'residential' | 'glass'
   */
  facade(ctx, size, rng, variant = 'office') {
    const schemes = {
      office: { wall: '#2b313d', frame: '#1c212b', lit: '#ffd9a0', dark: '#151c28', cols: 6, rows: 8, litChance: 0.38 },
      residential: { wall: '#3a322e', frame: '#241e1c', lit: '#ffc890', dark: '#131a26', cols: 5, rows: 6, litChance: 0.5 },
      glass: { wall: '#1b2634', frame: '#0e1622', lit: '#a8d0ec', dark: '#0c141f', cols: 8, rows: 10, litChance: 0.3, ribbon: true },
    };
    const s = schemes[variant] || schemes.office;
    ctx.fillStyle = s.wall;
    ctx.fillRect(0, 0, size, size);
    // floor slabs / vertical piers for depth
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    const cw = size / s.cols, ch = size / s.rows;
    for (let r = 0; r <= s.rows; r++) ctx.fillRect(0, r * ch - 1, size, 2);
    if (!s.ribbon) {
      for (let c = 0; c <= s.cols; c++) ctx.fillRect(c * cw - 1, 0, 2, size);
    }
    for (let r = 0; r < s.rows; r++) {
      for (let c = 0; c < s.cols; c++) {
        const x = c * cw, y = r * ch;
        if (s.ribbon) {
          // continuous ribbon window per floor with mullions
          const lit = rng() < s.litChance;
          const g = ctx.createLinearGradient(0, y, 0, y + ch);
          if (lit) {
            g.addColorStop(0, s.lit);
            g.addColorStop(1, 'rgba(255,190,120,0.55)');
          } else {
            g.addColorStop(0, '#2c3e55');
            g.addColorStop(0.5, s.dark);
            g.addColorStop(1, '#1a2736');
          }
          ctx.fillStyle = g;
          ctx.fillRect(x + 2, y + ch * 0.22, cw - 4, ch * 0.56);
          ctx.fillStyle = s.frame;
          ctx.fillRect(x + cw * 0.5 - 1, y + ch * 0.22, 2, ch * 0.56);
        } else {
          const wx = x + cw * 0.18, wy = y + ch * 0.2;
          const ww = cw * 0.64, wh = ch * 0.6;
          const lit = rng() < s.litChance;
          if (lit) {
            const g = ctx.createRadialGradient(wx + ww / 2, wy + wh / 2, 1, wx + ww / 2, wy + wh / 2, ww);
            g.addColorStop(0, s.lit);
            g.addColorStop(1, 'rgba(255,180,100,0.45)');
            ctx.fillStyle = g;
          } else {
            const g = ctx.createLinearGradient(wx, wy, wx, wy + wh);
            g.addColorStop(0, '#31445c');
            g.addColorStop(0.4, s.dark);
            g.addColorStop(1, '#0e1420');
            ctx.fillStyle = g;
          }
          ctx.fillRect(wx, wy, ww, wh);
          ctx.strokeStyle = s.frame;
          ctx.lineWidth = 2;
          ctx.strokeRect(wx, wy, ww, wh);
          // window cross
          ctx.fillStyle = s.frame;
          ctx.fillRect(wx + ww / 2 - 1, wy, 2, wh);
        }
      }
    }
    // grime + wear
    noiseOverlay(ctx, size, rng, { count: 4000, alpha: 0.06, light: false });
    stains(ctx, size, rng, 8, '0,0,0', 0.18);
  },
};

export class TextureLibrary {
  constructor(renderer) {
    this.renderer = renderer;
    this.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    this.base = new Map();
    this.baseNormal = new Map();
    this.cache = new Map();
  }

  _base(name, variant) {
    const key = variant ? `${name}:${variant}` : name;
    if (this.base.has(key)) return this.base.get(key);
    const rng = mulberry32(1337 + key.length * 7919 + name.charCodeAt(0) * 131);
    const size = ['asphalt', 'concrete', 'concreteDark', 'roof', 'container', 'clouds', 'brick', 'camo', 'sign', 'facade'].includes(name) ? 512 : 256;
    const canvas = makeCanvas(size, (ctx, s) => {
      if (name === 'clouds') ctx.drawImage(makeTileableNoise(s, 8, 5, rng), 0, 0);
      else PAINTERS[name](ctx, s, rng, variant);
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

  /** Base normal map baked from a painter's luminance (cached per name+strength). */
  _baseNormal(name, variant, strength = 3) {
    const key = `${name}:${variant || ''}:${strength}`;
    if (this.baseNormal.has(key)) return this.baseNormal.get(key);
    const src = this._base(name, variant).image; // the painted canvas
    const tex = new THREE.CanvasTexture(heightToNormal(src, strength));
    tex.colorSpace = THREE.NoColorSpace; // normal data stays linear
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = this.anisotropy;
    this.baseNormal.set(key, tex);
    return tex;
  }

  /** Normal map with a given repeat; clones cached per (name, rx, ry, strength). */
  getNormal(name, rx = 1, ry = 1, variant, strength = 3) {
    const key = `nrm:${name}:${variant || ''}:${rx}:${ry}:${strength}`;
    if (this.cache.has(key)) return this.cache.get(key);
    const t = this._baseNormal(name, variant, strength).clone();
    t.needsUpdate = true;
    t.repeat.set(rx, ry);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = this.anisotropy;
    this.cache.set(key, t);
    return t;
  }
}
