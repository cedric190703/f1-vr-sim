// Steering wheels and other controllers the browser has no standard layout for.
//   profile = { wheel, steer, throttle, brake, buttons }, saved per controller (id of the gamepad)
//   steer: { axis, centre, left, right } · throttle / brake: { axis | button, rest, full } · buttons: { action: index }
// PadSetup is the guided calibration (no DOM, so it can be tested); openPadSetup() is its dialog.

// button numbers of a standard gamepad
export const STANDARD = { drs: 0, lookBack: 1, autopilot: 2, camera: 3, down: 4, up: 5, reset: 8, pause: 9, recenter: 10, box: 15 };
// the 3D-printed wheel (hardware/wheel) announces itself by name and needs no setup in the game
const APEX = { wheel: true, steer: { axis: 0, centre: 0, left: -1, right: 1 }, throttle: { axis: 1, rest: -1, full: 1 }, brake: { axis: 2, rest: -1, full: 1 }, buttons: { ...STANDARD, mute: 16, hud: 17 } };
export const builtInProfile = id => (/apex gp wheel/i.test(id) ? APEX : null);

const clamp01 = v => Math.min(1, Math.max(0, v));
const valueOf = b => (typeof b === 'object' ? b.value : b) || 0;
const raw = (gp, src) => (src.axis !== undefined ? gp.axes[src.axis] : gp.buttons[src.button] && valueOf(gp.buttons[src.button])) ?? 0;

// seen: Set kept per controller. Browsers report 0 for an axis until it first moves, which would be half throttle.
export function readPedal(gp, src, seen) {
  const v = raw(gp, src);
  if (src.axis !== undefined && !seen.has(src.axis)) { if (v === 0) return 0; seen.add(src.axis); }
  const t = clamp01((v - src.rest) / (src.full - src.rest));
  return t < 0.02 ? 0 : t;
}
export function readSteer(gp, src) {
  const d = raw(gp, src) - src.centre, l = src.left - src.centre, r = src.right - src.centre;
  return d === 0 ? 0 : Math.sign(d) === Math.sign(r) ? Math.min(1, d / r) : -Math.min(1, d / l);
}

export const ACTIONS = [['up', 'Shift up'], ['down', 'Shift down'], ['drs', 'DRS'], ['box', 'Box (pit stop)'], ['camera', 'Camera'], ['lookBack', 'Look back'], ['autopilot', 'Autopilot'], ['pause', 'Pause'], ['recenter', 'Recenter view (VR)'], ['reset', 'Reset car']];
export const STEPS = [
  { key: 'left', text: 'Turn the wheel fully left, then back to straight' },
  { key: 'right', text: 'Turn the wheel fully right, then back to straight' },
  { key: 'throttle', text: 'Press the throttle to the floor, then release it' },
  { key: 'brake', text: 'Press the brake to the floor, then release it' },
  ...ACTIONS.map(([action, name]) => ({ key: 'button', action, text: `Press the button for: ${name}`, optional: true })),
];

export class PadSetup {
  constructor() { this.profile = { wheel: true, buttons: {} }; this.i = 0; this.begin(); }
  get step() { return STEPS[this.i] || null; }
  begin() { this.track = null; this.wait = true; }
  next() { this.i++; this.begin(); }
  skip() { if (this.step?.optional) this.next(); }

  // call every frame with the state of the controller
  feed(gp, dt) {
    const st = this.step; if (!st) return;
    const btn = gp.buttons.map(valueOf);
    if (st.key === 'button') {
      const analog = [this.profile.throttle.button, this.profile.brake.button], k = btn.findIndex((v, i) => v > 0.5 && !analog.includes(i));
      if (this.wait) { if (k < 0) this.wait = false; return; }     // the previous button must be released first
      if (k >= 0) { this.profile.buttons[st.action] = k; this.next(); }
      return;
    }
    // a control moves away from where it was (base) and comes back: full = the value furthest from the base, rest = where it
    // settles. An axis still at exactly 0 may not have been reported yet: its base is the first value that comes in.
    const vals = [...gp.axes.map((v, axis) => ({ v, axis })), ...(st.key === 'throttle' || st.key === 'brake' ? btn.map((v, button) => ({ v, button })) : [])];
    if (!this.track || this.track.length !== vals.length) { this.track = vals.map(q => ({ ...q, base: q.axis !== undefined && q.v === 0 ? null : q.v, min: q.v, max: q.v, still: 0 })); return; }
    vals.forEach((q, i) => {
      const t = this.track[i];
      if (t.base === null && q.v !== 0) t.base = t.min = t.max = q.v;
      t.still = Math.abs(q.v - t.v) < 0.01 ? t.still + dt : 0;
      if (t.still === 0 || t.still === dt) t.v = q.v;
      t.min = Math.min(t.min, q.v); t.max = Math.max(t.max, q.v);
    });
    const P = this.profile;
    for (const t of [...this.track].sort((a, b) => (b.max - b.min) - (a.max - a.min))) {
      const range = t.max - t.min, full = t.max - t.base > t.base - t.min ? t.max : t.min;
      if (range < 0.3) return;                                                        // nothing moved far enough yet
      if (t.axis !== undefined && t.axis === P.steer?.axis && st.key !== 'right') continue; // the wheel turned a little meanwhile
      if (st.key === 'right' && t.axis !== P.steer.axis) continue;
      if (t.still < 0.35 || Math.abs(full - t.v) < 0.6 * range) return;               // still held
      if (st.key === 'left') P.steer = { axis: t.axis, centre: t.v, left: full, right: 2 * t.v - full };
      else if (st.key === 'right') {
        if (Math.sign(full - P.steer.centre) === Math.sign(P.steer.left - P.steer.centre)) { this.begin(); return; } // turned left again
        P.steer.right = full;
      } else P[st.key] = { ...(t.axis !== undefined ? { axis: t.axis } : { button: t.button }), rest: t.v, full };
      this.next();
      return;
    }
  }
}

