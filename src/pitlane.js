// Pit lane and pit stops: entry/exit roads and markings, tyre compounds and wear, and the pit stop itself —
// the car is driven "on rails" through the pit lane (speed limiter, into its box, out again) while an
// animated crew jacks it up and swaps the four wheels.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { scannedMaterial } from './assets.js';
import { CAR } from './physics.js';
import { SkinnedCrew } from './crew.js';
import { crewModel } from './props.js';

// ---------------- tyres ----------------
export const COMPOUNDS = {
  soft: { letter: 'S', color: '#e10600', grip: 1.0, frac: 0.45, min: 1.2, base: 6 },
  medium: { letter: 'M', color: '#ffd100', grip: 0.99, frac: 0.7, min: 1.8, base: 9 },
  hard: { letter: 'H', color: '#f0f0f0', grip: 0.98, frac: 1.0, min: 2.6, base: 13 },
};
export const COMPOUND_ORDER = ['soft', 'medium', 'hard'];
// tyre life in laps; like the F1 games, wear is scaled to the race distance so strategy matters in short races too
export function tyreLife(compound, opts) {
  const c = COMPOUNDS[compound];
  return opts.mode === 'race' ? Math.max(c.min, c.frac * opts.laps) : c.base;
}
export function tyreGrip(tyre) {
  const w = tyre.wear;
  const loss = Math.min(0.09, 0.03 * w + 0.14 * Math.max(0, w - 0.85));
  return COMPOUNDS[tyre.compound].grip * tyre.warm * (1 - loss);
}
// compound that best covers `lapsLeft`, preferring one not used yet (two compounds are mandatory in a race)
export function pickCompound(lapsLeft, opts, used = new Set()) {
  const ok = COMPOUND_ORDER.filter(c => tyreLife(c, opts) >= lapsLeft * 0.95);
  const fresh = ok.filter(c => !used.has(c));
  if (fresh.length) return fresh[0];
  const other = COMPOUND_ORDER.filter(c => !used.has(c));
  if (other.length) return other[other.length - 1];
  return ok[0] || 'hard';
}

const smooth = t => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
const angDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

