# 3D-printed steering wheel and pedals

An F1-style wheel with ten buttons and two shift paddles, a column on ball bearings that clamps to a desk, and
two pedals. A Raspberry Pi Pico makes it a USB game controller that the game recognises by itself.

![The wheel clamped to a desk](../../docs/wheel/assembled.jpg)

> **Prototype.** The geometry is checked by the build script (watertight parts, print size, no collision over the
> whole travel) and the firmware logic is tested on a computer, but nobody has printed and assembled this exact
> version yet. Print `bearing_spacer`, `magnet_cap` and one paddle first to check your printer's tolerances, and
> check the size of the parts you buy (push buttons, microswitches and sensor boards vary) before the long prints.

The wheel turns 92° each way, exactly like the one in the car, with a mechanical stop at 95°. In VR your hands and
the virtual wheel then match. Turn **Steer help** off in the menu for this: that assist reduces the steering at speed.

## Print

Files are in [`stl/`](stl), already laid on their printing side. Everything fits a 220 × 220 mm bed, without supports.

![Every part on its printing side](../../docs/wheel/bed.jpg)

| Part | Qty | Lies on |
|---|---|---|
| `wheel_hub` | 1 | its face |
| `wheel_grip_left`, `wheel_grip_right` | 1 + 1 | the flat side |
| `wheel_back_plate` | 1 | the plain side, brackets up |
| `paddle_left`, `paddle_right` | 1 + 1 | the flat side |
| `column` | 1 | the large disc, with a brim |
| `bearing_spacer`, `magnet_cap` | 1 + 1 | their end |
| `base_housing`, `base_rear_plate`, `base_cover` | 1 each | as oriented |
| `desk_clamp`, `clamp_knob`, `clamp_pad` | 2 each | the clamp on its side |
| `pedal_base`, `pedal_arm`, `pedal_face` | 2 each | the arm on its side |

PETG (or PLA+), 0.2 mm layers. Four walls and 30 % infill; six walls and 50 % for `column`, `pedal_arm` and
`desk_clamp`, which carry the load. Plan for roughly a 1 kg spool.

To change a size, edit `P` at the top of [`build.mjs`](build.mjs) (button holes, sensor board, desk thickness,
clearances…), then run `npm run wheel`. It refuses to write the files if a part no longer fits or collides.

## Buy

| Electronics | Qty | |
|---|---|---|
| Raspberry Pi Pico | 1 | or Pico 2 |
| AS5600 magnetic angle sensor, 23 × 23 mm board | 1 | with its 6 × 2.5 mm *diametric* magnet |
| Push button, momentary, 12 mm thread | 10 | at most 22 mm deep behind the panel |
| Microswitch with lever, 20 × 6.4 × 10 mm | 2 | type SS-5GL / KW12; paddles |
| 1N4148 diode | 12 | one per button and paddle |
| 49E linear Hall sensor (SS49E) | 2 | pedals |
| Disc magnet 6 × 3 mm | 4 | pedals |
| Network cable (8 wires), 1 m; 3-wire cable, 2 × 1.5 m; micro-USB data cable | | |

| Hardware | Qty | For |
|---|---|---|
| 608 ball bearing | 2 | column |
| M8 × 80 bolt, washer, lock nut | 1 | axle |
| M8 × 70 bolt, lock nut | 2 | pedal pivots |
| M8 × 60 bolt (fully threaded), nut | 2 | desk clamps |
| M6 × 16 hex bolt, washer | 1 | stop |
| M6 × 25 and M6 × 30 hex bolts | 1 + 2 | posts for the elastic |
| M4 × 50 | 4 | cover and rear plate |
| M4 × 30, nut | 4 | grips |
| M4 × 25 countersunk, nut | 4 | pedal faces |
| M4 × 16, nut | 4 | column to back plate |
| M3 × 40, nut | 2 | paddle hinges |
| M3 × 25 | 2 | rest position of the paddles |
| M2 × 10 | 4 | microswitches |
| Ballpoint pen spring | 2 | paddles |
| Compression spring, 12–14 mm diameter, about 50 mm long | 2 | pedals; a stiffer one for the brake |
| Strong hair ties or rubber loops | 2–4 | self-centring |

