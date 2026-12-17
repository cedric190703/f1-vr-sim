// Procedural modern open-wheel race car model.
// Origin: centre of gravity projected on the ground. +Z forward, +Y up, +X = car's left.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { carbonTexture, tyreTexture, numberTexture } from './textures.js';
import { CAR } from './physics.js';
import { hasRealCar, buildRealCar } from './realcar.js';

// 2026 grid — real 3D models (see src/realcar.js); colours are used for the HUD, menu and helmets
export const TEAMS = [
  { name: 'Ferrari', base: '#dc0000', accent: '#fff200', num: 16, model: 'ferrari' },
  { name: 'McLaren', base: '#ff8000', accent: '#47c7fc', num: 4, model: 'mclaren' },
  { name: 'Red Bull Racing', base: '#1b2a5c', accent: '#e8002d', num: 1, model: 'redbull' },
  { name: 'Mercedes', base: '#c6c9cc', accent: '#00d7b6', num: 63, model: 'mercedes' },
  { name: 'Aston Martin', base: '#00594f', accent: '#cedc00', num: 14, model: 'astonmartin' },
  { name: 'Audi', base: '#b7b9bc', accent: '#e2001a', num: 27, model: 'audi' },
  { name: 'Williams', base: '#00a0de', accent: '#041e42', num: 23, model: 'williams' },
  { name: 'Haas', base: '#f2f2f2', accent: '#e6002b', num: 31, model: 'haas' },
  { name: 'Cadillac', base: '#111111', accent: '#d9d9d9', num: 11, model: 'cadillac' },
];

export const EYE = new THREE.Vector3(0, 0.80, -0.16); // driver eye position in car space

let shared = null;
function sharedMats() {
  if (shared) return shared;
  const carbon = carbonTexture();
  carbon.repeat.set(6, 6);
  shared = {
    carbon: new THREE.MeshPhysicalMaterial({ color: 0x0e0e11, map: carbon, roughness: 0.5, metalness: 0.1, clearcoat: 0.4, clearcoatRoughness: 0.25, envMapIntensity: 0.45 }),
    black: new THREE.MeshStandardMaterial({ color: 0x0c0c0e, roughness: 0.6, metalness: 0.1 }),
    halo: new THREE.MeshPhysicalMaterial({ color: 0x1b1c1f, roughness: 0.45, metalness: 0.3, clearcoat: 0.6, clearcoatRoughness: 0.3 }),
    rim: new THREE.MeshStandardMaterial({ color: 0x1a1a1c, roughness: 0.35, metalness: 0.85 }),
    metal: new THREE.MeshStandardMaterial({ color: 0x8a8d92, roughness: 0.3, metalness: 1 }),
    mirror: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.02, metalness: 1 }),
    visor: new THREE.MeshPhysicalMaterial({ color: 0x111111, roughness: 0.05, metalness: 0.9, clearcoat: 1 }),
    glove: new THREE.MeshStandardMaterial({ color: 0x202020, roughness: 0.9 }),
    tyres: {},
  };
  return shared;
}
function tyreMat(compound) {
  const s = sharedMats();
  if (!s.tyres[compound]) {
    const col = { soft: '#e10600', medium: '#ffd100', hard: '#f0f0f0' }[compound];
    s.tyres[compound] = new THREE.MeshStandardMaterial({ map: tyreTexture(col), roughness: 0.85, metalness: 0 });
  }
  return s.tyres[compound];
}

