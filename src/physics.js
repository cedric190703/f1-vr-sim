// Vehicle dynamics for an open-wheel race car.
// Local frame (ISO): x forward, y LEFT, yaw rate r positive = turning left.
// World: heading psi, forward = (sin psi, cos psi) in (x, z).
import { SURF } from './trackLayout.js';

const G = 9.81, RHO = 1.225;

export const CAR = {
  mass: 800,              // kg incl. driver
  izz: 1100,              // yaw inertia
  wheelbase: 3.6,
  cgFront: 0.45,          // static weight on front axle
  cgHeight: 0.30,
  trackF: 1.6, trackR: 1.55,
  wheelR: 0.36,
  clA: 4.6,               // lift coeff * area (downforce)
  cdA: 1.30,
  aeroFront: 0.41,        // aero balance
  mu: 1.95,               // peak friction (slicks, warm)
  loadSens: 0.075,
  fz0: 2000,
  power: 680000,          // effective wheel power (W) for AI planning
  maxBrake: 40000,        // N total
  brakeBias: 0.58,
  gears: [0, 16.3, 13.4, 11.2, 9.4, 7.9, 6.6, 5.6, 4.72],
  idleRpm: 4000, maxRpm: 12500, shiftUpRpm: 11900,
  maxSteer: 0.36,         // rad at the wheel
};
CAR.a = CAR.wheelbase * (1 - CAR.cgFront); // CG -> front axle
CAR.b = CAR.wheelbase * CAR.cgFront;       // CG -> rear axle

export function engineTorque(rpm) {
  const t = 1 - ((rpm - 10500) / 9000) ** 2;
  return 640 * Math.max(0.25, t);
}

const SURFACE = {
  [SURF.ASPHALT]: { mu: 1.0, roll: 0.012, rollV: 0 },
  [SURF.KERB]: { mu: 0.9, roll: 0.02, rollV: 0 },
  [SURF.RUNOFF]: { mu: 0.92, roll: 0.015, rollV: 0 },
  [SURF.GRASS]: { mu: 0.5, roll: 0.03, rollV: 0.002 },
  [SURF.GRAVEL]: { mu: 0.45, roll: 0.05, rollV: 0.014 },
};

// Damage (only when the race has damage on): front/rear wing 0..1 (1 = lost), suspension per wheel 0..1,
// punctures, engine 0..1. `events` is read and emptied by the race (messages, debris, visuals).
export function newDamage() { return { fw: 0, rw: 0, susp: [0, 0, 0, 0], punct: [false, false, false, false], engine: 0, events: [] }; }

// Pacejka "magic formula"
function mf(alpha, B, C, E) {
  const x = B * alpha;
  return Math.sin(C * Math.atan(x - E * (x - Math.atan(x))));
}

export class CarPhysics {
  constructor(track, opts = {}) {
    this.track = track;
    this.x = 0; this.z = 0; this.y = 0;
    this.heading = 0;
    this.u = 0; this.v = 0; this.r = 0; // local velocities
    this.throttle = 0; this.brake = 0; this.steer = 0; // inputs (steer: + = right)
    this.steerAngle = 0;    // actual front wheel angle (rad, + = left, ISO)
    this.gear = 1; this.rpm = CAR.idleRpm;
    this.autoGear = opts.autoGear ?? true;
    this.abs = opts.abs ?? true; this.tc = opts.tc ?? true;
    this.steerAssist = opts.steerAssist ?? true;
    this.drsOpen = false; this.drsAvailable = true;
    this.shiftTimer = 0;
    this.ax = 0; this.ay = 0; // smoothed local accel (m/s2)
    this.wheelRot = 0;
    this.wheels = [0, 1, 2, 3].map(() => ({ slide: 0, sat: 0, fz: 0, surface: 0 }));
    this.q = {}; this.hint = -1;
    this.impact = 0; this.onKerb = 0; this.offTrack = false;
    this.draft = 0; this.dirty = 0;
    this.revFlare = 0;
    this.reverseTimer = 0;
    this.gripScale = opts.gripScale ?? 1;
    this.powerScale = opts.powerScale ?? 1;
    this.damage = opts.damage ? newDamage() : null;
  }

