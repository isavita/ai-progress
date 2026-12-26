// ---------------------------------------------------------------------------
// NavGrid — 2D grid navigation with A* (8-directional, no corner cutting) and
// line-of-sight path smoothing. Pure JS (no three.js) so it is unit-testable
// in Node. Agents are assumed to walk on the ground plane (y = groundY).
// ---------------------------------------------------------------------------

class MinHeap {
  constructor() { this.items = []; this.priorities = []; }
  get size() { return this.items.length; }
  push(item, priority) {
    this.items.push(item);
    this.priorities.push(priority);
    let i = this.items.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.priorities[p] <= this.priorities[i]) break;
      this._swap(i, p);
      i = p;
    }
  }
  pop() {
    const top = this.items[0];
    const lastItem = this.items.pop();
    const lastPri = this.priorities.pop();
    if (this.items.length > 0) {
      this.items[0] = lastItem;
      this.priorities[0] = lastPri;
      let i = 0;
      const n = this.items.length;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let smallest = i;
        if (l < n && this.priorities[l] < this.priorities[smallest]) smallest = l;
        if (r < n && this.priorities[r] < this.priorities[smallest]) smallest = r;
        if (smallest === i) break;
        this._swap(i, smallest);
        i = smallest;
      }
    }
    return top;
  }
  _swap(a, b) {
    [this.items[a], this.items[b]] = [this.items[b], this.items[a]];
    [this.priorities[a], this.priorities[b]] = [this.priorities[b], this.priorities[a]];
  }
}

const SQRT2 = Math.SQRT2;

export class NavGrid {
  constructor(minX, minZ, maxX, maxZ, cellSize = 1) {
    this.minX = minX;
    this.minZ = minZ;
    this.cell = cellSize;
    this.cols = Math.max(1, Math.ceil((maxX - minX) / cellSize));
    this.rows = Math.max(1, Math.ceil((maxZ - minZ) / cellSize));
    this.blocked = new Uint8Array(this.cols * this.rows);
  }

  idx(ix, iz) { return iz * this.cols + ix; }
  inBounds(ix, iz) { return ix >= 0 && iz >= 0 && ix < this.cols && iz < this.rows; }

  worldToCell(x, z) {
    return {
      ix: Math.floor((x - this.minX) / this.cell),
      iz: Math.floor((z - this.minZ) / this.cell),
    };
  }

  cellCenter(ix, iz) {
    return {
      x: this.minX + (ix + 0.5) * this.cell,
      z: this.minZ + (iz + 0.5) * this.cell,
    };
  }

  /**
   * Mark cells blocked from collider AABBs ({min:{x,y,z}, max:{x,y,z}}).
   * Colliders low enough to step over, or high enough to walk under, are ignored.
   */
  build(colliders, { agentRadius = 0.4, agentHeight = 1.8, stepHeight = 0.5, groundY = 0 } = {}) {
    this.blocked.fill(0);
    for (const c of colliders) {
      if (c.max.y <= groundY + stepHeight) continue;       // steppable
      if (c.min.y >= groundY + agentHeight) continue;      // overhead
      const minX = c.min.x - agentRadius;
      const maxX = c.max.x + agentRadius;
      const minZ = c.min.z - agentRadius;
      const maxZ = c.max.z + agentRadius;
      const a = this.worldToCell(minX, minZ);
      const b = this.worldToCell(maxX, maxZ);
      for (let iz = Math.max(0, a.iz); iz <= Math.min(this.rows - 1, b.iz); iz++) {
        for (let ix = Math.max(0, a.ix); ix <= Math.min(this.cols - 1, b.ix); ix++) {
          const ctr = this.cellCenter(ix, iz);
          if (ctr.x >= minX && ctr.x <= maxX && ctr.z >= minZ && ctr.z <= maxZ) {
            this.blocked[this.idx(ix, iz)] = 1;
          }
        }
      }
    }
  }

  isBlocked(ix, iz) {
    if (!this.inBounds(ix, iz)) return true;
    return this.blocked[this.idx(ix, iz)] === 1;
  }

  isBlockedWorld(x, z) {
    const { ix, iz } = this.worldToCell(x, z);
    return this.isBlocked(ix, iz);
  }

