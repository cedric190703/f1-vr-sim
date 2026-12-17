// 3D-printable steering wheel, column base and pedals — parametric model.
//   node hardware/wheel/build.mjs            writes hardware/wheel/stl/*.stl after checking every part
//   node hardware/wheel/build.mjs --check    checks only
// Millimetres. Assembly frame: z = axis of the wheel, +z towards the driver, y up, z = 0 at the rear of the back plate.
// The pedals have their own frame: y away from the driver, z up.
import { writeFileSync, mkdirSync } from 'node:fs';
import Module from 'manifold-3d';

const wasm = await Module(); wasm.setup();
const { Manifold, CrossSection } = wasm;
const OUT = new URL('./stl/', import.meta.url);

// ---------------- parameters worth changing ----------------
export const P = {
  bed: [220, 220, 250],       // smallest printer these parts must fit on
  fit: 0.2,                   // clearance per side between printed parts
  button: 12.2,               // hole for the push buttons (12 mm thread)
  bearing: { od: 22, w: 7, fit: 0.1 }, // 608
  lock: 91.7,                 // steering lock of the game, degrees each side (1.6 rad): real and virtual wheel turn 1:1
  stop: 94,                   // mechanical stop, just past the lock
  sensor: 23.5,               // side of the AS5600 board
  deskMax: 40,                // thickest desk the clamps take
};

// ---------------- helpers ----------------
const SEG = 64, rad = d => d * Math.PI / 180;
const box = (x0, x1, y0, y1, z0, z1) => Manifold.cube([x1 - x0, y1 - y0, z1 - z0]).translate([x0, y0, z0]);
const cyl = (x, y, z0, z1, r, r2 = r, n = SEG) => Manifold.cylinder(z1 - z0, r, r2, n).translate([x, y, z0]);
const along = (axis, m) => axis === 'x' ? m.rotate([0, 90, 0]) : axis === 'y' ? m.rotate([-90, 0, 0]) : m; // z axis -> axis
const hex = (x, y, z0, z1, af, rot = 0) => Manifold.cylinder(z1 - z0, af / Math.sqrt(3), af / Math.sqrt(3), 6).rotate([0, 0, rot]).translate([x, y, z0]);
const poly = pts => CrossSection.evenOdd([pts]); // either direction
const sweepX = (cs, x0, x1) => cs.extrude(x1 - x0).transform([0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, x0, 0, 0, 1]); // (y, z) profile along x
const slab = (cs, z0, z1) => cs.extrude(z1 - z0).translate([0, 0, z0]);
const union = (...l) => Manifold.union(l.flat());
const cut = (a, ...l) => a.subtract(union(...l));
const rrect = (x0, x1, y0, y1, r) => poly([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]).offset(-r, 'Round', 2, SEG).offset(r, 'Round', 2, SEG);
const mirrorX = m => m.mirror([1, 0, 0]);
const M = { m2: 1.8, m3: 3.3, m3tap: 2.7, m4: 4.4, m4tap: 3.5, m6tap: 5.5, m8: 8.4 }; // hole diameters; "tap": the screw cuts its thread

// engraved lettering: strokes on a 4 x 6 grid
const GLYPH = { A: '0,0 0,4 2,6 4,4 4,0|0,2.4 4,2.4', B: '0,0 0,6 3,6 4,5 4,4 3,3 0,3|3,3 4,2 4,1 3,0 0,0', C: '4,5 3,6 1,6 0,5 0,1 1,0 3,0 4,1', D: '0,0 0,6 2.6,6 4,4.6 4,1.4 2.6,0 0,0', E: '4,6 0,6 0,0 4,0|0,3 3,3', G: '4,5 3,6 1,6 0,5 0,1 1,0 3,0 4,1 4,3 2.4,3', H: '0,0 0,6|4,0 4,6|0,3 4,3', I: '2,0 2,6', K: '0,0 0,6|4,6 0,2.6|1.4,3.6 4,0', L: '0,6 0,0 4,0', M: '0,0 0,6 2,3 4,6 4,0', N: '0,0 0,6 4,0 4,6', O: '1,0 0,1 0,5 1,6 3,6 4,5 4,1 3,0 1,0', P: '0,0 0,6 3,6 4,5 4,4 3,3 0,3', R: '0,0 0,6 3,6 4,5 4,4 3,3 0,3|2,3 4,0', S: '4,5 3,6 1,6 0,5 0,4 1,3 3,3 4,2 4,1 3,0 1,0 0,1', T: '2,0 2,6|0,6 4,6', U: '0,6 0,1 1,0 3,0 4,1 4,6', V: '0,6 2,0 4,6', W: '0,6 1,0 2,3 3,0 4,6', X: '0,0 4,6|0,6 4,0' };
function text(str, cx, cy, h, stroke) { // -> CrossSection
  const k = h / 6, adv = 4 * k + stroke + 0.9 * k, parts = [];
  [...str].forEach((ch, i) => {
    const ox = cx + (i - (str.length - 1) / 2) * adv - 2 * k, oy = cy - h / 2;
    for (const s of (GLYPH[ch] || '').split('|').filter(Boolean)) {
      const pts = s.split(' ').map(q => q.split(',').map(Number)).map(([a, b]) => [ox + a * k, oy + b * k]);
      for (let j = 1; j < pts.length; j++) {
        const dots = [pts[j - 1], pts[j]].map(q => CrossSection.circle(stroke / 2, 12).translate(q));
        parts.push(CrossSection.hull(dots));
      }
    }
  });
  return CrossSection.union(parts);
}

