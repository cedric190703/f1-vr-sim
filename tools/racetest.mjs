// Headless 10-car race: checks start pile-ups, collisions and lap times
import { Track } from '../src/track.js';
import { CarPhysics, collideCars } from '../src/physics.js';
import { AIDriver } from '../src/ai.js';

const tr = new Track();
const N = +(process.argv[2] || 10), LAPS = +(process.argv[3] || 3);
const cars = [];
for (let k = 0; k < N; k++) {
  const p = new CarPhysics(tr);
  p.place(tr.gridS(k), tr.gridD(k));
  const ai = new AIDriver(p, tr, 0.97 - k * 0.006, k + 1);
  cars.push({ p, ai, lap: 0, prevS: p.q.s, hits: 0, off: 0, spins: 0, lapStart: 0, laps: [] });
}
const dt = 1 / 300; let t = 0;
const L = tr.length;
while (t < LAPS * 75) {
  for (const c of cars) c.ai.update(dt, cars.map(x => x.p), true);
  for (const c of cars) c.p.step(dt);
  collideCars(cars.map(c => c.p));
  t += dt;
  for (const c of cars) {
    if (c.p.impact > 3) c.hits++;
    c.p.impact = 0;
    if (c.p.offTrack) c.off += dt;
    if (Math.abs(c.p.v) > 6) c.spins += dt;
    const s = c.p.q.s;
    const pr = (c.prevS - tr.startS + L) % L, r = (s - tr.startS + L) % L;
    if (pr > L * 0.8 && r < L * 0.2) { if (c.lap > 0) c.laps.push((t - c.lapStart).toFixed(1)); c.lap++; c.lapStart = t; }
    c.prevS = s;
  }
}
cars.forEach((c, i) => console.log(`car${i} laps=${c.lap - 1} times=${c.laps.join(',')} hits=${c.hits} offtrack=${c.off.toFixed(1)}s sliding=${c.spins.toFixed(1)}s`));
