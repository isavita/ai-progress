// ---------------------------------------------------------------------------
// buildMap — "BLACKSITE": a 64x64m walled dusk compound with a two-storey HQ
// (interior rooms, stairs, rooftop), a container yard, a raised gun platform,
// a watchtower, jersey barriers, crates, sandbags, a truck, explosive barrels
// and lamp posts. All geometry is boxes/cylinders with exact AABB colliders;
// static opaque geometry is merged per-material to keep draw calls low.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { NavGrid } from './nav.js';
import { rand, mulberry32 } from '../core/utils.js';

// --- material definitions ---------------------------------------------------

const MATERIAL_DEFS = {
  asphalt: { tex: 'asphalt', uv: 5, roughness: 0.96, metalness: 0.02, nrm: 0.55 },
  concrete: { tex: 'concrete', uv: 2.6, roughness: 0.92, metalness: 0.02, nrm: 0.5 },
  concreteDark: { tex: 'concreteDark', uv: 2.6, roughness: 0.94, metalness: 0.02, nrm: 0.5 },
  roof: { tex: 'roof', uv: 3, roughness: 0.95, metalness: 0.05, nrm: 0.55 },
  metal: { tex: 'metal', uv: 2, roughness: 0.42, metalness: 0.75, nrm: 0.4 },
  metalDark: { tex: 'metal', uv: 2, roughness: 0.5, metalness: 0.7, color: 0x6a7078, nrm: 0.4 },
  containerRed: { tex: 'container', variant: '#8a3b2c', uv: 3.2, roughness: 0.55, metalness: 0.55, nrm: 0.6 },
  containerBlue: { tex: 'container', variant: '#2e4a6e', uv: 3.2, roughness: 0.55, metalness: 0.55, nrm: 0.6 },
  containerGreen: { tex: 'container', variant: '#3d5a3a', uv: 3.2, roughness: 0.55, metalness: 0.55, nrm: 0.6 },
  crate: { tex: 'crate', uv: 1.4, roughness: 0.85, metalness: 0.02, nrm: 0.65 },
  sandbag: { tex: 'sandbag', uv: 1.1, roughness: 0.95, metalness: 0.0, nrm: 0.85 },
  hazard: { tex: 'hazard', uv: 1.6, roughness: 0.7, metalness: 0.3, nrm: 0.3 },
  windowLit: { tex: 'windowLit', uv: 1, roughness: 0.4, metalness: 0.1, emissiveMap: true, emissiveIntensity: 1.5 },
  truck: { tex: 'metal', uv: 2, color: 0x9aa07e, roughness: 0.6, metalness: 0.18, nrm: 0.35 },
  barrel: { tex: 'metal', uv: 1.2, color: 0xb03a2e, roughness: 0.5, metalness: 0.6, nrm: 0.45 },
  blackMetal: { color: 0x24262b, roughness: 0.5, metalness: 0.8, grain: 0.22, uv: 2 },
  rubber: { color: 0x1c1c1e, roughness: 0.95, metalness: 0.0, grain: 0.3, uv: 2 },
  // -- expansion materials --
  brick: { tex: 'brick', uv: 2.4, roughness: 0.9, metalness: 0.02, nrm: 0.75 },
  floorTile: { tex: 'floorTile', uv: 2, roughness: 0.55, metalness: 0.05, nrm: 0.5 },
  diamondPlate: { tex: 'diamondPlate', uv: 1.4, roughness: 0.45, metalness: 0.7, nrm: 0.85 },
  chainlink: { tex: 'chainlink', uv: 1, roughness: 0.5, metalness: 0.6, transparent: true, alphaTest: 0.35, side: 'double' },
  rustMetal: { tex: 'rustMetal', uv: 2, roughness: 0.8, metalness: 0.5, nrm: 0.65 },
  tarp: { tex: 'tarp', uv: 1.5, roughness: 0.95, metalness: 0.0, nrm: 0.4 },
  windowDark: { tex: 'windowDark', uv: 1, roughness: 0.15, metalness: 0.6 },
  woodPlanks: { tex: 'woodPlanks', uv: 1.2, roughness: 0.85, metalness: 0.02, nrm: 0.65 },
  ventGrille: { tex: 'ventGrille', uv: 1, roughness: 0.6, metalness: 0.5, nrm: 0.75 },
  foliage: { tex: 'foliage', uv: 1, roughness: 1, metalness: 0, flatShading: true },
  dumpsterGreen: { color: 0x2e4a3a, roughness: 0.55, metalness: 0.45, grain: 0.25, uv: 2 },
  dumpsterBlue: { color: 0x2e3e5a, roughness: 0.55, metalness: 0.45, grain: 0.25, uv: 2 },
  coneOrange: { color: 0xd85a1e, roughness: 0.7, metalness: 0.05, grain: 0.2, uv: 1 },
  paintWhite: { color: 0xd8d8d4, roughness: 0.6, metalness: 0.1, grain: 0.18, uv: 2 },
  soil: { color: 0x3a2e20, roughness: 1, metalness: 0, grain: 0.45, uv: 3 },
  steel: { tex: 'metal', uv: 1.5, color: 0x8a9098, roughness: 0.35, metalness: 0.85, nrm: 0.35 },
  forklift: { color: 0xc89a1e, roughness: 0.55, metalness: 0.35, grain: 0.2, uv: 1.5 },
  ammoBox: { color: 0x4a5038, roughness: 0.6, metalness: 0.35, grain: 0.25, uv: 1 },
};

// BoxGeometry face order: +x, -x, +y, -y, +z, -z (4 verts each).
function scaleBoxUVs(geo, sx, sy, sz, s) {
  const uv = geo.attributes.uv;
  const dims = [[sz, sy], [sz, sy], [sx, sz], [sx, sz], [sx, sy], [sx, sy]];
  for (let f = 0; f < 6; f++) {
    const [w, h] = dims[f];
    for (let i = 0; i < 4; i++) {
      const idx = f * 4 + i;
      uv.setXY(idx, (uv.getX(idx) * w) / s, (uv.getY(idx) * h) / s);
    }
  }
  uv.needsUpdate = true;
}

function scaleCylinderUVs(geo, r, h, s) {
  const uv = geo.attributes.uv;
  const circ = 2 * Math.PI * r;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, (uv.getX(i) * circ) / s, (uv.getY(i) * h) / s);
  }
  uv.needsUpdate = true;
}

class MapBuilder {
  constructor(scene, physics, textures) {
    this.scene = scene;
    this.physics = physics;
    this.tex = textures;
    this.group = new THREE.Group();
    this.group.name = 'map';
    scene.add(this.group);
    this.buckets = new Map(); // material -> geometries[]
    this.materials = new Map();
    this.barrels = [];
    this.lampLights = [];
    this.animated = [];
    this.rng = mulberry32(20240607);
  }

  mat(name) {
    if (this.materials.has(name)) return this.materials.get(name);
    const d = MATERIAL_DEFS[name];
    if (!d) throw new Error(`Unknown material ${name}`);
    const params = {
      color: d.color ?? 0xffffff,
      roughness: d.roughness ?? 0.9,
      metalness: d.metalness ?? 0.0,
    };
    if (d.tex) params.map = this.tex.get(d.tex, 1, 1, d.variant);
    // baked Sobel normal maps add surface relief (rivets, planks, corrugation)
    if (d.nrm && d.tex) {
      params.normalMap = this.tex.getNormal(d.tex, 1, 1, d.variant);
      params.normalScale = new THREE.Vector2(d.nrm, d.nrm);
    } else if (d.grain) {
      params.normalMap = this.tex.getNormal('micro', 1, 1);
      params.normalScale = new THREE.Vector2(d.grain, d.grain);
    }
    if (d.emissiveMap) {
      params.emissiveMap = params.map;
      params.emissive = new THREE.Color(0xffffff);
      params.emissiveIntensity = d.emissiveIntensity ?? 1;
    }
    if (d.transparent) params.transparent = true;
    if (d.alphaTest) params.alphaTest = d.alphaTest;
    if (d.side === 'double') params.side = THREE.DoubleSide;
    if (d.flatShading) params.flatShading = true;
    const m = new THREE.MeshStandardMaterial(params);
    m.name = name;
    this.materials.set(name, m);
    return m;
  }

  uvScale(name) {
    return MATERIAL_DEFS[name]?.uv ?? 2;
  }

  _addMerged(geo, mat, matrix) {
    let g = geo.clone();
    // mergeGeometries requires consistent indexing — normalize everything
    if (g.index) {
      const n = g.toNonIndexed();
      g.dispose();
      g = n;
    }
    g.applyMatrix4(matrix);
    if (!this.buckets.has(mat)) this.buckets.set(mat, []);
    this.buckets.get(mat).push(g);
    geo.dispose();
  }

  /**
   * Axis-aligned box. cy is the CENTER y. Options:
   *  collider (default true), tag, surface, merge (default true),
   *  rotY / rot {x,y,z} (visual only — forces collider off unless manual),
   *  castShadow, receiveShadow, uv (override uv scale, false to skip).
   */
  box(cx, cy, cz, sx, sy, sz, matName, opts = {}) {
    const mat = this.mat(matName);
    const geo = new THREE.BoxGeometry(sx, sy, sz);
    const uv = opts.uv ?? this.uvScale(matName);
    if (uv && (mat.map || mat.normalMap)) scaleBoxUVs(geo, sx, sy, sz, uv);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(cx, cy, cz);
    if (opts.rotY) mesh.rotation.y = opts.rotY;
    if (opts.rot) mesh.rotation.set(opts.rot.x || 0, opts.rot.y || 0, opts.rot.z || 0);
    mesh.castShadow = opts.castShadow ?? true;
    mesh.receiveShadow = opts.receiveShadow ?? true;
    mesh.updateMatrix();

    const canMerge = (opts.merge ?? true) && !opts.rot && !opts.rotY;
    if (canMerge) {
      this._addMerged(geo, mat, mesh.matrix);
    } else {
      this.group.add(mesh);
    }

    if (opts.collider !== false && !opts.rot && !opts.rotY) {
      return this.physics.addCentered(cx, cy, cz, sx, sy, sz, opts.tag ?? 'world', opts.surface ?? this._surfaceFor(matName));
    }
    return mesh;
  }

  _surfaceFor(matName) {
    if (matName.startsWith('container') || matName === 'metal' || matName === 'metalDark' || matName === 'blackMetal' || matName === 'truck' || matName === 'barrel' || matName === 'diamondPlate' || matName === 'rustMetal' || matName === 'steel' || matName === 'ventGrille' || matName === 'forklift' || matName === 'ammoBox' || matName.startsWith('dumpster')) return 'metal';
    if (matName === 'crate' || matName === 'woodPlanks') return 'wood';
    if (matName === 'sandbag' || matName === 'tarp' || matName === 'foliage' || matName === 'soil') return 'sand';
    return 'concrete';
  }

  /** Box specified by bottom/top heights instead of center. */
  block(cx, cz, sx, sz, y0, y1, matName, opts = {}) {
    return this.box(cx, (y0 + y1) / 2, cz, sx, y1 - y0, sz, matName, opts);
  }

  cylinder(cx, cy, cz, r, h, matName, opts = {}) {
    const mat = this.mat(matName);
    const geo = new THREE.CylinderGeometry(opts.rTop ?? r, r, h, opts.segments ?? 12, 1);
    const uv = opts.uv ?? this.uvScale(matName);
    if (uv && (mat.map || mat.normalMap)) scaleCylinderUVs(geo, r, h, uv);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(cx, cy, cz);
    if (opts.rot) mesh.rotation.set(opts.rot.x || 0, opts.rot.y || 0, opts.rot.z || 0);
    mesh.castShadow = opts.castShadow ?? true;
    mesh.receiveShadow = opts.receiveShadow ?? true;
    mesh.updateMatrix();
    if ((opts.merge ?? true) && !opts.rot) {
      this._addMerged(geo, mat, mesh.matrix);
    } else {
      this.group.add(mesh);
    }
    if (opts.collider) {
      return this.physics.addCentered(cx, cy, cz, r * 2, h, r * 2, opts.tag ?? 'world', opts.surface ?? 'metal');
    }
    return mesh;
  }

  /** Wall running along X at fixed z, with door/window openings. */
  wallX(x0, x1, z, y0, y1, t, matName, openings = [], opts = {}) {
    this._wall('x', x0, x1, z, y0, y1, t, matName, openings, opts);
  }

  /** Wall running along Z at fixed x. */
  wallZ(z0, z1, x, y0, y1, t, matName, openings = [], opts = {}) {
    this._wall('z', z0, z1, x, y0, y1, t, matName, openings, opts);
  }

  _wall(axis, a0, a1, fixed, y0, y1, t, matName, openings, opts) {
    // Group openings that overlap along the wall axis (e.g. stacked windows),
    // then walk each group vertically so stacked openings stay open.
    const ops = openings
      .map((o) => ({ ...o, s: o.at - o.width / 2, e: o.at + o.width / 2 }))
      .sort((p, q) => p.s - q.s);
    const groups = [];
    for (const op of ops) {
      const g = groups.find((gr) => op.s < gr.e && op.e > gr.s);
      if (g) {
        g.ops.push(op);
        g.s = Math.min(g.s, op.s);
        g.e = Math.max(g.e, op.e);
      } else {
        groups.push({ s: op.s, e: op.e, ops: [op] });
      }
    }
    groups.sort((p, q) => p.s - q.s);

    const segs = [];
    let cursor = a0;
    for (const g of groups) {
      if (g.s > cursor) segs.push({ a: cursor, b: g.s, y0, y1 });
      const ys = [...g.ops].sort((p, q) => p.bottom - q.bottom);
      let cy = y0;
      for (const op of ys) {
        if (op.bottom > cy) segs.push({ a: g.s, b: g.e, y0: cy, y1: op.bottom });
        cy = Math.max(cy, op.top);
      }
      if (cy < y1) segs.push({ a: g.s, b: g.e, y0: cy, y1 });
      cursor = Math.max(cursor, g.e);
    }
    if (cursor < a1) segs.push({ a: cursor, b: a1, y0, y1 });

    for (const s of segs) {
      const len = s.b - s.a;
      if (len <= 0.001 || s.y1 - s.y0 <= 0.001) continue;
      const c = (s.a + s.b) / 2;
      const cy = (s.y0 + s.y1) / 2;
      if (axis === 'x') this.box(c, cy, fixed, len, s.y1 - s.y0, t, matName, opts);
      else this.box(fixed, cy, c, t, s.y1 - s.y0, len, matName, opts);
    }

    // lit window panes + dark glass + door frames
    for (const op of ops) {
      if (op.lit || (op.bottom > 0.05 && op.glass !== false)) {
        const w = op.width * 0.94;
        const h = (op.top - op.bottom) * 0.94;
        const cy = (op.top + op.bottom) / 2;
        const geo = new THREE.PlaneGeometry(w, h);
        const mat = this.mat(op.lit ? 'windowLit' : 'windowDark');
        const mesh = new THREE.Mesh(geo, mat);
        if (axis === 'x') {
          mesh.position.set(op.at, cy, fixed);
        } else {
          mesh.position.set(fixed, cy, op.at);
          mesh.rotation.y = Math.PI / 2;
        }
        mat.side = THREE.DoubleSide;
        this.group.add(mesh);
      }
      if (opts.frames) {
        // sill, lintel and jambs around the opening
        const fw = op.width + 0.2;
        const fh = op.top - op.bottom;
        const cy = (op.top + op.bottom) / 2;
        const ft = t + 0.14;
        const frameMat = op.door ? 'metalDark' : 'concrete';
        if (axis === 'x') {
          this.box(op.at, op.bottom - 0.04, fixed, fw, 0.08, ft, frameMat, { collider: false });
          this.box(op.at, op.top + 0.04, fixed, fw, 0.08, ft, frameMat, { collider: false });
          this.box(op.at - op.width / 2 - 0.05, cy, fixed, 0.1, fh, ft, frameMat, { collider: false });
          this.box(op.at + op.width / 2 + 0.05, cy, fixed, 0.1, fh, ft, frameMat, { collider: false });
        } else {
          this.box(fixed, op.bottom - 0.04, op.at, ft, 0.08, fw, frameMat, { collider: false });
          this.box(fixed, op.top + 0.04, op.at, ft, 0.08, fw, frameMat, { collider: false });
          this.box(fixed, cy, op.at - op.width / 2 - 0.05, ft, fh, 0.1, frameMat, { collider: false });
          this.box(fixed, cy, op.at + op.width / 2 + 0.05, ft, fh, 0.1, frameMat, { collider: false });
        }
      }
      if (op.door) {
        // hazard threshold strip on the floor
        const geo = new THREE.PlaneGeometry(op.width, 0.5);
        const mat = this.mat('hazard');
        const mesh = new THREE.Mesh(geo, mat);
        mesh.rotation.x = -Math.PI / 2;
        if (axis === 'x') mesh.position.set(op.at, 0.02, fixed + (opts.thresholdSide ?? 1) * (t / 2 + 0.25));
        else {
          mesh.position.set(fixed + (opts.thresholdSide ?? 1) * (t / 2 + 0.25), 0.02, op.at);
          mesh.rotation.z = Math.PI / 2;
        }
        mesh.receiveShadow = true;
        this.group.add(mesh);
      }
    }
  }

  /**
   * Staircase. (x,z) = center of the lowest step; dir = ascending direction.
   * solid=true builds full-height concrete steps; false builds thin metal
   * treads with stringers and handrails (visual).
   */
  stairs({ x, z, width, steps, rise, run, dir, mat = 'concrete', solid = true, rails = false }) {
    const d = { '+x': [1, 0], '-x': [-1, 0], '+z': [0, 1], '-z': [0, -1] }[dir];
    const along = d[0] !== 0 ? 'x' : 'z';
    for (let i = 0; i < steps; i++) {
      const top = (i + 1) * rise;
      const off = (i + 0.5) * run;
      const cx = x + d[0] * off;
      const cz = z + d[1] * off;
      if (solid) {
        if (along === 'x') this.block(cx, cz, run, width, 0, top, mat);
        else this.block(cx, cz, width, run, 0, top, mat);
      } else {
        if (along === 'x') this.box(cx, top - 0.05, cz, run, 0.1, width, mat, { collider: true, surface: 'metal' });
        else this.box(cx, top - 0.05, cz, width, 0.1, run, mat, { collider: true, surface: 'metal' });
        // support post every 3 steps
        if (i % 3 === 0) {
          const px = x + d[0] * (i * run + run * 0.5);
          const pz = z + d[1] * (i * run + run * 0.5);
          this.box(px, top / 2, pz, 0.08, top, 0.08, 'metalDark', { collider: false });
        }
      }
    }
    if (rails) {
      // sloped handrails on both sides (visual only)
      const totalRun = steps * run;
      const totalRise = steps * rise;
      const len = Math.hypot(totalRun, totalRise);
      const angle = Math.atan2(totalRise, totalRun);
      const midOff = totalRun / 2;
      const midY = totalRise / 2 + 0.95;
      for (const side of [-1, 1]) {
        const ox = along === 'x' ? 0 : side * (width / 2 + 0.05);
        const oz = along === 'x' ? side * (width / 2 + 0.05) : 0;
        const cx = x + d[0] * midOff + ox;
        const cz = z + d[1] * midOff + oz;
        const rot = along === 'x'
          ? { z: d[0] > 0 ? angle : -angle }
          : { x: d[1] > 0 ? -angle : angle };
        this.box(cx, midY, cz, along === 'x' ? len : 0.06, 0.06, along === 'x' ? 0.06 : len, 'metalDark', { rot, collider: false });
        // rail posts
        for (let i = 0; i <= steps; i += 3) {
          const off = i * run;
          const px = x + d[0] * off + ox;
          const pz = z + d[1] * off + oz;
          this.box(px, i * rise + 0.5, pz, 0.05, 1.0, 0.05, 'metalDark', { collider: false });
        }
      }
    }
  }

  jerseyBarrier(cx, cz, alongX, { hazard = false } = {}) {
    const l = 2.4, w = 0.8;
    const sx = alongX ? l : w;
    const sz = alongX ? w : l;
    this.block(cx, cz, sx, sz, 0, 0.32, 'concrete');
    this.block(cx, cz, alongX ? l : 0.36, alongX ? 0.36 : l, 0.32, 1.05, hazard ? 'hazard' : 'concrete');
  }

