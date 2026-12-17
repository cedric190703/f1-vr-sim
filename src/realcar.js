// Real 2026 F1 car models (Sketchfab, by Tyler_Dave, CC Attribution 4.0 — see README).
// The models come as one mesh per material, so at load time we:
//  - find the 4 wheels (tyre geometry clusters) and split every wheel-only mesh into 4 spinning/steering wheels,
//  - find the steering wheel around the LCD and put it on a pivot along the steering column,
//  - prepare the mirror glass to show the rear-view render targets,
//  - align everything with the physics model (axle positions, wheel centre height).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CAR } from './physics.js';

const BASE = (import.meta.env?.BASE_URL ?? "/") + 'assets/cars/';
const templates = {};
export const hasRealCar = id => !!templates[id];
export const carTemplates = templates;

export async function loadRealCars(ids, onProgress = () => {}) {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  let done = 0;
  const total = ids.length * 2;
  await Promise.all(ids.map(async id => {
    try {
      const [hi, lo] = await Promise.all([
        loader.loadAsync(`${BASE}${id}.glb`).then(g => { onProgress(++done / total); return g; }),
        loader.loadAsync(`${BASE}${id}_lod.glb`).then(g => { onProgress(++done / total); return g; }),
      ]);
      const hiT = prepare(hi.scene);
      const loT = prepare(lo.scene, hiT);
      templates[id] = { hi: hiT, lo: loT };
    } catch (e) {
      console.warn(`car model "${id}" not available, using the procedural car`, e);
    }
  }));
}

// ---------- geometry helpers ----------
function toFloat(attr) {
  if (!attr || (attr.array instanceof Float32Array && !attr.isInterleavedBufferAttribute)) return attr;
  const out = new Float32Array(attr.count * attr.itemSize);
  for (let i = 0; i < attr.count; i++) for (let c = 0; c < attr.itemSize; c++) out[i * attr.itemSize + c] = attr.getComponent(i, c);
  return new THREE.BufferAttribute(out, attr.itemSize);
}
function bakedGeometry(mesh) {
  const src = mesh.geometry;
  const g = new THREE.BufferGeometry();
  for (const k of ['position', 'normal', 'uv']) if (src.attributes[k]) g.setAttribute(k, toFloat(src.attributes[k]));
  if (src.index) g.setIndex(src.index.clone());
  g.applyMatrix4(mesh.matrixWorld);
  if (!g.attributes.normal) g.computeVertexNormals();
  return g;
}
function subsetGeometry(geo, tris) {
  const idx = geo.index ? geo.index.array : null;
  const out = [];
  for (const t of tris) for (let c = 0; c < 3; c++) out.push(idx ? idx[t * 3 + c] : t * 3 + c);
  const g = new THREE.BufferGeometry();
  for (const k of Object.keys(geo.attributes)) g.setAttribute(k, geo.attributes[k]);
  g.setIndex(out);
  return g.toNonIndexed();
}
const box3 = new THREE.Box3();

// Some models (Haas, Williams) split the body into ~70 meshes that only use ~18 different-looking materials:
// merge the parts that look the same, so each car costs a few dozen draw calls instead of ~100
// (it matters most in VR, where every draw call is made once per eye).
const MAPS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'alphaMap'];
const matKey = m => [m.type, m.color?.getHexString(), m.emissive?.getHexString(), m.emissiveIntensity, m.roughness, m.metalness,
  m.opacity, m.transparent, m.side, m.alphaTest, ...MAPS.map(k => { const t = m[k]; return t ? [t.source?.uuid || t.uuid, t.offset.x, t.offset.y, t.repeat.x, t.repeat.y, t.rotation, t.channel, t.wrapS, t.wrapT].join(':') : '-'; }),
  m.clearcoat, m.clearcoatRoughness, m.transmission, m.sheen, m.ior, m.vertexColors].join('|');
function mergeLookalikes(list, keep = []) {
  const groups = new Map(), out = [];
  for (const p of list) {
    if (keep.includes(p) || !p.mat) { out.push(p); continue; }
    const key = matKey(p.mat) + '#' + Object.keys(p.geo.attributes).sort().join(',') + (p.geo.index ? 'i' : 'n') + (p.disc ? 'd' : '');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }
  for (const g of groups.values()) {
    const merged = g.length > 1 ? mergeGeometries(g.map(p => p.geo)) : null;
    if (merged) out.push({ ...g[0], geo: merged, name: g.map(p => p.name).join(' + ') });
    else out.push(...g);
  }
  return out;
}