// ---------------- static pit lane: roads, lines, box markings, pit wall ends ----------------
function ribbon(track, r0, r1, edges, yOff, uvScale = 3.5, step = 1) {
  const P = [], UV = [], idx = [];
  let rows = 0;
  const pa = new THREE.Vector3(), pb = new THREE.Vector3();
  for (let r = r0; ; r += step) {
    const rr = Math.min(r, r1);
    const [a, b] = edges(rr);
    const s = track.startS + rr;
    track.pointAt(s, a, pa); track.pointAt(s, b, pb);
    P.push(pa.x, pa.y + yOff, pa.z, pb.x, pb.y + yOff, pb.z);
    UV.push(a / uvScale, rr / uvScale, b / uvScale, rr / uvScale);
    rows++;
    if (rr >= r1) break;
  }
  for (let k = 0; k < rows - 1; k++) { const a = k * 2; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

function chevronTexture() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 128;
  const x = c.getContext('2d');
  x.fillStyle = '#ffd400'; x.fillRect(0, 0, 256, 128);
  x.fillStyle = '#111';
  for (let k = -2; k < 8; k++) { x.beginPath(); x.moveTo(k * 40, 0); x.lineTo(k * 40 + 20, 0); x.lineTo(k * 40 + 84, 128); x.lineTo(k * 40 + 64, 128); x.fill(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export function buildPitLane(scene, track) {
  const P = track.pit, g = new THREE.Group(); g.name = 'pitlane';
  const vis = r => track.wallVis[1][track.idx(Math.round((track.startS + r) / track.ds))];
  const road = scannedMaterial('asphalt_track', { brightness: 1.32, macro: 0.4, macroScale: 0.05, normalScale: 0.8 });
  const entryC = r => lerp(5, P.laneD, smooth((r - P.entry) / (-380 - P.entry)));
  const exitOuter = r => lerp(P.roadOuter - 0.2, track.half + 2.4, smooth((r - P.exit) / 110));
  const geos = [
    ribbon(track, P.entry, P.wallStart + 0.5, r => [track.half + 2.1, Math.min(vis(r) - 0.2, Math.max(track.half + 2.4, entryC(r) + 3.2))], -0.02),
    ribbon(track, P.wallStart, P.wallEnd, r => [P.wallD + 0.55, r > P.s0 && r < P.s1 ? P.garageD + 0.3 : vis(r) - 0.2], -0.02),
    ribbon(track, P.wallEnd - 0.5, P.exit + 110, r => [track.half + 2.1, Math.min(vis(r) - 0.2, exitOuter(r))], -0.02),
  ];
  const roadMesh = new THREE.Mesh(mergeGeometries(geos), road); roadMesh.receiveShadow = true; g.add(roadMesh);

  // painted lines
  const paint = (color, f) => new THREE.MeshStandardMaterial({ color, roughness: 0.55, polygonOffset: true, polygonOffsetFactor: f, polygonOffsetUnits: f });
  const white = [], yellow = [];
  const line = (arr, r0, r1, d, w = 0.14) => arr.push(ribbon(track, r0, r1, () => [d - w / 2, d + w / 2], -0.012, 3.5, 2));
  const across = (arr, r, d0, d1, w = 0.3) => arr.push(ribbon(track, r - w / 2, r + w / 2, () => [d0, d1], -0.012, 3.5, w));
  // pit entry / exit lines: the car must stay right of them
  white.push(ribbon(track, P.entry + 25, P.wallStart, r => { const d = lerp(track.half + 0.2, P.wallD + 0.3, smooth((r - P.entry - 25) / (P.wallStart - P.entry - 25))); return [d - 0.1, d + 0.1]; }, -0.012, 3.5, 1));
  white.push(ribbon(track, P.wallEnd, P.exit + 100, r => { const d = lerp(P.wallD + 0.3, track.half + 0.2, smooth((r - P.wallEnd) / (P.exit + 100 - P.wallEnd))); return [d - 0.1, d + 0.1]; }, -0.012, 3.5, 1));
  // fast lane / working lane, speed limit lines
  line(white, P.limitStart, P.s1 + 4, (P.laneD + P.boxD) / 2 - 0.4);
  across(white, P.limitStart, P.wallD + 0.6, P.garageD - 0.3);
  across(white, P.limitEnd, P.wallD + 0.6, vis(P.limitEnd) - 0.3);
  // one box per garage: yellow frame + white front-wheel marks
  for (let b = 0; b < P.bays; b++) {
    const c = P.bayRel(b), d0 = P.boxD - 1.35, d1 = P.boxD + 1.35;
    line(yellow, c - 3.4, c + 3.4, d0, 0.12); line(yellow, c - 3.4, c + 3.4, d1, 0.12);
    across(yellow, c - 3.4, d0, d1, 0.12); across(yellow, c + 3.4, d0, d1, 0.12);
    across(white, c + 1.9, d0 - 0.4, d0 + 0.1, 0.1); across(white, c + 1.9, d1 - 0.1, d1 + 0.4, 0.1);
  }
  g.add(new THREE.Mesh(mergeGeometries(white), paint(0xf2f2f2, -3)), new THREE.Mesh(mergeGeometries(yellow), paint(0xf2c200, -3)));
  g.children.forEach(m => { m.receiveShadow = true; });

  // impact attenuators on both ends of the pit wall
  const att = new THREE.MeshStandardMaterial({ map: chevronTexture(), roughness: 0.6 });
  for (const [r, dir] of [[P.wallStart - 1.4, 1], [P.wallEnd + 1.4, -1]]) {
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.75, 1.0, 2.6), att);
    const s = track.startS + r;
    box.position.copy(track.pointAt(s, P.wallD + 0.35)); box.position.y += 0.45;
    box.rotation.y = track.headingAt(s) + (dir < 0 ? Math.PI : 0);
    box.castShadow = box.receiveShadow = true;
    g.add(box);
  }
  scene.add(g);
  return g;
}

// ---------------- pit crew figures (instanced, posed every frame) ----------------
function coloured(geo, fn) {
  geo = geo.index ? geo.toNonIndexed() : geo;
  const pos = geo.attributes.position, col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) col.set(fn(pos.getX(i), pos.getY(i), pos.getZ(i)), i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  for (const k of Object.keys(geo.attributes)) if (!['position', 'normal', 'color'].includes(k)) geo.deleteAttribute(k);
  return geo;
}
const W3 = [1, 1, 1], DARK = [0.07, 0.07, 0.08], VISOR = [0.03, 0.03, 0.04];
let PARTS = null;
function crewParts() {
  if (PARTS) return PARTS;
  const cap = (r, l, sx = 1, sz = 1, y = 0) => { const g = new THREE.CapsuleGeometry(r, l, 4, 12); g.scale(sx, 1, sz); g.translate(0, y, 0); return g; };
  const pelvis = cap(0.14, 0.08, 1.28, 0.85, 0.08);
  const chest = cap(0.165, 0.24, 1.38, 0.82, 0.38);
  const neck = new THREE.CylinderGeometry(0.05, 0.055, 0.1, 10); neck.translate(0, 0.63, 0);
  const shoulders = new THREE.CapsuleGeometry(0.088, 0.3, 4, 10); shoulders.rotateZ(Math.PI / 2); shoulders.scale(1, 1, 0.9); shoulders.translate(0, 0.555, 0);
  const belt = new THREE.CylinderGeometry(0.19, 0.19, 0.06, 16); belt.scale(1, 1, 0.68); belt.translate(0, 0.17, 0);
  const helmet = new THREE.SphereGeometry(0.132, 18, 14); helmet.scale(1, 1.04, 1.12); helmet.translate(0, 0.15, 0.0);
  const visor = new THREE.SphereGeometry(0.135, 16, 8, -Math.PI * 0.34, Math.PI * 0.68, Math.PI * 0.38, Math.PI * 0.2); visor.scale(1, 1.04, 1.12); visor.translate(0, 0.15, 0.004);
  const arm = cap(0.06, 0.4, 1, 1, -0.25);
  const hand = new THREE.SphereGeometry(0.058, 10, 8); hand.scale(0.9, 1.1, 0.8); hand.translate(0, -0.52, 0);
  const thigh = cap(0.088, 0.29, 1, 1, -0.21);
  const shin = cap(0.07, 0.33, 1, 1, -0.22);
  const boot = new THREE.BoxGeometry(0.12, 0.09, 0.28); boot.translate(0, -0.44, 0.05);
  PARTS = {
    torso: mergeGeometries([coloured(pelvis, () => W3), coloured(chest, () => W3), coloured(neck, () => W3)]),
    trim: mergeGeometries([coloured(shoulders, () => W3), coloured(belt, () => W3)]),
    head: mergeGeometries([coloured(helmet, () => W3), coloured(visor, () => VISOR)]),
    arm: mergeGeometries([coloured(arm, () => W3), coloured(hand, () => DARK)]),
    thigh: coloured(thigh, () => W3),
    shin: mergeGeometries([coloured(shin, () => W3), coloured(boot, () => DARK)]),
  };
  return PARTS;
}

const _base = new THREE.Matrix4(), _hip = new THREE.Matrix4(), _t = new THREE.Matrix4(), _r = new THREE.Matrix4(), _j = new THREE.Matrix4();
const _v = new THREE.Vector3();
class CrewRenderer {
  constructor(parent, max = 80) {
    const P = crewParts();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.02 });
    const helmetMat = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.2, metalness: 0.1, clearcoat: 1 });
    const mk = (geo, m) => { const im = new THREE.InstancedMesh(geo, m, max); im.count = 0; im.frustumCulled = false; im.castShadow = true; im.receiveShadow = true; im.setColorAt(0, new THREE.Color()); parent.add(im); return im; };
    // torso, head, arm L/R, thigh L/R, shin L/R, shoulder/belt trim
    this.meshes = [mk(P.torso, mat), mk(P.head, helmetMat), mk(P.arm, mat), mk(P.arm, mat), mk(P.thigh, mat), mk(P.thigh, mat), mk(P.shin, mat), mk(P.shin, mat), mk(P.trim, mat)];
    this.max = max; this.n = 0;
    this.out = Array.from({ length: 9 }, () => new THREE.Matrix4());
    this.hands = [new THREE.Vector3(), new THREE.Vector3()];
  }
  begin() { this.n = 0; }
  // pose: x,y,z (world), yaw; hip height, lean; thigh/shin absolute pitch per leg (+ forward); arm pitch (world, + forward) and spread
  add(p, suit, helmet, trim) {
    if (this.n >= this.max) return null;
    const o = this.out;
    _base.makeRotationY(p.yaw).setPosition(p.x, p.y, p.z);
    _hip.copy(_base).multiply(_t.makeTranslation(0, p.hip, 0));
    o[0].copy(_hip).multiply(_r.makeRotationX(p.lean));
    o[1].copy(o[0]).multiply(_t.makeTranslation(0, 0.66, 0)).multiply(_r.makeRotationX(-p.lean * 0.5 + (p.nod || 0)));
    for (const k of [0, 1]) {
      const sd = k ? -1 : 1;
      o[2 + k].copy(o[0]).multiply(_t.makeTranslation(sd * 0.215, 0.57, 0)).multiply(_r.makeRotationZ(sd * (k ? p.spreadR : p.spreadL))).multiply(_j.makeRotationX(-((k ? p.armR : p.armL) - p.lean)));
      const th = k ? p.thighR : p.thighL, sh = k ? p.shinR : p.shinL;
      o[4 + k].copy(_hip).multiply(_t.makeTranslation(sd * 0.1, 0, 0)).multiply(_r.makeRotationX(-th));
      o[6 + k].copy(o[4 + k]).multiply(_t.makeTranslation(0, -0.44, 0)).multiply(_r.makeRotationX(-(sh - th)));
      this.hands[k].set(0, -0.52, 0).applyMatrix4(o[2 + k]);
    }
    o[8].copy(o[0]);
    const i = this.n++;
    this.meshes.forEach((m, k) => { m.setMatrixAt(i, o[k]); m.setColorAt(i, k === 1 ? helmet : k === 8 ? trim : suit); });
    return this.hands;
  }
  end() { for (const m of this.meshes) { m.count = this.n; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; } }
  dispose() { for (const m of this.meshes) { m.parent?.remove(m); m.dispose(); } }
}

