// ---------------------------------------------------------------------------
// WeaponSystem — three hitscan weapons with procedural first-person
// viewmodels (rendered in a separate overlay scene), ADS, recoil, spread,
// reloading, weapon switching, melee and frag grenades.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, damp, lerp, rand } from '../core/utils.js';
import { SUN_DIR } from '../world/environment.js';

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
    hipPos: [0.23, -0.21, -0.50], adsPos: [0, -0.0968, -0.68],
    // visual recoil identity: heavy rifle kicks hard and recovers slowly
    visualKick: 1.0, visualKickRot: 0.9, recoilReturn: 8.5,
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
    hipPos: [0.22, -0.20, -0.46], adsPos: [0, -0.0856, -0.6],
    // compact SMG: low visual recoil, fast recovery
    visualKick: 0.6, visualKickRot: 0.55, recoilReturn: 13.5,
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
    hipPos: [0.24, -0.22, -0.52], adsPos: [0, -0.06, -0.7],
    visualKick: 1.7, visualKickRot: 1.8, recoilReturn: 7.0,
  },
};

const GRENADE_FUSE = 2.3;
const GRENADE_RADIUS = 6.5;
const GRENADE_DAMAGE = 135;

// --- viewmodel construction helpers -----------------------------------------

function gunMaterials(textures) {
  const wear = textures ? textures.get('gunmetal', 1, 1) : null;
  const wearNrm = textures ? textures.getNormal('gunmetal', 1, 1) : null;
  const grainNrm = textures ? textures.getNormal('micro', 1, 1) : null;
  const woodNrm = textures ? textures.getNormal('woodPlanks', 1, 1) : null;
  const camo = textures ? textures.get('camo', 1, 1, 'green') : null;
  const nrm = (tex, s) => (tex ? { normalMap: tex, normalScale: new THREE.Vector2(s, s) } : {});
  return {
    // clearcoated physical materials give machined metal / polymer their sheen
    metal: new THREE.MeshPhysicalMaterial({
      color: wear ? 0xe8ecf2 : 0x3d434c, map: wear, metalness: 0.72, roughness: 0.38,
      clearcoat: 0.35, clearcoatRoughness: 0.4, ...nrm(wearNrm, 0.25),
    }),
    dark: new THREE.MeshPhysicalMaterial({
      color: 0x35393f, metalness: 0.5, roughness: 0.46, clearcoat: 0.35, clearcoatRoughness: 0.4,
      ...nrm(grainNrm, 0.2),
    }),
    polymer: new THREE.MeshPhysicalMaterial({
      color: 0x3d424a, metalness: 0.1, roughness: 0.68, clearcoat: 0.25, clearcoatRoughness: 0.6,
      sheen: 0.4, sheenColor: new THREE.Color(0x3a3f48), sheenRoughness: 0.8,
      ...nrm(grainNrm, 0.3),
    }),
    tan: new THREE.MeshStandardMaterial({ color: 0x9a8a68, metalness: 0.2, roughness: 0.7, ...nrm(grainNrm, 0.25) }),
    wood: new THREE.MeshPhysicalMaterial({
      color: 0x5e4a32, metalness: 0.05, roughness: 0.55, clearcoat: 0.5, clearcoatRoughness: 0.35,
      ...nrm(woodNrm, 0.35),
    }),
    glove: new THREE.MeshStandardMaterial({ color: 0x3d3831, metalness: 0.05, roughness: 0.95, ...nrm(grainNrm, 0.35) }),
    sleeve: new THREE.MeshStandardMaterial({
      color: camo ? 0x8a8a8a : 0x3a3f32, map: camo, metalness: 0.05, roughness: 0.95,
    }),
    // tritium sights: front dot stays clearly visible, rear dots dimmer.
    // emissive intensities roughly halved vs the original 2.4 to shrink the
    // green bloom halo that obscured distant targets.
    tritium: new THREE.MeshStandardMaterial({ color: 0x113311, emissive: 0x66ff88, emissiveIntensity: 1.35 }),
    tritiumRear: new THREE.MeshStandardMaterial({ color: 0x0d260d, emissive: 0x66ff88, emissiveIntensity: 0.55 }),
    shell: new THREE.MeshStandardMaterial({ color: 0xa03028, metalness: 0.4, roughness: 0.5, ...nrm(grainNrm, 0.15) }),
    rubber: new THREE.MeshStandardMaterial({ color: 0x141416, metalness: 0.0, roughness: 0.95, ...nrm(grainNrm, 0.3) }),
    lens: new THREE.MeshPhysicalMaterial({
      color: 0x0a1a2a, metalness: 0.9, roughness: 0.08, clearcoat: 1.0,
      emissive: 0x1a3a5a, emissiveIntensity: 0.35,
    }),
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
  const geo = new THREE.BoxGeometry(thickness, thickness, dist);
  // tile the sleeve texture along the limb — a single 0-1 UV stretched over
  // the whole limb smears camo blotches into long bright stripes
  const uv = geo.attributes.uv;
  const reps = Math.max(1, Math.round(dist / 0.18));
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * reps, uv.getY(i) * reps);
  const m = new THREE.Mesh(geo, mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.lookAt(b);
  group.add(m);
  return m;
}

/**
 * Two-segment arm: forearm (wrist->elbow) + upper arm (elbow->off-screen),
 * with elbow pad, sleeve cuff and a gloved hand with finger ridges.
 * hand = wrist position, elbow = elbow position, dir = upper-arm direction.
 */
function addArm(group, M, hand, elbow, upperEnd, { thickness = 0.06, fingers = null } = {}) {
  // upper-arm meshes live in their own group so ADS can hide them as a unit
  // (and the stage-8 mesh merger can still merge inside the group)
  const upperGroup = new THREE.Group();
  group.add(upperGroup);
  // forearm
  addLimb(group, M.sleeve, hand, elbow, thickness);
  // cuff at the wrist — oversized so it overlaps the sleeve joint (no gaps)
  const cuff = new THREE.Mesh(new RoundedBoxGeometry(thickness * 1.5, thickness * 1.5, 0.07, 2, 0.01), M.glove);
  cuff.position.set(...hand);
  cuff.lookAt(new THREE.Vector3(...elbow));
  group.add(cuff);
  // elbow pad
  const pad = new THREE.Mesh(new THREE.BoxGeometry(thickness * 1.3, thickness * 1.3, 0.07), M.dark);
  pad.position.set(...elbow);
  pad.lookAt(new THREE.Vector3(...upperEnd));
  upperGroup.add(pad);
  // upper arm heading off-screen
  upperGroup.add(addLimb(upperGroup, M.sleeve, elbow, upperEnd, thickness * 1.1));
  // glove + fingers — glove overlaps the grip/handguard so no gap shows
  const glove = new THREE.Mesh(new RoundedBoxGeometry(0.056, 0.08, 0.11, 2, 0.014), M.glove);
  glove.position.set(...hand);
  group.add(glove);
  if (fingers) {
    for (let i = 0; i < 4; i++) {
      const f = new THREE.Mesh(new RoundedBoxGeometry(0.046, 0.016, 0.024, 2, 0.006), M.glove);
      f.position.set(fingers[0], fingers[1] - i * 0.019, fingers[2] + i * 0.005);
      f.rotation.x = -0.15 - i * 0.05; // fingers curl around the grip
      group.add(f);
    }
    const thumb = new THREE.Mesh(new RoundedBoxGeometry(0.022, 0.05, 0.022, 2, 0.008), M.glove);
    thumb.position.set(fingers[0] + 0.03, fingers[1] + 0.01, fingers[2] + 0.01);
    thumb.rotation.z = -0.4;
    group.add(thumb);
  }
  // knuckle plate
  const knuckle = new THREE.Mesh(new RoundedBoxGeometry(0.04, 0.025, 0.05, 2, 0.008), M.dark);
  knuckle.position.set(hand[0], hand[1] + 0.045, hand[2] - 0.01);
  group.add(knuckle);
  return [upperGroup];
}

/**
 * Merge direct mesh children of a group per material (stage 8 draw-call
 * reduction). Recurses into child groups; groups themselves are preserved
 * so animated sub-assemblies (stock, magazine, pump, arms, shells) keep
 * their own transforms and visibility toggles. Meshes flagged
 * userData.noMerge are left untouched.
 */
function mergeGroupMeshes(group) {
  for (const child of [...group.children]) {
    if (child.isGroup && !child.userData.noMerge) mergeGroupMeshes(child);
  }
  const buckets = new Map();
  for (const child of [...group.children]) {
    if (!child.isMesh || child.userData.noMerge) continue;
    if (Array.isArray(child.material)) continue;
    if (!buckets.has(child.material)) buckets.set(child.material, []);
    buckets.get(child.material).push(child);
  }
  for (const [mat, meshes] of buckets) {
    if (meshes.length < 2) continue;
    const geos = [];
    for (const m of meshes) {
      m.updateMatrix();
      const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      g.applyMatrix4(m.matrix);
      geos.push(g);
    }
    const merged = mergeGeometries(geos, false);
    for (const g of geos) g.dispose();
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = meshes[0].castShadow;
    mesh.receiveShadow = meshes[0].receiveShadow;
    for (const m of meshes) {
      group.remove(m);
      m.geometry.dispose();
    }
    group.add(mesh);
  }
}

function buildRifle(M) {
  const g = new THREE.Group();
  // receiver group — heavier VK-7 body with beveled edges
  addPart(g, new RoundedBoxGeometry(0.076, 0.088, 0.38, 2, 0.006), M.metal, 0, 0, -0.14);   // lower receiver
  addPart(g, new RoundedBoxGeometry(0.07, 0.034, 0.32, 2, 0.005), M.metal, 0, 0.052, -0.15); // upper receiver
  addPart(g, new THREE.BoxGeometry(0.004, 0.03, 0.08), M.dark, 0.039, 0.02, -0.10);     // ejection port
  addPart(g, new THREE.BoxGeometry(0.012, 0.025, 0.03), M.metal, 0.045, 0.038, -0.045, 0, 0, -0.5); // brass deflector
  addPart(g, new THREE.BoxGeometry(0.02, 0.014, 0.05), M.dark, -0.045, 0.045, 0.0);     // charging handle
  addPart(g, new THREE.BoxGeometry(0.008, 0.02, 0.03), M.dark, -0.04, 0.0, -0.06);      // bolt catch
  addPart(g, new THREE.CylinderGeometry(0.008, 0.008, 0.012, 8), M.dark, -0.04, -0.03, -0.10, 0, 0, Math.PI / 2); // mag release
  addPart(g, new THREE.CylinderGeometry(0.009, 0.009, 0.012, 8), M.dark, -0.04, -0.005, 0.0, 0, 0, Math.PI / 2);  // selector
  addPart(g, new THREE.BoxGeometry(0.006, 0.03, 0.012), M.dark, -0.047, -0.015, 0.0, 0.4); // selector lever
  // mag well flare
  addPart(g, new RoundedBoxGeometry(0.062, 0.03, 0.10, 2, 0.004), M.metal, 0, -0.052, -0.13);
  // top rail with slots
  addPart(g, new THREE.BoxGeometry(0.032, 0.012, 0.34), M.metal, 0, 0.044, -0.2);
  for (let i = 0; i < 7; i++) {
    addPart(g, new THREE.BoxGeometry(0.036, 0.008, 0.022), M.metal, 0, 0.053, -0.06 - i * 0.045);
  }
  // long handguard with M-LOK slots + bottom rail + angled foregrip
  addPart(g, new RoundedBoxGeometry(0.064, 0.077, 0.28, 2, 0.006), M.polymer, 0, -0.008, -0.38);
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      addPart(g, new THREE.BoxGeometry(0.004, 0.022, 0.05), M.dark, sx * 0.033, -0.008, -0.30 - i * 0.07);
    }
  }
  addPart(g, new THREE.BoxGeometry(0.03, 0.012, 0.10), M.metal, 0, -0.048, -0.42);
  addPart(g, new RoundedBoxGeometry(0.03, 0.07, 0.04, 2, 0.005), M.polymer, 0, -0.078, -0.44, 0.5);  // angled foregrip
  // barrel: step profile + gas block + gas tube
  addPart(g, new THREE.CylinderGeometry(0.014, 0.014, 0.20, 10), M.dark, 0, 0.012, -0.46, Math.PI / 2);
  addPart(g, new THREE.CylinderGeometry(0.011, 0.011, 0.16, 10), M.dark, 0, 0.012, -0.60, Math.PI / 2);
  addPart(g, new THREE.BoxGeometry(0.026, 0.032, 0.03), M.dark, 0, 0.03, -0.52);          // gas block
  addPart(g, new THREE.CylinderGeometry(0.005, 0.005, 0.14, 6), M.metal, 0, 0.034, -0.44, Math.PI / 2); // gas tube
  // compensator with slot cuts
  addPart(g, new THREE.CylinderGeometry(0.021, 0.021, 0.07, 10), M.metal, 0, 0.012, -0.7, Math.PI / 2);
  addPart(g, new THREE.BoxGeometry(0.046, 0.01, 0.014), M.dark, 0, 0.022, -0.69);
  addPart(g, new THREE.BoxGeometry(0.046, 0.01, 0.014), M.dark, 0, 0.022, -0.715);
  // stock group (collapses during ADS)
  const stock = new THREE.Group();
  stock.position.set(0, -0.02, 0.02);
  g.add(stock);
  addPart(stock, new THREE.CylinderGeometry(0.016, 0.016, 0.12, 8), M.dark, 0, 0.01, 0.05, Math.PI / 2); // buffer tube
  addPart(stock, new RoundedBoxGeometry(0.05, 0.085, 0.15, 2, 0.008), M.polymer, 0, -0.01, 0.13);       // stock body
  addPart(stock, new THREE.BoxGeometry(0.04, 0.022, 0.09), M.polymer, 0, 0.035, 0.12);                   // cheek riser
  addPart(stock, new THREE.BoxGeometry(0.054, 0.095, 0.022), M.rubber, 0, -0.012, 0.21);                 // buttpad
  // grip with finger grooves (beveled)
  addPart(g, new RoundedBoxGeometry(0.046, 0.13, 0.062, 2, 0.01), M.polymer, 0, -0.1, 0.03, -0.32);
  for (let i = 0; i < 3; i++) {
    addPart(g, new THREE.BoxGeometry(0.048, 0.012, 0.014), M.dark, 0, -0.075 - i * 0.026, 0.052 - i * 0.008, -0.32);
  }
  addPart(g, new THREE.BoxGeometry(0.05, 0.08, 0.02), M.dark, 0, -0.11, 0.055, -0.32);
  // curved magazine in its own group (animates during reload)
  const mag = new THREE.Group();
  mag.position.set(0, -0.12, -0.13); // mag well pivot
  g.add(mag);
  addPart(mag, new RoundedBoxGeometry(0.05, 0.10, 0.085, 2, 0.005), M.dark, 0, -0.035, -0.008, 0.22);   // upper segment
  addPart(mag, new RoundedBoxGeometry(0.048, 0.09, 0.08, 2, 0.005), M.dark, 0, -0.115, 0.03, 0.38);      // lower segment (curve)
  addPart(mag, new THREE.BoxGeometry(0.054, 0.02, 0.09), M.polymer, 0, -0.165, 0.055, 0.38);             // baseplate
  for (let i = 0; i < 3; i++) {
    addPart(mag, new THREE.BoxGeometry(0.052, 0.008, 0.012), M.metal, 0, -0.06 - i * 0.03, 0.006 + i * 0.012, 0.3); // witness holes
  }
  // trigger + guard
  addPart(g, new THREE.BoxGeometry(0.008, 0.008, 0.085), M.dark, 0, -0.098, -0.025);
  addPart(g, new THREE.BoxGeometry(0.008, 0.055, 0.008), M.dark, 0, -0.0705, -0.064); // guard front post
  addPart(g, new THREE.BoxGeometry(0.008, 0.03, 0.008), M.dark, 0, -0.062, -0.05);
  addPart(g, new THREE.BoxGeometry(0.006, 0.025, 0.008), M.metal, 0, -0.066, -0.015, 0.3);
  // receiver pins + takedown marks
  for (const pz of [-0.02, -0.24]) {
    addPart(g, new THREE.CylinderGeometry(0.005, 0.005, 0.08, 6), M.dark, 0, -0.01, pz, 0, 0, Math.PI / 2);
  }
  // rail covers on the top rail
  for (let i = 0; i < 3; i++) {
    addPart(g, new THREE.BoxGeometry(0.03, 0.014, 0.05), M.polymer, 0, 0.058, -0.10 - i * 0.09);
  }
  // tactical light module on the right handguard rail
  addPart(g, new THREE.BoxGeometry(0.028, 0.032, 0.07), M.dark, 0.044, -0.005, -0.38);
  addPart(g, new THREE.CylinderGeometry(0.014, 0.016, 0.02, 10), M.lens, 0.044, -0.005, -0.425, Math.PI / 2);
  addPart(g, new THREE.BoxGeometry(0.01, 0.014, 0.02), M.metal, 0.044, 0.014, -0.36); // pressure switch
  // sling: strap from stock swivel to handguard swivel + loops
  addPart(g, new THREE.BoxGeometry(0.014, 0.006, 0.5), M.dark, -0.038, -0.075, -0.18, 0.06, 0, 0.04);
  addPart(g, new THREE.BoxGeometry(0.02, 0.03, 0.012), M.metal, -0.032, -0.06, 0.16);   // stock swivel
  addPart(g, new THREE.BoxGeometry(0.02, 0.03, 0.012), M.metal, -0.035, -0.05, -0.44); // handguard swivel
  // --- detail pass: mechanical depth and silhouette ---
  // forward assist with knurled cap (right rear receiver)
  addPart(g, new THREE.CylinderGeometry(0.009, 0.009, 0.022, 10), M.dark, 0.043, 0.028, 0.015, 0, 0, Math.PI / 2);
  addPart(g, new THREE.CylinderGeometry(0.011, 0.011, 0.006, 10), M.metal, 0.055, 0.028, 0.015, 0, 0, Math.PI / 2);
  // barrel nut, handguard end cap, QD sling socket
  addPart(g, new THREE.CylinderGeometry(0.019, 0.019, 0.026, 14), M.metal, 0, 0.012, -0.245, Math.PI / 2);
  addPart(g, new THREE.BoxGeometry(0.06, 0.072, 0.016), M.dark, 0, -0.008, -0.525);
  addPart(g, new THREE.CylinderGeometry(0.008, 0.008, 0.012, 8), M.metal, -0.037, -0.02, -0.42, 0, 0, Math.PI / 2);
  // compensator ports + crown ring
  for (let i = 0; i < 3; i++) {
    addPart(g, new THREE.BoxGeometry(0.02, 0.008, 0.012), M.dark, 0, 0.03, -0.682 - i * 0.016);
  }
  for (const sx of [-1, 1]) {
    addPart(g, new THREE.BoxGeometry(0.008, 0.012, 0.02), M.dark, sx * 0.02, 0.012, -0.70);
  }
  addPart(g, new THREE.CylinderGeometry(0.023, 0.023, 0.008, 14), M.metal, 0, 0.012, -0.737, Math.PI / 2);
  // ghost-ring rear aperture framing the tritium dots
  addPart(g, new THREE.TorusGeometry(0.021, 0.0028, 6, 20), M.dark, 0, 0.121, -0.04);
  // receiver side plate seam + serial plate
  addPart(g, new THREE.BoxGeometry(0.004, 0.02, 0.2), M.dark, 0.039, 0.0, -0.14);
  addPart(g, new THREE.BoxGeometry(0.02, 0.012, 0.03), M.metal, -0.039, -0.02, -0.18);
  // handguard side rail sections
  for (const sx of [-1, 1]) {
    addPart(g, new THREE.BoxGeometry(0.006, 0.02, 0.08), M.metal, sx * 0.034, 0.022, -0.34);
    addPart(g, new THREE.BoxGeometry(0.006, 0.02, 0.08), M.metal, sx * 0.034, 0.022, -0.44);
  }
  // stock adjustment lever + support strut
  addPart(g, new THREE.BoxGeometry(0.012, 0.02, 0.03), M.dark, 0.03, -0.055, 0.13);
  addPart(g, new THREE.BoxGeometry(0.008, 0.03, 0.1), M.metal, -0.026, -0.03, 0.14);
  // --- sights (heights preserved for ADS alignment) ---
  addPart(g, new THREE.BoxGeometry(0.044, 0.014, 0.026), M.dark, 0, 0.066, -0.04);
  addPart(g, new THREE.BoxGeometry(0.011, 0.054, 0.024), M.dark, -0.0165, 0.093, -0.04);
  addPart(g, new THREE.BoxGeometry(0.011, 0.054, 0.024), M.dark, 0.0165, 0.093, -0.04);
  addPart(g, new THREE.SphereGeometry(0.005, 6, 6), M.tritiumRear, -0.0165, 0.121, -0.04);
  addPart(g, new THREE.SphereGeometry(0.005, 6, 6), M.tritiumRear, 0.0165, 0.121, -0.04);
  // front sight: post + protective ears + visible support base on the rail
  addPart(g, new THREE.BoxGeometry(0.024, 0.018, 0.032), M.dark, 0, 0.062, -0.56);   // support base
  addPart(g, new THREE.BoxGeometry(0.012, 0.06, 0.02), M.dark, 0, 0.09, -0.56);
  addPart(g, new THREE.BoxGeometry(0.008, 0.045, 0.018), M.dark, -0.016, 0.0925, -0.56);
  addPart(g, new THREE.BoxGeometry(0.008, 0.045, 0.018), M.dark, 0.016, 0.0925, -0.56);
  addPart(g, new THREE.SphereGeometry(0.005, 6, 6), M.tritium, 0, 0.121, -0.56);
  // --- hands + arms ---
  // support (left) arm lives in its own group so the reload animation can
  // move it to the magazine well and back without detaching from the weapon
  const supportArm = new THREE.Group();
  g.add(supportArm);
  const upperArms = [
    ...addArm(g, M, [0.008, -0.115, 0.045], [0.20, -0.44, 0.36], [0.30, -0.72, 0.56], { fingers: [0.008, -0.135, -0.005] }),
    ...addArm(supportArm, M, [-0.005, -0.06, -0.4], [-0.18, -0.45, 0.02], [-0.28, -0.72, 0.22], { fingers: [-0.005, -0.03, -0.42] }),
  ];
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.012, -0.75);
  g.add(muzzle);
  // diagnostic anchor at the front tritium dot (stage 4 alignment test)
  const sightAnchor = new THREE.Object3D();
  sightAnchor.position.set(0, 0.121, -0.56);
  g.add(sightAnchor);
  return {
    group: g, muzzle, stock, stockZ: 0.02, upperArms, sightAnchor,
    mag, supportArm,
    reload: { magWell: [0, -0.12, -0.13], handRest: [-0.005, -0.06, -0.4] },
  };
}

