// ---------------------------------------------------------------------------
// PhysicsWorld — static AABB colliders with raycasts, character move-and-slide
// (with step-up) and bouncing sphere physics for grenades. No physics engine
// dependency; the map is built from boxes so AABBs are exact.
// ---------------------------------------------------------------------------

import * as THREE from 'three';

const _v = new THREE.Vector3();
const _rayCandidates = [];
const _bodyCandidates = [];
const _headCandidates = [];

/**
 * Uniform-grid broadphase over static AABB colliders (stage 8).
 * Cuts raycast and character-movement candidate sets from all colliders
 * (~800) to the few dozen near the query. Rebuilt when colliders change.
 */
class SpatialGrid {
  constructor(minX, minZ, maxX, maxZ, cell = 4) {
    this.minX = minX;
    this.minZ = minZ;
    this.cell = cell;
    this.cols = Math.ceil((maxX - minX) / cell) + 1;
    this.rows = Math.ceil((maxZ - minZ) / cell) + 1;
    this.cells = new Array(this.cols * this.rows);
    for (let i = 0; i < this.cells.length; i++) this.cells[i] = [];
    this._stamp = 0;
    this._seen = new Map(); // collider -> stamp
  }

  _index(x, z) {
    const ix = Math.max(0, Math.min(this.cols - 1, Math.floor((x - this.minX) / this.cell)));
    const iz = Math.max(0, Math.min(this.rows - 1, Math.floor((z - this.minZ) / this.cell)));
    return iz * this.cols + ix;
  }

  insert(c) {
    const x0 = this._index(c.min.x, c.min.z);
    const x1 = this._index(c.max.x, c.max.z);
    const ix0 = x0 % this.cols, iz0 = Math.floor(x0 / this.cols);
    const ix1 = x1 % this.cols, iz1 = Math.floor(x1 / this.cols);
    for (let iz = iz0; iz <= iz1; iz++) {
      for (let ix = ix0; ix <= ix1; ix++) {
        this.cells[iz * this.cols + ix].push(c);
      }
    }
  }

  remove(c) {
    for (const cell of this.cells) {
      const i = cell.indexOf(c);
      if (i >= 0) cell.splice(i, 1);
    }
  }

  /** Collect unique candidates overlapping an AABB into out (reused array). */
  query(minX, minZ, maxX, maxZ, out) {
    out.length = 0;
    this._stamp++;
    if (this._seen.size > 8192) this._seen = new Map(); // bound memory growth
    const stamp = this._stamp;
    const ix0 = this._index(minX, minZ) % this.cols;
    const iz0 = Math.floor(this._index(minX, minZ) / this.cols);
    const i1 = this._index(maxX, maxZ);
    const ix1 = i1 % this.cols, iz1 = Math.floor(i1 / this.cols);
    for (let iz = iz0; iz <= iz1; iz++) {
      for (let ix = ix0; ix <= ix1; ix++) {
        for (const c of this.cells[iz * this.cols + ix]) {
          if (this._seen.get(c) === stamp) continue;
          this._seen.set(c, stamp);
          out.push(c);
        }
      }
    }
    return out;
  }

  /** Collect unique candidates along a ray (DDA over grid cells). */
  rayQuery(ox, oz, dx, dz, maxDist, out) {
    out.length = 0;
    this._stamp++;
    if (this._seen.size > 8192) this._seen = new Map(); // bound memory growth
    const stamp = this._stamp;
    const cell = this.cell;
    let ix = Math.floor((ox - this.minX) / cell);
    let iz = Math.floor((oz - this.minZ) / cell);
    const stepX = dx > 0 ? 1 : -1;
    const stepZ = dz > 0 ? 1 : -1;
    const tDeltaX = Math.abs(dx) > 1e-9 ? cell / Math.abs(dx) : Infinity;
    const tDeltaZ = Math.abs(dz) > 1e-9 ? cell / Math.abs(dz) : Infinity;
    let tMaxX = Math.abs(dx) > 1e-9
      ? ((dx > 0 ? (ix + 1) * cell + this.minX - ox : ox - (ix * cell + this.minX)) / Math.abs(dx))
      : Infinity;
    let tMaxZ = Math.abs(dz) > 1e-9
      ? ((dz > 0 ? (iz + 1) * cell + this.minZ - oz : oz - (iz * cell + this.minZ)) / Math.abs(dz))
      : Infinity;
    let t = 0;
    for (let guard = 0; guard < 256 && t <= maxDist; guard++) {
      if (ix >= 0 && ix < this.cols && iz >= 0 && iz < this.rows) {
        for (const c of this.cells[iz * this.cols + ix]) {
          if (this._seen.get(c) === stamp) continue;
          this._seen.set(c, stamp);
          out.push(c);
        }
      }
      if (tMaxX < tMaxZ) { ix += stepX; t = tMaxX; tMaxX += tDeltaX; }
      else { iz += stepZ; t = tMaxZ; tMaxZ += tDeltaZ; }
    }
    return out;
  }
}