// poses
export const STAND = { hip: 0.92, lean: 0.04, thighL: 0, shinL: 0, thighR: 0, shinR: 0, armL: 0.1, armR: 0.1, spreadL: 0.08, spreadR: 0.08, elbowL: 0.22, elbowR: 0.22 };
export const READY = { hip: 0.8, lean: 0.38, thighL: 0.42, shinL: -0.2, thighR: 0.1, shinR: -0.45, armL: 0.75, armR: 0.75, spreadL: 0.1, spreadR: 0.1, elbowL: 0.5, elbowR: 0.5 };
export const KNEEL = { hip: 0.5, lean: 0.5, thighL: 1.4, shinL: 0.05, thighR: -0.12, shinR: -1.45, armL: 0.72, armR: 0.68, spreadL: 0.05, spreadR: 0.05, elbowL: 0.7, elbowR: 0.7 };
export const HOLD = { hip: 0.82, lean: 0.42, thighL: 0.35, shinL: -0.15, thighR: -0.1, shinR: -0.4, armL: 1.0, armR: 1.0, spreadL: 0.22, spreadR: 0.22, elbowL: 0.45, elbowR: 0.45 };
export const PUSH = { hip: 0.78, lean: 0.62, thighL: 0.55, shinL: 0.05, thighR: -0.35, shinR: -0.6, armL: 1.15, armR: 1.15, spreadL: 0.12, spreadR: 0.12, elbowL: 0.3, elbowR: 0.3 };
function blend(a, b, t, out = {}) { for (const k in a) out[k] = a[k] + (b[k] - a[k]) * t; return out; }
export function walk(base, phase, amt = 1) {
  const s = Math.sin(phase), c = Math.cos(phase);
  const o = { ...base };
  o.thighL += 0.42 * s * amt; o.thighR -= 0.42 * s * amt;
  o.shinL = o.thighL - 0.55 * Math.max(0, -c) * amt; o.shinR = o.thighR - 0.55 * Math.max(0, c) * amt;
  o.armL -= 0.3 * s * amt; o.armR += 0.3 * s * amt;
  o.hip -= 0.03 * Math.abs(c) * amt;
  return o;
}

// ---------------- the pit stops ----------------
const GUN_GEO = (() => { const b = new THREE.CylinderGeometry(0.045, 0.05, 0.34, 10); b.rotateX(Math.PI / 2); b.translate(0, 0, 0.17); const h = new THREE.BoxGeometry(0.05, 0.14, 0.06); h.translate(0, -0.07, 0.06); return mergeGeometries([b, h]); })();
const GUN_MAT = new THREE.MeshStandardMaterial({ color: 0x2a2c30, roughness: 0.35, metalness: 0.8 });
const JACK_MAT = new THREE.MeshStandardMaterial({ color: 0x1b1d21, roughness: 0.4, metalness: 0.7 });
const STAND_MAT = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.6, metalness: 0.4 });
const JACK_GEO = { bar: new THREE.CylinderGeometry(0.03, 0.03, 1, 8), cradle: new THREE.BoxGeometry(0.5, 0.08, 0.16), wheels: new THREE.CylinderGeometry(0.06, 0.06, 0.44, 10) };
const LIGHT_GEO = { pole: new THREE.CylinderGeometry(0.035, 0.05, 1.7, 8), head: new THREE.BoxGeometry(0.5, 0.2, 0.12), lamp: new THREE.CircleGeometry(0.055, 14) };

// Object3D.clone() deep-copies userData through JSON: the car parts carry their whole source description
// there (100+ ms per wheel). Wheels in the crew's hands only need shared geometry and materials.
function cloneLite(o) {
  let c;
  if (o.isLOD) { c = new THREE.LOD(); for (const l of o.levels) c.addLevel(cloneLite(l.object), l.distance, l.hysteresis); }
  else if (o.isMesh) { c = new THREE.Mesh(o.geometry, o.material); c.castShadow = o.castShadow; c.receiveShadow = o.receiveShadow; }
  else c = new THREE.Group();
  c.position.copy(o.position); c.quaternion.copy(o.quaternion); c.scale.copy(o.scale); c.visible = o.visible;
  if (!o.isLOD) for (const ch of o.children) c.add(cloneLite(ch));
  return c;
}

const _far = new THREE.Vector3();
const STEP_IN = 0.25; // s for the jack men to step in once the car has stopped
const crewColours = team => {
  const suit = new THREE.Color(team.base);
  return [suit, suit.clone().multiplyScalar(0.78), new THREE.Color(team.accent)];
};

