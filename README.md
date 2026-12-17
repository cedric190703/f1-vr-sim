# Apex GP — F1 simulator (browser demo, VR-ready)

An open-wheel racing simulator running in the browser with Three.js — built to be driven
from the cockpit, with a gamepad, and in a VR headset (WebXR). On a Meta Quest the whole game is played
from the headset with the Touch controllers: in-headset menus, two-handed steering, gloved hands on the
wheel, and AI driving assists for when the corners come too fast.

![Cockpit view on the grid, start lights coming on](docs/screenshots/grid-cockpit.jpg)

<table>
  <tr>
    <td><img src="docs/screenshots/tcam.jpg" alt="T-cam view at 243 km/h"></td>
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
npm run dev:vr       # Meta Quest: https://<your-computer-IP>:5443 (see "Play in VR" below)
npm run quest:usb    # Meta Quest over USB instead of Wi-Fi (see below)
```

In the menu pick the mode, laps, opponents, AI level, start position, **driving mode** (Manual / Assisted /
Autopilot), **damage** (Off / Realistic), assists, graphics and your team, then **Start** — or **Enter VR** on a headset.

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

## Play in VR (Meta Quest)

### Connect the headset

**Over Wi-Fi (HTTPS)** — the Quest Browser only allows WebXR on a secure page:

1. On the computer: `npm run dev:vr` and keep the terminal open (**Ctrl+C** stops it). It prints the address,
   e.g. `Network: https://192.168.1.159:5443/` (on a Mac, `ipconfig getifaddr en0` also gives the IP).
2. On the Quest, in the Quest Browser, open that **https://…:5443** address.
3. The certificate is self-signed: tap **Advanced → Proceed to …** once.
4. Press **Enter VR**.

`dev:vr` uses its own port (5443), so it runs next to `npm run dev`. The Quest and the computer must be on the
same network (not a guest Wi-Fi). If the page doesn't load at all, first try `http://<IP>:5173` from the Quest:
if that fails too, it's the network — on recent macOS also allow your terminal / editor in
**System Settings → Privacy & Security → Local Network**.

**Over USB (no network, no certificate)** — enable developer mode on the Quest, plug it in and accept
*Allow USB debugging*, keep `npm run dev` running, run `npm run quest:usb` (needs `adb`), then open
`http://localhost:5173` in the Quest Browser. `localhost` counts as secure, so WebXR works without HTTPS.

**PC VR** (Quest Link / Air Link / SteamVR): open `http://localhost:5173` in Chrome or Edge on the PC.

Code changes are picked up live: reload the page in the headset.

### In the headset

- **VR menu**: you sit in your car on the grid with the menu in front of you — driving mode, race/practice,
  laps, opponents, AI level, damage, steering, team, graphics. Point with either controller (laser) and pull the
  trigger to select, then **START**.
- **Y** pauses: resume, restart, main menu, driving and steering modes (also mid-race), recenter, exit VR, and
  a reminder of every button.
- **Results** are shown in the headset at the end of the race; **Continue** goes back to the VR menu.
- A **heads-up strip** above the nose shows position, lap, current and best lap, the gap to the car ahead, the
  start lights and race messages (*LIGHTS OUT*, *BOX BOX*, pit stop time, *FINAL LAP*…). The steering-wheel
  display shows gear, speed, DRS, tyres and the shift lights.
- **Recenter** (right stick click, or from the menus) puts your head back at the driver's eye point.
- Changing **Graphics** reloads the page, which leaves VR: press **Enter VR** again.

### Driving modes

Chosen in the menu, the VR menu or the VR pause menu — they can be changed mid-race:

