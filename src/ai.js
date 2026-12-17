// AI driver: follows the racing line using pure pursuit + speed profile, with simple racecraft.
import { CAR } from './physics.js';

const LEN = 5.2;    // m between two cars' centres when they touch nose to tail
const SIDE = 2.7;   // m kept between the centres of two cars side by side
const PASS = 3.2;   // m to the side when pulling out to overtake

export class AIDriver {
  constructor(car, track, skill = 1, seed = 1) {
    this.car = car; this.track = track;
    this.skill = skill;              // 0.9 .. 1.0 fraction of the limit
    this.offset = 0;                 // lateral deviation from racing line (overtakes)
    this.targetOffset = 0;
    this.bias = 0;                   // extra lateral shift asked by the player (assisted driving)
    this.spare = 1;                  // share of the grip not used by cornering
    this.side = 0;                   // side chosen for the current overtake (-1 left, 1 right)
    this.phase = seed * 1.7;
    this.time = 0;
    car.steerAssist = false; car.abs = true; car.tc = true; car.autoGear = true;
  }

  // start from where the car is now (grid slot, pit exit) instead of cutting across to the racing line
  rejoin() {
    const q = this.car.q, lim = this.track.half - 1.1;
    this.offset = this.targetOffset = Math.max(-lim, Math.min(lim, q.d)) - this.track.line[q.i];
    this.side = 0; this.stuck = 0;
  }

