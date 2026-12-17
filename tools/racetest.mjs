// Headless races with damage on: contacts, damage, spins, lap times, averaged over several runs.
//   node tools/racetest.mjs [cars=10] [laps=3] [runs=6] [skill=0.945]
// Same update order and rates as the game (AI at 60 Hz, physics at 300 Hz, slipstream, DRS off).
import { Track } from '../src/track.js';
import { CarPhysics, collideCars } from '../src/physics.js';
import { AIDriver } from '../src/ai.js';

const tr = new Track(), L = tr.length;
const N = +(process.argv[2] || 10), LAPS = +(process.argv[3] || 3), RUNS = +(process.argv[4] || 6), SKILL = +(process.argv[5] || 0.945);
// repeatable runs
let seed = 1;
Math.random = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const wrap = g => g < -L / 2 ? g + L : g > L / 2 ? g - L : g;

const sum = { contacts: 0, wall: 0, wings: 0, punct: 0, clean: 0, off: 0, slide: 0, passes: 0, resets: 0, best: [] };
for (let run = 0; run < RUNS; run++) {
  seed = 1000 + run * 77;
  const skills = Array.from({ length: N }, (_, i) => SKILL - i * 0.006 + (Math.random() - 0.5) * 0.008).sort((a, b) => b - a);
  // half of the runs start in reverse order: the quick cars have to come through the field
  if (run % 2) skills.reverse();
  const cars = skills.map((sk, k) => {
    const p = new CarPhysics(tr, { damage: true, steerAssist: false });
    p.place(tr.gridS(k), tr.gridD(k));
    return { p, ai: new AIDriver(p, tr, sk, k + 1), lap: 0, prevS: p.q.s, lapStart: 0, laps: [], contacts: 0, wall: 0, off: 0, slide: 0, resets: 0, pos: k };
  });
  const phys = cars.map(c => c.p);
  for (const c of cars) {
    const hit = c.p.hit.bind(c.p), place = c.p.place.bind(c.p);
    c.p.hit = (f, l, imp, kind) => { if (kind === 'wall') { if (imp > 4) c.wall++; } else if (imp > 2.5) c.contacts++; hit(f, l, imp, kind); };
    c.p.place = (s, d) => { c.resets++; place(s, d); };
  }
  for (const c of cars) c.ai.update(1 / 60, phys, false);
  let t = 0;
  while (t < LAPS * 80 + 10 && cars.some(c => c.laps.length < LAPS)) {
    const dt = 1 / 60;
    for (const c of cars) c.ai.update(dt, phys, true);
    for (let k = 0; k < 5; k++) { for (const p of phys) p.step(1 / 300); collideCars(phys); }
    t += dt;
    for (const c of cars) {
      const p = c.p;
      let best = 1e9;
      for (const o of phys) { if (o === p) continue; const g = wrap(o.q.s - p.q.s); if (g > 0 && g < best && Math.abs(o.q.d - p.q.d) < 2.2) best = g; }
      p.draft = best < 45 ? (1 - best / 45) * Math.min(1, p.u / 50) : 0;
      p.dirty = best < 25 ? (1 - best / 25) * Math.min(1, Math.abs(tr.k[p.q.i]) * 120) : 0;
      if (p.offTrack) c.off += dt;
      if (Math.abs(p.v) > 6) c.slide += dt;
      p.impact = 0; p.damage.events.length = 0;
      const s = p.q.s, pr = (c.prevS - tr.startS + L) % L, r = (s - tr.startS + L) % L;
      if (pr > L * 0.8 && r < L * 0.2) { if (c.lap > 0) c.laps.push(t - c.lapStart); c.lap++; c.lapStart = t; }
      c.prevS = s; c.prog = c.lap * L + r;
    }
    const order = [...cars].sort((a, b) => b.prog - a.prog);
    if (t > 5) order.forEach((c, i) => { if (i < c.pos) sum.passes += c.pos - i; });
    order.forEach((c, i) => { c.pos = i; });
  }
  for (const c of cars) {
    const D = c.p.damage;
    sum.contacts += c.contacts / 2; sum.wall += c.wall; sum.off += c.off; sum.slide += c.slide; sum.resets += c.resets;
    sum.wings += (D.fw > 0.15) + (D.rw > 0.15); sum.punct += D.punct.filter(Boolean).length;
    if (Math.max(D.fw, D.rw, ...D.susp) < 0.05) sum.clean++;
    if (c.laps.length) sum.best.push(Math.min(...c.laps));
  }
  if (process.env.V) cars.forEach((c, i) => console.log(`run${run} car${i} skill=${c.ai.skill.toFixed(3)} laps=${c.laps.map(x => x.toFixed(1)).join(',')} contacts=${c.contacts} wall=${c.wall} off=${c.off.toFixed(1)}s slide=${c.slide.toFixed(1)}s fw=${c.p.damage.fw.toFixed(2)} rw=${c.p.damage.rw.toFixed(2)}`));
}
const per = x => (x / RUNS).toFixed(1);
console.log(`per race (${N} cars, ${LAPS} laps, ${RUNS} runs): contacts=${per(sum.contacts)} wall hits=${per(sum.wall)} damaged wings=${per(sum.wings)} punctures=${per(sum.punct)} undamaged cars=${per(sum.clean)}/${N}`);
console.log(`  off track=${per(sum.off)}s sliding=${per(sum.slide)}s resets=${per(sum.resets)} passes=${per(sum.passes)} best lap avg=${(sum.best.reduce((a, b) => a + b, 0) / sum.best.length).toFixed(2)}s`);
