// ---------------------------------------------------------------------------
// PhysicsWorld — static AABB colliders with raycasts, character move-and-slide
// (with step-up) and bouncing sphere physics for grenades. No physics engine
// dependency; the map is built from boxes so AABBs are exact.
// ---------------------------------------------------------------------------

import * as THREE from 'three';

const _v = new THREE.Vector3();

export class PhysicsWorld {
  constructor() {
    /** @type {{min:THREE.Vector3,max:THREE.Vector3,tag:string,surface:string}[]} */
    this.colliders = [];
    this.groundY = 0;
  }

  addBox(minX, minY, minZ, maxX, maxY, maxZ, tag = 'world', surface = 'concrete') {
    const c = {
      min: new THREE.Vector3(Math.min(minX, maxX), Math.min(minY, maxY), Math.min(minZ, maxZ)),
      max: new THREE.Vector3(Math.max(minX, maxX), Math.max(minY, maxY), Math.max(minZ, maxZ)),
      tag,
      surface,
    };
    this.colliders.push(c);
    return c;
  }

  addCentered(cx, cy, cz, sx, sy, sz, tag = 'world', surface = 'concrete') {
    return this.addBox(cx - sx / 2, cy - sy / 2, cz - sz / 2, cx + sx / 2, cy + sy / 2, cz + sz / 2, tag, surface);
  }

  removeCollider(c) {
    const i = this.colliders.indexOf(c);
    if (i >= 0) this.colliders.splice(i, 1);
  }

  /**
   * Ray vs all colliders (slab method). Returns nearest hit or null.
   * filter(collider) can reject colliders (e.g. ignore triggers).
   */
  raycast(origin, dir, maxDist = 200, filter = null) {
    let best = null;
    let bestDist = maxDist;
    const ox = origin.x, oy = origin.y, oz = origin.z;
    const dx = dir.x, dy = dir.y, dz = dir.z;

    for (const c of this.colliders) {
      if (filter && !filter(c)) continue;
      let tmin = 0, tmax = bestDist;
      let axis = -1, sign = 1;
      // X slab
      if (Math.abs(dx) < 1e-9) {
        if (ox < c.min.x || ox > c.max.x) continue;
      } else {
        const inv = 1 / dx;
        let t1 = (c.min.x - ox) * inv;
        let t2 = (c.max.x - ox) * inv;
        let s = -1;
        if (t1 > t2) { const tt = t1; t1 = t2; t2 = tt; s = 1; }
        if (t1 > tmin) { tmin = t1; axis = 0; sign = s; }
        if (t2 < tmax) tmax = t2;
        if (tmin > tmax) continue;
      }
      // Y slab
      if (Math.abs(dy) < 1e-9) {
        if (oy < c.min.y || oy > c.max.y) continue;
      } else {
        const inv = 1 / dy;
        let t1 = (c.min.y - oy) * inv;
        let t2 = (c.max.y - oy) * inv;
        let s = -1;
        if (t1 > t2) { const tt = t1; t1 = t2; t2 = tt; s = 1; }
        if (t1 > tmin) { tmin = t1; axis = 1; sign = s; }
        if (t2 < tmax) tmax = t2;
        if (tmin > tmax) continue;
      }
      // Z slab
      if (Math.abs(dz) < 1e-9) {
        if (oz < c.min.z || oz > c.max.z) continue;
      } else {
        const inv = 1 / dz;
        let t1 = (c.min.z - oz) * inv;
        let t2 = (c.max.z - oz) * inv;
        let s = -1;
        if (t1 > t2) { const tt = t1; t1 = t2; t2 = tt; s = 1; }
        if (t1 > tmin) { tmin = t1; axis = 2; sign = s; }
        if (t2 < tmax) tmax = t2;
        if (tmin > tmax) continue;
      }
      if (axis === -1 || tmin <= 0.0001 || tmin >= bestDist) continue;
      bestDist = tmin;
      const normal = new THREE.Vector3();
      if (axis === 0) normal.x = sign;
      else if (axis === 1) normal.y = sign;
      else normal.z = sign;
      best = {
        dist: tmin,
        point: new THREE.Vector3(ox + dx * tmin, oy + dy * tmin, oz + dz * tmin),
        normal,
        collider: c,
      };
    }
    return best;
  }

  /** True when no collider blocks the segment a->b. */
  lineOfSight(a, b, filter = null) {
    _v.subVectors(b, a);
    const dist = _v.length();
    if (dist < 0.001) return true;
    _v.multiplyScalar(1 / dist);
    const hit = this.raycast(a, _v, dist - 0.05, filter);
    return !hit;
  }

  _overlaps(px, py, pz, r, h, c) {
    return (
      px - r < c.max.x && px + r > c.min.x &&
      py + h > c.min.y && py < c.max.y &&
      pz - r < c.max.z && pz + r > c.min.z
    );
  }

