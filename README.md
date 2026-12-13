# Apex GP — F1 simulator (browser demo, VR-ready)

An open-wheel racing simulator running in the browser with Three.js — built to be driven
from the cockpit, with a gamepad, and in a VR headset (WebXR).

![Cockpit view on the grid, start lights coming on](docs/screenshots/grid-cockpit.jpg)

<table>
  <tr>
    <td><img src="docs/screenshots/tcam.jpg" alt="T-cam view at 219 km/h"></td>
    <td><img src="docs/screenshots/chase.jpg" alt="Chase camera through a corner"></td>
  </tr>
  <tr>
    <td align="center"><sub>T-cam</sub></td>
    <td align="center"><sub>Chase camera</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/tv.jpg" alt="TV camera following the pack"></td>
    <td><img src="docs/screenshots/menu.jpg" alt="Main menu: mode, laps, opponents, AI level, assists, graphics, team"></td>
  </tr>
  <tr>
    <td align="center"><sub>TV camera</sub></td>
    <td align="center"><sub>Main menu</sub></td>
  </tr>
</table>

![Pit stop: the crew jacks the car up and swaps the four wheels in about two seconds](docs/screenshots/pitstop.jpg)

<sub>Screenshots taken in a desktop browser on <b>High</b> graphics, with the optional real 2026 car models installed (see below).</sub>

## Run it

```bash
npm install
npm run dev          # desktop: http://localhost:5173
npm run dev:vr       # https://<your-computer-IP>:5443 on your LAN (the Meta Quest browser needs HTTPS for WebXR)
```

### Real 2026 cars and trackside models (optional, not included in this repo)

The repo ships the code and the CC0 assets (sky, textures, trees). The real 2026 F1 car models and the
trackside models are free on Sketchfab (CC BY 4.0) but carry team and sponsor trademarks, so they are not
redistributed here. Without them the game runs with procedural cars, the original scenery and team-colour cards in the menu. To get them:

1. Create a free Sketchfab account and copy your API token from https://sketchfab.com/settings/password
2. Download and optimise (the scripts ask for the token with hidden input and never store it):

```bash
node tools/fetch-cars.mjs  && node tools/process-cars.mjs    # 9 cars  → public/assets/cars/
node tools/fetch-props.mjs && node tools/process-props.mjs   # 6 props → public/assets/props/
node tools/fetch-logos.mjs                                   # 9 team logos → public/assets/logos/ (no token needed)
```

For private, non-commercial use only — don't redistribute the downloaded models with their liveries.

For a Meta Quest: run `npm run dev:vr`, open `https://<your-computer-IP>:5443` in the Quest
Browser (find the IP with `ipconfig getifaddr en0` on a Mac), accept the self-signed certificate warning
(**Advanced → Proceed**), then press **Enter VR**. It uses its own port, so it can run next to `npm run dev`.

Everything is played from the headset with the Touch controllers: you sit in the car on the grid with a
VR menu in front of you (mode, laps, opponents, AI, team, graphics, steering). Point with either controller
and pull the trigger to select. **Y** opens the pause menu (resume, restart, main menu, recenter, exit VR),
and the results appear in the headset at the end of the race. A heads-up strip above the nose shows
position, lap, lap times, the gap ahead, the start lights and race messages.