export class PitStops {
  constructor(scene, track, race, teams) {
    this.scene = scene; this.track = track; this.race = race; this.P = track.pit;
    this.group = new THREE.Group(); this.group.name = 'pitstops';
    // VR sets these: crews farther than crewRange from the viewer are not drawn (a crew is ~20 animated characters)
    this.viewer = null; this.crewRange = Infinity;
    scene.add(this.group);
    this.crew = null;
    const model = crewModel();
    if (model) {
      try {
        this.crew = new SkinnedCrew(this.group, model, 96);
        this.crew.warm(32, race.cars.map(c => crewColours(c.team)));
      } catch (e) { console.warn('pit crew model not usable:', e.message); this.crew = null; }
    }
    if (!this.crew) this.crew = new CrewRenderer(this.group);
    this.stops = [];
    // each car gets a box in front of a garage of its team (the garage signs repeat every teams.length bays)
    const used = new Set();
    for (const c of race.cars) {
      const t = teams.indexOf(c.team);
      const cands = [t + teams.length, t, t + 2 * teams.length].filter(b => b < this.P.bays && !used.has(b));
      c.pitBay = cands.length ? cands[0] : [...Array(this.P.bays).keys()].find(b => !used.has(b));
      used.add(c.pitBay);
    }
  }

  dispose() { this.crew.dispose(); this.scene.remove(this.group); }

  rel(c) { return this.track.relS(c.phys.q.s); }

  // ---- called every frame by the race (before the cars are driven) ----
  update(dt, racing) {
    const P = this.P, race = this.race;
    for (const c of race.cars) {
      const r = this.rel(c);
      const prev = c.pitPrevRel ?? r; c.pitPrevRel = r;
      if (c.pit || !racing || c.finished) continue;
      const lastLap = race.opts.mode === 'race' && c.lap >= race.totalLaps;
      if (lastLap) { c.boxRequest = null; continue; }
      const crossed = prev < P.entry && r >= P.entry && r - prev < 60;
      // drivers who steer into the pit entry road get a stop too (like the F1 games)
      const intoEntry = c.isPlayer && r >= P.entry && r < P.wallStart - 4 && c.phys.q.d > this.track.half + 2.6;
      if ((c.boxRequest && crossed) || intoEntry) this.begin(c, r, c.boxRequest || race.suggestCompound(c));
    }
    for (const st of this.stops) this.step(st, dt);
    this.stops = this.stops.filter(st => !st.done);
    this.drawCrew(dt);
  }

  begin(c, r, compound) {
    const P = this.P, tr = this.track, ph = c.phys;
    const st = {
      car: c, compound, bay: c.pitBay, sb: P.bayRel(c.pitBay),
      phase: 'in', r, v: Math.max(4, ph.u), d0: ph.q.d, r0: r,
      headErr: angDiff(ph.heading, tr.headingAt(ph.q.s)), lift: 0, t: 0, time: 0, serviced: false,
      steer: ph.steerAngle, ax: 0, wheelHidden: [false, false, false, false],
    };
    st.rampEnd = Math.min(P.wallStart - 6, Math.max(-380, r + 18));
    // box frame (car local: x left, z forward)
    const s = tr.startS + st.sb;
    st.boxM = new THREE.Matrix4().makeRotationY(tr.headingAt(s)).setPosition(tr.pointAt(s, P.boxD));
    st.boxQ = new THREE.Quaternion().setFromRotationMatrix(st.boxM);
    st.boxYaw = tr.headingAt(s);
    // wheel hubs (car local) and car extents
    const w = c.model.wheels.map(x => x.group.position.clone());
    st.hubs = w;
    st.frontZ = Math.max(...w.map(p => p.z)); st.rearZ = Math.min(...w.map(p => p.z));
    st.noseZ = st.frontZ + 1.25; st.tailZ = st.rearZ - 0.8;
    c.pit = st; c.boxRequest = null;
    this.stops.push(st);
    this.race.events.push({ type: 'pitIn', car: c });
  }

  // lateral position of the car along the pit lane (track d, + = right)
  pathD(st, r) {
    const P = this.P;
    if (r < st.rampEnd) return lerp(st.d0, P.laneD, smooth((r - st.r0) / (st.rampEnd - st.r0)));
    if (!st.serviced) return r > st.sb - 24 ? lerp(P.laneD, P.boxD, smooth((r - (st.sb - 24)) / 22)) : P.laneD;
    if (r < st.sb + 24) return lerp(P.boxD, P.laneD, smooth((r - (st.sb + 1)) / 22));
    if (r > 88) return lerp(P.laneD, P.wallD + 0.6, smooth((r - 88) / (P.exit - 88)));
    return P.laneD;
  }

  // speed cap from the pit cars ahead in the lane (queueing) — the box swerve is ignored
  queueCap(st) {
    let cap = Infinity;
    for (const o of this.stops) {
      if (o === st || !o.car.pit || o.phase === 'service') continue;
      const gap = o.r - st.r;
      if (gap > 0 && gap < 22 && Math.abs(this.pathD(o, o.r) - this.pathD(st, st.r)) < 2.6) cap = Math.min(cap, Math.max(0, o.v + (gap - 12) * 1.2));
    }
    return cap;
  }

  laneClear(st) {
    for (const o of this.stops) {
      if (o === st || !o.car.pit || o.phase === 'service') continue;
      if (o.r > st.sb - 35 && o.r < st.sb + 8) return false;
    }
    return true;
  }

  step(st, dt) {
    const P = this.P, c = st.car;
    st.time += dt;
    if (!c.pit) { this.stepCrewOnly(st, dt); return; }
    const vPrev = st.v;
    if (st.phase === 'in') {
      let vmax = P.speed;
      if (st.r < P.limitStart) vmax = Math.sqrt(P.speed ** 2 + 2 * 22 * (P.limitStart - st.r));
      vmax = Math.min(vmax, Math.sqrt(Math.max(0, 2 * 7.5 * (st.sb - st.r))) + 0.3, this.queueCap(st));
      st.v = st.v < vmax ? Math.min(vmax, st.v + 6 * dt) : Math.max(vmax, st.v - 32 * dt);
      this.advance(st, dt);
      if (st.r >= st.sb - 0.05 || (st.sb - st.r < 0.6 && st.v < 0.4)) { st.r = st.sb; st.v = 0; st.phase = 'service'; st.t = 0; this.plan(st); }
    } else if (st.phase === 'service') {
      st.t += dt;
      this.service(st);
      if (st.t >= st.plan.release && this.laneClear(st)) {
        st.phase = 'out'; st.serviced = true; st.tOut = 0;
        if (st.repairT) this.race.repair(c);
        this.race.events.push({ type: 'pitStop', car: c, t: st.t });
      } else if (st.t >= st.plan.release) st.plan.release = st.t + 0.05; // unsafe release: hold the car
    } else if (st.phase === 'out') {
      st.tOut += dt;
      const lim = st.r < P.limitEnd;
      const vmax = Math.min(lim ? P.speed : 95, this.queueCap(st));
      st.v = Math.min(vmax, st.v + (lim ? (st.v < 8 ? 9 : 6) : 12) * dt);
      this.advance(st, dt);
      if (st.r >= P.exit) { this.handBack(st); return; }
    }
    st.ax += ((st.v - vPrev) / Math.max(dt, 1e-4) - st.ax) * Math.min(1, dt * 8);
    this.place(st, dt);
  }

