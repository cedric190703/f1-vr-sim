# python3 hardware/wheel/firmware/test_logic.py   (on the computer, not on the Pico)
import struct
from wheel_logic import *

near = lambda a, b, e=0.01: abs(a - b) < e
deg = lambda d: round(d * STEPS / 360)
# steering: centre, locks, sign, and a centre right next to the sensor's zero
for c in (0, 5, 2000, 4090):
    for sign in (1, -1):
        for d, want in ((0, 0), (45.85, 0.5), (91.7, 1), (95, 1), (-91.7, -1), (-45.85, -0.5)):
            assert near(steer((c + sign * deg(d)) % STEPS, c, sign), want), (c, sign, d)
# pedals: both directions, monotonic, dead at the ends, released when not calibrated
for rest, full in ((20000, 45000), (45000, 20000)):
    v = [pedal(rest + (full - rest) * k / 100, rest, full) for k in range(-10, 111)]
    assert v[0] == v[10] == 0 and v[110] == v[-1] == 1 and near(v[60], 0.5) and all(b >= a for a, b in zip(v, v[1:]))
assert pedal(30000, 0, 0) == 0
# report: length announced in boot.py, buttons and axes where the game looks for them
r = report({DRS, BOX, HUD}, -1, 0, 1)
assert len(r) == 9 and r[:3] == bytes((1, 0x80, 2)) and struct.unpack("<hhh", r[3:]) == (-32767, -32767, 32767)
assert len(set(KEYS)) == 12 and max(KEYS) < 24
# calibration: full run with a sensor that counts the other way round, saved and read back
c = Calibration(); w = Wizard(c)
assert not c.load(bytes(64)) and not c.load(b"\xff" * 64)
assert not w.confirm(100, 20000, 50000)
assert not w.confirm(120, 20000, 50000) and w.step == 2          # wheel not turned: stays on the step
assert not w.confirm((100 - deg(95)) % STEPS, 20000, 50000)
assert not w.confirm(100, 42000, 50000) and w.confirm(100, 20000, 30000)
d = Calibration(); assert d.load(c.dump() + b"junk") and d.__dict__ == c.__dict__
assert near(steer((100 - deg(91.7)) % STEPS, d.centre, d.sign), 1) and pedal(30000, d.b_rest, d.b_full) == 1
bad = bytearray(c.dump()); bad[6] ^= 1; assert not Calibration().load(bad)
print("ok")