export class PhysicsWorld {
  constructor() {
    /** @type {{min:THREE.Vector3,max:THREE.Vector3,tag:string,surface:string}[]} */
    this.colliders = [];
    this.groundY = 0;
    this.grid = null;
    this._candidates = [];
  }

  /** Build the broadphase grid over the given world bounds. */
  buildBroadphase(minX = -70, minZ = -70, maxX = 70, maxZ = 70, cell = 4) {
    this.grid = new SpatialGrid(minX, minZ, maxX, maxZ, cell);
    for (const c of this.colliders) this.grid.insert(c);
  }

  addBox(minX, minY, minZ, maxX, maxY, maxZ, tag = 'world', surface = 'concrete') {
    const c = {
      min: new THREE.Vector3(Math.min(minX, maxX), Math.min(minY, maxY), Math.min(minZ, maxZ)),
      max: new THREE.Vector3(Math.max(minX, maxX), Math.max(minY, maxY), Math.max(minZ, maxZ)),
      tag,
      surface,
    };
    this.colliders.push(c);
    if (this.grid) this.grid.insert(c);
    return c;
  }

  addCentered(cx, cy, cz, sx, sy, sz, tag = 'world', surface = 'concrete') {
    return this.addBox(cx - sx / 2, cy - sy / 2, cz - sz / 2, cx + sx / 2, cy + sy / 2, cz + sz / 2, tag, surface);
  }

  removeCollider(c) {
    const i = this.colliders.indexOf(c);
    if (i >= 0) this.colliders.splice(i, 1);
    if (this.grid) this.grid.remove(c);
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

    // broadphase: gather only the colliders near the ray
    let list = this.colliders;
    if (this.grid) {
      const cand = _rayCandidates;
      if (Math.hypot(dx, dz) > 1e-6) {
        this.grid.rayQuery(ox, oz, dx, dz, maxDist, cand);
      } else {
        // near-vertical ray: query a small box around the origin
        this.grid.query(ox - 2, oz - 2, ox + 2, oz + 2, cand);
      }
      list = cand;
    }

    for (const c of list) {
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

    // broadphase: one candidate collection covers the whole move
    let list = this.colliders;
    if (this.grid) {
      const margin = r + Math.max(Math.abs(vel.x), Math.abs(vel.z)) * dt + 1.2;
      this.grid.query(pos.x - margin, pos.z - margin, pos.x + margin, pos.z + margin, _bodyCandidates);
      list = _bodyCandidates;
    }

    // --- Y axis ---
    pos.y += vel.y * dt;
    if (pos.y < this.groundY) {
      pos.y = this.groundY;
      if (vel.y < 0) vel.y = 0;
      body.onGround = true;
    }
    for (const c of list) {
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
    for (const c of list) {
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
    for (const c of list) {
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
      for (const c of list) {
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
    let headList = this.colliders;
    if (this.grid) {
      this.grid.query(x - r - 0.5, z - r - 0.5, x + r + 0.5, z + r + 0.5, _headCandidates);
      headList = _headCandidates;
    }
    for (const c of headList) {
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

    let sphereList = this.colliders;
    if (this.grid) {
      const margin = r + Math.max(Math.abs(vel.x), Math.abs(vel.z)) * dt + 0.6;
      this.grid.query(pos.x - margin, pos.z - margin, pos.x + margin, pos.z + margin, _bodyCandidates);
      sphereList = _bodyCandidates;
    }

    if (pos.y < this.groundY + r) {
      impact = Math.max(impact, -vel.y);
      pos.y = this.groundY + r;
      if (Math.abs(vel.y) > 1.2) vel.y = -vel.y * (body.restitution ?? 0.45);
      else vel.y = 0;
      vel.x *= body.friction ?? 0.7;
      vel.z *= body.friction ?? 0.7;
    }

    for (const c of sphereList) {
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
