// ---------------------------------------------------------------------------
// Enemy — a procedural soldier with a finite-state-machine brain
// (patrol / alert / chase / attack / search / dead), grid-A* navigation,
// line-of-sight perception, burst-fire combat and a death animation.
//
// Models are built once per type as a template (geometry merged per material
// inside each animated joint to keep draw calls low), then instantiated per
// enemy with cloned materials so hit-flashes are per-enemy. Limbs are two
// segment (thigh/shin, upper arm/forearm) for proper walk cycles.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { clamp, damp, rand, angleDelta } from '../core/utils.js';

export const ENEMY_TYPES = {
  grunt: {
    id: 'grunt', label: 'GRUNT', hp: 100, speed: 3.15, scale: 1.0,
    uniform: 0x7d8268, vest: 0x4d5344, skin: 0x8a6a52, camo: 'green',
    visorGlow: 0x2a3a24, accent: null,
    weapon: 'rifle', damage: 9, burst: 4, burstGap: 0.115, cooldown: [0.75, 1.35],
    viewRange: 52, preferredRange: [10, 30], spread: 0.03, reaction: 0.42,
    score: 100, turnSpeed: 5.5, tracer: 0xff8866,
  },
  rusher: {
    id: 'rusher', label: 'RUSHER', hp: 75, speed: 4.5, scale: 0.94,
    uniform: 0x8f4c42, vest: 0x453634, skin: 0x8a6a52, camo: 'tan',
    visorGlow: 0x4a1a12, accent: 0x9e2b1e,
    weapon: 'smg', damage: 5.5, burst: 6, burstGap: 0.085, cooldown: [0.5, 0.95],
    viewRange: 44, preferredRange: [3, 13], spread: 0.045, reaction: 0.28,
    score: 150, turnSpeed: 7.5, tracer: 0xff7755,
  },
  heavy: {
    id: 'heavy', label: 'HEAVY', hp: 240, speed: 2.25, scale: 1.18,
    uniform: 0x4d5c48, vest: 0x343c30, skin: 0x7a5a44, camo: 'black',
    visorGlow: 0x1a2a3a, accent: null,
    weapon: 'heavy', damage: 11, burst: 8, burstGap: 0.1, cooldown: [1.0, 1.7],
    viewRange: 58, preferredRange: [14, 36], spread: 0.038, reaction: 0.55,
    score: 300, turnSpeed: 3.8, tracer: 0xffaa66,
  },
  marksman: {
    id: 'marksman', label: 'MARKSMAN', hp: 90, speed: 2.6, scale: 1.0,
    uniform: 0x5c626a, vest: 0x434a52, skin: 0x8a6a52, camo: 'gray',
    visorGlow: 0x3a2a10, accent: null,
    weapon: 'marksman', damage: 24, burst: 1, burstGap: 0.2, cooldown: [1.7, 2.8],
    viewRange: 68, preferredRange: [24, 48], spread: 0.014, reaction: 0.65,
    score: 250, turnSpeed: 3.6, tracer: 0xff3322,
  },
  juggernaut: {
    id: 'juggernaut', label: 'JUGGERNAUT', hp: 900, speed: 1.9, scale: 1.35,
    uniform: 0x413c36, vest: 0x2e2a26, skin: 0x7a5a44, camo: 'black',
    visorGlow: 0x5a1a0a, accent: 0xb03a2e,
    weapon: 'heavy', damage: 14, burst: 12, burstGap: 0.08, cooldown: [0.9, 1.4],
    viewRange: 60, preferredRange: [8, 26], spread: 0.05, reaction: 0.5,
    score: 1000, turnSpeed: 2.8, tracer: 0xff5533, boss: true,
  },
};

let _enemyId = 0;

/** True when a smoke cloud blocks the segment a->b (segment-sphere test). */
function smokeBlocksSegment(a, b, clouds) {
  const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
  const len2 = abx * abx + aby * aby + abz * abz;
  if (len2 < 0.0001) return false;
  for (const c of clouds) {
    if (c.radius < 1.2) continue;
    const cx = c.center.x - a.x, cy = c.center.y - a.y, cz = c.center.z - a.z;
    let t = (cx * abx + cy * aby + cz * abz) / len2;
    t = clamp(t, 0, 1);
    const dx = cx - abx * t, dy = cy - aby * t, dz = cz - abz * t;
    const r = c.radius * 0.8;
    if (dx * dx + dy * dy + dz * dz < r * r) return true;
  }
  return false;
}

// --- geometry merging helper -------------------------------------------------

/** Collects geometries per material inside one animated joint, merges at build. */
class PartBuilder {
  constructor() { this.buckets = new Map(); }

  add(geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
      new THREE.Vector3(1, 1, 1)
    );
    g.applyMatrix4(m);
    if (!this.buckets.has(mat)) this.buckets.set(mat, []);
    this.buckets.get(mat).push(g);
    return this;
  }

  box(w, h, d, mat, x, y, z, rx = 0, ry = 0, rz = 0) {
    return this.add(new THREE.BoxGeometry(w, h, d), mat, x, y, z, rx, ry, rz);
  }

  rbox(w, h, d, r, mat, x, y, z, rx = 0, ry = 0, rz = 0) {
    const rr = Math.max(1e-4, Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4));
    return this.add(new RoundedBoxGeometry(w, h, d, 2, rr), mat, x, y, z, rx, ry, rz);
  }

  cyl(rTop, rBot, h, seg, mat, x, y, z, rx = 0, ry = 0, rz = 0) {
    return this.add(new THREE.CylinderGeometry(rTop, rBot, h, seg), mat, x, y, z, rx, ry, rz);
  }

  sphere(r, mat, x, y, z, sx = 1, sy = 1, sz = 1) {
    const g = new THREE.SphereGeometry(r, 10, 8);
    g.scale(sx, sy, sz);
    return this.add(g, mat, x, y, z);
  }

  build(parent) {
    for (const [mat, geos] of this.buckets) {
      const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
      if (geos.length > 1) for (const g of geos) g.dispose();
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      parent.add(mesh);
    }
    this.buckets.clear();
  }
}

// --- weapon models (held in the right hand, barrel along +Z) ------------------

