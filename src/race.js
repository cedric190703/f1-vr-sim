// Race control: grid, start lights, laps, positions, DRS, slipstream, classification.
import { CarPhysics, collideCars } from './physics.js';
import { AIDriver } from './ai.js';
import { buildCar, syncCar, TEAMS } from './car.js';
import { PitStops, tyreLife, tyreGrip, pickCompound, COMPOUND_ORDER } from './pitlane.js';

const DRIVER_NAMES = ['YOU', 'M. Laurent', 'K. Varga', 'D. Okafor', 'S. Lindqvist', 'R. Moreau', 'T. Brandt', 'L. Ferraz', 'J. Novak', 'A. Haddad'];

// worth a stop: a puncture, or a wing that costs real time (AI: only when it's bad)
export function needsRepair(D, ai = false) {
  if (!D) return false;
  return D.punct.some(Boolean) || D.fw > (ai ? 0.4 : 0.15) || D.rw > (ai ? 0.4 : 0.15);
}

export class Race {
  constructor(scene, track, opts) {
    this.scene = scene; this.track = track;
    this.opts = opts;
    this.cars = [];
    this.state = 'grid';
    this.time = 0; this.raceTime = 0;
    this.lightsOn = 0; this.lightsTimer = 0; this.holdTime = 0;
    this.events = [];
    this.finishOrder = [];
    const nAI = opts.mode === 'practice' ? opts.practiceAI : opts.opponents;
    const total = 1 + nAI;
    const gridSlot = opts.mode === 'practice' ? 0 : Math.min(total - 1, opts.gridPos ?? (total - 1));
    // assign grid slots: player at gridSlot, AI fill the rest by skill (faster first)
    const skills = [];
    for (let i = 0; i < nAI; i++) skills.push(opts.aiSkill - i * 0.006 + (Math.random() - 0.5) * 0.008);
    skills.sort((a, b) => b - a);
    let ai = 0;
    for (let slot = 0; slot < total; slot++) {
      const isPlayer = slot === gridSlot;
      const teamIdx = isPlayer ? opts.playerTeam : (ai + 1 + (ai + 1 >= opts.playerTeam + 1 ? 0 : 0)) % TEAMS.length;
      const team = TEAMS[isPlayer ? opts.playerTeam : this.pickTeam(ai, opts.playerTeam)];
      void teamIdx;
      const phys = new CarPhysics(track, { autoGear: isPlayer ? opts.autoGear : true, abs: isPlayer ? opts.abs : true, tc: isPlayer ? opts.tc : true, steerAssist: isPlayer ? opts.steerAssist : false, damage: opts.damage === 'on' });
      if (opts.mode === 'practice' && !isPlayer) phys.place(track.startS - 400 - ai * 300, track.gridD(ai));
      else phys.place(track.gridS(slot), track.gridD(slot));
      const compound = isPlayer ? 'medium' : COMPOUND_ORDER[(slot * 7) % 3];
      const model = buildCar(team, { player: isPlayer, compound });
      scene.add(model.root);
      const car = {
        phys, model, team, isPlayer,
        name: isPlayer ? 'YOU' : DRIVER_NAMES[1 + (ai % 9)],
        ai: isPlayer ? null : new AIDriver(phys, track, skills[ai], ai + 1),
        lap: 0, lapStart: 0, lastLap: 0, bestLap: 0, progress: 0, finished: false, finishTime: 0,
        prevS: phys.q.s, sector: 0, lapValid: true, drsEligible: false, gapAhead: 0,
        tyre: { compound, wear: 0, warm: 1 }, used: new Set([compound]), stops: 0, penalty: 0, pit: null, boxRequest: null,
      };
      if (isPlayer) {
        this.player = car; car.autopilot = new AIDriver(phys, track, 0.99, 99);
        phys.steerAssist = opts.steerAssist; phys.abs = opts.abs; phys.tc = opts.tc; phys.autoGear = opts.autoGear;
        car.autopilotOn = opts.drive === 'auto';
      }
      if (!isPlayer) ai++;
      car.startS = phys.q.s;
      // grid cars begin behind the line: lap counter starts at 0 and becomes 1 when crossing
      car.lap = opts.mode === 'practice' ? 0 : 0;
      this.cars.push(car);
    }
    this.totalLaps = opts.laps;
    this.pits = new PitStops(scene, track, this, TEAMS);
    // AI strategy: one stop, timed by the starting compound, onto a compound that lasts to the flag
    if (opts.mode === 'race') for (const c of this.cars) {
      if (c.isPlayer) continue;
      const f = { soft: 0.38, medium: 0.55, hard: 0.68 }[c.tyre.compound];
      let lap = Math.round(opts.laps * f + (Math.random() - 0.5) * Math.max(1.2, opts.laps * 0.25));
      lap = Math.max(1, Math.min(opts.laps - 1, Math.floor(tyreLife(c.tyre.compound, opts)), lap));
      c.strategy = { lap, compound: pickCompound(opts.laps - lap, opts, c.used) };
    }
    if (opts.mode === 'practice') { this.state = 'racing'; this.cars.forEach(c => { c.lap = 0; }); }
    // DRS zones (s ranges) and detection points
    const L = track.length;
    this.drsZones = [
      { from: 3260, to: 740, detect: 3080 },
      { from: 1440, to: 1770, detect: 1300 },
    ].map(z => ({ from: z.from % L, to: z.to % L, detect: z.detect % L }));
  }