  /** Spiral search for the closest walkable cell. */
  nearestFree(ix, iz, maxRadius = 8) {
    if (!this.isBlocked(ix, iz)) return { ix, iz };
    for (let r = 1; r <= maxRadius; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const nx = ix + dx, nz = iz + dz;
          if (!this.isBlocked(nx, nz)) return { ix: nx, iz: nz };
        }
      }
    }
    return null;
  }

  /** Grid line-of-sight between two world points (sampled supercover-ish). */
  gridLOS(ax, az, bx, bz) {
    const dx = bx - ax, dz = bz - az;
    const dist = Math.hypot(dx, dz);
    const steps = Math.max(1, Math.ceil(dist / (this.cell * 0.34)));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      if (this.isBlockedWorld(ax + dx * t, az + dz * t)) return false;
    }
    return true;
  }

  /**
   * A* from world (sx,sz) to (tx,tz).
   * Returns an array of world waypoints [{x,z}, ...] including the exact
   * start and goal, or null when no path exists.
   */
  findPath(sx, sz, tx, tz, maxIterations = 30000) {
    const start0 = this.worldToCell(sx, sz);
    const goal0 = this.worldToCell(tx, tz);
    const start = this.nearestFree(start0.ix, start0.iz);
    const goal = this.nearestFree(goal0.ix, goal0.iz);
    if (!start || !goal) return null;
    const startIdx = this.idx(start.ix, start.iz);
    const goalIdx = this.idx(goal.ix, goal.iz);
    if (startIdx === goalIdx) return [{ x: sx, z: sz }, { x: tx, z: tz }];

    const n = this.cols * this.rows;
    const gScore = new Float32Array(n).fill(Infinity);
    const cameFrom = new Int32Array(n).fill(-1);
    const closed = new Uint8Array(n);
    const open = new MinHeap();

    const heuristic = (ix, iz) => {
      const dx = Math.abs(ix - goal.ix);
      const dz = Math.abs(iz - goal.iz);
      return (dx + dz) + (SQRT2 - 2) * Math.min(dx, dz);
    };

    gScore[startIdx] = 0;
    open.push(startIdx, heuristic(start.ix, start.iz));
    let iterations = 0;
    let found = false;

    while (open.size > 0 && iterations++ < maxIterations) {
      const current = open.pop();
      if (closed[current]) continue;
      if (current === goalIdx) { found = true; break; }
      closed[current] = 1;
      const cx = current % this.cols;
      const cz = Math.floor(current / this.cols);

      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dz === 0) continue;
          const nx = cx + dx, nz = cz + dz;
          if (this.isBlocked(nx, nz)) continue;
          if (dx !== 0 && dz !== 0) {
            // no corner cutting
            if (this.isBlocked(cx + dx, cz) || this.isBlocked(cx, cz + dz)) continue;
          }
          const ni = this.idx(nx, nz);
          if (closed[ni]) continue;
          const cost = (dx !== 0 && dz !== 0 ? SQRT2 : 1);
          const tentative = gScore[current] + cost;
          if (tentative < gScore[ni]) {
            gScore[ni] = tentative;
            cameFrom[ni] = current;
            open.push(ni, tentative + heuristic(nx, nz));
          }
        }
      }
    }

    if (!found) return null;

    // reconstruct
    const cells = [];
    let cur = goalIdx;
    while (cur !== -1) {
      cells.push(cur);
      if (cur === startIdx) break;
      cur = cameFrom[cur];
    }
    cells.reverse();
    const points = cells.map((i) => this.cellCenter(i % this.cols, Math.floor(i / this.cols)));
    points[0] = { x: sx, z: sz };
    points[points.length - 1] = { x: tx, z: tz };

    // smooth: skip ahead as far as line-of-sight allows
    const smoothed = [points[0]];
    let i = 0;
    while (i < points.length - 1) {
      let j = points.length - 1;
      for (; j > i + 1; j--) {
        if (this.gridLOS(points[i].x, points[i].z, points[j].x, points[j].z)) break;
      }
      smoothed.push(points[j]);
      i = j;
    }
    return smoothed;
  }
}
