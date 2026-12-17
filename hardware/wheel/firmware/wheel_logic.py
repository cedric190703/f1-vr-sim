# Everything that does not touch the hardware (tested on a computer by test_logic.py).
import math
import struct

LOCK = 91.7        # degrees each side = the steering lock of the car in the game
STEPS = 4096       # AS5600: steps per turn
DEAD = 0.03        # share of the pedal travel ignored at both ends
LINEARISE = 0.6    # the field between the two magnets follows a cosine: 0 = raw, 1 = fully corrected

# gamepad button sent by each key of the matrix, row by row (same numbers as the game's default layout)
DRS, LOOK, AUTO, CAM, DOWN, UP, RESET, PAUSE, VIEW, BOX, MUTE, HUD = 0, 1, 2, 3, 4, 5, 8, 9, 10, 15, 16, 17
KEYS = (DRS, BOX, LOOK,
        CAM, AUTO, VIEW,
        RESET, PAUSE, MUTE,
        HUD, DOWN, UP)


def clamp(v, lo, hi):
    return lo if v < lo else hi if v > hi else v


def steer(raw, centre, sign):
    """-1 (full left) .. 1 (full right) from the sensor angle; works across the sensor's zero."""
    d = (raw - centre + STEPS // 2) % STEPS - STEPS // 2
    return clamp(sign * d * 360 / STEPS / LOCK, -1, 1)


def pedal(raw, rest, full):
    """0 (released) .. 1 (floor); the sensor may count up or down."""
    if abs(full - rest) < 500:      # never calibrated or sensor missing: stay released
        return 0.0
    t = clamp((raw - rest) / (full - rest), 0, 1)
    t += LINEARISE * (math.acos(1 - 2 * t) / math.pi - t)
    return clamp((t - DEAD) / (1 - 2 * DEAD), 0, 1)


def report(buttons, st, thr, brk):
    """9 bytes: 24 buttons, then steering, throttle, brake; a released pedal is -32767."""
    bits = 0
    for b in buttons:
        bits |= 1 << b
    s16 = lambda v: int(clamp(v, -1, 1) * 32767)
    return struct.pack("<BBBhhh", bits & 255, bits >> 8 & 255, bits >> 16 & 255,
                       s16(st), s16(thr * 2 - 1), s16(brk * 2 - 1))


class Calibration:
    """Saved in the Pico's non-volatile memory."""
    FMT = "<4sHbHHHH"
    SIZE = struct.calcsize(FMT) + 1

    def __init__(self):
        self.centre, self.sign = 0, 1
        self.t_rest = self.t_full = self.b_rest = self.b_full = 0
        self.valid = False

    def dump(self):
        d = struct.pack(self.FMT, b"APX1", self.centre, self.sign, self.t_rest, self.t_full, self.b_rest, self.b_full)
        return d + bytes((sum(d) & 255,))

    def load(self, data):
        data = bytes(data[:self.SIZE])
        if data[:4] != b"APX1" or sum(data[:-1]) & 255 != data[-1]:
            return False
        _, self.centre, self.sign, self.t_rest, self.t_full, self.b_rest, self.b_full = struct.unpack(self.FMT, data[:-1])
        self.valid = True
        return True


class Wizard:
    """Calibration in four steps; the LED blinks the number of the step, BOX confirms it.
    1: wheel straight, feet off the pedals   2: wheel turned right against its stop
    3: throttle to the floor                 4: brake to the floor"""

    def __init__(self, cal):
        self.cal, self.step = cal, 1

    def confirm(self, angle, thr, brk):
        """True when finished."""
        c = self.cal
        if self.step == 1:
            c.centre, c.t_rest, c.b_rest = angle, thr, brk
        elif self.step == 2:
            d = (angle - c.centre + STEPS // 2) % STEPS - STEPS // 2
            if abs(d) < STEPS // 12:    # less than 30 degrees: not turned yet
                return False
            c.sign = 1 if d > 0 else -1
        elif self.step == 3:
            c.t_full = thr
        else:
            c.b_full = brk
            c.valid = True
        self.step += 1
        return self.step > 4
