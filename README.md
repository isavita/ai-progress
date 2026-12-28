# DEADZONE: BLACKSITE

An original, fast-paced **arena FPS built with Three.js** — inspired by the
run-and-gun multiplayer rhythm of games like Call of Duty, but with entirely
original content: every texture, model, sound and note of music is generated
procedurally at runtime. No external assets, no copyrighted material.

![Gameplay](docs/screenshot-combat.png)

**Demo reels:** an autopilot bot plays the game —
[`docs/demo-1min.mp4`](docs/demo-1min.mp4) (full 1-minute clip) and
[`docs/sample-gameplay.mp4`](docs/sample-gameplay.mp4) (12 s sample),
both recorded with the recorder below. Record your own in one command.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
# or a production build:
npm run build && npm run preview
```

Click **DEPLOY**, then click the game view to capture the mouse (pointer lock).
`Esc` pauses. A mouse + keyboard are required.

## Autopilot bot & video recording

The game ships with an **AI autopilot** that plays through the same input
layer a human uses (virtual keys + mouse deltas): it hunts enemies with A*
navigation, aims with human-like smoothing and noise (closed-loop, so it
compensates recoil), fires in bursts, picks weapons by range, throws grenades
at clusters, strafes, avoids walls with feeler rays, jumps for flair and
auto-respawns after death.

```bash
# watch the bot play (open in a browser):
#   http://localhost:5173/?bot=1&cine=1            (cine = letterbox + clean HUD)
#   http://localhost:5173/?bot=1&skill=hard        (easy | normal | hard)

# record a smooth, frame-stepped video (deterministic — every frame is
# rendered on demand, so the output is smooth on any machine):
npm run record -- --seconds=60 --fps=30 --width=1280 --height=720 \
    --quality=high --out=out/deadzone-demo.mp4

# software-rendering fallback (no GPU), smaller/faster:
npm run record -- --software --seconds=15 --fps=24 --width=960 --height=540 \
    --quality=medium --out=docs/sample.mp4

# record the scripted extraction demonstration (deterministic, fixed seed):
npm run record -- --demo --seconds=65 --fps=30 --width=1280 --height=720 \
    --quality=high --crf=20 --out=docs/demo-extraction.mp4
