// ---------------------------------------------------------------------------
// Environment — dusk sky dome (custom shader), warm low sun with shadows,
// hemisphere fill, haze fog and a PMREM environment map for PBR reflections.
// ---------------------------------------------------------------------------

import * as THREE from 'three';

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
varying vec3 vWorldPos;

void main() {
  vec3 dir = normalize(vWorldPos - cameraPosition);
  float h = dir.y;
  vec3 col = mix(horizonColor, midColor, smoothstep(0.0, 0.22, h));
  col = mix(col, topColor, smoothstep(0.12, 0.65, h));
  col = mix(col, groundColor, smoothstep(0.0, -0.12, h));
  float sun = max(dot(dir, normalize(sunDir)), 0.0);
  col += sunColor * pow(sun, 420.0) * 4.0;   // sun disc
  col += sunColor * pow(sun, 9.0) * 0.30;    // broad glow
  col += sunColor * pow(sun, 2.0) * 0.06;    // haze
  gl_FragColor = vec4(col, 1.0);
}
`;

export const SUN_DIR = new THREE.Vector3(-0.62, 0.30, -0.42).normalize();

export function createEnvironment(scene, renderer, quality = 'high') {
  scene.fog = new THREE.Fog(0xb07f56, 38, 175);

  // --- sky dome ---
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
  const shadowSize = quality === 'low' ? 1024 : 2048;
  sun.shadow.mapSize.set(shadowSize, shadowSize);
  sun.shadow.camera.left = -48;
  sun.shadow.camera.right = 48;
  sun.shadow.camera.top = 48;
  sun.shadow.camera.bottom = -48;
  sun.shadow.camera.near = 20;
  sun.shadow.camera.far = 260;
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

  return {
    sun,
    sky,
    hemi,
    /** Keep the sky centered on the camera so the horizon never shifts. */
    update(camera) {
      sky.position.copy(camera.position);
    },
    setQuality(q) {
      const size = q === 'low' ? 1024 : 2048;
      if (sun.shadow.mapSize.x !== size) {
        sun.shadow.mapSize.set(size, size);
        if (sun.shadow.map) {
          sun.shadow.map.dispose();
          sun.shadow.map = null;
        }
      }
    },
    dispose() {
      sky.geometry.dispose();
      skyMat.dispose();
      if (envRT) envRT.dispose();
    },
  };
}