  advance(st, dt) {
    const tr = this.track, d = this.pathD(st, st.r);
    const dd = (this.pathD(st, st.r + 0.5) - this.pathD(st, st.r - 0.5));
    const k = tr.k[tr.idx(Math.round((tr.startS + st.r) / tr.ds))];
    st.r += st.v * dt / Math.hypot(Math.max(0.3, 1 - k * d), dd);
  }

  place(st, dt) {
    const tr = this.track, ph = st.car.phys, P = this.P;
    const s = tr.startS + st.r, d = this.pathD(st, st.r);
    const dd = this.pathD(st, st.r + 0.5) - this.pathD(st, st.r - 0.5);
    const k = tr.k[tr.idx(Math.round(s / tr.ds))];
    st.headErr *= Math.exp(-dt * 4);
    const psi = tr.headingAt(s) - Math.atan2(dd, 1 - k * d) + st.headErr;
    const p = tr.pointAt(s, d);
    const yawRate = dt > 0 ? angDiff(psi, ph.heading) / dt : 0;
    ph.x = p.x; ph.z = p.z; ph.heading = psi;
    tr.query(ph.x, ph.z, ph.hint, ph.q); ph.hint = ph.q.i;
    ph.y = ph.q.y + st.lift; ph.slope = ph.q.slope;
    ph.u = st.v; ph.v = 0; ph.r = yawRate;
    ph.ax += (st.ax - ph.ax) * Math.min(1, dt * 6);
    ph.ay += (st.v * yawRate - ph.ay) * Math.min(1, dt * 6);
    const steer = st.v > 0.5 ? Math.atan(CAR.wheelbase * yawRate / st.v) : st.steer;
    st.steer += (Math.max(-CAR.maxSteer, Math.min(CAR.maxSteer, steer)) - st.steer) * Math.min(1, dt * 6);
    ph.steerAngle = st.steer;
    ph.wheelRot += st.v / CAR.wheelR * dt;
    ph.onKerb = 0; ph.offTrack = false; ph.drsOpen = false; ph.drsAvailable = false; ph.draft = 0; ph.dirty = 0;
    // engine: limiter in 2nd/3rd gear in the lane, revs up for the launch
    const wheelRpm = st.v / CAR.wheelR * 60 / (2 * Math.PI);
    let g = 1;
    for (let k2 = 8; k2 >= 1; k2--) if (wheelRpm * CAR.gears[k2] >= 7600) { g = k2; break; }
    const launch = st.phase === 'out' && st.tOut < 0.6;
    ph.gear = g;
    const rpm = st.phase === 'service' ? CAR.idleRpm + 900 + (st.t > st.plan.release - 0.6 ? 4500 : 0) : launch ? 9800 : Math.max(CAR.idleRpm, wheelRpm * CAR.gears[g]);
    ph.rpm += (Math.min(CAR.maxRpm, rpm) - ph.rpm) * Math.min(1, dt * 10);
    const acc = st.ax;
    ph.throttle = st.phase === 'service' ? 0 : acc > 0.5 ? Math.min(1, 0.45 + acc / 12) : acc < -1 ? 0 : (st.r > P.limitStart && st.r < P.limitEnd ? 0.32 : 0.6);
    ph.brake = acc < -1 ? Math.min(1, -acc / 25) : st.phase === 'service' ? 1 : 0;
    for (let i = 0; i < 4; i++) { ph.wheels[i].slide = i >= 2 && launch ? 0.55 * (1 - st.tOut / 0.6) : 0; ph.wheels[i].sat = 0; }
  }

  handBack(st) {
    const c = st.car, ph = c.phys;
    ph.u = st.v; ph.v = 0; ph.y = ph.q.y;
    ph.hint = ph.q.i;
    if (c.ai) { c.ai.rejoin(); c.ai.wantPit = false; }
    if (c.autopilot) c.autopilot.rejoin();
    c.pit = null;
    st.left = st.time;
    this.race.events.push({ type: 'pitOut', car: c });
  }

  // ---- service timeline (seconds after the car stops) ----
  plan(st) {
    const player = st.car.isPlayer;
    const jit = () => Math.random() * (player ? 0.08 : 0.22);
    const slow = !player && Math.random() < 0.06 ? Math.floor(Math.random() * 4) : -1; // a stuck wheel nut
    const wheels = [0, 1, 2, 3].map(k => {
      const j = jit() + (k === slow ? 1.0 + Math.random() * 1.8 : 0);
      const off0 = 0.22 + jit() * 0.5, off1 = off0 + 0.32;
      const pull0 = off1, pull1 = pull0 + 0.3, carry1 = pull1 + 0.5;
      const in0 = pull0 + 0.16, in1 = in0 + 0.28;
      const fit0 = Math.max(in1, pull1 + 0.04), fit1 = fit0 + 0.2;
      const on0 = fit1 + j, on1 = on0 + 0.32;
      return { off0, off1, pull0, pull1, carry1, in0, in1, fit0, fit1, on0, on1, done: on1 + 0.04, gunned: [false, false] };
    });
    // damage: a new nose + front wing takes a few seconds, a rear wing a lot longer
    const D = st.car.phys.damage;
    const fixF = D && D.fw > 0.05, fixR = D && D.rw > 0.05;
    const repairT = (fixF ? 4.5 + Math.random() : 0) + (fixR ? 9 + Math.random() * 2 : 0);
    st.repairT = repairT;
    if (repairT) this.race.events.push({ type: 'repairing', car: st.car, front: fixF, rear: fixR, t: repairT });
    const done = Math.max(Math.max(...wheels.map(w => w.done)), repairT);
    st.plan = { wheels, jackUp0: STEP_IN - 0.03, jackUp1: STEP_IN + 0.15, jackDown0: done + 0.08, jackDown1: done + 0.22, release: done + 0.36 };
    st.jackSound = [false, false];
    this.race.events.push({ type: 'jack', car: st.car, pos: this.boxPoint(st, 0, 0.3, 0) });
  }

