// ---------------------------------------------------------------------------
// GradePass — cinematic color grade applied after tone mapping: contrast
// S-curve, saturation lift, teal-orange split toning, vignette and subtle
// animated film grain. Gives the game a filmic look for recordings.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

export const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uGrain: { value: 0.022 },
    uVignette: { value: 0.8 },
    uContrast: { value: 1.06 },
    uSaturation: { value: 1.1 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform vec2 uResolution;
    uniform float uGrain;
    uniform float uVignette;
    uniform float uContrast;
    uniform float uSaturation;
    varying vec2 vUv;

    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb;

      // contrast S-curve
      c = clamp((c - 0.5) * uContrast + 0.5, 0.0, 1.0);

      // saturation
      float l = dot(c, vec3(0.299, 0.587, 0.114));
      c = mix(vec3(l), c, uSaturation);

      // teal-orange split tone: warm highlights, cool shadows
      c += vec3(0.020, 0.007, -0.014) * smoothstep(0.45, 1.0, l);
      c += vec3(-0.010, 0.002, 0.018) * (1.0 - smoothstep(0.0, 0.45, l));

      // vignette
      vec2 d = vUv - 0.5;
      float vig = smoothstep(0.95, 0.30, length(d) * 1.3);
      c *= mix(1.0 - uVignette * 0.32, 1.0, vig);

      // animated film grain
      float g = fract(sin(dot(vUv * uResolution + fract(uTime) * 917.0, vec2(12.9898, 78.233))) * 43758.5453);
      c += (g - 0.5) * uGrain;

      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    }
  `,
};

export function createGradePass() {
  return new ShaderPass(GradeShader);
}