// ---------------- wheel ----------------
const W = { back: 5, front: 37, wall: 3, face: 4, tongueY: 44, boltX: 67, tongueTop: 24.8 };
const outline = poly([[78, -56], [78, 56], [66, 66], [-66, 66], [-78, 56], [-78, -56], [-58, -66], [58, -66]]).offset(-4, 'Round', 2, SEG).offset(4, 'Round', 2, SEG);
// position, label; the number is the gamepad button sent by the firmware (see apex_wheel.ino)
export const BUTTONS = [
  [-62, 22, 'DRS'], [-62, 0, 'BOX'], [-62, -22, 'LOOK'], [62, 22, 'CAM'], [62, 0, 'AUTO'], [62, -22, 'VIEW'],
  [-38, 46, 'RESET'], [38, 46, 'PAUSE'], [-38, -46, 'MUTE'], [38, -46, 'HUD'],
];
const sockets = f => [1, -1].flatMap(sx => [1, -1].map(sy => f(sx, sy * W.tongueY)));

function hub() {
  const inner = outline.offset(-W.wall, 'Round', 2, SEG);
  let m = slab(outline, W.back, W.front).subtract(slab(inner, W.back - 1, W.front - W.face));
  // sockets for the tongues of the grips; the block above holds the captive nut
  m = union(m, sockets((sx, y) => { const b = box(53, 77, y - 13.2, y + 13.2, W.back, W.front - 1); return sx > 0 ? b : mirrorX(b); }));
  m = cut(m, sockets((sx, y) => {
    const s = union(box(56 - P.fit, 90, y - 10 - P.fit, y + 10 + P.fit, W.back - 1, W.tongueTop + 0.2), cyl(W.boltX, y, 0, 32.5, M.m4 / 2), hex(W.boltX, y, 20, W.tongueTop + 3.6, 7.3));
    return sx > 0 ? s : mirrorX(s);
  }));
  m = cut(m, BUTTONS.map(([x, y]) => cyl(x, y, 20, 50, P.button / 2)));
  // engraved labels, name and frame
  const d = 0.6, ink = [];
  for (const [x, y, t] of BUTTONS) ink.push(text(t, x, y + (Math.abs(y) > 40 ? Math.sign(y) * 12 : -10.6), 3.6, 0.75));
  ink.push(text('APEX GP', 0, 2, 11, 2));
  const fr = rrect(-44, 44, -26, 30, 5); ink.push(fr.subtract(fr.offset(-1.2, 'Round', 2, SEG)));
  return cut(m, slab(CrossSection.union(ink), W.front - d, W.front + 1));
}