  boxPoint(st, x, y, z, out = new THREE.Vector3()) { return out.set(x, y, z).applyMatrix4(st.boxM); }

  service(st) {
    const pl = st.plan, t = st.t;
    const up = smooth((t - pl.jackUp0) / (pl.jackUp1 - pl.jackUp0)), down = smooth((t - pl.jackDown0) / (pl.jackDown1 - pl.jackDown0));
    st.lift = 0.075 * up * (1 - down);
    if (!st.jackSound[1] && t > pl.jackDown0) { st.jackSound[1] = true; this.race.events.push({ type: 'jack', car: st.car, pos: this.boxPoint(st, 0, 0.3, 0) }); }
    const wheels = st.car.model.wheels;
    pl.wheels.forEach((w, k) => {
      // wheel guns: off, then on
      if (!w.gunned[0] && t > w.off0) { w.gunned[0] = true; this.race.events.push({ type: 'gun', car: st.car, pos: this.boxPoint(st, st.hubs[k].x, 0.4, st.hubs[k].z) }); }
      if (!w.gunned[1] && t > w.on0) { w.gunned[1] = true; this.race.events.push({ type: 'gun', car: st.car, pos: this.boxPoint(st, st.hubs[k].x, 0.4, st.hubs[k].z) }); }
      const hidden = t > w.pull0 && t < w.fit1;
      if (hidden !== st.wheelHidden[k]) { st.wheelHidden[k] = hidden; wheels[k].spin.visible = !hidden;
        if (hidden) st.car.model.setCompound(st.compound, k); // the old wheel is off: the next one is the new compound
      }
    });
    // fresh tyres once all four are on
    if (!st.newTyres && t > Math.max(...pl.wheels.map(w => w.fit1))) { st.newTyres = true; this.race.fitTyres(st.car, st.compound); }
  }

  stepCrewOnly(st) {
    // after the car has left: crew walks back, then everything is removed
    if (st.crewBack && st.time - st.crewBack > 3.6) { this.cleanup(st); st.done = true; }
  }

  cleanup(st) {
    if (st.props) { st.props.lamps.forEach(m => m.material.dispose()); this.group.remove(st.props.group); st.props = null; }
    const wheels = st.car.model.wheels;
    wheels.forEach((w, k) => { if (st.wheelHidden[k]) { w.spin.visible = true; st.wheelHidden[k] = false; } });
  }

  // ---- crew, tools and loose wheels ----
  makeProps(st) {
    const group = new THREE.Group();
    const wheelClone = k => {
      const src = st.car.model.wheels[k];
      const holder = new THREE.Group(); holder.scale.copy(src.group.scale);
      const sp = cloneLite(src.spin); sp.rotation.set(0, 0, 0); sp.visible = true;
      holder.add(sp); holder.visible = false; group.add(holder);
      return holder;
    };
    const guns = [0, 1, 2, 3].map(() => { const m = new THREE.Mesh(GUN_GEO, GUN_MAT); m.castShadow = true; group.add(m); return m; });
    const jack = () => {
      const j = new THREE.Group();
      const bar = new THREE.Mesh(JACK_GEO.bar, JACK_MAT); bar.castShadow = true;
      const cradle = new THREE.Mesh(JACK_GEO.cradle, JACK_MAT); cradle.castShadow = true;
      const wheelsJ = new THREE.Mesh(JACK_GEO.wheels, STAND_MAT);
      j.add(bar, cradle, wheelsJ); group.add(j);
      return { bar, cradle, wheels: wheelsJ };
    };
    // release lights on a stand facing the driver
    const light = new THREE.Group();
    const pole = new THREE.Mesh(LIGHT_GEO.pole, STAND_MAT); pole.position.y = 0.85;
    const head = new THREE.Mesh(LIGHT_GEO.head, STAND_MAT); head.position.y = 1.72;
    const lamps = [-0.15, 0, 0.15].map(x => {
      const m = new THREE.Mesh(LIGHT_GEO.lamp, new THREE.MeshStandardMaterial({ color: 0x220000, emissive: 0xff1a1a, emissiveIntensity: 0, toneMapped: false }));
      m.position.set(x, 1.72, -0.065); m.rotation.y = Math.PI; light.add(m); return m;
    });
    light.add(pole, head); group.add(light);
    light.position.copy(this.boxPoint(st, -1.55, 0, st.noseZ - 0.4)); light.quaternion.copy(st.boxQ);
    const [suit, helmet, trim] = crewColours(st.car.team);
    this.group.add(group);
    // crew members: per wheel gunner / off / on, 2 jacks, 2 stabilisers
    const gx = -(this.P.garageD - this.P.boxD) - 2.2;
    const crew = [];
    st.hubs.forEach((h, k) => {
      const sx = Math.sign(h.x) || 1, fz = h.z > 0 ? 1 : -1;
      crew.push({ role: 'gun', k, sx, fz, home: [gx - Math.random(), h.z + (Math.random() - 0.5) * 2], station: [h.x + sx * 0.92, h.z] });
      crew.push({ role: 'off', k, sx, fz, home: [gx - 1 - Math.random(), h.z + fz * 1.2], station: [h.x + sx * 1.45, h.z + fz * 0.55] });
      crew.push({ role: 'on', k, sx, fz, home: [gx - 1.5 - Math.random(), h.z - fz * 0.8], station: [h.x + sx * 2.05, h.z - fz * 0.55] });
    });
    crew.push({ role: 'fjack', home: [gx - 0.5, st.noseZ + 1], station: [0, st.noseZ + 0.75] });
    crew.push({ role: 'rjack', home: [gx - 0.5, st.tailZ - 1], station: [0, st.tailZ - 1.0] });
    for (const sx of [1, -1]) crew.push({ role: 'stab', sx, home: [gx - 1.2, (st.frontZ + st.rearZ) / 2], station: [sx * 1.2, (st.frontZ + st.rearZ) / 2 - 0.2] });
    crew.forEach((m, i) => { m.delay = 0.05 + (i % 6) * 0.1 + Math.random() * 0.25; m.walkPhase = Math.random() * 6; });
    // the wheels waiting in the crew's hands already carry the new compound
    const { model } = st.car, worn = st.car.tyre.compound;
    const oldW = [0, 1, 2, 3].map(wheelClone);
    model.setCompound(st.compound);
    const newW = [0, 1, 2, 3].map(wheelClone);
    model.setCompound(worn);
    st.props = { group, guns, fjack: jack(), rjack: jack(), lamps, light, crew, suit, helmet, trim, oldW, newW, deployT: 0 };
  }

