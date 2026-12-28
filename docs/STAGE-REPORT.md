# BLACKSITE — Stage 1-9 Implementation Report

Style: ASD-STE100. Short sentences. One idea per sentence.

## 1. Stage completion status

- Stage 1 (inspection, baseline): Complete. Measurements saved.
- Stage 2 (HUD, camera): Complete. Tests pass.
- Stage 3 (enemy visibility, combat effects): Complete. Tests pass.
- Stage 4 (weapon alignment, collision): Complete. Tests pass.
- Stage 5 (weapon models, animations): Complete. Tests pass.
- Stage 6 (environment, materials): Complete. Tests pass.
- Stage 7 (extraction mode, enemy AI): Complete. Tests pass.
- Stage 8 (performance optimization): Complete. Measurements saved.
- Stage 9 (demonstration, final validation): Complete. Video recorded.

No commit. No push. No deploy. All changes stay local.

## 2. Modified files and purposes

- `src/world/physics.js`. Adds a spatial-grid broadphase. Cuts raycast and movement candidate sets.
- `src/world/map.js`. Merges ground decals. Moves the barracks east door to z=-4. Disables idle lights.
- `src/world/textures.js`. Adds decal painters. (Stage 6 work.)
- `src/world/environment.js`. Tunes fog and bloom. (Stage 6 work.)
- `src/player/weapons.js`. Merges static viewmodel meshes per material. Keeps animated groups separate.
- `src/enemies/enemy.js`. Adds the distant-animation throttle.
- `src/enemies/manager.js`. Flags distant enemies. Keeps cover logic. (Stage 7 work.)
- `src/fx/effects.js`. Shares fireball and scorch geometry. Disables idle flash lights.
- `src/game.js`. Builds the broadphase. Hooks the demo director.
- `src/main.js`. Wires `?demo=1`.
- `src/demo.js`. New. Scripted 64-second demonstration director.
- `src/extraction.js`. New. Extraction state machine. Toggles objective lights.
- `src/ui/hud.js`. Hides the objective panel during announcements.
- `src/ui/menus.js`. Adds the extraction menu button. (Stage 7 work.)
- `src/core/input.js`. Adds the interact action. (Stage 7 work.)
- `src/style.css`. Adds HUD margins. Adds the announcing rule.
- `index.html`. Adds HUD elements. (Stage 2/7 work.)
- `scripts/record.mjs`. Adds `--demo` mode with a fixed seed.
- `scripts/perf.mjs`. New. Fixed-seed benchmark.
- `scripts/demo-shots.mjs`. New. Timeline screenshot tool.
- `scripts/route-clearance.mjs`. New. Camera clearance probe.
- `tests/*.test.mjs`. New suites for HUD, visibility, weapons, reload, environment, extraction, memory.
- `tests/smoke.mjs`. Samples enemy detection over a time window.
- `README.md`. Documents modes, scripts, tests.

## 3. Implemented improvements (this session)

- Spatial-grid broadphase for all physics queries.
- Viewmodel draw-call merge per material.
- Merged road lines, manholes, and stain decals.
- Shared fireball and scorch geometry.
- Distant enemies animate at half rate.
- Idle lights no longer cost fragments. Six lights toggle off when unused.
- Deterministic demo director with nav-grid camera paths.
- Announcement no longer overlaps the objective panel.
- Barracks door defect fixed. The radio is reachable on foot.
- Memory stability verified across restarts.

## 4. Defects found and fixed

1. Barracks east door sat on the interior partition line. Gaps were 0.6 m. Player diameter is 0.76 m. The radio was unreachable on foot. Fixed. Door moved to z=-4. Regression checks added.
2. Demo trigger fired one frame per burst. A stray release ran every frame. Fixed with a phase machine.
3. Announcement text overlapped the objective panel. Fixed with a body class rule.
4. Memory test showed false leaks. Lazy GPU uploads of pool geometry caused them. Fixed with shared geometry and pool warm-up.
5. Smoke test sampled a flickering boolean. Fixed to sample a time window. Broadphase matched brute force on 40 of 40 rays.

## 5. Automated tests and actual results

Final full regression on the final build. All eight suites pass.

- `tests/smoke.mjs`. PASS. All functional and visual checks.
- `tests/hud.test.mjs`. PASS. 138 checks. Five viewports. DPR 2. Fullscreen.
- `tests/visibility.test.mjs`. PASS. Truck-sun contrast 0.475. Threshold met.
- `tests/weapon.test.mjs`. PASS. Sight errors in section 7. Six impacts verified.
- `tests/reload.test.mjs`. PASS. Recoil identical at 30 and 60 FPS. Ammo conserved.
- `tests/environment.test.mjs`. PASS. 802 colliders. Decals merged. Pools capped.
- `tests/extraction.test.mjs`. PASS. Results in section 8.
- `tests/memory.test.mjs`. PASS. Geometries 653 to 664 across five restarts. Flat trend.
- `tests/nav.test.mjs`. PASS. (Prior suite.)

