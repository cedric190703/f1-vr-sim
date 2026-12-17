// Wheel setup and reading, with simulated controllers:  node tools/padtest.mjs
import assert from 'node:assert/strict';
import { PadSetup, STEPS, builtInProfile, readPedal, readSteer, ACTIONS } from '../src/padsetup.js';

const near = (a, b, e = 0.03) => assert.ok(Math.abs(a - b) < e, `${a} ≠ ${b}`);
// plays the whole setup on a wheel described by its wiring; returns the profile
function play({ axes, nButtons, steer, thr, brk, sign = 1, centre = 0, pedal }) {
  const gp = { axes: [...axes], buttons: Array.from({ length: nButtons }, () => ({ value: 0, pressed: false })) }, s = new PadSetup(), dt = 1 / 60;
  const hold = (t = 0.6) => { for (let k = 0; k < t / dt; k++) s.feed(gp, dt); };
  const move = (set, a, b) => { for (let k = 0; k <= 30; k++) { set(a + (b - a) * k / 30); s.feed(gp, dt); } };
  const st = v => { gp.axes[steer] = centre + sign * v; };
  const ped = i => v => { if (pedal.button) gp.buttons[i].value = v; else gp.axes[i] = pedal.rest + (pedal.full - pedal.rest) * v; };
  hold(0.2);
  for (const [dir] of [[-0.8], [0.8]]) { move(st, 0, dir); hold(1); move(st, dir, 0); hold(); }
  assert.equal(s.step.key, 'throttle');
  for (const p of [thr, brk]) { move(ped(p), 0, 1); hold(1); st(0.05); move(ped(p), 1, 0); st(0); hold(); }
  ACTIONS.forEach(([a], k) => {
    assert.equal(s.step.action, a); hold(0.1);
    if (a === 'reset') { s.skip(); return; }
    gp.buttons[k + 4].value = 1; hold(0.3); gp.buttons[k + 4].value = 0; hold(0.1);
  });
  assert.equal(s.step, null); assert.equal(s.i, STEPS.length);
  return { p: s.profile, gp, st, ped };
}
for (const cfg of [
  { axes: [0, 0, 0, 0], nButtons: 24, steer: 0, thr: 2, brk: 3, pedal: { rest: 1, full: -1 } },               // Logitech-like; pedals unknown (0) until they move
  { axes: [0.1, 0, 0, 0, 0, 0], nButtons: 24, steer: 0, thr: 1, brk: 5, sign: -1, centre: 0.1, pedal: { rest: -1, full: 1 } },
  { axes: [0, 0], nButtons: 24, steer: 0, thr: 0, brk: 1, pedal: { button: true } },                           // pedals as analogue buttons
]) {
  const { p, gp, st, ped } = play(cfg), seen = new Set();
  assert.equal(p.steer.axis, cfg.steer); assert.equal(p.buttons.up, 4); assert.equal(p.buttons.reset, undefined);
  for (const [v, want] of [[0, 0], [0.8, 1], [0.4, 0.5], [-0.4, -0.5], [-1, -1]]) { st(v); near(readSteer(gp, p.steer), want); }
  st(0);
  for (const [k, i] of [['throttle', cfg.thr], ['brake', cfg.brk]]) for (const v of [0, 0.5, 1]) { ped(i)(v); near(readPedal(gp, p[k], seen), cfg.pedal.button || v !== 0.5 ? v : 0.5); ped(i)(0); }
}
// the printed wheel: recognised by name, and a pedal that has not moved yet is released, not half pressed
const A = builtInProfile('APEX GP Wheel (Vendor: 2e8a Product: 000a)'); assert.ok(A); assert.equal(builtInProfile('Xbox 360 Controller'), null);
const seen = new Set(), gp = { axes: [0, 0, 0], buttons: [] };
assert.equal(readPedal(gp, A.throttle, seen), 0); gp.axes[1] = -1; assert.equal(readPedal(gp, A.throttle, seen), 0); gp.axes[1] = 0; near(readPedal(gp, A.throttle, seen), 0.5);
console.log('wheel setup: ok');
