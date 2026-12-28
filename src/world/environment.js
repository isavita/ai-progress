// ---------------------------------------------------------------------------
// Environment — dusk sky dome (custom shader with drifting FBM clouds), warm
// low sun with shadows, hemisphere fill, haze fog, PMREM environment
// reflections, a hazy mountain/city skyline on the horizon and a lens-flare
// style sun glow that fades when the sun is occluded by geometry.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32, TAU } from '../core/utils.js';

const SKY_VERT = /* glsl */ `
varying vec3 vWorldPos;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const SKY_FRAG = /* glsl */ `
uniform vec3 topColor;
uniform vec3 midColor;
uniform vec3 horizonColor;
uniform vec3 groundColor;
uniform vec3 sunColor;
uniform vec3 sunDir;
uniform vec3 moonDir;
uniform float uTime;
uniform sampler2D uClouds;
varying vec3 vWorldPos;

void main() {
  vec3 dir = normalize(vWorldPos - cameraPosition);
  float h = dir.y;
  vec3 col = mix(horizonColor, midColor, smoothstep(0.0, 0.22, h));
  col = mix(col, topColor, smoothstep(0.12, 0.65, h));
  col = mix(col, groundColor, smoothstep(0.0, -0.12, h));
  float sun = max(dot(dir, normalize(sunDir)), 0.0);

  // drifting cloud deck: two scrolling samples of a baked tileable FBM texture
  // (far cheaper than procedural noise per pixel, looks identical)
  float hy = max(h, 0.02);
  vec2 cuv = dir.xz / (hy + 0.18);
  float t = uTime * 0.004;
  float c1 = texture2D(uClouds, cuv * 0.05 + vec2(t, t * 0.65)).r;
  float c2 = texture2D(uClouds, cuv * 0.13 - vec2(t * 1.4, t * 0.5)).r;
  float c = c1 * 0.65 + c2 * 0.35;
  c = smoothstep(0.38, 0.70, c);
  c *= smoothstep(0.02, 0.16, h) * (1.0 - smoothstep(0.5, 0.92, h));
  vec3 cloudCol = mix(vec3(0.14, 0.11, 0.18), sunColor * 1.5, pow(sun, 4.0) * 0.8 + 0.12);
  col = mix(col, cloudCol, c * 0.9);

  col += sunColor * pow(sun, 420.0) * 2.2;   // sun disc
  col += sunColor * pow(sun, 9.0) * 0.22;    // broad glow
  col += sunColor * pow(sun, 2.0) * 0.06;    // haze

  // pale moon opposite the sun, with a soft halo
  float moon = max(dot(dir, normalize(moonDir)), 0.0);
  col += vec3(0.92, 0.94, 1.0) * pow(moon, 1400.0) * 1.7;
  col += vec3(0.55, 0.62, 0.85) * pow(moon, 32.0) * 0.12;

  gl_FragColor = vec4(col, 1.0);
}
`;

export const SUN_DIR = new THREE.Vector3(-0.62, 0.30, -0.42).normalize();
export const MOON_DIR = new THREE.Vector3(0.52, 0.42, 0.38).normalize();

const _camDir = new THREE.Vector3();

export function createEnvironment(scene, renderer, quality = 'high', textures = null) {
  // Hitman-style aerial haze: distant buildings fade into the warm horizon
  // color instead of a dark brown. Near plane keeps the compound crisp;
  // the far plane pulls the city and mountains into layered haze.
  scene.fog = new THREE.Fog(0xe8b088, 50, 220);

  // --- sky dome ---
  const cloudTex = textures ? textures.get('clouds', 1, 1) : null;
  const skyMat = new THREE.ShaderMaterial({
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    uniforms: {
      topColor: { value: new THREE.Color(0x1c2f52) },
      midColor: { value: new THREE.Color(0x6d4a5e) },
      horizonColor: { value: new THREE.Color(0xe8955a) },
      groundColor: { value: new THREE.Color(0x4a3427) },
      sunColor: { value: new THREE.Color(0xffd9a0) },
      sunDir: { value: SUN_DIR.clone() },
      moonDir: { value: MOON_DIR.clone() },
      uTime: { value: 0 },
      uClouds: { value: cloudTex },
    },
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(420, 32, 16), skyMat);
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  scene.add(sky);

  // --- lights ---
  const sun = new THREE.DirectionalLight(0xffc98f, 3.1);
  sun.position.copy(SUN_DIR).multiplyScalar(120);
  sun.castShadow = true;
  const shadowSize = quality === 'high' ? 2048 : 1024;
  const shadowExtent = quality === 'high' ? 72 : quality === 'medium' ? 64 : 48;
  sun.shadow.mapSize.set(shadowSize, shadowSize);
  sun.shadow.camera.left = -shadowExtent;
  sun.shadow.camera.right = shadowExtent;
  sun.shadow.camera.top = shadowExtent;
  sun.shadow.camera.bottom = -shadowExtent;
  sun.shadow.camera.near = 20;
  sun.shadow.camera.far = 240;
  sun.shadow.bias = -0.00035;
  sun.shadow.normalBias = 0.035;
  scene.add(sun);
  scene.add(sun.target);

  const hemi = new THREE.HemisphereLight(0x9db4d8, 0x4a3728, 0.95);
  scene.add(hemi);

  const fill = new THREE.AmbientLight(0x40364a, 0.55);
  scene.add(fill);

  // --- PBR environment reflections from the sky itself ---
  let envRT = null;
  try {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    const skyClone = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), skyMat);
    envScene.add(skyClone);
    const groundDisc = new THREE.Mesh(
      new THREE.CircleGeometry(90, 24),
      new THREE.MeshBasicMaterial({ color: 0x3a2c22 })
    );
    groundDisc.rotation.x = -Math.PI / 2;
    groundDisc.position.y = -1.5;
    envScene.add(groundDisc);
    envRT = pmrem.fromScene(envScene, 0.03, 0.1, 400);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.38;
    pmrem.dispose();
  } catch (e) {
    console.warn('PMREM environment failed, continuing without it', e);
  }

  // --- outer ground: extends the world beyond the playable map ---------------
  {
    const outerGround = new THREE.Mesh(
      new THREE.PlaneGeometry(600, 600),
      new THREE.MeshStandardMaterial({ color: 0x3a332b, roughness: 1, metalness: 0 })
    );
    outerGround.rotation.x = -Math.PI / 2;
    outerGround.position.y = -0.04;
    scene.add(outerGround);
  }

  // --- hazy mountains + distant city + industrial mid-ground ------------------
  const horizon = new THREE.Group();
  horizon.name = 'horizon';
  const animated = { warningLights: [], smoke: [], traffic: [], birds: [] };
  {
    const rng = mulberry32(777);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const compose = (x, y, z, ry = 0) => {
      e.set(0, ry, 0);
      q.setFromEuler(e);
      return m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(1, 1, 1));
    };
    // scale box UVs so one facade tile spans ~16m wide x 20m tall
    const scaleBoxUV = (geo, sx, sy, sz) => {
      const uv = geo.attributes.uv;
      const dims = [[sz, sy], [sz, sy], [sx, sz], [sx, sz], [sx, sy], [sx, sy]];
      for (let f = 0; f < 6; f++) {
        const [w, h] = dims[f];
        for (let i = 0; i < 4; i++) {
          const idx = f * 4 + i;
          uv.setXY(idx, (uv.getX(idx) * w) / 16, (uv.getY(idx) * h) / 20);
        }
      }
      uv.needsUpdate = true;
    };

    // two overlapping rings of wide, low cones read as ridges, not pyramids
    const mountainGeos = [];
    for (let ring = 0; ring < 2; ring++) {
      const count = ring === 0 ? 34 : 22;
      for (let i = 0; i < count; i++) {
        const a = (i / count) * TAU + rng() * 0.25 + ring * 0.13;
        const r = (ring === 0 ? 150 : 205) + rng() * 60;
        const h = (ring === 0 ? 14 : 26) + rng() * (ring === 0 ? 26 : 44);
        const rad = 34 + rng() * 42;
        const geo = new THREE.ConeGeometry(rad, h, 8 + Math.floor(rng() * 3), 1);
        e.set(0, rng() * TAU, 0);
        q.setFromEuler(e);
        m.compose(
          new THREE.Vector3(Math.cos(a) * r, h / 2 - 10, Math.sin(a) * r),
          q,
          new THREE.Vector3(1, 0.55 + rng() * 0.5, 0.7 + rng() * 0.6)
        );
        geo.applyMatrix4(m);
        mountainGeos.push(geo);
      }
    }
    const mountainMat = new THREE.MeshStandardMaterial({ color: 0x2c3140, roughness: 1, metalness: 0, flatShading: true });
    const mountains = mergeGeometries(mountainGeos, false);
    for (const g of mountainGeos) g.dispose();
    if (mountains) {
      const mesh = new THREE.Mesh(mountains, mountainMat);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      horizon.add(mesh);
    }

    // --- distant city with lit facades ----------------------------------------
    const facadeMats = ['office', 'residential', 'glass'].map((v) => {
      const tex = textures ? textures.get('facade', 1, 1, v) : null;
      return new THREE.MeshStandardMaterial({
        color: tex ? 0xffffff : 0x2b313d,
        map: tex, emissiveMap: tex,
        emissive: new THREE.Color(0xffffff), emissiveIntensity: tex ? 1.15 : 0,
        roughness: 0.85, metalness: 0.15,
      });
    });
    const detailMat = new THREE.MeshStandardMaterial({ color: 0x1c2028, roughness: 0.8, metalness: 0.4 });
    const cityBuckets = [[], [], []];
    const detailGeos = [];
    const warningSpots = [];

    const addBuilding = (x, z, w, d, h, variant, rotY, buckets = cityBuckets, details = detailGeos) => {
      const geo = new THREE.BoxGeometry(w, h, d);
      scaleBoxUV(geo, w, h, d);
      geo.applyMatrix4(compose(x, h / 2 - 2, z, rotY));
      buckets[variant].push(geo);
      let topY = h - 2;
      let cw = w, cd = d;
      // Subtle setbacks only: real towers step in slightly, not ziggurat-style.
      // One setback max, shrinking 8-15 percent, sometimes off-center.
      if (h > 26 && rng() < 0.35) {
        const shrink = 0.85 + rng() * 0.1;
        cw *= shrink;
        cd *= shrink;
        const sh = h * (0.06 + rng() * 0.1);
        const ox = (rng() - 0.5) * (w - cw) * 0.8;
        const oz = (rng() - 0.5) * (d - cd) * 0.8;
        const g2 = new THREE.BoxGeometry(cw, sh, cd);
        scaleBoxUV(g2, cw, sh, cd);
        g2.applyMatrix4(compose(x + ox, topY + sh / 2, z + oz, rotY));
        buckets[variant].push(g2);
        topY += sh;
      }
      // Flat roof with a parapet rim — reads as a real roof, not a pyramid.
      const rimH = 0.5 + rng() * 0.5;
      const rimT = 0.25;
      const rimGeos = [
        [cw, rimH, rimT, 0, topY + rimH / 2, cd / 2 - rimT / 2],
        [cw, rimH, rimT, 0, topY + rimH / 2, -cd / 2 + rimT / 2],
        [rimT, rimH, cd, cw / 2 - rimT / 2, topY + rimH / 2, 0],
        [rimT, rimH, cd, -cw / 2 + rimT / 2, topY + rimH / 2, 0],
      ];
      for (const [rw, rh, rd, ox, oy, oz] of rimGeos) {
        const rg = new THREE.BoxGeometry(rw, rh, rd);
        rg.applyMatrix4(compose(x + ox, oy, z + oz, rotY));
        details.push(rg);
      }
      const roll = rng();
      if (h > 30 && roll < 0.4) {
        // Straight antenna mast with crossbars — no cone spikes.
        const ah = 4 + rng() * 7;
        const ag = new THREE.CylinderGeometry(0.09, 0.12, ah, 6);
        ag.applyMatrix4(compose(x, topY + ah / 2, z, rotY));
        details.push(ag);
        for (let b = 1; b <= 2; b++) {
          const bg = new THREE.BoxGeometry(1.6 - b * 0.4, 0.08, 0.08);
          bg.applyMatrix4(compose(x, topY + ah * (b / 3), z, rotY));
          details.push(bg);
        }
        topY += ah;
        if (h > 45) warningSpots.push(new THREE.Vector3(x, topY + 0.6, z));
      } else if (roll < 0.85) {
        // Off-center rooftop mechanical penthouse + HVAC units.
        const bw = 2 + rng() * 3;
        const bh = 1.2 + rng() * 1.8;
        const bg = new THREE.BoxGeometry(bw, bh, bw * (0.7 + rng() * 0.5));
        bg.applyMatrix4(compose(
          x + (rng() - 0.5) * cw * 0.5, topY + bh / 2, z + (rng() - 0.5) * cd * 0.5, rotY));
        details.push(bg);
        const units = 1 + Math.floor(rng() * 3);
        for (let u = 0; u < units; u++) {
          const uw = 0.8 + rng() * 1.2;
          const ug = new THREE.BoxGeometry(uw, 0.5 + rng() * 0.5, uw * 0.8);
          ug.applyMatrix4(compose(
            x + (rng() - 0.5) * cw * 0.7, topY + 0.4, z + (rng() - 0.5) * cd * 0.7, rotY));
          details.push(ug);
        }
      }
    };

    // city spread across the northern arc (west -> north -> east)
    // (skip the elevated-highway corridor on the east side)
    const inHighwayCorridor = (x, z) => Math.abs(x - 82) < 14 && Math.abs(z) > 85;
    const CITY_N = 46;
    for (let i = 0; i < CITY_N; i++) {
      const a = -2.95 + (i / CITY_N) * 2.8 + (rng() - 0.5) * 0.1;
      const r = 115 + rng() * 100;
      const w = 8 + rng() * 14, d = 8 + rng() * 14;
      const h = 12 + Math.pow(rng(), 1.7) * 58;
      const variant = rng() < 0.45 ? 0 : rng() < 0.75 ? 1 : 2;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (inHighwayCorridor(x, z)) continue;
      addBuilding(x, z, w, d, h, variant, rng() * Math.PI);
    }
    // a few southern buildings so the skyline isn't empty behind the player
    for (let i = 0; i < 10; i++) {
      const a = 0.35 + rng() * 2.4;
      const r = 130 + rng() * 80;
      const w = 9 + rng() * 12, d = 9 + rng() * 12;
      const h = 10 + Math.pow(rng(), 1.8) * 34;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (inHighwayCorridor(x, z)) continue;
      addBuilding(x, z, w, d, h, rng() < 0.6 ? 0 : 1, rng() * Math.PI);
    }

    // landmark TV tower due north
    {
      const tx = 6, tz = -195;
      const shaft = new THREE.CylinderGeometry(1.6, 3.2, 88, 8);
      shaft.applyMatrix4(compose(tx, 42, tz));
      detailGeos.push(shaft);
      const deck = new THREE.CylinderGeometry(6.5, 5.5, 5, 10);
      deck.applyMatrix4(compose(tx, 58, tz));
      detailGeos.push(deck);
      const upper = new THREE.CylinderGeometry(0.9, 1.4, 30, 6);
      upper.applyMatrix4(compose(tx, 75.5, tz));
      detailGeos.push(upper);
      const spire = new THREE.ConeGeometry(0.9, 22, 6);
      spire.applyMatrix4(compose(tx, 101.5, tz));
      detailGeos.push(spire);
      warningSpots.push(new THREE.Vector3(tx, 113, tz));
      warningSpots.push(new THREE.Vector3(tx, 61.5, tz));
    }

    const mergeInto = (geos, mat) => {
      if (geos.length === 0) return;
      const merged = mergeGeometries(geos, false);
      for (const g of geos) g.dispose();
      if (!merged) return;
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      horizon.add(mesh);
    };
    for (let v = 0; v < 3; v++) mergeInto(cityBuckets[v], facadeMats[v]);
    mergeInto(detailGeos, detailMat);

    // blinking aircraft warning lights on the tallest structures
    for (const spot of warningSpots) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xff2200, transparent: true, opacity: 1, fog: false });
      const light = new THREE.Mesh(new THREE.SphereGeometry(1.1, 6, 5), mat);
      light.position.copy(spot);
      horizon.add(light);
      animated.warningLights.push({ mat, phase: rng() * TAU });
    }

    // --- industrial mid-ground just outside the perimeter ----------------------
    const indBuckets = [[], [], []];
    const indDetail = [];
    const siloMat = new THREE.MeshStandardMaterial({ color: 0x5a6068, roughness: 0.5, metalness: 0.65 });
    const rustMat = new THREE.MeshStandardMaterial({ color: 0x5a4034, roughness: 0.9, metalness: 0.3 });
    const siloGeos = [];
    const chimneyGeos = [];
    addBuilding(-78, -22, 22, 14, 9, 0, 0.3, indBuckets, indDetail);
    addBuilding(96, -42, 18, 12, 8, 1, -0.2, indBuckets, indDetail);
    addBuilding(-84, 36, 16, 12, 7.5, 0, 0.1, indBuckets, indDetail);
    addBuilding(98, 44, 20, 13, 8.5, 2, 0.5, indBuckets, indDetail);
    const addSilo = (x, z, r, h) => {
      const body = new THREE.CylinderGeometry(r, r, h, 12);
      body.applyMatrix4(compose(x, h / 2, z));
      siloGeos.push(body);
      const top = new THREE.ConeGeometry(r * 1.05, r * 0.8, 12);
      top.applyMatrix4(compose(x, h + r * 0.4, z));
      siloGeos.push(top);
    };
    addSilo(-72, 26, 2.8, 16);
    addSilo(-67.5, 26, 2.8, 16);
    addSilo(-69.7, 31, 2.8, 16);
    addSilo(-74, -50, 3.2, 18);
    addSilo(-79, -50, 3.2, 18);
    // chimney stacks with drifting smoke
    for (const [cx, cz, ch] of [[-70, 10, 30], [90, -16, 34]]) {
      const stack = new THREE.CylinderGeometry(0.9, 1.4, ch, 8);
      stack.applyMatrix4(compose(cx, ch / 2, cz));
      chimneyGeos.push(stack);
      if (textures) {
        const smokeTex = textures.sprite('smoke');
        for (let i = 0; i < 4; i++) {
          const mat = new THREE.SpriteMaterial({
            map: smokeTex, color: 0x6a6a72, transparent: true, opacity: 0, depthWrite: false,
          });
          const sp = new THREE.Sprite(mat);
          sp.position.set(cx, ch, cz);
          horizon.add(sp);
          animated.smoke.push({ sp, mat, cx, cz, top: ch, phase: i / 4 + rng() * 0.08, drift: 0.6 + rng() * 0.5 });
        }
      }
    }
    for (let v = 0; v < 3; v++) mergeInto(indBuckets[v], facadeMats[v]);
    mergeInto(indDetail, detailMat);
    mergeInto(siloGeos, siloMat);
    mergeInto(chimneyGeos, rustMat);

    // --- elevated highway with dusk traffic (east side, visible over the wall) --
    {
      const HWX = 82, DECK_Y = 8.6, HALF_L = 160;
      const concreteMat = new THREE.MeshStandardMaterial({ color: 0x4a4a4e, roughness: 0.95 });
      const deckGeos = [];
      // deck slab + guard rails
      const deck = new THREE.BoxGeometry(8, 0.6, HALF_L * 2);
      deck.applyMatrix4(compose(HWX, DECK_Y + 0.3, 0));
      deckGeos.push(deck);
      for (const s of [-1, 1]) {
        const rail = new THREE.BoxGeometry(0.25, 1.0, HALF_L * 2);
        rail.applyMatrix4(compose(HWX + s * 3.9, DECK_Y + 1.1, 0));
        deckGeos.push(rail);
      }
      // support pillars
      for (let z = -HALF_L + 10; z <= HALF_L - 10; z += 20) {
        const pillar = new THREE.BoxGeometry(1.6, DECK_Y, 1.6);
        pillar.applyMatrix4(compose(HWX, DECK_Y / 2, z));
        deckGeos.push(pillar);
        const cap = new THREE.BoxGeometry(7, 0.5, 1.8);
        cap.applyMatrix4(compose(HWX, DECK_Y - 0.25, z));
        deckGeos.push(cap);
      }
      // lane dashes on the deck
      for (let z = -HALF_L + 2; z < HALF_L; z += 6) {
        const g = new THREE.BoxGeometry(0.2, 0.02, 2.4);
        g.applyMatrix4(compose(HWX, DECK_Y + 0.61, z));
        deckGeos.push(g);
      }
      mergeInto(deckGeos, concreteMat);
      // headlights flowing +z in the near lane, taillights -z in the far lane
      for (let i = 0; i < 14; i++) {
        const head = i % 2 === 0;
        const mat = new THREE.SpriteMaterial({
          color: head ? 0xfff0c8 : 0xff3020, transparent: true, opacity: 0.95,
          blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
        });
        const sp = new THREE.Sprite(mat);
        sp.scale.set(1.5, 0.8, 1);
        sp.position.set(head ? HWX - 2 : HWX + 2, DECK_Y + 1.0, -HALF_L + rng() * HALF_L * 2);
        horizon.add(sp);
        animated.traffic.push({ sp, head, speed: 14 + rng() * 12, halfL: HALF_L });
      }
    }

    // --- birds circling above the compound --------------------------------------
    {
      const birdMat = new THREE.MeshBasicMaterial({ color: 0x14161c, side: THREE.DoubleSide, fog: false });
      const birdGeo = new THREE.BufferGeometry();
      birdGeo.setAttribute('position', new THREE.Float32BufferAttribute([
        0, 0, 0.35, -1.1, 0.15, -0.25, 0, 0, -0.1,
        0, 0, 0.35, 0, 0, -0.1, 1.1, 0.15, -0.25,
      ], 3));
      birdGeo.computeVertexNormals();
      for (let i = 0; i < 6; i++) {
        const bird = new THREE.Mesh(birdGeo, birdMat);
        horizon.add(bird);
        animated.birds.push({
          mesh: bird, radius: 32 + rng() * 26, height: 24 + rng() * 14,
          angle: rng() * TAU, speed: (0.08 + rng() * 0.1) * (rng() < 0.5 ? 1 : -1),
          cx: (rng() - 0.5) * 30, cz: -10 + (rng() - 0.5) * 30, bob: rng() * TAU,
        });
      }
    }

    scene.add(horizon);
  }

  // --- sun flare sprites (fade when looking away or when occluded) ---
  const flareGroup = new THREE.Group();
  flareGroup.name = 'sunflare';
  let glowMat = null, coreMat = null;
  if (textures) {
    const flareTex = textures.sprite('flare');
    glowMat = new THREE.SpriteMaterial({
      map: flareTex, color: 0xffc890, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, fog: false,
    });
    coreMat = new THREE.SpriteMaterial({
      map: flareTex, color: 0xfff2d8, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, fog: false,
    });
    const glow = new THREE.Sprite(glowMat);
    glow.scale.set(36, 36, 1);
    const core = new THREE.Sprite(coreMat);
    core.scale.set(12, 12, 1);
    flareGroup.add(glow, core);
    flareGroup.renderOrder = 5;
    scene.add(flareGroup);
  }

  const api = {
    sun,
    sky,
    hemi,
    sunOccluded: false,
    _t: 0,
    /** Keep the sky centered on the camera; animate clouds + sun flare. */
    update(camera, dt = 0.016) {
      api._t += dt;
      const t = api._t;
      skyMat.uniforms.uTime.value = t;
      sky.position.copy(camera.position);

      // blinking aircraft warning lights
      for (const w of animated.warningLights) {
        w.mat.opacity = Math.sin(t * 2.2 + w.phase) > 0.55 ? 1 : 0.07;
      }
      // chimney smoke: rise, drift, expand, fade (looping)
      for (const s of animated.smoke) {
        s.phase += dt * 0.055 * s.drift;
        if (s.phase > 1) s.phase -= 1;
        const p = s.phase;
        s.sp.position.set(s.cx + p * 14 * s.drift, s.top + p * 20, s.cz + p * 4);
        const sc = 2.5 + p * 9;
        s.sp.scale.set(sc, sc, 1);
        s.mat.opacity = Math.sin(p * Math.PI) * 0.3;
      }
      // highway traffic
      for (const v of animated.traffic) {
        v.sp.position.z += (v.head ? 1 : -1) * v.speed * dt;
        if (v.sp.position.z > v.halfL) v.sp.position.z = -v.halfL;
        if (v.sp.position.z < -v.halfL) v.sp.position.z = v.halfL;
      }
      // circling birds
      for (const b of animated.birds) {
        b.angle += b.speed * dt;
        b.mesh.position.set(
          b.cx + Math.cos(b.angle) * b.radius,
          b.height + Math.sin(t * 0.7 + b.bob) * 1.5,
          b.cz + Math.sin(b.angle) * b.radius
        );
        const dir = Math.sign(b.speed);
        b.mesh.rotation.y = Math.atan2(-Math.sin(b.angle) * dir, Math.cos(b.angle) * dir);
        b.mesh.rotation.z = Math.sin(t * 6 + b.bob) * 0.25;
      }

      if (flareGroup && glowMat) {
        camera.getWorldDirection(_camDir);
        const dot = _camDir.dot(SUN_DIR);
        const vis = THREE.MathUtils.smoothstep(dot, 0.55, 0.92) * (api.sunOccluded ? 0 : 1);
        flareGroup.position.copy(camera.position).addScaledVector(SUN_DIR, 380);
        glowMat.opacity = vis * 0.3;
        coreMat.opacity = vis * 0.65;
        flareGroup.visible = vis > 0.01;
      }
    },
    setQuality(q) {
      const size = q === 'high' ? 2048 : 1024;
      const extent = q === 'high' ? 72 : q === 'medium' ? 64 : 48;
      if (sun.shadow.mapSize.x !== size) {
        sun.shadow.mapSize.set(size, size);
        if (sun.shadow.map) {
          sun.shadow.map.dispose();
          sun.shadow.map = null;
        }
      }
      if (sun.shadow.camera.right !== extent) {
        sun.shadow.camera.left = -extent;
        sun.shadow.camera.right = extent;
        sun.shadow.camera.top = extent;
        sun.shadow.camera.bottom = -extent;
        sun.shadow.camera.updateProjectionMatrix();
      }
    },
    dispose() {
      sky.geometry.dispose();
      skyMat.dispose();
      if (envRT) envRT.dispose();
    },
  };
  return api;
}