One test fix was needed. The smoke test sampled a flickering perception boolean.
It now samples a time window. The memory test now checks program steady state.
Lazy shader compilation for light states is bounded, not a leak.

## 6. Performance measurements

Method: fixed seed 1337. Fixed route. One warm-up plus three runs. GPU headless Chromium. 1280x720. Quality high. Manual counter reset per frame.

Baseline (stage 1 build):
- Average FPS: 60.1
- Median frame: 19.43 ms
- p95 frame: 22.50 ms
- Draw calls: 1331 average
- Triangles: 185173
- Geometries: 783
- Textures: 93
- Programs: 47

Final (stage 9 build):
- Average FPS: 73.0
- Median frame: 16.20 ms
- p95 frame: 20.73 ms
- Draw calls: 1341 average
- Triangles: 194183
- Geometries: 745
- Textures: 102
- Programs: 63 (cached light-state permutations)

Notes:
- FPS improved 21 percent despite added content.
- The gain came from disabling six idle lights.
- An intermediate run measured 53.3 FPS before that fix.
- Draw calls stayed flat. Merges offset new stage 6-7 content.
- Geometries fell 5 percent.
- CPU broadphase gains do not show in GPU-bound frames.

Data files: `docs/perf-baseline.json`, `docs/perf-optimized.json`, `docs/perf-optimized2.json`.

## 7. Sight alignment errors

Measured through the view camera. CSS pixels. At rest. Recoil and spread disabled.

- VK-7 rifle: 0.32 px at 1280x720.
- PDW-9 SMG: 0.41 px at 1280x720. 0.71 px at 1920x1080.
- M12 shotgun: 0.27 px at 1280x720.
- Requirement: below 2 px. All pass.

## 8. Extraction test results

- Route A: 64.6 m. 12.0 s at walk speed. Completes.
- Route B: 101.2 m. 18.7 s at walk speed. Completes.
- Timer pause: 2 s in, 5 s out, about 4 s remain. Completes on return.
- Radio gating: extraction blocked before activation.
- Restart after success: initial state restored.
- Restart after death: initial state restored.
- Cover exclusivity: verified. Cover release on death: verified.
- East door gap: 1.4 m. Partition door gap: 1.2 m. Both exceed 0.8 m.
- Existing modes: waves and operation still pass.

## 9. Screenshot locations

- Stage 1 references: `out/stage1/ref-*.png` (7 locations).
- Stage 2 HUD: `out/stage2/`.
- Stage 3 visibility: `out/stage3/vis-*.png`.
- Stage 5 reload: `out/stage5/reload-*.png`.
- Stage 6 environment: `out/stage6/`.
- Stage 7 extraction: `out/stage7/`.
- Stage 8 references: `out/stage8/`, `out/stage8b/`.
- Stage 9 demo frames: `out/stage9/demo-t*.png` (19 moments).

## 10. Demonstration video

- File: `docs/demo-extraction.mp4`.
- 72 seconds. 1280x720. 30 fps. H.264. 41 MB.
- Deterministic. Fixed seed 1337. Frame-stepped capture.
- Final state: SUCCESS. Score 3800. Kills 6.
- Events: firefight at 1 s. Weapon showcase. Full reload. Cover movement. Radio at 30 s. Pad lights. Route A. Route B. Grenade. Extraction. Victory screen with restart control.
- Verified frames: opening firefight, container route with enemy, extraction timer, victory stats screen.

Record command:
```
node scripts/record.mjs --demo --seconds=72 --fps=30 --width=1280 --height=720 --quality=high --crf=20 --out=docs/demo-extraction.mp4
```

## 11. Commands

Start the game:
```
npm install
npm run dev
```

Run all tests:
```
npm run test:nav
npm run test:smoke
node tests/hud.test.mjs
node tests/visibility.test.mjs
node tests/weapon.test.mjs
node tests/reload.test.mjs
node tests/environment.test.mjs
node tests/extraction.test.mjs
node tests/memory.test.mjs
```

Benchmark:
```
node scripts/perf.mjs --label=run --out=docs/perf-run.json
```

Watch the demo live: open `http://localhost:5173/?demo=1&cine=1`.

## 12. Remaining defects

- No known functional defects. All reproduced defects are fixed.
- Victory screen reuses waves labels. "WAVE REACHED" shows 0 in extraction mode. Cosmetic.
- Demo accuracy reads about 11 percent. The director fires while gliding. Cosmetic.
- Announce and objective panel cross-fade takes 0.3 s. Screenshots can catch the fade. Video shows a smooth fade.

## 13. Unverified requirements

- Human evaluation of enemy identification. Marked pending. No player available.
- Fullscreen transition verified headless only. Not verified on a physical display.
- Audio not verified by listening. Spatial positioning verified by code inspection only.
- Long-session stability beyond five restarts. Not measured.