function buildSmg(M) {
  const g = new THREE.Group();
  // compact PDW-9: shorter receiver, compact handguard
  addPart(g, new RoundedBoxGeometry(0.058, 0.08, 0.22, 2, 0.006), M.metal, 0, 0, -0.09);   // receiver
  addPart(g, new RoundedBoxGeometry(0.054, 0.028, 0.19, 2, 0.004), M.metal, 0, 0.05, -0.10); // upper
  addPart(g, new THREE.BoxGeometry(0.004, 0.026, 0.06), M.dark, 0.030, 0.015, -0.07);   // ejection port
  addPart(g, new THREE.BoxGeometry(0.018, 0.012, 0.04), M.dark, -0.033, 0.042, -0.02);  // charging handle
  // compact handguard + suppressor
  addPart(g, new RoundedBoxGeometry(0.046, 0.055, 0.10, 2, 0.005), M.polymer, 0, -0.005, -0.27);
  for (const sx of [-1, 1]) {
    addPart(g, new THREE.BoxGeometry(0.004, 0.018, 0.04), M.dark, sx * 0.024, -0.005, -0.25);
    addPart(g, new THREE.BoxGeometry(0.004, 0.018, 0.04), M.dark, sx * 0.024, -0.005, -0.30);
  }
  addPart(g, new THREE.CylinderGeometry(0.012, 0.012, 0.14, 10), M.dark, 0, 0.012, -0.38, Math.PI / 2);
  addPart(g, new THREE.CylinderGeometry(0.024, 0.024, 0.15, 12), M.polymer, 0, 0.012, -0.445, Math.PI / 2); // suppressor
  for (let i = 0; i < 4; i++) {
    addPart(g, new THREE.CylinderGeometry(0.0255, 0.0255, 0.008, 12), M.dark, 0, 0.012, -0.39 - i * 0.035, Math.PI / 2);
  }
  // folded stock group
  const stock = new THREE.Group();
  stock.position.set(0, -0.025, 0.03);
  g.add(stock);
  addPart(stock, new THREE.BoxGeometry(0.03, 0.04, 0.03), M.dark, 0, 0.01, 0.0);         // hinge
  addPart(stock, new THREE.BoxGeometry(0.018, 0.028, 0.15), M.dark, 0.036, 0.0, 0.08);   // folded arm
  addPart(stock, new THREE.BoxGeometry(0.02, 0.06, 0.02), M.rubber, 0.036, -0.005, 0.155); // buttplate
  // grip with finger grooves + long curved mag in its own group
  addPart(g, new RoundedBoxGeometry(0.042, 0.11, 0.055, 2, 0.009), M.polymer, 0, -0.085, 0.02, -0.3);
  for (let i = 0; i < 3; i++) {
    addPart(g, new THREE.BoxGeometry(0.044, 0.011, 0.013), M.dark, 0, -0.062 - i * 0.024, 0.038 - i * 0.007, -0.3);
  }
  const mag = new THREE.Group();
  mag.position.set(0, -0.13, -0.1); // mag well pivot
  g.add(mag);
  addPart(mag, new RoundedBoxGeometry(0.044, 0.12, 0.07, 2, 0.005), M.dark, 0, -0.05, 0.0, 0.08);   // upper segment
  addPart(mag, new RoundedBoxGeometry(0.042, 0.09, 0.066, 2, 0.005), M.dark, 0, -0.14, 0.018, 0.2); // lower segment (curve)
  addPart(mag, new THREE.BoxGeometry(0.048, 0.02, 0.075), M.polymer, 0, -0.19, 0.032, 0.2);         // baseplate
  addPart(mag, new THREE.BoxGeometry(0.05, 0.014, 0.08), M.polymer, 0, -0.205, 0.036, 0.2);       // extension
  // top rail + hands
  addPart(g, new THREE.BoxGeometry(0.03, 0.012, 0.26), M.metal, 0, 0.042, -0.14);
  for (let i = 0; i < 5; i++) {
    addPart(g, new THREE.BoxGeometry(0.034, 0.007, 0.02), M.metal, 0, 0.05, -0.04 - i * 0.045);
  }
  addPart(g, new THREE.BoxGeometry(0.008, 0.008, 0.07), M.dark, 0, -0.088, -0.032);       // trigger guard bottom
  addPart(g, new THREE.BoxGeometry(0.008, 0.045, 0.008), M.dark, 0, -0.0655, -0.064); // guard front post
  addPart(g, new THREE.BoxGeometry(0.006, 0.022, 0.008), M.metal, 0, -0.058, -0.025, 0.3);
  // side light module + sling loop
  addPart(g, new THREE.BoxGeometry(0.024, 0.028, 0.06), M.dark, -0.034, -0.005, -0.26);
  addPart(g, new THREE.CylinderGeometry(0.012, 0.014, 0.018, 10), M.lens, -0.034, -0.005, -0.30, Math.PI / 2);
  addPart(g, new THREE.BoxGeometry(0.016, 0.026, 0.012), M.metal, 0.03, -0.05, 0.14);
  // --- detail pass ---
  addPart(g, new THREE.CylinderGeometry(0.015, 0.015, 0.02, 12), M.metal, 0, 0.012, -0.335, Math.PI / 2); // barrel nut
  addPart(g, new THREE.CylinderGeometry(0.008, 0.008, 0.012, 8), M.metal, -0.028, -0.02, -0.30, 0, 0, Math.PI / 2); // QD socket
  addPart(g, new THREE.CylinderGeometry(0.009, 0.009, 0.02, 10), M.dark, 0.033, 0.025, 0.0, 0, 0, Math.PI / 2); // forward assist
  addPart(g, new THREE.CylinderGeometry(0.025, 0.025, 0.012, 14), M.dark, 0, 0.012, -0.525, Math.PI / 2); // suppressor end cap
  addPart(g, new THREE.TorusGeometry(0.019, 0.0025, 6, 20), M.dark, 0, 0.107, -0.02); // ghost ring
  addPart(g, new THREE.BoxGeometry(0.004, 0.016, 0.14), M.dark, 0.030, 0.0, -0.09); // side plate seam
  addPart(g, new THREE.CylinderGeometry(0.006, 0.006, 0.034, 8), M.metal, 0, -0.015, 0.03, 0, 0, Math.PI / 2); // stock hinge pin
  // --- sights (heights preserved) ---
  addPart(g, new THREE.BoxGeometry(0.04, 0.012, 0.024), M.dark, 0, 0.06, -0.02);
  addPart(g, new THREE.BoxGeometry(0.01, 0.046, 0.022), M.dark, -0.015, 0.083, -0.02);
  addPart(g, new THREE.BoxGeometry(0.01, 0.046, 0.022), M.dark, 0.015, 0.083, -0.02);
  addPart(g, new THREE.SphereGeometry(0.0045, 6, 6), M.tritiumRear, -0.015, 0.107, -0.02);
  addPart(g, new THREE.SphereGeometry(0.0045, 6, 6), M.tritiumRear, 0.015, 0.107, -0.02);
  // front sight: post + visible support base on the rail
  addPart(g, new THREE.BoxGeometry(0.02, 0.014, 0.026), M.dark, 0, 0.055, -0.36);      // support base
  addPart(g, new THREE.BoxGeometry(0.011, 0.052, 0.018), M.dark, 0, 0.079, -0.36);
  addPart(g, new THREE.SphereGeometry(0.0045, 6, 6), M.tritium, 0, 0.107, -0.36);
  // --- hands + arms ---
  const supportArm = new THREE.Group();
  g.add(supportArm);
  const upperArms = [
    ...addArm(g, M, [0.008, -0.1, 0.035], [0.19, -0.42, 0.34], [0.29, -0.70, 0.54], { thickness: 0.055, fingers: [0.008, -0.12, -0.01] }),
    ...addArm(supportArm, M, [-0.005, -0.055, -0.28], [-0.17, -0.43, 0.08], [-0.27, -0.70, 0.28], { thickness: 0.055, fingers: [-0.005, -0.025, -0.30] }),
  ];
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.012, -0.52);
  g.add(muzzle);
  const sightAnchor = new THREE.Object3D();
  sightAnchor.position.set(0, 0.107, -0.36);
  g.add(sightAnchor);
  return {
    group: g, muzzle, stock, stockZ: 0.03, upperArms, sightAnchor,
    mag, supportArm,
    reload: { magWell: [0, -0.13, -0.1], handRest: [-0.005, -0.055, -0.28] },
  };
}