  sandbagWall(cx, cz, alongX, len = 2.4) {
    const sx = alongX ? len : 0.7;
    const sz = alongX ? 0.7 : len;
    this.block(cx, cz, sx, sz, 0, 0.55, 'sandbag');
    this.block(cx, cz, alongX ? len * 0.96 : 0.62, alongX ? 0.62 : len * 0.96, 0.55, 1.0, 'sandbag');
  }

  sandbagNest(cx, cz, alongX = true) {
    // U-shape opening toward +z (or +x when alongX false)
    if (alongX) {
      this.sandbagWall(cx, cz - 1.1, true, 3.0);
      this.sandbagWall(cx - 1.45, cz, false, 2.2);
      this.sandbagWall(cx + 1.45, cz, false, 2.2);
    } else {
      this.sandbagWall(cx - 1.1, cz, false, 3.0);
      this.sandbagWall(cx, cz - 1.45, true, 2.2);
      this.sandbagWall(cx, cz + 1.45, true, 2.2);
    }
  }

  crate(cx, cz, size = 1.2, y0 = 0, rotY = 0) {
    this.box(cx, y0 + size / 2, cz, size, size, size, 'crate', { rotY: rotY || undefined, collider: !rotY, surface: 'wood' });
    if (rotY) this.physics.addCentered(cx, y0 + size / 2, cz, size, size, size, 'world', 'wood');
  }

  container(cx, cz, alongX, variant, y0 = 0) {
    const L = 6.1, H = 2.6, W = 2.6;
    const sx = alongX ? L : W;
    const sz = alongX ? W : L;
    const mat = `container${variant}`;
    this.block(cx, cz, sx, sz, y0, y0 + H, mat, { surface: 'metal' });
    // corner castings
    for (const dx of [-1, 1]) {
      for (const dz of [-1, 1]) {
        for (const yy of [y0 + 0.12, y0 + H - 0.12]) {
          this.box(cx + dx * (sx / 2 - 0.09), yy, cz + dz * (sz / 2 - 0.09), 0.22, 0.24, 0.22, 'metalDark', { collider: false });
        }
      }
    }
    // door end bars
    const doorX = alongX ? cx + sx / 2 + 0.01 : cx;
    const doorZ = alongX ? cz : cz + sz / 2 + 0.01;
    for (let i = -1; i <= 1; i++) {
      if (alongX) this.box(doorX, y0 + H / 2, cz + i * 0.8, 0.04, H * 0.9, 0.08, 'metalDark', { collider: false });
      else this.box(cx + i * 0.8, y0 + H / 2, doorZ, 0.08, H * 0.9, 0.04, 'metalDark', { collider: false });
    }
  }