  pickTeam(ai, playerTeam) {
    let idx = ai; if (idx >= playerTeam) idx++;
    return idx % TEAMS.length;
  }

  inZone(s, z) { return z.from < z.to ? (s >= z.from && s <= z.to) : (s >= z.from || s <= z.to); }

  update(dt, playerInput) {
    const tr = this.track, L = tr.length;
    this.time += dt;
    // ---- start sequence ----
    if (this.state === 'grid') {
      this.lightsTimer += dt;
      if (this.lightsTimer > 2 && this.lightsOn < 5 && this.lightsTimer > 2 + this.lightsOn) {
        this.lightsOn++; this.events.push({ type: 'light', n: this.lightsOn });
        if (this.lightsOn === 5) this.holdTime = 0.6 + Math.random() * 2.2;
      }
      if (this.lightsOn === 5) {
        this.holdTime -= dt;
        if (this.holdTime <= 0) { this.state = 'racing'; this.lightsOn = 0; this.raceTime = 0; this.events.push({ type: 'go' }); this.cars.forEach(c => { c.lapStart = 0; }); }
      }
    }
    const racing = this.state === 'racing' || this.state === 'finished';
    if (racing) this.raceTime += dt;
    // pit stops: AI calls, then the cars in the pit lane are moved along it
    if (racing && this.opts.mode === 'race') for (const c of this.cars) {
      if (c.pit || c.boxRequest || c.finished) continue;
      if (c.isPlayer) { // on autopilot the car boxes by itself: the mandatory stop, worn tyres, a new wing, a flat tyre
        const due = c.used.size < 2 && c.lap >= Math.max(1, Math.round(this.totalLaps * 0.5));
        if (c.autopilotOn && c.lap >= 1 && c.lap < this.totalLaps && c.boxCancelled !== c.lap && (due || c.tyre.wear > 1.1 || needsRepair(c.phys.damage))) c.boxRequest = this.suggestCompound(c);
        continue;
      }
      if (c.stops === 0 && c.strategy && c.lap === c.strategy.lap) c.boxRequest = c.strategy.compound;
      else if (c.tyre.wear > 1.1 && c.lap < this.totalLaps) c.boxRequest = this.suggestCompound(c);
      else if (c.lap < this.totalLaps && needsRepair(c.phys.damage, true)) c.boxRequest = this.suggestCompound(c);
    }
    // damage: messages for the player, debris for everyone
    for (const c of this.cars) {
      const D = c.phys.damage; if (!D || !D.events.length) continue;
      for (const e of D.events) this.events.push({ type: 'damage', car: c, ...e });
      D.events.length = 0;
    }
    for (const c of this.cars) { const d = c.ai || c.autopilot; if (d) d.wantPit = !!c.boxRequest; }
    this.pits.update(dt, racing);

    // ---- positions / gaps (for AI + DRS + slipstream) ----
    const order = [...this.cars].sort((a, b) => b.progress - a.progress);
    order.forEach((c, i) => { c.pos = i + 1; });
    this.order = order;

    // ---- drive ----
    for (const c of this.cars) {
      const p = c.phys;
      if (c.pit) continue; // driven by the pit stop
      if (c.isPlayer) {
        // DRS: inside a zone, from lap 2, within a second of the car ahead at the detection point (free in practice)
        const z = this.drsZones.find(z => this.inZone(p.q.s, z));
        p.drsAvailable = !!z && (this.opts.mode === 'practice' || (c.drsEligible && this.state === 'racing' && c.lap >= 2));
        if (!p.drsAvailable) p.drsOpen = false;
        if (c.autopilotOn || (c.finished && this.opts.mode === 'race')) {
          p.steerAssist = false; p.tc = true; p.abs = true;
          c.autopilot.bias = 0; c.autopilot.skill = 0.99;
          c.autopilot.update(dt, this.cars.map(x => x.phys), racing);
        } else {
          if (this.opts.drive === 'assist') {
            // assisted: the autopilot steers along the racing line and brakes for the corners;
            // the player's steering moves the car off the line (up to ~4.5 m each side, to overtake),
            // the throttle sets how much of the AI's pace to use, the brake can only add braking
            const ap = c.autopilot;
            ap.skill = Math.min(0.99, this.opts.aiSkill + 0.02); // a touch quicker than the AI cars you chose
            // how far off the line the player may take the car: fully on straights, less and less
            // as the bend ahead gets sharper (off-line through a corner is a tighter curve than planned)
            const tr = this.track; let kMax = 0;
            for (let x = 0; x <= 90; x += 10) kMax = Math.max(kMax, Math.abs(tr.lineK[tr.idx(Math.round((p.q.s + x) / tr.ds))]));
            const authority = Math.max(0.12, Math.min(1, 1 - (kMax - 0.002) / 0.008));
            // smooth lane change: at most 2.5 m/s sideways (a sudden swerve at 250 km/h spins the car)
            const want = playerInput.steer * 4.5 * authority - ap.bias;
            ap.bias += Math.max(-2.5 * dt, Math.min(2.5 * dt, want));
            ap.update(dt, this.cars.map(x => x.phys), racing);
            p.steerAssist = false; p.tc = true; p.abs = true;
            p.throttle = Math.min(p.throttle, playerInput.throttle);
            // the car is starting to slide: lift completely until it gathers itself
            if (Math.abs(p.v) / Math.max(5, Math.abs(p.u)) > 0.06) p.throttle = 0;
            p.brake = Math.max(p.brake, playerInput.brake);
          } else {
            c.autopilot.bias = 0;
            p.steerAssist = this.opts.steerAssist; p.tc = this.opts.tc; p.abs = this.opts.abs;
            p.steer = playerInput.steer; p.throttle = playerInput.throttle; p.brake = playerInput.brake;
          }
          // opens on request, closes on braking
          if (p.brake > 0.1) p.drsOpen = false;
          else if (p.drsAvailable && playerInput.drsPressed) p.drsOpen = true;
        }
      } else {
        const z = this.drsZones.find(z => this.inZone(p.q.s, z));
        p.drsAvailable = !!z && (c.drsEligible && c.lap >= 2);
        c.ai.update(dt, this.cars.map(x => x.phys), racing);
        if (!p.drsAvailable) p.drsOpen = false;
      }
      if (!racing) {
        // hold on the grid (allow revving)
        p.brake = 1;
        p.u = 0; p.v = 0; p.r = 0;
      }
    }
    return racing;
  }

