// ---------------------------------------------------------------------------
// Effects — pooled visual effects: GPU point particles (sparks/smoke/blood),
// bullet tracers, impact decals, shell casings, muzzle flashes, explosions
// and spawn beacons. All pools are preallocated; nothing allocates per shot.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import { rand, randInt, clamp } from '../core/utils.js';

// reusable temps for the traveling-tracer update (no per-frame allocations)
const _tracerHead = new THREE.Vector3();
const _tracerTail = new THREE.Vector3();

const PARTICLE_VERT = /* glsl */ `
attribute float aSize;
attribute float aAlpha;
attribute vec3 aColor;
varying float vAlpha;
varying vec3 vColor;
void main() {
  vAlpha = aAlpha;
  vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * (280.0 / max(0.2, -mv.z));
  gl_Position = projectionMatrix * mv;
}
`;

const PARTICLE_FRAG = /* glsl */ `
uniform sampler2D uMap;
varying float vAlpha;
varying vec3 vColor;
void main() {
  vec4 tex = texture2D(uMap, gl_PointCoord);
  float a = tex.a * vAlpha;
  if (a < 0.008) discard;
  gl_FragColor = vec4(vColor * tex.rgb, a);
}
`;

class ParticlePool {
  constructor(scene, texture, max, blending) {
    this.max = max;
    this.particles = [];
    this.cursor = 0;
    const geo = new THREE.BufferGeometry();
    this.positions = new Float32Array(max * 3);
    this.colors = new Float32Array(max * 3);
    this.sizes = new Float32Array(max);
    this.alphas = new Float32Array(max);
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.colors, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphas, 1));
    this.geo = geo;
    const mat = new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VERT,
      fragmentShader: PARTICLE_FRAG,
      uniforms: { uMap: { value: texture } },
      transparent: true,
      depthWrite: false,
      blending,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
    for (let i = 0; i < max; i++) {
      this.particles.push({
        active: false, pos: new THREE.Vector3(), vel: new THREE.Vector3(),
        life: 0, maxLife: 1, size0: 1, size1: 1, gravity: 0, drag: 0,
        color: new THREE.Color(), brightness: 1,
      });
      this.positions[i * 3 + 1] = -9999;
    }
  }

  spawn(opts) {
    const p = this.particles[this.cursor];
    this.cursor = (this.cursor + 1) % this.max;
    p.active = true;
    p.pos.copy(opts.pos);
    p.vel.copy(opts.vel || new THREE.Vector3());
    p.maxLife = opts.life ?? 0.5;
    p.life = p.maxLife;
    p.size0 = opts.size0 ?? 0.1;
    p.size1 = opts.size1 ?? p.size0;
    p.gravity = opts.gravity ?? 0;
    p.drag = opts.drag ?? 0;
    p.color.set(opts.color ?? 0xffffff);
    p.brightness = opts.brightness ?? 1;
    return p;
  }

  update(dt) {
    const pos = this.positions, col = this.colors, siz = this.sizes, alp = this.alphas;
    for (let i = 0; i < this.max; i++) {
      const p = this.particles[i];
      if (!p.active) { alp[i] = 0; continue; }
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        alp[i] = 0;
        pos[i * 3 + 1] = -9999;
        continue;
      }
      p.vel.y -= p.gravity * dt;
      if (p.drag > 0) p.vel.multiplyScalar(Math.exp(-p.drag * dt));
      p.pos.addScaledVector(p.vel, dt);
      if (p.pos.y < 0.02 && p.gravity > 0) {
        p.pos.y = 0.02;
        p.vel.y *= -0.3;
        p.vel.x *= 0.6;
        p.vel.z *= 0.6;
      }
      const t = 1 - p.life / p.maxLife;
      pos[i * 3] = p.pos.x;
      pos[i * 3 + 1] = p.pos.y;
      pos[i * 3 + 2] = p.pos.z;
      col[i * 3] = p.color.r * p.brightness;
      col[i * 3 + 1] = p.color.g * p.brightness;
      col[i * 3 + 2] = p.color.b * p.brightness;
      siz[i] = p.size0 + (p.size1 - p.size0) * t;
      alp[i] = Math.pow(1 - t, 1.4);
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aColor.needsUpdate = true;
    this.geo.attributes.aSize.needsUpdate = true;
    this.geo.attributes.aAlpha.needsUpdate = true;
  }
}