  barrel(cx, cz) {
    const g = new THREE.Group();
    g.position.set(cx, 0, cz);
    const mat = this.mat('barrel');
    const geo = new THREE.CylinderGeometry(0.36, 0.36, 1.05, 14, 1);
    scaleCylinderUVs(geo, 0.36, 1.05, 1.2);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(0, 0.525, 0);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    g.add(mesh);
    // rim rings
    const rimGeo = new THREE.TorusGeometry(0.36, 0.03, 6, 14);
    const rimMat = this.mat('metalDark');
    for (const y of [0.25, 0.8]) {
      const rim = new THREE.Mesh(rimGeo, rimMat);
      rim.rotation.x = Math.PI / 2;
      rim.position.set(0, y, 0);
      g.add(rim);
    }
    // hazard label
    const label = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.3), this.mat('hazard'));
    label.position.set(0, 0.55, 0.365);
    g.add(label);
    this.group.add(g);

    const collider = this.physics.addCentered(cx, 0.525, cz, 0.72, 1.05, 0.72, 'barrel', 'metal');
    return this._registerDestructible({
      group: g, collider, pos: new THREE.Vector3(cx, 0.525, cz),
      health: 35, kind: 'barrel', blastRadius: 6, blastDamage: 125, label: 'BARREL',
    });
  }

  /**
   * Register a destructible prop for the weapon-hit pipeline (weapons check
   * hit.collider.barrel) and for chain explosions. Props can be multi-mesh
   * groups (fuel tanks, radar dishes) with custom blast parameters.
   */
  _registerDestructible({ group, collider, pos, health, kind = 'barrel', blastRadius = 6, blastDamage = 125, objective = false, label = '', ownMaterials = [] }) {
    const prop = {
      mesh: group, group, collider, pos,
      health, maxHealth: health, alive: true,
      kind, blastRadius, blastDamage, objective, label, ownMaterials,
    };
    collider.barrel = prop;
    this.barrels.push(prop);
    return prop;
  }

  removeBarrel(barrel) {
    barrel.alive = false;
    const obj = barrel.group ?? barrel.mesh;
    this.group.remove(obj);
    obj.traverse((o) => { if (o.isMesh && o.geometry) o.geometry.dispose(); });
    for (const m of barrel.ownMaterials ?? []) m.dispose();
    this.physics.removeCollider(barrel.collider);
  }

  /** Large explosive fuel storage tank — operation objective prop. */
  fuelDepotTank(cx, cz) {
    const g = new THREE.Group();
    g.position.set(cx, 0, cz);
    const R = 2.1, H = 4.6;
    const bodyGeo = new THREE.CylinderGeometry(R, R, H, 20, 1);
    scaleCylinderUVs(bodyGeo, R, H, 2.5);
    const body = new THREE.Mesh(bodyGeo, this.mat('rustMetal'));
    body.position.y = H / 2 + 0.3;
    body.castShadow = true;
    body.receiveShadow = true;
    g.add(body);
    // dome top
    const dome = new THREE.Mesh(new THREE.SphereGeometry(R, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2), this.mat('rustMetal'));
    dome.position.y = H + 0.3;
    dome.castShadow = true;
    g.add(dome);
    // ribs + hazard band
    for (const y of [1.2, 2.6, 4.0]) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(R + 0.02, 0.06, 6, 24), this.mat('metalDark'));
      band.rotation.x = Math.PI / 2;
      band.position.y = y;
      g.add(band);
    }
    const haz = new THREE.Mesh(new THREE.CylinderGeometry(R + 0.03, R + 0.03, 0.5, 20, 1, true), this.mat('hazard'));
    haz.position.y = 1.8;
    g.add(haz);
    // ladder up the side
    for (const s of [-1, 1]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.06, H, 0.06), this.mat('metalDark'));
      rail.position.set(s * 0.25, H / 2 + 0.3, R + 0.08);
      g.add(rail);
    }
    for (let y = 0.6; y < H; y += 0.4) {
      const rung = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.04, 0.04), this.mat('metalDark'));
      rung.position.set(0, y, R + 0.08);
      g.add(rung);
    }
    // outlet pipe
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 1.6, 8), this.mat('steel'));
    pipe.rotation.z = Math.PI / 2;
    pipe.position.set(R + 0.7, 0.5, 0);
    g.add(pipe);
    this.group.add(g);
    // concrete base slab
    this.block(cx, cz, R * 2 + 0.8, R * 2 + 0.8, 0, 0.3, 'concreteDark', { collider: false });
    const collider = this.physics.addCentered(cx, H / 2 + 0.3, cz, R * 2, H + 0.6, R * 2, 'barrel', 'metal');
    return this._registerDestructible({
      group: g, collider, pos: new THREE.Vector3(cx, 1.6, cz),
      health: 160, kind: 'fuel', blastRadius: 10, blastDamage: 220,
      objective: true, label: 'FUEL TANK',
    });
  }

  /** Radar dish on a pedestal — operation objective prop. */
  radarDish(cx, cz, rotY = 0) {
    const g = new THREE.Group();
    g.position.set(cx, 0, cz);
    g.rotation.y = rotY;
    const dishMat = new THREE.MeshStandardMaterial({
      color: 0xd8d4c8, roughness: 0.5, metalness: 0.3, side: THREE.DoubleSide,
    });
    // pedestal + yoke
    const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.7, 1.6, 10), this.mat('concreteDark'));
    ped.position.y = 0.8;
    ped.castShadow = true;
    ped.receiveShadow = true;
    g.add(ped);
    const yoke = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.5, 0.3), this.mat('metalDark'));
    yoke.position.y = 1.8;
    g.add(yoke);
    // dish: shallow open funnel tilted toward the sky
    const dishPivot = new THREE.Group();
    dishPivot.position.y = 2.15;
    dishPivot.rotation.x = -0.55;
    const dish = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 0.25, 0.55, 20, 1, true), dishMat);
    dish.castShadow = true;
    dishPivot.add(dish);
    // feed horn on struts
    const horn = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, 0.5, 8), this.mat('metalDark'));
    horn.position.y = 0.75;
    dishPivot.add(horn);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.9, 0.04), this.mat('metalDark'));
      strut.position.set(Math.cos(a) * 0.55, 0.4, Math.sin(a) * 0.55);
      strut.rotation.z = Math.cos(a) * 0.5;
      strut.rotation.x = -Math.sin(a) * 0.5;
      dishPivot.add(strut);
    }
    g.add(dishPivot);
    // equipment box at the base
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.7, 0.5), this.mat('metalDark'));
    box.position.set(0.9, 0.35, 0.4);
    box.castShadow = true;
    g.add(box);
    this.group.add(g);
    // collider covers pedestal + dish volume so shots register
    const collider = this.physics.addCentered(cx, 1.9, cz, 3.0, 3.6, 3.0, 'barrel', 'metal');
    return this._registerDestructible({
      group: g, collider, pos: new THREE.Vector3(cx, 2.0, cz),
      health: 90, kind: 'radar', blastRadius: 5, blastDamage: 90,
      objective: true, label: 'RADAR DISH', ownMaterials: [dishMat],
    });
  }

  /** Burnt-out vehicle wreck for the boneyard. */
  wreck(cx, cz, alongX = false, rotY = 0) {
    const g = new THREE.Group();
    g.position.set(cx, 0, cz);
    g.rotation.y = rotY;
    const burnt = new THREE.MeshStandardMaterial({ color: 0x2a2622, roughness: 0.9, metalness: 0.4 });
    const L = 4.2, W = 2.0;
    const sx = alongX ? L : W, sz = alongX ? W : L;
    const body = new THREE.Mesh(new THREE.BoxGeometry(sx, 0.8, sz), burnt);
    body.position.y = 0.85;
    body.rotation.z = alongX ? 0 : 0.06; // settled on one side
    body.castShadow = true;
    body.receiveShadow = true;
    g.add(body);
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(alongX ? 1.9 : W * 0.9, 0.9, alongX ? W * 0.9 : 1.9), burnt);
    cabin.position.set(alongX ? -0.4 : 0, 1.7, alongX ? 0 : -0.4);
    cabin.castShadow = true;
    g.add(cabin);
    // missing wheels: bare axles + one flat tire
    for (const s of [-1, 1]) {
      const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, W, 6), this.mat('metalDark'));
      if (alongX) {
        axle.rotation.x = Math.PI / 2; // axis along Z
        axle.position.set(s * 1.35, 0.4, 0);
      } else {
        axle.rotation.z = Math.PI / 2; // axis along X
        axle.position.set(0, 0.4, s * 1.35);
      }
      g.add(axle);
    }
    const flat = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.25, 12), this.mat('rubber'));
    flat.rotation.z = Math.PI / 2;
    flat.position.set(alongX ? 1.35 : W / 2, 0.3, alongX ? W / 2 : 1.35);
    flat.scale.y = 0.6;
    g.add(flat);
    this.group.add(g);
    this.physics.addCentered(cx, 0.9, cz, alongX ? L : W, 1.8, alongX ? W : L, 'world', 'metal');
    return g;
  }

  /** Tall antenna mast with crossbars and a blinking beacon. */
  antennaMast(cx, cz, h = 10) {
    const g = new THREE.Group();
    g.position.set(cx, 0, cz);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.14, h, 8), this.mat('metalDark'));
    mast.position.y = h / 2;
    mast.castShadow = true;
    g.add(mast);
    for (let i = 1; i <= 3; i++) {
      const y = (h / 4) * i;
      const bar = new THREE.Mesh(new THREE.BoxGeometry(1.6 - i * 0.3, 0.06, 0.06), this.mat('metalDark'));
      bar.position.y = y;
      bar.rotation.y = i * 0.7;
      g.add(bar);
    }
    // dish-ish microwave drum
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.5, 10), this.mat('paintWhite'));
    drum.rotation.z = Math.PI / 2;
    drum.position.set(0.5, h * 0.66, 0);
    g.add(drum);
    // beacon
    const beaconMat = new THREE.MeshStandardMaterial({ color: 0x330808, emissive: 0xff2211, emissiveIntensity: 2.5 });
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.1, 6, 5), beaconMat);
    beacon.position.y = h + 0.1;
    g.add(beacon);
    this.group.add(g);
    this.animated.push((t) => {
      beaconMat.emissiveIntensity = Math.sin(t * 2.2 + cx) > 0.6 ? 2.5 : 0.15;
    });
    this.physics.addCentered(cx, h / 2, cz, 0.5, h, 0.5, 'world', 'metal');
    return g;
  }

  /** Wooden cable spool lying on its side. */
  cableSpool(cx, cz, rotY = 0) {
    const g = new THREE.Group();
    g.position.set(cx, 0, cz);
    g.rotation.y = rotY;
    const woodMat = this.mat('woodPlanks');
    for (const s of [-1, 1]) {
      const flange = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.85, 0.1, 14), woodMat);
      flange.rotation.z = Math.PI / 2;
      flange.position.x = s * 0.55;
      flange.castShadow = true;
      g.add(flange);
    }
    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 1.0, 12), this.mat('rubber'));
    core.rotation.z = Math.PI / 2;
    g.add(core);
    this.group.add(g);
    this.physics.addCentered(cx, 0.85, cz, 1.9, 1.7, 1.9, 'world', 'wood');
    return g;
  }

  lampPost(cx, cz, { light = false, flicker = false } = {}) {
    this.cylinder(cx, 2.75, cz, 0.09, 5.5, 'metalDark', { collider: true, tag: 'world', surface: 'metal', segments: 8 });
    this.box(cx, 0.15, cz, 0.4, 0.3, 0.4, 'concrete', { collider: false });
    // arm + head
    const armDir = this.rng() > 0.5 ? 1 : -1;
    this.box(cx + armDir * 0.55, 5.45, cz, 1.2, 0.08, 0.08, 'metalDark', { collider: false });
    const headMat = new THREE.MeshStandardMaterial({
      color: 0x2a2c30, emissive: 0xffc890, emissiveIntensity: 2.2, roughness: 0.4,
    });
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.16, 0.3), headMat);
    head.position.set(cx + armDir * 1.1, 5.36, cz);
    this.group.add(head);
    let lightObj = null;
    if (light) {
      lightObj = new THREE.PointLight(0xffc890, 13, 24, 2);
      lightObj.position.set(cx + armDir * 1.1, 5.2, cz);
      this.group.add(lightObj);
      this.lampLights.push(lightObj);
    }
    if (flicker) {
      this.animated.push((t) => {
        const f = Math.sin(t * 23) * Math.sin(t * 7.3) > 0.55 ? 0.15 : 1;
        headMat.emissiveIntensity = 2.2 * f;
        if (lightObj) lightObj.intensity = 13 * f;
      });
    }
  }

  truck(cx, cz) {
    // olive-drab cargo truck, long axis X
    this.block(cx, cz, 5.6, 2.3, 0.55, 1.0, 'truck', { surface: 'metal' });       // chassis
    this.block(cx - 1.9, cz, 1.9, 2.3, 1.0, 2.5, 'truck', { surface: 'metal' });  // cabin
    this.block(cx - 1.9, cz, 1.7, 2.1, 2.5, 2.62, 'truck', { collider: false });  // cabin roof
    this.block(cx + 1.0, cz, 3.4, 2.3, 1.0, 1.35, 'truck', { surface: 'metal' }); // bed floor
    this.block(cx + 1.0, cz - 1.1, 3.4, 0.12, 1.35, 2.0, 'truck', { collider: false });
    this.block(cx + 1.0, cz + 1.1, 3.4, 0.12, 1.35, 2.0, 'truck', { collider: false });
    this.block(cx + 2.65, cz, 0.12, 2.3, 1.35, 2.0, 'truck', { collider: false });
    // canvas cover over bed
    this.block(cx + 1.0, cz, 3.3, 2.2, 2.0, 2.75, 'sandbag', { collider: false });
    // wheels
    for (const wx of [-1.9, 1.6, 2.6]) {
      for (const wz of [-1.05, 1.05]) {
        this.cylinder(cx + wx, 0.48, cz + wz, 0.48, 0.3, 'rubber', { rot: { z: Math.PI / 2 }, collider: false, segments: 14 });
      }
    }
    // windshield
    this.box(cx - 2.86, 1.95, cz, 0.06, 0.7, 1.9, 'blackMetal', { collider: false });
  }

  watchtower(cx, cz) {
    const s = 2.0; // half size
    for (const dx of [-1, 1]) {
      for (const dz of [-1, 1]) {
        this.block(cx + dx * s, cz + dz * s, 0.3, 0.3, 0, 4.6, 'metalDark', { surface: 'metal' });
      }
    }
    // cross braces (visual)
    for (const dz of [-1, 1]) {
      this.box(cx, 2.3, cz + dz * s, s * 2, 0.12, 0.12, 'metalDark', { rot: { z: 0.55 }, collider: false });
      this.box(cx, 2.3, cz + dz * s, s * 2, 0.12, 0.12, 'metalDark', { rot: { z: -0.55 }, collider: false });
    }
    this.block(cx, cz, s * 2 + 0.6, s * 2 + 0.6, 4.6, 4.85, 'metal', { surface: 'metal' }); // platform
    // railings (leave south side open for stairs)
    this.block(cx, cz - s - 0.25, s * 2 + 0.6, 0.08, 4.85, 5.75, 'metalDark', { collider: false });
    this.block(cx - s - 0.25, cz, 0.08, s * 2 + 0.6, 4.85, 5.75, 'metalDark', { collider: false });
    this.block(cx + s + 0.25, cz, 0.08, s * 2 + 0.6, 4.85, 5.75, 'metalDark', { collider: false });
    this.block(cx - 1.2, cz + s + 0.25, 1.6, 0.08, 4.85, 5.75, 'metalDark', { collider: false });
    this.block(cx + 1.2, cz + s + 0.25, 1.6, 0.08, 4.85, 5.75, 'metalDark', { collider: false });
    // roof
    for (const dx of [-1, 1]) {
      for (const dz of [-1, 1]) {
        this.block(cx + dx * s, cz + dz * s, 0.14, 0.14, 4.85, 7.3, 'metalDark', { collider: false });
      }
    }
    this.block(cx, cz, s * 2 + 1.0, s * 2 + 1.0, 7.3, 7.5, 'metal', { collider: false });
    // sandbags on platform
    this.sandbagWall(cx, cz - s + 0.35, true, 2.6);
    // stairs from the south
    this.stairs({ x: cx, z: cz + s + 4.8, width: 1.4, steps: 15, rise: 4.85 / 15, run: 0.3, dir: '-z', mat: 'metal', solid: false, rails: true });
  }

  // --- expansion props --------------------------------------------------------

  dumpster(cx, cz, alongX = true, variant = 'dumpsterGreen') {
    const sx = alongX ? 2.0 : 1.25, sz = alongX ? 1.25 : 2.0;
    this.block(cx, cz, sx, sz, 0.18, 1.3, variant, { surface: 'metal' });
    this.box(cx, 1.37, cz, sx + 0.06, 0.1, sz + 0.06, variant,
      { rot: alongX ? { x: 0.05 } : { z: -0.05 }, collider: false });
    for (const dx of [-1, 1]) {
      for (const dz of [-1, 1]) {
        this.cylinder(cx + dx * (sx / 2 - 0.2), 0.09, cz + dz * (sz / 2 - 0.15), 0.09, 0.06, 'rubber',
          { rot: { z: Math.PI / 2 }, collider: false, segments: 8 });
      }
    }
  }

  pallet(cx, cz, y0 = 0) {
    for (let i = -1; i <= 1; i++) {
      this.box(cx, y0 + 0.05, cz + i * 0.4, 1.2, 0.1, 0.12, 'woodPlanks', { collider: false });
    }
    for (let i = 0; i < 5; i++) {
      this.box(cx, y0 + 0.12, cz - 0.4 + i * 0.2, 1.2, 0.04, 0.14, 'woodPlanks', { collider: false });
    }
  }

  tireStack(cx, cz, n = 3) {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0));
    for (let i = 0; i < n; i++) {
      const m = new THREE.Matrix4().compose(new THREE.Vector3(cx, 0.12 + i * 0.2, cz), q, new THREE.Vector3(1, 1, 1));
      this._addMerged(new THREE.TorusGeometry(0.3, 0.11, 8, 14), this.mat('rubber'), m);
    }
    this.physics.addCentered(cx, n * 0.1, cz, 0.72, n * 0.2, 0.72, 'world', 'metal');
  }

  cone(cx, cz) {
    this.box(cx, 0.03, cz, 0.34, 0.06, 0.34, 'coneOrange', { collider: false });
    this._addMerged(new THREE.ConeGeometry(0.14, 0.5, 8), this.mat('coneOrange'),
      new THREE.Matrix4().makeTranslation(cx, 0.31, cz));
    this._addMerged(new THREE.CylinderGeometry(0.095, 0.115, 0.1, 8), this.mat('paintWhite'),
      new THREE.Matrix4().makeTranslation(cx, 0.32, cz));
  }

  bush(cx, cz, r = 0.6, y0 = 0) {
    const rng = this.rng;
    for (let i = 0; i < 3; i++) {
      const geo = new THREE.IcosahedronGeometry(r * (0.6 + rng() * 0.5), 0);
      const m = new THREE.Matrix4().makeTranslation(
        cx + (rng() - 0.5) * r, y0 + r * 0.5 + rng() * r * 0.4, cz + (rng() - 0.5) * r);
      this._addMerged(geo, this.mat('foliage'), m);
    }
  }

  tree(cx, cz, h = 3.4) {
    this.cylinder(cx, h * 0.35, cz, 0.14, h * 0.7, 'woodPlanks',
      { collider: true, tag: 'world', surface: 'wood', segments: 7, rTop: 0.1 });
    const rng = this.rng;
    for (let i = 0; i < 4; i++) {
      const r = 0.7 + rng() * 0.5;
      const geo = new THREE.IcosahedronGeometry(r, 0);
      const m = new THREE.Matrix4().makeTranslation(
        cx + (rng() - 0.5) * 1.2, h * 0.75 + rng() * 0.9, cz + (rng() - 0.5) * 1.2);
      this._addMerged(geo, this.mat('foliage'), m);
    }
  }

  bench(cx, cz, alongX = true) {
    const sx = alongX ? 1.8 : 0.5, sz = alongX ? 0.5 : 1.8;
    this.block(cx, cz, sx, sz, 0.42, 0.48, 'woodPlanks', { surface: 'wood' });
    if (alongX) this.box(cx, 0.85, cz - 0.22, 1.8, 0.4, 0.06, 'woodPlanks', { rot: { x: -0.15 }, collider: false });
    else this.box(cx - 0.22, 0.85, cz, 0.06, 0.4, 1.8, 'woodPlanks', { rot: { z: 0.15 }, collider: false });
    for (const s of [-1, 1]) {
      if (alongX) this.box(cx + s * 0.75, 0.21, cz, 0.08, 0.42, 0.45, 'metalDark', { collider: false });
      else this.box(cx, 0.21, cz + s * 0.75, 0.45, 0.42, 0.08, 'metalDark', { collider: false });
    }
  }

  planter(cx, cz, sx = 2.4, sz = 1.2) {
    this.block(cx, cz, sx, sz, 0, 0.5, 'concrete');
    this.box(cx, 0.52, cz, sx - 0.2, 0.06, sz - 0.2, 'soil', { collider: false });
    const n = Math.max(2, Math.round(sx / 0.8));
    for (let i = 0; i < n; i++) {
      this.bush(cx - sx / 2 + 0.4 + (i * (sx - 0.8)) / Math.max(1, n - 1), cz, 0.45, 0.5);
    }
  }

  flagpole(cx, cz) {
    this.cylinder(cx, 4, cz, 0.06, 8, 'steel', { collider: true, segments: 8 });
    this.box(cx, 0.15, cz, 0.5, 0.3, 0.5, 'concrete', { collider: false });
    const flagMat = new THREE.MeshStandardMaterial({
      map: this.tex.get('tarp', 1, 1), color: 0x8a2e22, roughness: 0.9, side: THREE.DoubleSide,
    });
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.95, 8, 1), flagMat);
    flag.position.set(cx + 0.85, 7.3, cz);
    flag.castShadow = true;
    this.group.add(flag);
    const base = flag.geometry.attributes.position.array.slice();
    this.animated.push((t) => {
      const pos = flag.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const x = base[i * 3];
        pos.array[i * 3 + 2] = Math.sin(t * 3 + x * 3) * 0.09 * (x + 0.8);
      }
      pos.needsUpdate = true;
    });
  }

  monument(cx, cz) {
    this.block(cx, cz, 3.2, 3.2, 0, 0.35, 'concreteDark');
    this.block(cx, cz, 2.4, 2.4, 0.35, 0.7, 'concrete');
    this.block(cx, cz, 1.6, 1.6, 0.7, 1.0, 'concreteDark');
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(cx, 2.7, cz),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI / 4, 0)),
      new THREE.Vector3(1, 1, 1));
    this._addMerged(new THREE.CylinderGeometry(0.28, 0.5, 3.4, 4), this.mat('concrete'), m);
    this.physics.addCentered(cx, 2.7, cz, 0.9, 3.4, 0.9, 'world', 'concrete');
    this.wallSign(cx, 1.35, cz + 0.81, 0, 1.0, 0.5, 'IN MEMORIAM|FALLEN OPERATORS|#2a2c30|#c9b45a');
    const beaconMat = new THREE.MeshStandardMaterial({ color: 0x332200, emissive: 0xffcc66, emissiveIntensity: 2 });
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 6), beaconMat);
    beacon.position.set(cx, 4.45, cz);
    this.group.add(beacon);
    this.animated.push((t) => { beaconMat.emissiveIntensity = 1.4 + Math.sin(t * 2.2) * 0.6; });
  }

  wallSign(x, y, z, rotY, w, h, variant) {
    const tex = this.tex.get('sign', 1, 1, variant);
    const mat = new THREE.MeshStandardMaterial({
      map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.25, roughness: 0.7,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    mesh.position.set(x, y, z);
    mesh.rotation.y = rotY;
    this.group.add(mesh);
    return mesh;
  }

  /** Axis-aligned chain-link fence with posts, top rail and a thin collider. */
  fenceLine(x0, z0, x1, z1, h = 2.2) {
    const alongX = Math.abs(x1 - x0) >= Math.abs(z1 - z0);
    const len = alongX ? Math.abs(x1 - x0) : Math.abs(z1 - z0);
    if (len < 0.1) return;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const n = Math.max(1, Math.round(len / 2.5));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      this.box(x0 + (x1 - x0) * t, h / 2, z0 + (z1 - z0) * t, 0.08, h, 0.08, 'metalDark', { collider: false });
    }
    const geo = new THREE.PlaneGeometry(len, h);
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * len * 0.5, uv.getY(i) * h * 0.5);
    const mesh = new THREE.Mesh(geo, this.mat('chainlink'));
    mesh.position.set(cx, h / 2, cz);
    if (!alongX) mesh.rotation.y = Math.PI / 2;
    mesh.castShadow = false;
    this.group.add(mesh);
    if (alongX) this.box(cx, h, cz, len, 0.05, 0.05, 'metalDark', { collider: false });
    else this.box(cx, h, cz, 0.05, 0.05, len, 'metalDark', { collider: false });
    if (alongX) this.physics.addCentered(cx, h / 2, cz, len, h, 0.12, 'world', 'metal');
    else this.physics.addCentered(cx, h / 2, cz, 0.12, h, len, 'world', 'metal');
  }

  hvacUnit(cx, cz, y0, alongX = true) {
    const sx = alongX ? 1.6 : 1.1, sz = alongX ? 1.1 : 1.6;
    this.block(cx, cz, sx, sz, y0, y0 + 0.9, 'metal', { surface: 'metal' });
    this.box(cx, y0 + 0.95, cz, sx * 0.9, 0.1, sz * 0.9, 'metalDark', { collider: false });
    const fan = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.06, 12), this.mat('ventGrille'));
    fan.position.set(cx, y0 + 1.02, cz);
    this.group.add(fan);
    this.box(cx + sx / 2 + 0.08, y0 + 0.4, cz, 0.12, 0.12, sz * 0.7, 'rustMetal', { collider: false });
  }

  downpipe(x, z, y0, y1) {
    this.cylinder(x, (y0 + y1) / 2, z, 0.05, y1 - y0, 'metalDark', { collider: false, segments: 6 });
    this.box(x, y0 + 0.15, z + 0.12, 0.1, 0.1, 0.3, 'metalDark', { collider: false });
    for (let y = y0 + 1; y < y1; y += 1.6) {
      this.box(x, y, z, 0.14, 0.05, 0.14, 'metalDark', { collider: false });
    }
  }

  ceilingLight(cx, cz, y, w = 1.2, d = 0.3) {
    const mat = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xffe0b0, emissiveIntensity: 1.6 });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat);
    mesh.rotation.x = Math.PI / 2;
    mesh.position.set(cx, y, cz);
    this.group.add(mesh);
  }

  shelvingUnit(cx, cz, len, alongX = true, h = 2.6) {
    const sx = alongX ? len : 0.9, sz = alongX ? 0.9 : len;
    const n = Math.max(2, Math.round(len / 1.8));
    for (let i = 0; i <= n; i++) {
      const t = i / n - 0.5;
      const px = cx + (alongX ? t * len : 0), pz = cz + (alongX ? 0 : t * len);
      for (const s of [-1, 1]) {
        this.box(px + (alongX ? 0 : s * 0.4), h / 2, pz + (alongX ? s * 0.4 : 0), 0.08, h, 0.08, 'metalDark', { collider: false });
      }
    }
    for (const y of [0.35, 1.15, 1.95, h - 0.05]) {
      this.box(cx, y, cz, sx, 0.06, sz, 'metal', { collider: false });
    }
    const rng = this.rng;
    for (let i = 0; i < n * 2; i++) {
      const t = rng() - 0.5;
      const y = [0.35, 1.15, 1.95][Math.floor(rng() * 3)] + 0.25;
      const s = 0.3 + rng() * 0.3;
      this.box(cx + (alongX ? t * len * 0.9 : (rng() - 0.5) * 0.4), y,
        cz + (alongX ? (rng() - 0.5) * 0.4 : t * len * 0.9), s, s * 0.8, s, 'crate', { collider: false });
    }
    this.physics.addCentered(cx, h / 2, cz, sx, h, sz, 'world', 'metal');
  }

  bunkBed(cx, cz, alongX = true) {
    const sx = alongX ? 2.0 : 0.9, sz = alongX ? 0.9 : 2.0;
    for (const dx of [-1, 1]) {
      for (const dz of [-1, 1]) {
        this.box(cx + dx * (sx / 2 - 0.05), 0.9, cz + dz * (sz / 2 - 0.05), 0.07, 1.8, 0.07, 'metalDark', { collider: false });
      }
    }
    for (const y of [0.45, 1.35]) {
      this.box(cx, y, cz, sx, 0.08, sz, 'metalDark', { collider: false });
      this.box(cx, y + 0.12, cz, sx - 0.15, 0.16, sz - 0.15, 'tarp', { collider: false });
    }
    this.physics.addCentered(cx, 0.9, cz, sx, 1.8, sz, 'world', 'metal');
  }

  lockerRow(cx, cz, n, alongX = true) {
    for (let i = 0; i < n; i++) {
      const off = (i - (n - 1) / 2) * 0.55;
      const px = cx + (alongX ? off : 0), pz = cz + (alongX ? 0 : off);
      this.block(px, pz, alongX ? 0.5 : 0.6, alongX ? 0.6 : 0.5, 0, 1.9, 'metalDark', { surface: 'metal' });
      this.box(px, 1.0, pz + (alongX ? 0.31 : 0), alongX ? 0.06 : 0.02, 0.2, alongX ? 0.02 : 0.06, 'steel', { collider: false });
    }
  }

  fuelTank(cx, cz) {
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(cx, 1.0, cz),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI / 2)),
      new THREE.Vector3(1, 1, 1));
    this._addMerged(new THREE.CylinderGeometry(0.7, 0.7, 2.6, 14), this.mat('rustMetal'), m);
    this.physics.addCentered(cx, 1.0, cz, 2.6, 1.4, 1.4, 'world', 'metal');
    for (const s of [-1, 1]) this.block(cx + s * 0.9, cz, 0.3, 1.2, 0, 0.5, 'concreteDark');
    this.cylinder(cx, 1.9, cz, 0.08, 0.8, 'metalDark', { collider: false, segments: 6 });
    this.box(cx, 2.3, cz, 0.3, 0.08, 0.08, 'metalDark', { collider: false });
  }

  workbench(cx, cz, alongX = true) {
    const sx = alongX ? 2.2 : 0.8, sz = alongX ? 0.8 : 2.2;
    this.block(cx, cz, sx, sz, 0.85, 0.95, 'woodPlanks', { surface: 'wood' });
    for (const dx of [-1, 1]) {
      for (const dz of [-1, 1]) {
        this.box(cx + dx * (sx / 2 - 0.1), 0.42, cz + dz * (sz / 2 - 0.1), 0.08, 0.85, 0.08, 'metalDark', { collider: false });
      }
    }
    this.box(cx + sx * 0.3, 1.05, cz, 0.2, 0.2, 0.15, 'metalDark', { collider: false });
    this.box(cx - sx * 0.2, 1.0, cz, 0.4, 0.08, 0.25, 'rustMetal', { collider: false });
  }

  toolCabinet(cx, cz, alongX = true) {
    const sx = alongX ? 1.0 : 0.6, sz = alongX ? 0.6 : 1.0;
    this.block(cx, cz, sx, sz, 0, 1.5, 'dumpsterBlue', { surface: 'metal' });
    for (let i = 0; i < 4; i++) {
      this.box(cx, 0.25 + i * 0.35, cz + sz / 2 + 0.01, sx * 0.9, 0.04, 0.02, 'metalDark', { collider: false });
    }
  }

  railTrack(cz, x0, x1) {
    const len = x1 - x0, cx = (x0 + x1) / 2;
    for (const s of [-1, 1]) {
      this.box(cx, 0.09, cz + s * 0.72, len, 0.1, 0.1, 'steel', { collider: false });
    }
    const n = Math.floor(len / 1.1);
    for (let i = 0; i <= n; i++) {
      this.box(x0 + i * 1.1, 0.045, cz, 0.22, 0.09, 2.0, 'woodPlanks', { collider: false });
    }
    this.physics.addCentered(cx, 0.07, cz, len, 0.14, 1.7, 'world', 'metal');
  }

  railcar(cx, cz) {
    this.block(cx, cz, 7.5, 2.6, 0.85, 1.15, 'woodPlanks', { surface: 'wood' });
    this.block(cx, cz, 7.7, 2.7, 0.7, 0.85, 'metalDark', { surface: 'metal' });
    for (const s of [-1, 1]) {
      this.block(cx + s * 2.6, cz, 1.6, 2.2, 0.25, 0.7, 'metalDark', { surface: 'metal' });
      for (const w of [-1, 1]) {
        for (const zs of [-1, 1]) {
          this.cylinder(cx + s * 2.6 + w * 0.5, 0.35, cz + zs * 0.85, 0.32, 0.15, 'steel',
            { rot: { x: Math.PI / 2 }, collider: false, segments: 10 });
        }
      }
    }
    for (let i = -3; i <= 3; i++) {
      this.box(cx + i * 1.05, 1.3, cz + 1.25, 0.1, 0.3, 0.1, 'metalDark', { collider: false });
      this.box(cx + i * 1.05, 1.3, cz - 1.25, 0.1, 0.3, 0.1, 'metalDark', { collider: false });
    }
    this.crate(cx - 1.5, cz, 1.2, 1.15);
    this.crate(cx + 0.5, cz, 1.2, 1.15);
    this.crate(cx + 2.0, cz, 0.8, 1.15);
  }

  gantryCrane(cx, cz, span = 22, h = 9) {
    const half = span / 2;
    for (const s of [-1, 1]) {
      for (const d of [-1, 1]) {
        this.block(cx + s * half, cz + d * 1.6, 0.45, 0.45, 0, h, 'metalDark', { surface: 'metal' });
      }
      this.box(cx + s * half, h * 0.55, cz, 0.3, 0.3, 3.6, 'metalDark', { collider: false });
      this.box(cx + s * half, h * 0.3, cz + 0.8, 0.2, 0.2, 3.4, 'metalDark', { rot: { x: 0.5 }, collider: false });
      this.box(cx + s * half, h * 0.3, cz - 0.8, 0.2, 0.2, 3.4, 'metalDark', { rot: { x: -0.5 }, collider: false });
    }
    this.block(cx, cz, span + 1.2, 0.7, h, h + 0.5, 'metal', { surface: 'metal' });
    this.box(cx, h + 0.65, cz + 0.5, span + 1.2, 0.06, 0.06, 'metalDark', { collider: false });
    this.block(cx + 2, cz, 1.2, 1.0, h - 0.7, h, 'hazard', { surface: 'metal' });
    this.cylinder(cx + 2, h - 2.2, cz, 0.03, 2.6, 'steel', { collider: false, segments: 5 });
    this.block(cx + 2, cz, 0.5, 0.4, h - 3.4, h - 2.9, 'metalDark', { surface: 'metal' });
    this.wallSign(cx - half + 0.28, 2.2, cz + 1.85, 0, 0.8, 0.8, 'DANGER|OVERHEAD LOAD|#e8b41c|#1d1d1f');
    // aircraft warning light on the beam
    const warnMat = new THREE.MeshStandardMaterial({ color: 0x330000, emissive: 0xff2200, emissiveIntensity: 3 });
    const warn = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), warnMat);
    warn.position.set(cx - half, h + 0.8, cz);
    this.group.add(warn);
    this.animated.push((t) => {
      warnMat.emissiveIntensity = Math.sin(t * 2.2) > 0.55 ? 3.5 : 0.15;
    });
  }

  guardBooth(cx, cz, label = null) {
    this.block(cx, cz, 3.2, 3.2, 0, 2.9, 'concreteDark');
    this.block(cx, cz, 3.6, 3.6, 2.9, 3.1, 'concrete', { collider: false });
    this.box(cx, 1.7, cz - 1.61, 2.2, 1.0, 0.06, 'windowDark', { collider: false, merge: false });
    this.box(cx - 1.61, 1.7, cz, 0.06, 1.0, 2.2, 'windowDark', { collider: false, merge: false });
    this.box(cx + 1.61, 1.1, cz + 0.6, 0.06, 2.2, 1.0, 'blackMetal', { collider: false });
    const beaconMat = new THREE.MeshStandardMaterial({ color: 0x332200, emissive: 0xffaa33, emissiveIntensity: 2.4 });
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 6), beaconMat);
    beacon.position.set(cx, 3.25, cz);
    this.group.add(beacon);
    this.animated.push((t) => { beaconMat.emissiveIntensity = 1.6 + Math.sin(t * 4 + cx) * 0.8; });
    if (label) this.wallSign(cx, 2.55, cz - 1.66, Math.PI, 1.6, 0.4, label);
  }

  barrierArm(cx, cz, alongX = true) {
    this.block(cx, cz, 0.35, 0.35, 0, 1.1, 'metalDark', { surface: 'metal' });
    this.box(cx, 1.15, cz, 0.5, 0.25, 0.4, 'hazard', { collider: false });
    const len = 3.6;
    const dx = Math.cos(0.6), dy = Math.sin(0.6);
    if (alongX) {
      this.box(cx + (len / 2) * dx, 1.15 + (len / 2) * dy, cz, len, 0.12, 0.08, 'paintWhite', { rot: { z: 0.6 }, collider: false });
      for (let i = 1; i < 4; i++) {
        this.box(cx + (i * len / 4) * dx, 1.15 + (i * len / 4) * dy, cz, 0.5, 0.13, 0.09, 'coneOrange', { rot: { z: 0.6 }, collider: false });
      }
    } else {
      this.box(cx, 1.15 + (len / 2) * dy, cz + (len / 2) * dx, 0.08, 0.12, len, 'paintWhite', { rot: { x: -0.6 }, collider: false });
      for (let i = 1; i < 4; i++) {
        this.box(cx, 1.15 + (i * len / 4) * dy, cz + (i * len / 4) * dx, 0.09, 0.13, 0.5, 'coneOrange', { rot: { x: -0.6 }, collider: false });
      }
    }
  }

  // --- round-3 props -----------------------------------------------------------

  /** Burning barrel: charred drum + animated fire sprites + optional light. */
  burnBarrel(cx, cz, { light = false } = {}) {
    const charMat = new THREE.MeshStandardMaterial({ color: 0x241f1c, roughness: 0.9, metalness: 0.4 });
    const geo = new THREE.CylinderGeometry(0.36, 0.36, 1.05, 12);
    const mesh = new THREE.Mesh(geo, charMat);
    mesh.position.set(cx, 0.525, cz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);
    this.physics.addCentered(cx, 0.525, cz, 0.72, 1.05, 0.72, 'world', 'metal');
    // fire: cycling flame tongues that rise, sway, shrink and fade.
    // All motion is a deterministic function of t so recordings reproduce.
    const fireTex = this.tex.sprite('flame');
    const flames = [];
    for (let i = 0; i < 7; i++) {
      const mat = new THREE.SpriteMaterial({
        map: fireTex, transparent: true, opacity: 0,
        blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const sp = new THREE.Sprite(mat);
      sp.center.set(0.5, 0.92); // position = flame root, not sprite middle
      this.group.add(sp);
      flames.push({
        sp, mat,
        phase: this.rng(),
        life: 0.7 + this.rng() * 0.55,
        swayAmp: 0.08 + this.rng() * 0.14,
        swayFreq: 2.2 + this.rng() * 3.5,
        drift: (this.rng() - 0.5) * 0.45,
        size: 0.5 + this.rng() * 0.4,
        spin: (this.rng() - 0.5) * 0.5,
        ox: (this.rng() - 0.5) * 0.3,
        oz: (this.rng() - 0.5) * 0.3,
      });
    }
    // embers: small bright sparks rising higher and faster than the flames
    const emberTex = this.tex.sprite('spark');
    const embers = [];
    for (let i = 0; i < 5; i++) {
      const mat = new THREE.SpriteMaterial({
        map: emberTex, color: 0xffb050, transparent: true, opacity: 0,
        blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const sp = new THREE.Sprite(mat);
      this.group.add(sp);
      embers.push({
        sp, mat,
        phase: this.rng(),
        life: 1.1 + this.rng() * 0.9,
        swayAmp: 0.15 + this.rng() * 0.25,
        swayFreq: 1.5 + this.rng() * 2.5,
        drift: (this.rng() - 0.5) * 0.9,
        size: 0.05 + this.rng() * 0.05,
        ox: (this.rng() - 0.5) * 0.4,
        oz: (this.rng() - 0.5) * 0.4,
      });
    }
    // smoke: two puffs cycling upward with wind drift
    const smokeTex = this.tex.sprite('smoke');
    const smokes = [];
    for (let i = 0; i < 2; i++) {
      const mat = new THREE.SpriteMaterial({
        map: smokeTex, color: 0x3a3a40, transparent: true, opacity: 0, depthWrite: false,
      });
      const sp = new THREE.Sprite(mat);
      this.group.add(sp);
      smokes.push({ sp, mat, phase: i * 0.5 + this.rng() * 0.2, life: 3.2 + this.rng() });
    }
    let lightObj = null;
    if (light) {
      lightObj = new THREE.PointLight(0xff8a3a, 9, 14, 2);
      lightObj.position.set(cx, 1.6, cz);
      this.group.add(lightObj);
    }
    this.animated.push((t) => {
      for (const f of flames) {
        const u = (t / f.life + f.phase) % 1; // 0..1 life progress
        const sway = Math.sin(t * f.swayFreq + f.phase * 40) * f.swayAmp * (0.25 + u);
        f.sp.position.set(
          cx + f.ox + sway + f.drift * u,
          1.02 + u * 1.45,
          cz + f.oz + Math.cos(t * f.swayFreq * 0.7 + f.phase * 30) * f.swayAmp * 0.6
        );
        // grow fast, hold, shrink and narrow near the end of life
        const grow = Math.min(1, u * 6);
        const shrink = 1 - Math.max(0, (u - 0.5) / 0.5);
        const s = f.size * grow * (0.3 + 0.7 * shrink);
        f.sp.scale.set(s * (1 - u * 0.5), s * 1.6, 1);
        f.mat.opacity = Math.min(1, u * 8) * (1 - u * u) * 0.95;
        // young flame is bright yellow; old flame cools to deep orange
        f.mat.color.setRGB(1, 0.88 - u * 0.5, 0.6 - u * 0.55);
        f.mat.rotation = f.spin * u;
      }
      for (const e of embers) {
        const u = (t / e.life + e.phase) % 1;
        const sway = Math.sin(t * e.swayFreq + e.phase * 50) * e.swayAmp * u;
        e.sp.position.set(
          cx + e.ox + sway + e.drift * u,
          1.1 + u * 2.6,
          cz + e.oz + Math.cos(t * e.swayFreq * 0.8 + e.phase * 20) * e.swayAmp * u
        );
        const s = e.size * (1 - u * 0.6);
        e.sp.scale.set(s, s, 1);
        // blink as embers cool
        e.mat.opacity = (1 - u) * (0.55 + 0.45 * Math.sin(t * 23 + e.phase * 60));
      }
      for (const s of smokes) {
        const u = (t / s.life + s.phase) % 1;
        s.sp.position.set(cx + u * 1.1, 1.9 + u * 3.2, cz + u * 0.4);
        const ss = 1.1 + u * 2.6;
        s.sp.scale.set(ss, ss, 1);
        s.mat.opacity = 0.3 * Math.min(1, u * 4) * (1 - u);
        s.mat.rotation = u * 0.8;
      }
      if (lightObj) {
        lightObj.intensity = 7.5
          + Math.sin(t * 17.3) * 2.0
          + Math.sin(t * 7.1 + 1.3) * 1.6
          + Math.sin(t * 31.7 + 0.7) * 0.9;
      }
    });
  }

  /** A-frame military tent. */
  tent(cx, cz, alongX = true) {
    const sx = alongX ? 4.2 : 3.0, sz = alongX ? 3.0 : 4.2;
    // end walls (gable ends)
    if (alongX) {
      this.block(cx - sx / 2 + 0.075, cz, 0.15, sz, 0, 1.1, 'tarp');
      this.block(cx + sx / 2 - 0.075, cz, 0.15, sz, 0, 1.1, 'tarp');
    } else {
      this.block(cx, cz - sz / 2 + 0.075, sx, 0.15, 0, 1.1, 'tarp');
      this.block(cx, cz + sz / 2 - 0.075, sx, 0.15, 0, 1.1, 'tarp');
    }
    // roof: two slanted panels meeting at a ridge
    const panelW = alongX ? sx : sz * 0.62;
    if (alongX) {
      this.box(cx, 1.75, cz - sz * 0.26, sx, 0.08, sz * 0.62, 'tarp', { rot: { x: -0.62 }, collider: false });
      this.box(cx, 1.75, cz + sz * 0.26, sx, 0.08, sz * 0.62, 'tarp', { rot: { x: 0.62 }, collider: false });
    } else {
      this.box(cx - sx * 0.26, 1.75, cz, sx * 0.62, 0.08, sz, 'tarp', { rot: { z: 0.62 }, collider: false });
      this.box(cx + sx * 0.26, 1.75, cz, sx * 0.62, 0.08, sz, 'tarp', { rot: { z: -0.62 }, collider: false });
    }
    // ridge pole + guy lines
    this.box(cx, 2.35, cz, alongX ? sx : 0.06, 0.06, alongX ? 0.06 : sz, 'metalDark', { collider: false });
    this.physics.addCentered(cx, 1.1, cz, sx, 2.2, sz, 'world', 'sand');
    // cot inside
    this.box(cx, 0.35, cz, alongX ? 1.8 : 0.7, 0.25, alongX ? 0.7 : 1.8, 'tarp', { collider: false });
  }

  /** Humvee-style light vehicle, facing -z (or -x when alongX). */
  humvee(cx, cz, alongX = false) {
    const L = 4.2, W = 2.0;
    const sx = alongX ? L : W, sz = alongX ? W : L;
    const fx = alongX ? -1 : 0, fz = alongX ? 0 : -1; // front direction
    this.block(cx, cz, sx, sz, 0.55, 1.35, 'truck', { surface: 'metal' });           // body
    // hood + cabin
    this.block(cx + fx * 1.5, cz + fz * 1.5, alongX ? 1.3 : W * 0.94, alongX ? W * 0.94 : 1.3, 1.35, 1.75, 'truck', { surface: 'metal' });
    this.block(cx - fx * 0.4, cz - fz * 0.4, alongX ? 1.9 : W * 0.9, alongX ? W * 0.9 : 1.9, 1.35, 2.35, 'truck', { surface: 'metal' });
    // windshield + side windows
    this.box(cx + fx * 0.56, 1.85, cz + fz * 0.56, alongX ? 0.06 : W * 0.8, 0.7, alongX ? W * 0.8 : 0.06, 'windowDark', { collider: false, merge: false });
    // roof + roof MG
    this.box(cx - fx * 0.4, 2.42, cz - fz * 0.4, alongX ? 2.0 : W * 0.95, 0.12, alongX ? W * 0.95 : 2.0, 'truck', { collider: false });
    this.cylinder(cx - fx * 0.4, 2.75, cz - fz * 0.4, 0.05, 0.55, 'metalDark', { collider: false, segments: 6 });
    this.box(cx - fx * 0.4 + fx * 0.35, 3.0, cz - fz * 0.4 + fz * 0.35, alongX ? 0.7 : 0.08, 0.08, alongX ? 0.08 : 0.7, 'metalDark', { collider: false });
    // wheels
    for (const wx of [-1, 1]) {
      for (const wz of [-1, 1]) {
        const px = cx + (alongX ? wz * 1.35 : wx * (W / 2 - 0.05));
        const pz = cz + (alongX ? wx * (W / 2 - 0.05) : wz * 1.35);
        this.cylinder(px, 0.45, pz, 0.45, 0.3, 'rubber', { rot: { z: Math.PI / 2 }, collider: false, segments: 12 });
      }
    }
    // grille + bumper
    this.box(cx + fx * (L / 2 - 0.02), 0.95, cz + fz * (L / 2 - 0.02), alongX ? 0.08 : W * 0.9, 0.5, alongX ? W * 0.9 : 0.08, 'blackMetal', { collider: false });
    // spare tire on the back
    this.cylinder(cx - fx * (L / 2 + 0.1), 1.1, cz - fz * (L / 2 + 0.1), 0.4, 0.25, 'rubber',
      { rot: alongX ? { z: Math.PI / 2 } : { x: Math.PI / 2 }, collider: false, segments: 12 });
  }

  /** Diesel generator with exhaust + cable run. */
  generator(cx, cz, alongX = true) {
    const sx = alongX ? 2.0 : 1.2, sz = alongX ? 1.2 : 2.0;
    this.block(cx, cz, sx, sz, 0.15, 1.25, 'metalDark', { surface: 'metal' });
    this.box(cx, 1.32, cz, sx * 0.9, 0.12, sz * 0.9, 'metal', { collider: false });
    // vent grille + exhaust
    this.box(cx, 0.75, cz + (alongX ? sz / 2 + 0.01 : 0), alongX ? sx * 0.7 : 0.02, 0.5, alongX ? 0.02 : sz * 0.7, 'ventGrille', { collider: false });
    this.cylinder(cx + sx * 0.35, 1.7, cz, 0.06, 0.9, 'rustMetal', { collider: false, segments: 6 });
    // skid + cable to the nearest wall
    this.box(cx, 0.08, cz, sx + 0.3, 0.16, sz + 0.3, 'blackMetal', { collider: false });
    this.box(cx - sx / 2 - 0.5, 0.05, cz, 1.2, 0.06, 0.08, 'rubber', { collider: false });
  }

  /** Tall floodlight mast with two lamp heads. */
  floodTower(cx, cz, { light = false } = {}) {
    this.cylinder(cx, 4, cz, 0.11, 8, 'metalDark', { collider: true, segments: 8 });
    this.box(cx, 0.2, cz, 0.7, 0.4, 0.7, 'concrete', { collider: false });
    this.box(cx, 7.9, cz, 2.2, 0.1, 0.1, 'metalDark', { collider: false });
    const headMat = new THREE.MeshStandardMaterial({ color: 0x2a2c30, emissive: 0xfff0d0, emissiveIntensity: 2.6 });
    for (const s of [-1, 1]) {
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.3, 0.35), headMat);
      head.position.set(cx + s * 0.9, 7.75, cz);
      head.rotation.x = 0.5;
      this.group.add(head);
    }
    if (light) {
      const pl = new THREE.PointLight(0xfff0d0, 16, 26, 2);
      pl.position.set(cx, 7.4, cz);
      this.group.add(pl);
      this.lampLights.push(pl);
    }
  }

  /** Forklift with mast, forks and overhead guard. Facing -z (or -x). */
  forklift(cx, cz, alongX = false) {
    const fx = alongX ? -1 : 0, fz = alongX ? 0 : -1;
    const body = alongX ? { x: 2.0, z: 1.2 } : { x: 1.2, z: 2.0 };
    this.block(cx, cz, body.x, body.z, 0.35, 1.15, 'forklift', { surface: 'metal' });
    this.block(cx - fx * 0.5, cz - fz * 0.5, alongX ? 0.9 : 1.1, alongX ? 1.1 : 0.9, 1.15, 1.5, 'forklift', { surface: 'metal' }); // counterweight
    // mast + forks at the front
    const mx = cx + fx * 1.15, mz = cz + fz * 1.15;
    for (const s of [-1, 1]) {
      this.box(mx + (alongX ? 0 : s * 0.35), 1.6, mz + (alongX ? s * 0.35 : 0), 0.08, 2.6, 0.08, 'metalDark', { collider: false });
      this.box(mx + fx * 0.55 + (alongX ? 0 : s * 0.22), 0.12, mz + fz * 0.55 + (alongX ? s * 0.22 : 0),
        alongX ? 1.1 : 0.1, 0.05, alongX ? 0.1 : 1.1, 'metalDark', { collider: false });
    }
    // overhead guard
    for (const dx of [-1, 1]) {
      for (const dz of [-1, 1]) {
        this.box(cx + dx * 0.45, 1.9, cz + dz * 0.7, 0.06, 1.0, 0.06, 'metalDark', { collider: false });
      }
    }
    this.box(cx, 2.42, cz, 1.1, 0.06, 1.7, 'metalDark', { collider: false });
    // seat + wheels
    this.box(cx - fx * 0.3, 1.35, cz - fz * 0.3, 0.5, 0.4, 0.5, 'blackMetal', { collider: false });
    for (const dx of [-1, 1]) {
      for (const dz of [-1, 1]) {
        this.cylinder(cx + dx * 0.5, 0.32, cz + dz * 0.65, 0.32, 0.22, 'rubber',
          { rot: { z: Math.PI / 2 }, collider: false, segments: 10 });
      }
    }
    this.physics.addCentered(cx, 1.0, cz, alongX ? 2.6 : 1.4, 2.0, alongX ? 1.4 : 2.6, 'world', 'metal');
  }

  /** Helipad: circular pad, H marking, perimeter lights + parked helicopter. */
  helipad(cx, cz, { heli = true } = {}) {
    const padMat = new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: 0.9, metalness: 0.05 });
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(6.5, 6.5, 0.12, 24), padMat);
    pad.position.set(cx, 0.06, cz);
    pad.receiveShadow = true;
    this.group.add(pad);
    this.physics.addCentered(cx, 0.06, cz, 13, 0.12, 13, 'world', 'metal');
    // H marking
    const markMat = new THREE.MeshStandardMaterial({ color: 0xd8d4c8, roughness: 0.8 });
    for (const s of [-1, 1]) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.02, 3.4), markMat);
      bar.position.set(cx + s * 1.1, 0.13, cz);
      this.group.add(bar);
    }
    const cross = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.02, 0.5), markMat);
    cross.position.set(cx, 0.13, cz);
    this.group.add(cross);
    // circle ring
    const ring = new THREE.Mesh(new THREE.TorusGeometry(5.6, 0.09, 6, 32), markMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(cx, 0.13, cz);
    this.group.add(ring);
    // perimeter lights (steady green)
    const lightMat = new THREE.MeshStandardMaterial({ color: 0x113311, emissive: 0x44ff66, emissiveIntensity: 2.2 });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const l = new THREE.Mesh(new THREE.SphereGeometry(0.09, 6, 5), lightMat);
      l.position.set(cx + Math.cos(a) * 6.1, 0.18, cz + Math.sin(a) * 6.1);
      this.group.add(l);
    }
    if (heli) this.helicopter(cx + 1.5, cz - 0.5);
  }

  /** Static helicopter, nose facing -z, slowly turning rotor. */
  helicopter(cx, cz) {
    const body = 'truck';
    // dark belly + lower cabin + tapered upper cabin
    this.block(cx, cz, 1.7, 3.6, 0.75, 1.05, 'metalDark', { surface: 'metal' });
    this.block(cx, cz, 2.0, 3.8, 1.05, 1.75, body, { surface: 'metal' });
    this.block(cx, cz + 0.3, 1.6, 2.8, 1.75, 2.35, body, { surface: 'metal' });
    // sloped nose + windshield (top edge leans back toward +z)
    this.box(cx, 1.4, cz - 2.15, 1.5, 0.9, 1.3, body, { rot: { x: 0.5 }, collider: false });
    this.box(cx, 1.8, cz - 1.85, 1.3, 0.8, 0.06, 'windowDark', { collider: false, merge: false, rot: { x: 0.55 } });
    // side windows
    for (const s of [-1, 1]) {
      this.box(cx + s * 0.81, 1.9, cz - 0.7, 0.04, 0.5, 1.0, 'windowDark', { collider: false, merge: false });
      this.box(cx + s * 0.81, 1.85, cz + 0.75, 0.04, 0.45, 0.7, 'windowDark', { collider: false, merge: false });
    }
    // engine housing + exhaust behind the mast
    this.box(cx, 2.52, cz + 0.9, 1.0, 0.34, 1.6, 'metalDark', { collider: false });
    this.cylinder(cx + 0.55, 2.5, cz + 1.6, 0.07, 0.5, 'metalDark', { collider: false, segments: 6, rot: { z: Math.PI / 2 } });
    // tapered tail boom + fin + horizontal stabilizer
    this.block(cx, cz + 2.9, 0.42, 2.4, 1.75, 2.05, body, { surface: 'metal' });
    this.block(cx, cz + 4.7, 0.3, 1.4, 1.8, 2.0, body, { surface: 'metal' });
    this.box(cx, 2.75, cz + 5.3, 0.1, 1.3, 0.6, body, { collider: false });
    this.box(cx, 2.0, cz + 4.9, 1.5, 0.06, 0.45, body, { collider: false });
    // skids
    for (const s of [-1, 1]) {
      this.box(cx + s * 0.95, 0.28, cz, 0.12, 0.12, 3.4, 'metalDark', { collider: false });
      for (const z of [-1, 1]) {
        this.box(cx + s * 0.8, 0.62, cz + z * 1.1, 0.4, 0.08, 0.08, 'metalDark', { collider: false, rot: { z: s * 0.5 } });
      }
    }
    // rotor mast + blades (animated)
    this.cylinder(cx, 2.75, cz, 0.12, 0.9, 'metalDark', { collider: false, segments: 8 });
    const rotor = new THREE.Group();
    rotor.position.set(cx, 3.25, cz);
    const bladeMat = new THREE.MeshStandardMaterial({ color: 0x1c1e22, roughness: 0.6, metalness: 0.4 });
    for (let i = 0; i < 4; i++) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.05, 5.6), bladeMat);
      blade.rotation.y = (i / 4) * Math.PI * 2;
      blade.castShadow = true;
      rotor.add(blade);
    }
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.18, 8), bladeMat);
    rotor.add(hub);
    this.group.add(rotor);
    // tail rotor
    const tailRotor = new THREE.Group();
    tailRotor.position.set(cx + 0.12, 2.75, cz + 5.3);
    for (let i = 0; i < 2; i++) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.1, 0.12), bladeMat);
      b.rotation.x = (i / 2) * Math.PI;
      tailRotor.add(b);
    }
    this.group.add(tailRotor);
    let lastT = 0;
    this.animated.push((t) => {
      const dt = Math.min(0.1, Math.max(0, t - lastT));
      lastT = t;
      rotor.rotation.y += 2.2 * dt;
      tailRotor.rotation.x += 9 * dt;
    });
    this.physics.addCentered(cx, 1.4, cz, 2.2, 2.4, 4.4, 'world', 'metal');
  }

  /** Elevated water tower. */
  waterTower(cx, cz) {
    for (const dx of [-1, 1]) {
      for (const dz of [-1, 1]) {
        this.block(cx + dx * 1.5, cz + dz * 1.5, 0.25, 0.25, 0, 6, 'metalDark', { surface: 'metal' });
      }
    }
    // cross braces
    for (const dz of [-1, 1]) {
      this.box(cx, 3, cz + dz * 1.5, 3.2, 0.12, 0.12, 'metalDark', { rot: { z: 0.5 }, collider: false });
      this.box(cx, 3, cz + dz * 1.5, 3.2, 0.12, 0.12, 'metalDark', { rot: { z: -0.5 }, collider: false });
    }
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 3, 14), this.mat('rustMetal'));
    tank.position.set(cx, 7.5, cz);
    tank.castShadow = true;
    this.group.add(tank);
    const top = new THREE.Mesh(new THREE.ConeGeometry(2.3, 1.2, 14), this.mat('rustMetal'));
    top.position.set(cx, 9.6, cz);
    this.group.add(top);
    // down pipe + ladder
    this.cylinder(cx + 1.8, 3, cz, 0.08, 6, 'metalDark', { collider: false, segments: 6 });
    for (let y = 0.5; y < 6; y += 0.4) {
      this.box(cx - 1.5, y, cz + 1.7, 0.5, 0.05, 0.05, 'metalDark', { collider: false });
    }
    this.physics.addCentered(cx, 7.5, cz, 4.4, 3, 4.4, 'world', 'metal');
  }

  /** Paper target on a frame, facing +x. */
  targetFrame(cx, cz) {
    for (const s of [-1, 1]) {
      this.box(cx, 0.9, cz + s * 0.55, 0.08, 1.8, 0.08, 'woodPlanks', { collider: false });
    }
    this.box(cx, 1.75, cz, 0.08, 0.08, 1.2, 'woodPlanks', { collider: false });
    const mat = new THREE.MeshStandardMaterial({
      map: this.tex.get('target', 1, 1), roughness: 0.9, side: THREE.DoubleSide,
    });
    const sheet = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 1.1), mat);
    sheet.position.set(cx + 0.05, 1.25, cz);
    sheet.rotation.y = Math.PI / 2;
    this.group.add(sheet);
    this.physics.addCentered(cx, 0.9, cz, 0.15, 1.8, 1.2, 'world', 'wood');
  }

  /** Satellite dish on a roof. */
  dish(cx, cy, cz) {
    this.cylinder(cx, cy + 0.5, cz, 0.06, 1.0, 'metalDark', { collider: false, segments: 6 });
    const dishGeo = new THREE.SphereGeometry(0.75, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.35);
    const dish = new THREE.Mesh(dishGeo, this.mat('paintWhite'));
    dish.position.set(cx, cy + 1.15, cz);
    dish.rotation.x = -0.9;
    dish.rotation.z = 0.4;
    this.group.add(dish);
    this.box(cx, cy + 1.3, cz + 0.35, 0.05, 0.05, 0.7, 'metalDark', { collider: false, rot: { x: 0.5 } });
  }

  /** Small olive ammo crate. */
  ammoCrate(cx, cz, y0 = 0) {
    this.box(cx, y0 + 0.16, cz, 0.55, 0.32, 0.38, 'ammoBox', { collider: false, surface: 'metal' });
    this.box(cx, y0 + 0.33, cz, 0.57, 0.03, 0.4, 'metalDark', { collider: false });
    this.box(cx, y0 + 0.17, cz + 0.2, 0.3, 0.08, 0.02, 'hazard', { collider: false });
  }

  /**
   * Flat transparent ground decal (no collider, never blocks movement or
   * shots). Decals are merged per texture at finalize — one draw call per
   * decal texture for the whole map.
   */
  groundDecal(cx, cz, w, d, texName, { rotY = 0, opacity = 0.85, y = 0.02, rx = 1, ry = 1 } = {}) {
    const geo = new THREE.PlaneGeometry(w, d);
    geo.rotateX(-Math.PI / 2);
    if (rotY) geo.rotateY(rotY);
    geo.translate(cx, y, cz);
    if (rx !== 1 || ry !== 1) {
      const uv = geo.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * rx, uv.getY(i) * ry);
    }
    const key = `${texName}:${opacity}`;
    if (!this.decalBuckets) this.decalBuckets = new Map();
    if (!this.decalBuckets.has(key)) {
      const mat = new THREE.MeshStandardMaterial({
        map: this.tex.get(texName, 1, 1), transparent: true, opacity,
        depthWrite: false, roughness: 1, metalness: 0,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      });
      this.decalBuckets.set(key, { mat, geos: [] });
    }
    this.decalBuckets.get(key).geos.push(geo);
  }

  /**
   * External ventilation unit on a wall face.
   * face: 'n' (-z), 's' (+z), 'e' (+x), 'w' (-x). Decorative — no collider.
   */
  wallVent(cx, cy, cz, face, w = 0.9, h = 0.6) {
    const off = { n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0] }[face];
    const d = 0.18;
    const along = face === 'e' || face === 'w';
    this.box(cx + off[0] * d * 0.5, cy, cz + off[1] * d * 0.5,
      along ? d : w, h, along ? w : d, 'metalDark', { collider: false });
    // grille on the outward face
    this.box(cx + off[0] * (d + 0.012), cy, cz + off[1] * (d + 0.012),
      along ? 0.024 : w * 0.82, h * 0.78, along ? w * 0.82 : 0.024, 'ventGrille', { collider: false });
    // drip stain below the unit
    this.groundDecal(cx + off[0] * 0.4, cz + off[1] * 0.4, 0.5, 0.5, 'dirtPatch', { opacity: 0.5, y: 0.021 });
  }

  /**
   * Horizontal industrial pipe run (axis-aligned) with support brackets.
   * Decorative — hugs walls, no collider.
   */
  pipeRun(x0, z0, x1, z1, y, r = 0.06, matName = 'rustMetal') {
    const dx = x1 - x0, dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    if (len < 0.05) return;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    if (Math.abs(dx) > Math.abs(dz)) {
      this.cylinder(cx, y, cz, r, len, matName, { rot: { z: Math.PI / 2 }, collider: false, segments: 8 });
      for (let t = 0.15; t < 1; t += 0.3) {
        this.box(x0 + dx * t, y - r - 0.03, z0 + dz * t, 0.05, 0.06, 0.12, 'metalDark', { collider: false });
      }
    } else {
      this.cylinder(cx, y, cz, r, len, matName, { rot: { x: Math.PI / 2 }, collider: false, segments: 8 });
      for (let t = 0.15; t < 1; t += 0.3) {
        this.box(x0 + dx * t, y - r - 0.03, z0 + dz * t, 0.12, 0.06, 0.05, 'metalDark', { collider: false });
      }
    }
  }

  /** Vertical electrical conduit with junction boxes. Decorative. */
  conduit(x, z, y0, y1, jut = 0.06) {
    this.cylinder(x, (y0 + y1) / 2, z, 0.025, y1 - y0, 'metalDark', { collider: false, segments: 6 });
    this.box(x, y0 + 0.4, z + jut, 0.14, 0.2, 0.08, 'metalDark', { collider: false }); // junction box
    this.box(x, y1 - 0.3, z + jut, 0.1, 0.14, 0.06, 'metalDark', { collider: false });
  }

  finalize() {
    for (const [mat, geos] of this.buckets) {
      if (geos.length === 0) continue;
      const merged = mergeGeometries(geos, false);
      for (const g of geos) g.dispose();
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }
    this.buckets.clear();
    // merged ground decals: one draw call per decal texture
    if (this.decalBuckets) {
      for (const { mat, geos } of this.decalBuckets.values()) {
        const merged = mergeGeometries(geos, false);
        for (const g of geos) g.dispose();
        if (!merged) continue;
        const mesh = new THREE.Mesh(merged, mat);
        mesh.receiveShadow = true;
        mesh.renderOrder = 1;
        this.group.add(mesh);
      }
      this.decalBuckets.clear();
    }
  }
}