function buildGun(b, type, M) {
  const w = type.weapon;
  if (w === 'smg') {
    b.box(0.05, 0.07, 0.24, M.gunmetal, 0, 0.02, 0.10);           // receiver
    b.box(0.042, 0.05, 0.12, M.polymer, 0, 0.015, 0.28);          // handguard
    b.cyl(0.011, 0.011, 0.10, 8, M.gunmetal, 0, 0.025, 0.36, Math.PI / 2); // barrel
    b.cyl(0.024, 0.024, 0.16, 10, M.polymer, 0, 0.025, 0.47, Math.PI / 2); // suppressor
    b.box(0.035, 0.06, 0.05, M.polymer, 0, -0.045, 0.06, -0.25);  // grip
    b.box(0.038, 0.16, 0.05, M.gunmetal, 0, -0.09, 0.16, 0.1);    // magazine
    b.box(0.03, 0.03, 0.14, M.polymer, 0, -0.01, -0.06);          // folded stock
    b.box(0.02, 0.025, 0.16, M.gunmetal, 0, 0.062, 0.12);         // top rail
    b.box(0.014, 0.035, 0.02, M.gunmetal, 0, 0.085, 0.30);        // front sight
    b.box(0.03, 0.03, 0.02, M.gunmetal, 0, 0.085, 0.02);          // rear sight
    return 0.56; // muzzle z
  }
  if (w === 'heavy') {
    b.box(0.07, 0.09, 0.34, M.gunmetal, 0, 0.02, 0.14);           // receiver
    b.box(0.06, 0.07, 0.20, M.polymer, 0, 0.015, 0.38);           // handguard
    b.cyl(0.016, 0.016, 0.34, 8, M.gunmetal, 0, 0.03, 0.60, Math.PI / 2); // long barrel
    b.cyl(0.026, 0.026, 0.08, 10, M.gunmetal, 0, 0.03, 0.79, Math.PI / 2); // brake
    b.cyl(0.075, 0.075, 0.09, 12, M.polymer, 0, -0.075, 0.20, Math.PI / 2); // drum mag
    b.box(0.04, 0.07, 0.06, M.polymer, 0, -0.05, 0.02, -0.25);    // grip
    b.box(0.045, 0.08, 0.18, M.polymer, 0, 0.0, -0.10);           // stock
    // bipod
    b.box(0.012, 0.16, 0.012, M.gunmetal, -0.03, -0.08, 0.52, 0, 0, 0.35);
    b.box(0.012, 0.16, 0.012, M.gunmetal, 0.03, -0.08, 0.52, 0, 0, -0.35);
    b.box(0.024, 0.03, 0.20, M.gunmetal, 0, 0.075, 0.16);         // rail
    b.box(0.05, 0.05, 0.06, M.polymer, 0, 0.10, 0.10);            // optic body
    return 0.86;
  }
  if (w === 'marksman') {
    b.box(0.05, 0.07, 0.30, M.gunmetal, 0, 0.02, 0.12);           // receiver
    b.box(0.045, 0.055, 0.22, M.polymer, 0, 0.015, 0.36);         // handguard
    b.cyl(0.012, 0.012, 0.40, 8, M.gunmetal, 0, 0.028, 0.62, Math.PI / 2); // long barrel
    b.cyl(0.02, 0.02, 0.07, 10, M.gunmetal, 0, 0.028, 0.84, Math.PI / 2);  // brake
    b.box(0.035, 0.06, 0.05, M.polymer, 0, -0.045, 0.04, -0.25);  // grip
    b.box(0.038, 0.12, 0.05, M.gunmetal, 0, -0.07, 0.16, 0.08);   // magazine
    b.box(0.04, 0.07, 0.22, M.polymer, 0, -0.005, -0.12);         // stock
    b.box(0.04, 0.04, 0.10, M.polymer, 0, -0.03, 0.40);           // cheek rest
    // scope
    b.cyl(0.022, 0.022, 0.20, 10, M.polymer, 0, 0.095, 0.14, Math.PI / 2);
    b.cyl(0.028, 0.028, 0.03, 10, M.gunmetal, 0, 0.095, 0.25, Math.PI / 2);
    b.cyl(0.026, 0.026, 0.03, 10, M.gunmetal, 0, 0.095, 0.03, Math.PI / 2);
    b.box(0.015, 0.03, 0.02, M.gunmetal, 0, 0.065, 0.08);
    b.box(0.015, 0.03, 0.02, M.gunmetal, 0, 0.065, 0.20);
    // bipod folded
    b.box(0.012, 0.12, 0.012, M.gunmetal, -0.025, -0.05, 0.50, 0, 0, 0.3);
    b.box(0.012, 0.12, 0.012, M.gunmetal, 0.025, -0.05, 0.50, 0, 0, -0.3);
    return 0.90;
  }
  // rifle (grunt default)
  b.box(0.055, 0.075, 0.30, M.gunmetal, 0, 0.02, 0.12);           // receiver
  b.box(0.048, 0.06, 0.18, M.polymer, 0, 0.015, 0.34);            // handguard
  b.cyl(0.012, 0.012, 0.26, 8, M.gunmetal, 0, 0.028, 0.54, Math.PI / 2); // barrel
  b.cyl(0.02, 0.02, 0.06, 10, M.gunmetal, 0, 0.028, 0.69, Math.PI / 2);  // brake
  b.box(0.038, 0.065, 0.05, M.polymer, 0, -0.045, 0.04, -0.25);   // grip
  b.box(0.04, 0.14, 0.055, M.gunmetal, 0, -0.08, 0.17, 0.15);     // magazine
  b.box(0.04, 0.07, 0.18, M.polymer, 0, 0.0, -0.10);              // stock
  b.box(0.026, 0.026, 0.24, M.gunmetal, 0, 0.068, 0.16);          // top rail
  b.box(0.016, 0.04, 0.02, M.gunmetal, 0, 0.095, 0.40);           // front sight
  b.box(0.034, 0.034, 0.02, M.gunmetal, 0, 0.095, 0.04);          // rear sight
  return 0.74;
}

// --- soldier template ----------------------------------------------------------

/**
 * Adds a subtle view-dependent rim term to a standard material via shader
 * injection. Depth testing is untouched, so the rim never shows through
 * solid objects. customProgramCacheKey keeps program caching correct.
 */