```

The recorder drives the game in `?manual=1` mode via `debug.frame(dt)`,
captures one screenshot per frame and encodes with ffmpeg (MP4/libx264 when a
system ffmpeg is present, WebM otherwise). On a GPU machine a 60 s @ 30 fps
clip renders in a few minutes; add `--keep-frames` to inspect the PNG/JPEG
sequence. The video is silent — mux your own music track in any editor.

## Graphics

- Dusk sky shader with **drifting FBM clouds**, sun disc + glow, a pale **moon**
  with halo opposite the sun, and a **lens-flare sun** that fades when occluded
  by geometry.
- **Living background city**: ~55 buildings with procedural facades (office /
  residential / glass variants) whose **lit windows glow at dusk** through the
  bloom pass — setback towers, rooftop antennas and AC units, a landmark TV
  tower, and **blinking aircraft warning lights** on the tallest structures.
- **Industrial mid-ground** outside the perimeter: warehouses, silo clusters
  and rusted chimney stacks with **drifting smoke**, plus an **elevated
  highway** with flowing headlights/taillights, visible over the compound wall.
- **Hazy mountain ridges** on the horizon, **circling birds**, and an outer
  ground plane so the world reads as continuous from the rooftops.
- **MSAA** (4× on High) inside the post-processing composer, **UnrealBloom**,
  ACES tone mapping, and a **cinematic grade pass**: contrast S-curve,
  saturation lift, teal-orange split toning, vignette and animated film grain.
- **Baked normal maps**: every procedural texture also bakes a tangent-space
  normal map at load (Sobel filter over the painted luminance, wrapped for
  tiling) — container corrugation, brick mortar, plank gaps, rivets, diamond
  plate and sandbag seams all get real shading relief with per-material
  strength, plus fine-grain normal maps for flat-color materials. Weapon
  viewmodels use the same pipeline (brushed gunmetal, polymer grain, wood).
- **GTAO contact shadows** (High quality, `?ao=0` to disable): ground-truth
  ambient occlusion grounds crates, barriers and walls at their contact
  points; sprites (smoke, dust, muzzle flashes) are excluded from the AO
  G-buffer so particles never produce halos.
- **Three-point viewmodel lighting**: warm sun-synced key + cool
  camera-attached fill + strong rim light, so the weapon reads with depth
  against any background.
- ~30 procedural canvas textures: asphalt, concrete, brick, floor tile,
  diamond plate, chain-link (alpha), rusted metal, wood planks, tarps,
  camouflage (4 palettes), gunmetal wear, building facades, signage and more,
  all with 8× anisotropic filtering and correct sRGB/linear color spaces.
- Quality presets: **High** (MSAA + bloom + GTAO + 2048 shadows + district
  lights), **Medium** (bloom, no MSAA/AO), **Low** (performance).

## Features

**Movement (CoD-style game feel)**
- Acceleration-based WASD movement, sprint (Shift), jump with coyote time +
  input buffering, crouch (Ctrl/C), step-up over curbs and stairs.
- View bob, landing dip, strafe lean, trauma-based camera shake, FOV kick when
  sprinting, health regeneration after 4.5 s out of combat.

**Weapons**
- Three hitscan weapons with distinct roles: **VK-7 Vanguard** assault rifle,
  **PDW-9 Viper** SMG (suppressed), **M12 Breacher** pump shotgun (8 pellets,
  damage falloff).
- High-detail procedural first-person viewmodels rendered in a separate
  overlay pass (never clips through walls): railed receivers, M-LOK
  handguards, ejection ports, charging handles, compensators, wear-textured
  gunmetal, camo sleeves and two-segment arms with gloves — plus sway, bob,
  recoil kick, reload and pump animations, ejected shell casings and muzzle
  flashes. Viewmodel materials are **MeshPhysicalMaterial with clearcoat**
  (metal/polymer/wood variants), lit by a **viewmodel key light synced to the
  sun direction**, with weapon roll on strafe, receiver pins, rail covers,
  tactical light modules and sling straps.
- Aim down sights (right mouse) with zoomed FOV, tightened spread and a
  tritium iron-sight picture; collapsing stocks and hiding upper arms keep
  the sight line clear.
- Recoil springs, movement/air spread penalties, first-shot accuracy bonus,
  damage falloff, headshot (2.3x) and limb multipliers.
- Weapon switching (1/2/3, Q, mouse wheel), auto-reload on empty, frag
  grenades (G) with bounce physics, **smoke grenades (T)** that pop a thick
  cloud which **blocks enemy line of sight** for 14 s, and a melee strike (V).

**Enemies**
- Four soldier types with detailed procedural models (camo uniforms, plate
  carriers with pouches/radio, helmets/goggles, two-segment limbs, per-type
  weapons): **Grunts** (rifle), **Rushers** (fast SMG flankers, red armband),
  **Heavies** (tanky LMG, extra armor) and **Marksmen** (long-range DMR with
  scope, wave 3+). Models are merged per-material per joint to keep draw
  calls low, with walk cycles (knee bend), aim poses, hit flashes, flinch
  reactions and ragdoll-style death falls. Animated details include torso
  counter-twist while walking, **heads that track the player**, per-enemy
  uniform tint variation, knockback impulses on hits, and deaths that leave a
  **dropped weapon and a spreading blood pool** behind.
- FSM AI (patrol → alert → chase → attack → search) with FOV + line-of-sight
  perception, gunshot hearing, reaction times, burst fire with tightening
  accuracy, strafing footwork and preferred engagement ranges. **Smoke
  grenade clouds block their vision** even when geometry is clear.
- Grid A* navigation (8-directional, no corner cutting, line-of-sight path
  smoothing) with repathing, stuck detection and local separation steering —
  soldiers route around buildings to reach you.
- Hitbox-based damage (head/body/limbs) and corpse cleanup.
- **JUGGERNAUT boss**: a 900 HP heavy in powered exo-armor (1.35× scale,
  heavy LMG, 1000 pts) — spawns every 5th wave and as the operation finale,
  with a dedicated boss health bar.
- **Care packages**: fallen enemies sometimes drop health or ammo pickups
  (glowing, bobbing crates) that you collect by walking over them.

**World — "Blacksite" compound (128×128 m)**
- The original 64×64 m compound at the center: two-storey HQ with interior
  rooms, stairs, accessible rooftop, framed windows with lit/dark glass,
  signage, downpipes, roof HVAC and interior lighting; container yard, raised
  gun platform, watchtower, jersey barriers, crates, sandbag nests, cargo
  truck, lamp posts and **explosive barrels with chain reactions**.
- Four expanded districts around it: **Warehouse 7** (roll-up doors, loading
  dock with truck, interior shelving aisles and a catwalk), **Barracks B +
  motor pool** (brick barracks with bunks/lockers, vehicle canopy with fuel
  depot and chain-link fencing), **checkpoint plaza** (gate booths, barrier
  arms, monument, planters, benches, trees, waving flag) and a **rail yard**
  (gantry crane, rail tracks, flatbed railcar, pipe stacks, storage shed).
- An **outer ring**: a **helipad with an animated helicopter** (spinning main
  + tail rotors) and windsock at the south gate, a **shooting range** with
  lane dividers, bullseye targets and a sandbag berm to the west, an **east
  container maze** with forklifts and an open-front workshop, a **north
  tunnel portal** with a rail spur, water tower and stacked containers, a
  second watchtower, plus field props everywhere: burning barrels with
  firelight, tents, humvees with roof MGs, diesel generators, floodlight
  towers, ammo crates and dish antennas.
- Four **corner districts** that make the map a full traversal playground:
  **fuel depot** (SW — three explosive storage tanks with chain reactions,
  pump station, pipelines), **vehicle boneyard** (SE — burnt-out wrecks,
  tire stacks, hoist gantry), **training grounds** (NW — obstacle course,
  tire stacks, target line with berm) and **comms array** (NE — destructible
  radar dishes, antenna masts with beacons, cable spools, generator).
- All geometry is box/cylinder based with exact AABB colliders; static
  geometry is merged per-material to keep draw calls low. 40 enemy spawn
  points across the whole map.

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

**Operation mode — a 6-objective mission across the whole map**
Pick **OPERATION** on the menu (or `?mode=operation`) for a scripted mission
chain that turns the map into a 15–25 minute campaign:
1. **SECURE THE PERIMETER** — eliminate 10 hostiles.
2. **DESTROY THE FUEL DEPOT** — blow up 3 fuel tanks in the SW corner
   (chain reactions encouraged).
3. **HOLD THE HELIPAD** — capture and defend the south helipad for 30 s.
4. **SILENCE THE COMMS ARRAY** — destroy 2 radar dishes in the NE corner.
5. **ELIMINATE THE JUGGERNAUT** — boss fight with escorts.
6. **EXFILTRATE** — reach the extraction point at the south gate.

An objective panel tracks progress, a gold marker on the minimap points to
the current objective, objective props glow gold, and **progress persists
across deaths** (redeploy and continue the mission). Completing the chain
triggers a victory screen with mission stats. Waves mode remains the
endless default.

![Operation mode](docs/screenshot-operation.png)

**Blacksite Extraction — a stealth-action mission with two routes**
Pick **EXTRACTION** on the menu (or `?mode=extraction`) for a compact
objective run across the compound:
1. **REACH THE BARRACKS** — cross the yard to the red barracks (B marker).
2. **ACTIVATE THE RADIO** — press E at the radio inside; this turns on the
   landing-pad lights, sweeps the watchtower light and triggers an enemy
   response (two guards flank — one through the yard, one around the
   containers).
3. **REACH THE LANDING PAD** — two routes: **A** past the trucks (short,
   exposed) or **B** through the western containers (long, covered).
4. **COMPLETE EXTRACTION** — stand in the ring for 6 accumulated seconds
   (progress is kept when you leave and resume when you return).

Enemies use protected cover positions with visible observation points, a
reaction delay, and last-known-position search after visual contact ends.
Death fails the round; redeploy restarts the mission.

**Scripted demonstration (`?demo=1`)** — a deterministic 60-second director
plays the full extraction mission on rails: opening firefight, weapon
showcase with ADS, a complete reload, enemies moving between cover, the
radio activation, both routes, a grenade, and the final extraction. Record
it with `npm run record -- --demo --seconds=65 ...` (fixed seed, frame-
stepped, identical output on every run).

**Difficulty setting**: Recruit / Regular / Veteran (menu settings or
`?difficulty=recruit|regular|veteran`) scales enemy damage (0.6× / 1× /
1.35×) and spawn pressure (1.3× / 1× / 0.8× interval) — tune it to make a
session as long or as intense as you want.

## Controls

| Input | Action |
|---|---|
| WASD / mouse | Move / look |
| Left click | Fire |
| Right click | Aim down sights |
| Shift / Space / Ctrl-C | Sprint / jump / crouch |
| R | Reload |
| 1 / 2 / 3, Q, wheel | Weapons / last weapon / cycle |
| G / T / V | Frag grenade / smoke grenade / melee |
| E | Interact (radios, objectives) |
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
  bot/                autopilot that plays via the input layer (demo reels)
  fx/                 pooled particles, tracers, decals, explosions, color grade
  ui/                 HUD (incl. minimap), menus/settings
scripts/
  record.mjs          frame-stepped video recorder (bot or --demo director)
  perf.mjs            fixed-seed performance benchmark (3 runs + warm-up)
  shot.mjs            one-off screenshot tool for visual checks
  demo-shots.mjs      captures screenshots at key demo-timeline moments
  route-clearance.mjs measures camera clearance along demo glide routes
tests/
  nav.test.mjs        unit tests for the A* navigation grid (node)
  smoke.mjs           headless Chromium end-to-end test + screenshots
  hud.test.mjs        HUD layout at 5 viewports, DPR, fullscreen, cine bars
  visibility.test.mjs enemy contrast in sun and shadow (pixel reads)
  weapon.test.mjs     sight alignment (<2 px) + hitscan impact accuracy
  reload.test.mjs     recoil recovery at 30/60 FPS, reload interruption
  environment.test.mjs decal/draw-call budgets, particle pool caps
  extraction.test.mjs objective chain, both routes, timer, doorway gaps
  memory.test.mjs     GPU resource stability across repeated restarts
```

## Tests

```bash
npm run test:nav      # A* unit tests (pure node, no browser)
npm run test:smoke    # builds, serves, and drives the game in headless Chromium:
                      # movement, jump, crouch, firing, reload, switching, ADS,
                      # kills, enemy AI engagement + pathfinding, grenades,
                      # smoke grenades (throw, cloud pop, LOS blocking),
                      # barrels, death/respawn, pause, waves, autopilot bot,
                      # marksman type, care-package pickups, operation mode
                      # (full 6-objective chain through the victory screen);
                      # saves screenshots

# stage test suites (each builds, serves and drives headless Chromium):
node tests/hud.test.mjs          # HUD layout, margins, reticle, resize, DPR
node tests/visibility.test.mjs   # enemy identification contrast
node tests/weapon.test.mjs       # sight alignment + impact accuracy
node tests/reload.test.mjs       # recoil/reload frame-rate independence
node tests/environment.test.mjs  # decals, pools, collider budgets
node tests/extraction.test.mjs   # extraction mode + doorway accessibility
node tests/memory.test.mjs       # restart memory stability
node scripts/perf.mjs --label=run --out=docs/perf-run.json   # benchmark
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