// ---------- geometry helpers ----------
// superellipse loft along Z. sections: {z, w, ht, hb, y, p}
function loft(sections, segs = 28) {
  const rows = sections.length, cols = segs + 1;
  const pos = [], uv = [], idx = [];
  let total = 0; const zl = [0];
  for (let i = 1; i < rows; i++) { total += Math.abs(sections[i].z - sections[i - 1].z); zl.push(total); }
  for (let i = 0; i < rows; i++) {
    const s = sections[i], p = s.p ?? 2.6;
    for (let j = 0; j < cols; j++) {
      const t = (j / segs) * Math.PI * 2;
      const c = Math.cos(t), sn = Math.sin(t);
      const x = s.w * Math.sign(c) * Math.pow(Math.abs(c), 2 / p);
      const yy = (sn >= 0 ? s.ht : s.hb) * Math.sign(sn) * Math.pow(Math.abs(sn), 2 / p);
      pos.push(x, s.y + yy, s.z);
      uv.push(j / segs, zl[i] / total);
    }
  }
  for (let i = 0; i < rows - 1; i++) for (let j = 0; j < segs; j++) {
    const a = i * cols + j, b = a + 1, c = a + cols, d = c + 1;
    // sections ordered front (high z) -> back (low z)
    idx.push(a, c, b, b, c, d);
  }
  // caps
  for (const [ri, flip] of [[0, false], [rows - 1, true]]) {
    const s = sections[ri];
    const ci = pos.length / 3;
    pos.push(0, s.y, s.z); uv.push(0.5, ri ? 1 : 0);
    for (let j = 0; j < segs; j++) {
      const a = ri * cols + j, b = a + 1;
      if (!flip) idx.push(ci, a, b); else idx.push(ci, b, a);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function mirrorX(g) {
  const m = g.clone();
  m.scale(-1, 1, 1);
  // fix winding
  const idx = m.index;
  if (idx) { for (let i = 0; i < idx.count; i += 3) { const a = idx.getX(i + 1); idx.setX(i + 1, idx.getX(i + 2)); idx.setX(i + 2, a); } }
  else {
    const p = m.attributes.position;
    for (let i = 0; i < p.count; i += 3) for (const at of Object.values(m.attributes)) {
      for (let k = 0; k < at.itemSize; k++) { const t = at.array[(i + 1) * at.itemSize + k]; at.array[(i + 1) * at.itemSize + k] = at.array[(i + 2) * at.itemSize + k]; at.array[(i + 2) * at.itemSize + k] = t; }
    }
  }
  m.computeVertexNormals();
  return m;
}

// cambered aerofoil extruded across the car (X). chord along -Z from leading edge at z0.
function airfoil(chord, thick, span, camber, angleDeg, z0, y0, x0 = 0) {
  const sh = new THREE.Shape();
  const N = 14;
  const top = [], bot = [];
  for (let i = 0; i <= N; i++) {
    const x = i / N;
    const t = thick * 5 * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
    const yc = -camber * 4 * x * (1 - x); // inverted wing: camber downwards
    top.push([x * chord, (yc + t) * chord]); bot.push([x * chord, (yc - t) * chord]);
  }
  sh.moveTo(top[0][0], top[0][1]);
  for (let i = 1; i <= N; i++) sh.lineTo(top[i][0], top[i][1]);
  for (let i = N; i >= 0; i--) sh.lineTo(bot[i][0], bot[i][1]);
  const g = new THREE.ExtrudeGeometry(sh, { depth: span, bevelEnabled: false, curveSegments: 4 });
  g.rotateZ(THREE.MathUtils.degToRad(angleDeg)); // trailing edge up
  g.rotateY(Math.PI / 2); // chord -> -Z, span -> X
  g.translate(-span / 2 + x0, y0, z0);
  return g;
}

function box(w, h, d, x, y, z, rx = 0, ry = 0, rz = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rx || ry || rz) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)));
  g.translate(x, y, z);
  return g;
}
function rod(a, b, r = 0.012, seg = 6) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b);
  const len = A.distanceTo(B);
  const g = new THREE.CylinderGeometry(r, r, len, seg, 1);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize());
  g.applyQuaternion(q);
  g.translate((A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2);
  return g;
}
// streamlined suspension arm (elliptical cross-section)
function arm(a, b, w = 0.03, t = 0.012) {
  const g = rod(a, b, 1, 8);
  void w; void t;
  g.dispose();
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b);
  const len = A.distanceTo(B);
  const c = new THREE.CylinderGeometry(1, 1, len, 8, 1);
  c.scale(w, 1, t);
  const dir = B.clone().sub(A).normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  c.applyQuaternion(q);
  c.translate((A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2);
  return c;
}

function prep(list) {
  return list.map(g => {
    let n = g.index ? g.toNonIndexed() : g;
    if (!n.attributes.uv) n.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(n.attributes.position.count * 2), 2));
    if (!n.attributes.normal) n.computeVertexNormals();
    for (const k of Object.keys(n.attributes)) if (!['position', 'normal', 'uv'].includes(k)) n.deleteAttribute(k);
    return n;
  });
}
function merged(list, mat, shadow = true) {
  const m = new THREE.Mesh(mergeGeometries(prep(list)), mat);
  m.castShadow = shadow; m.receiveShadow = true;
  return m;
}

// two-tone livery painted through vertex colours (soft gradients like modern liveries)
function applyLivery(geo, team) {
  const base = new THREE.Color(team.base), acc = new THREE.Color(team.accent);
  const pos = geo.attributes.position, n = pos.count;
  const col = new Float32Array(n * 3);
  const style = TEAMS.indexOf(team) % 4;
  const ss = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    let t = 0;
    if (style === 0) t = ss(0.36, 0.30, y) + ss(2.6, 3.0, z);                 // dark/light lower half + nose tip
    else if (style === 1) t = ss(-0.5, -1.7, z) * (y > 0.3 ? 1 : 0.6);        // fade to accent towards the rear
    else if (style === 2) t = ss(0.2, 0.08, Math.abs(x)) * ss(0.5, 0.62, y) + ss(2.7, 3.1, z); // spine stripe
    else t = ss(0.9, 1.6, z) * ss(0.32, 0.4, y) + ss(0.55, 0.75, Math.abs(x)) * ss(0.4, 0.5, y); // nose top + pod tops
    c.copy(base).lerp(acc, Math.min(1, t));
    // cockpit rim: inner faces and top of the cockpit walls are black padding
    if (z < 0.56 && z > -0.42 && Math.abs(x) < 0.36 && (Math.abs(x) < 0.29 || y > 0.6)) c.setRGB(0.012, 0.012, 0.014);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
}