  // world direction -> car frame (forward, left)
  localDir(nx, nz) {
    const s = Math.sin(this.heading), c = Math.cos(this.heading);
    return [nx * s + nz * c, nx * c - nz * s];
  }

  // a contact: (nF, nL) points from the car towards what it hit, imp = closing speed (m/s)
  hit(nF, nL, imp, kind) {
    const D = this.damage; if (!D) return;
    const sev = Math.max(0, (imp - (kind === 'car' ? 2.5 : 4)) / (kind === 'car' ? 9 : 18));
    if (sev <= 0) return;
    const add = (k, v) => { const b = D[k]; D[k] = Math.min(1, D[k] + v); if (D[k] > b + 0.02) D.events.push({ part: k, from: b, to: D[k], imp }); };
    const side = nL > 0 ? 0 : 1; // 0 = left wheels (FL, RL), 1 = right
    const susp = (w, v) => { D.susp[w] = Math.min(1, D.susp[w] + v); D.events.push({ part: 'susp', imp }); };
    const punct = (w, p) => { if (!D.punct[w] && Math.random() < p) { D.punct[w] = true; D.events.push({ part: 'punct', wheel: w, imp }); } };
    const pc = (kind === 'car' ? 0.3 : 0.15) + sev * 0.4;
    if (nF > 0.65) add('fw', sev * 1.25);                                   // nose first
    else if (nF > 0.2) { add('fw', sev * 0.8); susp(side, sev * 0.7); punct(side, pc * 0.8); } // front corner
    else if (nF >= -0.2) { susp(side, sev * 0.6); susp(2 + side, sev * 0.5); punct(side, pc * 0.6); punct(2 + side, pc * 0.6); } // side
    else if (nF >= -0.65) { add('rw', sev * 0.5); susp(2 + side, sev * 0.7); punct(2 + side, pc * 0.8); } // rear corner
    else { add('rw', sev * 0.95); susp(2, sev * 0.2); susp(3, sev * 0.2); } // hit from behind
    if (imp > 22) add('engine', (imp - 22) / 30);
  }

  get speed() { return Math.hypot(this.u, this.v); }
  get kmh() { return this.u * 3.6; }

  place(s, d) {
    const p = this.track.pointAt(s, d);
    this.x = p.x; this.z = p.z; this.y = p.y;
    this.heading = this.track.headingAt(s);
    this.u = this.v = this.r = 0;
    this.hint = -1;
    this.track.query(this.x, this.z, -1, this.q); this.hint = this.q.i;
    this.gear = 1; this.rpm = CAR.idleRpm;
  }

  shift(dir) {
    if (this.shiftTimer > 0) return;
    const ng = Math.max(-1, Math.min(8, this.gear + dir));
    if (ng === this.gear) return;
    if (ng <= 0 && this.u > 2) return;
    this.gear = ng === 0 ? (dir < 0 ? -1 : 1) : ng;
    this.shiftTimer = 0.05;
    this.justShifted = dir;
  }