const GRIP = [[92, 48], [112, 47], [123, 36], [127, 12], [126, -12], [119, -36], [108, -46], [92, -47]];
function grip(right = true) { // octagonal section, so that it prints flat without supports
  const z0 = W.back, z1 = 33, r = 15, c = 7;
  const bead = ([x, y]) => union(cyl(x, y, z0, z0 + c, r - c, r), cyl(x, y, z0 + c, z1 - c, r), cyl(x, y, z1 - c, z1, r, r - c)).hull();
  // smooth the path, then hull bead after bead
  let pts = GRIP; for (let k = 0; k < 3; k++) pts = [pts[0], ...pts.slice(1).flatMap((q, i) => { const p = pts[i]; return [[p[0] * 0.75 + q[0] * 0.25, p[1] * 0.75 + q[1] * 0.25], [p[0] * 0.25 + q[0] * 0.75, p[1] * 0.25 + q[1] * 0.75]]; }), pts[pts.length - 1]];
  const beads = pts.map(bead);
  let m = union(beads.slice(1).map((b, i) => Manifold.hull([beads[i], b])));
  m = m.subtract(box(0, 78.3, -100, 100, -10, 60));
  // thumb rests and finger grooves
  m = cut(m, [26, 4, -18].map(y => Manifold.sphere(16, 64).translate([98.5, y, (z0 + z1) / 2])));
  for (const y of [W.tongueY, -W.tongueY]) m = cut(union(m, box(56, 84, y - 10, y + 10, z0, W.tongueTop)), cyl(W.boltX, y, 0, 40, M.m4 / 2));
  return right ? m : mirrorX(m);
}

const PADDLE = { x: 44, z: -18, w: 13, t: 6 };
const SWITCH = { x0: 53, x1: 73, y: 3.2 };
function backPlate() {
  let m = slab(outline, 0, W.back);
  const side = [];
  for (const y of [-18.4, 13.4]) side.push(Manifold.hull([box(38, 50, y, y + 5, -1, 1), along('y', cyl(0, 0, 0, 5, 5)).translate([PADDLE.x, y, PADDLE.z])]));
  side.push(box(SWITCH.x0 - 1, SWITCH.x1 + 1, SWITCH.y + 0.1, SWITCH.y + 4.1, -9, 1));         // the microswitch is screwed on this wall
  m = union(m, side, side.map(mirrorX));
  const holes = [along('y', cyl(0, 0, -30, 30, M.m3 / 2)).translate([PADDLE.x, 0, PADDLE.z])];
  for (const x of [58.25, 67.75]) holes.push(Manifold.hull([-2, -5].map(z => along('y', cyl(0, 0, -1, 8, 1.1, 1.1, 24)).translate([x, SWITCH.y, z])))); // M2, slotted for adjustment
  for (const y of [W.tongueY, -W.tongueY]) holes.push(cyl(W.boltX, y, -1, 10, M.m4 / 2));
  holes.push(cyl(56, -9, -1, 1.5, 3.2));                                                          // return spring (ballpoint pen)
  for (const a of [45, 135]) holes.push(cyl(23 * Math.cos(rad(a)), 23 * Math.sin(rad(a)), -1, 10, M.m4 / 2), cyl(23 * Math.cos(rad(a)), -23 * Math.sin(rad(a)), -1, 10, M.m4 / 2));
  m = cut(m, holes, holes.map(mirrorX), cyl(0, 0, -1, 10, 8));
  return m;
}

function paddle(right = true) {
  const { x, z, w, t } = PADDLE, z0 = z - t / 2, z1 = z + t / 2;
  const shape = CrossSection.union([
    poly([[31, -w], [76, -w], [84, -30], [100, -32], [106, -26], [107, 26], [100, 34], [84, 30], [76, w], [31, w]]).offset(-3, 'Round', 2, SEG).offset(3, 'Round', 2, SEG),
  ]);
  let m = union(slab(shape, z0, z1), along('y', cyl(0, 0, -w, w, 4.8)).translate([x, 0, z]).intersect(box(0, 100, -50, 50, z - 9, z1)));   // flat front: it prints on it
  m = cut(m, along('y', cyl(0, 0, -30, 30, M.m3 / 2)).translate([x, 0, z]),
    cyl(35, 0, z0 - 1, z1 + 1, M.m3tap / 2),                            // M3 screw against the plate: sets the rest position
    cyl(56, -9, z1 - 1.5, z1 + 1, 3.2),
    box(87, 99, -22, 22, z0 - 1, z0 + 1.2).subtract(union([-18, -9, 0, 9, 18].map(y => box(80, 110, y - 2.2, y + 2.2, z0 - 2, z0 + 2))))); // finger ridges
  return right ? m : mirrorX(m);
}

// ---------------- column and base ----------------
// M8 x 80 bolt: head in the column, then boss, bearing, spacer, bearing, washer, nut, magnet cap
const C = { z: -55, r: 34, t: 8, head: 12, gap: 2 };                    // rear flange of the column
const H = { front: C.z - C.gap, lip: 3, wall: 10, cavity: 32 };
H.b1 = H.front - H.lip; H.inner = H.front - H.wall; H.b2 = H.inner - H.cavity; H.rear = H.b2 - H.wall;
const PIN = { r: 26, d: 6 }, POST = { r: 27 }, ANCHOR = [30, -50];
const COVER = { depth: 24.4, wall: 3 }, PICO = [14, -29];
export const AXLE = { tip: C.z + C.head - 80, nut: H.rear + H.lip - 9.6 };