  // physics step for all cars (called at fixed rate)
  physicsStep(h) {
    const racing = this.state !== 'grid';
    for (const c of this.cars) {
      const p = c.phys;
      if (c.pit) continue;
      if (!racing) { p.rpm += ((4000 + p.throttle * 7000) - p.rpm) * Math.min(1, h * 8); continue; }
      p.step(h);
    }
    collideCars(this.cars.filter(c => !c.pit).map(c => c.phys));
  }

  // per-frame bookkeeping after physics
  post(dt) {
    const tr = this.track, L = tr.length;
    const cars = this.cars;
    // slipstream & dirty air
    for (const c of cars) {
      const p = c.phys;
      let best = 1e9, bestCar = null;
      for (const o of cars) {
        if (o === c) continue;
        let gap = o.phys.q.s - p.q.s; if (gap < -L / 2) gap += L; if (gap > L / 2) gap -= L;
        if (gap > 0 && gap < best && Math.abs(o.phys.q.d - p.q.d) < 2.2) { best = gap; bestCar = o; }
      }
      p.draft = best < 45 ? (1 - best / 45) * Math.min(1, p.u / 50) : 0;
      p.dirty = best < 25 ? (1 - best / 25) * Math.min(1, Math.abs(tr.k[p.q.i]) * 120) : 0;
      void bestCar;
    }
    // tyre wear (scaled to the race distance) and warm-up after a stop
    for (const c of cars) {
      const p = c.phys, ty = c.tyre;
      if (this.state !== 'grid' && !c.pit) {
        const dist = Math.abs(p.u) * dt;
        const slide = (p.wheels[0].slide + p.wheels[1].slide + p.wheels[2].slide + p.wheels[3].slide) / 4;
        ty.wear += dist / (tyreLife(ty.compound, this.opts) * L) * (1 + 1.2 * Math.min(1, slide));
        ty.warm = Math.min(1, ty.warm + dist / 1500 * 0.03);
      }
      p.gripScale = tyreGrip(ty);
    }
    // laps
    for (const c of cars) {
      const s = c.phys.q.s;
      const st = tr.startS;
      const prevRel = (c.prevS - st + L) % L, rel = (s - st + L) % L;
      if (prevRel > L * 0.8 && rel < L * 0.2) {
        // crossed the line forward
        if (this.state !== 'grid') {
          if (c.lap >= 1) {
            const lt = this.raceTime - c.lapStart;
            c.lastLap = lt;
            if (!c.bestLap || lt < c.bestLap) { c.bestLap = lt; if (c.isPlayer) this.events.push({ type: 'bestlap', t: lt }); }
            if (!this.bestLapOverall || lt < this.bestLapOverall.t) this.bestLapOverall = { t: lt, name: c.name };
            if (c.isPlayer) this.events.push({ type: 'lap', t: lt });
          }
          c.lap++;
          c.lapStart = this.raceTime;
          if (this.opts.mode === 'race' && c.lap > this.totalLaps && !c.finished) {
            c.finished = true; c.finishTime = this.raceTime; this.finishOrder.push(c);
            if (c.used.size < 2) c.penalty = 30; // two dry compounds are mandatory
            if (c.isPlayer) { this.state = 'finished'; this.events.push({ type: 'finish', pos: this.finishOrder.length }); }
            else if (this.finishOrder.length === 1) this.events.push({ type: 'leaderFinished', name: c.name });
          }
          if (c.isPlayer && this.opts.mode === 'race' && c.lap === this.totalLaps) this.events.push({ type: 'finalLap' });
        }
      } else if (prevRel < L * 0.2 && rel > L * 0.8) {
        // went backwards over the line
        c.lap = Math.max(0, c.lap - 1);
      }
      // DRS detection
      for (const z of this.drsZones) {
        const pd = (c.prevS - z.detect + L) % L, cd = (s - z.detect + L) % L;
        if (pd > L * 0.9 && cd < L * 0.1) {
          // gap to car ahead in seconds
          const ahead = this.carAhead(c);
          c.drsEligible = !!ahead && ahead.gapS < 1.0;
        }
      }
      c.prevS = s;
      // progress (finished cars keep their order)
      const relS = (s - st + L) % L;
      c.progress = c.finished ? 1e6 - this.finishOrder.indexOf(c) * 1000 : (c.lap - 1) * L + relS;
    }
  }