// ---------- dialog ----------
export function openPadSetup(input, onClose = () => {}) {
  const root = document.createElement('div');
  root.id = 'padsetup'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', 'Steering wheel setup');
  root.innerHTML = `<div class="pcard"><h2>WHEEL SETUP</h2><div class="ps-name"></div><div class="ps-step" aria-live="polite"></div>
    <div class="ps-bars">${[['steer', 'Steering'], ['throttle', 'Throttle'], ['brake', 'Brake']].map(([k, n]) => `<span>${n}</span><div class="ps-bar ${k}"><i></i></div>`).join('')}</div>
    <div class="ps-btns"><button class="btn" data-a="start">Set up</button><button class="btn alt" data-a="skip">Skip</button><button class="btn alt" data-a="clear">Forget</button><button class="btn alt" data-a="close">Close</button></div></div>`;
  document.body.append(root);
  const $ = q => root.querySelector(q), btn = a => $(`[data-a=${a}]`);
  let setup = null, pad = null, done = '', last = performance.now(), raf = 0, idle = new Map();
  const close = () => { cancelAnimationFrame(raf); root.remove(); removeEventListener('keydown', onKey, true); onClose(); };
  const onKey = e => { if (e.code === 'Escape') { e.stopPropagation(); e.preventDefault(); close(); } };
  addEventListener('keydown', onKey, true);
  btn('close').onclick = close;
  btn('start').onclick = () => { if (pad) { setup = new PadSetup(); done = ''; } };
  btn('skip').onclick = () => setup?.skip();
  btn('clear').onclick = () => { input.saveProfile(pad.id, null); setup = null; done = 'Saved setup removed.'; };
  const bar = (k, v) => { const i = $(`.ps-bar.${k} i`); if (k === 'steer') { i.style.left = `${50 + Math.min(0, v) * 50}%`; i.style.width = `${Math.abs(v) * 50}%`; } else i.style.width = `${v * 100}%`; };
  const tick = () => {
    raf = requestAnimationFrame(tick);
    const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); last = now;
    const pads = [...navigator.getGamepads()].filter(g => g?.connected);
    if (!setup) for (const g of pads) { // the controller being used
      const sig = [...g.axes, ...g.buttons.map(valueOf)], old = idle.get(g.index);
      if (!pad || (old && sig.some((v, i) => Math.abs(v - old[i]) > 0.3))) pad = g;
      if (!old || pad === g) idle.set(g.index, sig);
    }
    pad = pads.find(g => pad && g.index === pad.index) || null;
    if (!pad) setup = null;
    const profile = pad && input.profileFor(pad.id);
    if (setup) {
      setup.feed({ axes: [...pad.axes], buttons: [...pad.buttons] }, dt);
      if (!setup.step) { input.saveProfile(pad.id, setup.profile); setup = null; done = 'Saved. Check the bars below, then close.'; }
    }
    $('.ps-name').textContent = pad ? pad.id : 'No controller found';
    $('.ps-step').textContent = !pad ? 'Plug in the wheel, then press one of its buttons so that the browser can see it.'
      : setup ? `${setup.i + 1}/${STEPS.length} · ${setup.step.text}`
        : done || (input.profiles[pad.id] ? 'Uses your saved setup.' : profile ? 'Recognised: ready to drive, no setup needed.' : pad.mapping === 'standard' ? 'Standard gamepad: works without setup.' : 'Not set up yet.');
    btn('start').disabled = !pad || !!setup; btn('skip').hidden = !setup?.step?.optional; btn('clear').hidden = !!setup || !pad || !input.profiles[pad.id];
    const s = setup ? setup.profile : profile, seen = pad ? input.seenAxes(pad) : null;
    bar('steer', pad && s?.steer ? readSteer(pad, s.steer) : 0);
    for (const k of ['throttle', 'brake']) bar(k, pad && s?.[k] ? readPedal(pad, s[k], seen) : 0);
  };
  tick(); btn('start').focus();
}