## Assemble

![Exploded view](../../docs/wheel/exploded.jpg)

1. **Column.** Drop the M8 × 80 bolt into its hexagonal pocket. Put the four M4 nuts in their pockets and bolt the
   column to the back plate (M4 × 16). Screw the M6 × 16 with its washer into the upper hole of the large disc (the
   stop) and the M6 × 25 into the lower one. They cut their own thread.
2. **Base.** Screw the two M6 × 30 into the front of the housing. Press one bearing into the housing and one into the
   rear plate, from the inside. Slide the axle through: bearing, spacer, bearing, washer, lock nut. Tighten until there
   is no play; it must still spin freely.
3. **Centring.** Loop elastic from the lower post of the disc to each of the two posts of the housing. Add loops for a
   heavier wheel.
4. **Wheel.** Fix the microswitches and paddles on the back plate: pen spring in its recess, M3 × 40 as hinge. Turn the
   M3 × 25 until the lever is just short of clicking. Fit the buttons in the hub. Put four M4 nuts in the corner
   pockets, slide the grips in, close with four M4 × 30 from the back.
5. **Sensor.** Push the magnet cap on the end of the axle, magnet outside. The AS5600 sits in the square frame of the
   cover, chip facing the magnet (about 2 mm away); the Pico on its four pegs, USB towards the side opening. A drop of
   hot glue holds each. Close with the four M4 × 50.
6. **Pedals.** In each arm, push in the two 6 × 3 mm magnets with **opposite poles** facing out, 2 mm below the surface.
   Glue the Hall sensor flat at the bottom of its pocket in the base, wires through the hole. Fit the spring, then the
   M8 × 70. Screw both bases to a board: they must not move under braking.

![Pedals](../../docs/wheel/pedals.jpg)

## Wire

Everything runs on the Pico's **3.3 V** (pin `3V3(OUT)`), never on 5 V.

| Pico | To |
|---|---|
| GP4, GP5 | AS5600 SDA, SCL (also `3V3`, `GND`, and its `DIR` to `GND`) |
| GP26 | Hall sensor of the throttle (also `3V3`, `GND`) |
| GP27 | Hall sensor of the brake (also `3V3`, `GND`) |
| GP10, GP11, GP12, GP13 | rows 1–4 of the buttons |
| GP6, GP7, GP8 | columns 1–3 of the buttons |

The buttons form a matrix, so seven of the eight wires of the network cable are enough. Each key joins its column to
its row through a diode, **band towards the row**:

| | GP6 | GP7 | GP8 |
|---|---|---|---|
| **GP10** | DRS | BOX | LOOK |
| **GP11** | CAM | AUTO | VIEW |
| **GP12** | RESET | PAUSE | MUTE |
| **GP13** | HUD | left paddle (down) | right paddle (up) |

Leave enough slack between wheel and base for the full turn each way, and tie the cable to the cover.

## Firmware

No compiler needed.

1. Hold `BOOTSEL`, plug the Pico in, and copy [CircuitPython](https://circuitpython.org/board/raspberry_pi_pico/)
   (version 9 or later, `.uf2` file) onto the drive that appears.
2. Copy `boot.py`, `code.py` and `wheel_logic.py` from [`firmware/`](firmware) onto the `CIRCUITPY` drive.
3. Unplug and plug in again. The computer now sees a controller called **APEX GP Wheel**.

**Calibrate once.** Hold RESET + PAUSE for three seconds. The light blinks the number of the step; confirm each with BOX:

1. wheel straight, feet off the pedals;
2. wheel turned **right** against its stop;
3. throttle to the floor;
4. brake to the floor.

| Light | Meaning |
|---|---|
| steady | ready |
| slow blink | not calibrated yet |
| fast blink | the angle sensor does not answer: check its four wires |

In the game, *Controls → Set up or test a wheel* shows the steering and both pedals live. The same screen sets up any
other USB wheel.

## Not included

There is no force feedback: the elastic only brings the wheel back to the centre.