function column() {
  let m = union(cyl(0, 0, C.z, C.z + C.t, C.r), cyl(0, 0, C.z, 0, 15), cyl(0, 0, -21, -6, 15, 30), cyl(0, 0, -6, 0, 30), cyl(0, 0, H.b1, C.z, 5.6));
  const holes = [cyl(0, 0, -90, 5, M.m8 / 2), hex(0, 0, C.z + C.head, C.z + C.head + 6, 13.3), cyl(0, 0, C.z + C.head + 5.5, 5, 10.5),
    box(-6, 6, 0, 40, -38, -24)];                                       // window for the cable
  for (const a of [45, 135, 225, 315]) { const x = 23 * Math.cos(rad(a)), y = 23 * Math.sin(rad(a)); holes.push(cyl(x, y, -30, 5, M.m4 / 2), hex(x, y, -40, -6, 7.3, a)); } // the nuts are held by their pockets
  holes.push(cyl(0, PIN.r, C.z - 1, 0, M.m6tap / 2).intersect(box(-9, 9, 0, 60, C.z - 1, C.z + C.t + 1)), cyl(0, -POST.r, C.z - 1, C.z + C.t + 1, M.m6tap / 2));
  return cut(m, holes);
}

const X0 = 45, Y0 = -60, Y1 = 35, CORNERS = [[X0 - 8, Y1 - 8], [-X0 + 8, Y1 - 8], [X0 - 8, Y0 + 14], [-X0 + 8, Y0 + 14]];
const shell = rrect(-X0, X0, Y0, Y1, 6);
function housing() {
  const foot = rrect(-85, 85, Y0, Y0 + 8, 2), cavity = shell.offset(-5, 'Round', 2, SEG);
  let m = union(slab(CrossSection.union([shell, foot]), H.b2, H.front));
  m = cut(m, slab(cavity, H.b2 - 1, H.inner));
  m = union(m, CORNERS.map(([x, y]) => cyl(x, y, H.b2, H.inner + 1, 6.5)));
  const a = P.stop, arc = []; // groove for the stop bolt
  const gr = PIN.d / 2 + 0.5;
  // the groove ends where the bolt touches at the stop angle
  const end = a - Math.asin(0.5 / PIN.r) * 180 / Math.PI + 1.1;
  for (let k = 0; k < 48; k++) { const p = [k, k + 1].map(q => rad(90 - end + q * 2 * end / 48)).map(t => CrossSection.circle(gr, 24).translate([PIN.r * Math.cos(t), PIN.r * Math.sin(t)])); arc.push(CrossSection.hull(p)); }
  return cut(m, cyl(0, 0, H.inner - 1, H.b1, P.bearing.od / 2 + P.bearing.fit), cyl(0, 0, H.b1 - 1, H.front + 1, 9.5), slab(CrossSection.union(arc), H.front - 7, H.front + 1),
    CORNERS.map(([x, y]) => cyl(x, y, H.b2 - 1, H.b2 + 18, M.m4tap / 2)), [1, -1].map(s => cyl(s * ANCHOR[0], ANCHOR[1], H.inner - 1, H.front + 1, M.m6tap / 2)));
}
function rearPlate() {
  return cut(slab(shell, H.rear, H.b2), cyl(0, 0, H.rear + H.lip, H.b2 + 1, P.bearing.od / 2 + P.bearing.fit), cyl(0, 0, H.rear - 1, H.b2, 9.5), CORNERS.map(([x, y]) => cyl(x, y, H.rear - 1, H.b2 + 1, M.m4 / 2)));
}
const spacer = () => cut(cyl(0, 0, H.b2, H.inner + H.wall - H.lip - P.bearing.w, 6), cyl(0, 0, H.b2 - 1, H.front, M.m8 / 2));
function magnetCap() { // pushed on the end of the axle; 6 x 2.5 mm diametric magnet outside
  const end = AXLE.tip - 3.5;
  return cut(cyl(0, 0, end, AXLE.nut - 0.5, 6.5), cyl(0, 0, AXLE.tip, 0, 4.05), cyl(0, 0, end - 1, end + 2.5, 3.05));
}
function cover() { // sensor and Raspberry Pi Pico
  const z1 = H.rear, floor = z1 - COVER.depth, z0 = floor - COVER.wall, q = P.sensor / 2;
  let m = cut(slab(shell, z0, z1), slab(shell.offset(-3, 'Round', 2, SEG), floor, z1 + 1));
  m = union(m, CORNERS.map(([x, y]) => cyl(x, y, z0, z1, 5.5)),
    box(-q - 2, q + 2, -q - 2, q + 2, floor - 1, floor + 3.2),                                       // frame of the sensor board
    [-1, 1].flatMap(a => [-1, 1].map(b => cyl(PICO[0] + a * 23.5, PICO[1] + b * 5.7, floor - 1, floor + 4, 1.9).add(cyl(PICO[0] + a * 23.5, PICO[1] + b * 5.7, floor, floor + 6, 0.95))))); // Pico posts (47 x 11.4)
  m = cut(m, box(-q, q, -q, q, floor + 1.6, 0), box(-q + 3, q - 3, -q - 5, q + 5, floor + 1.6, 0),
    box(39, 60, PICO[1] - 6, PICO[1] + 6, floor + 1, floor + 12),                                                    // USB plug
    CORNERS.map(([x, y]) => cyl(x, y, z0 - 1, z1 + 1, M.m4 / 2)),
    [8, -12].map(y => along('x', cyl(0, 0, -60, -30, 3.4)).translate([0, y, floor + 10])),           // pedal cables
    along('y', cyl(0, 0, 20, 60, 3.6)).translate([0, 0, floor + 12]),                               // wheel cable
    [-9, 9].map(x => box(x - 1.2, x + 1.2, 20, 60, floor + 10, floor + 14)));                       // and its cable tie
  return m;
}