function buildShotgun(M) {
  const g = new THREE.Group();
  addPart(g, new RoundedBoxGeometry(0.068, 0.09, 0.3, 2, 0.006), M.metal, 0, 0, -0.1);   // receiver
  addPart(g, new THREE.BoxGeometry(0.004, 0.035, 0.07), M.dark, 0.035, 0.01, -0.08);     // ejection port
  addPart(g, new THREE.BoxGeometry(0.02, 0.014, 0.05), M.dark, -0.038, 0.03, -0.02);     // charging handle
  // barrel + heat shield ribs + tube mag
  addPart(g, new THREE.CylinderGeometry(0.017, 0.017, 0.56, 10), M.dark, 0, 0.022, -0.52, Math.PI / 2);
  addPart(g, new THREE.BoxGeometry(0.03, 0.01, 0.34), M.metal, 0, 0.045, -0.52);         // top rib
  for (const sx of [-1, 1]) {
    addPart(g, new THREE.BoxGeometry(0.008, 0.03, 0.34), M.metal, sx * 0.026, 0.022, -0.52);
  }
  addPart(g, new THREE.CylinderGeometry(0.014, 0.014, 0.44, 10), M.metal, 0, -0.018, -0.46, Math.PI / 2);
  addPart(g, new THREE.CylinderGeometry(0.017, 0.017, 0.03, 10), M.dark, 0, -0.018, -0.69, Math.PI / 2); // mag cap
  // pump group (slides during pump animation)
  const pump = new THREE.Group();
  pump.position.set(0, -0.018, -0.42);
  g.add(pump);
  addPart(pump, new RoundedBoxGeometry(0.062, 0.062, 0.16, 2, 0.008), M.tan, 0, 0, 0);
  for (let i = 0; i < 3; i++) {
    addPart(pump, new THREE.BoxGeometry(0.066, 0.066, 0.012), M.dark, 0, 0, -0.05 + i * 0.05);
  }
  // wood stock group with checkering panels
  const stock = new THREE.Group();
  stock.position.set(0, -0.035, 0.02);
  stock.rotation.x = 0.12;
  g.add(stock);
  addPart(stock, new RoundedBoxGeometry(0.052, 0.085, 0.2, 2, 0.01), M.wood, 0, 0, 0.1);
  addPart(stock, new THREE.BoxGeometry(0.056, 0.05, 0.08), M.dark, 0, -0.005, 0.08);     // checkering panel
  addPart(stock, new THREE.BoxGeometry(0.04, 0.016, 0.12), M.wood, 0, 0.048, 0.10);      // comb ridge
  addPart(stock, new THREE.BoxGeometry(0.056, 0.095, 0.02), M.rubber, 0, -0.005, 0.21);  // buttpad
  // grip + trigger guard
  addPart(g, new RoundedBoxGeometry(0.044, 0.11, 0.06, 2, 0.009), M.polymer, 0, -0.09, 0.04, -0.3);
  addPart(g, new THREE.BoxGeometry(0.008, 0.008, 0.085), M.dark, 0, -0.092, -0.015);
  addPart(g, new THREE.BoxGeometry(0.008, 0.05, 0.008), M.dark, 0, -0.067, -0.055); // guard front post
  addPart(g, new THREE.BoxGeometry(0.006, 0.024, 0.008), M.metal, 0, -0.06, -0.005, 0.3);
  // --- detail pass ---
  addPart(g, new THREE.BoxGeometry(0.048, 0.075, 0.018), M.dark, 0, 0.002, -0.66); // barrel band
  for (let i = 0; i < 3; i++) {
    addPart(g, new THREE.CylinderGeometry(0.019, 0.019, 0.01, 12), M.metal, 0, 0.022, -0.34 - i * 0.1, Math.PI / 2); // heat rings
  }
  addPart(g, new THREE.BoxGeometry(0.03, 0.02, 0.05), M.dark, 0.036, -0.03, -0.06); // loading gate
  addPart(g, new THREE.CylinderGeometry(0.019, 0.019, 0.012, 12), M.dark, 0, 0.022, -0.805, Math.PI / 2); // muzzle crown
  // bead sight with a visible ramp support (height preserved)
  addPart(g, new THREE.BoxGeometry(0.02, 0.012, 0.08), M.metal, 0, 0.043, -0.75, -0.15); // ramp base
  addPart(g, new THREE.BoxGeometry(0.012, 0.045, 0.02), M.metal, 0, 0.0595, -0.78);
  addPart(g, new THREE.SphereGeometry(0.007, 6, 6), M.tritium, 0, 0.075, -0.78);
  // shell holder on receiver
  for (let i = 0; i < 3; i++) {
    addPart(g, new THREE.CylinderGeometry(0.011, 0.011, 0.05, 8), M.shell, 0.045, 0.01, -0.02 - i * 0.05, 0, 0, Math.PI / 2);
  }
  // sling swivels + strap
  addPart(g, new THREE.BoxGeometry(0.02, 0.03, 0.012), M.metal, -0.03, -0.07, 0.16);
  addPart(g, new THREE.BoxGeometry(0.02, 0.03, 0.012), M.metal, -0.032, -0.05, -0.5);
  addPart(g, new THREE.BoxGeometry(0.014, 0.006, 0.62), M.dark, -0.036, -0.085, -0.18, 0.05, 0, 0.04);
  // reload shell visuals: three shells that appear at the loading port
  const shells = new THREE.Group();
  g.add(shells);
  for (let i = 0; i < 3; i++) {
    const s = addPart(shells, new THREE.CylinderGeometry(0.011, 0.011, 0.05, 8), M.shell,
      0.02, -0.06 - i * 0.02, -0.06 - i * 0.03, 0.4, 0, 0.3);
    s.visible = false;
  }
  // --- hands + arms ---
  const supportArm = new THREE.Group();
  g.add(supportArm);
  const upperArms = [
    ...addArm(g, M, [0.008, -0.105, 0.05], [0.20, -0.43, 0.36], [0.30, -0.71, 0.56], { fingers: [0.008, -0.125, 0.0] }),
    ...addArm(supportArm, M, [-0.005, -0.055, -0.42], [-0.18, -0.44, 0.0], [-0.28, -0.71, 0.20], { fingers: [-0.005, -0.025, -0.44] }),
  ];
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.022, -0.82);
  g.add(muzzle);
  const sightAnchor = new THREE.Object3D();
  sightAnchor.position.set(0, 0.075, -0.78);
  g.add(sightAnchor);
  return {
    group: g, muzzle, pump, stock, stockZ: 0.02, upperArms, sightAnchor,
    mag: null, supportArm, shells,
    reload: { magWell: [0.02, -0.06, -0.08], handRest: [-0.005, -0.055, -0.42] },
  };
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
    // classic three-point setup: warm sun key + cool camera fill + strong rim
    const amb = new THREE.AmbientLight(0xbfc8d8, 1.15);
    this.viewScene.add(amb);
    const key = new THREE.DirectionalLight(0xffe0b8, 2.4);
    key.position.set(-0.5, 1, 0.6);
    this.viewScene.add(key);
    this.viewKeyLight = key; // direction synced with the world sun each frame
    // camera-attached fill: keeps front faces readable at every view angle
    const fill = new THREE.DirectionalLight(0xdfe8ff, 0.6);
    fill.position.set(0.35, 0.15, 1);
    this.viewScene.add(fill);
    // rim from behind the weapon: cool edge light that separates it from the scene
    const rim = new THREE.DirectionalLight(0x9db8ff, 1.0);
    rim.position.set(0.8, 0.55, -1);
    this.viewScene.add(rim);
    this.viewFlashLight = new THREE.PointLight(0xffc070, 0, 3, 2);
    this.viewScene.add(this.viewFlashLight);

    this.M = gunMaterials(effects.textures);
    this.models = {
      rifle: buildRifle(this.M),
      smg: buildSmg(this.M),
      shotgun: buildShotgun(this.M),
    };
    // stage 8: merge static viewmodel parts per material within each
    // animated group — cuts viewmodel draw calls from ~90 to ~10 per weapon
    for (const m of Object.values(this.models)) {
      if (m.shells) m.shells.userData.noMerge = true; // per-shell visibility
      mergeGroupMeshes(m.group);
    }
    // Separate transform groups so each effect owns its own transform:
    // weaponRoot (hip<->ADS base) -> sway -> bob/breathing -> recoil -> state
    // (reload/switch/melee/sprint) -> model. Stage 5 requirement.
    this.weaponRoot = new THREE.Group();
    this.weaponRoot.scale.setScalar(0.8);
    this.viewScene.add(this.weaponRoot);
    this.swayGroup = new THREE.Group();
    this.bobGroup = new THREE.Group();
    this.recoilGroup = new THREE.Group();
    this.stateGroup = new THREE.Group();
    this.weaponRoot.add(this.swayGroup);
    this.swayGroup.add(this.bobGroup);
    this.bobGroup.add(this.recoilGroup);
    this.recoilGroup.add(this.stateGroup);
    for (const m of Object.values(this.models)) {
      m.group.visible = false;
      this.stateGroup.add(m.group);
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
    this.reloadElapsed = 0;
    this._reloadTransferred = false;
    this.switchT = 0;
    this.switchTo = null;
    this.meleeT = 0;
    this.meleeCooldown = 0;
    this.sprintBlockTimer = 0;
    // visual recoil: impulse on fire, exponential recovery per weapon
    // (frame-rate independent: offset *= exp(-returnRate * dt))
    this.kickZ = 0;
    this.kickRot = 0;
    this.swayX = 0;
    this.swayY = 0;
    this._prevYaw = 0;
    this._prevPitch = 0;
    this._pumpT = 0;
    this._dryFireLatch = false;
    this._triggerLatch = false;
    // combat-effect bookkeeping (stage 3): tracer cadence + burst smoke
    this._shotCounter = 0;
    this._lastShotTime = -99;
    this._burstShots = 0;
    this._flashRot = 0;
    this._flashScale = 0.2;

    this.grenades = 2;
    this.maxGrenades = 3;
    this.grenadeCooldown = 0;
    this.smokeGrenades = 2;
    this.maxSmokeGrenades = 3;
    this.smokeCooldown = 0;
    this.grenadeProjectiles = [];
    this.grenadeGeo = new THREE.SphereGeometry(0.09, 10, 8);
    this.grenadeMat = new THREE.MeshStandardMaterial({
      color: 0x2e3327, metalness: 0.5, roughness: 0.5, emissive: 0xff2200, emissiveIntensity: 0,
    });
    // smoke canister: slim cylinder with a colored band
    this.smokeGeo = new THREE.CylinderGeometry(0.045, 0.045, 0.16, 10);
    this.smokeMat = new THREE.MeshStandardMaterial({
      color: 0x8a9aa8, metalness: 0.6, roughness: 0.4, emissive: 0x88aaff, emissiveIntensity: 0,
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
    this.reloadElapsed = 0;
    this._reloadTransferred = false;
    this._resetReloadPose();
    this.adsT = 0;
    this.kickZ = 0; this.kickRot = 0;
    if (!instant) this.audio.weaponSwap();
  }

  addGrenades(n) {
    this.grenades = Math.min(this.maxGrenades, this.grenades + n);
  }

  addSmokeGrenades(n) {
    this.smokeGrenades = Math.min(this.maxSmokeGrenades, this.smokeGrenades + n);
  }

  /** Partial reserve refill (ammo care packages). */
  addReserve(frac = 0.5) {
    for (const id of this.order) {
      const max = WEAPON_DEFS[id].reserveMax;
      this.reserve[id] = Math.min(max, this.reserve[id] + max * frac);
    }
    this.addGrenades(1);
  }

  resupply() {
    for (const id of this.order) {
      this.reserve[id] = WEAPON_DEFS[id].reserveMax;
      this.ammo[id] = WEAPON_DEFS[id].magSize;
    }
    this.addGrenades(1);
    this.addSmokeGrenades(1);
  }

  resetLoadout() {
    for (const id of this.order) {
      this.ammo[id] = WEAPON_DEFS[id].magSize;
      this.reserve[id] = WEAPON_DEFS[id].reserveMax;
    }
    this.grenades = 2;
    this.smokeGrenades = 2;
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
      this.reloadElapsed += dt;
      const t = this.reloadElapsed / this.def.reloadTime;
      // single defined ammunition transfer event at 65% of the animation.
      // a canceled reload never reaches this event, so no delayed transfer
      // can fire after a weapon change.
      if (!this._reloadTransferred && t >= 0.65) {
        this._reloadTransferred = true;
        this._transferAmmo();
      }
      if (this.reloadT <= 0) this._finishReload();
    } else if (this.state === 'melee') {
      this.meleeT -= dt;
      if (this.meleeT <= 0) this.state = 'idle';
    }
    this.meleeCooldown = Math.max(0, this.meleeCooldown - dt);
    this.grenadeCooldown = Math.max(0, this.grenadeCooldown - dt);
    this.smokeCooldown = Math.max(0, this.smokeCooldown - dt);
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
    // --- smoke grenade ---
    if (input.pressed('smoke') && this.smokeCooldown <= 0 && this.smokeGrenades > 0 && this.state === 'idle') {
      this._throwSmoke();
    }

    // --- ammo trickle regen (keeps arena flow going) ---
    for (const id of this.order) {
      const max = WEAPON_DEFS[id].reserveMax;
      if (this.reserve[id] < max) this.reserve[id] = Math.min(max, this.reserve[id] + dt * 0.8);
    }

    // short smoke wisp once a burst ends (0.14 s after the last shot)
    if (this._burstShots > 0 && this.time - this._lastShotTime > 0.14) {
      this._burstShots = 0;
      const mz = this._muzzleWorldPosition();
      const fdir = this.camera.getWorldDirection(new THREE.Vector3());
      this.effects.muzzleSmoke(mz, fdir);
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
    this.reloadElapsed = 0;
    this._reloadTransferred = false;
    this.audio.reload(d.audio, d.reloadTime);
  }

  _cancelReload() {
    this.state = 'idle';
    this.reloadT = 0;
    this.reloadElapsed = 0;
    this._reloadTransferred = false;
    this._resetReloadPose();
  }

  /** Ammunition moves at one defined animation event (65% of the reload). */
  _transferAmmo() {
    const d = this.def;
    const need = d.magSize - this.ammo[this.current];
    const take = Math.min(need, Math.floor(this.reserve[this.current]));
    this.ammo[this.current] += take;
    this.reserve[this.current] -= take;
  }

  _finishReload() {
    this.state = 'idle';
    this._resetReloadPose();
  }

  /** Return the magazine, support hand and shells to their rest pose. */
  _resetReloadPose() {
    const m = this.model;
    if (!m) return;
    if (m.mag) {
      m.mag.position.set(...m.reload.magWell);
      m.mag.rotation.set(0, 0, 0);
      m.mag.visible = true;
    }
    if (m.supportArm) {
      m.supportArm.position.set(0, 0, 0);
      m.supportArm.rotation.set(0, 0, 0);
    }
    if (m.shells) {
      for (const s of m.shells.children) s.visible = false;
    }
  }

  /**
   * Reload pose animation. Phases (t = elapsed / reloadTime):
   *   0.00-0.20  support hand moves to the magazine well
   *   0.20-0.35  grip + release; magazine drops out of view
   *   0.35-0.60  replacement magazine rises and seats
   *   0.65       ammunition transfer event (handled in update)
   *   0.60-0.85  support hand returns to the grip
   *   0.85-1.00  weapon settles back to the normal pose
   */
  _updateReloadPose() {
    const m = this.model;
    if (!m || !m.reload) return;
    const d = this.def;
    const t = clamp(this.reloadElapsed / d.reloadTime, 0, 1);
    const well = m.reload.magWell;
    const rest = m.reload.handRest;
    // hand offset from rest position toward the mag well
    const toWell = [well[0] - rest[0], well[1] - rest[1], well[2] - rest[2]];

    let handK = 0;   // 0 = at rest, 1 = at the mag well
    let magY = 0;    // magazine vertical offset (0 = seated)
    let magRot = 0;
    if (t < 0.2) {
      handK = t / 0.2;
    } else if (t < 0.35) {
      handK = 1;
      const k = (t - 0.2) / 0.15;
      magY = -k * 0.30;         // old magazine drops out
      magRot = k * 0.5;
    } else if (t < 0.6) {
      handK = 1;
      const k = (t - 0.35) / 0.25;
      magY = -0.30 * (1 - k);   // replacement magazine rises
      magRot = 0.5 * (1 - k);
      if (m.mag) m.mag.visible = true;
    } else if (t < 0.85) {
      handK = 1 - (t - 0.6) / 0.25; // hand returns to the grip
    } else {
      handK = 0;
    }

    if (m.mag) {
      m.mag.position.set(well[0], well[1] + magY, well[2]);
      m.mag.rotation.set(magRot, 0, 0);
      // hide the dropped magazine while the replacement is off-screen
      if (t >= 0.35 && t < 0.42) m.mag.visible = false;
      else if (t >= 0.42) m.mag.visible = true;
    }
    if (m.supportArm) {
      // hand follows the magazine down and up while it is at the well.
      // 0.8 travel keeps the glove on the magazine without leaving the frame.
      const followY = (t >= 0.2 && t < 0.6) ? magY * 0.85 : 0;
      m.supportArm.position.set(
        toWell[0] * handK * 0.8,
        toWell[1] * handK * 0.8 + followY,
        toWell[2] * handK * 0.8
      );
      m.supportArm.rotation.set(0, 0, -0.25 * handK);
    }
    if (m.shells) {
      // shotgun: shells appear at the loading port one by one
      const appearAt = [0.30, 0.45, 0.58];
      m.shells.children.forEach((s, i) => {
        s.visible = t >= appearAt[i] && t < 0.68;
      });
    }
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
    // one tracer for every four player shots (cosmetic only; damage unchanged)
    this._shotCounter++;
    const showTracer = this._shotCounter % 4 === 1;
    for (let i = 0; i < d.pellets; i++) {
      const dir = applySpread(baseDir, spread * (d.pellets > 1 ? rand(0.35, 1) : 1));
      const worldHit = this.physics.raycast(origin, dir, d.range);
      const enemyHit = this.ctx.raycastEnemies(origin, dir, worldHit ? worldHit.dist : d.range);
      const hit = enemyHit && (!worldHit || enemyHit.dist < worldHit.dist) ? enemyHit : worldHit;
      const end = hit ? hit.point : origin.clone().addScaledVector(dir, d.range);

      if (showTracer && (d.pellets === 1 || i === 0)) {
        this.effects.tracer(muzzleWorld, end, d.tracerColor, d.pellets > 1 ? 0.009 : 0.011);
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
    // visual recoil impulse (per-weapon identity; recovery is exponential)
    const adsVisual = lerp(1, 0.7, this.adsT);
    this.kickZ = Math.min(this.kickZ + d.visualKick * adsVisual, 2.2);
    this.kickRot = Math.min(this.kickRot + d.visualKickRot * adsVisual, 3.0);
    // 42 ms flash; rotation + scale randomized once per shot
    this._flashLife = 0.042;
    this._flashRot = rand(0, Math.PI * 2);
    this._flashScale = rand(0.15, 0.22);
    this._lastShotTime = this.time;
    this._burstShots++;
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
      kind: 'frag',
      mesh,
      body: { pos: pos.clone(), vel, radius: 0.09, restitution: 0.42, friction: 0.66 },
      fuse: GRENADE_FUSE,
    });
    this.kickRot = Math.min(this.kickRot + 0.5, 3.0);
  }

  _throwSmoke() {
    this.smokeGrenades--;
    this.smokeCooldown = 1.0;
    this.audio.grenadePin();
    const dir = this.camera.getWorldDirection(new THREE.Vector3());
    const pos = this.camera.position.clone().addScaledVector(dir, 0.5).add(new THREE.Vector3(0, -0.1, 0));
    const mesh = new THREE.Mesh(this.smokeGeo, this.smokeMat.clone());
    mesh.position.copy(pos);
    mesh.castShadow = true;
    this.ctx.scene.add(mesh);
    const vel = dir.clone().multiplyScalar(13);
    vel.y += 3.6;
    vel.x += this.player.velocity.x * 0.5;
    vel.z += this.player.velocity.z * 0.5;
    this.grenadeProjectiles.push({
      kind: 'smoke',
      mesh,
      body: { pos: pos.clone(), vel, radius: 0.06, restitution: 0.35, friction: 0.6 },
      fuse: 1.6,
    });
    this.kickRot = Math.min(this.kickRot + 0.35, 3.0);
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
      const blinkRate = lerp(4, 22, 1 - g.fuse / (g.kind === 'smoke' ? 1.6 : GRENADE_FUSE));
      g.mesh.material.emissiveIntensity = Math.max(0, Math.sin(this.time * blinkRate)) * 3;
      if (g.fuse <= 0) {
        if (g.kind === 'smoke') {
          this.ctx.smokeBurst(g.body.pos.clone());
        } else {
          this.ctx.explode(g.body.pos.clone(), {
            radius: GRENADE_RADIUS, damage: GRENADE_DAMAGE, source: 'player', kind: 'grenade',
          });
        }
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

    // frame-rate-independent visual recoil recovery (per-weapon return rate)
    const decay = Math.exp(-d.recoilReturn * dt);
    this.kickZ *= decay;
    this.kickRot *= decay;

    // --- weaponRoot: base position (hip <-> ADS) + aim cant ---
    const hip = d.hipPos, ads = d.adsPos;
    this.weaponRoot.position.set(
      lerp(hip[0], ads[0], this.adsT),
      lerp(hip[1], ads[1], this.adsT),
      lerp(hip[2], ads[2], this.adsT)
    );
    this.weaponRoot.rotation.set(0, lerp(0.10, 0, this.adsT), lerp(-0.05, 0, this.adsT));

    // --- swayGroup: look sway ---
    const swayScale = 1 - this.adsT * 0.6;
    this.swayGroup.position.set(this.swayX * swayScale, this.swayY * swayScale, 0);
    this.swayGroup.rotation.set(0, 0, 0);

    // --- bobGroup: walking/running bob + breathing ---
    const bob = p._bobAmount;
    const phase = p._bobPhase;
    const bobScale = 1 - this.adsT * 0.7;
    const runBoost = p.sprinting ? 1.5 : 1; // running movement is more pronounced
    this.bobGroup.position.set(
      Math.cos(phase) * 0.012 * bob * bobScale * runBoost,
      Math.sin(phase * 2) * 0.01 * bob * bobScale * runBoost +
        Math.sin(this.time * 1.4) * 0.0035 * (1 - this.adsT * 0.8),
      0
    );

    // --- recoilGroup: visual recoil ---
    this.recoilGroup.position.set(0, 0, this.kickZ * 0.045);
    this.recoilGroup.rotation.set(this.kickRot * 0.05, 0, 0);

    // --- stateGroup: reload / switch / melee / sprint poses + strafe roll ---
    let px = 0, py = 0, pz = 0, rotZ = 0, rotX = 0, rotY = 0;
    if (this.state === 'reloading') {
      const t = clamp(this.reloadElapsed / d.reloadTime, 0, 1);
      const s = Math.sin(Math.PI * t);
      py -= s * 0.08;
      rotZ += s * 0.38;
      rotX += s * 0.26;
      px -= s * 0.02;
      this._updateReloadPose();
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

    rotZ += p._roll * 0.6; // inherit a little of the camera strafe roll
    this.stateGroup.position.set(px, py, pz);
    this.stateGroup.rotation.set(rotX, rotY, rotZ);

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

    // upper arms drop out of frame while aiming down sights
    if (model.upperArms) {
      const showUpper = this.adsT < 0.55;
      for (const m of model.upperArms) m.visible = showUpper;
    }

    // sync the viewmodel key light with the world sun (rotated into camera space)
    if (this.viewKeyLight) {
      const cy = Math.cos(p.yaw), sy = Math.sin(p.yaw);
      const lx = SUN_DIR.x * cy - SUN_DIR.z * sy;
      const lz = SUN_DIR.x * sy + SUN_DIR.z * cy;
      this.viewKeyLight.position.set(lx * 1.2 - 0.3, Math.max(SUN_DIR.y, 0.3) * 1.6 + 0.7, lz * 1.2 + 0.8);
    }

    // muzzle flash sprite follows the muzzle
    if (this._flashLife > 0) {
      this._flashLife -= dt;
      const local = new THREE.Vector3();
      model.muzzle.getWorldPosition(local);
      this.flashSprite.position.copy(local);
      this.flashSprite.material.opacity = Math.max(0, this._flashLife / 0.042);
      this.flashSprite.material.rotation = this._flashRot;
      this.flashSprite.scale.setScalar(this._flashScale);
      this.viewFlashLight.position.copy(local);
      this.viewFlashLight.intensity = 2.2; // reduced: was washing out the receiver
      // world-space flash so the environment lights up too
      if (this._flashLife > 0.024) {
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
      smoke: this.smokeGrenades,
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