// ---------- template preparation ----------
function prepare(scene, ref = null) {
  scene.updateMatrixWorld(true);
  let parts = [];
  scene.traverse(o => {
    if (!o.isMesh) return;
    const m = o.material;
    // tame the emissive rear/rain lights (they would bloom like headlights)
    if (m && /rear_light|rain|led/i.test(m.name) && m.emissive && !m.userData.tamed) { m.emissiveIntensity *= 0.25; m.userData.tamed = true; }
    parts.push({ geo: bakedGeometry(o), mat: m, name: (m?.name || '') + ' ' + o.name });
  });

  // 1. wheel centres (raw model space) from the tyre geometry
  let raw = ref?.rawWheels;
  if (!raw) {
    let tyres = parts.filter(p => /tyre|tire|sidewall|tread/i.test(p.name));
    if (!tyres.length) tyres = parts.filter(p => { p.geo.computeBoundingBox(); const b = p.geo.boundingBox; return b.max.y - b.min.y > 0.55 && b.max.y - b.min.y < 0.85 && b.max.z - b.min.z > 3; });
    const all = new THREE.Box3();
    tyres.forEach(p => { p.geo.computeBoundingBox(); all.union(p.geo.boundingBox); });
    const zMid = (all.min.z + all.max.z) / 2;
    const boxes = [0, 1, 2, 3].map(() => new THREE.Box3());
    const v = new THREE.Vector3();
    for (const p of tyres) {
      const pos = p.geo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i);
        const k = (v.z > zMid ? 0 : 2) + (v.x > 0 ? 0 : 1); // FL(+x) FR(-x) RL RR
        boxes[k].expandByPoint(v);
      }
    }
    raw = boxes.map(b => ({ c: b.getCenter(new THREE.Vector3()), r: (b.max.y - b.min.y) / 2, hw: (b.max.x - b.min.x) / 2 }));
  }

  // 2. alignment with the physics car: front axle at +a, rear at -b, wheel centres at wheel-radius height
  const zf = (raw[0].c.z + raw[1].c.z) / 2, zr = (raw[2].c.z + raw[3].c.z) / 2, yc = raw.reduce((s, w) => s + w.c.y, 0) / 4;
  const s = (CAR.a + CAR.b) / (zf - zr);
  const rAvg = raw.reduce((t, w) => t + w.r, 0) / 4 * s; // tyres sit exactly on the ground
  const align = new THREE.Matrix4().makeTranslation(0, rAvg, CAR.a)
    .multiply(new THREE.Matrix4().makeScale(s, s, s))
    .multiply(new THREE.Matrix4().makeTranslation(0, -yc, -zf));
  parts.forEach(p => p.geo.applyMatrix4(align));
  const wheels = raw.map(w => ({ c: w.c.clone().applyMatrix4(align), r: w.r * s, hw: w.hw * s }));

  // 3. wheel-only meshes -> split per wheel (geometry relative to the wheel centre)
  const wheelParts = [[], [], [], []];
  const v = new THREE.Vector3();
  const inWheel = (p) => wheels.findIndex(w => Math.abs(p.x - w.c.x) < w.hw + 0.12 && Math.hypot(p.y - w.c.y, p.z - w.c.z) < w.r + 0.05);
  const body = [];
  for (const p of parts) {
    const pos = p.geo.attributes.position;
    let inside = 0;
    for (let i = 0; i < pos.count; i++) if (inWheel(v.fromBufferAttribute(pos, i)) >= 0) inside++;
    if (inside / pos.count < 0.985) { body.push(p); continue; }
    const tris = [[], [], [], []];
    const triCount = (p.geo.index ? p.geo.index.count : pos.count) / 3;
    const idx = p.geo.index?.array;
    const cen = new THREE.Vector3(), a = new THREE.Vector3();
    for (let t = 0; t < triCount; t++) {
      cen.set(0, 0, 0);
      for (let c = 0; c < 3; c++) cen.add(a.fromBufferAttribute(pos, idx ? idx[t * 3 + c] : t * 3 + c));
      cen.multiplyScalar(1 / 3);
      let best = 0, bd = Infinity;
      wheels.forEach((w, k) => { const d = cen.distanceToSquared(w.c); if (d < bd) { bd = d; best = k; } });
      tris[best].push(t);
    }
    tris.forEach((list, k) => {
      if (!list.length) return;
      const g = subsetGeometry(p.geo, list);
      g.translate(-wheels[k].c.x, -wheels[k].c.y, -wheels[k].c.z);
      wheelParts[k].push({ geo: g, mat: p.mat, name: p.name, disc: /disc|brake/i.test(p.name) });
    });
  }

  // 4. steering wheel: everything small packed around the LCD
  const lcd = body.find(p => /lcd/i.test(p.name));
  let sw = null;
  if (lcd) {
    lcd.geo.computeBoundingBox();
    const lc = lcd.geo.boundingBox.getCenter(new THREE.Vector3());
    // display normal (towards the driver = -z)
    const pos = lcd.geo.attributes.position;
    const i0 = lcd.geo.index ? lcd.geo.index.array[0] : 0, i1 = lcd.geo.index ? lcd.geo.index.array[1] : 1, i2 = lcd.geo.index ? lcd.geo.index.array[2] : 2;
    const pa = new THREE.Vector3().fromBufferAttribute(pos, i0), pb = new THREE.Vector3().fromBufferAttribute(pos, i1), pc = new THREE.Vector3().fromBufferAttribute(pos, i2);
    const n = pb.clone().sub(pa).cross(pc.clone().sub(pa)).normalize();
    if (n.z > 0) n.negate();
    const tilt = Math.atan2(n.y, -n.z);
    const swParts = body.filter(p => {
      p.geo.computeBoundingBox(); const b = p.geo.boundingBox, c = b.getCenter(new THREE.Vector3()), sz = b.getSize(new THREE.Vector3());
      return sz.x < 0.36 && sz.y < 0.26 && sz.z < 0.22 && Math.abs(c.x - lc.x) < 0.07 && Math.abs(c.y - lc.y) < 0.11 && Math.abs(c.z - lc.z) < 0.1;
    });
    const all = new THREE.Box3(); swParts.forEach(p => all.union(p.geo.boundingBox));
    const center = all.getCenter(new THREE.Vector3());
    const inv = new THREE.Matrix4().compose(center, new THREE.Quaternion().setFromEuler(new THREE.Euler(tilt, 0, 0)), new THREE.Vector3(1, 1, 1)).invert();
    swParts.forEach(p => p.geo.applyMatrix4(inv));
    // LCD: planar UVs over the whole quad (the original ones point into a texture atlas).
    // In pivot space the screen faces -z; seen by the driver, screen-right is -x.
    {
      const pp = lcd.geo.attributes.position; lcd.geo.computeBoundingBox(); const lb = lcd.geo.boundingBox;
      const uvs = new Float32Array(pp.count * 2);
      for (let i = 0; i < pp.count; i++) {
        uvs[i * 2] = (lb.max.x - pp.getX(i)) / Math.max(1e-4, lb.max.x - lb.min.x);
        uvs[i * 2 + 1] = (pp.getY(i) - lb.min.y) / Math.max(1e-4, lb.max.y - lb.min.y);
      }
      lcd.geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    }
    sw = { center, tilt, parts: swParts, lcd };
    for (const p of swParts) body.splice(body.indexOf(p), 1);
  }

  // 5. mirror glass: UVs mapped onto the two halves of the rear-view render target
  const mirrors = body.filter(p => /mirror/i.test(p.name) && !/light|led/i.test(p.name));
  const mirrorCam = [new THREE.Vector3(0.5, 0.76, 0.3), new THREE.Vector3(-0.5, 0.76, 0.3)];
  for (const m of mirrors) {
    const pos = m.geo.attributes.position;
    const bb = [new THREE.Box3(), new THREE.Box3()];
    for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i); bb[v.x > 0 ? 0 : 1].expandByPoint(v); }
    const uv = new Float32Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i); const k = v.x > 0 ? 0 : 1, b = bb[k];
      const u = (v.x - b.min.x) / Math.max(1e-4, b.max.x - b.min.x), w = (v.y - b.min.y) / Math.max(1e-4, b.max.y - b.min.y);
      uv[i * 2] = k * 0.5 + u * 0.5; uv[i * 2 + 1] = w;
    }
    m.geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    bb.forEach((b, k) => { if (!b.isEmpty()) mirrorCam[k] = b.getCenter(new THREE.Vector3()); });
  }

  // 6. driver eye point: just above and in front of the top of the seat-belt harness
  // F1 drivers sit very low: eyes just above the top of the steering wheel, ~55 cm behind it
  let eye = new THREE.Vector3(0, 0.8, -0.16);
  if (sw) eye = new THREE.Vector3(0, sw.center.y + 0.15, sw.center.z - 0.56);
  if (ref) { eye = ref.eye; }

  // 7. camera anchors: top of the roll hoop/airbox (T-cam) and the top of the nose
  let cams = ref && ref.cams;
  if (!cams) {
    let hoopY = 0, frontZ = 0, noseY = 0;
    const v = new THREE.Vector3();
    for (const p of body) {
      const pos = p.geo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i);
        if (Math.abs(v.x) < 0.2 && v.z < eye.z - 0.15 && v.z > eye.z - 1.1) hoopY = Math.max(hoopY, v.y);
        if (Math.abs(v.x) < 0.3) frontZ = Math.max(frontZ, v.z);
      }
    }
    for (const p of body) {
      const pos = p.geo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i);
        if (Math.abs(v.x) < 0.08 && v.z > frontZ - 1.0 && v.z < frontZ - 0.5) noseY = Math.max(noseY, v.y);
      }
    }
    cams = { tcam: new THREE.Vector3(0, hoopY + 0.13, eye.z - 0.42), nose: new THREE.Vector3(0, Math.max(0.5, noseY + 0.09), frontZ - 0.72), frontZ };
  }

  // 8. one draw call per distinct material (the mirror glass keeps its own meshes: it gets the mirror texture)
  const bodyMerged = mergeLookalikes(body, mirrors);
  const wheelMerged = wheelParts.map(l => mergeLookalikes(l));
  if (sw) sw.parts = mergeLookalikes(sw.parts, [sw.lcd]); // the LCD keeps its own mesh: it shows the live display
  bodyMerged.forEach(p => { p.geo.computeBoundingSphere(); });
  return { body: bodyMerged, wheels, wheelParts: wheelMerged, sw, mirrors, mirrorCam, eye, cams, rawWheels: raw };
}