  /**
   * Move a character body with collision + step-up.
   * body: { pos: Vector3 (feet center), vel: Vector3, radius, height, stepHeight, onGround }
   * Mutates pos/vel/onGround. Returns { stepped: boolean, hitWall: boolean }.
   */
  moveBody(body, dt) {
    const { pos, vel } = body;
    const r = body.radius;
    const h = body.height;
    const step = body.stepHeight ?? 0.55;
    let hitWall = false;
    let stepped = false;
    body.onGround = false;

    // --- Y axis ---
    pos.y += vel.y * dt;
    if (pos.y < this.groundY) {
      pos.y = this.groundY;
      if (vel.y < 0) vel.y = 0;
      body.onGround = true;
    }
    for (const c of this.colliders) {
      if (!this._overlaps(pos.x, pos.y, pos.z, r, h, c)) continue;
      if (vel.y <= 0 && c.max.y <= pos.y + Math.max(0.6, -vel.y * dt + 0.1) && c.max.y > pos.y - 0.6) {
        // landed on top
        pos.y = c.max.y;
        vel.y = 0;
        body.onGround = true;
      } else if (vel.y > 0 && c.min.y >= pos.y + h - Math.max(0.6, vel.y * dt + 0.1)) {
        // hit head
        pos.y = c.min.y - h - 0.001;
        vel.y = 0;
      } else {
        // deep overlap (spawned inside?) push up gently
        if (c.max.y - pos.y < 1.2) {
          pos.y = c.max.y;
          vel.y = 0;
          body.onGround = true;
        }
      }
    }

    // --- X axis ---
    pos.x += vel.x * dt;
    for (const c of this.colliders) {
      if (!this._overlaps(pos.x, pos.y, pos.z, r, h, c)) continue;
      const stepTop = c.max.y;
      if (stepTop - pos.y <= step && stepTop - pos.y > 0.02 && this._headroomClear(pos.x, stepTop + 0.001, pos.z, r, h, c)) {
        pos.y = stepTop + 0.001;
        stepped = true;
        body.onGround = true;
        continue;
      }
      if (vel.x > 0) pos.x = c.min.x - r - 0.001;
      else if (vel.x < 0) pos.x = c.max.x + r + 0.001;
      vel.x = 0;
      hitWall = true;
    }

    // --- Z axis ---
    pos.z += vel.z * dt;
    for (const c of this.colliders) {
      if (!this._overlaps(pos.x, pos.y, pos.z, r, h, c)) continue;
      const stepTop = c.max.y;
      if (stepTop - pos.y <= step && stepTop - pos.y > 0.02 && this._headroomClear(pos.x, stepTop + 0.001, pos.z, r, h, c)) {
        pos.y = stepTop + 0.001;
        stepped = true;
        body.onGround = true;
        continue;
      }
      if (vel.z > 0) pos.z = c.min.z - r - 0.001;
      else if (vel.z < 0) pos.z = c.max.z + r + 0.001;
      vel.z = 0;
      hitWall = true;
    }

    // Ground probe: standing still on a surface (gravity is applied by caller,
    // but when vel.y was zeroed we still want onGround to persist).
    if (!body.onGround && vel.y <= 0.001) {
      const probeY = pos.y - 0.06;
      for (const c of this.colliders) {
        if (c.max.y <= pos.y + 0.02 && c.max.y >= probeY - 0.02 &&
          pos.x - r < c.max.x && pos.x + r > c.min.x &&
          pos.z - r < c.max.z && pos.z + r > c.min.z) {
          body.onGround = true;
          pos.y = c.max.y;
          break;
        }
      }
      if (pos.y <= this.groundY + 0.001) body.onGround = true;
    }

    return { stepped, hitWall };
  }

  _headroomClear(x, y, z, r, h, ignore) {
    for (const c of this.colliders) {
      if (c === ignore) continue;
      if (this._overlaps(x, y, z, r, h, c)) return false;
    }
    return true;
  }

  /**
   * Bouncing sphere (grenades). body: { pos, vel, radius, restitution, friction }.
   * Returns impact speed of the strongest bounce this step (0 if none).
   */
  moveSphere(body, dt) {
    const { pos, vel } = body;
    const r = body.radius;
    vel.y -= 22 * dt;
    pos.addScaledVector(vel, dt);
    let impact = 0;

    if (pos.y < this.groundY + r) {
      impact = Math.max(impact, -vel.y);
      pos.y = this.groundY + r;
      if (Math.abs(vel.y) > 1.2) vel.y = -vel.y * (body.restitution ?? 0.45);
      else vel.y = 0;
      vel.x *= body.friction ?? 0.7;
      vel.z *= body.friction ?? 0.7;
    }

    for (const c of this.colliders) {
      // closest point on box to sphere center
      const cx = Math.max(c.min.x, Math.min(pos.x, c.max.x));
      const cy = Math.max(c.min.y, Math.min(pos.y, c.max.y));
      const cz = Math.max(c.min.z, Math.min(pos.z, c.max.z));
      const dx = pos.x - cx, dy = pos.y - cy, dz = pos.z - cz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= r * r) continue;
      const d = Math.sqrt(d2) || 0.0001;
      let nx = dx / d, ny = dy / d, nz = dz / d;
      if (d2 < 1e-8) {
        // center inside box: push out along smallest penetration axis
        const px = Math.min(pos.x - c.min.x, c.max.x - pos.x);
        const py = Math.min(pos.y - c.min.y, c.max.y - pos.y);
        const pz = Math.min(pos.z - c.min.z, c.max.z - pos.z);
        if (px <= py && px <= pz) { nx = pos.x < (c.min.x + c.max.x) / 2 ? -1 : 1; ny = 0; nz = 0; }
        else if (py <= px && py <= pz) { nx = 0; ny = pos.y < (c.min.y + c.max.y) / 2 ? -1 : 1; nz = 0; }
        else { nx = 0; ny = 0; nz = pos.z < (c.min.z + c.max.z) / 2 ? -1 : 1; }
      }
      pos.x = cx + nx * r;
      pos.y = cy + ny * r;
      pos.z = cz + nz * r;
      const vn = vel.x * nx + vel.y * ny + vel.z * nz;
      if (vn < 0) {
        impact = Math.max(impact, -vn);
        const rest = body.restitution ?? 0.45;
        vel.x -= (1 + rest) * vn * nx;
        vel.y -= (1 + rest) * vn * ny;
        vel.z -= (1 + rest) * vn * nz;
        vel.x *= 0.82; vel.z *= 0.82;
      }
    }
    return impact;
  }
}
