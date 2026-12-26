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
  gl_FragColor = vec4(col, 1.0);
}
`;

export const SUN_DIR = new THREE.Vector3(-0.62, 0.30, -0.42).normalize();

const _camDir = new THREE.Vector3();

export function createEnvironment(scene, renderer, quality = 'high', textures = null) {
  scene.fog = new THREE.Fog(0xb07f56, 45, 300);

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
  const shadowExtent = quality === 'low' ? 40 : 56;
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

  // --- hazy mountain + distant city skyline on the horizon ---
  const horizon = new THREE.Group();
  horizon.name = 'horizon';
  {
    const rng = mulberry32(777);
    const mountainGeos = [];
    const cityGeos = [];
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    // two overlapping rings of wide, low cones read as ridges, not pyramids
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
    // distant city blocks clustered toward the north-west
    for (let i = 0; i < 16; i++) {
      const a = -2.4 + rng() * 1.7;
      const r = 105 + rng() * 55;
      const w = 7 + rng() * 13, h = 10 + rng() * 36, d = 7 + rng() * 13;
      const geo = new THREE.BoxGeometry(w, h, d);
      e.set(0, rng() * TAU, 0);
      q.setFromEuler(e);
      m.compose(new THREE.Vector3(Math.cos(a) * r, h / 2 - 3, Math.sin(a) * r), q, new THREE.Vector3(1, 1, 1));
      geo.applyMatrix4(m);
      cityGeos.push(geo);
    }
    const mountainMat = new THREE.MeshStandardMaterial({ color: 0x2c3140, roughness: 1, metalness: 0, flatShading: true });
    const cityMat = new THREE.MeshStandardMaterial({ color: 0x242832, roughness: 1, metalness: 0 });
    const mountains = mergeGeometries(mountainGeos, false);
    const city = mergeGeometries(cityGeos, false);
    for (const g of [...mountainGeos, ...cityGeos]) g.dispose();
    if (mountains) horizon.add(new THREE.Mesh(mountains, mountainMat));
    if (city) horizon.add(new THREE.Mesh(city, cityMat));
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
      skyMat.uniforms.uTime.value = api._t;
      sky.position.copy(camera.position);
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
      const extent = q === 'low' ? 40 : 56;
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