// ---------- tyre compounds ----------
// The models come with red or yellow sidewall markings baked in their texture: repaint whatever is coloured there
// (the rubber itself is grey) in the colour of the compound fitted.
const BAND = { soft: [1, 0.012, 0.008], medium: [1, 0.6, 0.01], hard: [0.88, 0.88, 0.88] }; // linear RGB
const tyreMats = new Map();
const isTyre = p => /tyre|tire|sidewall|tread/i.test(p.name) && !!p.mat?.map;
function compoundMat(mat, compound) {
  const key = mat.uuid + compound;
  if (tyreMats.has(key)) return tyreMats.get(key);
  const m = mat.clone(), band = { value: new THREE.Vector3(...BAND[compound]) };
  m.onBeforeCompile = sh => {
    sh.uniforms.uBand = band;
    sh.fragmentShader = 'uniform vec3 uBand;\n' + sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
      { float hi = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b)), lo = min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b));
        diffuseColor.rgb = mix(diffuseColor.rgb, uBand * hi, smoothstep(0.35, 0.7, (hi - lo) / max(hi, 1e-3)) * smoothstep(0.01, 0.05, hi)); }`);
  };
  m.customProgramCacheKey = () => 'tyreBand';
  tyreMats.set(key, m);
  return m;
}

// ---------- per-car instance ----------
function meshesFrom(list, { shadow = true } = {}) {
  const g = new THREE.Group();
  for (const p of list) {
    const m = new THREE.Mesh(p.geo, p.mat);
    m.castShadow = shadow; m.receiveShadow = true;
    m.userData.part = p;
    g.add(m);
  }
  return g;
}

export function buildRealCar(team, { player = false, compound = 'soft' } = {}) {
  const T = templates[team.model];
  const root = new THREE.Group(); root.name = 'car-' + team.name;
  const body = new THREE.Group(); root.add(body);

  // body (full detail near the camera, simplified further away)
  const hiBody = meshesFrom(T.hi.body), loBody = meshesFrom(T.lo.body);
  if (player) body.add(hiBody);
  else { const lod = new THREE.LOD(); lod.addLevel(hiBody, 0); lod.addLevel(loBody, 28); body.add(lod); }

  // steering wheel on its column
  const src = (player ? T.hi : T.lo).sw || T.hi.sw;
  const steeringWheel = new THREE.Group();
  let display = null;
  if (src) {
    steeringWheel.position.copy(src.center);
    steeringWheel.rotation.x = src.tilt;
    const g = meshesFrom(src.parts, { shadow: false });
    steeringWheel.add(g);
    // live display on the steering wheel LCD
    const canvas = document.createElement('canvas'); canvas.width = 256; canvas.height = 160;
    const tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace;
    display = { canvas, ctx: canvas.getContext('2d'), tex };
    if (player) g.children.forEach(m => { if (m.userData.part === src.lcd) m.material = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }); });
  } else {
    const canvas = document.createElement('canvas'); canvas.width = 256; canvas.height = 160;
    display = { canvas, ctx: canvas.getContext('2d'), tex: new THREE.CanvasTexture(canvas) };
  }
  // AI cars: the steering wheel (~10 small meshes) only on the close-up model, it can't be seen from further away
  (player ? body : hiBody).add(steeringWheel);

  // wheels: steer group (front) > spin group > LOD(hi, lo)
  const wheels = [];
  for (let k = 0; k < 4; k++) {
    const group = new THREE.Group();
    group.position.copy(T.hi.wheels[k].c);
    const spin = new THREE.Group();
    const discMat = new THREE.MeshStandardMaterial({ color: 0x2a2a2a, emissive: 0xff4a00, emissiveIntensity: 0, roughness: 0.5, metalness: 0.4 });
    const make = (parts) => { const g = meshesFrom(parts); g.children.forEach(m => { if (m.userData.part.disc) m.material = discMat; }); return g; };
    if (player) spin.add(make(T.hi.wheelParts[k]));
    else { const lod = new THREE.LOD(); lod.addLevel(make(T.hi.wheelParts[k]), 0); lod.addLevel(make(T.lo.wheelParts[k]), 28); spin.add(lod); }
    group.add(spin);
    root.add(group);
    wheels.push({ group, spin, front: k < 2, discMat });
  }

  // fit a compound on one wheel, or on all four
  const setCompound = (c, only = -1) => wheels.forEach((w, k) => {
    if (only >= 0 && k !== only) return;
    w.spin.traverse(o => { const p = o.userData.part; if (o.isMesh && p && isTyre(p)) o.material = compoundMat(p.mat, c); });
  });
  setCompound(compound);

  // a driver (helmet + shoulders) for the outside views; hidden in the cockpit / VR
  const eye = T.hi.eye.clone();
  const driver = new THREE.Group();
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.135, 28, 18), new THREE.MeshPhysicalMaterial({ color: team.accent, roughness: 0.25, metalness: 0.2, clearcoat: 1 }));
  helmet.scale.set(1, 1.05, 1.12); helmet.position.copy(eye).add(new THREE.Vector3(0, -0.02, -0.03)); helmet.castShadow = true;
  const visor = new THREE.Mesh(new THREE.SphereGeometry(0.137, 20, 10, -Math.PI * 0.32, Math.PI * 0.64, Math.PI * 0.36, Math.PI * 0.2), new THREE.MeshPhysicalMaterial({ color: 0x111111, roughness: 0.05, metalness: 0.9, clearcoat: 1 }));
  visor.scale.copy(helmet.scale); visor.position.copy(helmet.position);
  const shoulders = new THREE.Mesh(new THREE.CapsuleGeometry(0.1, 0.32, 4, 8), new THREE.MeshStandardMaterial({ color: team.base, roughness: 0.8 }));
  shoulders.rotation.z = Math.PI / 2; shoulders.position.copy(eye).add(new THREE.Vector3(0, -0.2, -0.05));
  driver.add(helmet, visor, shoulders);
  body.add(driver);

  // mirror glass meshes (the player's get the render-target material in main.js)
  const mirrors = hiBody.children.filter(m => T.hi.mirrors.includes(m.userData.part));

  return {
    root, body, wheels, steeringWheel, driver, helmet, mirrors, display, eye, setCompound,
    mirrorsReady: true, mirrorCamPos: T.hi.mirrorCam, cams: T.hi.cams,
    drsPivot: new THREE.Object3D(), rainLight: new THREE.Object3D(), real: true,
  };
}