Three driving modes (menu, VR menu or VR pause menu, also mid-race):
- **Manual**: you drive.
- **Assisted**: the AI steers along the racing line and brakes for the corners; you control the throttle
  (it sets how much of the AI's pace you use), can brake harder, and steering moves the car up to ~4.5 m off
  the line to overtake (fully on straights, less through corners). The pace follows the chosen AI level.
- **Autopilot**: the AI drives the whole race (left grip / O / gamepad X toggles it at any time).

Two steering modes, switchable from the VR menu or the pause menu:
- **Thumbstick**: either stick steers.
- **Hold the wheel (2 hands)**: hold the controllers like a steering wheel and turn them; the in-car
  wheel follows your hands 1:1 (90° of rotation = full lock). Moving a thumbstick still overrides it.
No network or certificate trouble over USB: enable developer mode on the Quest, plug it in, keep
`npm run dev` running and run `npm run quest:usb`, then open `http://localhost:5173` in the Quest Browser
(`localhost` counts as secure, so WebXR works without HTTPS).
For PC VR (Quest Link / SteamVR): open `http://localhost:5173` in Chrome or Edge on the PC.
Tip: use **Medium** or **Low** graphics on a standalone Quest.

## Controls

| Action | Gamepad (Xbox / PS) | Keyboard | VR controllers |
|---|---|---|---|
| Steer | Left stick | ← → / A D | Thumbstick, or both hands as a wheel |
| Throttle / brake | RT / LT (analog) | ↑ / ↓ (W / S) | Right / left trigger |
| Gear up / down | RB / LB | E / Q | A / X |
| DRS | A / ✕ | Space | Right grip |
| Camera (cycle) | Y / △ | C, or 1–6 to pick | B |
| Look back | B / ○ | B | — |
| Autopilot (watch the race) | X / □ | O | Left grip |
| Box (pit stop) — press again to change the tyres or cancel | D-pad → | P | Left stick up |
| Reset car | View / Share | R | Left stick click |
| Recenter VR view | Left stick click | V | Right stick click |
| Pause | Menu / Options | Esc | Y |

Gamepad rumble reacts to kerbs, lock-ups, wheelspin and impacts.

Cameras, as in the F1 games: **1** cockpit · **2** T-cam (above the roll hoop) · **3** nose cam ·
**4** chase · **5** far chase · **6** TV. The onboard ones are placed per car from the real model.

## What's simulated

- **Vehicle dynamics** (`src/physics.js`): 4-wheel model at 300 Hz, Pacejka tyre curves,
  load-sensitive grip, friction ellipse (combined braking + cornering), longitudinal/lateral
  weight transfer, downforce & drag (≈ 4.5 g in fast corners, ~345 km/h top speed),
  8-speed gearbox with torque curve and rev limiter, ABS / TC / auto-gear assists,
  DRS, slipstream and dirty air, surface grip (kerbs, grass, gravel), wall and car collisions.
- **AI drivers** (`src/ai.js`): minimum-curvature racing line + speed profile computed from the
  same physics, pure-pursuit steering, overtaking/defending offsets, DRS use, recovery.
- **Race control** (`src/race.js`): 5-light start, laps, positions, DRS detection (< 1 s),
  classification.
- **Pit stops** (`src/pitlane.js`): a real pit lane on the main straight (entry road, pit wall, 80 km/h limit,
  one box per car in front of its team's garage, exit road). Call the car in with **P** (each press cycles the
  compound: soft / medium / hard / cancel), or just drive into the pit entry. The car is then driven through the
  lane for you, like in the F1 games, while a 16-person crew comes out of the garage, jacks the car up, swaps the
  four wheels with wheel guns and releases it on a green light (≈ 2–2.5 s; the AI crews sometimes fumble a wheel nut).
  Outside views cut to a camera on the box. Tyres wear (scaled to the race length, like the F1 games) and new
  ones are a little cold; a race needs two different compounds (+30 s otherwise). Each AI driver plans one stop.
- **Graphics**: procedural circuit (original layout, 3.33 km, elevation changes), PBR materials,
  procedural textures (asphalt, grass, gravel, kerbs, carbon), rubbered-in racing line, physical
  sky + image-based lighting, shadows, bloom, tyre smoke, titanium skid sparks, glowing brakes,
  working rear-view mirrors, steering-wheel display, G-force head movement.
- **Audio**: synthesised turbo-hybrid V6 (harmonics follow RPM), turbo whine, lift-off pops,
  tyre squeal, kerb rumble, wind, gravel, spatialised opponents.

## 2026 F1 car models

The 9 cars (Ferrari, McLaren, Red Bull, Mercedes, Aston Martin, Audi, Williams, Haas, Cadillac) are
"2026 F1" models by **Tyler_Dave** on Sketchfab, licensed **CC Attribution 4.0**
(https://sketchfab.com/Tyler_Dave). Team names, logos and sponsor marks belong to their owners:
this project is for private, non-commercial use — don't publish or sell it with these cars.

- `node tools/fetch-cars.mjs` — downloads them (asks for your Sketchfab API token, hidden input) into `assets-src/cars/raw/`
- `node tools/process-cars.mjs` — optimises them into `public/assets/cars/` (full model + LOD, WebP, meshopt)
- At load time `src/realcar.js` splits the wheels (spin/steer), finds the steering wheel (rotates, live LCD),
  maps the mirrors to the rear-view cameras and aligns everything with the physics.

## Trackside models

Free Sketchfab models, all **CC Attribution 4.0** (credit shown in the menu too):

| Model | Author | Used for |
|---|---|---|
| Race Track Assets Pack | alex20010804 | tyre walls with belt covers, 200/150/100/50 m brake boards, cones |
| TECPRO Barriers | DylanJade3D | TecPro blocks on asphalt run-offs |
| Low Detail Animated Crowd | shahriyarshahrabi | grandstand spectators (posed, instanced) |
| 2021 Aston Martin Vantage F1 Safety Car | sohyalebret | safety car parked at the pit exit |
| F1 Pit Garage | xabokhlo | garage furniture (tyre racks, tool chests, jacks…) |
| Rider | syedabbas0815 | pit crew: racing suit + helmet, re-coloured per team and posed bone by bone |

- `node tools/fetch-props.mjs` — downloads them (same token prompt as the cars) into `assets-src/props/raw/`
- `node tools/process-props.mjs` — optimises them into `public/assets/props/` (heavy meshes reduced, WebP, meshopt)
- `src/props.js` places them: barriers on the outside of every corner (the physics stops cars on them),
  boards before heavy braking zones, two furnished bays per pit garage, the crowd on the terraces.
- `src/crew.js` poses the rigged crew character procedurally (no canned animation: each bone is aimed from the
  stop's poses — kneeling gunners, wheel carriers, jack men leaning on the bar). Without the model the pit stops
  use simple built-in figures.

## Photo-scanned assets

Sky, ground textures and trees come from [Poly Haven](https://polyhaven.com) (CC0, public domain):
HDRI `kloofendal_48d_partly_cloudy_puresky`, textures `asphalt_track`, `leafy_grass`, `gravel_floor`,
`concrete_wall_008`, trees `island_tree_01/02`. They live in `public/assets/`; re-download with
`node tools/fetch-assets.mjs`. The trees are pre-rendered from 8 angles into impostor sprites
(colour + normal maps), so thousands of them cost almost nothing yet are lit by the real sun.

The driver's gloved hands use the WebXR **generic-hand** models from
[@webxr-input-profiles/assets](https://github.com/immersive-web/webxr-input-profiles) (MIT, © 2019 Amazon,
licence in `public/assets/hands/LICENSE.md`). They hold the steering wheel while driving (VR and cockpit view)
and follow the Touch controllers in the VR menus; the fingers are posed in `src/hands.js`.

URL options for testing: `?q=low|medium|high|ultra`, `?exp=0.62` (exposure), `?tm=aces|agx|neutral`, `?nobloom`, `?noao`.

## Project layout

```
src/main.js        renderer, HDRI sky, post-processing, cameras, VR session, main loop
src/vrui.js        in-headset menus, heads-up strip, laser pointers, two-handed wheel angle
src/hands.js       driver's gloved hands (on the wheel, or on the VR controllers)
src/assets.js      scanned texture / HDRI loading, PBR materials with anti-tiling
src/impostor.js    billboard impostor trees (baked views, normal-mapped lighting)
src/track.js       circuit geometry, queries, racing line, meshes
src/trackLayout.js circuit control points
src/scenery.js     grandstands, pits, start lights, trees, hills
src/car.js         teams + procedural fallback car
src/realcar.js     real 2026 car models: wheel/steering split, LOD, mirrors, cockpit eye point
src/props.js       trackside models: tyre walls, TecPro, brake boards, garages, safety car, crowd
src/physics.js     vehicle dynamics
src/ai.js          AI driver
src/race.js        race management
src/pitlane.js     pit lane, tyres & wear, pit stops (car on rails, animated crew, wheel change)
src/crew.js        rigged pit crew posed procedurally, team-coloured suits
src/input.js       keyboard / gamepad / WebXR controllers
src/audio.js       engine & effects synthesis
src/hud.js         HUD, track map, wheel display
tools/             headless physics & race tests (node tools/racetest.mjs)
```