function applyRimLight(material, r, g, b, power = 3.0) {
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
       float rimFactor = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), ${power.toFixed(1)});
       totalEmissiveRadiance += vec3(${r.toFixed(3)}, ${g.toFixed(3)}, ${b.toFixed(3)}) * rimFactor;`
    );
  };
  material.customProgramCacheKey = () => `rim:${r},${g},${b},${power}`;
}

const templateCache = new Map();

function buildSoldierTemplate(type, textures) {
  if (templateCache.has(type.id)) return templateCache.get(type.id);

  const camoTex = textures ? textures.get('camo', 1, 1, type.camo || 'green') : null;
  const M = {
    uniform: new THREE.MeshStandardMaterial({
      color: camoTex ? 0xffffff : type.uniform, map: camoTex, roughness: 0.93, metalness: 0.02,
      emissive: camoTex ? 0xffffff : type.uniform, emissiveMap: camoTex || null,
      emissiveIntensity: 0.28,
    }),
    vest: new THREE.MeshStandardMaterial({ color: type.vest, roughness: 0.85, metalness: 0.08,
      emissive: type.vest, emissiveIntensity: 0.42 }),
    skin: new THREE.MeshStandardMaterial({ color: type.skin, roughness: 0.9 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x2e3138, roughness: 0.7, metalness: 0.3,
      emissive: 0x2e3138, emissiveIntensity: 0.42 }),
    rubber: new THREE.MeshStandardMaterial({ color: 0x222226, roughness: 0.95 }),
    gunmetal: new THREE.MeshStandardMaterial({ color: 0x3a3d45, roughness: 0.4, metalness: 0.8 }),
    polymer: new THREE.MeshStandardMaterial({ color: 0x2a2d33, roughness: 0.75, metalness: 0.2 }),
    webbing: new THREE.MeshStandardMaterial({ color: 0x7a7360, roughness: 0.95,
      emissive: 0x7a7360, emissiveIntensity: 0.30 }),
    visor: new THREE.MeshStandardMaterial({
      color: 0x0a0c10, roughness: 0.25, metalness: 0.6,
      emissive: type.visorGlow ?? 0x223344, emissiveIntensity: 0.7,
      name: 'visor',
    }),
    accent: new THREE.MeshStandardMaterial({
      color: type.accent ?? 0x333333, roughness: 0.8,
      emissive: type.accent ?? 0x000000, emissiveIntensity: 0.3,
    }),
    // light fabric panels (helmet + upper arms): high-visibility khaki that
    // contrasts with the dark vest and shadowed ground. A subtle cool rim
    // separates soldiers from dark backgrounds. Vests stay dark.
    panel: new THREE.MeshStandardMaterial({ color: 0xb5ab8e, roughness: 0.92, metalness: 0.02,
      emissive: 0xb5ab8e, emissiveIntensity: 0.22 }),
  };
  applyRimLight(M.panel, 0.09, 0.14, 0.26, 3.0);
  M.panel.userData.flash = true;
  for (const k of ['uniform', 'vest', 'dark', 'skin', 'webbing']) M[k].userData.flash = true;

  const g = new THREE.Group();
  const heavy = type.id === 'heavy';
  const rusher = type.id === 'rusher';
  const marksman = type.id === 'marksman';

  // --- legs: thigh group -> shin group (knee) ---
  for (const side of [-1, 1]) {
    const leg = new THREE.Group();
    leg.name = side < 0 ? 'legL' : 'legR';
    leg.position.set(side * 0.11, 0.92, 0);
    g.add(leg);
    const lb = new PartBuilder();
    lb.rbox(0.17, 0.42, 0.20, 0.035, M.uniform, 0, -0.21, 0);         // thigh
    lb.rbox(0.16, 0.11, 0.07, 0.02, M.dark, 0, -0.40, 0.10);          // knee pad
    lb.box(0.165, 0.018, 0.075, M.webbing, 0, -0.37, 0.101);          // knee strap
    lb.box(0.165, 0.018, 0.075, M.webbing, 0, -0.43, 0.101);          // knee strap
    lb.rbox(0.05, 0.13, 0.11, 0.015, M.webbing, side * 0.095, -0.20, 0.01); // cargo pocket
    lb.box(0.055, 0.03, 0.115, M.dark, side * 0.095, -0.14, 0.01);    // pocket flap
    if (heavy) lb.rbox(0.19, 0.20, 0.23, 0.03, M.vest, 0, -0.20, 0);  // thigh armor
    if (side > 0) {                                                    // drop holster (right)
      lb.rbox(0.07, 0.16, 0.09, 0.015, M.dark, 0.11, -0.28, 0.03);
      lb.box(0.03, 0.06, 0.04, M.gunmetal, 0.11, -0.20, 0.05);
    }
    lb.build(leg);

    const shin = new THREE.Group();
    shin.name = side < 0 ? 'shinL' : 'shinR';
    shin.position.set(0, -0.44, 0);
    leg.add(shin);
    const sb = new PartBuilder();
    sb.rbox(0.15, 0.38, 0.17, 0.03, M.uniform, 0, -0.19, 0);          // shin
    sb.rbox(0.17, 0.11, 0.28, 0.025, M.dark, 0, -0.40, 0.05);         // boot
    sb.box(0.18, 0.035, 0.30, M.rubber, 0, -0.455, 0.05);             // sole
    sb.rbox(0.16, 0.06, 0.10, 0.02, M.dark, 0, -0.33, 0.09);          // boot toe cap
    sb.box(0.10, 0.015, 0.02, M.webbing, 0, -0.365, 0.185);           // boot lace
    sb.box(0.10, 0.015, 0.02, M.webbing, 0, -0.395, 0.19);            // boot lace
    sb.build(shin);
  }

  // --- torso group (twists during walk; carries head + arms) ---
  const torso = new THREE.Group();
  torso.name = 'torso';
  g.add(torso);
  const tb = new PartBuilder();
  tb.rbox(0.36, 0.16, 0.24, 0.03, M.uniform, 0, 0.99, 0);             // pelvis
  tb.rbox(0.38, 0.07, 0.26, 0.02, M.dark, 0, 1.07, 0);                // belt
  tb.box(0.06, 0.05, 0.02, M.gunmetal, 0, 1.07, 0.14);                // buckle
  tb.rbox(0.42, 0.40, 0.25, 0.04, M.uniform, 0, 1.29, 0);             // torso
  tb.rbox(0.46, 0.34, 0.30, 0.04, M.vest, 0, 1.31, 0);                // plate carrier
  tb.rbox(0.34, 0.26, 0.05, 0.02, M.vest, 0, 1.31, 0.17);             // front plate
  for (let i = 0; i < 3; i++) {                                       // MOLLE rows
    tb.box(0.30, 0.016, 0.012, M.webbing, 0, 1.225 + i * 0.06, 0.198);
  }
  tb.rbox(0.05, 0.20, 0.27, 0.02, M.vest, -0.25, 1.24, 0);            // cummerbund L
  tb.rbox(0.05, 0.20, 0.27, 0.02, M.vest, 0.25, 1.24, 0);             // cummerbund R
  for (const px of [-0.13, 0, 0.13]) {
    tb.rbox(0.10, 0.12, 0.06, 0.015, M.dark, px, 1.20, 0.20);         // mag pouches
    tb.box(0.08, 0.02, 0.065, M.webbing, px, 1.245, 0.20);            // pouch flap
  }
  tb.rbox(0.16, 0.07, 0.05, 0.012, M.dark, 0, 1.42, 0.19);            // admin pouch
  tb.rbox(0.07, 0.10, 0.08, 0.015, M.webbing, -0.21, 1.00, 0.05);     // belt pouch L
  tb.rbox(0.07, 0.10, 0.08, 0.015, M.webbing, 0.21, 1.00, 0.05);      // belt pouch R
  tb.rbox(0.13, 0.11, 0.07, 0.02, M.dark, 0.10, 0.99, -0.15);         // dump pouch
  tb.rbox(0.07, 0.13, 0.05, 0.012, M.dark, -0.18, 1.38, 0.17);        // radio
  tb.cyl(0.007, 0.007, 0.24, 5, M.dark, -0.18, 1.56, 0.17);           // antenna
  tb.sphere(0.013, M.rubber, -0.18, 1.685, 0.17);                     // antenna tip
  for (const side of [-1, 1]) {
    tb.rbox(0.13, 0.09, 0.22, 0.025, M.vest, side * 0.26, 1.47, 0);   // shoulder pads
    tb.box(0.05, 0.26, 0.02, M.dark, side * 0.12, 1.33, 0.16);        // vest straps
  }
  if (heavy) {
    tb.rbox(0.34, 0.40, 0.20, 0.03, M.vest, 0, 1.28, -0.22);          // big backpack
    tb.rbox(0.19, 0.07, 0.26, 0.02, M.dark, -0.28, 1.50, 0);          // extra shoulder armor
    tb.rbox(0.19, 0.07, 0.26, 0.02, M.dark, 0.28, 1.50, 0);
    tb.rbox(0.30, 0.10, 0.32, 0.025, M.vest, 0, 1.13, 0);             // groin plate
    tb.rbox(0.09, 0.12, 0.06, 0.015, M.webbing, -0.20, 1.38, 0.15, 0, 0.3, 0); // chest pouch
    tb.rbox(0.09, 0.12, 0.06, 0.015, M.webbing, 0.20, 1.38, 0.15, 0, -0.3, 0); // chest pouch
  } else if (!rusher) {
    tb.rbox(0.30, 0.32, 0.15, 0.03, M.vest, 0, 1.28, -0.20);          // backpack
    tb.rbox(0.24, 0.10, 0.17, 0.02, M.dark, 0, 1.10, -0.21);          // pack lower pouch
  }
  if (marksman) {
    tb.rbox(0.10, 0.14, 0.06, 0.015, M.dark, 0.18, 1.36, -0.17);      // spotter radio
    tb.cyl(0.045, 0.045, 0.28, 8, M.webbing, 0, 1.47, -0.20, 0, 0, Math.PI / 2); // bedroll
  }
  tb.build(torso);

  // --- head ---
  const head = new THREE.Group();
  head.name = 'head';
  head.position.set(0, 1.56, 0);
  torso.add(head);
  const hb = new PartBuilder();
  hb.cyl(0.05, 0.06, 0.08, 8, M.skin, 0, -0.03, 0);                   // neck
  hb.cyl(0.065, 0.075, 0.07, 8, M.uniform, 0, -0.045, 0);             // neck gaiter
  hb.box(0.19, 0.20, 0.20, M.dark, 0, 0.08, 0);                       // balaclava head
  hb.box(0.16, 0.07, 0.17, M.skin, 0, 0.015, 0.02);                   // jaw / face
  if (rusher) {
    hb.box(0.21, 0.07, 0.22, M.vest, 0, 0.19, 0);                     // cap
    hb.box(0.20, 0.02, 0.10, M.vest, 0, 0.16, 0.15);                  // cap brim
    hb.box(0.215, 0.03, 0.225, M.panel, 0, 0.222, 0);                 // light cap panel
  } else if (marksman) {
    hb.cyl(0.17, 0.19, 0.05, 10, M.uniform, 0, 0.17, 0);              // boonie brim
    hb.sphere(0.12, M.uniform, 0, 0.20, 0, 1, 0.65, 1);               // boonie dome
    hb.cyl(0.155, 0.165, 0.035, 10, M.panel, 0, 0.215, 0);            // light boonie band
  } else {
    hb.sphere(0.135, M.vest, 0, 0.17, -0.01, 1.05, 0.8, 1.1);         // helmet dome
    hb.box(0.27, 0.035, 0.29, M.dark, 0, 0.135, 0);                   // helmet band
    hb.box(0.025, 0.03, 0.16, M.dark, -0.135, 0.115, 0);              // side rail L
    hb.box(0.025, 0.03, 0.16, M.dark, 0.135, 0.115, 0);               // side rail R
    hb.box(0.05, 0.05, 0.04, M.dark, 0, 0.21, 0.13);                  // NVG mount
    if (heavy) hb.box(0.29, 0.05, 0.31, M.dark, 0, 0.16, 0);          // heavy helmet rim
    // light fabric identification panels on the helmet
    hb.box(0.02, 0.075, 0.15, M.panel, -0.132, 0.175, -0.01);         // side panel L
    hb.box(0.02, 0.075, 0.15, M.panel, 0.132, 0.175, -0.01);          // side panel R
    hb.box(0.10, 0.05, 0.02, M.panel, 0, 0.175, -0.15);               // rear panel
  }
  hb.box(0.20, 0.055, 0.035, M.dark, 0, 0.095, 0.105);                // goggle frame
  hb.box(0.075, 0.04, 0.02, M.visor, -0.05, 0.095, 0.125);            // lens L
  hb.box(0.075, 0.04, 0.02, M.visor, 0.05, 0.095, 0.125);             // lens R
  hb.box(0.05, 0.08, 0.06, M.dark, 0.115, 0.08, 0);                   // headset
  hb.box(0.015, 0.015, 0.09, M.dark, 0.07, 0.03, 0.09, 0, 0.5, 0);    // mic boom
  hb.build(head);

  // --- arms: shoulder group -> forearm group (elbow) ---
  for (const side of [-1, 1]) {
    const arm = new THREE.Group();
    arm.name = side < 0 ? 'armL' : 'armR';
    arm.position.set(side * 0.28, 1.42, 0);
    torso.add(arm);
    const ab = new PartBuilder();
    ab.sphere(0.075, M.uniform, 0, 0, 0);                             // shoulder
    ab.rbox(0.12, 0.24, 0.14, 0.03, M.uniform, 0, -0.14, 0);          // upper arm
    ab.rbox(0.11, 0.07, 0.12, 0.02, M.dark, 0, -0.27, -0.01);         // elbow pad
    if (rusher && side < 0) ab.box(0.125, 0.05, 0.145, M.accent, 0, -0.08, 0); // armband
    if (heavy) ab.box(0.14, 0.14, 0.16, M.vest, 0, -0.10, 0);         // arm armor
    // light fabric panel band on the upper arm (both sides)
    if (heavy) ab.box(0.145, 0.045, 0.165, M.panel, 0, -0.19, 0);
    else if (rusher && side < 0) ab.box(0.125, 0.045, 0.145, M.panel, 0, -0.15, 0);
    else ab.box(0.125, 0.05, 0.145, M.panel, 0, -0.10, 0);
    ab.build(arm);

    const fore = new THREE.Group();
    fore.name = side < 0 ? 'foreL' : 'foreR';
    fore.position.set(0, -0.30, 0);
    arm.add(fore);
    const fb = new PartBuilder();
    fb.rbox(0.10, 0.22, 0.12, 0.025, M.uniform, 0, -0.11, 0);         // forearm
    fb.rbox(0.11, 0.05, 0.13, 0.015, M.dark, 0, -0.21, 0);            // cuff
    fb.rbox(0.09, 0.09, 0.10, 0.02, M.dark, 0, -0.27, 0.01);          // glove
    fb.box(0.08, 0.035, 0.05, M.dark, 0, -0.30, 0.06);                // fingers
    for (let i = 0; i < 3; i++) {                                     // finger ridges
      fb.box(0.014, 0.03, 0.02, M.rubber, -0.024 + i * 0.024, -0.30, 0.088);
    }
    fb.box(0.07, 0.03, 0.06, M.gunmetal, 0, -0.25, 0.055);            // knuckle plate
    fb.build(fore);
  }

  // --- gun in the right hand ---
  const gun = new THREE.Group();
  gun.name = 'gun';
  gun.position.set(0, -0.27, 0.04);
  const foreR = g.getObjectByName('foreR');
  foreR.add(gun);
  const gb = new PartBuilder();
  const muzzleZ = buildGun(gb, type, M);
  gb.build(gun);
  const muzzle = new THREE.Object3D();
  muzzle.name = 'muzzle';
  muzzle.position.set(0, 0.028, muzzleZ);
  gun.add(muzzle);

  // default pose: low-ready (animation system overrides per state)
  const armR = g.getObjectByName('armR');
  const armL = g.getObjectByName('armL');
  armR.rotation.x = -0.55;
  g.getObjectByName('foreR').rotation.x = -0.35;
  armL.rotation.x = -0.35;
  g.getObjectByName('foreL').rotation.x = -0.5;
  gun.rotation.x = 0.9 - 0.5; // roughly level-ish at low ready

  // --- hitboxes (invisible but raycastable; positions unchanged from v1) ---
  const hitMat = new THREE.MeshBasicMaterial({ visible: false });
  const addHitbox = (w, h, d, y, part) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), hitMat);
    m.position.set(0, y, 0);
    m.userData.part = part;
    m.name = `hit_${part}`;
    g.add(m);
  };
  addHitbox(0.3, 0.3, 0.32, 1.62, 'head');
  addHitbox(0.56, 0.66, 0.4, 1.2, 'body');
  addHitbox(0.66, 0.92, 0.34, 0.46, 'limbs');

  g.scale.setScalar(type.scale);
  const tpl = { group: g };
  templateCache.set(type.id, tpl);
  return tpl;
}

/** Clone the template; materials are cloned per enemy (shared via a map). */
function instantiateSoldier(type, textures) {
  const tpl = buildSoldierTemplate(type, textures);
  const group = tpl.group.clone(true);
  const matMap = new Map();
  const flashMats = [];
  group.traverse((o) => {
    if (o.isMesh && o.material) {
      if (!matMap.has(o.material)) {
        const c = o.material.clone();
        c.userData.flash = !!o.material.userData.flash;
        if (c.emissive) c.userData.baseEmissive = c.emissive.clone();
        // Material.copy() does not carry shader injections — restore them
        if (o.material.onBeforeCompile) {
          c.onBeforeCompile = o.material.onBeforeCompile;
          c.customProgramCacheKey = o.material.customProgramCacheKey;
        }
        if (c.userData.flash) flashMats.push(c);
        matMap.set(o.material, c);
      }
      o.material = matMap.get(o.material);
    }
  });
  // subtle per-enemy variation so squads don't look cloned
  for (const [src, c] of matMap) {
    if (src.userData.flash && c.color) {
      const v = 0.9 + Math.random() * 0.2;
      c.color.multiplyScalar(v);
      if (c.emissive && c.emissiveIntensity > 0) c.emissiveIntensity *= 0.8 + Math.random() * 0.4;
    }
  }
  const get = (n) => group.getObjectByName(n);
  const hitboxes = [];
  group.traverse((o) => { if (o.userData.part) hitboxes.push(o); });
  // visor material clone (used for the alert windup pulse)
  let visorMat = null;
  for (const m of matMap.values()) if (m.name === 'visor') { visorMat = m; break; }
  return {
    group,
    flashMats,
    mats: [...matMap.values()],
    visorMat,
    torso: get('torso'),
    legL: get('legL'), legR: get('legR'),
    shinL: get('shinL'), shinR: get('shinR'),
    armL: get('armL'), armR: get('armR'),
    foreL: get('foreL'), foreR: get('foreR'),
    head: get('head'), gun: get('gun'), muzzle: get('muzzle'),
    hitboxes,
  };
}

// --- aim / pose constants -------------------------------------------------------

const POSE = {
  aim: { armR: -1.18, foreR: -0.18, armL: -1.08, armLz: 0.26, foreL: -0.48, armRz: 0 },
  ready: { armR: -0.55, foreR: -0.35, armL: -0.35, armLz: 0.05, foreL: -0.5, armRz: 0 },
};

export class Enemy {
  constructor(type, position, ctx) {
    this.id = ++_enemyId;
    this.type = type;
    this.ctx = ctx; // { scene, physics, navGrid, audio, effects, player, manager, textures, time }
    this.maxHp = type.hp;
    this.hp = type.hp;
    this.alive = true;
    this.state = 'patrol';
    this.stateT = 0;
    this._farTick = 0;   // stage 8: distant-animation throttle phase
    this._animDebt = 0;  // accumulated dt while throttled

    this.position = position.clone();
    this.position.y = 0.05;
    this.velocity = new THREE.Vector3();
    this.body = {
      pos: this.position, vel: this.velocity,
      radius: 0.38 * type.scale, height: 1.8 * type.scale,
      stepHeight: 0.5, onGround: false,
    };
    this.yaw = rand(0, Math.PI * 2);
    this.aimYaw = this.yaw;

    const model = instantiateSoldier(type, ctx.textures);
    this.model = model;
    this.group = model.group;
    this.group.position.copy(this.position);
    ctx.scene.add(this.group);
    for (const hb of model.hitboxes) hb.userData.enemy = this;

    // perception
    this.canSeePlayer = false;
    this.lastKnownPos = null;
    this.lastSeenTime = -99;
    this.aimTime = 0;
    this._perceptionTimer = rand(0, 0.15);

    // pathing
    this.path = null;
    this.pathIndex = 0;
    this.repathTimer = 0;
    this.stuckTimer = 0;
    this._lastPos = this.position.clone();

    // combat
    this.burstLeft = 0;
    this.burstTimer = 0;
    this.cooldownTimer = rand(0.3, 1.0);
    this.strafeDir = Math.random() > 0.5 ? 1 : -1;
    this.strafeTimer = rand(0.8, 1.8);
    this.flinchT = 0;
    this.flashT = 0;
    this.spawnProtect = 0.6;
    this.lastShotTime = -99;
    this.lastWeaponId = 'rifle';
    // cover behavior (stage 7): claimed cover point + movement state
    this.coverPoint = null;

    // animation
    this.walkPhase = rand(0, Math.PI * 2);
    this.deathT = 0;
    this.removeMe = false;

    // patrol
    this.patrolWait = rand(0, 1);
    this._pickPatrolPoint();
  }

  get eyePos() {
    return new THREE.Vector3(this.position.x, this.position.y + 1.55 * this.type.scale, this.position.z);
  }

  get forward() {
    return new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
  }

  _pickPatrolPoint() {
    const nav = this.ctx.navGrid;
    const minX = nav.minX + 2, minZ = nav.minZ + 2;
    const maxX = nav.minX + nav.cols * nav.cell - 2;
    const maxZ = nav.minZ + nav.rows * nav.cell - 2;
    for (let i = 0; i < 12; i++) {
      const x = rand(minX, maxX), z = rand(minZ, maxZ);
      if (!nav.isBlockedWorld(x, z) && Math.hypot(x - this.position.x, z - this.position.z) > 6) {
        this.patrolPoint = { x, z };
        this.path = null;
        return;
      }
    }
    this.patrolPoint = { x: this.position.x + rand(-5, 5), z: this.position.z + rand(-5, 5) };
    this.path = null;
  }

  /** Called by the manager when the player fires unsuppressed nearby. */
  hearGunshot(pos) {
    if (!this.alive) return;
    if (this.state === 'patrol' || this.state === 'search') {
      this.lastKnownPos = { x: pos.x, z: pos.z };
      this._setState('search');
    } else if (this.state === 'chase' || this.state === 'attack') {
      if (!this.canSeePlayer) this.lastKnownPos = { x: pos.x, z: pos.z };
    }
  }

  _setState(s) {
    if (this.state === s) return;
    this.state = s;
    this.stateT = 0;
    if (s === 'chase' || s === 'search') this.path = null;
    if (s === 'attack') {
      this.burstLeft = 0;
      this.cooldownTimer = rand(0.15, 0.4);
      // cover is claimed between bursts (see _updateCombat), not on entry,
      // so soldiers engage immediately when they first see the player
    }
    if (s === 'alert') {
      this.aimTime = 0;
      this.ctx.audio.enemyAlert(this.ctx.audio.spatial(this.position, this.ctx.player));
    }
  }

  update(dt, time, far = false) {
    if (!this.alive) {
      this._updateDeath(dt);
      return;
    }
    this.stateT += dt;
    if (this.spawnProtect > 0) this.spawnProtect -= dt;
    if (this.flinchT > 0) this.flinchT -= dt;

    // hit flash decay
    if (this.flashT > 0) {
      this.flashT -= dt;
      const k = Math.max(0, this.flashT / 0.18);
      for (const m of this.model.flashMats) m.emissive.setRGB(k * 0.9, k * 0.08, k * 0.04);
      if (this.flashT <= 0) for (const m of this.model.flashMats) if (m.userData.baseEmissive) m.emissive.copy(m.userData.baseEmissive); else m.emissive.setRGB(0, 0, 0);
    }

    this._updatePerception(dt);
    this._updateBrain(dt);
    this._updateMovement(dt);
    this._updateCombat(dt);

    // stage 8: enemies far from the player animate at half rate.
    // Debt accumulation keeps the animation frame-rate independent.
    this._farTick = (this._farTick + 1) & 1;
    if (far && this._farTick === 0) {
      this._animDebt += dt;
    } else {
      this._updateAnimation(dt + this._animDebt);
      this._animDebt = 0;
    }

    // alert windup: the visor pulses as a visual indication before attacking
    if (this.model.visorMat) {
      this.model.visorMat.emissiveIntensity = this.state === 'alert'
        ? 0.7 + Math.abs(Math.sin(this.stateT * 14)) * 1.6
        : 0.7;
    }

    this.group.position.copy(this.position);
    this.group.rotation.y = this.yaw;
  }

  // --- perception -----------------------------------------------------------

  _updatePerception(dt) {
    this._perceptionTimer -= dt;
    if (this._perceptionTimer > 0) return;
    this._perceptionTimer = 0.12 + rand(0, 0.08);
    const player = this.ctx.player;
    if (!player.alive) {
      this.canSeePlayer = false;
      return;
    }
    const eye = this.eyePos;
    const target = player.camera.position;
    const dx = target.x - eye.x, dz = target.z - eye.z;
    const dist = Math.hypot(dx, dz);
    let sees = false;
    if (dist < this.type.viewRange) {
      const fwd = this.forward;
      const dot = (dx * fwd.x + dz * fwd.z) / (dist || 1);
      const inFov = dot > 0.2 || dist < 4; // ~156° cone, plus close awareness
      if (inFov) {
        sees = this.ctx.physics.lineOfSight(eye, target);
        // smoke grenades block vision even when geometry is clear
        if (sees && this.ctx.smokeClouds && this.ctx.smokeClouds.length > 0) {
          sees = !smokeBlocksSegment(eye, target, this.ctx.smokeClouds);
        }
      }
    }
    if (sees) {
      if (!this.canSeePlayer && (this.state === 'patrol' || this.state === 'search')) {
        this._setState('alert');
      }
      this.canSeePlayer = true;
      this.lastKnownPos = { x: player.position.x, z: player.position.z };
      this.lastSeenTime = this.ctx.time;
    } else {
      this.canSeePlayer = false;
    }
  }

  // --- decision (FSM) --------------------------------------------------------

  _updateBrain(dt) {
    const player = this.ctx.player;
    switch (this.state) {
      case 'patrol': {
        if (this.canSeePlayer) { this._setState('alert'); break; }
        if (!this.patrolPoint) { this._pickPatrolPoint(); break; }
        this.patrolWait -= dt; // always tick down so the agent never deadlocks
        const d = Math.hypot(this.patrolPoint.x - this.position.x, this.patrolPoint.z - this.position.z);
        if (d < 1.0 && this.patrolWait <= 0) {
          this.patrolWait = rand(1.5, 4);
          this._pickPatrolPoint();
        }
        break;
      }
      case 'alert': {
        this.aimYaw = Math.atan2(
          (this.lastKnownPos?.x ?? player.position.x) - this.position.x,
          (this.lastKnownPos?.z ?? player.position.z) - this.position.z
        );
        if (this.stateT > this.type.reaction) {
          this._setState(this.canSeePlayer ? 'attack' : 'chase');
        }
        break;
      }
      case 'chase': {
        if (this.canSeePlayer && this._distToPlayer() < this.type.viewRange) {
          this._setState('attack');
          break;
        }
        if (!this.lastKnownPos) { this._setState('patrol'); break; }
        const d = Math.hypot(this.lastKnownPos.x - this.position.x, this.lastKnownPos.z - this.position.z);
        if (d < 1.2) {
          if (this.ctx.time - this.lastSeenTime > 2.5) this._setState('search');
        }
        if (this.ctx.time - this.lastSeenTime > 12) this._setState('patrol');
        break;
      }
      case 'attack': {
        if (!player.alive) { this._setState('patrol'); break; }
        if (this.canSeePlayer) {
          this.aimTime += dt;
          this.lastKnownPos = { x: player.position.x, z: player.position.z };
          this.lastSeenTime = this.ctx.time;
        } else if (this.ctx.time - this.lastSeenTime > 1.4) {
          this._setState('chase');
        }
        break;
      }
      case 'search': {
        if (this.canSeePlayer) { this._setState('alert'); break; }
        if (!this.lastKnownPos) { this._setState('patrol'); break; }
        const d = Math.hypot(this.lastKnownPos.x - this.position.x, this.lastKnownPos.z - this.position.z);
        if (d < 1.2) {
          this.aimYaw += dt * 1.6;
          if (this.stateT > 3.5) this._setState('patrol');
        }
        if (this.stateT > 14) this._setState('patrol');
        break;
      }
    }
  }

  _distToPlayer() {
    const p = this.ctx.player.position;
    return Math.hypot(p.x - this.position.x, p.z - this.position.z);
  }

  // --- steering + pathing ----------------------------------------------------

  _updateMovement(dt) {
    const speed = this.type.speed * (this.flinchT > 0 ? 0.45 : 1);
    let moveX = 0, moveZ = 0;
    let moving = false;

    if (this.state === 'patrol' && this.patrolPoint && this.patrolWait <= 0) {
      this._followPath(this.patrolPoint, dt, speed * 0.55);
      moving = true;
    } else if (this.state === 'chase' && this.lastKnownPos) {
      this._followPath(this.lastKnownPos, dt, speed);
      moving = true;
    } else if (this.state === 'search' && this.lastKnownPos) {
      const d = Math.hypot(this.lastKnownPos.x - this.position.x, this.lastKnownPos.z - this.position.z);
      if (d > 1.2) {
        this._followPath(this.lastKnownPos, dt, speed * 0.8);
        moving = true;
      }
    } else if (this.state === 'attack') {
      const player = this.ctx.player;
      const dx = player.position.x - this.position.x;
      const dz = player.position.z - this.position.z;
      const dist = Math.hypot(dx, dz) || 1;
      const [rmin, rmax] = this.type.preferredRange;
      // drop cover when the player closes in or the position falls out of range
      if (this.coverPoint) {
        const cd = Math.hypot(this.coverPoint.x - player.position.x, this.coverPoint.z - player.position.z);
        if (dist < rmin * 0.55 || cd > this.type.viewRange) {
          if (this.ctx.manager && this.ctx.manager.releaseCover) this.ctx.manager.releaseCover(this);
        }
      }
      if (this.coverPoint) {
        // move between the protected position (between bursts) and the
        // observation position (while firing) — visible cover-to-cover motion
        const target = this.burstLeft > 0
          ? { x: this.coverPoint.ox, z: this.coverPoint.oz }
          : { x: this.coverPoint.x, z: this.coverPoint.z };
        const td = Math.hypot(target.x - this.position.x, target.z - this.position.z);
        if (td > 0.7) {
          this._followPath(target, dt, speed * 0.9);
          moving = true;
        } else {
          this.aimYaw = Math.atan2(dx, dz);
        }
      } else if (dist > rmax) {
        this._followPath({ x: player.position.x, z: player.position.z }, dt, speed);
        this.aimYaw = Math.atan2(dx, dz);
        moving = true;
      } else {
        const nx = dx / dist, nz = dz / dist;
        const fwd = dist < rmin ? -1 : 0;
        this.strafeTimer -= dt;
        if (this.strafeTimer <= 0) {
          this.strafeTimer = rand(0.7, 1.8);
          this.strafeDir *= -1;
          if (Math.random() < 0.25) this.strafeDir = 0;
          else if (this.strafeDir === 0) this.strafeDir = Math.random() > 0.5 ? 1 : -1;
        }
        const strafe = this.strafeDir * 0.75;
        moveX = nx * fwd + -nz * strafe;
        moveZ = nz * fwd + nx * strafe;
        const len = Math.hypot(moveX, moveZ);
        if (len > 0.01) {
          moveX /= len; moveZ /= len;
          const sp = speed * (fwd !== 0 ? 0.85 : 0.6);
          this.velocity.x = damp(this.velocity.x, moveX * sp, 8, dt);
          this.velocity.z = damp(this.velocity.z, moveZ * sp, 8, dt);
          moving = true;
        }
        this.aimYaw = Math.atan2(dx, dz);
      }
    } else if (this.state === 'alert' || this.state === 'search') {
      if (this.lastKnownPos) {
        this.aimYaw = Math.atan2(this.lastKnownPos.x - this.position.x, this.lastKnownPos.z - this.position.z);
      }
    }

    if (!moving) {
      this.velocity.x = damp(this.velocity.x, 0, 10, dt);
      this.velocity.z = damp(this.velocity.z, 0, 10, dt);
    }

    // gravity + collision
    this.velocity.y -= 23 * dt;
    if (this.body.onGround && this.velocity.y < 0) this.velocity.y = -2;
    this.ctx.physics.moveBody(this.body, dt);

    // turn toward aim yaw
    const turn = this.type.turnSpeed * dt;
    const delta = angleDelta(this.yaw, this.aimYaw);
    this.yaw += clamp(delta, -turn, turn);

    // stuck detection
    const moved = Math.hypot(this.position.x - this._lastPos.x, this.position.z - this._lastPos.z);
    if (moving && moved < 0.02) {
      this.stuckTimer += dt;
      if (this.stuckTimer > 0.9) {
        this.stuckTimer = 0;
        this.path = null;
        this.repathTimer = 0;
        if (this.state === 'patrol') this._pickPatrolPoint();
        else if (this.state === 'attack') this._setState('chase');
      }
    } else {
      this.stuckTimer = 0;
    }
    this._lastPos.copy(this.position);
  }

  /** Follow an A* path to target {x,z}; repaths on a timer. */
  _followPath(target, dt, speed) {
    this.repathTimer -= dt;
    const targetMoved = !this._pathTarget ||
      Math.hypot(target.x - this._pathTarget.x, target.z - this._pathTarget.z) > 2.0;
    if (!this.path || this.repathTimer <= 0 || targetMoved) {
      this.repathTimer = rand(0.5, 0.9);
      this._pathTarget = { x: target.x, z: target.z };
      const path = this.ctx.navGrid.findPath(this.position.x, this.position.z, target.x, target.z);
      if (path && path.length > 0) {
        this.path = path;
        this.pathIndex = path.length > 1 ? 1 : 0;
      } else {
        this.path = null;
      }
    }

    let wx = target.x, wz = target.z;
    if (this.path && this.pathIndex < this.path.length) {
      const wp = this.path[this.pathIndex];
      wx = wp.x; wz = wp.z;
      const d = Math.hypot(wx - this.position.x, wz - this.position.z);
      if (d < 0.55 && this.pathIndex < this.path.length - 1) {
        this.pathIndex++;
      }
    }
    const dx = wx - this.position.x;
    const dz = wz - this.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 0.05) {
      const sp = speed * clamp(dist / 1.2, 0.35, 1);
      this.velocity.x = damp(this.velocity.x, (dx / dist) * sp, 9, dt);
      this.velocity.z = damp(this.velocity.z, (dz / dist) * sp, 9, dt);
      this.aimYaw = Math.atan2(dx, dz);
    }
  }

  // --- combat -----------------------------------------------------------------

  _updateCombat(dt) {
    if (this.state !== 'attack' || !this.canSeePlayer || this.spawnProtect > 0) return;
    const player = this.ctx.player;
    if (!player.alive) return;

    const dx = player.position.x - this.position.x;
    const dz = player.position.z - this.position.z;
    const targetYaw = Math.atan2(dx, dz);
    const aimError = Math.abs(angleDelta(this.yaw, targetYaw));
    if (aimError > 0.14) return;
    if (this.aimTime < this.type.reaction) return;

    this.cooldownTimer -= dt;
    if (this.burstLeft > 0) {
      this.burstTimer -= dt;
      if (this.burstTimer <= 0) {
        this.burstTimer = this.type.burstGap;
        this.burstLeft--;
        this._shoot();
        if (this.burstLeft === 0) {
          this.cooldownTimer = rand(this.type.cooldown[0], this.type.cooldown[1]);
          // relocate between cover positions between bursts
          const chance = this.ctx.manager ? (this.ctx.manager.coverRelocateChance ?? 0.45) : 0;
          if (Math.random() < chance && this.ctx.manager && this.ctx.manager.claimCover) {
            this.ctx.manager.claimCover(this, 10);
          }
        }
      }
    } else if (this.cooldownTimer <= 0) {
      this.burstLeft = this.type.burst;
      this.burstTimer = 0;
    }
  }

  _shoot() {
    const player = this.ctx.player;
    this.lastShotTime = this.ctx.time;
    const muzzleWorld = new THREE.Vector3();
    this.model.muzzle.getWorldPosition(muzzleWorld);
    const target = player.camera.position.clone();
    target.y = player.position.y + 1.1;
    const dir = target.sub(muzzleWorld).normalize();
    const aimFactor = clamp(1.6 - this.aimTime * 0.5, 0.7, 1.6);
    const moveFactor = 1 + clamp(Math.hypot(player.velocity.x, player.velocity.z) / 8, 0, 1) * 0.6;
    const spread = this.type.spread * aimFactor * moveFactor * (this.flinchT > 0 ? 1.8 : 1);
    dir.x += rand(-spread, spread);
    dir.y += rand(-spread, spread) * 0.6;
    dir.z += rand(-spread, spread);
    dir.normalize();

    const worldHit = this.ctx.physics.raycast(muzzleWorld, dir, 120);
    const maxDist = worldHit ? worldHit.dist : 120;

    const box = new THREE.Box3(
      new THREE.Vector3(player.position.x - 0.34, player.position.y, player.position.z - 0.34),
      new THREE.Vector3(player.position.x + 0.34, player.position.y + (player.crouching ? 1.25 : 1.8), player.position.z + 0.34)
    );
    const ray = new THREE.Ray(muzzleWorld, dir);
    const hitPoint = new THREE.Vector3();
    const playerHit = ray.intersectBox(box, hitPoint);
    const playerDist = playerHit ? muzzleWorld.distanceTo(playerHit) : Infinity;

    let end;
    if (playerHit && playerDist < maxDist) {
      end = playerHit;
      const falloff = clamp(1 - (playerDist / 70) * 0.4, 0.6, 1);
      player.damage(this.type.damage * falloff * (this.ctx.damageScale ?? 1), this.position);
      this.ctx.effects.bloodBurst(playerHit, dir);
    } else if (worldHit) {
      end = worldHit.point;
      this.ctx.effects.impact(worldHit.point, worldHit.normal, worldHit.collider.surface);
      if (worldHit.collider.barrel) {
        this.ctx.manager.damageBarrel(worldHit.collider.barrel, this.type.damage, worldHit.point);
      }
    } else {
      end = muzzleWorld.clone().addScaledVector(dir, 60);
    }

    // thinner tracers; heavy weapons keep a slightly wider beam
    const tracerW = this.type.id === 'marksman' ? 0.013 : this.type.id === 'heavy' || this.type.boss ? 0.012 : 0.009;
    this.ctx.effects.tracer(muzzleWorld, end, this.type.tracer ?? 0xff8866, tracerW);
    this.ctx.effects.muzzleWorld(muzzleWorld, dir, this.type.id === 'heavy' || this.type.boss ? 1.15 : 0.85);
    // a few forward sparks sell the muzzle blast
    for (let i = 0; i < 3; i++) {
      this.ctx.effects.sparks.spawn({
        pos: muzzleWorld,
        vel: new THREE.Vector3(
          dir.x * rand(2, 5) + rand(-0.6, 0.6),
          dir.y * rand(2, 5) + rand(0, 0.8),
          dir.z * rand(2, 5) + rand(-0.6, 0.6)
        ),
        life: rand(0.06, 0.14), size0: rand(0.03, 0.06), size1: 0.01,
        gravity: 6, drag: 2, color: 0xffc860, brightness: 2.0,
      });
    }
    const sound = this.type.weapon === 'heavy' ? 'heavy' : this.type.weapon === 'marksman' ? 'rifle' : 'enemy';
    // spatial audio positioned at the weapon muzzle, not the body center
    this.ctx.audio.shot(sound, this.ctx.audio.spatial(muzzleWorld, this.ctx.player));
  }

  // --- damage + death -----------------------------------------------------------

  takeDamage(amount, part, point, dir) {
    if (!this.alive || this.spawnProtect > 0) return { killed: false, headshot: false };
    this.hp -= amount;
    this.flinchT = part === 'head' ? 0.25 : 0.14;
    this.flashT = 0.18;
    // knockback impulse along the shot direction (decays via movement damping)
    if (dir) {
      const k = clamp(amount * 0.035, 0.4, 2.2) * (part === 'head' ? 1.4 : 1);
      this.velocity.x += dir.x * k;
      this.velocity.z += dir.z * k;
    }
    if (!this.canSeePlayer) {
      this.lastKnownPos = { x: this.ctx.player.position.x, z: this.ctx.player.position.z };
      if (this.state === 'patrol') this._setState('search');
    }
    if (this.hp <= 0) {
      this.die(part === 'head', dir);
      return { killed: true, headshot: part === 'head' };
    }
    return { killed: false, headshot: part === 'head' };
  }

  die(headshot, dir) {
    if (!this.alive) return;
    this.alive = false;
    this.state = 'dead';
    this.deathT = 0;
    this.velocity.set(0, 0, 0);
    // release the claimed cover position for other soldiers
    if (this.ctx.manager && this.ctx.manager.releaseCover) this.ctx.manager.releaseCover(this);
    this.deathDir = headshot && dir ? (dir.x * Math.sin(this.yaw) + dir.z * Math.cos(this.yaw)) > 0 ? 1 : -1 : -1;
    // clear hit flash so corpses don't glow
    this.flashT = 0;
    for (const m of this.model.flashMats) if (m.userData.baseEmissive) m.emissive.copy(m.userData.baseEmissive); else m.emissive.setRGB(0, 0, 0);
    for (const hb of this.model.hitboxes) hb.userData.enemy = null;

    // drop the weapon: hide the held gun, spawn a static one on the ground
    this.model.gun.visible = false;
    const gunMat = new THREE.MeshStandardMaterial({ color: 0x26282e, roughness: 0.45, metalness: 0.75 });
    const dropped = new THREE.Group();
    const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.09, 0.34), gunMat);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.3, 6), gunMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.02, 0.3);
    const mag = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.14, 0.07), gunMat);
    mag.position.set(0, -0.1, 0.05);
    mag.rotation.x = 0.3;
    dropped.add(receiver, barrel, mag);
    const side = Math.random() > 0.5 ? 1 : -1;
    dropped.position.set(
      this.position.x + Math.sin(this.yaw) * 0.5 + side * 0.3,
      0.07,
      this.position.z + Math.cos(this.yaw) * 0.5 + side * 0.2
    );
    dropped.rotation.set(Math.PI / 2, rand(0, Math.PI * 2), 0); // lying on its side
    dropped.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    this.ctx.scene.add(dropped);
    this.droppedGun = dropped;
    this.droppedGunMat = gunMat;

    // blood pool decal under the body
    if (this.ctx.textures) {
      const poolMat = new THREE.MeshBasicMaterial({
        map: this.ctx.textures.sprite('blood'), transparent: true, opacity: 0.8,
        depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
      });
      const pool = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.5), poolMat);
      pool.rotation.x = -Math.PI / 2;
      pool.rotation.z = rand(0, Math.PI * 2);
      pool.position.set(this.position.x, 0.03, this.position.z);
      pool.scale.setScalar(0.5);
      this.ctx.scene.add(pool);
      this.bloodPool = pool;
      this.bloodPoolMat = poolMat;
    }

    this.ctx.manager.onEnemyKilled(this, { headshot });
  }

  _updateDeath(dt) {
    this.deathT += dt;
    const t = clamp(this.deathT / 0.55, 0, 1);
    const ease = 1 - Math.pow(1 - t, 3);
    this.group.rotation.x = this.deathDir * ease * Math.PI * 0.48;
    this.group.position.y = this.position.y + ease * 0.18;
    // limbs go limp
    const m = this.model;
    m.legL.rotation.x = damp(m.legL.rotation.x, 0.3, 6, dt);
    m.legR.rotation.x = damp(m.legR.rotation.x, -0.2, 6, dt);
    m.shinL.rotation.x = damp(m.shinL.rotation.x, 0.5, 6, dt);
    m.shinR.rotation.x = damp(m.shinR.rotation.x, 0.25, 6, dt);
    m.armL.rotation.x = damp(m.armL.rotation.x, 0.4, 6, dt);
    m.armR.rotation.x = damp(m.armR.rotation.x, 0.2, 6, dt);
    m.foreL.rotation.x = damp(m.foreL.rotation.x, 0.3, 6, dt);
    m.foreR.rotation.x = damp(m.foreR.rotation.x, 0.15, 6, dt);
    m.head.rotation.z = damp(m.head.rotation.z, this.deathDir * 0.4, 5, dt);
    m.head.rotation.y = damp(m.head.rotation.y, this.deathDir * 0.5, 4, dt);
    if (m.torso) m.torso.rotation.y = damp(m.torso.rotation.y, this.deathDir * 0.25, 4, dt);
    // blood pool spreads then fades with the corpse
    if (this.bloodPool) {
      const grow = Math.min(1, this.deathT / 1.5);
      this.bloodPool.scale.setScalar(0.5 + grow * 0.7);
      if (this.deathT > 3.5) {
        this.bloodPoolMat.opacity = Math.max(0, 0.8 * (1 - (this.deathT - 3.5) / 1.5));
      }
    }
    if (this.deathT > 3.5) {
      this.group.position.y -= dt * 0.5;
      if (this.droppedGun) this.droppedGun.position.y -= dt * 0.5;
      if (this.deathT > 5) this.removeMe = true;
    }
  }

  // --- animation ----------------------------------------------------------------

  _updateAnimation(dt) {
    const m = this.model;
    const speed = Math.hypot(this.velocity.x, this.velocity.z);
    const moving = speed > 0.4 && this.body.onGround;
    if (moving) this.walkPhase += dt * (4 + speed * 1.6);
    const amp = moving ? clamp(speed / 4, 0.25, 0.75) : 0;
    const swing = Math.sin(this.walkPhase) * amp;
    const aiming = this.state === 'attack' || this.state === 'alert';

    // legs: thigh swing + knee bend on the forward-swinging leg
    m.legL.rotation.x = damp(m.legL.rotation.x, swing, 12, dt);
    m.legR.rotation.x = damp(m.legR.rotation.x, -swing, 12, dt);
    m.shinL.rotation.x = damp(m.shinL.rotation.x, Math.max(0, -swing) * 1.15 + 0.04, 12, dt);
    m.shinR.rotation.x = damp(m.shinR.rotation.x, Math.max(0, swing) * 1.15 + 0.04, 12, dt);

    // torso bob + slight forward lean when moving fast
    this.group.position.y = this.position.y + (moving ? Math.abs(Math.sin(this.walkPhase)) * 0.03 : 0);

    // torso counter-twist during walk + head tracking the player when visible
    if (m.torso) {
      m.torso.rotation.y = damp(m.torso.rotation.y, moving ? Math.sin(this.walkPhase) * 0.07 : 0, 8, dt);
    }
    let headYawTarget = 0;
    if (this.canSeePlayer && this.ctx.player.alive) {
      const dx = this.ctx.player.position.x - this.position.x;
      const dz = this.ctx.player.position.z - this.position.z;
      const worldYaw = Math.atan2(dx, dz);
      const bodyYaw = this.yaw + (m.torso ? m.torso.rotation.y : 0);
      headYawTarget = clamp(angleDelta(bodyYaw, worldYaw), -0.7, 0.7);
    }
    m.head.rotation.y = damp(m.head.rotation.y, headYawTarget, 6, dt);

    // arms
    if (aiming) {
      m.armR.rotation.x = damp(m.armR.rotation.x, POSE.aim.armR, 8, dt);
      m.foreR.rotation.x = damp(m.foreR.rotation.x, POSE.aim.foreR, 8, dt);
      m.armR.rotation.z = damp(m.armR.rotation.z, POSE.aim.armRz, 8, dt);
      m.armL.rotation.x = damp(m.armL.rotation.x, POSE.aim.armL, 8, dt);
      m.armL.rotation.z = damp(m.armL.rotation.z, POSE.aim.armLz, 8, dt);
      m.foreL.rotation.x = damp(m.foreL.rotation.x, POSE.aim.foreL, 8, dt);
    } else {
      // low-ready with counter-swing
      m.armR.rotation.x = damp(m.armR.rotation.x, POSE.ready.armR + swing * 0.25, 6, dt);
      m.foreR.rotation.x = damp(m.foreR.rotation.x, POSE.ready.foreR, 6, dt);
      m.armR.rotation.z = damp(m.armR.rotation.z, 0, 6, dt);
      m.armL.rotation.x = damp(m.armL.rotation.x, POSE.ready.armL - swing * 0.45, 6, dt);
      m.armL.rotation.z = damp(m.armL.rotation.z, POSE.ready.armLz, 6, dt);
      m.foreL.rotation.x = damp(m.foreL.rotation.x, POSE.ready.foreL - swing * 0.2, 6, dt);
    }

    // keep the barrel level while aiming; low-ready tilt otherwise
    const armSum = m.armR.rotation.x + m.foreR.rotation.x;
    const gunTarget = -armSum + (aiming ? -0.05 : -0.45);
    m.gun.rotation.x = damp(m.gun.rotation.x, gunTarget, 10, dt);

    // flinch jerk
    if (this.flinchT > 0) {
      m.head.rotation.z = Math.sin(this.flinchT * 60) * this.flinchT * 0.5;
    } else {
      m.head.rotation.z = damp(m.head.rotation.z, 0, 10, dt);
    }
  }

  dispose() {
    this.ctx.scene.remove(this.group);
    // geometries are shared with the type template — only materials are per-enemy
    const seen = new Set();
    this.group.traverse((o) => {
      if (o.isMesh && o.material && !seen.has(o.material)) {
        seen.add(o.material);
        o.material.dispose();
      }
    });
    // dropped weapon + blood pool are per-enemy
    if (this.droppedGun) {
      this.ctx.scene.remove(this.droppedGun);
      this.droppedGun.traverse((o) => { if (o.isMesh) o.geometry.dispose(); });
      if (this.droppedGunMat) this.droppedGunMat.dispose();
    }
    if (this.bloodPool) {
      this.ctx.scene.remove(this.bloodPool);
      this.bloodPool.geometry.dispose();
      if (this.bloodPoolMat) this.bloodPoolMat.dispose();
    }
  }
}
