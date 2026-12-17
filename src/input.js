// Input: keyboard, standard gamepads (Xbox / PlayStation), racing wheels (see padsetup.js), and WebXR controllers.
import { STANDARD, builtInProfile, readPedal, readSteer } from './padsetup.js';

export class Input {
  constructor() {
    this.keys = new Set();
    this.state = { steer: 0, throttle: 0, brake: 0, drs: false, lookBack: false };
    this.edges = new Set();
    this.prevButtons = new Map();
    this.source = 'keyboard';
    this.xrSession = null;
    this.gamepadName = '';
    this.profiles = {};      // saved wheel setups by gamepad id
    this.seen = new Map();   // gamepad index -> axes that have moved since it was plugged in
    this.settings = { steerLinearity: 1.6, deadzone: 0.06, wheelMode: false };
    addEventListener('keydown', e => {
      if (e.repeat) return;
      this.keys.add(e.code);
      this.source = 'keyboard';
      const map = { KeyE: 'up', ShiftRight: 'up', KeyQ: 'down', ControlRight: 'down', KeyC: 'camera', KeyR: 'reset', Escape: 'pause', KeyO: 'autopilot', KeyV: 'recenter', KeyM: 'mute', KeyH: 'hud', KeyP: 'box' };
      if (map[e.code]) this.edges.add(map[e.code]);
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
    });
    addEventListener('keyup', e => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    addEventListener('gamepadconnected', e => { this.seen.delete(e.gamepad.index); this.gamepadName = e.gamepad.id; this.onGamepad?.(e.gamepad.id); });
  }

  profileFor(id) { return this.profiles[id] || builtInProfile(id); }
  saveProfile(id, profile) { if (profile) this.profiles[id] = profile; else delete this.profiles[id]; this.onProfiles?.(this.profiles); }
  seenAxes(gp) { if (!this.seen.has(gp.index)) this.seen.set(gp.index, new Set()); return this.seen.get(gp.index); }

  consume(name) { const had = this.edges.has(name); this.edges.delete(name); return had; }

  edge(id, i, pressed) {
    const k = id + ':' + i;
    const was = this.prevButtons.get(k) || false;
    this.prevButtons.set(k, pressed);
    return pressed && !was;
  }

  update(dt, speed = 0) {
    const s = this.state;
    const k = this.keys;
    // ---- keyboard (smoothed digital inputs) ----
    const left = k.has('ArrowLeft') || k.has('KeyA');
    const right = k.has('ArrowRight') || k.has('KeyD');
    const up = k.has('ArrowUp') || k.has('KeyW');
    const down = k.has('ArrowDown') || k.has('KeyS');
    let kbSteerTarget = (right ? 1 : 0) - (left ? 1 : 0);
    const kbActive = left || right || up || down;
    if (this.source === 'keyboard') {
      const steerRate = (kbSteerTarget === 0 ? 4.5 : 2.4) * dt;
      if (Math.sign(kbSteerTarget) !== Math.sign(s.steer) && s.steer !== 0) s.steer += Math.sign(kbSteerTarget - s.steer) * Math.min(Math.abs(kbSteerTarget - s.steer), 6 * dt);
      else s.steer += Math.sign(kbSteerTarget - s.steer) * Math.min(Math.abs(kbSteerTarget - s.steer), steerRate);
      s.throttle += ((up ? 1 : 0) - s.throttle) * Math.min(1, dt * 10);
      s.brake += ((down ? 1 : 0) - s.brake) * Math.min(1, dt * 14);
      s.drs = k.has('Space');
      s.lookBack = k.has('KeyB');
    }

    // ---- gamepads ----
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const gp of pads) {
      if (!gp || !gp.connected) continue;
      const id = 'gp' + gp.index;
      const ax = gp.axes, bt = gp.buttons;
      const val = i => (bt[i] ? (typeof bt[i] === 'object' ? bt[i].value : bt[i]) : 0);
      const pressed = i => !!(bt[i] && (bt[i].pressed || bt[i].value > 0.5));
      const steerRaw = ax[0] || 0;
      const dz = this.settings.deadzone;
      const profile = this.profileFor(gp.id), map = profile ? profile.buttons : STANDARD;
      const isWheel = profile ? profile.wheel : /wheel|g29|g920|g923|t300|t150|fanatec|moza|thrustmaster|logitech g/i.test(gp.id);
      let st = Math.abs(steerRaw) < dz ? 0 : Math.sign(steerRaw) * (Math.abs(steerRaw) - dz) / (1 - dz);
      if (!isWheel) st = Math.sign(st) * Math.pow(Math.abs(st), this.settings.steerLinearity);
      let thr = val(7), brk = val(6);
      if (profile) {
        const seen = this.seenAxes(gp);
        st = readSteer(gp, profile.steer); thr = readPedal(gp, profile.throttle, seen); brk = readPedal(gp, profile.brake, seen);
      } else if (isWheel && gp.mapping !== 'standard') {
        // common wheel layout: pedals on axes 1/2 (range 1..-1)
        thr = ax[2] !== undefined ? (1 - ax[2]) / 2 : thr;
        brk = ax[3] !== undefined ? (1 - ax[3]) / 2 : brk;
      }
      const active = Math.abs(st) > 0.02 || thr > 0.02 || brk > 0.02 || bt.some(b => b.pressed);
      if (active && !kbActive) { this.source = 'gamepad'; this.gamepadName = gp.id; this.activePad = gp; }
      if (this.source === 'gamepad' && this.activePad && this.activePad.index === gp.index) {
        s.steer = st;
        s.throttle = thr;
        s.brake = brk;
        s.drs = pressed(map.drs);
        s.lookBack = pressed(map.lookBack);
        this.isWheel = isWheel;
      }
      for (const name of ['up', 'down', 'camera', 'reset', 'pause', 'autopilot', 'recenter', 'box', 'mute', 'hud']) {
        if (map[name] !== undefined && this.edge(id, map[name], pressed(map[name]))) this.edges.add(name);
      }
      if (!profile) { // D-pad up / down also change gear
        if (this.edge(id, 12, pressed(12))) this.edges.add('up');
        if (this.edge(id, 13, pressed(13))) this.edges.add('down');
      }
    }

    // ---- WebXR controllers (Quest etc.) ----
    if (this.xrSession) {
      let lt = 0, rt = 0, stx = 0, anyActive = false;
      for (const src of this.xrSession.inputSources) {
        const gp = src.gamepad; if (!gp) continue;
        const id = 'xr-' + src.handedness;
        const trig = gp.buttons[0] ? gp.buttons[0].value : 0;
        const stickX = gp.axes[2] || 0;
        if (src.handedness === 'right') { rt = trig; if (Math.abs(stickX) > Math.abs(stx)) stx = stickX; }
        if (src.handedness === 'left') { lt = trig; if (Math.abs(stickX) > Math.abs(stx)) stx = stickX; }
        if (trig > 0.05 || Math.abs(stickX) > 0.1) anyActive = true;
        const p = i => !!(gp.buttons[i] && gp.buttons[i].pressed);
        if (src.handedness === 'right') {
          if (this.edge(id, 4, p(4))) this.edges.add('up');       // A
          if (this.edge(id, 5, p(5))) this.edges.add('camera');   // B
          if (this.edge(id, 1, p(1))) this.edges.add('drsToggle'); // grip
          if (this.edge(id, 3, p(3))) this.edges.add('recenter'); // stick press
        } else {
          if (this.edge(id, 4, p(4))) this.edges.add('down');     // X
          if (this.edge(id, 5, p(5))) this.edges.add('pause');    // Y
          if (this.edge(id, 3, p(3))) this.edges.add('reset');
          if (this.edge(id, 1, p(1))) this.edges.add('autopilot');
          if (this.edge(id, 'up', (gp.axes[3] || 0) < -0.85)) this.edges.add('box'); // stick pushed up
        }
      }
      const wheel = this.settings.vrSteer === 'wheel' ? this.xrWheel : null; // set each frame from the hands' poses
      if (anyActive || (wheel !== null && wheel !== undefined && this.source !== 'gamepad')) this.source = 'xr';
      if (this.source === 'xr') {
        const dz = 0.08;
        let st = Math.abs(stx) < dz ? 0 : Math.sign(stx) * (Math.abs(stx) - dz) / (1 - dz);
        st = Math.sign(st) * Math.pow(Math.abs(st), 1.5);
        if (wheel !== null && wheel !== undefined && st === 0) {
          // two hands on an imaginary wheel: 1:1 with the in-car wheel, light smoothing for tracking jitter
          const w = Math.abs(wheel) < 0.015 ? 0 : wheel;
          this.wheelSm = (this.wheelSm ?? w) + (w - (this.wheelSm ?? w)) * Math.min(1, dt * 25);
          st = this.wheelSm;
        } else this.wheelSm = st;
        s.steer = st;
        s.throttle = rt; s.brake = lt;
      }
    }
    void speed;
    return s;
  }

  rumble(strong, weak, ms = 60) {
    const gp = this.activePad && navigator.getGamepads()[this.activePad.index];
    const act = gp && gp.vibrationActuator;
    if (act && act.playEffect) {
      act.playEffect('dual-rumble', { startDelay: 0, duration: ms, weakMagnitude: Math.min(1, weak), strongMagnitude: Math.min(1, strong) }).catch(() => {});
    }
    if (this.xrSession) {
      for (const src of this.xrSession.inputSources) {
        const h = src.gamepad && src.gamepad.hapticActuators && src.gamepad.hapticActuators[0];
        if (h && h.pulse) h.pulse(Math.min(1, Math.max(strong, weak)), ms);
      }
    }
  }
}
