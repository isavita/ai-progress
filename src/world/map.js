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
  asphalt: { tex: 'asphalt', uv: 5, roughness: 0.96, metalness: 0.02 },
  concrete: { tex: 'concrete', uv: 2.6, roughness: 0.92, metalness: 0.02 },
  concreteDark: { tex: 'concreteDark', uv: 2.6, roughness: 0.94, metalness: 0.02 },
  roof: { tex: 'roof', uv: 3, roughness: 0.95, metalness: 0.05 },
  metal: { tex: 'metal', uv: 2, roughness: 0.42, metalness: 0.75 },
  metalDark: { tex: 'metal', uv: 2, roughness: 0.5, metalness: 0.7, color: 0x6a7078 },
  containerRed: { tex: 'container', variant: '#8a3b2c', uv: 3.2, roughness: 0.55, metalness: 0.55 },
  containerBlue: { tex: 'container', variant: '#2e4a6e', uv: 3.2, roughness: 0.55, metalness: 0.55 },
  containerGreen: { tex: 'container', variant: '#3d5a3a', uv: 3.2, roughness: 0.55, metalness: 0.55 },
  crate: { tex: 'crate', uv: 1.4, roughness: 0.85, metalness: 0.02 },
  sandbag: { tex: 'sandbag', uv: 1.1, roughness: 0.95, metalness: 0.0 },
  hazard: { tex: 'hazard', uv: 1.6, roughness: 0.7, metalness: 0.3 },
  windowLit: { tex: 'windowLit', uv: 1, roughness: 0.4, metalness: 0.1, emissiveMap: true, emissiveIntensity: 1.5 },
  truck: { tex: 'metal', uv: 2, color: 0x59604a, roughness: 0.6, metalness: 0.5 },
  barrel: { tex: 'metal', uv: 1.2, color: 0xb03a2e, roughness: 0.5, metalness: 0.6 },
  blackMetal: { color: 0x24262b, roughness: 0.5, metalness: 0.8 },
  rubber: { color: 0x1c1c1e, roughness: 0.95, metalness: 0.0 },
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
    if (d.emissiveMap) {
      params.emissiveMap = params.map;
      params.emissive = new THREE.Color(0xffffff);
      params.emissiveIntensity = d.emissiveIntensity ?? 1;
    }
    const m = new THREE.MeshStandardMaterial(params);
    m.name = name;
    this.materials.set(name, m);
    return m;
  }

  uvScale(name) {
    return MATERIAL_DEFS[name]?.uv ?? 2;
  }

  _addMerged(geo, mat, matrix) {
    const g = geo.clone();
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
    if (uv && mat.map) scaleBoxUVs(geo, sx, sy, sz, uv);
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
    if (matName.startsWith('container') || matName === 'metal' || matName === 'metalDark' || matName === 'blackMetal' || matName === 'truck' || matName === 'barrel') return 'metal';
    if (matName === 'crate') return 'wood';
    if (matName === 'sandbag') return 'sand';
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
    if (uv && mat.map) scaleCylinderUVs(geo, r, h, uv);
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

    // lit window panes + door frames
    for (const op of ops) {
      if (op.lit) {
        const w = op.width * 0.94;
        const h = (op.top - op.bottom) * 0.94;
        const cy = (op.top + op.bottom) / 2;
        const geo = new THREE.PlaneGeometry(w, h);
        const mat = this.mat('windowLit');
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
    const mat = this.mat('barrel');
    const geo = new THREE.CylinderGeometry(0.36, 0.36, 1.05, 14, 1);
    scaleCylinderUVs(geo, 0.36, 1.05, 1.2);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(cx, 0.525, cz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);
    // rim rings
    const rimGeo = new THREE.TorusGeometry(0.36, 0.03, 6, 14);
    const rimMat = this.mat('metalDark');
    for (const y of [0.25, 0.8]) {
      const rim = new THREE.Mesh(rimGeo, rimMat);
      rim.rotation.x = Math.PI / 2;
      rim.position.set(cx, y, cz);
      this.group.add(rim);
    }
    // hazard label
    const label = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.3), this.mat('hazard'));
    label.position.set(cx, 0.55, cz + 0.365);
    this.group.add(label);

    const collider = this.physics.addCentered(cx, 0.525, cz, 0.72, 1.05, 0.72, 'barrel', 'metal');
    const barrel = { mesh, collider, pos: new THREE.Vector3(cx, 0.525, cz), health: 35, alive: true, group: this.group, rims: [] };
    collider.barrel = barrel;
    this.barrels.push(barrel);
    return barrel;
  }

  removeBarrel(barrel) {
    barrel.alive = false;
    this.group.remove(barrel.mesh);
    barrel.mesh.geometry.dispose();
    this.physics.removeCollider(barrel.collider);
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
  }
}

// ---------------------------------------------------------------------------