  drawCrew(dt) {
    const cr = this.crew;
    cr.begin();
    for (const st of this.stops) {
      // the crew comes out as soon as its car is called in, and goes back in once it has left
      if (!st.props) this.makeProps(st);
      st.props.deployT += dt;
      if (!st.crewBack && ((st.phase === 'out' && st.r > st.sb + 14) || !st.car.pit)) st.crewBack = st.time;
      const far = this.viewer && this.crewRange < Infinity && this.boxPoint(st, 0, 0, 0, _far).distanceToSquared(this.viewer) > this.crewRange * this.crewRange;
      st.props.group.visible = !far;
      if (far) continue;
      this.animateCrew(st, dt);
    }
    cr.end();
  }

  // where a crew member stands, how, and what it holds, for the current moment of the stop
  memberState(st, m, t, tOut, approach) {
    const pl = st.plan, lift = st.lift, h = m.k !== undefined ? st.hubs[m.k] : null;
    const w = pl && m.k !== undefined ? pl.wheels[m.k] : null;
    const sx = m.sx || 1, fz = m.fz || 1;
    let x = m.station[0], z = m.station[1], p = STAND, fx = -sx, fzz = 0, wheel = null, jack = null, gunSpin = false, aim = null;
    const after = smooth(tOut / 0.5); // stepping back while the car leaves
    switch (m.role) {
      case 'gun':
        if (t < 0) p = blend(READY, KNEEL, approach);
        else if (t < 99) {
          p = { ...KNEEL };
          if (w && t > w.done && t < pl.release + 0.25) { p.armR = 2.9; p.spreadR = 0.15; p.elbowR = 0.1; } // hand up: wheel done
          gunSpin = !!w && ((t > w.off0 && t < w.off1) || (t > w.on0 && t < w.on1));
        } else { p = blend(KNEEL, STAND, after); x += sx * 0.5 * after; }
        if (t < 99 && approach > 0.5) aim = [h.x, h.y + lift, h.z];
        break;
      case 'off': {
        const drop = [h.x + sx * 1.7, h.z + fz * 1.35];
        if (!w || t < w.pull0) p = t < 0 ? READY : HOLD;
        else if (t < w.pull1) { const e = smooth((t - w.pull0) / (w.pull1 - w.pull0)); wheel = [h.x + sx * 0.55 * e, h.y + lift, h.z]; x = wheel[0] + sx * 0.6; z = h.z; p = HOLD; }
        else if (t < w.carry1) {
          const e = smooth((t - w.pull1) / (w.carry1 - w.pull1));
          wheel = [lerp(h.x + sx * 0.55, drop[0], e), lerp(h.y + lift, 0.36, e), lerp(h.z, drop[1], e)];
          x = wheel[0] + sx * 0.6; z = wheel[2]; p = walk(HOLD, (m.walkPhase += 0.15), 0.6);
        } else { wheel = [drop[0], 0.36, drop[1]]; x = drop[0] + sx * 0.6; z = drop[1]; p = STAND; }
        break;
      }
      case 'on': {
        const wait = [x - sx * 0.55, 0.42, z];
        if (!w || t < w.in0) { wheel = wait; p = HOLD; }
        else if (t < w.fit0) {
          const e = smooth((t - w.in0) / (w.in1 - w.in0));
          wheel = [lerp(wait[0], h.x + sx * 0.55, e), lerp(0.42, h.y + lift, e), lerp(wait[2], h.z, e)];
          x = wheel[0] + sx * 0.6; z = wheel[2]; p = HOLD;
        } else if (t < w.fit1) {
          const e = smooth((t - w.fit0) / (w.fit1 - w.fit0));
          wheel = [h.x + sx * 0.55 * (1 - e), h.y + lift, h.z]; x = wheel[0] + sx * 0.6; z = h.z; p = PUSH;
        } else { const e = t >= 99 ? 1 : smooth((t - w.fit1) / 0.4); x = lerp(h.x + sx * 0.6, m.station[0], e); z = lerp(h.z, m.station[1], e); p = STAND; }
        break;
      }
      case 'fjack': case 'rjack': {
        const front = m.role === 'fjack', sgn = front ? 1 : -1;
        fx = 0; fzz = -sgn;
        const cz = front ? st.frontZ + 0.55 : st.rearZ - 0.55;
        // while the car comes in they wait clear of its path (the rear one beside the car, the front one a
        // couple of metres ahead of the nose), and step in with the jack as soon as it has stopped
        const wait = front ? [0, st.noseZ + 1.8] : [-1.5, st.tailZ - 0.2];
        const inE = t < 0 ? 0 : t >= 99 ? 1 : smooth(t / STEP_IN);
        const bx = lerp(wait[0], m.station[0], inE);
        z = lerp(wait[1], m.station[1], inE);
        let side = 0;
        if (front && pl && t >= 0) side = t >= 99 ? 1 : smooth((t - pl.jackDown1 + 0.05) / 0.25);
        x = lerp(bx, -2.3, side);
        if (t < 0) { p = READY; if (!front) { fx = 1; fzz = 0; } } // the rear one faces the incoming car's side
        else if (side > 0) p = side < 1 ? walk(READY, (m.walkPhase += 0.2), 1) : STAND;
        else if (inE < 1) p = walk(READY, (m.walkPhase += 0.25), 1);
        else p = t < 99 ? PUSH : STAND;
        const held = [x, 0.1, z - sgn * 0.9], under = [0, 0.12 + lift * 1.6, cz];
        jack = t >= 0 && t < 99 && side < 0.3 ? held.map((v, i) => lerp(v, under[i], inE)) : held;
        break;
      }
      case 'stab':
        p = t < 0 ? READY : t < 99 ? PUSH : STAND;
        if (t >= 99) x += sx * 0.6 * after;
        break;
    }
    return { x, z, p, fx, fz: fzz, wheel, jack, gunSpin, aim };
  }