  step(dt) {
    const c = CAR, tr = this.track, q = this.q;
    tr.query(this.x, this.z, this.hint, q); this.hint = q.i;
    const sp = this.speed;
    const sinH = Math.sin(this.heading), cosH = Math.cos(this.heading);

    // ----- steering -----
    let target = -this.steer * c.maxSteer; // ISO: + left
    if (this.steerAssist) target /= (1 + Math.max(0, this.u - 8) / 22);
    const rate = (this.steerAssist ? 2.2 : 8) * dt;
    this.steerAngle += Math.max(-rate, Math.min(rate, target - this.steerAngle));
    const D = this.damage;
    // bent front suspension / flat front tyre: the car pulls to that side
    const delta = this.steerAngle + (D ? 0.02 * (D.susp[0] - D.susp[1]) + 0.012 * ((D.punct[0] ? 1 : 0) - (D.punct[1] ? 1 : 0)) : 0);

    // ----- gearbox -----
    if (this.shiftTimer > 0) this.shiftTimer -= dt;
    const ratio = this.gear > 0 ? c.gears[this.gear] : this.gear < 0 ? -14 : 0;
    const wheelRpm = Math.abs(this.u) / c.wheelR * 60 / (2 * Math.PI);
    let rpm = wheelRpm * Math.abs(ratio);
    // clutch slip at launch
    const launchRpm = c.idleRpm + this.throttle * 5500;
    if (rpm < launchRpm && this.gear !== 0 && Math.abs(this.u) < 20) rpm = rpm + (launchRpm - rpm) * Math.min(1, 1 - Math.abs(this.u) / 20);
    rpm = Math.max(c.idleRpm, rpm) + this.revFlare;
    this.rpm += (Math.min(c.maxRpm + 200, rpm) - this.rpm) * Math.min(1, dt * 25);
    if (this.autoGear && this.shiftTimer <= 0) {
      if (this.gear > 0 && this.gear < 8 && this.rpm > c.shiftUpRpm) this.shift(1);
      else if (this.gear > 1) {
        const lower = wheelRpm * c.gears[this.gear - 1];
        if (lower < 10800 && this.rpm < 8600) this.shift(-1);
      }
      // reverse handling (auto): hold brake at standstill
      if (Math.abs(this.u) < 0.5 && this.brake > 0.5 && this.throttle < 0.05) {
        this.reverseTimer += dt;
        if (this.reverseTimer > 0.7 && this.gear !== -1) { this.gear = -1; }
      } else this.reverseTimer = 0;
      if (this.gear === -1 && this.throttle > 0.1 && this.u > -0.5) this.gear = 1;
    }

    // engine force at the wheels
    let throttle = this.throttle, brake = this.brake;
    if (this.gear === -1 && this.autoGear) { throttle = this.brake; brake = this.throttle; }
    let driveF = 0;
    if (this.shiftTimer <= 0 && ratio !== 0) {
      const limiter = this.rpm > c.maxRpm ? 0 : 1;
      const T = engineTorque(this.rpm) * throttle * limiter * this.powerScale * (D ? 1 - 0.35 * D.engine : 1);
      const engBrake = (1 - throttle) * (35 + this.rpm * 0.0045);
      driveF = (T - engBrake * (Math.abs(this.u) > 1 ? 1 : 0)) * ratio * 0.92 / c.wheelR;
    }

    // ----- aero -----
    const drs = this.drsOpen ? 1 : 0;
    const dirty = this.dirty, draft = this.draft;
    const clA = c.clA * (1 - 0.18 * dirty) * (1 - 0.1 * drs);
    const cdA = c.cdA * (1 - 0.32 * draft) * (1 - 0.15 * drs) * (D ? 1 + 0.05 * D.fw - 0.12 * D.rw : 1);
    const down = 0.5 * RHO * clA * this.u * this.u;
    const dragF = 0.5 * RHO * cdA * this.u * Math.abs(this.u);
    const aeroF = c.aeroFront - 0.04 * drs;

    // ----- loads (weight transfer from smoothed accelerations) -----
    const W = c.mass * G;
    const L = c.wheelbase;
    const longT = c.mass * this.ax * c.cgHeight / L;
    // a broken front wing loses front downforce (understeer), a broken rear wing the rear (oversteer)
    const fzF = W * c.cgFront + down * aeroF * (D ? 1 - 0.55 * D.fw : 1) - longT;
    const fzR = W * (1 - c.cgFront) + down * (1 - aeroF) * (D ? 1 - 0.6 * D.rw : 1) + longT;
    const latF = c.mass * this.ay * c.cgHeight / c.trackF * 0.5;
    const latR = c.mass * this.ay * c.cgHeight / c.trackR * 0.5;
    // ay>0 => accel to the left => load shifts to right wheels
    const loads = [
      Math.max(50, fzF / 2 - latF), // FL
      Math.max(50, fzF / 2 + latF), // FR
      Math.max(50, fzR / 2 - latR), // RL
      Math.max(50, fzR / 2 + latR), // RR
    ];
    const pos = [[c.a, c.trackF / 2], [c.a, -c.trackF / 2], [-c.b, c.trackR / 2], [-c.b, -c.trackR / 2]];

    // per-wheel surface (approximate by lateral offset of each side)
    const wheelSurfMu = [], wheelRoll = [];
    const leftRight = [1, -1, 1, -1];
    for (let i = 0; i < 4; i++) {
      const dOff = q.d - leftRight[i] * (i < 2 ? c.trackF : c.trackR) / 2; // + right on track frame; car heading ~ track
      const ad = Math.abs(dOff), side = dOff < 0 ? 0 : 1;
      let surf;
      if (ad <= tr.half) surf = SURF.ASPHALT;
      else if (ad <= tr.half + 1.6 && tr.kerb[side][q.i]) surf = SURF.KERB;
      else if (ad <= tr.half + 2.2) surf = SURF.RUNOFF;
      else surf = tr.runoff[side][q.i];
      this.wheels[i].surface = surf;
      wheelSurfMu[i] = SURFACE[surf].mu; wheelRoll[i] = SURFACE[surf].roll + SURFACE[surf].rollV * sp;
      if (D) { wheelSurfMu[i] *= (1 - 0.3 * D.susp[i]) * (D.punct[i] ? 0.4 : 1); if (D.punct[i]) wheelRoll[i] += 0.035; }
    }

    // brake & drive demand distribution
    let brakeF = brake * c.maxBrake;
    const bF = brakeF * c.brakeBias / 2, bR = brakeF * (1 - c.brakeBias) / 2;
    const dirU = Math.sign(this.u) || 1;

    let Fx = 0, Fy = 0, Mz = 0;
    let rearCap = 0;
    for (let i = 2; i < 4; i++) rearCap += this.muAt(loads[i]) * loads[i] * wheelSurfMu[i] * this.gripScale;
    let driveDemand = driveF;
    if (this.tc) {
      // traction control: leave room on the friction ellipse for the rear cornering force
      const latUse = Math.min(rearCap * 0.98, this.rearFy || 0);
      const avail = Math.sqrt(Math.max(0, rearCap * rearCap - latUse * latUse)) * 0.9;
      if (driveDemand > avail) driveDemand = avail;
    }
    let rearFy = 0;
    let spinExcess = 0;

    for (let i = 0; i < 4; i++) {
      const [px, py] = pos[i];
      const fz = loads[i];
      const mu = this.muAt(fz) * wheelSurfMu[i] * this.gripScale;
      const cap = mu * fz;
      // contact patch velocity (local)
      const cvx = this.u - this.r * py;
      const cvy = this.v + this.r * px;
      const d = i < 2 ? delta : 0;
      const cd = Math.cos(d), sd = Math.sin(d);
      const vl = cvx * cd + cvy * sd;
      const vt = -cvx * sd + cvy * cd;
      const alpha = Math.atan2(vt, Math.max(Math.abs(vl), 3));
      const B = i < 2 ? 14 : 17.5;
      let fy = -cap * mf(alpha, B, 1.45, -0.2);
      // longitudinal demand
      let fx = 0;
      const brk = (i < 2 ? bF : bR);
      if (Math.abs(vl) > 0.3) fx -= Math.sign(vl) * brk;
      else fx -= vl * 2000 * (brk > 0 ? 1 : 0);
      if (i >= 2) fx += driveDemand / 2;
      fx -= Math.sign(vl) * wheelRoll[i] * fz;
      // friction circle
      let slide = 0;
      if (brk > 0 && this.abs) {
        // ABS keeps the tyre near peak slip and preserves some cornering force
        const absCap = cap * 0.92;
        if (Math.abs(fx) > absCap) fx = Math.sign(fx) * absCap;
      }
      if (Math.abs(fx) > cap) {
        // locked / spinning wheel: sliding friction, little lateral force
        slide = Math.min(1, (Math.abs(fx) - cap) / cap + 0.4);
        if (i >= 2 && driveDemand > 0) spinExcess += (Math.abs(fx) - cap) / cap;
        fx = Math.sign(fx) * cap * 0.85;
        fy *= 0.3;
      } else {
        // combined slip: scale both onto the friction ellipse
        const mag = Math.hypot(fx, fy);
        if (mag > cap) { const k = cap / mag; fx *= k; fy *= k; }
      }
      const sat = Math.min(1.5, Math.abs(alpha) / 0.11);
      this.wheels[i].slide = Math.max(slide, sat > 1 ? (sat - 1) * 1.6 : 0) * Math.min(1, sp / 8);
      this.wheels[i].sat = sat;
      this.wheels[i].fz = fz;
      // back to body frame
      if (i >= 2) rearFy += Math.abs(fy);
      const bx = fx * cd - fy * sd;
      const by = fx * sd + fy * cd;
      Fx += bx; Fy += by;
      Mz += px * by - py * bx;
    }
    this.rearFy = rearFy;
    this.revFlare += ((spinExcess > 0 ? Math.min(2500, spinExcess * 1800) : 0) - this.revFlare) * Math.min(1, dt * 10);

    // aero drag + gradient
    Fx -= dragF;
    const slopeAlong = q.slope * (sinH * q.tx + cosH * q.tz);
    Fx -= W * slopeAlong;

    // integrate (body frame)
    const m = c.mass;
    const axb = Fx / m, ayb = Fy / m;
    this.u += (axb + this.r * this.v) * dt;
    this.v += (ayb - this.r * this.u) * dt;
    this.r += (Mz / c.izz) * dt;
    // low-speed stabilisation
    if (sp < 3) {
      const k = 1 - Math.min(1, dt * (3 - sp) * 2);
      this.v *= k; this.r *= k;
      if (throttle < 0.02 && sp < 0.4) { this.u *= 0.9; if (sp < 0.05) this.u = 0; }
    }
    // smoothed accelerations (suspension response)
    const kf = Math.min(1, dt * 9);
    this.ax += (axb - this.ax) * kf;
    this.ay += (ayb - this.ay) * kf;

    // world integration
    const vx = this.u * sinH + this.v * cosH;
    const vz = this.u * cosH - this.v * sinH;
    this.x += vx * dt; this.z += vz * dt;
    this.heading += this.r * dt;
    this.wheelRot += this.u / c.wheelR * dt;

    // ground & walls
    tr.query(this.x, this.z, this.hint, q); this.hint = q.i;
    this.y = q.y + q.bump;
    this.onKerb = q.surface === SURF.KERB ? 1 : 0;
    this.offTrack = Math.abs(q.d) > tr.half + 1.6;
    this.collideWalls(q);
    this.slope = q.slope;
  }