// desk clamp: prints on its side
function clamp() {
  const open = P.deskMax + 8 + 12, t = 16;
  const prof = poly([[0, 0], [58, 0], [58, t - 4], [t, t], [t, t + open], [58, t + open + 2], [58, 2 * t + open], [0, 2 * t + open]]).offset(-2, 'Round', 2, SEG).offset(2, 'Round', 2, SEG)
    .add(poly([[t - 2, t - 2], [t + 9, t - 2], [t - 2, t + 9]]));
  const b = along('y', cyl(0, 0, -5, t + 8, M.m8 / 2)).translate([42, 0, 11]);
  const n = along('y', hex(0, 0, t - 10.6, t + 5, 13.3, 30)).translate([42, 0, 11]);
  return cut(slab(prof, 0, 22), b, n);
}
const knob = () => cut(union(cyl(0, 0, 0, 12, 14), Array.from({ length: 6 }, (_, k) => cyl(13 * Math.cos(rad(k * 60)), 13 * Math.sin(rad(k * 60)), 0, 12, 5))), hex(0, 0, 6, 13, 13.2), cyl(0, 0, -1, 13, M.m8 / 2));
const pad = () => cut(cyl(0, 0, 0, 8, 12, 11), cyl(0, 0, 3, 9, 4.3));

// ---------------- pedals (two identical units) ----------------
const D = { pivot: 30, rest: -20, full: 4, half: 15, len: 112, th: 9, spring: 46, sensorR: 20 };
// turns an arm built upright to its angle (negative = towards the driver)
export const pedalAt = (m, a) => m.translate([0, 0, -D.pivot]).rotate([-a, 0, 0]).translate([0, 0, D.pivot]);
const cylX = (y, z, x0, x1, r, n = SEG) => along('x', cyl(0, 0, x0, x1, r, r, n)).translate([0, y, z]);
const cylY = (x, z, y0, y1, r, n = SEG) => along('y', cyl(0, 0, y0, y1, r, r, n)).translate([x, 0, z]);