export class Effects {
  constructor(scene, textures) {
    this.scene = scene;
    this.textures = textures;

    this.sparks = new ParticlePool(scene, textures.sprite('spark'), 500, THREE.AdditiveBlending);
    this.smoke = new ParticlePool(scene, textures.sprite('smoke'), 260, THREE.NormalBlending);
    this.blood = new ParticlePool(scene, textures.sprite('blood'), 200, THREE.NormalBlending);
    this.glow = new ParticlePool(scene, textures.sprite('flare'), 120, THREE.AdditiveBlending);

    // --- tracers ---
    // Each tracer is a short bright segment that travels from muzzle to
    // impact; the tail trails behind and the whole segment fades out.
    this.tracers = [];
    const tracerGeo = new THREE.BoxGeometry(1, 1, 1);
    for (let i = 0; i < 28; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffdd99, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const mesh = new THREE.Mesh(tracerGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      scene.add(mesh);
      this.tracers.push({
        mesh, life: 0, maxLife: 0.09,
        from: new THREE.Vector3(), to: new THREE.Vector3(),
      });
    }
    this._tracerCursor = 0;

    // --- decals ---
    this.decals = [];
    const decalGeo = new THREE.PlaneGeometry(1, 1);
    const decalMat = new THREE.MeshBasicMaterial({
      map: textures.sprite('bulletHole'), transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -4, opacity: 0.9,
    });
    for (let i = 0; i < 70; i++) {
      const mesh = new THREE.Mesh(decalGeo, decalMat);
      mesh.visible = false;
      scene.add(mesh);
      this.decals.push(mesh);
    }
    this._decalCursor = 0;

    // --- shell casings ---
    this.casings = [];
    const casingGeo = new THREE.BoxGeometry(0.022, 0.022, 0.055);
    const casingMat = new THREE.MeshStandardMaterial({ color: 0xc9a23f, metalness: 0.9, roughness: 0.35 });
    for (let i = 0; i < 24; i++) {
      const mesh = new THREE.Mesh(casingGeo, casingMat);
      mesh.visible = false;
      mesh.castShadow = false;
      scene.add(mesh);
      this.casings.push({ mesh, vel: new THREE.Vector3(), spin: new THREE.Vector3(), life: 0, active: false });
    }
    this._casingCursor = 0;

    // --- muzzle flash light + sprite (world space, for enemies) ---
    this.flashLight = new THREE.PointLight(0xffc070, 0, 12, 2);
    this.flashLight.visible = false; // stage 8: enabled only while flashing
    scene.add(this.flashLight);
    this._flashLightLife = 0;
    this.flashSprites = [];
    for (let i = 0; i < 6; i++) {
      const mat = new THREE.SpriteMaterial({
        map: textures.sprite('flash'), color: 0xffd9a0, transparent: true,
        blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      scene.add(sprite);
      this.flashSprites.push({ sprite, life: 0 });
    }
    this._flashCursor = 0;

    // --- explosions ---
    this.explosionLight = new THREE.PointLight(0xffa050, 0, 40, 2);
    this.explosionLight.visible = false; // stage 8: enabled only while burning
    scene.add(this.explosionLight);
    this._explosionLightLife = 0;
    this.fireballs = [];
    const fireballGeo = new THREE.SphereGeometry(1, 16, 12); // shared (stage 8)
    for (let i = 0; i < 3; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffa040, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const mesh = new THREE.Mesh(fireballGeo, mat);
      mesh.visible = false;
      scene.add(mesh);
      this.fireballs.push({ mesh, life: 0, maxLife: 0.32, radius: 1 });
    }
    this._fireballCursor = 0;
    this.rings = [];
    for (let i = 0; i < 4; i++) {
      const mat = new THREE.SpriteMaterial({
        map: textures.sprite('ring'), color: 0xffc890, transparent: true,
        blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      scene.add(sprite);
      this.rings.push({ sprite, life: 0, maxLife: 0.45, radius: 1 });
    }
    this._ringCursor = 0;
    this.debris = [];
    const debrisGeo = new THREE.BoxGeometry(0.12, 0.08, 0.16);
    const debrisMat = new THREE.MeshStandardMaterial({ color: 0x3a3a3e, roughness: 0.9 });
    for (let i = 0; i < 20; i++) {
      const mesh = new THREE.Mesh(debrisGeo, debrisMat);
      mesh.visible = false;
      scene.add(mesh);
      this.debris.push({ mesh, vel: new THREE.Vector3(), spin: new THREE.Vector3(), life: 0, active: false });
    }
    this._debrisCursor = 0;
    this.scorches = [];
    const scorchMat = new THREE.MeshBasicMaterial({
      map: textures.sprite('smoke'), color: 0x080808, transparent: true, opacity: 0.75,
      depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3,
    });
    const scorchGeo = new THREE.PlaneGeometry(1, 1); // shared (stage 8)
    for (let i = 0; i < 8; i++) {
      const mesh = new THREE.Mesh(scorchGeo, scorchMat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.visible = false;
      scene.add(mesh);
      this.scorches.push(mesh);
    }
    this._scorchCursor = 0;
  }

  update(dt) {
    this.sparks.update(dt);
    this.smoke.update(dt);
    this.blood.update(dt);
    this.glow.update(dt);

    for (const t of this.tracers) {
      if (t.life > 0) {
        t.life -= dt;
        const k = 1 - Math.max(0, t.life) / t.maxLife; // 0..1 travel progress
        const headT = Math.min(1, k * 1.2);
        const tailT = Math.max(0, k * 1.2 - 0.3); // tail trails 30% behind
        _tracerHead.lerpVectors(t.from, t.to, headT);
        _tracerTail.lerpVectors(t.from, t.to, tailT);
        t.mesh.position.copy(_tracerTail).add(_tracerHead).multiplyScalar(0.5);
        t.mesh.lookAt(_tracerHead);
        t.mesh.scale.z = Math.max(0.05, _tracerHead.distanceTo(_tracerTail));
        t.mesh.material.opacity = k < 0.75 ? 0.9 : Math.max(0, 0.9 * (1 - (k - 0.75) / 0.25));
        if (t.life <= 0) t.mesh.visible = false;
      }
    }
    for (const c of this.casings) {
      if (!c.active) continue;
      c.life -= dt;
      if (c.life <= 0) { c.active = false; c.mesh.visible = false; continue; }
      c.vel.y -= 18 * dt;
      c.mesh.position.addScaledVector(c.vel, dt);
      if (c.mesh.position.y < 0.03) {
        c.mesh.position.y = 0.03;
        c.vel.y *= -0.35;
        c.vel.x *= 0.7;
        c.vel.z *= 0.7;
        c.spin.multiplyScalar(0.7);
      }
      c.mesh.rotation.x += c.spin.x * dt;
      c.mesh.rotation.y += c.spin.y * dt;
      c.mesh.rotation.z += c.spin.z * dt;
    }
    for (const f of this.flashSprites) {
      if (f.life > 0) {
        f.life -= dt;
        f.sprite.material.opacity = Math.max(0, f.life / 0.06);
        if (f.life <= 0) f.sprite.visible = false;
      }
    }
    if (this._flashLightLife > 0) {
      this._flashLightLife -= dt;
      this.flashLight.intensity = Math.max(0, this._flashLightLife / 0.07) * 22;
      this.flashLight.visible = true;
    } else if (this.flashLight.visible) {
      this.flashLight.intensity = 0;
      this.flashLight.visible = false; // stage 8: idle lights cost no fragments
    }

    if (this._explosionLightLife > 0) {
      this._explosionLightLife -= dt;
      this.explosionLight.intensity = Math.max(0, this._explosionLightLife / 0.4) * 500;
      this.explosionLight.visible = true;
    } else if (this.explosionLight.visible) {
      this.explosionLight.intensity = 0;
      this.explosionLight.visible = false;
    }

    for (const f of this.fireballs) {
      if (f.life > 0) {
        f.life -= dt;
        const t = 1 - f.life / f.maxLife;
        const s = f.radius * (0.25 + t * 0.9);
        f.mesh.scale.setScalar(s);
        f.mesh.material.opacity = Math.max(0, 1 - t) * 0.95;
        if (f.life <= 0) f.mesh.visible = false;
      }
    }
    for (const r of this.rings) {
      if (r.life > 0) {
        r.life -= dt;
        const t = 1 - r.life / r.maxLife;
        r.sprite.scale.setScalar(r.radius * (0.2 + t * 1.4));
        r.sprite.material.opacity = Math.max(0, 1 - t) * 0.8;
        if (r.life <= 0) r.sprite.visible = false;
      }
    }
    for (const d of this.debris) {
      if (!d.active) continue;
      d.life -= dt;
      if (d.life <= 0) { d.active = false; d.mesh.visible = false; continue; }
      d.vel.y -= 20 * dt;
      d.mesh.position.addScaledVector(d.vel, dt);
      if (d.mesh.position.y < 0.06) {
        d.mesh.position.y = 0.06;
        d.vel.y *= -0.4;
        d.vel.x *= 0.65;
        d.vel.z *= 0.65;
      }
      d.mesh.rotation.x += d.spin.x * dt;
      d.mesh.rotation.y += d.spin.y * dt;
    }
  }

  tracer(from, to, color = 0xffdd99, width = 0.012) {
    const t = this.tracers[this._tracerCursor];
    this._tracerCursor = (this._tracerCursor + 1) % this.tracers.length;
    const dist = from.distanceTo(to);
    if (dist < 0.1) return;
    t.from.copy(from);
    t.to.copy(to);
    t.mesh.scale.set(width, width, 0.05);
    t.mesh.material.color.set(color);
    t.mesh.material.opacity = 0.9;
    t.mesh.visible = true;
    t.life = t.maxLife;
  }

  decal(point, normal, size = 0.14) {
    const m = this.decals[this._decalCursor];
    this._decalCursor = (this._decalCursor + 1) % this.decals.length;
    m.position.copy(point).addScaledVector(normal, 0.012);
    m.lookAt(point.clone().add(normal));
    m.rotateZ(rand(0, Math.PI * 2));
    m.scale.setScalar(size * rand(0.8, 1.25));
    m.visible = true;
  }

  impact(point, normal, surface = 'concrete') {
    const n = normal;
    if (surface === 'metal') {
      for (let i = 0; i < 9; i++) {
        this.sparks.spawn({
          pos: point,
          vel: new THREE.Vector3(
            n.x * rand(2, 6) + rand(-3, 3),
            n.y * rand(2, 6) + rand(0, 4),
            n.z * rand(2, 6) + rand(-3, 3)
          ),
          life: rand(0.15, 0.4), size0: rand(0.05, 0.1), size1: 0.01,
          gravity: 14, drag: 1.5, color: 0xffc860, brightness: 2.2,
        });
      }
      this._puff(point, n, 0x9aa0a8, 2, 0.25);
    } else if (surface === 'wood') {
      for (let i = 0; i < 6; i++) {
        this.sparks.spawn({
          pos: point,
          vel: new THREE.Vector3(n.x * rand(1, 3) + rand(-2, 2), rand(0, 3), n.z * rand(1, 3) + rand(-2, 2)),
          life: rand(0.2, 0.45), size0: rand(0.04, 0.08), size1: 0.01,
          gravity: 12, color: 0x8a5a2e, brightness: 1.2,
        });
      }
      this._puff(point, n, 0x7a5a38, 3, 0.35);
    } else if (surface === 'sand') {
      this._puff(point, n, 0xb8a878, 5, 0.5);
    } else {
      // concrete: dust-dominant impact — a light puff cloud, only a few sparks
      for (let i = 0; i < 2; i++) {
        this.sparks.spawn({
          pos: point,
          vel: new THREE.Vector3(n.x * rand(2, 4) + rand(-2, 2), n.y * rand(2, 4) + rand(0, 2.5), n.z * rand(2, 4) + rand(-2, 2)),
          life: rand(0.1, 0.22), size0: rand(0.03, 0.06), size1: 0.01,
          gravity: 14, drag: 1.2, color: 0xffb050, brightness: 1.5,
        });
      }
      this._puff(point, n, 0xb8b0a4, 6, 0.55); // pale dust cloud
      this._puff(point, n, 0x9a958c, 3, 0.35); // darker core
    }
    this.decal(point, n, surface === 'sand' ? 0.1 : 0.14);
  }

  _puff(point, normal, color, count, size) {
    for (let i = 0; i < count; i++) {
      this.smoke.spawn({
        pos: point.clone().addScaledVector(normal, 0.05),
        vel: new THREE.Vector3(
          normal.x * rand(0.5, 1.5) + rand(-0.4, 0.4),
          normal.y * rand(0.5, 1.5) + rand(0.2, 0.8),
          normal.z * rand(0.5, 1.5) + rand(-0.4, 0.4)
        ),
        life: rand(0.4, 0.9), size0: size * 0.3, size1: size,
        drag: 2.5, color, brightness: 0.9,
      });
    }
  }

  bloodBurst(point, dir) {
    for (let i = 0; i < 10; i++) {
      this.blood.spawn({
        pos: point,
        vel: new THREE.Vector3(
          dir.x * rand(1, 4) + rand(-1.5, 1.5),
          rand(0, 3),
          dir.z * rand(1, 4) + rand(-1.5, 1.5)
        ),
        life: rand(0.25, 0.55), size0: rand(0.06, 0.14), size1: rand(0.02, 0.05),
        gravity: 12, drag: 1, color: 0x8a0e0e, brightness: 1,
      });
    }
    this.blood.spawn({
      pos: point, vel: new THREE.Vector3(dir.x * 0.5, 0.4, dir.z * 0.5),
      life: 0.3, size0: 0.35, size1: 0.6, drag: 3, color: 0x6e0a0a, brightness: 0.8,
    });
  }

  muzzleWorld(pos, dir, scale = 1) {
    const f = this.flashSprites[this._flashCursor];
    this._flashCursor = (this._flashCursor + 1) % this.flashSprites.length;
    f.sprite.position.copy(pos).addScaledVector(dir, 0.15);
    f.sprite.scale.setScalar(rand(0.5, 0.7) * scale);
    f.sprite.material.rotation = rand(0, Math.PI * 2);
    f.sprite.material.opacity = 1;
    f.sprite.visible = true;
    f.life = 0.06;
    this.flashLight.position.copy(pos).addScaledVector(dir, 0.3);
    this._flashLightLife = 0.07;
    // smoke wisp
    this.smoke.spawn({
      pos: pos.clone().addScaledVector(dir, 0.2),
      vel: dir.clone().multiplyScalar(rand(0.5, 1.5)).add(new THREE.Vector3(0, 0.4, 0)),
      life: rand(0.3, 0.6), size0: 0.08, size1: 0.3, drag: 3, color: 0x8a8a90, brightness: 0.7,
    });
  }

  /** Short smoke wisp that lingers after a burst of fire ends. */
  muzzleSmoke(pos, dir) {
    for (let i = 0; i < 3; i++) {
      this.smoke.spawn({
        pos: pos.clone().addScaledVector(dir, 0.15 + i * 0.06),
        vel: dir.clone().multiplyScalar(rand(0.3, 0.8)).add(new THREE.Vector3(rand(-0.1, 0.1), rand(0.25, 0.5), rand(-0.1, 0.1))),
        life: rand(0.35, 0.7), size0: 0.05, size1: rand(0.18, 0.3),
        drag: 3, color: 0x9a9aa0, brightness: 0.6,
      });
    }
  }

  casing(pos, rightDir) {
    const c = this.casings[this._casingCursor];
    this._casingCursor = (this._casingCursor + 1) % this.casings.length;
    c.mesh.position.copy(pos);
    c.vel.set(
      rightDir.x * rand(1.5, 3) + rand(-0.5, 0.5),
      rand(1.5, 3),
      rightDir.z * rand(1.5, 3) + rand(-0.5, 0.5)
    );
    c.spin.set(rand(-15, 15), rand(-15, 15), rand(-15, 15));
    c.life = rand(2.5, 4);
    c.active = true;
    c.mesh.visible = true;
  }

  explosion(pos, radius = 6) {
    // light
    this.explosionLight.position.copy(pos).add(new THREE.Vector3(0, 1, 0));
    this._explosionLightLife = 0.4;
    // fireball
    const f = this.fireballs[this._fireballCursor];
    this._fireballCursor = (this._fireballCursor + 1) % this.fireballs.length;
    f.mesh.position.copy(pos).add(new THREE.Vector3(0, 0.8, 0));
    f.radius = radius * 0.55;
    f.life = f.maxLife;
    f.mesh.visible = true;
    // ground ring
    const r = this.rings[this._ringCursor];
    this._ringCursor = (this._ringCursor + 1) % this.rings.length;
    r.sprite.position.copy(pos).add(new THREE.Vector3(0, 0.3, 0));
    r.radius = radius * 1.15;
    r.life = r.maxLife;
    r.sprite.visible = true;
    // sparks
    for (let i = 0; i < 46; i++) {
      const a = rand(0, Math.PI * 2);
      const up = rand(0.2, 1);
      const sp = rand(4, 14);
      this.sparks.spawn({
        pos: pos.clone().add(new THREE.Vector3(0, 0.4, 0)),
        vel: new THREE.Vector3(Math.cos(a) * sp * (1 - up * 0.5), up * sp, Math.sin(a) * sp * (1 - up * 0.5)),
        life: rand(0.3, 0.9), size0: rand(0.06, 0.16), size1: 0.02,
        gravity: 16, drag: 0.8, color: 0xffa040, brightness: 2.4,
      });
    }
    // smoke
    for (let i = 0; i < 22; i++) {
      const a = rand(0, Math.PI * 2);
      this.smoke.spawn({
        pos: pos.clone().add(new THREE.Vector3(rand(-1, 1), rand(0, 1.2), rand(-1, 1))),
        vel: new THREE.Vector3(Math.cos(a) * rand(0.5, 2.5), rand(0.8, 2.4), Math.sin(a) * rand(0.5, 2.5)),
        life: rand(1.0, 2.2), size0: rand(0.5, 0.9), size1: rand(1.6, 2.8),
        drag: 1.6, color: 0x2e2c2a, brightness: 0.9,
      });
    }
    // debris
    for (let i = 0; i < 8; i++) {
      const d = this.debris[this._debrisCursor];
      this._debrisCursor = (this._debrisCursor + 1) % this.debris.length;
      d.mesh.position.copy(pos).add(new THREE.Vector3(0, 0.3, 0));
      const a = rand(0, Math.PI * 2);
      d.vel.set(Math.cos(a) * rand(3, 9), rand(4, 9), Math.sin(a) * rand(3, 9));
      d.spin.set(rand(-12, 12), rand(-12, 12), rand(-12, 12));
      d.life = rand(1.5, 3);
      d.active = true;
      d.mesh.visible = true;
    }
    // scorch mark
    const s = this.scorches[this._scorchCursor];
    this._scorchCursor = (this._scorchCursor + 1) % this.scorches.length;
    s.position.set(pos.x, 0.025, pos.z);
    s.scale.setScalar(radius * rand(0.9, 1.2));
    s.rotation.z = rand(0, Math.PI * 2);
    s.visible = true;
  }

  spawnBeacon(pos) {
    const r = this.rings[this._ringCursor];
    this._ringCursor = (this._ringCursor + 1) % this.rings.length;
    r.sprite.position.copy(pos).add(new THREE.Vector3(0, 0.15, 0));
    r.radius = 1.6;
    r.life = r.maxLife;
    r.sprite.visible = true;
    for (let i = 0; i < 14; i++) {
      this.glow.spawn({
        pos: pos.clone().add(new THREE.Vector3(rand(-0.4, 0.4), rand(0, 0.3), rand(-0.4, 0.4))),
        vel: new THREE.Vector3(0, rand(1.5, 4), 0),
        life: rand(0.4, 0.8), size0: rand(0.08, 0.16), size1: 0.02,
        drag: 1.5, color: 0xff5533, brightness: 2,
      });
    }
  }
}