  muAt(fz) { return CAR.mu * (1 - CAR.loadSens * (fz / CAR.fz0 - 1)); }

  collideWalls(q) {
    const limit = q.wall - 1.05;
    const ad = Math.abs(q.d);
    if (ad <= limit) return;
    const sgn = Math.sign(q.d);
    const nx = -q.tz * sgn, nz = q.tx * sgn; // outward normal (world)
    const pen = ad - limit;
    this.x -= nx * pen; this.z -= nz * pen;
    // world velocity
    const sinH = Math.sin(this.heading), cosH = Math.cos(this.heading);
    let vx = this.u * sinH + this.v * cosH;
    let vz = this.u * cosH - this.v * sinH;
    const vn = vx * nx + vz * nz;
    if (vn > 0) {
      const tx = vx - vn * nx, tz = vz - vn * nz;
      const imp = vn;
      const fr = Math.max(0, 1 - 0.25 * imp / Math.max(1, Math.hypot(tx, tz)));
      vx = tx * fr - nx * vn * 0.25;
      vz = tz * fr - nz * vn * 0.25;
      this.impact = Math.max(this.impact, imp);
      if (this.damage) { const [f, l] = this.localDir(nx, nz); this.hit(f, l, imp, 'wall'); }
      // scrub yaw towards wall tangent
      this.r *= 0.6;
      const tHead = Math.atan2(q.tx, q.tz);
      let dh = tHead - this.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh));
      if (Math.abs(dh) > Math.PI / 2) dh = Math.atan2(Math.sin(dh + Math.PI), Math.cos(dh + Math.PI));
      this.heading += dh * Math.min(0.5, imp * 0.03);
      const s2 = Math.sin(this.heading), c2 = Math.cos(this.heading);
      this.u = vx * s2 + vz * c2;
      this.v = vx * c2 - vz * s2;
    }
  }

  // world velocity helpers
  get vx() { return this.u * Math.sin(this.heading) + this.v * Math.cos(this.heading); }
  get vz() { return this.u * Math.cos(this.heading) - this.v * Math.sin(this.heading); }
  setWorldVel(vx, vz) {
    const s = Math.sin(this.heading), c = Math.cos(this.heading);
    this.u = vx * s + vz * c; this.v = vx * c - vz * s;
  }
}