function pedalArm() {
  const { pivot: p, half: h, th } = D;
  let m = union(Manifold.hull([cylX(0, p, -h, h, 13), box(-h, h, -th, th, p + 20, p + 21)]), box(-h, h, -th, th, p + 20, p + D.len));
  // toe that rests on the base: built in the rest pose, then turned upright
  m = union(m, pedalAt(box(-h, h, -17, -3, 6.15, p - 4), -D.rest));
  const mid = (D.rest + D.full) / 2; // the sensor is between the two magnets half-way through the travel
  const mags = [-1, 1].map(s => { const a = rad(-mid) + s * 4.6 / D.sensorR; return cylX(D.sensorR * Math.sin(a), p + D.sensorR * Math.cos(a), h - 5, h + 1, 3.05); });
  return cut(m, cylX(0, p, -40, 40, M.m8 / 2), mags, cylY(0, p + D.spring, th - 3, th + 5, 7.3),
    [78, 102].map(z => union(cylY(0, p + z, -40, 40, M.m4 / 2), along('y', hex(0, 0, 0, 10, 7.3, 30)).translate([0, th - 5, p + z]))));
}
function pedalBase() {
  const { pivot: p, half: h } = D, e0 = h + 0.6, e1 = e0 + 12;
  let m = slab(rrect(-42, 42, -40, 82, 6), 0, 6);
  const ear = x => Manifold.hull([box(x, x + 12, -18, 18, 0, 8), cylX(0, p + 20, x, x + 12, 13)]);
  const wall = sweepX(poly([[14, 0], [14, 44], [11.4, 56], [11.4, 62], [34, 62], [34, 92], [46, 92], [76, 0]]), -h, h); // end stop and spring seat
  m = union(m, ear(e0), ear(-e1), wall);
  return cut(m, cylX(0, p, -50, 50, M.m8 / 2), cylY(0, p + D.spring, 30, 37, 7.3),
    box(e0 - 1, e0 + 3, -2.4, 2.4, p + D.sensorR - 1.9, p + D.sensorR + 1.9), cylX(0, p + D.sensorR, e0, e1 + 1, 2),   // Hall sensor, its wires go out through the ear
    [[-35, -33], [35, -33], [-35, 75], [35, 75]].map(([x, y]) => union(cyl(x, y, -1, 10, 2.7), cyl(x, y, 3.2, 10, 2.7, 6.5))));
}
function pedalFace() {
  const t = 6, p = D.pivot;
  let m = slab(rrect(-30, 30, 62, 124, 8), 0, t);
  m = cut(m, [78, 102].map(y => union(cyl(0, y, -1, 10, M.m4 / 2), cyl(0, y, t - 2.6, t + 0.1, 2.2, 4.6))));
  m = union(m, [68, 90, 113, 119].map(y => box(-22, 22, y - 1, y + 1, t - 1, t + 1.6)));
  return m.rotate([90, 0, 0]).translate([0, -D.th, p]);
}