| Mode | You do | The AI does |
|---|---|---|
| **Manual** | everything | — |
| **Assisted** | throttle (how much of the AI's pace you use), extra braking, and steering moves the car up to ~4.5 m off the racing line to overtake — fully on straights, less and less through corners | steering along the racing line, braking for the corners, catching slides |
| **Autopilot** | watch | the whole race |

The autopilot can also be toggled at any time with the **left grip** (VR), **O** (keyboard) or **X / □**
(gamepad); turning it off returns to the chosen mode. In Assisted mode you are slightly quicker than the AI
cars, so pick **Hard** or **Alien** AI if winning is too easy.

### Steering in VR

- **Thumbstick**: either stick steers.
- **Hold the wheel (2 hands)**: hold the controllers like a steering wheel and turn them; the in-car wheel
  follows your hands 1:1 (90° = full lock). Moving a thumbstick still overrides it.

### Hands

The driver's gloved hands (team colours) hold the steering-wheel grips and turn with the wheel while you
drive — in VR and in the desktop cockpit view. When a VR menu is open they follow the Touch controllers: the
index finger curls with the trigger, the other fingers with the grip.

### Performance on a standalone Quest

The headset draws every frame twice (once per eye) on a phone-class GPU, so in VR the game switches to a
lighter profile, restored when you leave VR: a thinner, low-poly crowd (~60 triangles per spectator instead of
~600, still cheering and waving flags), shadows from the cars only, detailed pit garages only when close, pit crews drawn only within 90 m,
72 Hz, fixed foveation, mirrors updated every third frame, no hidden 2D HUD work. A typical frame drops from
5–7 M triangles / up to ~900 draw calls to about 1–1.8 M / 250–430. Use **Medium** or **Low** graphics on
a Quest.

## Controls

| Action | Gamepad (Xbox / PS) | Keyboard | VR controllers |
|---|---|---|---|
| Steer (Assisted: move off the racing line) | Left stick | ← → / A D | Thumbstick, or both hands as a wheel |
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
| Menus | mouse | mouse | point with a controller + trigger |

Gamepad rumble reacts to kerbs, lock-ups, wheelspin and impacts.

**Steering wheels.** *Controls → Set up or test a wheel* in the menu walks you through any USB wheel and pedals (turn
left, turn right, throttle, brake, then each button) and remembers it. Or print your own:

## 3D-printed wheel

![3D-printed steering wheel clamped to a desk](docs/wheel/assembled.jpg)

[`hardware/wheel`](hardware/wheel/README.md) has everything to build an F1-style wheel with paddles, ten buttons, a
desk mount and two pedals: STL files, parts list, wiring and the firmware for a Raspberry Pi Pico. It turns exactly as
far as the wheel in the car, so it matches in VR, and the game recognises it without setup. It is a prototype design:
checked by software, not yet printed and assembled.

Cameras, as in the F1 games: **1** cockpit · **2** T-cam (above the roll hoop) · **3** nose cam ·
**4** chase · **5** far chase · **6** TV. The onboard ones are placed per car from the real model.

## What's simulated

- **Vehicle dynamics** (`src/physics.js`): 4-wheel model at 300 Hz, Pacejka tyre curves,
  load-sensitive grip, friction ellipse (combined braking + cornering), longitudinal/lateral
  weight transfer, downforce & drag (≈ 4.5 g in fast corners, ~345 km/h top speed),
  8-speed gearbox with torque curve and rev limiter, ABS / TC / auto-gear assists,
  DRS, slipstream and dirty air, surface grip (kerbs, grass, gravel), wall and car collisions.
- **Damage** (menu → *Damage: Realistic*; `src/physics.js`, `src/damage.js`): every wall or car contact is
  graded by its closing speed and where it hits — nose, front corner, side, rear corner, from behind:
  - **front wing / nose**: less front downforce → understeer; past ~95 % it's gone, nose included;
  - **rear wing**: less rear downforce (oversteer) and less drag;
  - **suspension** (per corner): bent — the car pulls to one side, that tyre grips less, the wheel shows camber;
  - **puncture**: the corner drops onto the rim (sparks), very little grip there;
  - **engine** (big hits only): power loss, smoke.

  Carbon debris flies off and stays on the track. A diagram of the car in the HUD (and on the steering-wheel
  display, so also in VR) shows what's broken, and the race engineer tells you when it's worth a stop.
  At the pit stop new tyres fix punctures, a new nose takes ~5 s and a rear wing ~10 s; the suspension and the
  engine stay as they are. The AI cars take damage too, drive around it with more margin, and box for a new
  wing or a flat tyre (so does your car on autopilot).
- **AI drivers** (`src/ai.js`): minimum-curvature racing line + speed profile computed from the
  same physics, pure-pursuit steering, DRS use, recovery. They race each other cleanly: they keep a braking
  distance to the car ahead (and see it brake), pull out to the side with more room on straights, leave a car's
  width to anyone alongside, slow down for the tighter line when they are off the ideal one, share the tyre grip
  between braking and cornering, and countersteer when the rear steps out. The same driver
  powers the player's **Autopilot** and **Assisted** modes (in Assisted it follows the line shifted by the
  player's steering, with a speed margin when off-line, and lifts as soon as the car starts to slide).
- **Race control** (`src/race.js`): 5-light start, laps, positions, DRS (from lap 2, within 1 s of the car ahead
  at the detection point; free in practice), classification.
- **Pit stops** (`src/pitlane.js`): a real pit lane on the main straight (entry road, pit wall, 80 km/h limit,
  one box per car in front of its team's garage, exit road). Call the car in with **P** (each press cycles the
  compound: soft / medium / hard / cancel), or just drive into the pit entry. On autopilot the car makes its
  mandatory stop by itself. The car is then driven through the
  lane for you, like in the F1 games, while a 16-person crew comes out of the garage, jacks the car up, swaps the
  four wheels with wheel guns and releases it on a green light (≈ 2–2.5 s; the AI crews sometimes fumble a wheel nut).
  The jack men wait clear of the car's path and step in once it has stopped.
  Outside views cut to a camera on the box. Tyres wear (scaled to the race length, like the F1 games) and new
  ones are a little cold; a race needs two different compounds (+30 s otherwise). Each AI driver plans one stop.
- **Graphics**: procedural circuit (original layout, 3.33 km, elevation changes), PBR materials,
  procedural textures (asphalt, grass, gravel, kerbs, carbon), rubbered-in racing line, physical
  sky + image-based lighting, shadows, bloom, tyre smoke, titanium skid sparks, glowing brakes,
  working rear-view mirrors, steering-wheel display, G-force head movement.
- **Crowd** (`src/crowd.js`): about 17,000 spectators at High, along the main straight and in open stands outside the
  corners. The scanned characters are re-posed into standing loops and animated on the GPU; they are used in the stands
  near the camera, light figures with the same clothes and reactions further away. Fans of a team sit together in its
  colours with its flags and home-made banners. They turn to follow the cars, cheer when they pass, at the start, for
  overtakes and at the finish, and start a Mexican wave when nothing happens.
- **Road**: wear is painted in the asphalt's own shader from the racing line and its speed profile: rubber on the line,
  skid marks where the cars brake, wheelspin marks on the grid, joints, sealed cracks and repairs, sections resurfaced
  at different times. Ridged, worn kerbs with tyre marks, striped asphalt run-offs, mown and worn grass.
- **Audio**: synthesised turbo-hybrid V6 (harmonics follow RPM), turbo whine, lift-off pops,
  tyre squeal, kerb rumble, wind, gravel, spatialised opponents. The crowd is heard from the nearest grandstand:
  a murmur of voices that swells into a roar as the cars come by, applause, air horns and whistles (lots of them
  at lights out and at the flag).

## 2026 F1 car models

The 9 cars (Ferrari, McLaren, Red Bull, Mercedes, Aston Martin, Audi, Williams, Haas, Cadillac) are
"2026 F1" models by **Tyler_Dave** on Sketchfab, licensed **CC Attribution 4.0**
(https://sketchfab.com/Tyler_Dave). Team names, logos and sponsor marks belong to their owners:
this project is for private, non-commercial use — don't publish or sell it with these cars.

- `node tools/fetch-cars.mjs` — downloads them (asks for your Sketchfab API token, hidden input) into `assets-src/cars/raw/`
- `node tools/process-cars.mjs` — optimises them into `public/assets/cars/` (full model + LOD, WebP, meshopt)
- The tyre markings baked into the models are repainted in the colour of the compound fitted (red soft, yellow
  medium, white hard), and change at the pit stop
- At load time `src/realcar.js` splits the wheels (spin/steer), finds the steering wheel (rotates, live LCD),
  maps the mirrors to the rear-view cameras and aligns everything with the physics. Parts that share the same
  material are merged (the Haas and Williams come in ~70 pieces: ~100 → ~40 draw calls per car), and the AI
  cars' steering wheels are only drawn on their close-up model.

## Trackside models

Free Sketchfab models, all **CC Attribution 4.0** (credit shown in the menu too):

| Model | Author | Used for |
|---|---|---|
| Race Track Assets Pack | alex20010804 | tyre walls with belt covers, 200/150/100/50 m brake boards, cones |
| TECPRO Barriers | DylanJade3D | TecPro blocks on asphalt run-offs |
| Low Detail Animated Crowd | shahriyarshahrabi | grandstand spectators (re-posed, GPU-animated, team shirts) |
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

## Hand models

The driver's hands are the WebXR **generic-hand** models from
[@webxr-input-profiles/assets](https://github.com/immersive-web/webxr-input-profiles) (MIT, © 2019 Amazon,
licence in `public/assets/hands/LICENSE.md`), shipped in `public/assets/hands/`. Their joints are independent
bones meant for hand tracking, so `src/hands.js` curls the fingers itself (small forward-kinematics pass),
places the hands with the WebXR grip-space convention and re-colours them as team gloves. The forearms (suit
sleeve and glove cuff) are procedural and run from the wrists to the driver's elbows.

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
src/crowd.js       living crowd: procedural poses baked to vertex animation, cheering, team shirts, flags
src/physics.js     vehicle dynamics, collision damage model
src/damage.js      visible damage (lost wings, camber, punctures) and the damage diagram
src/ai.js          AI driver
src/race.js        race management, player driving modes (manual / assisted / autopilot)
src/pitlane.js     pit lane, tyres & wear, pit stops (car on rails, animated crew, wheel change)
src/crew.js        rigged pit crew posed procedurally, team-coloured suits
src/input.js       keyboard / gamepad / WebXR controllers (thumbstick or two-handed wheel)
src/padsetup.js    steering wheels: guided setup, saved per controller
src/audio.js       engine, effects and crowd synthesis
src/effects.js     tyre smoke, sparks, carbon debris
src/hud.js         HUD, track map, wheel display
tools/             headless tests: node tools/simtest.mjs (one car, lap times),
                   node tools/racetest.mjs [cars] [laps] [runs] [skill] (contacts, damage, spins per race),
                   node tools/padtest.mjs (wheel setup)
hardware/wheel/    3D-printed wheel and pedals: parametric model, STL files, firmware, build guide
```