  animateCrew(st, dt) {
    const pr = st.props, cr = this.crew;
    const t = st.phase === 'service' ? st.t : st.phase === 'in' ? -1 : 99;
    const tOut = st.tOut ?? 0;
    const back = st.crewBack ? st.time - st.crewBack : -1;
    const approach = st.phase === 'in' ? smooth((14 - (st.sb - st.r)) / 12) : 1;
    const W = new THREE.Vector3(), H = new THREE.Vector3(), M = new THREE.Vector3();
    const world = (x, z, y = 0) => this.boxPoint(st, x, y, z, new THREE.Vector3());
    const WALK = 2.2;
    for (const m of pr.crew) {
      const s = this.memberState(st, m, t, tOut, approach);
      let { x, z, p, fx, fz, wheel, jack } = s;
      let carry = false;
      // walking out of the garage
      const outF = (pr.deployT - m.delay) / WALK;
      if (outF < 1) {
        const e = smooth(Math.max(0, outF));
        x = lerp(m.home[0], s.x, e); z = lerp(m.home[1], s.z, e);
        fx = s.x - m.home[0]; fz = s.z - m.home[1];
        if (outF > 0) { m.walkPhase += dt * 9; p = walk(m.role === 'on' ? HOLD : STAND, m.walkPhase, 0.9); } else p = STAND;
        carry = true;
      }
      // and back in once the car has gone
      if (back >= 0) {
        if (!m.backFrom) m.backFrom = m.cur ? [...m.cur] : [x, z];
        const f = (back - m.delay * 0.5) / WALK;
        if (f >= 1) { this.hideMember(pr, m); continue; }
        if (f > 0) {
          const e = smooth(f);
          x = lerp(m.backFrom[0], m.home[0], e); z = lerp(m.backFrom[1], m.home[1], e);
          fx = m.home[0] - m.backFrom[0]; fz = m.home[1] - m.backFrom[1];
          m.walkPhase += dt * 9; p = walk(m.role === 'off' ? HOLD : STAND, m.walkPhase, 0.9);
          carry = true;
        }
      }
      m.cur = [x, z];
      if (!carry) { // alive while waiting: breathing, small weight shifts
        const ph = st.time * 2.1 + m.walkPhase;
        p = { ...p, lean: p.lean + 0.03 * Math.sin(ph), armL: p.armL + 0.04 * Math.sin(ph * 0.7), armR: p.armR + 0.04 * Math.sin(ph * 0.8 + 1), nod: 0.05 * Math.sin(ph * 0.45) };
      }
      if (carry) {
        const len = Math.hypot(fx, fz) || 1, ux = fx / len, uz = fz / len;
        if (m.role === 'on' && back < 0) wheel = [x + ux * 0.5, 0.42, z + uz * 0.5];
        if (m.role === 'off' && back >= 0) wheel = [x + ux * 0.5, 0.42, z + uz * 0.5];
        if (jack) jack = [x + ux * 0.9, 0.1, z + uz * 0.9];
      }
      const pw = world(x, z);
      p = { ...p, x: pw.x, y: pw.y, z: pw.z, yaw: st.boxYaw + Math.atan2(fx, fz) };
      const hands = cr.add(p, pr.suit, pr.helmet, pr.trim);
      if (!hands) continue;
      H.copy(hands[0]).add(hands[1]).multiplyScalar(0.5);
      // wheels in hands / on the ground
      if (m.role === 'on' || m.role === 'off') {
        const obj = (m.role === 'on' ? pr.newW : pr.oldW)[m.k];
        obj.visible = !!wheel;
        if (wheel) { obj.position.copy(world(wheel[0], wheel[2], wheel[1])); obj.quaternion.copy(st.boxQ); }
      }
      if (m.role === 'gun') {
        const gun = pr.guns[m.k];
        gun.visible = true;
        gun.position.copy(H);
        if (s.aim && !carry) gun.lookAt(world(s.aim[0], s.aim[2], s.aim[1]));
        else { M.copy(H).add(W.set(Math.sin(p.yaw), -0.8, Math.cos(p.yaw))); gun.lookAt(M); }
        if (s.gunSpin) gun.rotateZ(Math.random() * Math.PI * 2);
      }
      if (jack) {
        const J = m.role === 'fjack' ? pr.fjack : pr.rjack;
        const c = world(jack[0], jack[2], jack[1]);
        J.cradle.visible = J.wheels.visible = J.bar.visible = true;
        J.cradle.position.copy(c); J.cradle.quaternion.copy(st.boxQ);
        J.wheels.position.copy(c); J.wheels.position.y -= 0.04; J.wheels.quaternion.copy(st.boxQ); J.wheels.rotateZ(Math.PI / 2);
        J.bar.position.copy(H).add(c).multiplyScalar(0.5);
        J.bar.scale.y = Math.max(0.1, H.distanceTo(c));
        J.bar.quaternion.setFromUnitVectors(W.set(0, 1, 0), M.copy(H).sub(c).normalize());
      }
    }
    // release lights: red while the crew works, green when the car is released
    const pl = st.plan;
    const lit = st.phase === 'service' ? (pl && st.t >= pl.release - 0.05 ? 'g' : 'r') : st.phase === 'out' && tOut < 1.2 ? 'g' : '';
    pr.lamps.forEach(m => {
      m.material.emissive.setHex(lit === 'g' ? 0x18ff4a : 0xff1a1a);
      m.material.emissiveIntensity = lit ? 6 : 0;
      m.material.color.setHex(lit === 'g' ? 0x0a3a12 : 0x220000);
    });
    pr.light.visible = back < 1.5;
  }

  hideMember(pr, m) {
    if (m.role === 'gun') pr.guns[m.k].visible = false;
    if (m.role === 'on') pr.newW[m.k].visible = false;
    if (m.role === 'off') pr.oldW[m.k].visible = false;
    if (m.role === 'fjack' || m.role === 'rjack') { const J = m.role === 'fjack' ? pr.fjack : pr.rjack; J.cradle.visible = J.wheels.visible = J.bar.visible = false; }
  }

  // broadcast-style camera on the box for the player's stop (outside views only)
  cinematic(car) {
    const st = car.pit;
    if (!st) return null;
    const near = (st.phase === 'in' && st.sb - st.r < 30) || st.phase === 'service' || (st.phase === 'out' && st.tOut < 1.1);
    if (!near) return null;
    return { pos: this.boxPoint(st, 5.6, 2.9, st.noseZ + 2.6), target: this.boxPoint(st, -0.4, 0.35, -0.3) };
  }
}
