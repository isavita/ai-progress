// Node unit tests for the pure-JS navigation grid (no three.js dependency).
// Run: node tests/nav.test.mjs
import { NavGrid } from '../src/world/nav.js';

let failures = 0;
function check(name, cond) {
  if (cond) console.log(`  ok  ${name}`);
  else { failures++; console.error(`FAIL  ${name}`); }
}

const box = (minX, minZ, maxX, maxZ, minY = 0, maxY = 3) => ({
  min: { x: minX, y: minY, z: minZ },
  max: { x: maxX, y: maxY, z: maxZ },
});

// --- 1. open grid: straight path -------------------------------------------
{
  const nav = new NavGrid(-10, -10, 10, 10, 1);
  nav.build([]);
  const path = nav.findPath(-8, 0, 8, 0);
  check('open grid finds path', !!path);
  check('open grid path smoothed to <=3 points', path && path.length <= 3);
  check('path starts at start', path && Math.abs(path[0].x - -8) < 0.01);
  check('path ends at goal', path && Math.abs(path[path.length - 1].x - 8) < 0.01);
}

// --- 2. wall with a gap: path must route through the gap --------------------
{
  const nav = new NavGrid(-10, -10, 10, 10, 1);
  // wall along x=0 from z=-10..-2 and z=2..10, gap between z=-2..2
  nav.build([box(-0.5, -10, 0.5, -2), box(-0.5, 2, 0.5, 10)]);
  const path = nav.findPath(-8, -6, 8, -6);
  check('wall gap: path found', !!path);
  const crossesGap = path && path.some((p) => Math.abs(p.x) < 1.5 && Math.abs(p.z) < 2.5);
  check('wall gap: path routes through gap', crossesGap);
  // every segment of the smoothed path must be collision-free
  let losOk = true;
  for (let i = 0; i < path.length - 1; i++) {
    if (!nav.gridLOS(path[i].x, path[i].z, path[i + 1].x, path[i + 1].z)) losOk = false;
  }
  check('wall gap: smoothed segments are LOS-clean', losOk);
}

// --- 3. fully sealed goal: no path ------------------------------------------
{
  const nav = new NavGrid(-10, -10, 10, 10, 1);
  nav.build([
    box(4, -10, 6, 10), box(4, -10, 10, -8), // partial box around goal at (8,8)...
    box(4, 8, 10, 10), box(8, -10, 10, 10),
  ]);
  const path = nav.findPath(0, 0, 8, 0);
  check('sealed goal returns null', path === null);
}

// --- 4. low obstacles are steppable, high ones block -------------------------
{
  const nav = new NavGrid(-10, -10, 10, 10, 1);
  nav.build([
    box(-2, -2, 2, 2, 0, 0.3),   // curb: steppable
    box(5, -2, 7, 2, 0, 3),      // wall: blocks
  ]);
  check('curb cell walkable', !nav.isBlockedWorld(0, 0));
  check('wall cell blocked', nav.isBlockedWorld(6, 0));
  const path = nav.findPath(0, 0, 9, 0);
  check('path routes around wall', !!path && path.some((p) => Math.abs(p.z) >= 2.4));
}

// --- 5. overhead obstacles don't block --------------------------------------
{
  const nav = new NavGrid(-10, -10, 10, 10, 1);
  nav.build([box(-2, -2, 2, 2, 3.2, 3.5)]); // floor slab above head height
  check('overhead slab walkable underneath', !nav.isBlockedWorld(0, 0));
}

// --- 6. no diagonal corner cutting ------------------------------------------
{
  const nav = new NavGrid(-10, -10, 10, 10, 1);
  // two blocks touching diagonally around cell (0,0); path from (-2,-2) to (2,2)
  nav.build([box(-1.5, -0.5, -0.5, 1.5), box(0.5, -1.5, 1.5, 0.5)]);
  const path = nav.findPath(-3, -3, 3, 3);
  check('diagonal blocks: path exists around', !!path);
  let losOk = true;
  for (let i = 0; i < path.length - 1; i++) {
    if (!nav.gridLOS(path[i].x, path[i].z, path[i + 1].x, path[i + 1].z)) losOk = false;
  }
  check('diagonal blocks: path is LOS-clean', losOk);
}

// --- 7. nearestFree finds an exit when goal inside a block ------------------
{
  const nav = new NavGrid(-10, -10, 10, 10, 1);
  nav.build([box(4, 4, 8, 8)]);
  const path = nav.findPath(0, 0, 6, 6); // goal inside blocked box
  check('blocked goal snaps to free cell', !!path);
}

// --- 8. performance sanity: large grid path ---------------------------------
{
  const nav = new NavGrid(-40, -40, 40, 40, 1);
  const colliders = [];
  for (let i = 0; i < 40; i++) {
    colliders.push(box(-30 + i * 1.5, -20 + (i % 5) * 8, -29 + i * 1.5, -18 + (i % 5) * 8));
  }
  nav.build(colliders);
  const t0 = performance.now();
  const path = nav.findPath(-35, -35, 35, 35);
  const ms = performance.now() - t0;
  check('large grid path found', !!path);
  check(`large grid A* under 50ms (took ${ms.toFixed(1)}ms)`, ms < 50);
}

if (failures > 0) {
  console.error(`\n${failures} test(s) failed`);
  process.exit(1);
} else {
  console.log('\nAll nav tests passed');
}