export function buildMap(scene, physics, textures, quality = 'high') {
  const b = new MapBuilder(scene, physics, textures);
  const rng = b.rng;

  // --- ground ---------------------------------------------------------------
  const groundGeo = new THREE.PlaneGeometry(76, 76);
  const groundTex = textures.get('asphalt', 18, 18);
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
  const B = 32; // inner bound
  const WH = 5.5;
  b.wallX(-B - 1, B + 1, -B - 0.5, 0, WH, 1, 'concreteDark');
  b.wallX(-B - 1, B + 1, B + 0.5, 0, WH, 1, 'concreteDark');
  b.wallZ(-B - 1, B + 1, -B - 0.5, 0, WH, 1, 'concreteDark');
  b.wallZ(-B - 1, B + 1, B + 0.5, 0, WH, 1, 'concreteDark');
  // buttresses + cap
  for (let i = -28; i <= 28; i += 8) {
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
  ], { thresholdSide: 1 });
  // north wall (z = HZ0)
  b.wallX(HX0, HX1, HZ0, 0, ROOF, T, 'concrete', [
    { at: 8, width: 2.4, bottom: 0, top: 2.6, door: true },
    { at: 0, width: 1.8, bottom: 1.1, top: 2.5 },
    { at: 4.5, width: 1.8, bottom: 1.1, top: 2.5, lit: true },
    { at: 0, width: 1.8, bottom: 4.3, top: 5.7, lit: true },
    { at: 4.5, width: 1.8, bottom: 4.3, top: 5.7 },
    { at: 9.5, width: 1.8, bottom: 4.3, top: 5.7, lit: true },
  ], { thresholdSide: -1 });
  // west wall (x = HX0)
  b.wallZ(HZ0, HZ1, HX0, 0, ROOF, T, 'concrete', [
    { at: -9, width: 1.8, bottom: 1.1, top: 2.5, lit: true },
    { at: -4, width: 1.8, bottom: 1.1, top: 2.5 },
    { at: -9, width: 1.8, bottom: 4.3, top: 5.7 },
    { at: -4, width: 1.8, bottom: 4.3, top: 5.7, lit: true },
  ], { thresholdSide: -1 });
  // east wall (x = HX1)
  b.wallZ(HZ0, HZ1, HX1, 0, ROOF, T, 'concrete', [
    { at: -9, width: 1.8, bottom: 1.1, top: 2.5 },
    { at: -4, width: 1.8, bottom: 1.1, top: 2.5, lit: true },
    { at: -9, width: 1.8, bottom: 4.3, top: 5.7, lit: true },
    { at: -4, width: 1.8, bottom: 4.3, top: 5.7 },
  ], { thresholdSide: 1 });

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

  // --- ground decals -------------------------------------------------------------------------
  const decalMat = (color, opacity, map) => new THREE.MeshBasicMaterial({
    color, transparent: true, opacity, map, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2,
  });
  const stainTex = textures.sprite('smoke');
  for (let i = 0; i < 14; i++) {
    const x = rand(-30, 30), z = rand(-30, 30);
    const s = rand(1.5, 4.5);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(s, s), decalMat(0x0a0a0c, rand(0.25, 0.5), stainTex));
    m.rotation.x = -Math.PI / 2;
    m.rotation.z = rand(0, Math.PI);
    m.position.set(x, 0.015, z);
    b.group.add(m);
  }
  // faded road lines
  const lineMat = decalMat(0xc9b45a, 0.4, null);
  for (const [x, z, w, l] of [[0, 12, 0.14, 10], [0, -20, 0.14, 8], [-20, 0, 10, 0.14], [16, 10, 0.14, 12], [24, -2, 0.14, 10]]) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, l), lineMat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.018, z);
    b.group.add(m);
  }
  // manholes
  const manholeMat = new THREE.MeshStandardMaterial({ color: 0x2e2f33, roughness: 0.6, metalness: 0.7 });
  for (const [x, z] of [[-3, 10], [14, -8], [-18, -10], [24, 20]]) {
    const m = new THREE.Mesh(new THREE.CircleGeometry(0.45, 16), manholeMat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.02, z);
    m.receiveShadow = true;
    b.group.add(m);
  }

  // --- dust motes ------------------------------------------------------------------------------
  const dustCount = 220;
  const dustGeo = new THREE.BufferGeometry();
  const dustPos = new Float32Array(dustCount * 3);
  const dustSeed = new Float32Array(dustCount);
  for (let i = 0; i < dustCount; i++) {
    dustPos[i * 3] = rand(-32, 32);
    dustPos[i * 3 + 1] = rand(0.4, 9);
    dustPos[i * 3 + 2] = rand(-32, 32);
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

  b.finalize();

  // --- navigation grid ---------------------------------------------------------------------
  const navGrid = new NavGrid(-B, -B, B, B, 1);
  navGrid.build(physics.colliders, { agentRadius: 0.45, agentHeight: 1.8, stepHeight: 0.5 });

  const spawnPoints = [
    { x: -29, z: 28 }, { x: 0, z: 29 }, { x: 28, z: 28 }, { x: 29, z: 2 },
    { x: 28, z: -28 }, { x: 8, z: -29 }, { x: -12, z: -29 }, { x: -29, z: -14 },
    { x: -29, z: 2 }, { x: 16, z: 27 }, { x: -18, z: 27 }, { x: 27, z: 13 },
  ];

  return {
    group: b.group,
    barrels: b.barrels,
    navGrid,
    spawnPoints,
    playerSpawn: { x: 0, z: 24, yaw: 0 },
    bounds: { min: -B, max: B },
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
        if (pos.array[i * 3] > 33) pos.array[i * 3] = -33;
        if (pos.array[i * 3 + 1] > 9.5) pos.array[i * 3 + 1] = 0.4;
        if (pos.array[i * 3 + 1] < 0.3) pos.array[i * 3 + 1] = 9;
      }
      pos.needsUpdate = true;
    },
  };
}