// ---------- livery decals (projected in the paint shader: side / top views) ----------
const SPONSORS = ['SOLIS ENERGY', 'ORBIT TELECOM', 'HALCYON', 'LUMEN', 'KESTREL', 'VELOCE', 'NORDWIND', 'APEX'];
const DEC = { zMin: -3.3, zMax: 3.4, yMax: 1.2, xMax: 1.0 };
const decalCache = new Map();
function decalTextures(team) {
  if (decalCache.has(team.name)) return decalCache.get(team.name);
  const ti = TEAMS.indexOf(team);
  const light = c => { const v = new THREE.Color(c); return v.r * 0.3 + v.g * 0.59 + v.b * 0.11 > 0.55; };
  const ink = light(team.base) ? '#111' : '#fff';
  const ink2 = team.accent;
  const sp1 = SPONSORS[ti % SPONSORS.length], sp2 = SPONSORS[(ti + 3) % SPONSORS.length], sp3 = SPONSORS[(ti + 5) % SPONSORS.length];
  const R = DEC.zMax - DEC.zMin;
  const text = (ctx, str, cx, cy, h, maxW, color, font = '900 %px "Arial Black", Arial, sans-serif', rot = 0) => {
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(rot);
    let size = h; ctx.font = font.replace('%', size);
    const w = ctx.measureText(str).width; if (w > maxW) { size *= maxW / w; ctx.font = font.replace('%', size); }
    ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(str, 0, 0); ctx.restore();
  };
  // side canvas: top half = right side (x>0, front on the left), bottom half = left side (front on the right)
  const W = 1024, H = 512, side = document.createElement('canvas'); side.width = W; side.height = H;
  const sc = side.getContext('2d');
  for (const half of [0, 1]) {
    const px = z => (half === 0 ? (DEC.zMax - z) : (z - DEC.zMin)) / R * W;
    const py = y => half * 256 + (1 - y / DEC.yMax) * 256;
    const ppm = W / R; // pixels per metre (x); y: 256 / 1.2
    text(sc, sp1, px(-0.45), py(0.43), 0.11 * 213, 1.05 * ppm, ink);              // sidepod
    text(sc, team.name.toUpperCase(), px(-1.15), py(0.62), 0.06 * 213, 0.6 * ppm, ink2); // engine cover side
    text(sc, sp3, px(2.35), py(0.31), 0.045 * 213, 0.55 * ppm, ink);              // nose side
    text(sc, String(team.num), px(-0.95), py(0.78), 0.12 * 213, 0.3 * ppm, ink);  // number on the airbox side
    text(sc, sp2, px(-2.3), py(0.98), 0.07 * 213, 0.55 * ppm, ink2);              // rear wing endplate area (if painted)
  }
  // top canvas: u = (xMax - x)/2xMax (screen-right = -x when front is up), v = (z - zMin)/R, canvas top = front
  const TW = 256, TH = 1024, top = document.createElement('canvas'); top.width = TW; top.height = TH;
  const tc = top.getContext('2d');
  const tx = x => (DEC.xMax - x) / (2 * DEC.xMax) * TW, ty = z => (1 - (z - DEC.zMin) / R) * TH;
  const ppmX = TW / (2 * DEC.xMax), ppmZ = TH / R;
  // number on the nose (reads from the front: rotate 180°)
  text(tc, String(team.num), tx(0), ty(2.55), 0.16 * ppmZ, 0.2 * ppmX, ink, undefined, Math.PI);
  // engine cover sponsor along the spine
  text(tc, sp2, tx(0), ty(-1.15), 0.09 * ppmX, 0.9 * ppmZ, ink, undefined, -Math.PI / 2);
  // rear wing mainplane, reads from behind
  text(tc, sp1, tx(0), ty(-2.27), 0.13 * ppmZ, 0.9 * ppmX, ink);
  // sidepod tops
  text(tc, sp3, tx(0.55), ty(-0.3), 0.07 * ppmX, 0.7 * ppmZ, ink2, undefined, -Math.PI / 2);
  text(tc, sp3, tx(-0.55), ty(-0.3), 0.07 * ppmX, 0.7 * ppmZ, ink2, undefined, Math.PI / 2);
  const mk = c => { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };
  const res = { side: mk(side), top: mk(top) };
  decalCache.set(team.name, res);
  return res;
}
function addDecals(mat, team) {
  const d = decalTextures(team);
  mat.onBeforeCompile = sh => {
    sh.uniforms.uDecalSide = { value: d.side }; sh.uniforms.uDecalTop = { value: d.top };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vObjPos; varying vec3 vObjN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObjPos = position; vObjN = normal;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vObjPos; varying vec3 vObjN; uniform sampler2D uDecalSide, uDecalTop;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          vec3 n = normalize(vObjN);
          float R = ${(DEC.zMax - DEC.zMin).toFixed(3)};
          float ws = smoothstep(0.45, 0.75, abs(n.x)) * step(0.0, n.x * vObjPos.x);
          float wt = smoothstep(0.55, 0.85, n.y);
          vec2 suv = vec2(vObjPos.x > 0.0 ? (${DEC.zMax.toFixed(3)} - vObjPos.z) / R : (vObjPos.z - ${DEC.zMin.toFixed(3)}) / R,
                          (vObjPos.x > 0.0 ? 0.5 : 0.0) + clamp(vObjPos.y / ${DEC.yMax.toFixed(3)}, 0.0, 1.0) * 0.5);
          vec4 ds = texture2D(uDecalSide, suv);
          vec2 tuv = vec2((${DEC.xMax.toFixed(3)} - vObjPos.x) / ${(2 * DEC.xMax).toFixed(3)}, (vObjPos.z - ${DEC.zMin.toFixed(3)}) / R);
          vec4 dt = texture2D(uDecalTop, tuv);
          diffuseColor.rgb = mix(diffuseColor.rgb, ds.rgb, ds.a * ws);
          diffuseColor.rgb = mix(diffuseColor.rgb, dt.rgb, dt.a * wt);
        }`);
  };
  mat.customProgramCacheKey = () => 'livery';
}

// ---------- the car ----------
export function buildCar(team, { compound = 'soft', player = false } = {}) {
  if (team.model && hasRealCar(team.model)) return buildRealCar(team, { player, compound });
  const S = sharedMats();
  const root = new THREE.Group();
  root.name = 'car-' + team.name;
  const body = new THREE.Group(); // sprung mass (rolls/pitches)
  root.add(body);
  const paint = new THREE.MeshPhysicalMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.42, metalness: 0.08, clearcoat: 0.6, clearcoatRoughness: 0.16 });
  addDecals(paint, team);
  const accent = new THREE.MeshPhysicalMaterial({ color: team.accent, roughness: 0.42, metalness: 0.08, clearcoat: 0.6, clearcoatRoughness: 0.16 });

  const aF = CAR.a, aR = -CAR.b; // axle z positions
  const wr = CAR.wheelR;

  const P = [], A = [], C = [], B = [], M = [];
  // nose + front chassis (closed), ends at cockpit front (z=0.55)
  P.push(loft([
    { z: aF + 1.12, w: 0.10, ht: 0.04, hb: 0.03, y: 0.2, p: 3 },
    { z: aF + 0.95, w: 0.135, ht: 0.06, hb: 0.045, y: 0.23, p: 3 },
    { z: aF + 0.5, w: 0.17, ht: 0.09, hb: 0.07, y: 0.30, p: 3 },
    { z: aF, w: 0.21, ht: 0.125, hb: 0.11, y: 0.385, p: 3 },
    { z: aF - 0.6, w: 0.25, ht: 0.16, hb: 0.17, y: 0.46, p: 3 },
    { z: 0.85, w: 0.29, ht: 0.17, hb: 0.22, y: 0.47, p: 3.4 },
    { z: 0.52, w: 0.31, ht: 0.18, hb: 0.25, y: 0.47, p: 3.6 },
  ]));
  // cockpit side walls + seat back
  // cockpit side walls (paint outside) + padded headrest (black)
  for (const x of [-0.29, 0.29]) P.push(loft([
    { z: 0.55, w: 0.045, ht: 0.18, hb: 0.25, y: 0.47, p: 4 },
    { z: -0.38, w: 0.045, ht: 0.18, hb: 0.25, y: 0.47, p: 4 },
  ], 16).translate(x, 0, 0));
  B.push(box(0.56, 0.1, 1.0, 0, 0.27, 0.04)); // cockpit floor
  B.push(box(0.5, 0.42, 0.06, 0, 0.47, -0.42)); // seat back / bulkhead
  // cockpit opening padding: headrest + rim
  const pad = (x) => loft([
    { z: 0.45, w: 0.035, ht: 0.03, hb: 0.03, y: 0.665, p: 2.5 },
    { z: 0.0, w: 0.045, ht: 0.035, hb: 0.03, y: 0.67, p: 2.5 },
    { z: -0.3, w: 0.09, ht: 0.06, hb: 0.05, y: 0.68, p: 3 },
    { z: -0.4, w: 0.09, ht: 0.06, hb: 0.05, y: 0.68, p: 3 },
  ], 14).translate(x, 0, 0);
  B.push(pad(0.255), pad(-0.255));
  B.push(box(0.5, 0.05, 0.05, 0, 0.655, 0.5));
  B.push(box(0.5, 0.22, 0.9, 0, 0.39, 0.06)); // dark cockpit interior (legs area)
  // engine cover + airbox
  P.push(loft([
    { z: -0.38, w: 0.31, ht: 0.18, hb: 0.25, y: 0.66, p: 3.2 },
    { z: -0.55, w: 0.33, ht: 0.32, hb: 0.3, y: 0.66, p: 3 },
    { z: -0.95, w: 0.34, ht: 0.25, hb: 0.32, y: 0.6, p: 3 },
    { z: -1.45, w: 0.27, ht: 0.17, hb: 0.27, y: 0.5, p: 2.8 },
    { z: -1.95, w: 0.15, ht: 0.11, hb: 0.17, y: 0.42 },
    { z: aR - 0.75, w: 0.07, ht: 0.05, hb: 0.08, y: 0.38 },
  ]));
  // airbox intake & roll hoop
  B.push(loft([
    { z: -0.37, w: 0.085, ht: 0.07, hb: 0.06, y: 0.9, p: 2.2 },
    { z: -0.40, w: 0.07, ht: 0.055, hb: 0.05, y: 0.9, p: 2.2 },
  ], 16));
  // sidepods (one per side, leaving the cockpit centre open)
  const podSecs = [
    { z: 0.80, w: 0.5, ht: 0.05, hb: 0.05, y: 0.47, p: 5 },
    { z: 0.66, w: 0.80, ht: 0.11, hb: 0.12, y: 0.46, p: 6 },
    { z: 0.25, w: 0.82, ht: 0.13, hb: 0.17, y: 0.43, p: 5 },
    { z: -0.45, w: 0.72, ht: 0.12, hb: 0.17, y: 0.37, p: 4.5 },
    { z: -1.15, w: 0.48, ht: 0.09, hb: 0.13, y: 0.31, p: 3.5 },
    { z: -1.8, w: 0.26, ht: 0.06, hb: 0.08, y: 0.26, p: 3 },
  ];
  for (const sgn of [-1, 1]) {
    // each pod spans from x=0.16 to the section's outer width; shift section centres outwards
    const g = loft(podSecs.map(q => ({ ...q, w: (q.w - 0.16) / 2 })));
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const z = pos.getZ(i);
      // interpolate centre offset by z
      let cxo = 0;
      for (let k = 0; k < podSecs.length - 1; k++) {
        const A = podSecs[k], B = podSecs[k + 1];
        if (z <= A.z && z >= B.z) { const t = (A.z - z) / (A.z - B.z); cxo = ((A.w + 0.16) / 2) * (1 - t) + ((B.w + 0.16) / 2) * t; break; }
      }
      if (z > podSecs[0].z - 1e-4) cxo = (podSecs[0].w + 0.16) / 2;
      if (z < podSecs[podSecs.length - 1].z + 1e-4) cxo = (podSecs[podSecs.length - 1].w + 0.16) / 2;
      pos.setX(i, pos.getX(i) + sgn * cxo);
    }
    g.computeVertexNormals();
    P.push(g);
  }
  // sidepod inlets (dark)
  B.push(box(0.5, 0.17, 0.02, 0.5, 0.455, 0.668), box(0.5, 0.17, 0.02, -0.5, 0.455, 0.668));
  // accent stripe on engine cover spine + nose tip
  A.push(loft([
    { z: -0.6, w: 0.06, ht: 0.33, hb: 0.0, y: 0.665, p: 2 },
    { z: -1.5, w: 0.05, ht: 0.18, hb: 0.0, y: 0.505, p: 2 },
    { z: -2.0, w: 0.03, ht: 0.12, hb: 0.0, y: 0.42, p: 2 },
  ], 12));
  A.push(loft([
    { z: aF + 1.13, w: 0.102, ht: 0.042, hb: 0.032, y: 0.2, p: 3 },
    { z: aF + 0.95, w: 0.137, ht: 0.062, hb: 0.047, y: 0.23, p: 3 },
  ], 20));
  // floor
  const floorShape = new THREE.Shape();
  floorShape.moveTo(0.28, aF - 0.55);
  floorShape.lineTo(0.62, aF - 0.95);
  floorShape.lineTo(0.95, 0.55);
  floorShape.lineTo(0.95, -1.35);
  floorShape.lineTo(0.62, aR - 0.25);
  floorShape.lineTo(0.55, aR - 0.85);
  floorShape.lineTo(-0.55, aR - 0.85);
  floorShape.lineTo(-0.62, aR - 0.25);
  floorShape.lineTo(-0.95, -1.35);
  floorShape.lineTo(-0.95, 0.55);
  floorShape.lineTo(-0.62, aF - 0.95);
  floorShape.lineTo(-0.28, aF - 0.55);
  const floor = new THREE.ExtrudeGeometry(floorShape, { depth: 0.025, bevelEnabled: false });
  floor.rotateX(Math.PI / 2); floor.translate(0, 0.065, 0);
  C.push(floor);
  // floor edge wings
  C.push(box(0.02, 0.07, 1.8, 0.95, 0.09, -0.4), box(0.02, 0.07, 1.8, -0.95, 0.09, -0.4));
  // diffuser
  const diff = box(1.1, 0.02, 0.62, 0, 0.17, aR - 0.6, -0.42, 0, 0);
  C.push(diff);
  for (const x of [-0.5, -0.25, 0, 0.25, 0.5]) C.push(box(0.012, 0.22, 0.6, x, 0.17, aR - 0.6, -0.42, 0, 0));

  // ---- front wing ----
  const fw = aF + 1.2;
  C.push(airfoil(0.30, 0.10, 1.95, 0.05, 2, fw, 0.085));
  A.push(airfoil(0.20, 0.09, 1.6, 0.06, 12, fw - 0.25, 0.135, 0));
  P.push(airfoil(0.16, 0.09, 1.4, 0.07, 22, fw - 0.40, 0.19, 0));
  C.push(airfoil(0.12, 0.09, 1.25, 0.07, 32, fw - 0.51, 0.25, 0));
  // endplates
  for (const s of [-1, 1]) {
    C.push(box(0.012, 0.25, 0.62, s * 0.985, 0.18, fw - 0.28));
    A.push(box(0.014, 0.05, 0.62, s * 0.985, 0.30, fw - 0.28));
  }
  // nose pylons
  C.push(box(0.015, 0.12, 0.25, 0.08, 0.15, fw - 0.15), box(0.015, 0.12, 0.25, -0.08, 0.15, fw - 0.15));

  // ---- rear wing ----
  const rw = aR - 0.65;
  P.push(airfoil(0.34, 0.11, 1.0, 0.06, 8, rw, 0.80));
  // endplates
  for (const s of [-1, 1]) {
    const ep = new THREE.Shape();
    ep.moveTo(0.05, 0); ep.lineTo(0.55, 0.05); ep.quadraticCurveTo(0.66, 0.3, 0.6, 0.52); ep.lineTo(0.12, 0.55); ep.quadraticCurveTo(-0.02, 0.3, 0.05, 0); ep.closePath();
    const g = new THREE.ExtrudeGeometry(ep, { depth: 0.014, bevelEnabled: false, curveSegments: 8 });
    g.rotateY(Math.PI / 2); // shape x -> -z
    g.translate(s * 0.5 - 0.007, 0.5, rw + 0.12);
    C.push(g);
    A.push(box(0.016, 0.04, 0.5, s * 0.5, 1.03, rw - 0.2));
  }
  // beam wing + pylon
  C.push(airfoil(0.18, 0.1, 0.9, 0.05, 10, rw + 0.1, 0.45));
  C.push(box(0.02, 0.45, 0.2, 0, 0.6, rw - 0.05));
  // rain light
  const rainLight = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.05, 0.03), new THREE.MeshStandardMaterial({ color: 0x330000, emissive: 0xff0000, emissiveIntensity: 0 }));
  rainLight.position.set(0, 0.36, aR - 0.82);
  body.add(rainLight);

  // DRS flap (separate, rotates about its leading edge)
  const drsPivot = new THREE.Group();
  drsPivot.position.set(0, 0.93, rw - 0.30);
  const flapGeo = airfoil(0.24, 0.1, 0.98, 0.07, 0, 0, 0);
  const flap = new THREE.Mesh(flapGeo, accent);
  flap.castShadow = true;
  drsPivot.add(flap);
  drsPivot.rotation.x = 0.55; // closed: steep angle
  body.add(drsPivot);

  // ---- halo ----
  const haloCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.31, 0.64, -0.36), new THREE.Vector3(-0.30, 0.82, -0.2), new THREE.Vector3(-0.24, 0.90, 0.05),
    new THREE.Vector3(0, 0.925, 0.24), new THREE.Vector3(0.24, 0.90, 0.05), new THREE.Vector3(0.30, 0.82, -0.2), new THREE.Vector3(0.31, 0.64, -0.36),
  ]);
  const H = [];
  H.push(new THREE.TubeGeometry(haloCurve, 48, 0.023, 12, false));
  H.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.925, 0.24), new THREE.Vector3(0, 0.86, 0.38), new THREE.Vector3(0, 0.66, 0.5)]), 16, 0.02, 10, false));

  // mirrors
  const mirrors = [];
  for (const s of [1, -1]) {
    C.push(rod([s * 0.31, 0.62, 0.42], [s * 0.45, 0.72, 0.38], 0.008));
    // aerodynamic housing: open (glass) face toward the driver, tapering nose
    P.push(loft([
      { z: 0.356, w: 0.078, ht: 0.03, hb: 0.03, y: 0.73, p: 4 },
      { z: 0.385, w: 0.074, ht: 0.027, hb: 0.026, y: 0.731, p: 3.4 },
      { z: 0.43, w: 0.03, ht: 0.01, hb: 0.01, y: 0.733, p: 2.4 },
    ], 20).translate(s * 0.46, 0, 0));
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(0.13, 0.045), S.mirror);
    glass.position.set(s * 0.46, 0.73, 0.354); glass.rotation.y = Math.PI + s * 0.12;
    body.add(glass);
    mirrors.push(glass);
  }
  // T-cam
  const tcam = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.05, 0.1), new THREE.MeshStandardMaterial({ color: player ? 0xffee00 : 0x111111, roughness: 0.4 }));
  tcam.position.set(0, 1.0, -0.47);
  body.add(tcam);

  // suspension
  const susp = [];
  for (const s of [-1, 1]) {
    const fx = s * 0.62, rx = s * 0.60;
    susp.push(arm([s * 0.2, 0.47, aF + 0.22], [fx, 0.44, aF], 0.03, 0.01), arm([s * 0.2, 0.47, aF - 0.25], [fx, 0.44, aF], 0.03, 0.01));
    susp.push(arm([s * 0.17, 0.3, aF + 0.3], [fx, 0.2, aF], 0.03, 0.01), arm([s * 0.17, 0.3, aF - 0.3], [fx, 0.2, aF], 0.03, 0.01));
    susp.push(arm([s * 0.2, 0.36, aF + 0.12], [fx, 0.32, aF + 0.1], 0.02, 0.01)); // track rod
    susp.push(arm([s * 0.15, 0.42, aR + 0.25], [rx, 0.45, aR], 0.03, 0.01), arm([s * 0.15, 0.42, aR - 0.2], [rx, 0.45, aR], 0.03, 0.01));
    susp.push(arm([s * 0.12, 0.28, aR + 0.3], [rx, 0.18, aR], 0.03, 0.01), arm([s * 0.12, 0.28, aR - 0.2], [rx, 0.18, aR], 0.03, 0.01));
  }
  C.push(...susp);
  // gearbox
  C.push(box(0.22, 0.2, 0.7, 0, 0.32, aR - 0.1));

  const paintMesh = merged(P, paint);
  applyLivery(paintMesh.geometry, team);
  body.add(paintMesh, merged(A, accent), merged(C, S.carbon), merged(B, S.black, false), merged(H, S.halo));

  // race number on nose
  const numMat = new THREE.MeshBasicMaterial({ map: numberTexture(team.num, team.accent === '#ffffff' || team.accent === '#f4f4f4' ? '#fff' : team.accent), transparent: true, depthWrite: false });
  const numPlane = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.2), numMat);
  numPlane.position.set(0, 0.527, aF - 0.3); numPlane.rotation.x = -Math.PI / 2 + 0.17;
  body.add(numPlane);

  // ---- driver ----
  const driver = new THREE.Group();
  const helmetMat = new THREE.MeshPhysicalMaterial({ color: team.accent, roughness: 0.25, metalness: 0.2, clearcoat: 1 });
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.135, 24, 16), helmetMat);
  helmet.scale.set(1, 1.05, 1.12);
  helmet.position.set(0, 0.8, -0.16);
  helmet.castShadow = true;
  const visor = new THREE.Mesh(new THREE.SphereGeometry(0.137, 20, 10, -Math.PI * 0.32, Math.PI * 0.64, Math.PI * 0.36, Math.PI * 0.2), S.visor);
  visor.scale.copy(helmet.scale); visor.position.copy(helmet.position);
  const shoulders = new THREE.Mesh(new THREE.CapsuleGeometry(0.1, 0.32, 4, 8), new THREE.MeshStandardMaterial({ color: team.base, roughness: 0.8 }));
  shoulders.rotation.z = Math.PI / 2; shoulders.position.set(0, 0.62, -0.2);
  driver.add(helmet, visor, shoulders);
  body.add(driver);

  // ---- steering wheel ----
  const wheel = new THREE.Group();
  wheel.position.set(0, 0.61, 0.36);
  wheel.rotation.x = 0.35;
  const wbody = new THREE.Mesh(mergeGeometries(prep([
    box(0.2, 0.11, 0.035, 0, 0, 0),
    rod([0.12, -0.07, 0], [0.12, 0.05, 0], 0.022, 10), rod([-0.12, -0.07, 0], [-0.12, 0.05, 0], 0.022, 10),
    box(0.26, 0.025, 0.03, 0, 0.065, 0),
  ])), S.carbon);
  wheel.add(wbody);
  // display (canvas texture, player only updates it)
  const dispCanvas = document.createElement('canvas');
  dispCanvas.width = 256; dispCanvas.height = 160;
  const dispTex = new THREE.CanvasTexture(dispCanvas);
  dispTex.colorSpace = THREE.SRGBColorSpace;
  const disp = new THREE.Mesh(new THREE.PlaneGeometry(0.115, 0.072), new THREE.MeshBasicMaterial({ map: dispTex, toneMapped: false }));
  disp.position.set(0, 0.008, -0.019); disp.rotation.y = Math.PI;
  wheel.add(disp);
  // buttons
  const btnCols = [0xff2222, 0x22aaff, 0xffcc00, 0x22dd55];
  btnCols.forEach((c, i) => {
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.01, 10), new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.3 }));
    b.rotation.x = Math.PI / 2; b.position.set((i < 2 ? -1 : 1) * 0.078, (i % 2 ? -0.02 : 0.02), -0.02);
    wheel.add(b);
  });
  // gloves
  for (const s of [-1, 1]) {
    const g = new THREE.Mesh(new THREE.SphereGeometry(0.04, 10, 8), S.glove);
    g.scale.set(0.9, 1.4, 1); g.position.set(s * 0.125, -0.005, -0.01);
    wheel.add(g);
  }
  body.add(wheel);

  // ---- wheels ----
  const wheels = [];
  const tmat = tyreMat(compound);
  const coverMat = new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.45, metalness: 0.6 });
  const mkWheel = (front) => {
    const hw = front ? 0.15 : 0.2;
    const prof = [
      [0.232, -hw + 0.01], [0.27, -hw - 0.004], [0.33, -hw + 0.004], [0.352, -hw + 0.03], [wr, -hw + 0.06],
      [wr, hw - 0.06], [0.352, hw - 0.03], [0.33, hw - 0.004], [0.27, hw + 0.004], [0.232, hw - 0.01],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    const tyre = new THREE.LatheGeometry(prof, 48);
    tyre.rotateZ(Math.PI / 2);
    const tmesh = new THREE.Mesh(tyre, tmat); tmesh.castShadow = true; tmesh.receiveShadow = true;
    const spin = new THREE.Group();
    tmesh.userData.tyre = true;
    spin.add(tmesh);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.232, 0.232, hw * 2 - 0.03, 32, 1, true), S.rim);
    rim.rotation.z = Math.PI / 2;
    spin.add(rim);
    // wheel cover (outer) w/ spokes visible as slots
    const cover = new THREE.Mesh(new THREE.CylinderGeometry(0.228, 0.235, 0.012, 32), coverMat);
    cover.rotation.z = Math.PI / 2; cover.position.x = hw - 0.02;
    spin.add(cover);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.03, 12), S.metal);
    hub.rotation.z = Math.PI / 2; hub.position.x = hw - 0.005;
    spin.add(hub);
    const inner = new THREE.Mesh(new THREE.CylinderGeometry(0.228, 0.228, 0.01, 24), S.black);
    inner.rotation.z = Math.PI / 2; inner.position.x = -hw + 0.03;
    spin.add(inner);
    // brake duct (non-rotating)
    const steerG = new THREE.Group();
    const duct = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.22, 0.2), S.carbon);
    duct.position.x = -hw - 0.02;
    steerG.add(spin, duct);
    // brake disc glow
    const discMat = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xff4a00, emissiveIntensity: 0, roughness: 0.6 });
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.03, 20), discMat);
    disc.rotation.z = Math.PI / 2; disc.position.x = -hw + 0.06;
    steerG.add(disc);
    return { group: steerG, spin, side: 0, discMat };
  };
  const wpos = [[CAR.trackF / 2, aF, true], [-CAR.trackF / 2, aF, true], [CAR.trackR / 2, aR, false], [-CAR.trackR / 2, aR, false]];
  for (const [x, z, front] of wpos) {
    const w = mkWheel(front);
    w.group.position.set(x, wr, z);
    if (x < 0) w.group.scale.x = -1; // mirror so cover faces outward
    w.front = front;
    root.add(w.group);
    wheels.push(w);
  }

  return {
    root, body, wheels, drsPivot, steeringWheel: wheel, driver, helmet, rainLight, mirrors,
    display: { canvas: dispCanvas, ctx: dispCanvas.getContext('2d'), tex: dispTex },
    paint, accent,
    setCompound: (c, only = -1) => wheels.forEach((w, k) => {
      if (only < 0 || k === only) w.spin.traverse(o => { if (o.userData.tyre) o.material = tyreMat(c); });
    }),
  };
}

// apply physics state to the visual model
export function syncCar(model, phys, dt) {
  const r = model.root;
  r.position.set(phys.x, phys.y, phys.z);
  // body attitude: track slope pitch + suspension response
  const pitchSlope = -Math.atan(phys.slope || 0) * Math.cos(phys.heading - Math.atan2(phys.q.tx, phys.q.tz));
  r.rotation.set(0, 0, 0);
  r.rotation.order = 'YXZ';
  r.rotation.y = phys.heading;
  r.rotation.x = pitchSlope;
  const roll = THREE.MathUtils.clamp(-phys.ay * 0.0016, -0.03, 0.03);
  const pitch = THREE.MathUtils.clamp(phys.ax * 0.0011, -0.025, 0.02);
  model.body.rotation.z += (roll - model.body.rotation.z) * Math.min(1, dt * 12);
  model.body.rotation.x += (pitch - model.body.rotation.x) * Math.min(1, dt * 12);
  // ride height drops with downforce
  const sag = Math.min(0.025, phys.u * phys.u * 0.0000035);
  model.body.position.y = -sag + (phys.onKerb ? (Math.random() - 0.5) * 0.012 : 0);
  for (let i = 0; i < 4; i++) {
    const w = model.wheels[i];
    w.spin.rotation.x = phys.wheelRot;
    if (w.front) w.group.rotation.y = phys.steerAngle * (w.group.scale.x < 0 ? 1 : 1);
    w.discMat.emissiveIntensity += ((phys.brake > 0.3 && phys.u > 30 ? Math.min(3, phys.brake * phys.u / 25) : 0) - w.discMat.emissiveIntensity) * Math.min(1, dt * (phys.brake > 0.3 ? 3 : 0.6));
  }
  model.steeringWheel.rotation.z = -phys.steerAngle / CAR.maxSteer * 1.6;
  const drsTarget = phys.drsOpen ? 0.1 : 0.55;
  model.drsPivot.rotation.x += (drsTarget - model.drsPivot.rotation.x) * Math.min(1, dt * 14);
}