  carAhead(c) {
    let best = null, bp = Infinity;
    for (const o of this.cars) {
      if (o === c) continue;
      const d = o.progress - c.progress;
      if (d > 0 && d < bp) { bp = d; best = o; }
    }
    if (!best) return null;
    return { car: best, gapM: bp, gapS: bp / Math.max(10, c.phys.u) };
  }

  sync(dt) { for (const c of this.cars) syncCar(c.model, c.phys, dt); }

  // ---- pit stops ----
  lapsLeft(c) { return this.opts.mode === 'race' ? Math.max(1, this.totalLaps - Math.max(1, c.lap)) : 5; }
  suggestCompound(c) {
    const next = pickCompound(this.lapsLeft(c), this.opts, c.used);
    return next === c.tyre.compound && this.opts.mode !== 'race' ? COMPOUND_ORDER[(COMPOUND_ORDER.indexOf(next) + 1) % 3] : next;
  }
  // player: each press cycles  suggested -> other compounds -> cancel
  cycleBox(c) {
    if (c.pit) return { state: 'inpit' };
    if (this.opts.mode === 'race' && (c.lap >= this.totalLaps || c.finished)) return { state: 'final' };
    const first = this.suggestCompound(c);
    const cycle = [first, ...COMPOUND_ORDER.filter(x => x !== first), null];
    const i = cycle.indexOf(c.boxRequest);
    c.boxRequest = c.boxRequest === null || i < 0 ? first : cycle[i + 1];
    if (!c.boxRequest) c.boxCancelled = c.lap; // the autopilot won't ask again this lap
    return { state: c.boxRequest ? 'box' : 'cancel', compound: c.boxRequest };
  }
  fitTyres(c, compound) {
    c.tyre = { compound, wear: 0, warm: 0.97 };
    c.used.add(compound); c.stops++;
    const D = c.phys.damage;
    if (D) D.punct.fill(false); // new tyres: punctures fixed
  }
  // at the stop: new front wing / rear wing (the suspension and the engine stay as they are)
  repair(c) {
    const D = c.phys.damage; if (!D) return;
    if (D.fw > 0.05) D.fw = 0;
    if (D.rw > 0.05) D.rw = 0;
    D.events.push({ part: 'repaired' });
  }
  // classification: finishers by time incl. penalties, then the rest by position
  classification() {
    const fin = [...this.finishOrder].sort((a, b) => (a.finishTime + a.penalty) - (b.finishTime + b.penalty));
    return [...fin, ...this.order.filter(c => !c.finished)];
  }

  resetPlayer() {
    if (this.player.pit) return;
    const p = this.player.phys, tr = this.track;
    const s = p.q.s;
    p.place(s + 5, tr.line[tr.idx(Math.round((s + 5) / tr.ds))]);
    p.gear = 1;
    this.player.prevS = p.q.s;
  }

  dispose() { this.pits.dispose(); for (const c of this.cars) this.scene.remove(c.model.root); }
}
