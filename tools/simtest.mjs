// Headless physics test: one AI car laps the circuit
import { Track } from '../src/track.js';
import { CarPhysics } from '../src/physics.js';
import { AIDriver } from '../src/ai.js';

const tr = new Track();
console.log('track length', tr.length.toFixed(0), 'corners', tr.corners.length);
console.log('min line speed (km/h)', (Math.min(...tr.lineSpeed) * 3.6).toFixed(0), 'max', (Math.max(...tr.lineSpeed) * 3.6).toFixed(0));
const skill = +(process.argv[2] || 1);
const car = new CarPhysics(tr);
car.place(tr.gridS(0), tr.gridD(0));
const ai = new AIDriver(car, tr, skill);
const dt = 1 / 300;
let t = 0, lastS = car.q.s, laps = 0, lapStart = 0, maxV = 0, wallHits = 0, offT = 0;
let maxSlip = 0;
const lapTimes = [];
while (t < 400 && laps < 4) {
  ai.update(dt, [car], true);
  car.step(dt);
  t += dt;
  maxV = Math.max(maxV, car.u);
  if (car.impact > 2) { wallHits++; console.log('impact', car.impact.toFixed(1), 's', car.q.s.toFixed(0), 'v', (car.u * 3.6).toFixed(0)); }
  car.impact = 0;
  if (car.offTrack) offT += dt;
  maxSlip = Math.max(maxSlip, Math.abs(car.v));
  const s = car.q.s;
  if (lastS > tr.startS - 50 && lastS < tr.startS && s >= tr.startS && s < tr.startS + 50) {
    if (laps > 0 || lapStart > 0) lapTimes.push(t - lapStart);
    lapStart = t; laps++;
  }
  lastS = s;
  if ((s > +(process.env.S0||0) && s < +(process.env.S1||0) && Math.floor(t * 300) % 30 === 0) || Math.floor(t * 300) % (300 * 5) === 0) console.log(`t=${t.toFixed(0)} s=${s.toFixed(0)} d=${car.q.d.toFixed(1)} v=${(car.u * 3.6).toFixed(0)}km/h gear=${car.gear} rpm=${car.rpm.toFixed(0)} lat=${car.v.toFixed(2)} r=${car.r.toFixed(3)} st=${car.steer.toFixed(3)} thr=${car.throttle.toFixed(2)} brk=${car.brake.toFixed(2)} tgt=${(tr.lineSpeed[car.q.i]*3.6).toFixed(0)} line=${tr.line[car.q.i].toFixed(1)}`);
}
console.log('laps', lapTimes.map(x => x.toFixed(2)), 'vmax', (maxV * 3.6).toFixed(0), 'wallHits', wallHits, 'offtrack s', offT.toFixed(1), 'maxSlipV', maxSlip.toFixed(2));