  update(dt, cars, racing) {
    const car = this.car, tr = this.track, q = car.q;
    this.time += dt;
    // on the grid: leave straight ahead, then blend into the racing line
    if (!racing) { car.throttle = 0; car.brake = 1; car.steer = 0; this.rejoin(); return; }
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
    // ---- racecraft: who is around? ----
    const lim = tr.half - 1.1;
    const lineHere = tr.line[q.i];
    const want = lineHere + this.offset + this.bias; // where this car is heading across the track
    let ahead = null, aheadGap = 1e9;   // the car in our way
    let minD = -lim, maxD = lim;        // room left by the cars alongside
    let follow = Infinity, squeezed = Infinity;
    for (const o of cars) {
      if (o === car) continue;
      let gap = o.q.s - s; if (gap < -tr.length / 2) gap += tr.length; if (gap > tr.length / 2) gap -= tr.length;
      if (gap > 110 || gap < -14 || Math.abs(o.q.d) > tr.half + 3) continue; // (cars in the pit lane don't count)
      const dd = o.q.d - q.d;
      // alongside, or about to be: leave it a car's width
      const reach = LEN + 0.5 + Math.min(6, Math.abs(u - o.u) * 0.4);
      if (gap < reach && gap > -reach && Math.abs(dd) > 1.4) {
        if (dd > 0) maxD = Math.min(maxD, o.q.d - SIDE); else minD = Math.max(minD, o.q.d + SIDE);
        if (gap > 0) squeezed = Math.min(squeezed, o.u);
      }
      if (gap <= 0) continue;
      // in front, in our lane or in the lane we are moving to: never closer than we can brake for
      const lost = o.u < 8 || Math.abs(o.v) > 5;    // spinning or stopped: give it more room
      const lane = Math.min(Math.abs(dd), Math.abs(o.q.d - want)) - (lost ? 1.4 : 0);
      if (lane < 2.3) {
        if (gap < aheadGap) { aheadGap = gap; ahead = o; }
        if (Math.abs(dd) < 2.3 || gap > LEN) {
          // margin: more when it brakes, and when our tyres are busy cornering (less grip left to brake)
          const free = gap - LEN - 0.8 - u * 0.035 + Math.min(0, o.ax) * 0.06;
          const ou = Math.max(0, o.u + Math.min(0, o.ax) * 0.2);
          follow = Math.min(follow, free > 0 ? ou + Math.sqrt(2 * (1 + 5 * this.spare) * free) : ou - 2);
        }
      }
    }
    // how bendy is the road ahead: overtaking moves start on straights and into braking zones, not mid-corner
    let kAhead = 0;
    for (let x = 0; x <= 20 + u * 0.9; x += 10) kAhead = Math.max(kAhead, tr.lineK[tr.idx(Math.round((s + x) / tr.ds))]);
    const open = Math.max(0, Math.min(1, 1 - (kAhead - 0.003) / 0.007));
    if (ahead && aheadGap < 12 + u * 0.35 && (ahead.u < u + 3 || aheadGap < 14) && open > 0.3) {
      // pull out to the side with more room; once chosen, stay on it
      const left = ahead.q.d + lim, right = lim - ahead.q.d;
      if (!this.side || (this.side < 0 ? left : right) < PASS) this.side = right > left ? 1 : -1;
      const goal = Math.max(-lim, Math.min(lim, ahead.q.d + this.side * PASS));
      this.targetOffset = (goal - lineHere) * open;
    } else {
      this.side = 0;
      // back to the racing line, quicker when a corner is coming
      this.targetOffset *= Math.exp(-dt * (0.35 + 1.4 * (1 - open)));
    }
    // heading for the pit lane: keep to the right through the last corner
    let pitting = false;
    if (this.wantPit && tr.pit) {
      const r = tr.relS(s);
      if (r > tr.pit.entry - 320 && r < tr.pit.entry + 10) { pitting = true; this.targetOffset = (tr.half - 1.6) - lineHere; }
    }
    this.offset += (this.targetOffset - this.offset) * Math.min(1, dt * (pitting ? 1.6 : 1.1));

    // ---- steering (pure pursuit) ----
    const look = 7 + u * 0.42;
    const si = tr.idx(Math.round((s + look) / tr.ds));
    let off = Math.max(-lim, Math.min(lim, tr.line[si] + this.offset + this.bias));
    const boxed = minD > maxD;                               // a car on each side and no room: hold position
    off = boxed ? q.d : Math.max(minD, Math.min(maxD, off)); // never turn in on a car alongside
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
    // the rear is stepping out: steer into the slide
    const beta = Math.atan2(car.v, Math.max(8, u));
    if (Math.abs(beta) > 0.05) delta += 0.9 * (beta - Math.sign(beta) * 0.05);
    car.steer = Math.max(-1, Math.min(1, -delta / CAR.maxSteer));

    // ---- speed control ----
    const ai = tr.idx(Math.round((s + 2 + u * 0.12) / tr.ds));
    const wobble = 1 + 0.01 * Math.sin(this.time * 0.37 + this.phase);
    const grip = Math.sqrt(car.gripScale || 1); // worn / cold tyres: corner a bit slower
    const pace = this.skill * wobble * grip;
    // off the racing line a corner is tighter: the speed for the path actually driven, not for the ideal one
    const shift = off - tr.line[si];
    const out = Math.max(Math.abs(shift), Math.abs(q.d - lineHere));
    const vAt = i => {
      const v = tr.lineSpeed[i];
      if (out < 0.8) return v;
      const d = Math.max(-lim, Math.min(lim, tr.line[i] + shift)), k = tr.k[i];
      const kd = Math.abs(k / Math.max(0.3, 1 - k * d)), w = Math.min(1, out / 3);
      return Math.min(v, tr.cornerSpeed(tr.lineK[i] + Math.max(0, kd - tr.lineK[i]) * w));
    };
    let target = Math.min(vAt(ai), tr.cornerSpeed(Math.abs(kappa)) * 1.04) * pace;
    if (Math.abs(shift) > 1.5) target *= 0.985;                      // off-line is dirtier
    target *= 1 - 0.014 * Math.min(4.5, Math.abs(this.bias));        // player-chosen line: corner with margin
    target = Math.min(target, follow);
    if (boxed) target = Math.min(target, squeezed - 2);
    if (car.offTrack) target = Math.min(target, 45);
    // a damaged car is driven with more margin (less downforce, bent suspension, flat tyre)
    const D = car.damage;
    if (D) target *= 1 - 0.1 * D.fw - 0.09 * D.rw - 0.07 * Math.max(...D.susp) - (D.punct.some(Boolean) ? 0.3 : 0);
    // look ahead for the tightest braking requirement
    const dec = (26 + 0.0042 * u * u) * grip * grip; // achievable decel (m/s2) grows with downforce
    for (let x = 10; x < 220; x += 10) {
      const vi = vAt(tr.idx(Math.round((s + x) / tr.ds))) * this.skill * grip;
      const allowed = Math.sqrt(vi * vi + 2 * dec * 0.85 * x);
      if (allowed < target) target = allowed;
    }
    const err = target - u;
    if (err > 1.0) { car.throttle = 1; car.brake = 0; }
    else if (err > -0.3) { car.throttle = Math.max(0, 0.15 + err * 0.5); car.brake = 0; }
    else { car.throttle = 0; car.brake = Math.min(1, -err * 0.45); }
    // friction circle: the grip used for cornering is not available for braking or accelerating
    const aMax = 0.95 * CAR.mu * (car.gripScale || 1) * (9.81 + 0.6125 * CAR.clA * u * u / CAR.mass);
    const use = Math.min(0.98, Math.max(Math.abs(car.ay), u * u * Math.abs(kappa)) / aMax);
    const spare = this.spare = Math.sqrt(1 - use * use);
    if (car.brake > 0) car.brake = Math.min(car.brake, Math.max(0.12, 0.95 * spare * aMax * CAR.mass / CAR.maxBrake));
    // traction care when sliding
    const slip = Math.abs(car.v) / Math.max(5, u);
    if (slip > 0.08) { car.throttle *= slip > 0.14 ? 0 : 0.5; if (slip > 0.14) car.brake *= 0.4; }
    // DRS on long straights
    car.drsOpen = racing && car.drsAvailable && tr.lineK[q.i] < 0.002 && u > 55 && car.throttle > 0.95;
  }
}
