# APEX GP wheel: Raspberry Pi Pico + CircuitPython 9 or later, no extra library.
# Copy boot.py, code.py and wheel_logic.py to the CIRCUITPY drive, then unplug and plug in again.
import time
import analogio
import board
import busio
import digitalio
import keypad
import microcontroller
import usb_hid
from wheel_logic import BOX, KEYS, PAUSE, RESET, Calibration, Wizard, pedal, report, steer

# ---------- wiring ----------
SDA, SCL = board.GP4, board.GP5                                   # AS5600
THROTTLE, BRAKE = board.GP26, board.GP27                          # Hall sensors of the pedals
ROWS = (board.GP10, board.GP11, board.GP12, board.GP13)           # matrix: 4 rows x 3 columns, one diode per key
COLS = (board.GP6, board.GP7, board.GP8)
AS5600 = 0x36
PERIOD = 0.004                                                    # 250 reports a second

led = digitalio.DigitalInOut(board.LED)
led.switch_to_output(False)
keys = keypad.KeyMatrix(ROWS, COLS, columns_to_anodes=True, interval=0.005)
thr_in, brk_in = analogio.AnalogIn(THROTTLE), analogio.AnalogIn(BRAKE)
pad = usb_hid.devices[0]
cal = Calibration()
cal.load(microcontroller.nvm[0:Calibration.SIZE])

bus = None
buf = bytearray(2)


def read_angle():
    """0..4095, or None when the sensor does not answer (the bus is opened again: a loose wire does not need a reboot)."""
    global bus
    try:
        if bus is None:
            bus = busio.I2C(SCL, SDA, frequency=400000)
            while not bus.try_lock():
                pass
        bus.writeto_then_readfrom(AS5600, b"\x0c", buf)
        return (buf[0] & 15) << 8 | buf[1]
    except (OSError, RuntimeError, ValueError):
        if bus is not None:
            bus.deinit()
            bus = None
        return None


held, event = set(), keypad.Event()
wizard, combo = None, None
thr, brk = thr_in.value, brk_in.value
angle, last_try = read_angle(), 0.0
next_t = time.monotonic()

while True:
    now = time.monotonic()
    confirmed = False
    while keys.events.get_into(event):
        k = KEYS[event.key_number]
        if event.pressed:
            held.add(k)
            confirmed = confirmed or k == BOX
        else:
            held.discard(k)
    # light smoothing of the pedals
    thr += (thr_in.value - thr) * 0.35
    brk += (brk_in.value - brk) * 0.35
    if angle is not None or now - last_try > 0.5:                 # missing sensor: try again twice a second
        angle, last_try = read_angle(), now

    # RESET + PAUSE held for 3 seconds starts the calibration
    if RESET in held and PAUSE in held:
        combo = combo or now
        if now - combo > 3 and wizard is None:
            wizard = Wizard(cal)
    else:
        combo = None
    if wizard and confirmed and angle is not None:
        if wizard.confirm(angle, int(thr), int(brk)):
            microcontroller.nvm[0:Calibration.SIZE] = cal.dump()
            wizard = None

    if wizard:                                                    # n short blinks, then a pause
        ph = now % 2.0
        led.value = ph < wizard.step * 0.3 and ph % 0.3 < 0.12
        data = report((), 0, 0, 0)                                # the game must not react meanwhile
    else:
        led.value = now % 0.3 < 0.15 if angle is None else now % 1.0 < 0.5 if not cal.valid else True
        st = steer(angle, cal.centre, cal.sign) if angle is not None and cal.valid else 0
        data = report(held, st, pedal(thr, cal.t_rest, cal.t_full), pedal(brk, cal.b_rest, cal.b_full))
    try:
        pad.send_report(data, 4)
    except OSError:                                               # computer asleep or not ready yet
        pass

    next_t = max(next_t + PERIOD, now)
    time.sleep(max(0, next_t - time.monotonic()))