// ---------------- parts: shape in the assembly, how it lies on the print bed ----------------
const flipX = [180, 0, 0];
export const PARTS = {
  wheel_hub: { m: hub(), bed: flipX, qty: 1, group: 'rot', note: 'face down' },
  wheel_grip_right: { m: grip(true), qty: 1, group: 'rot', note: 'flat side down' },
  wheel_grip_left: { m: grip(false), qty: 1, group: 'rot', note: 'flat side down' },
  wheel_back_plate: { m: backPlate(), bed: flipX, qty: 1, group: 'rot', note: 'brackets up' },
  paddle_right: { m: paddle(true), qty: 1, bed: flipX, group: 'rot', note: 'flat side down' },
  paddle_left: { m: paddle(false), qty: 1, bed: flipX, group: 'rot', note: 'as the right one' },
  column: { m: column(), qty: 1, group: 'rot', note: 'large disc down, on a brim' },
  magnet_cap: { m: magnetCap(), qty: 1, group: 'rot', note: 'magnet pocket down' },
  bearing_spacer: { m: spacer(), qty: 1, group: 'rot', note: 'upright' },
  base_housing: { m: housing(), bed: flipX, qty: 1, group: 'fix', note: 'front face down' },
  base_rear_plate: { m: rearPlate(), qty: 1, group: 'fix', note: 'bearing seat up' },
  base_cover: { m: cover(), qty: 1, group: 'fix', note: 'open side up' },
  desk_clamp: { m: clamp(), qty: 2, group: 'desk', note: 'on its side' },
  clamp_knob: { m: knob(), qty: 2, group: 'desk', note: 'hexagon up' },
  clamp_pad: { m: pad(), qty: 2, group: 'desk', note: 'hole up' },
  pedal_base: { m: pedalBase(), qty: 2, group: 'pedal', note: 'plate down' },
  pedal_arm: { m: pedalArm(), bed: [0, 90, 0], qty: 2, group: 'pedal', note: 'on its side, magnet holes up' },
  pedal_face: { m: pedalFace(), bed: [-90, 0, 0], qty: 2, group: 'pedal', note: 'ribs up' },
};
// bought parts, for the collision check and the pictures
const ringC = (z0, z1, r, ri) => cut(cyl(0, 0, z0, z1, r), cyl(0, 0, z0 - 1, z1 + 1, ri));
export const HARDWARE = {
  axle: { group: 'rot', m: union(hex(0, 0, C.z + C.head, C.z + C.head + 5.3, 13), cyl(0, 0, AXLE.tip, C.z + C.head, 4)) },
  nut: { group: 'rot', m: union(ringC(H.rear + H.lip - 1.6, H.rear + H.lip, 8, 4), cut(hex(0, 0, AXLE.nut, H.rear + H.lip - 1.6, 13), cyl(0, 0, -200, 0, 4))) },
  bearings: { group: 'bearing', m: union(ringC(H.b1 - 7, H.b1, 11, 4), ringC(H.rear + H.lip, H.rear + H.lip + 7, 11, 4)) },
  stop_bolt: { group: 'rot', m: union(cyl(0, PIN.r, C.z + C.t - 14.4, C.z + C.t + 1.6, 3), cyl(0, PIN.r, C.z + C.t + 1.6, C.z + C.t + 6, 5.5)) },
  elastic_post: { group: 'rot', m: union(cyl(0, -POST.r, C.z, C.z + 25, 3), cyl(0, -POST.r, C.z + 25, C.z + 29, 5.5)) },
  anchors: { group: 'fix', m: union([1, -1].map(s => union(cyl(s * ANCHOR[0], ANCHOR[1], H.inner, H.inner + 30, 3), cyl(s * ANCHOR[0], ANCHOR[1], H.inner + 30, H.inner + 34, 5.5)))) },
  buttons: { group: 'rot', m: union(BUTTONS.map(([x, y]) => union(cyl(x, y, 14, 37, 5.9), cyl(x, y, 37, 39, 7.5), cyl(x, y, 39, 42, 4.5)))) },
  switches: { group: 'rot', m: (() => { const s = box(SWITCH.x0, SWITCH.x1, -SWITCH.y, SWITCH.y, -10.2, 0); return union(s, mirrorX(s)); })() },
  sensor: { group: 'fix', m: union(box(-11.5, 11.5, -11.5, 11.5, H.rear - COVER.depth + 1.6, H.rear - COVER.depth + 3.2), box(-2.5, 2.5, -2, 2, H.rear - COVER.depth + 3.2, H.rear - COVER.depth + 4.95)) },
  pico: { group: 'fix', m: cut(box(PICO[0] - 25.5, PICO[0] + 25.5, PICO[1] - 10.5, PICO[1] + 10.5, H.rear - COVER.depth + 4, H.rear - COVER.depth + 5), [-1, 1].flatMap(a => [-1, 1].map(b => cyl(PICO[0] + a * 23.5, PICO[1] + b * 5.7, -200, 0, 1.05)))).add(box(PICO[0] + 21, PICO[0] + 26.8, PICO[1] - 4, PICO[1] + 4, H.rear - COVER.depth + 5, H.rear - COVER.depth + 7.8)) },
};
export { D as PEDAL, H as HOUSING, P as PARAMS };

