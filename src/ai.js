// AI driver: follows the racing line using pure pursuit + speed profile, with simple racecraft.
import { CAR } from './physics.js';

export class AIDriver {
  constructor(car, track, skill = 1, seed = 1) {
    this.car = car; this.track = track;
    this.skill = skill;              // 0.9 .. 1.0 fraction of the limit
    this.offset = 0;                 // lateral deviation from racing line (overtakes)
    this.targetOffset = 0;
    this.bias = 0;                   // extra lateral shift asked by the player (assisted driving)
    this.phase = seed * 1.7;
    this.time = 0;
    car.steerAssist = false; car.abs = true; car.tc = true; car.autoGear = true;
  }

  update(dt, cars, racing) {
    const car = this.car, tr = this.track, q = car.q;
    this.time += dt;
    if (!racing) { car.throttle = 0; car.brake = 1; car.steer = 0; return; }
    // recovery: stuck, or facing the wrong way for too long -> marshals put us back on track
    const tHead = Math.atan2(q.tx, q.tz);
    let dh = tHead - car.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh));
    if ((car.u < 4 && Math.abs(dh) > 1.6) || car.u < 1.5 || (car.offTrack && car.u < 8)) this.stuck = (this.stuck || 0) + dt; else this.stuck = 0;
    if (this.stuck > 3.5) {
      const clear = cars.every(o => o === car || Math.hypot(o.x - car.x, o.z - car.z) > 25);
      if (clear) { car.place(q.s, tr.line[q.i]); car.gear = 1; this.stuck = 0; this.offset = this.targetOffset = 0; return; }
    }
    const u = Math.max(car.u, 0);
    const s = q.s;
    // ---- racecraft: look for a car ahead ----
    let ahead = null, aheadGap = 1e9;
    for (const o of cars) {
      if (o === car) continue;
      let gap = o.q.s - s; if (gap < -tr.length / 2) gap += tr.length; if (gap > tr.length / 2) gap -= tr.length;
      if (gap > 0 && gap < 40 && Math.abs(o.q.d - q.d) < 3.2 && gap < aheadGap) { aheadGap = gap; ahead = o; }
    }
    if (ahead && ahead.u < u + 3 && aheadGap < 28) {
      // pull out to the side with more room
      const lineHere = tr.line[q.i];
      const side = (ahead.q.d - lineHere) > 0 ? -1 : 1;
      this.targetOffset = side * 3.6;
    } else if (!ahead || aheadGap > 40) {
      this.targetOffset *= 0.995;
    }
    // heading for the pit lane: keep to the right through the last corner
    let pitting = false;
    if (this.wantPit && tr.pit) {
      const r = tr.relS(s);
      if (r > tr.pit.entry - 320 && r < tr.pit.entry + 10) { pitting = true; this.targetOffset = (tr.half - 1.6) - tr.line[q.i]; }
    }
    this.offset += (this.targetOffset - this.offset) * Math.min(1, dt * (pitting ? 1.6 : 0.8));

    // ---- steering (pure pursuit) ----
    const look = 7 + u * 0.42;
    const si = tr.idx(Math.round((s + look) / tr.ds));
    const lim = tr.half - 1.1;
    const off = Math.max(-lim, Math.min(lim, tr.line[si] + this.offset + this.bias));
    const tx = tr.px[si] + tr.nx(si) * off, tz = tr.pz[si] + tr.nz(si) * off;
    const dx = tx - car.x, dz = tz - car.z;
    const sh = Math.sin(car.heading), ch = Math.cos(car.heading);
    const fwd = dx * sh + dz * ch;
    const left = dx * ch - dz * sh;
    const dist2 = Math.max(1, fwd * fwd + left * left);
    const kappa = 2 * left / dist2;
    let delta = Math.atan(kappa * CAR.wheelbase);
    // yaw damping against slides
    delta -= (car.r - u * kappa) * 0.02;
    car.steer = Math.max(-1, Math.min(1, -delta / CAR.maxSteer));

    // ---- speed control ----
    const ai = tr.idx(Math.round((s + 2 + u * 0.12) / tr.ds));
    const wobble = 1 + 0.01 * Math.sin(this.time * 0.37 + this.phase);
    const grip = Math.sqrt(car.gripScale || 1); // worn / cold tyres: corner a bit slower
    let target = tr.lineSpeed[ai] * this.skill * wobble * grip;
    if (Math.abs(this.offset + this.bias) > 1.5) target *= 0.985; // off-line is slower
    target *= 1 - 0.014 * Math.min(4.5, Math.abs(this.bias));        // player-chosen line: corner with margin
    if (ahead && aheadGap < 12 && Math.abs(this.offset - this.targetOffset) > 0.8) target = Math.min(target, ahead.u - 0.5);
    if (car.offTrack) target = Math.min(target, 45);
    // a damaged car is driven with more margin (less downforce, bent suspension, flat tyre)
    const D = car.damage;
    if (D) target *= 1 - 0.1 * D.fw - 0.09 * D.rw - 0.07 * Math.max(...D.susp) - (D.punct.some(Boolean) ? 0.3 : 0);
    // look ahead for the tightest braking requirement
    const dec = (26 + 0.0042 * u * u) * grip * grip; // achievable decel (m/s2) grows with downforce
    for (let x = 10; x < 220; x += 10) {
      const vi = tr.lineSpeed[tr.idx(Math.round((s + x) / tr.ds))] * this.skill * grip;
      const allowed = Math.sqrt(vi * vi + 2 * dec * 0.85 * x);
      if (allowed < target) target = allowed;
    }
    const err = target - u;
    if (err > 1.0) { car.throttle = 1; car.brake = 0; }
    else if (err > -0.3) { car.throttle = Math.max(0, 0.15 + err * 0.5); car.brake = 0; }
    else { car.throttle = 0; car.brake = Math.min(1, -err * 0.45); }
    // traction care when sliding
    const slip = Math.abs(car.v) / Math.max(5, u);
    if (slip > 0.08) car.throttle *= 0.5;
    // DRS on long straights
    car.drsOpen = racing && car.drsAvailable && tr.lineK[q.i] < 0.002 && u > 55 && car.throttle > 0.95;
  }
}