// ---------------------------------------------------------------------------

export function buildMap(scene, physics, textures, quality = 'high') {
  const b = new MapBuilder(scene, physics, textures);
  const rng = b.rng;

  // --- ground ---------------------------------------------------------------
  const groundGeo = new THREE.PlaneGeometry(144, 144);
  const groundTex = textures.get('asphalt', 32, 32);
  const groundMaterial = new THREE.MeshStandardMaterial({ map: groundTex, roughness: 0.96, metalness: 0.02 });
  const ground = new THREE.Mesh(groundGeo, groundMaterial);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  b.group.add(ground);

  // concrete pads under key structures
  const pad = (cx, cz, sx, sz) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(sx, sz), new THREE.MeshStandardMaterial({ map: textures.get('concrete', sx / 2.6, sz / 2.6), roughness: 0.92 }));
    m.rotation.x = -Math.PI / 2;
    m.position.set(cx, 0.012, cz);
    m.receiveShadow = true;
    b.group.add(m);
  };
  pad(4, -6, 20, 15);     // HQ
  pad(-19, 8, 13, 11);    // platform
  pad(20, -18, 16, 14);   // container yard

  // --- perimeter walls ------------------------------------------------------
  const B = 64; // inner bound (expanded from 48 — inner districts unchanged)
  const WH = 5.5;
  b.wallX(-B - 1, B + 1, -B - 0.5, 0, WH, 1, 'concreteDark');
  b.wallX(-B - 1, B + 1, B + 0.5, 0, WH, 1, 'concreteDark');
  b.wallZ(-B - 1, B + 1, -B - 0.5, 0, WH, 1, 'concreteDark');
  b.wallZ(-B - 1, B + 1, B + 0.5, 0, WH, 1, 'concreteDark');
  // buttresses + cap
  for (let i = -60; i <= 60; i += 8) {
    b.block(i, -B + 0.35, 1.0, 0.7, 0, WH, 'concreteDark');
    b.block(i, B - 0.35, 1.0, 0.7, 0, WH, 'concreteDark');
    b.block(-B + 0.35, i, 0.7, 1.0, 0, WH, 'concreteDark');
    b.block(B - 0.35, i, 0.7, 1.0, 0, WH, 'concreteDark');
  }
  b.block(0, -B - 0.5, B * 2 + 2, 1.3, WH, WH + 0.18, 'concrete', { collider: false });
  b.block(0, B + 0.5, B * 2 + 2, 1.3, WH, WH + 0.18, 'concrete', { collider: false });
  b.block(-B - 0.5, 0, 1.3, B * 2 + 2, WH, WH + 0.18, 'concrete', { collider: false });
  b.block(B + 0.5, 0, 1.3, B * 2 + 2, WH, WH + 0.18, 'concrete', { collider: false });
  // south gate (closed) — visual landmark behind player spawn
  b.block(0, B - 0.1, 6.0, 0.3, 0, 4.2, 'metalDark', { surface: 'metal' });
  for (let i = -2; i <= 2; i++) b.block(i * 1.2, B - 0.28, 0.12, 0.12, 0, 4.2, 'metal', { collider: false });
  b.block(0, B - 0.1, 6.6, 0.5, 4.2, 4.5, 'hazard', { collider: false });

  // --- HQ building ----------------------------------------------------------
  // footprint x: -5..13, z: -12.5..0.5 ; floor h 3.4, roof 6.8
  const HX0 = -5, HX1 = 13, HZ0 = -12.5, HZ1 = 0.5;
  const F1 = 3.4, ROOF = 6.8, T = 0.4;
  const hcx = (HX0 + HX1) / 2, hcz = (HZ0 + HZ1) / 2;

  // south wall (z = HZ1): main door + windows (some lit)
  b.wallX(HX0, HX1, HZ1, 0, ROOF, T, 'concrete', [
    { at: 2, width: 2.4, bottom: 0, top: 2.6, door: true },
    { at: -2.5, width: 1.8, bottom: 1.1, top: 2.5, lit: true },
    { at: 7, width: 1.8, bottom: 1.1, top: 2.5 },
    { at: 11, width: 1.8, bottom: 1.1, top: 2.5, lit: true },
    { at: -2.5, width: 1.8, bottom: 4.3, top: 5.7, lit: true },
    { at: 2, width: 1.8, bottom: 4.3, top: 5.7 },
    { at: 7, width: 1.8, bottom: 4.3, top: 5.7, lit: true },
    { at: 11, width: 1.8, bottom: 4.3, top: 5.7 },
  ], { thresholdSide: 1, frames: true });
  // north wall (z = HZ0)
  b.wallX(HX0, HX1, HZ0, 0, ROOF, T, 'concrete', [
    { at: 8, width: 2.4, bottom: 0, top: 2.6, door: true },
    { at: 0, width: 1.8, bottom: 1.1, top: 2.5 },
    { at: 4.5, width: 1.8, bottom: 1.1, top: 2.5, lit: true },
    { at: 0, width: 1.8, bottom: 4.3, top: 5.7, lit: true },
    { at: 4.5, width: 1.8, bottom: 4.3, top: 5.7 },
    { at: 9.5, width: 1.8, bottom: 4.3, top: 5.7, lit: true },
  ], { thresholdSide: -1, frames: true });
  // west wall (x = HX0)
  b.wallZ(HZ0, HZ1, HX0, 0, ROOF, T, 'concrete', [
    { at: -9, width: 1.8, bottom: 1.1, top: 2.5, lit: true },
    { at: -4, width: 1.8, bottom: 1.1, top: 2.5 },
    { at: -9, width: 1.8, bottom: 4.3, top: 5.7 },
    { at: -4, width: 1.8, bottom: 4.3, top: 5.7, lit: true },
  ], { thresholdSide: -1, frames: true });
  // east wall (x = HX1)
  b.wallZ(HZ0, HZ1, HX1, 0, ROOF, T, 'concrete', [
    { at: -9, width: 1.8, bottom: 1.1, top: 2.5 },
    { at: -4, width: 1.8, bottom: 1.1, top: 2.5, lit: true },
    { at: -9, width: 1.8, bottom: 4.3, top: 5.7, lit: true },
    { at: -4, width: 1.8, bottom: 4.3, top: 5.7 },
  ], { thresholdSide: 1, frames: true });

  // upper floor slab with stairwell opening (opening x -4.6..-2.4, z -11.2..-7.0)
  const slabY0 = F1 - 0.3, slabY1 = F1;
  b.block((HX0 + -4.6) / 2, hcz, (-4.6 - HX0), HZ1 - HZ0, slabY0, slabY1, 'concrete');               // west of opening
  b.block((-2.4 + HX1) / 2, hcz, (HX1 - -2.4), HZ1 - HZ0, slabY0, slabY1, 'concrete');               // east of opening
  b.block(-3.5, (HZ0 + -11.2) / 2, 2.2, (-11.2 - HZ0), slabY0, slabY1, 'concrete');                  // north of opening
  b.block(-3.5, (-7.0 + HZ1) / 2, 2.2, (HZ1 - -7.0), slabY0, slabY1, 'concrete');                    // south of opening
  // roof slab
  b.block(hcx, hcz, HX1 - HX0 + 0.6, HZ1 - HZ0 + 0.6, ROOF - 0.3, ROOF, 'roof');
  // parapet with gap on east side for external stairs (z -5.6..-4.2)
  const PH = 0.95;
  b.wallX(HX0 - 0.3, HX1 + 0.3, HZ1 + 0.3, ROOF, ROOF + PH, 0.3, 'concrete');
  b.wallX(HX0 - 0.3, HX1 + 0.3, HZ0 - 0.3, ROOF, ROOF + PH, 0.3, 'concrete');
  b.wallZ(HZ0 - 0.3, HZ1 + 0.3, HX0 - 0.3, ROOF, ROOF + PH, 0.3, 'concrete');
  b.wallZ(HZ0 - 0.3, -5.6, HX1 + 0.3, ROOF, ROOF + PH, 0.3, 'concrete');
  b.wallZ(-4.2, HZ1 + 0.3, HX1 + 0.3, ROOF, ROOF + PH, 0.3, 'concrete');

  // interior walls, ground floor
  b.wallX(HX0, HX1, -6, 0, F1 - 0.3, 0.25, 'concreteDark', [
    { at: 0, width: 2.0, bottom: 0, top: 2.4, door: true },
    { at: 9, width: 2.0, bottom: 0, top: 2.4, door: true },
  ]);
  b.wallZ(-12.5, -6, 4, 0, F1 - 0.3, 0.25, 'concreteDark', [
    { at: -9, width: 2.0, bottom: 0, top: 2.4, door: true },
  ]);
  // interior walls, upper floor
  b.wallX(HX0, HX1, -6, F1, ROOF - 0.3, 0.25, 'concreteDark', [
    { at: 1, width: 2.0, bottom: F1, top: F1 + 2.4, door: true },
    { at: 9.5, width: 2.0, bottom: F1, top: F1 + 2.4, door: true },
  ]);
  b.wallZ(-12.5, -6, 5.5, F1, ROOF - 0.3, 0.25, 'concreteDark', [
    { at: -9.5, width: 2.0, bottom: F1, top: F1 + 2.4, door: true },
  ]);

  // internal staircase ground -> upper (along west wall, ascending +z)
  b.stairs({ x: -3.5, z: -10.9, width: 1.8, steps: 12, rise: F1 / 12, run: 0.3, dir: '+z', mat: 'concrete', solid: true, rails: true });
  // external staircase ground -> roof (east side, ascending -z)
  b.stairs({ x: HX1 + 1.5, z: 2.2, width: 1.6, steps: 20, rise: ROOF / 20, run: 0.32, dir: '-z', mat: 'metal', solid: false, rails: true });
  // roof landing connecting external stairs through the parapet gap
  b.block(HX1 + 0.9, -4.9, 2.2, 1.6, ROOF - 0.12, ROOF, 'metal', { surface: 'metal' });

  // interior props: lockers, table, crates
  for (let i = 0; i < 4; i++) b.block(-4.2 + i * 0.7, -12.0, 0.65, 0.6, 0, 2.0, 'metalDark', { surface: 'metal' });
  b.block(10.5, -11.5, 2.0, 1.0, 0, 0.9, 'crate', { surface: 'wood' }); // table
  b.crate(11.5, -2.0, 1.2);
  b.crate(10.2, -2.2, 0.8);
  b.crate(11.0, -2.1, 0.8, 1.2);
  b.crate(-3.5, -1.5, 1.2);
  b.crate(6.5, -10.5, 1.2);
  b.crate(6.5, -10.5, 0.8, 1.2);
  // upper floor props
  b.crate(11.0, -10.5, 1.2, F1);
  b.block(0, -11.8, 2.4, 0.8, F1, F1 + 0.9, 'crate', { surface: 'wood' });
  b.sandbagWall(8.5, -1.2, true, 2.4);
  // roof props
  b.crate(0, -10.5, 1.2, ROOF);
  b.crate(1.3, -10.5, 1.2, ROOF);
  b.crate(0.6, -10.5, 0.8, ROOF + 1.2);
  b.sandbagNest(9.5, -10.5, true);
  b.jerseyBarrier(-2.5, -1.5, true, { hazard: true });
  // antenna mast + beacon
  b.cylinder(11.5, ROOF + 2.5, -11.0, 0.06, 5.0, 'metalDark', { collider: false, segments: 6 });
  b.box(11.5, ROOF + 4.2, -11.0, 1.6, 0.05, 0.05, 'metalDark', { collider: false });
  b.box(11.5, ROOF + 3.4, -11.0, 1.0, 0.05, 0.05, 'metalDark', { collider: false });
  const beaconMat = new THREE.MeshStandardMaterial({ color: 0x330000, emissive: 0xff2200, emissiveIntensity: 3 });
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 6), beaconMat);
  beacon.position.set(11.5, ROOF + 5.05, -11.0);
  b.group.add(beacon);
  b.animated.push((t) => { beaconMat.emissiveIntensity = 1.5 + Math.sin(t * 3.2) * 1.5; });

  // warm interior lights
  const il1 = new THREE.PointLight(0xffb877, 14, 14, 2);
  il1.position.set(2, 2.7, -3);
  b.group.add(il1);
  const il2 = new THREE.PointLight(0xffb877, 12, 13, 2);
  il2.position.set(8, F1 + 2.6, -9);
  b.group.add(il2);

  // --- HQ facade detailing ----------------------------------------------------
  // downpipes at the corners
  b.downpipe(HX0 - 0.25, HZ1 + 0.25, 0, ROOF);
  b.downpipe(HX1 + 0.25, HZ1 + 0.25, 0, ROOF);
  b.downpipe(HX0 - 0.25, HZ0 - 0.25, 0, ROOF);
  b.downpipe(HX1 + 0.25, HZ0 - 0.25, 0, ROOF);
  // signage
  b.wallSign(2, 3.4, HZ1 + 0.21, 0, 2.6, 0.7, 'HQ|COMMAND POST|#1d2126|#e8b41c');
  b.wallSign(HX1 + 0.21, 3.2, -6, Math.PI / 2, 2.2, 0.6, 'BLOCK C|AUTHORIZED ONLY|#1d2126|#c9b45a');
  b.wallSign(-3.6, 1.9, HZ1 + 0.21, 0, 1.0, 0.5, 'SECURITY|CHECKPOINT|#8a2e22|#e8e0d0');
  // roof HVAC + vents + cable tray
  b.hvacUnit(6.5, -9.5, ROOF, true);
  b.hvacUnit(-2.5, -3.5, ROOF, false);
  b.cylinder(9.5, ROOF + 0.9, -2.5, 0.16, 1.8, 'rustMetal', { collider: false, segments: 8 });
  b.cylinder(9.5, ROOF + 1.85, -2.5, 0.22, 0.15, 'metalDark', { collider: false, segments: 8 });
  for (let i = 0; i < 5; i++) {
    b.box(HX0 + 1.5 + i * 2.2, ROOF + 0.12, HZ0 + 0.8, 1.8, 0.08, 0.3, 'metalDark', { collider: false });
  }
  // interior ceiling lights + tiled ground-floor pad
  b.ceilingLight(2, -3, F1 - 0.32, 1.6, 0.35);
  b.ceilingLight(8, -9, F1 - 0.32, 1.6, 0.35);
  b.ceilingLight(2, -9, ROOF - 0.32, 1.6, 0.35);
  b.ceilingLight(9, -3, ROOF - 0.32, 1.6, 0.35);
  {
    const floorMat = new THREE.MeshStandardMaterial({
      map: textures.get('floorTile', 8, 6), roughness: 0.55, metalness: 0.05,
    });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(HX1 - HX0 - 0.8, HZ1 - HZ0 - 0.8), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set((HX0 + HX1) / 2, 0.025, (HZ0 + HZ1) / 2);
    floor.receiveShadow = true;
    b.group.add(floor);
  }
  // exterior wall lamp above the main door
  {
    const lampMat = new THREE.MeshStandardMaterial({ color: 0x222428, emissive: 0xffd9a0, emissiveIntensity: 2.2 });
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.12, 0.18), lampMat);
    lamp.position.set(2, 3.0, HZ1 + 0.3);
    b.group.add(lamp);
    if (quality !== 'low') {
      const pl = new THREE.PointLight(0xffd9a0, 8, 10, 2);
      pl.position.set(2, 2.9, HZ1 + 0.6);
      b.group.add(pl);
    }
  }

  // --- container yard (NE) ---------------------------------------------------
  b.container(17, -22, true, 'Red');
  b.container(17, -22, true, 'Green', 2.6); // stacked
  b.container(17, -18.2, true, 'Blue');
  b.container(24.5, -20.5, false, 'Blue');
  b.container(24.5, -13.5, false, 'Red');
  // stairs up to the blue container roof (2.6m)
  b.stairs({ x: 22.6, z: -18.2, width: 1.4, steps: 8, rise: 2.6 / 8, run: 0.3, dir: '-x', mat: 'metal', solid: false, rails: true });
  b.jerseyBarrier(13.5, -15.5, false, { hazard: true });
  b.crate(13.0, -25.5, 1.2);
  b.crate(14.3, -25.5, 1.2);
  b.crate(13.6, -25.5, 0.8, 1.2);
  b.crate(27.5, -25.0, 1.2);

  // --- raised gun platform (W) ------------------------------------------------
  b.block(-19, 8, 12, 10, 0, 2.6, 'concreteDark');
  b.block(-19, 8, 12.4, 10.4, 2.6, 2.72, 'concrete', { collider: false }); // cap
  b.stairs({ x: -10.4, z: 8, width: 3.0, steps: 9, rise: 2.6 / 9, run: 0.32, dir: '-x', mat: 'concrete', solid: true, rails: true });
  b.jerseyBarrier(-24.5, 4.5, false, { hazard: true });
  b.jerseyBarrier(-24.5, 11.5, false);
  b.jerseyBarrier(-19, 3.6, true, { hazard: true });
  b.sandbagNest(-15.5, 11.0, false);
  b.crate(-22.5, 11.5, 1.2, 2.72);
  b.crate(-21.2, 11.5, 1.2, 2.72);
  b.crate(-21.8, 11.5, 0.8, 3.92);
  // mounted floodlight
  b.cylinder(-14.2, 4.2, 4.2, 0.07, 3.0, 'metalDark', { collider: false, segments: 6 });
  const floodMat = new THREE.MeshStandardMaterial({ color: 0x222428, emissive: 0xffe0b0, emissiveIntensity: 2.6 });
  const flood = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.35, 0.25), floodMat);
  flood.position.set(-14.2, 5.8, 4.2);
  flood.rotation.x = 0.5;
  b.group.add(flood);

  // --- watchtower (NW) ---------------------------------------------------------
  b.watchtower(-25, -25);

  // --- south spawn area ---------------------------------------------------------
  b.jerseyBarrier(-4, 18, true, { hazard: true });
  b.jerseyBarrier(0, 18, true);
  b.jerseyBarrier(4, 18, true, { hazard: true });
  b.sandbagNest(-9, 21, true);
  b.crate(8.5, 21.5, 1.2);
  b.crate(9.8, 21.5, 1.2);
  b.crate(9.1, 21.5, 0.8, 1.2);
  b.crate(-13, 24, 1.2);
  // guard booth (SE)
  b.block(12, 24, 3.2, 3.2, 0, 2.9, 'concreteDark');
  b.block(12, 24, 3.6, 3.6, 2.9, 3.1, 'concrete', { collider: false });
  b.box(12, 1.6, 22.35, 1.0, 1.2, 0.06, 'windowLit', { collider: false, merge: false });
  b.block(12, 22.3, 1.2, 0.2, 0, 2.2, 'blackMetal', { collider: false }); // door recess visual

  // --- mid-map cover -------------------------------------------------------------
  b.jerseyBarrier(-9, -1, true);
  b.jerseyBarrier(17, 5, false, { hazard: true });
  b.jerseyBarrier(-15, -15, true);
  b.jerseyBarrier(0, -18, true, { hazard: true });
  b.jerseyBarrier(26, 8, true);
  b.jerseyBarrier(-27, -6, false);
  b.jerseyBarrier(8, 12, false);
  b.jerseyBarrier(-2, 8, true);
  b.sandbagNest(20, 2, false);
  b.sandbagNest(-24, 20, true);
  b.crate(16, 1.5, 1.2);
  b.crate(17.3, 1.5, 1.2);
  b.crate(16.6, 1.5, 0.8, 1.2);
  b.crate(-12, -4, 1.2);
  b.crate(-12, -5.3, 1.2);
  b.crate(-12, -4.6, 0.8, 1.2);
  b.crate(6, 14, 1.2);
  b.crate(7.2, 14, 0.8);
  b.crate(-27, 16, 1.2);
  b.crate(-25.8, 16, 1.2);
  b.crate(22, 24, 1.2);
  b.crate(23.2, 24, 1.2);
  b.crate(22.6, 24, 0.8, 1.2);
  b.crate(-8, -22, 1.2);
  b.crate(28, -8, 1.2);
  b.crate(28, -6.8, 1.2);

  // --- truck (SE) ------------------------------------------------------------------
  b.truck(22, 15);

  // --- lamp posts ---------------------------------------------------------------------
  b.lampPost(-14, 14, { light: true });
  b.lampPost(20, 6, { light: true });
  b.lampPost(-14, -17, { light: true, flicker: true });
  b.lampPost(6, 22, {});
  b.lampPost(-27, -2, {});
  b.lampPost(27, 20, {});

  // --- explosive barrels -----------------------------------------------------------------
  b.barrel(19.5, -15.5);
  b.barrel(21.0, -24.5);
  b.barrel(26.5, -17.0);
  b.barrel(-11.5, 4.5);
  b.barrel(-24.5, 15.0);
  b.barrel(8.5, 9.5);
  b.barrel(-6.5, -16.5);
  b.barrel(27.5, -3.5);

  // ===========================================================================
  // EXPANSION DISTRICTS (outer ring 32..48 — original compound untouched)
  // ===========================================================================

  // --- EAST: warehouse district -------------------------------------------------
  pad(40.5, -1, 12, 17);   // warehouse
  pad(34, -0.5, 3, 12);    // loading dock
  {
    const WX0 = 35, WX1 = 46, WZ0 = -9, WZ1 = 7, WH2 = 6.5, WT = 0.4;
    const wcx = (WX0 + WX1) / 2, wcz = (WZ0 + WZ1) / 2;
    // west facade (faces the compound): 2 roll-up doors + personnel door + high windows
    b.wallZ(WZ0, WZ1, WX0, 0, WH2, WT, 'concrete', [
      { at: -4, width: 3.4, bottom: 0, top: 4.2, door: true },
      { at: 3, width: 3.4, bottom: 0, top: 4.2, door: true },
      { at: -7, width: 1.2, bottom: 0, top: 2.4, door: true },
      { at: -1, width: 1.6, bottom: 4.6, top: 5.8 },
      { at: 5.5, width: 1.6, bottom: 4.6, top: 5.8, lit: true },
    ], { thresholdSide: -1, frames: true });
    b.wallZ(WZ0, WZ1, WX1, 0, WH2, WT, 'concrete', [
      { at: -5, width: 1.6, bottom: 4.6, top: 5.8 },
      { at: 0, width: 1.6, bottom: 4.6, top: 5.8 },
      { at: 5, width: 1.6, bottom: 4.6, top: 5.8, lit: true },
    ], { thresholdSide: 1, frames: true });
    b.wallX(WX0, WX1, WZ0, 0, WH2, WT, 'concrete', [
      { at: 38, width: 1.6, bottom: 4.6, top: 5.8 },
      { at: 43, width: 1.6, bottom: 4.6, top: 5.8 },
    ], { thresholdSide: -1, frames: true });
    b.wallX(WX0, WX1, WZ1, 0, WH2, WT, 'concrete', [
      { at: 38, width: 1.6, bottom: 4.6, top: 5.8, lit: true },
      { at: 43, width: 1.6, bottom: 4.6, top: 5.8 },
    ], { thresholdSide: 1, frames: true });
    // roof + parapet
    b.block(wcx, wcz, WX1 - WX0 + 0.6, WZ1 - WZ0 + 0.6, WH2, WH2 + 0.3, 'roof');
    b.wallX(WX0 - 0.3, WX1 + 0.3, WZ1 + 0.3, WH2 + 0.3, WH2 + 1.0, 0.3, 'concrete');
    b.wallX(WX0 - 0.3, WX1 + 0.3, WZ0 - 0.3, WH2 + 0.3, WH2 + 1.0, 0.3, 'concrete');
    b.wallZ(WZ0 - 0.3, WZ1 + 0.3, WX0 - 0.3, WH2 + 0.3, WH2 + 1.0, 0.3, 'concrete');
    b.wallZ(WZ0 - 0.3, WZ1 + 0.3, WX1 + 0.3, WH2 + 0.3, WH2 + 1.0, 0.3, 'concrete');
    // roll-up door meshes: north door open (rolled up), south door closed
    b.box(WX0, 4.0, -4, 0.12, 0.5, 3.4, 'metal', { collider: false });               // rolled-up door
    b.box(WX0, 2.1, 3, 0.12, 4.2, 3.4, 'metal', { collider: false });                // closed door
    b.physics.addCentered(WX0, 2.1, 3, 0.3, 4.2, 3.4, 'world', 'metal');             // closed door collider
    for (let i = 0; i < 6; i++) {
      b.box(WX0 - 0.08, 0.5 + i * 0.65, 3, 0.04, 0.08, 3.3, 'metalDark', { collider: false }); // door ribs
    }
    // interior: tiled floor, shelving rows, catwalk + stairs
    {
      const floorMat = new THREE.MeshStandardMaterial({
        map: textures.get('floorTile', 5, 8), roughness: 0.55, metalness: 0.05,
      });
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(WX1 - WX0 - 0.8, WZ1 - WZ0 - 0.8), floorMat);
      floor.rotation.x = -Math.PI / 2;
      floor.position.set(wcx, 0.025, wcz);
      floor.receiveShadow = true;
      b.group.add(floor);
    }
    b.shelvingUnit(37.5, -3, 8, false);
    b.shelvingUnit(40, -3, 8, false);
    b.shelvingUnit(42.5, -3, 8, false);
    b.block(44.9, -1.9, 1.4, 12.2, 3.5, 3.62, 'diamondPlate', { surface: 'metal' }); // catwalk
    b.block(44.25, -1.9, 0.08, 12.2, 3.62, 4.6, 'metalDark');                        // catwalk rail
    b.block(44.9, -7.95, 1.4, 0.08, 3.62, 4.6, 'metalDark');                         // end rail
    b.stairs({ x: 41.5, z: 3.5, width: 1.2, steps: 12, rise: 3.62 / 12, run: 0.28, dir: '+x', mat: 'metal', solid: false, rails: true });
    b.crate(36.5, 5.5, 1.2);
    b.crate(37.8, 5.5, 1.2);
    b.crate(37.1, 5.5, 0.8, 1.2);
    b.pallet(39, 5.8);
    b.pallet(39, 4.6);
    b.ceilingLight(38, -4, WH2 - 0.06, 2.0, 0.4);
    b.ceilingLight(43, 2, WH2 - 0.06, 2.0, 0.4);
    if (quality === 'high') {
      const wl = new THREE.PointLight(0xffd9a0, 16, 18, 2);
      wl.position.set(40.5, 5.6, -1);
      b.group.add(wl);
    }
    // roof equipment
    b.hvacUnit(38, -5, WH2 + 0.3, true);
    b.hvacUnit(43, 3, WH2 + 0.3, false);
    b.cylinder(36.5, WH2 + 1.2, 5, 0.14, 1.8, 'rustMetal', { collider: false, segments: 8 });
    for (const sx of [38.5, 42.5]) {
      b.box(sx, WH2 + 0.36, -1, 1.4, 0.08, 3.0, 'windowLit', { collider: false });   // skylights
    }
    // signage
    b.wallSign(WX0 - 0.21, 5.3, -1, -Math.PI / 2, 3.0, 0.8, 'WAREHOUSE 7|LOGISTICS|#1d2126|#e8b41c');
    b.wallSign(WX0 - 0.21, 4.7, -4, -Math.PI / 2, 1.8, 0.45, 'LOADING|DOCK 3|#2a2c30|#c9b45a');
    b.downpipe(WX0 - 0.25, WZ1 + 0.25, 0, WH2);
    b.downpipe(WX1 + 0.25, WZ0 - 0.25, 0, WH2);
  }
  // loading dock + truck
  b.block(34, -0.5, 2, 11, 0, 1.1, 'concreteDark');
  b.block(34, -0.5, 2.1, 11.1, 1.1, 1.16, 'diamondPlate', { collider: false });
  b.stairs({ x: 34, z: 6.2, width: 1.6, steps: 4, rise: 1.1 / 4, run: 0.3, dir: '-z', mat: 'concrete', solid: true, rails: true });
  b.stairs({ x: 34, z: -7.2, width: 1.6, steps: 4, rise: 1.1 / 4, run: 0.3, dir: '+z', mat: 'concrete', solid: true, rails: true });
  for (const dz of [-4, 0, 4]) {
    b.box(32.95, 0.7, dz, 0.15, 0.3, 0.5, 'rubber', { collider: false });            // dock bumpers
  }
  b.truck(30.2, -1);
  // outdoor storage
  b.container(40, 12, true, 'Green');
  b.container(44, 15, false, 'Blue');
  b.dumpster(34, 9, true, 'dumpsterGreen');
  b.pallet(37, 10);
  b.pallet(38.2, 10);
  b.cone(33, 12);
  b.cone(35, 13);
  b.tireStack(46, 10, 2);
  b.lampPost(34, 16, { light: quality === 'high' });
  b.lampPost(44, -14, {});
  b.barrel(31, 8);
  b.barrel(45, 8);

  // --- WEST: barracks + motor pool ------------------------------------------------
  pad(-41.5, -2, 10, 13);  // barracks
  pad(-41, 15, 11, 11);    // motor pool
  {
    const RX0 = -46, RX1 = -37, RZ0 = -8, RZ1 = 4, RH = 3.6, RT = 0.35;
    const rcx = (RX0 + RX1) / 2, rcz = (RZ0 + RZ1) / 2;
    b.wallZ(RZ0, RZ1, RX1, 0, RH, RT, 'brick', [
      { at: -4, width: 1.4, bottom: 0, top: 2.4, door: true },
      { at: -6, width: 1.4, bottom: 1.1, top: 2.3, lit: true },
      { at: 1, width: 1.4, bottom: 1.1, top: 2.3 },
    ], { thresholdSide: 1, frames: true });
    b.wallZ(RZ0, RZ1, RX0, 0, RH, RT, 'brick', [
      { at: -5, width: 1.4, bottom: 1.1, top: 2.3 },
      { at: 0, width: 1.4, bottom: 1.1, top: 2.3, lit: true },
    ], { thresholdSide: -1, frames: true });
    b.wallX(RX0, RX1, RZ0, 0, RH, RT, 'brick', [
      { at: -41.5, width: 1.4, bottom: 1.1, top: 2.3 },
    ], { thresholdSide: -1, frames: true });
    b.wallX(RX0, RX1, RZ1, 0, RH, RT, 'brick', [
      { at: -44, width: 1.4, bottom: 1.1, top: 2.3, lit: true },
      { at: -39, width: 1.4, bottom: 1.1, top: 2.3 },
    ], { thresholdSide: 1, frames: true });
    // flat roof + parapet + eave band
    b.block(rcx, rcz, RX1 - RX0 + 0.5, RZ1 - RZ0 + 0.5, RH, RH + 0.3, 'roof');
    b.block(rcx, rcz, RX1 - RX0 + 0.7, RZ1 - RZ0 + 0.7, RH - 0.15, RH, 'concrete', { collider: false });
    b.wallX(RX0 - 0.25, RX1 + 0.25, RZ1 + 0.25, RH + 0.3, RH + 0.8, 0.25, 'brick');
    b.wallX(RX0 - 0.25, RX1 + 0.25, RZ0 - 0.25, RH + 0.3, RH + 0.8, 0.25, 'brick');
    b.wallZ(RZ0 - 0.25, RZ1 + 0.25, RX0 - 0.25, RH + 0.3, RH + 0.8, 0.25, 'brick');
    b.wallZ(RZ0 - 0.25, RZ1 + 0.25, RX1 + 0.25, RH + 0.3, RH + 0.8, 0.25, 'brick');
    // interior partition + furnishings
    b.wallX(RX0, RX1, -2, 0, RH - 0.3, 0.2, 'concreteDark', [
      { at: -41, width: 1.2, bottom: 0, top: 2.2, door: true },
    ], { frames: true });
    b.bunkBed(-44.5, -6, false);
    b.bunkBed(-44.5, -3.5, false);
    b.bunkBed(-38.5, -6, false);
    b.bunkBed(-38.5, 1.5, false);
    b.lockerRow(-45.3, 0.5, 4, false);
    b.block(-41, 1.5, 1.8, 0.9, 0, 0.85, 'woodPlanks', { surface: 'wood' });
    b.crate(-39, 2.8, 0.8);
    {
      const floorMat = new THREE.MeshStandardMaterial({
        map: textures.get('floorTile', 4, 5), roughness: 0.55, metalness: 0.05,
      });
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(RX1 - RX0 - 0.7, RZ1 - RZ0 - 0.7), floorMat);
      floor.rotation.x = -Math.PI / 2;
      floor.position.set(rcx, 0.025, rcz);
      floor.receiveShadow = true;
      b.group.add(floor);
    }
    b.ceilingLight(-43, -5, RH - 0.06, 1.4, 0.3);
    b.ceilingLight(-40, 1, RH - 0.06, 1.4, 0.3);
    if (quality === 'high') {
      const rl = new THREE.PointLight(0xffb877, 10, 12, 2);
      rl.position.set(-41.5, 2.8, -2);
      b.group.add(rl);
    }
    b.wallSign(RX1 + 0.21, 2.9, -4, Math.PI / 2, 2.0, 0.55, 'BARRACKS B|NO ENTRY|#1d2126|#e8b41c');
    b.downpipe(RX1 + 0.2, RZ1 + 0.2, 0, RH);
    b.downpipe(RX0 - 0.2, RZ0 - 0.2, 0, RH);
    // chimney vent
    b.cylinder(-44, RH + 1.0, -6, 0.18, 2.0, 'rustMetal', { collider: false, segments: 8 });
  }
  // motor pool canopy
  for (const px of [-45.5, -41, -36.5]) {
    for (const pz of [10.5, 19.5]) {
      b.block(px, pz, 0.35, 0.35, 0, 4.2, 'metalDark', { surface: 'metal' });
    }
  }
  b.block(-41, 15, 10.6, 10.6, 4.2, 4.45, 'metal', { surface: 'metal' });
  b.box(-41, 4.32, 9.75, 10.6, 0.25, 0.08, 'hazard', { collider: false });
  b.box(-41, 4.32, 20.25, 10.6, 0.25, 0.08, 'hazard', { collider: false });
  b.box(-35.75, 4.32, 15, 0.08, 0.25, 10.6, 'hazard', { collider: false });
  b.box(-46.25, 4.32, 15, 0.08, 0.25, 10.6, 'hazard', { collider: false });
  b.wallSign(-35.7, 4.32, 15, Math.PI / 2, 3.0, 0.5, 'MOTOR POOL|VEHICLE BAY 2|#1d2126|#e8b41c');
  b.truck(-41, 15);
  b.fuelTank(-44.5, 12);
  b.barrel(-44, 18);
  b.barrel(-43.2, 18.6);
  b.barrel(-44.6, 19.2);
  b.workbench(-37.5, 12, false);
  b.toolCabinet(-37.3, 14.5, false);
  b.tireStack(-45, 16.5, 3);
  b.tireStack(-44.2, 17.3, 2);
  b.ceilingLight(-41, 15, 4.14, 2.4, 0.4);
  // chain-link fence with a gate gap on the east side
  b.fenceLine(-46, 20.5, -36, 20.5);
  b.fenceLine(-35.5, 10, -35.5, 13);
  b.fenceLine(-35.5, 16, -35.5, 20.5);
  b.dumpster(-34, 6, false, 'dumpsterBlue');
  b.cone(-36, 17);
  b.cone(-38, 21.5);
  b.lampPost(-34, 24, { light: quality === 'high' });
  b.lampPost(-34, -14, {});
  b.barrel(-31, -8);
  b.sandbagNest(-31, 12, false);

  // --- SOUTH: checkpoint + plaza --------------------------------------------------
  pad(0, 39, 24, 14);      // plaza
  b.guardBooth(-5.5, 45.5, 'GATE 1|CHECKPOINT|#1d2126|#e8b41c');
  b.guardBooth(5.5, 45.5, null);
  b.barrierArm(-3.2, 44.0, true);
  b.barrierArm(-3.2, 46.2, true);
  b.sandbagNest(-9, 41, true);
  b.sandbagNest(9, 41, true);
  // new outer gate at the expanded south wall
  b.guardBooth(-5.5, 61.5, 'GATE 2|OUTER PERIMETER|#1d2126|#e8b41c');
  b.guardBooth(5.5, 61.5, null);
  b.barrierArm(-3.2, 60.0, true);
  b.barrierArm(3.2, 62.5, true);
  b.wallSign(0, 5.0, 63.7, Math.PI, 4.0, 0.8, 'BLACKSITE|RESTRICTED AREA|#1d2126|#e8b41c');
  b.monument(0, 39);
  b.planter(-7, 35.5);
  b.planter(7, 35.5);
  b.planter(-7, 43);
  b.planter(7, 43);
  b.bench(-4, 36.8, true);
  b.bench(4, 36.8, true);
  b.bench(-4, 41.2, true);
  b.bench(4, 41.2, true);
  b.flagpole(10, 39);
  b.tree(-12, 37);
  b.tree(12, 35.5);
  b.tree(-12, 43.5);
  b.jerseyBarrier(-14, 39, false);
  b.jerseyBarrier(14, 39, false);
  b.lampPost(-13, 34, { light: quality === 'high' });
  b.lampPost(13, 44, {});
  b.barrel(33, 26);
  b.barrel(-33, 30);
  b.cone(-2, 43);
  b.cone(2, 43);

  // --- NORTH: rail yard -------------------------------------------------------------
  pad(0, -40, 26, 12);     // rail yard apron
  b.gantryCrane(0, -40, 22, 9);
  b.railTrack(-37, -30, 30);
  b.railTrack(-44, -30, 14);
  b.railcar(-2, -37);
  b.container(-20, -40.5, true, 'Blue');
  b.container(-20, -34.5, true, 'Green');
  b.container(20, -40.5, true, 'Red');
  b.container(20, -34.5, true, 'Blue');
  b.container(26, -44.5, false, 'Red');
  // concrete pipe stack
  {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI / 2));
    for (const [py, pz] of [[0.55, -45.6], [0.55, -44.4], [1.5, -45.0]]) {
      const m = new THREE.Matrix4().compose(new THREE.Vector3(8, py, pz), q, new THREE.Vector3(1, 1, 1));
      b._addMerged(new THREE.CylinderGeometry(0.55, 0.55, 3, 12), b.mat('concreteDark'), m);
    }
    b.physics.addCentered(8, 0.9, -45, 3.2, 1.8, 2.6, 'world', 'concrete');
  }
  // storage shed
  b.wallZ(-41.5, -38.5, -28, 0, 2.8, 0.25, 'rustMetal', [
    { at: -40, width: 1.4, bottom: 0, top: 2.2, door: true },
  ], { thresholdSide: 1, frames: true });
  b.wallZ(-41.5, -38.5, -32, 0, 2.8, 0.25, 'rustMetal', [], { frames: true });
  b.wallX(-32, -28, -41.5, 0, 2.8, 0.25, 'rustMetal', [], { frames: true });
  b.wallX(-32, -28, -38.5, 0, 2.8, 0.25, 'rustMetal', [], { frames: true });
  b.block(-30, -40, 4.6, 3.6, 2.8, 3.0, 'metal');
  b.wallSign(-27.79, 2.3, -40, Math.PI / 2, 1.6, 0.45, 'STORAGE|KEEP OUT|#8a2e22|#e8e0d0');
  b.shelvingUnit(-30.5, -40, 2.4, false, 2.0);
  b.crate(-29, -39.2, 0.8);
  b.jerseyBarrier(-6, -34, true, { hazard: true });
  b.jerseyBarrier(16, -45, true);
  b.crate(4, -42, 1.2);
  b.crate(5.2, -42, 1.2);
  b.crate(4.6, -42, 0.8, 1.2);
  b.pallet(-8, -35);
  b.pallet(-8, -36.2);
  b.cone(-2, -34);
  b.cone(0, -34.5);
  b.cone(2, -34);
  b.dumpster(32, -36, true, 'dumpsterGreen');
  b.lampPost(-14, -34, { light: quality === 'high' });
  b.lampPost(14, -45, {});
  b.lampPost(30, -34, { flicker: true });
  b.barrel(-24, -36);
  b.barrel(24, -42);
  b.barrel(6, -34.5);

  // --- ring fill between compound and districts ---------------------------------------
  b.jerseyBarrier(31, 20, false);
  b.crate(31.5, 24, 1.2);
  b.pallet(30, 18);
  b.pallet(-30, 20);
  b.cone(29, 14);
  b.cone(-29, 16);
  b.tireStack(32, -12, 2);
  b.tireStack(-32, -20, 3);
  b.lampPost(31, -20, {});
  b.lampPost(-31, 34, {});
  b.barrel(-33, 32);

  // ===========================================================================
  // OUTER RING (48..64) — round-3 expansion
  // ===========================================================================

  // --- SOUTH: helipad + helicopter ---------------------------------------------
  pad(-14, 56, 16, 16);
  b.helipad(-14, 56);
  // windsock
  b.cylinder(2, 2.2, 58, 0.05, 4.4, 'metalDark', { collider: true, segments: 6 });
  {
    const sockMat = new THREE.MeshStandardMaterial({ color: 0xd85a1e, roughness: 0.9, side: THREE.DoubleSide });
    const sock = new THREE.Mesh(new THREE.ConeGeometry(0.28, 1.4, 8, 1, true), sockMat);
    sock.position.set(2.7, 4.2, 58);
    sock.rotation.z = Math.PI / 2 + 0.25;
    b.group.add(sock);
    b.animated.push((t) => { sock.rotation.y = Math.sin(t * 1.3) * 0.3; sock.rotation.z = Math.PI / 2 + 0.25 + Math.sin(t * 2.1) * 0.08; });
  }
  b.barrel(6, 54);
  b.barrel(7.2, 54.6);
  b.barrel(6.6, 55.8);
  b.tent(14, 56, true);
  b.ammoCrate(10, 52);
  b.ammoCrate(10.7, 52.2);
  b.floodTower(-24, 60, { light: quality === 'high' });
  b.jerseyBarrier(-2, 52, true, { hazard: true });
  b.jerseyBarrier(20, 52, true);
  b.lampPost(24, 58, {});

  // --- WEST: shooting range ------------------------------------------------------
  pad(-57, -14, 16, 14);
  // berm behind the targets
  b.block(-63, -14, 1.4, 13, 0, 2.2, 'sandbag');
  b.block(-63, -14, 1.6, 13.2, 2.2, 2.35, 'sandbag', { collider: false });
  // lane dividers
  for (const z of [-19.5, -16.5, -13.5, -10.5, -8]) {
    b.block(-57, z, 11, 0.15, 0, 1.0, 'concreteDark');
  }
  // targets
  b.targetFrame(-61, -17.5);
  b.targetFrame(-61, -14.5);
  b.targetFrame(-61, -11.5);
  // shooting benches + ammo
  b.workbench(-51, -17.5, false);
  b.workbench(-51, -14.5, false);
  b.workbench(-51, -11.5, false);
  b.ammoCrate(-51, -17.5, 0.95);
  b.ammoCrate(-51, -14.5, 0.95);
  b.ammoCrate(-50.6, -11.5, 0.95);
  b.wallSign(-62.2, 2.7, -14, Math.PI / 2, 2.4, 0.6, 'RANGE 4|LIVE FIRE|#8a2e22|#e8e0d0');
  b.lampPost(-52, -22, { light: quality === 'high' });
  b.ammoCrate(-49, -19);
  b.crate(-49.5, -9, 1.0);

  // --- EAST: container maze + workshop --------------------------------------------
  pad(55, 0, 18, 44);
  b.container(51, -18, false, 'Blue');
  b.container(51, -10, false, 'Red');
  b.container(57, -14, true, 'Green');
  b.container(51, -2, false, 'Green');
  b.container(57, 2, true, 'Blue');
  b.container(51, 6, false, 'Red');
  b.container(57, 10, true, 'Red');
  b.container(51, 14, false, 'Blue');
  b.forklift(55, 20, false);
  b.forklift(47, -24, true);
  // open-front workshop
  b.block(60.5, 28, 0.3, 8, 0, 3.2, 'rustMetal');                     // back wall (east)
  b.block(58, 24.2, 5, 0.3, 0, 3.2, 'rustMetal');                     // south wall
  b.block(58, 31.8, 5, 0.3, 0, 3.2, 'rustMetal');                     // north wall
  b.block(58, 28, 5.4, 8, 3.2, 3.5, 'metal', { surface: 'metal' });   // roof
  b.workbench(59, 26.5, false);
  b.toolCabinet(59.5, 30, false);
  b.shelvingUnit(56.5, 28, 3.2, false, 2.2);
  b.wallSign(55.4, 2.6, 28, -Math.PI / 2, 2.0, 0.5, 'WORKSHOP|BAY 5|#1d2126|#e8b41c');
  b.ammoCrate(56, 25);
  b.lampPost(62, 20, {});
  b.barrel(60, -22);
  b.barrel(48, 18);

  // --- NORTH: tunnel portal + water tower ------------------------------------------
  pad(20, -56, 10, 18);
  // spur track running north into the tunnel
  for (const s of [-1, 1]) {
    b.box(20 + s * 0.72, 0.09, -54.5, 0.1, 0.1, 17, 'steel', { collider: false });
  }
  for (let z = -46; z >= -63; z -= 1.1) {
    b.box(20, 0.045, z, 2.0, 0.09, 0.22, 'woodPlanks', { collider: false });
  }
  b.physics.addCentered(20, 0.07, -54.5, 1.7, 0.14, 17, 'world', 'metal');
  // portal: pillars + lintel + dark mouth
  b.block(17.2, -63, 1.0, 1.6, 0, 5.2, 'concreteDark');
  b.block(22.8, -63, 1.0, 1.6, 0, 5.2, 'concreteDark');
  b.block(20, -63, 6.6, 1.6, 5.2, 6.4, 'concreteDark');
  {
    const mouthMat = new THREE.MeshBasicMaterial({ color: 0x050508 });
    const mouth = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 5.0), mouthMat);
    mouth.position.set(20, 2.5, -63.9);
    b.group.add(mouth);
  }
  b.wallSign(20, 6.9, -62.1, 0, 2.6, 0.6, 'TUNNEL 2|NO ENTRY|#8a2e22|#e8e0d0');
  // water tower
  b.waterTower(-30, -56);
  // extra storage
  b.container(-10, -56, true, 'Red');
  b.container(-10, -56, true, 'Blue', 2.6);
  b.container(8, -58, false, 'Green');
  b.container(30, -52, true, 'Blue');
  // pipe stack
  {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI / 2));
    for (const [py, pz] of [[0.55, -59.6], [0.55, -58.4], [1.5, -59.0]]) {
      const m = new THREE.Matrix4().compose(new THREE.Vector3(-20, py, pz), q, new THREE.Vector3(1, 1, 1));
      b._addMerged(new THREE.CylinderGeometry(0.55, 0.55, 3, 12), b.mat('concreteDark'), m);
    }
    b.physics.addCentered(-20, 0.9, -59, 3.2, 1.8, 2.6, 'world', 'concrete');
  }
  b.jerseyBarrier(0, -52, true, { hazard: true });
  b.jerseyBarrier(36, -58, true);
  b.crate(-2, -58, 1.2);
  b.crate(-0.8, -58, 1.2);
  b.crate(-1.4, -58, 0.8, 1.2);
  b.lampPost(10, -52, { light: quality === 'high' });
  b.lampPost(-40, -52, {});
  b.barrel(14, -50);
  b.barrel(-36, -60);
  b.floodTower(44, -60, { light: quality === 'high' });

  // --- second watchtower (SE) ------------------------------------------------------
  b.watchtower(25, 25);

  // --- field props across the map ----------------------------------------------------
  b.burnBarrel(-8, 30, { light: quality === 'high' });
  b.burnBarrel(37, -12, { light: quality === 'high' });
  b.burnBarrel(-30, -30, { light: false });
  b.tent(-20, 34, false);
  b.tent(-44, 30, true);
  b.humvee(34, 30, false);
  b.humvee(-28, 40, true);
  b.generator(-35, -4, false);
  b.generator(47.5, -2, false);
  b.dish(43, 7.1, 5);
  b.ammoCrate(3.5, 22.5);
  b.ammoCrate(-4.5, 21.5);
  b.ammoCrate(12.5, 22.8);
  b.ammoCrate(-18.5, 1.5);
  b.ammoCrate(14, 6);

  // --- SW CORNER: fuel depot (operation objective) ----------------------------------
  pad(-50, 47, 22, 22);
  b.fuelDepotTank(-54, 41);
  b.fuelDepotTank(-54, 52);
  b.fuelDepotTank(-43, 47);
  // pipes linking the tanks to the pump station
  const pipeBetween = (x0, z0, x1, z1, y = 0.55, r = 0.14) => {
    const dir = new THREE.Vector3(x1 - x0, 0, z1 - z0);
    const len = dir.length();
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 8), b.mat('steel'));
    pipe.position.set((x0 + x1) / 2, y, (z0 + z1) / 2);
    pipe.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    pipe.castShadow = true;
    b.group.add(pipe);
  };
  pipeBetween(-54, 43.2, -54, 49.8);
  pipeBetween(-51.8, 47, -45.2, 47);
  pipeBetween(-54, 44, -46, 55.5, 0.4, 0.1);
  // pump station shed
  b.block(-46, 57, 4, 3, 0, 2.6, 'rustMetal');
  b.block(-46, 57, 4.4, 3.4, 2.6, 2.9, 'metal', { surface: 'metal' });
  b.wallSign(-46, 1.9, 55.49, Math.PI, 2.4, 0.5, 'FUEL DEPOT|NO SMOKING|#8a2e22|#e8e0d0');
  b.jerseyBarrier(-60, 47, false, { hazard: true });
  b.jerseyBarrier(-39, 47, false, { hazard: true });
  b.sandbagNest(-40, 54, false);
  b.barrel(-58, 52);
  b.barrel(-41, 53);
  b.crate(-48, 52, 1.2);
  b.lampPost(-58, 58, { light: quality === 'high' });

  // --- SE CORNER: vehicle boneyard ----------------------------------------------------
  pad(48, 47, 20, 18);
  b.wreck(44, 42, false, 0.5);
  b.wreck(53, 51, true, -0.8);
  b.wreck(43, 55, false, 2.4);
  b.tireStack(49, 41, 3);
  b.tireStack(51, 45, 2);
  b.tireStack(46, 52, 4);
  b.crate(50, 55, 1.2);
  b.crate(51.2, 55, 1.2);
  b.crate(50.6, 55, 0.8, 1.2);
  b.barrel(58, 52);
  b.barrel(40, 48);
  // hoist gantry over the yard
  for (const [hx, hz] of [[45, 58], [55, 58]]) b.block(hx, hz, 0.4, 0.4, 0, 5, 'steel');
  b.block(50, 58, 10.4, 0.4, 5, 5.4, 'steel');
  b.wallSign(50, 4.6, 57.7, Math.PI, 3.0, 0.6, 'BONEYARD|AUTHORIZED ONLY|#1d2126|#e8b41c');

  // --- NW CORNER: training grounds -----------------------------------------------------
  pad(-48, -48, 20, 20);
  // obstacle course: vault walls + balance beam
  b.block(-54, -44, 6, 0.5, 0, 1.1, 'concrete');
  b.block(-44, -54, 0.5, 6, 0, 1.1, 'concrete');
  b.block(-50, -50, 4, 0.5, 0, 0.9, 'woodPlanks');
  b.box(-48, 0.75, -46, 0.3, 0.15, 7, 'woodPlanks');
  b.block(-48, -42.8, 0.6, 0.6, 0, 0.7, 'concreteDark');
  b.block(-48, -49.2, 0.6, 0.6, 0, 0.7, 'concreteDark');
  b.tireStack(-56, -52, 3);
  b.tireStack(-52, -56, 2);
  b.tireStack(-42, -44, 4);
  b.tireStack(-46, -58, 3);
  // target line facing +x with a sandbag berm behind
  b.targetFrame(-58, -44);
  b.targetFrame(-58, -48);
  b.targetFrame(-58, -52);
  b.block(-61, -48, 1.2, 12, 0, 2.0, 'sandbag');
  b.ammoCrate(-46, -46);
  b.ammoCrate(-50, -42);
  b.block(-49.6, -40.5, 0.15, 0.15, 0, 2.6, 'metalDark');
  b.block(-46.4, -40.5, 0.15, 0.15, 0, 2.6, 'metalDark');
  b.wallSign(-48, 2.2, -40.5, 0, 3.2, 0.6, 'TRAINING GROUNDS|LIVE FIRE|#1d2126|#e8b41c');

  // --- NE CORNER: comms array (operation objective) -------------------------------------
  pad(48, -48, 20, 20);
  b.radarDish(54, -54, 0.6);
  b.radarDish(42, -52, -0.5);
  b.antennaMast(58, -44, 12);
  b.antennaMast(46, -58, 9);
  b.generator(50, -42, true);
  b.cableSpool(44, -44, 0.4);
  b.cableSpool(57, -50, 1.2);
  b.sandbagNest(46, -40, true);
  b.jerseyBarrier(38, -46, false, { hazard: true });
  b.barrel(52, -40);
  b.crate(46, -50, 1.2);
  b.block(43.4, -38.5, 0.15, 0.15, 0, 2.6, 'metalDark');
  b.block(46.6, -38.5, 0.15, 0.15, 0, 2.6, 'metalDark');
  b.wallSign(45, 2.2, -38.5, 0, 3.0, 0.6, 'COMMS ARRAY|RESTRICTED|#1d2126|#e8b41c');

  // --- ground decals (merged per material — stage 8 draw-call reduction) ------
  // dark stains go through the shared decal buckets (merged at finalize)
  for (let i = 0; i < 28; i++) {
    const x = rand(-60, 60), z = rand(-60, 60);
    const s = rand(1.5, 4.5);
    const op = [0.3, 0.4, 0.5][i % 3]; // quantized opacity keeps buckets few
    b.groundDecal(x, z, s, s, 'oilStain', { opacity: op, y: 0.015, rotY: rand(0, Math.PI) });
  }
  // faded road lines — one merged mesh
  {
    const lineMat = new THREE.MeshBasicMaterial({
      color: 0xc9b45a, transparent: true, opacity: 0.4, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2,
    });
    const geos = [];
    for (const [x, z, w, l] of [
      [0, 12, 0.14, 10], [0, -20, 0.14, 8], [-20, 0, 10, 0.14], [16, 10, 0.14, 12], [24, -2, 0.14, 10],
      [0, 36, 0.14, 12], [40, 20, 0.14, 14], [-40, 26, 0.14, 10], [0, -34, 0.14, 8], [-34, -30, 10, 0.14],
    ]) {
      const g = new THREE.PlaneGeometry(w, l);
      g.rotateX(-Math.PI / 2);
      g.translate(x, 0.018, z);
      geos.push(g);
    }
    const merged = mergeGeometries(geos, false);
    for (const g of geos) g.dispose();
    if (merged) b.group.add(new THREE.Mesh(merged, lineMat));
  }
  // manholes — one merged mesh
  {
    const manholeMat = new THREE.MeshStandardMaterial({ color: 0x2e2f33, roughness: 0.6, metalness: 0.7 });
    const geos = [];
    for (const [x, z] of [[-3, 10], [14, -8], [-18, -10], [24, 20], [38, 18], [-38, 26], [4, 42], [-8, -38]]) {
      const g = new THREE.CircleGeometry(0.45, 16);
      g.rotateX(-Math.PI / 2);
      g.translate(x, 0.02, z);
      geos.push(g);
    }
    const merged = mergeGeometries(geos, false);
    for (const g of geos) g.dispose();
    if (merged) {
      const mesh = new THREE.Mesh(merged, manholeMat);
      mesh.receiveShadow = true;
      b.group.add(mesh);
    }
  }

  // --- dust motes ------------------------------------------------------------------------------
  const dustCount = 380;
  const dustGeo = new THREE.BufferGeometry();
  const dustPos = new Float32Array(dustCount * 3);
  const dustSeed = new Float32Array(dustCount);
  for (let i = 0; i < dustCount; i++) {
    dustPos[i * 3] = rand(-62, 62);
    dustPos[i * 3 + 1] = rand(0.4, 9);
    dustPos[i * 3 + 2] = rand(-62, 62);
    dustSeed[i] = rand(0, 100);
  }
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  const dustMat = new THREE.PointsMaterial({
    color: 0xffd9b0, size: 0.06, transparent: true, opacity: 0.4,
    depthWrite: false, sizeAttenuation: true, map: textures.sprite('flare'),
    blending: THREE.AdditiveBlending,
  });
  const dust = new THREE.Points(dustGeo, dustMat);
  dust.frustumCulled = false;
  b.group.add(dust);

  // --- stage 6: ground wear, building details, contact shadows ------------------

  // tire marks + oil stains at the three cargo trucks
  for (const [tx, tz, rot] of [[22, 15, 0.35], [-41, 15, -0.5], [30.2, -1, 1.2]]) {
    b.groundDecal(tx - 3.2, tz + 2.4, 1.2, 7.5, 'tireMark', { rotY: rot, opacity: 0.8, ry: 3 });
    b.groundDecal(tx + 3.0, tz + 2.8, 1.2, 6.5, 'tireMark', { rotY: rot + 0.12, opacity: 0.65, ry: 2.5 });
    b.groundDecal(tx, tz, 3.4, 2.8, 'oilStain', { opacity: 0.9, y: 0.022 });
    b.groundDecal(tx - 1.6, tz - 2.0, 1.7, 1.5, 'oilStain', { opacity: 0.65, y: 0.022, rotY: 1.1 });
  }
  // extra oil spots near parked vehicles and the boneyard
  for (const [ox, oz, s] of [[44, 12, 2.2], [-20, 30, 1.8], [50, 55, 2.6], [14, 6, 1.6], [-52, 44, 2.0]]) {
    b.groundDecal(ox, oz, s, s * 0.8, 'oilStain', { opacity: 0.7, y: 0.022, rotY: ox * 0.7 });
  }

  // drainage covers flush with the ground along the main roads
  for (const [dx, dz] of [[6, 12], [-6, -16], [26, 6], [-28, 20], [10, -32], [-44, 6], [18, 40], [-18, 44]]) {
    b.groundDecal(dx, dz, 1.05, 1.05, 'blobShadow', { opacity: 0.55, y: 0.017 });
    b.groundDecal(dx, dz, 0.8, 0.8, 'drainGrate', { opacity: 1, y: 0.019, rotY: ((dx * 7 + dz) % 3) * 0.15 });
  }

  // worn center-line dashes along the south approach road (offset from the monument)
  for (let z = 52; z > 4; z -= 7) {
    b.groundDecal(3, z, 1.1, 3.2, 'roadWear', { opacity: 0.8, y: 0.018, rotY: ((z * 13) % 5) * 0.02 });
  }
  // worn edge line along the truck yard road (z = 20.5, running X)
  for (let x = -14; x < 30; x += 6) {
    b.groundDecal(x, 20.5, 1.1, 3.0, 'roadWear', { opacity: 0.6, y: 0.018, rotY: Math.PI / 2 });
  }

  // dirt accumulation at building foundations
  for (let x = -4; x <= 12; x += 2.5) b.groundDecal(x, 1.3, 2.2, 1.4, 'dirtPatch', { opacity: 0.55, y: 0.021 });
  for (let z = -7; z <= 3; z += 2.5) b.groundDecal(-36.2, z, 1.4, 2.2, 'dirtPatch', { opacity: 0.5, y: 0.021 });
  for (let z = -8; z <= 6; z += 3) b.groundDecal(34.2, z, 1.6, 2.4, 'dirtPatch', { opacity: 0.5, y: 0.021 });
  for (let x = 36; x <= 45; x += 3) b.groundDecal(x, 7.8, 2.4, 1.6, 'dirtPatch', { opacity: 0.45, y: 0.021 });

  // contact shadows under vehicles, container rows, the helicopter, watchtowers
  b.groundDecal(22, 15, 7.5, 4.0, 'blobShadow', { opacity: 0.5, y: 0.016 });
  b.groundDecal(-41, 15, 7.5, 4.0, 'blobShadow', { opacity: 0.5, y: 0.016 });
  b.groundDecal(30.2, -1, 7.0, 3.6, 'blobShadow', { opacity: 0.5, y: 0.016 });
  b.groundDecal(17, -22, 8.0, 4.2, 'blobShadow', { opacity: 0.45, y: 0.016 });
  b.groundDecal(24.5, -17, 4.2, 8.0, 'blobShadow', { opacity: 0.45, y: 0.016 });
  b.groundDecal(-14, 56, 13.5, 13.5, 'blobShadow', { opacity: 0.35, y: 0.016 });
  b.groundDecal(-25, -25, 5.5, 5.5, 'blobShadow', { opacity: 0.4, y: 0.016 });
  b.groundDecal(25, 25, 5.5, 5.5, 'blobShadow', { opacity: 0.4, y: 0.016 });
  b.groundDecal(-49, 47, 16, 12, 'blobShadow', { opacity: 0.3, y: 0.016 }); // fuel depot

  // building details: vents, pipes, conduits, identification plates
  // HQ (x -5..13, z -12.5..0.5; south face z=0.7, east face x=13.2)
  b.wallVent(6, 2.3, 0.72, 's', 1.0, 0.65);
  b.wallVent(-2.5, 5.0, 0.72, 's', 0.8, 0.5);
  b.wallVent(13.22, 2.6, -6, 'e', 0.9, 0.6);
  b.pipeRun(-4.5, 0.85, 12.5, 0.85, 3.1, 0.05);
  b.pipeRun(13.35, -12, 13.35, 0, 2.2, 0.045);
  b.conduit(10.5, 0.78, 0, 3.3);
  b.conduit(-4.2, 0.78, 0, 3.3);
  b.wallSign(11.4, 2.2, 0.72, 0, 0.9, 0.35, 'BLDG 01|HQ|#2a2c30|#c9b45a');
  // barracks (x -46..-37, z -8..4; east face x=-36.8)
  b.wallVent(-36.8, 2.4, 1.5, 'e', 0.8, 0.55);
  b.pipeRun(-36.7, -7.5, -36.7, 3.5, 3.0, 0.045);
  b.conduit(-36.75, -5.5, 0, 3.4);
  b.wallSign(-36.79, 2.2, 3.2, Math.PI / 2, 0.8, 0.3, 'B-07|#2a2c30|#c9b45a');
  // warehouse (x 35..46, z -9..7; west face x=34.8, south face z=7.2)
  b.wallVent(34.78, 4.4, -6.5, 'w', 1.1, 0.7);
  b.wallVent(34.78, 4.4, 5.5, 'w', 1.1, 0.7);
  b.wallVent(40, 5.2, 7.22, 's', 1.2, 0.7);
  b.pipeRun(34.7, -8.5, 34.7, 6.5, 5.6, 0.06);
  b.pipeRun(35.5, 7.3, 45.5, 7.3, 5.9, 0.05);
  b.conduit(34.75, 2.0, 0, 6.2);
  b.wallSign(34.79, 3.0, 6.3, -Math.PI / 2, 0.9, 0.35, 'WH-7|BAY 03|#2a2c30|#c9b45a');
  // motor pool ID plate
  b.wallSign(-35.7, 3.6, 12.5, Math.PI / 2, 0.8, 0.3, 'MP-2|#2a2c30|#c9b45a');

  // --- stage 7: Blacksite Extraction props -------------------------------------

  // Route B cover: container cluster on the western detour (barracks -> helipad)
  b.container(-50, 18, false, 'Green');
  b.container(-45, 27, true, 'Blue');
  b.container(-51, 36, false, 'Red');
  b.crate(-47.5, 22.5, 1.0);
  b.crate(-48.5, 30.5, 0.9);

  // large identifier on the red barracks (south face) + rooftop beacon
  b.wallSign(-41.5, 2.6, 4.19, 0, 2.4, 1.8, 'B|#8a2e22|#e8e0d0');
  b.cylinder(-41.5, 5.4, -2, 0.05, 2.0, 'steel', { collider: false, segments: 6 });
  const barracksBeaconMat = new THREE.MeshStandardMaterial({ color: 0x2a0a08, emissive: 0xff2200, emissiveIntensity: 1.5, roughness: 0.4 });
  const barracksBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), barracksBeaconMat);
  barracksBeacon.position.set(-41.5, 6.45, -2);
  b.group.add(barracksBeacon);
  b.animated.push((t) => { barracksBeaconMat.emissiveIntensity = 0.6 + Math.abs(Math.sin(t * 2.2)) * 1.8; });

  // interactive radio inside the barracks (on the table at -41, 1.5)
  const radioLightMat = new THREE.MeshStandardMaterial({ color: 0x220000, emissive: 0xff2200, emissiveIntensity: 0.15, roughness: 0.4 });
  {
    const radioMat = new THREE.MeshStandardMaterial({ color: 0x2e3327, roughness: 0.6, metalness: 0.3 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.26, 0.28), radioMat);
    body.position.set(-41, 0.98, 1.5);
    body.castShadow = true;
    b.group.add(body);
    const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.5, 6), radioMat);
    ant.position.set(-41.15, 1.35, 1.5);
    b.group.add(ant);
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.05, 0.02), radioLightMat);
    lamp.position.set(-40.9, 1.01, 1.65);
    b.group.add(lamp);
    const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.03, 8), radioMat);
    knob.rotation.x = Math.PI / 2;
    knob.position.set(-41.1, 0.98, 1.65);
    b.group.add(knob);
  }

  // landing pad perimeter lights (off until the radio is activated)
  const padLightMat = new THREE.MeshStandardMaterial({ color: 0x1a1c1e, emissive: 0x66ccff, emissiveIntensity: 0.04, roughness: 0.4 });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const lx = -14 + Math.cos(a) * 6.1, lz = 56 + Math.sin(a) * 6.1;
    b.box(lx, 0.15, lz, 0.22, 0.06, 0.22, 'metalDark', { collider: false });
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.05, 0.14), padLightMat);
    lamp.position.set(lx, 0.2, lz);
    b.group.add(lamp);
  }
  const padPointLights = [];
  if (quality === 'high') {
    for (const s of [-1, 1]) {
      const pl = new THREE.PointLight(0x66ccff, 0, 16, 2);
      pl.position.set(-14 + s * 5.5, 0.6, 56);
      pl.visible = false; // stage 8: enabled only after radio activation
      b.group.add(pl);
      padPointLights.push(pl);
    }
  }

  // extraction ring at the helipad (hidden until the radio is activated)
  const ringMat = new THREE.MeshBasicMaterial({ color: 0x66ff99, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false });
  const ringMesh = new THREE.Mesh(new THREE.RingGeometry(5.6, 6.0, 48), ringMat);
  ringMesh.rotation.x = -Math.PI / 2;
  ringMesh.position.set(-14, 0.17, 56);
  ringMesh.visible = false;
  b.group.add(ringMesh);

  // watchtower sweep light (NW tower) — sweeps the yard once on radio activation
  const sweepLight = new THREE.SpotLight(0xfff0c0, 0, 70, 0.16, 0.45, 1.2);
  sweepLight.position.set(-25, 7.4, -25);
  sweepLight.visible = false; // stage 8: enabled only during the sweep
  const sweepTarget = new THREE.Object3D();
  sweepTarget.position.set(-25, 0, -12);
  b.group.add(sweepLight);
  b.group.add(sweepTarget);
  sweepLight.target = sweepTarget;

  // predefined cover positions for enemy AI (protected pos + observation pos)
  const coverPoints = [
    { x: -4, z: 19.4, ox: -2.2, oz: 19.0 },   // jersey barrier row (cover from north)
    { x: 0, z: 19.4, ox: 1.8, oz: 19.0 },
    { x: 4, z: 19.4, ox: 5.8, oz: 19.0 },
    { x: 17, z: -19.6, ox: 20.8, oz: -19.6 }, // container yard (cover from south)
    { x: 24.5, z: -11.8, ox: 24.5, oz: -10.2 },
    { x: 22, z: 17.6, ox: 25.0, oz: 17.2 },   // truck SE (cover from north)
    { x: 8, z: 2.2, ox: 9.5, oz: 3.0 },       // crates near HQ south
    { x: -43.5, z: 15, ox: -42.0, oz: 17.5 }, // motor pool truck
    { x: 33.5, z: -4, ox: 32.0, oz: -2.0 },   // warehouse loading dock
    { x: -47.5, z: 18, ox: -46.0, oz: 20.5 }, // route B containers
    { x: -42.5, z: 27, ox: -41.0, oz: 29.0 },
    { x: -48.5, z: 36, ox: -47.0, oz: 38.5 },
  ];

  b.finalize();

  // --- navigation grid ---------------------------------------------------------------------
  const navGrid = new NavGrid(-B, -B, B, B, 1);
  navGrid.build(physics.colliders, { agentRadius: 0.45, agentHeight: 1.8, stepHeight: 0.5 });

  const spawnPoints = [
    { x: -29, z: 28 }, { x: 0, z: 29 }, { x: 28, z: 28 }, { x: 29, z: 2 },
    { x: 28, z: -28 }, { x: 8, z: -29 }, { x: -12, z: -29 }, { x: -29, z: -14 },
    { x: -29, z: 2 }, { x: 16, z: 27 }, { x: -18, z: 27 }, { x: 27, z: 13 },
    // expansion ring
    { x: 31, z: 12 }, { x: 40, z: 20 }, { x: 44, z: -20 }, { x: 30, z: -44 },
    { x: -31, z: -12 }, { x: -40, z: 24 }, { x: -44, z: -20 }, { x: -24, z: -44 },
    { x: 0, z: 44 }, { x: 20, z: 40 }, { x: -20, z: 40 }, { x: 4, z: -45 },
    // outer ring (round 3)
    { x: 56, z: 56 }, { x: -56, z: 56 }, { x: 60, z: -30 }, { x: -60, z: -30 },
    { x: 0, z: -60 }, { x: 36, z: 60 }, { x: -36, z: 60 }, { x: 60, z: 40 },
    // corner districts (round 4)
    { x: -60, z: 44 }, { x: -42, z: 60 }, { x: 52, z: 60 }, { x: 62, z: 52 },
    { x: -58, z: -40 }, { x: -40, z: -58 }, { x: 52, z: -62 }, { x: 62, z: -38 },
  ];

  return {
    group: b.group,
    barrels: b.barrels,
    navGrid,
    spawnPoints,
    playerSpawn: { x: 0, z: 24, yaw: 0 },
    bounds: { min: -B, max: B },
    // named locations used by the operation mode (objective markers)
    sites: {
      fuelDepot: { x: -49, z: 47 },
      boneyard: { x: 48, z: 47 },
      training: { x: -48, z: -48 },
      commsArray: { x: 48, z: -50 },
      helipad: { x: -14, z: 56 },
      extract: { x: 0, z: 60 },
      barracks: { x: -41.5, z: -2 },
      radio: { x: -41, z: 1.5 },
    },
    // predefined enemy cover positions (stage 7)
    coverPoints,
    // extraction mode props (toggled by src/extraction.js)
    extractionProps: {
      radioLightMat,
      padLightMat,
      padPointLights,
      ringMesh,
      ringMat,
      sweepLight,
      sweepTarget,
      radioPos: { x: -41, y: 0.98, z: 1.5 },
    },
    removeBarrel: (barrel) => b.removeBarrel(barrel),
    rebuildNav: () => navGrid.build(physics.colliders, { agentRadius: 0.45, agentHeight: 1.8, stepHeight: 0.5 }),
    update(dt, t) {
      for (const fn of b.animated) fn(t);
      // drift dust
      const pos = dustGeo.attributes.position;
      for (let i = 0; i < dustCount; i++) {
        const s = dustSeed[i];
        pos.array[i * 3] += Math.sin(t * 0.3 + s) * dt * 0.12 + dt * 0.05;
        pos.array[i * 3 + 1] += Math.sin(t * 0.5 + s * 2) * dt * 0.05;
        pos.array[i * 3 + 2] += Math.cos(t * 0.25 + s) * dt * 0.1;
        if (pos.array[i * 3] > 63) pos.array[i * 3] = -63;
        if (pos.array[i * 3 + 1] > 9.5) pos.array[i * 3 + 1] = 0.4;
        if (pos.array[i * 3 + 1] < 0.3) pos.array[i * 3 + 1] = 9;
        if (pos.array[i * 3 + 2] > 63) pos.array[i * 3 + 2] = -63;
        if (pos.array[i * 3 + 2] < -63) pos.array[i * 3 + 2] = 63;
      }
      pos.needsUpdate = true;
    },
  };
}
