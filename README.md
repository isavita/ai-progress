# DEADZONE: BLACKSITE

An original, fast-paced **arena FPS built with Three.js** — inspired by the
run-and-gun multiplayer rhythm of games like Call of Duty, but with entirely
original content: every texture, model, sound and note of music is generated
procedurally at runtime. No external assets, no copyrighted material.

![Gameplay](docs/screenshot-combat.png)

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
# or a production build:
npm run build && npm run preview
```

Click **DEPLOY**, then click the game view to capture the mouse (pointer lock).
`Esc` pauses. A mouse + keyboard are required.

## Features

**Movement (CoD-style game feel)**
- Acceleration-based WASD movement, sprint (Shift), jump with coyote time +
  input buffering, crouch (Ctrl/C), step-up over curbs and stairs.
- View bob, landing dip, strafe lean, trauma-based camera shake, FOV kick when
  sprinting, health regeneration after 4.5 s out of combat.

**Weapons**
- Three hitscan weapons with distinct roles: **VK-7 Vanguard** assault rifle,
  **PDW-9 Viper** SMG, **M12 Breacher** pump shotgun (8 pellets, damage falloff).
- Procedural first-person viewmodels rendered in a separate overlay pass
  (never clips through walls), with sway, bob, recoil kick, reload and pump
  animations, ejected shell casings and muzzle flashes.
- Aim down sights (right mouse) with zoomed FOV, tightened spread and a
  tritium iron-sight picture; collapsing stocks keep the sight line clear.
- Recoil springs, movement/air spread penalties, first-shot accuracy bonus,
  damage falloff, headshot (2.3x) and limb multipliers.
- Weapon switching (1/2/3, Q, mouse wheel), auto-reload on empty, frag
  grenades (G) with bounce physics, and a melee strike (V).

**Enemies**
- Three soldier types: **Grunts** (rifle), **Rushers** (fast SMG flankers) and
  **Heavies** (tanky LMG), each with procedural low-poly models and walk/aim/
  death animations.
- FSM AI (patrol → alert → chase → attack → search) with FOV + line-of-sight
  perception, gunshot hearing, reaction times, burst fire with tightening
  accuracy, strafing footwork and preferred engagement ranges.
- Grid A* navigation (8-directional, no corner cutting, line-of-sight path
  smoothing) with repathing, stuck detection and local separation steering —
  soldiers route around buildings to reach you.
- Hitbox-based damage (head/body/limbs), flinch reactions, ragdoll-style
  death falls and corpse cleanup.

**World — "Blacksite" compound**
- 64×64 m walled dusk compound: two-storey HQ with interior rooms, stairs and
  an accessible rooftop, shipping-container yard with alleys, raised gun
  platform, watchtower, jersey barriers, crates, sandbag nests, a cargo truck,
  lamp posts and **explosive barrels with chain reactions**.
- All geometry is box/cylinder based with exact AABB colliders; static
  geometry is merged per-material to keep draw calls low.
- Dusk sky shader, low warm sun with soft shadows, haze fog, PMREM
  environment reflections, emissive windows/lamps and UnrealBloom post
  processing (toggleable via the quality setting).

**FX & audio (100% procedural)**
- Pooled GPU particle systems (sparks, smoke, blood, glow), bullet tracers,
  impact decals, explosion fireballs/shockwave rings/scorch marks/debris,
  spawn beacons and dust motes.
- Every sound is synthesized with WebAudio: layered gunshots per weapon,
  distance-attenuated and stereo-panned enemy fire, footsteps, reloads,
  hitmarkers, explosions, UI clicks, wind ambience and a two-layer adaptive
  music pad that intensifies in combat.

**HUD & meta**
- Health bar, ammo counter with weapon slots, dynamic spread crosshair,
  hitmarkers (white / gold headshot / red kill), directional damage
  indicators, killfeed, combo multiplier, score popups, wave banners,
  low-health vignette + heartbeat, and a live minimap (enemies appear when
  visible or firing, barrels always marked).
- Main menu with a live cinematic 3D background, pause menu, settings
  (sensitivity, FOV, volumes, quality, invert-Y, reduced shake — persisted to
  localStorage), controls screen, death screen with run stats and high score,
  **REDEPLOY** (keep your score) or **RESTART RUN**.
- Endless waves with increasing enemy counts, types and health; wave-clear
  bonuses; combo scoring up to ×5.

## Controls

| Input | Action |
|---|---|
| WASD / mouse | Move / look |
| Left click | Fire |
| Right click | Aim down sights |
| Shift / Space / Ctrl-C | Sprint / jump / crouch |
| R | Reload |
| 1 / 2 / 3, Q, wheel | Weapons / last weapon / cycle |
| G / V | Frag grenade / melee |
| Esc | Pause |

## Project layout

```
index.html            HUD + menu DOM
src/
  main.js             boot + loading screen
  game.js             orchestrator: loop, states, scoring, waves, explosions
  core/               input (action mapping, pointer lock), procedural audio, math
  world/              textures (canvas-painted), physics (AABB), nav grid + A*,
                      map builder, dusk environment
  player/             FPS controller, weapon system + viewmodels
  enemies/            soldier model + FSM AI, wave/spawn manager
  fx/                 pooled particles, tracers, decals, explosions
  ui/                 HUD (incl. minimap), menus/settings
tests/
  nav.test.mjs        unit tests for the A* navigation grid (node)
  smoke.mjs           headless Chromium end-to-end test + screenshots
```

## Tests

```bash
npm run test:nav      # A* unit tests (pure node, no browser)
npm run test:smoke    # builds, serves, and drives the game in headless Chromium:
                      # movement, jump, crouch, firing, reload, switching, ADS,
                      # kills, enemy AI engagement + pathfinding, grenades,
                      # barrels, death/respawn, pause, waves; saves screenshots
```

The smoke test uses a `debug.step()` hook to advance the simulation
deterministically (headless WebGL via SwiftShader renders at ~1 fps), and
`window.__DEADZONE__` exposes the game for debugging in the browser console.

## Tech notes

- Three.js r186 + Vite, ES modules, no other runtime dependencies.
- Rendering: `EffectComposer` with main scene pass → viewmodel overlay pass
  (`clearDepth`) → UnrealBloom → OutputPass (ACES tone mapping).
- Physics is a custom static-AABB world: slab-method raycasts, character
  move-and-slide with step-up, and bouncing-sphere grenades — no physics
  engine needed for a box-based map.