// car-to-car collisions (2 circles per car)
export function collideCars(cars) {
  const R = 1.0, off = 1.5;
  for (let a = 0; a < cars.length; a++) for (let b = a + 1; b < cars.length; b++) {
    const A = cars[a], B = cars[b];
    const dx0 = B.x - A.x, dz0 = B.z - A.z;
    if (dx0 * dx0 + dz0 * dz0 > 64) continue;
    const ca = [[A.x + Math.sin(A.heading) * off, A.z + Math.cos(A.heading) * off], [A.x - Math.sin(A.heading) * off, A.z - Math.cos(A.heading) * off]];
    const cb = [[B.x + Math.sin(B.heading) * off, B.z + Math.cos(B.heading) * off], [B.x - Math.sin(B.heading) * off, B.z - Math.cos(B.heading) * off]];
    for (const p of ca) for (const q of cb) {
      const dx = q[0] - p[0], dz = q[1] - p[1];
      const d2 = dx * dx + dz * dz;
      if (d2 >= (2 * R) ** 2 || d2 < 1e-6) continue;
      const d = Math.sqrt(d2), nx = dx / d, nz = dz / d, pen = 2 * R - d;
      A.x -= nx * pen / 2; A.z -= nz * pen / 2; B.x += nx * pen / 2; B.z += nz * pen / 2;
      let avx = A.vx, avz = A.vz, bvx = B.vx, bvz = B.vz;
      const rel = (bvx - avx) * nx + (bvz - avz) * nz;
      if (rel < 0) {
        const j = -(1 + 0.3) * rel / 2;
        avx -= j * nx; avz -= j * nz; bvx += j * nx; bvz += j * nz;
        A.setWorldVel(avx, avz); B.setWorldVel(bvx, bvz);
        // spin from off-centre hit
        const lever = (p === ca[0] ? 1 : -1);
        A.r += lever * j * 0.04 * Math.sign(nx * Math.cos(A.heading) - nz * Math.sin(A.heading));
        A.impact = Math.max(A.impact, -rel); B.impact = Math.max(B.impact, -rel);
        if (A.damage) { const [f, l] = A.localDir(nx, nz); A.hit(f, l, -rel, 'car'); }
        if (B.damage) { const [f, l] = B.localDir(-nx, -nz); B.hit(f, l, -rel, 'car'); }
      }
    }
  }
}