// ---------------- checks ----------------
const hit = (a, b) => a.intersect(b).volume();
function check() {
  const problems = [], rows = [], say = (ok, t) => { if (!ok) problems.push(t); };
  const all = { ...PARTS, ...HARDWARE };
  for (const [n, p] of Object.entries(PARTS)) {
    const b = p.m.rotate(p.bed || [0, 0, 0]).boundingBox(), s = [0, 1, 2].map(i => b.max[i] - b.min[i]);
    const flat = (a, c) => (a[0] <= c[0] && a[1] <= c[1]) || (a[1] <= c[0] && a[0] <= c[1]);
    say(p.m.status() === 'NoError', `${n}: ${p.m.status()}`);
    say(p.m.decompose().filter(q => Math.abs(q.volume()) > 1).length === 1, `${n}: more than one piece`);
    say(flat(s, P.bed) && s[2] <= P.bed[2], `${n}: ${s.map(Math.round)} does not fit the bed`);
    rows.push({ part: n, qty: p.qty, size: s.map(v => v.toFixed(0)).join(' × '), 'cm³': +(p.m.volume() / 1000).toFixed(1) });
  }
  // neighbours must not overlap (0.5 mm³ of numerical noise allowed)
  const names = Object.keys(all).filter(n => ['rot', 'fix', 'bearing'].includes(all[n].group));
  const tapped = new Set(['column|stop_bolt', 'column|elastic_post', 'base_housing|anchors']); // screws that cut their thread
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
    const v = hit(all[names[i]].m, all[names[j]].m);
    if (!tapped.has(names[i] + '|' + names[j])) say(v < 0.5, `${names[i]} overlaps ${names[j]} by ${v.toFixed(1)} mm³`);
  }
  // turning: nothing touches between the locks, and the bolt reaches the end of its groove just after
  const rot = Object.values(all).filter(p => p.group === 'rot').map(p => p.m), R = union(rot), F = union(Object.values(all).filter(p => p.group === 'fix').map(p => p.m));
  const turn = a => hit(R.rotate([0, 0, a]), F);
  for (let a = -90; a <= 90; a += 15) say(turn(a) < 0.5, `wheel touches the base at ${a}°`);
  for (const a of [P.lock, -P.lock]) say(turn(a) < 0.5, `wheel touches the base at the steering lock (${a}°)`);
  let stop = P.lock; while (turn(stop) < 0.5 && stop < 130) stop += 0.1;
  say(stop < P.lock + 6, `no mechanical stop (${stop.toFixed(1)}°)`);
  // paddles: 10 mm of travel at the finger without touching anything but the switch lever
  const solid = union(['wheel_hub', 'wheel_grip_right', 'wheel_back_plate', 'column', 'switches'].map(n => all[n].m));
  const pad = a => PARTS.paddle_right.m.translate([-PADDLE.x, 0, -PADDLE.z]).rotate([0, -a, 0]).translate([PADDLE.x, 0, PADDLE.z]);
  let travel = 0; while (hit(pad(travel), solid) < 0.5 && travel < 40) travel += 0.5;
  const mm = Math.sin(rad(travel)) * 60; say(mm > 8, `paddle travel only ${mm.toFixed(1)} mm`);
  // pedals: free between rest and full, stopped beyond both
  const arm = union(PARTS.pedal_arm.m, PARTS.pedal_face.m), base = PARTS.pedal_base.m;
  for (let a = D.rest; a <= D.full; a += 2) { const v = hit(pedalAt(arm, a), base); say(v < 0.5, `pedal touches its base at ${a}° (${v.toFixed(1)} mm³)`); }
  say(hit(pedalAt(arm, D.rest - 2), base) > 0.5, 'pedal has no rest stop'); say(hit(pedalAt(arm, D.full + 2), base) > 0.5, 'pedal has no end stop');
  const gap = (AXLE.tip - 3.5) - (H.rear - COVER.depth + 4.95); say(gap > 0.5 && gap < 2.5, `magnet to sensor: ${gap.toFixed(2)} mm (0.5–2.5 wanted)`);
  console.table(rows);
  console.log(`mechanical stop ${stop.toFixed(1)}° · paddle travel ${mm.toFixed(1)} mm · magnet–sensor gap ${gap.toFixed(2)} mm · plastic ${Object.values(PARTS).reduce((s, p) => s + p.qty * p.m.volume() / 1000, 0).toFixed(0)} cm³ if solid`);
  return problems;
}

function stl(m) {
  const g = m.getMesh(), n = g.numProp, v = g.vertProperties, t = g.triVerts, buf = Buffer.alloc(84 + t.length / 3 * 50);
  buf.write('APEX GP wheel', 0); buf.writeUInt32LE(t.length / 3, 80);
  for (let k = 0, o = 84; k < t.length; k += 3, o += 50) {
    const q = [0, 1, 2].map(i => [0, 1, 2].map(a => v[t[k + i] * n + a])), u = [0, 1, 2].map(a => q[1][a] - q[0][a]), w = [0, 1, 2].map(a => q[2][a] - q[0][a]);
    const c = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...c) || 1;
    [...c.map(x => x / l), ...q.flat()].forEach((x, i) => buf.writeFloatLE(x, o + i * 4));
  }
  return buf;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const problems = check();
  if (problems.length) { console.error('\n✗ ' + problems.join('\n✗ ')); process.exit(1); }
  console.log('✓ every part is watertight, fits the bed and moves freely');
  if (!process.argv.includes('--check')) {
    mkdirSync(OUT, { recursive: true });
    for (const [n, p] of Object.entries(PARTS)) {
      const m = p.m.rotate(p.bed || [0, 0, 0]), b = m.boundingBox();
      writeFileSync(new URL(n + '.stl', OUT), stl(m.translate([-(b.min[0] + b.max[0]) / 2, -(b.min[1] + b.max[1]) / 2, -b.min[2]])));
    }
    console.log(`${Object.keys(PARTS).length} files written to hardware/wheel/stl`);
  }
}
