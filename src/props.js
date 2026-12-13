// Trackside props from free Sketchfab models (CC Attribution 4.0 — see README):
//   tyre walls with conveyor-belt covers and TecPro blocks on the outside of corners,
//   brake distance boards, F1 garages in the pit boxes, the safety car, cones, and a real crowd.
// Models are optimised by tools/process-props.mjs into public/assets/props/.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { SURF } from './track.js';
import { TEAMS as SIGN_TEAMS } from './car.js';

const BASE = `${(import.meta.env?.BASE_URL ?? "/")}assets/props/`;
const IDS = ['racepack', 'tecpro', 'garage', 'safetycar', 'crowd', 'crew'];
const G = {};
const UP = new THREE.Vector3(0, 1, 0);

export async function loadProps(onProgress = () => {}) {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  let done = 0;
  await Promise.all(IDS.map(id => loader.loadAsync(BASE + id + '.glb')
    .then(g => { G[id] = g; })
    .catch(e => console.warn('prop not loaded:', id, e.message))
    .finally(() => onProgress(++done / IDS.length))));
}
export const hasProps = () => !!G.racepack;
// rigged pit crew character (optional: the pit stops fall back to simple figures without it)
export const crewModel = () => G.crew || null;

// ---------- helpers ----------
const matCache = new Map();
function fixMaterial(m, geo) {
  const hasUV = !!geo.attributes.uv;
  const key = m.uuid + hasUV;
  if (matCache.has(key)) return matCache.get(key);
  const c = m.clone();
  for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap', 'clearcoatMap', 'clearcoatNormalMap', 'clearcoatRoughnessMap', 'sheenColorMap', 'sheenRoughnessMap', 'specularIntensityMap', 'specularColorMap', 'transmissionMap', 'thicknessMap', 'iridescenceMap', 'iridescenceThicknessMap', 'anisotropyMap', 'lightMap', 'bumpMap']) {
    const t = c[k]; if (!t) continue;
    if (!hasUV) { c[k] = null; continue; }
    // some models reference UV sets that were dropped (uv4…): fall back to the first set
    if (t.channel > 0 && !geo.attributes['uv' + t.channel]) { const t2 = t.clone(); t2.channel = 0; c[k] = t2; }
  }
  if (!hasUV && m.map) { c.color.copy(m.color).multiply(averageColor(m.map)); c.roughness = Math.max(c.roughness, 0.6); } // geometry-only (crunched) parts keep the texture's average colour
  matCache.set(key, c);
  return c;
}
function averageColor(tex) {
  const img = tex.image, col = new THREE.Color(0.5, 0.5, 0.5);
  if (!img || !img.width) return col;
  const cv = document.createElement('canvas'); cv.width = cv.height = 8;
  const x = cv.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0, 8, 8);
  const d = x.getImageData(0, 0, 8, 8).data; let r = 0, g = 0, b = 0;
  for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
  return col.setRGB(r / 64 / 255, g / 64 / 255, b / 64 / 255, THREE.SRGBColorSpace);
}
// meshopt-quantised attributes are normalised integers: transforming them in place would clamp to [-1, 1]
function toFloat(geo) {
  for (const [name, at] of Object.entries(geo.attributes)) {
    if (at.array instanceof Float32Array && !at.isInterleavedBufferAttribute) continue;
    const n = at.count, k = at.itemSize, out = new Float32Array(n * k);
    for (let i = 0; i < n; i++) for (let c = 0; c < k; c++) out[i * k + c] = at.getComponent(i, c);
    geo.setAttribute(name, new THREE.BufferAttribute(out, k));
  }
  return geo;
}
// meshes of a glTF baked into world space: [{geo, mat, name}]
function parts(root, test = () => true) {
  root.updateMatrixWorld(true);
  const out = [];
  root.traverse(o => {
    if (!o.isMesh || o.isSkinnedMesh || !test(o)) return;
    const geo = toFloat(o.geometry.clone()); geo.applyMatrix4(o.matrixWorld);
    if (!geo.attributes.normal) geo.computeVertexNormals();
    out.push({ geo, mat: fixMaterial(o.material, geo), name: o.name + ' ' + (o.material.name || '') });
  });
  return out;
}
// recentre a set of parts: origin at the bottom centre (optionally rotated first)
function proto(list, { rotY = 0, scale = 1 } = {}) {
  const box = new THREE.Box3();
  for (const p of list) { if (rotY) p.geo.rotateY(rotY); if (scale !== 1) p.geo.scale(scale, scale, scale); p.geo.computeBoundingBox(); box.union(p.geo.boundingBox); }
  const c = box.getCenter(new THREE.Vector3());
  for (const p of list) p.geo.translate(-c.x, -box.min.y, -c.z);
  return { parts: list, size: box.getSize(new THREE.Vector3()) };
}
function instanced(pr, mats, { cast = true, receive = true } = {}) {
  const g = new THREE.Group();
  if (!mats.length) return g;
  for (const p of pr.parts) {
    const im = new THREE.InstancedMesh(p.geo, p.mat, mats.length);
    mats.forEach((m, i) => im.setMatrixAt(i, m));
    im.castShadow = cast; im.receiveShadow = receive;
    im.computeBoundingSphere(); im.computeBoundingBox();
    g.add(im);
  }
  return g;
}
// world matrix: local +z points along `dir` (horizontal), y up
function basis(pos, dir, scale = 1) {
  const Z = new THREE.Vector3(dir.x, 0, dir.z).normalize();
  const X = new THREE.Vector3().crossVectors(UP, Z);
  return new THREE.Matrix4().makeBasis(X, UP, Z).scale(new THREE.Vector3(scale, scale, scale)).setPosition(pos);
}
const rng = (() => { let s = 1234567; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();

// ---------- build ----------
export function buildProps(scene, track, quality, scenery) {
  const root = new THREE.Group(); root.name = 'props';
  const lod = [];  // [{ obj, centre, range }] hidden when the camera is far
  if (G.racepack) {
    buildBarriers(root, track, lod);
    buildBoards(root, track, scenery);
    buildCones(root, track, scenery);
  }
  if (G.garage) buildGarages(root, track, scenery, lod);
  if (G.safetycar) buildSafetyCar(root, track, scenery);
  const realCrowd = G.crowd ? buildCrowd(root, scenery) : null;
  scene.add(root);
  const tmp = new THREE.Vector3();
  return {
    group: root,
    // VR: the scanned crowd (~600 triangles a person, thousands of them, drawn once per eye) is swapped
    // for the light procedural one from scenery.js
    setLiteCrowd(lite) {
      const c = scenery?.userData.crowd;
      if (realCrowd) realCrowd.forEach(im => { im.visible = !lite; });
      if (c) {
        c.bodies.visible = c.heads.visible = !lite && !realCrowd;
        c.lite.forEach(im => { im.visible = lite; });
      }
    },
    // VR: the detailed pit garages only when close
    lodScale: 1,
    update(camera) {
      camera.getWorldPosition(tmp);
      const k = this.lodScale;
      for (const l of lod) l.obj.visible = tmp.distanceToSquared(l.centre) < l.range * l.range * k * k;
    },
  };
}

// tyre walls (gravel run-offs) and TecPro (asphalt run-offs) in front of the outer wall of every corner
function buildBarriers(root, track, lod) {
  const rp = G.racepack.scene;
  // the variant with a full belt cover; tyres are drawn only near the camera, the belt + a dark block everywhere
  const tyreAll = proto(parts(rp, o => /^barrier_tyre_barrier_tyre/.test(o.name)));
  const tyre = { parts: tyreAll.parts.filter(p => !/tyre_2/.test(p.name)), size: tyreAll.size }; // stacked tyres behind the belt
  // smooth red PVC belt across the front (the scanned one is too heavy to repeat ~1000 times)
  const beltGeo = new THREE.BoxGeometry(tyreAll.size.x * 0.985, tyreAll.size.y * 0.97, 0.05);
  beltGeo.translate(0, tyreAll.size.y * 0.485, tyreAll.size.z / 2 - 0.025);
  const belt = { parts: [{ geo: beltGeo, mat: new THREE.MeshStandardMaterial({ color: 0xe8202a, emissive: 0x3a0306, roughness: 0.5, metalness: 0 }) }] };
  const blockGeo = new THREE.BoxGeometry(tyreAll.size.x * 0.99, tyreAll.size.y * 0.8, tyreAll.size.z * 0.8); blockGeo.translate(0, tyreAll.size.y * 0.4, 0);
  const block = { parts: [{ geo: blockGeo, mat: new THREE.MeshStandardMaterial({ color: 0x141416, roughness: 0.9 }) }] };
  const tecRed = G.tecpro && proto(parts(G.tecpro.scene, o => /TECPRO_Red/i.test(o.material.name)), { rotY: Math.PI / 2 });
  const tecWhite = G.tecpro && proto(parts(G.tecpro.scene, o => /TECPRO_White/i.test(o.material.name)), { rotY: Math.PI / 2 });
  // which samples get a barrier: the run-off zone of each corner, where the wall is far from the track
  const n = track.n;
  const masks = [new Uint8Array(n), new Uint8Array(n)];
  for (const c of track.corners) {
    const side = c.dir > 0 ? 0 : 1;
    for (let j = c.start - 12; j < c.end + 26; j++) {
      const i = track.idx(j);
      if (track.wall[side][i] > track.half + 14) masks[side][i] = 1;
    }
  }
  const tyreM = [], redM = [], whiteM = [];
  for (const side of [0, 1]) {
    const sgn = side ? 1 : -1;
    for (const [a, b] of track.ranges(masks[side])) {
      const mid = track.idx(Math.floor((a + b) / 2));
      const useTec = tecRed && track.runoff[side][mid] === SURF.ASPHALT;
      const depth = useTec ? tecRed.size.z : tyre.size.z;
      const step = useTec ? tecRed.size.x * 0.86 : tyre.size.x * 0.98;
      // walk the wall line, dropping a piece every `step` metres
      let acc = step / 2, k = 0, prev = null;
      for (let j = a; j < b; j++) {
        const i = track.idx(j), w = track.wall[side][i];
        const inward = new THREE.Vector3(-track.nx(i) * sgn, 0, -track.nz(i) * sgn);
        const p = new THREE.Vector3(track.px[i] + track.nx(i) * w * sgn, track.py[i] - 0.1, track.pz[i] + track.nz(i) * w * sgn);
        track.barrier[side][i] = depth + 0.1;
        if (prev) acc += p.distanceTo(prev);
        prev = p;
        if (acc < step) continue;
        acc -= step;
        const pos = p.clone().addScaledVector(inward, depth / 2 + 0.06);
        const m = basis(pos, inward);
        if (useTec) (k++ % 2 ? whiteM : redM).push(m); else tyreM.push(m);
      }
    }
  }
  root.add(instanced(belt, tyreM), instanced(block, tyreM, { cast: true }));
  // detailed tyres in chunks of 8 segments, swapped in near the camera
  for (let k = 0; k < tyreM.length; k += 8) {
    const chunk = tyreM.slice(k, k + 8);
    const obj = instanced(tyre, chunk, { cast: false });
    const centre = new THREE.Vector3(); chunk.forEach(m => centre.add(new THREE.Vector3().setFromMatrixPosition(m))); centre.divideScalar(chunk.length);
    lod.push({ obj, centre, range: 90 });
    root.add(obj);
  }
  if (tecRed) { root.add(instanced(tecRed, redM)); root.add(instanced(tecWhite, whiteM)); }
}

// 200/150/100/50 m boards before the heavy braking zones (replace the procedural ones)
function buildBoards(root, track, scenery) {
  const rp = G.racepack.scene;
  scenery?.traverse(o => { if (o.userData.distanceBoard) o.visible = false; });
  const boards = {};
  for (const d of [200, 150, 100, 50]) boards[d] = proto(parts(rp, o => new RegExp(`^brake_tablet_${d}_`).test(o.name)), { scale: 2.2 });
  const mats = { 200: [], 150: [], 100: [], 50: [] };
  for (const c of track.corners) {
    const entry = track.lineSpeed[track.idx(c.start - 120)], apex = track.lineSpeed[c.apex];
    if (entry - apex < 22) continue;
    let bp = c.apex;
    for (let k = 0; k < 400; k++) { const i = track.idx(c.apex - k); if (track.lineSpeed[i] >= entry - 1) { bp = i; break; } }
    const side = c.dir > 0 ? -1 : 1; // outside of the corner
    for (const dist of [200, 150, 100, 50]) {
      const s = (bp + 10) * track.ds - dist + 50;
      const i = track.idx(Math.round(s / track.ds));
      const pos = track.pointAt(s, side * (track.half + 3.4));
      mats[dist].push(basis(pos, new THREE.Vector3(track.tx[i], 0, track.tz[i]))); // printed face (-z) towards the oncoming cars
    }
  }
  for (const d of [200, 150, 100, 50]) root.add(instanced(boards[d], mats[d], { cast: true }));
}

function buildCones(root, track, scenery) {
  const pit = scenery?.userData.pit; if (!pit) return;
  const cone = proto(parts(G.racepack.scene, o => /^conus_clear/.test(o.name)));
  const mats = [];
  // a line of cones at both ends of the pit lane
  for (const s0 of [pit.s0 + 4, pit.s1 - 4]) for (let k = 0; k < 6; k++) {
    const s = s0 + (s0 < pit.s1 - 10 ? k : -k) * 2.2;
    const i = track.idx(Math.round(s / track.ds));
    mats.push(basis(track.pointAt(s, track.half + 5.6 + (k % 2) * 0.1), new THREE.Vector3(track.tx[i], 0, track.tz[i])));
  }
  root.add(instanced(cone, mats));
}

// F1 garages: a team-coloured, brightly lit box (back wall, side walls, ceiling) furnished with
// the props of the Sketchfab garage (tyre racks, tool chests, jacks…), two car bays per box.
function buildGarages(root, track, scenery, lod) {
  const pit = scenery?.userData.pit; if (!pit) return;
  const free = 14.8;
  const raw = proto(parts(G.garage.scene));
  const seen = new Set();
  for (const p of raw.parts) { // lit from inside: no slab shadow, a little self-illumination
    const m = p.mat; if (seen.has(m)) continue; seen.add(m);
    if (m.map) { m.emissiveMap = m.map; m.emissive.setRGB(1, 1, 1); m.emissiveIntensity = 0.3; }
    else m.emissive.copy(m.color).multiplyScalar(0.3);
  }
  const sc = free / (raw.size.x * 2);
  const gar = proto(raw.parts, { rotY: -Math.PI / 2, scale: sc });
  const depth = gar.size.x;
  // keep the furniture only: the shell has closed doors at both ends, our pit building is the shell
  gar.parts = gar.parts.filter(p => !/scifigarage|GAR_Door|GAR_Floor/.test(p.name));
  const groups = [];
  const pos = [], col = [];
  const c = new THREE.Color(), white = new THREE.Color(0.86, 0.87, 0.88), ceil = new THREE.Color(1, 1, 1);
  const quad = (M, a, b, cc, d, color) => { // 4 corners (local), two triangles
    for (const v of [a, b, cc, a, cc, d]) { const w = new THREE.Vector3(...v).applyMatrix4(M); pos.push(w.x, w.y, w.z); col.push(color.r, color.g, color.b); }
  };
  for (let b = 0; b < pit.bays; b++) {
    const s = pit.s0 + b * 16 + 8;
    const M = pit.bayMatrix(s);
    const gi = Math.floor(b / 2);
    groups[gi] ??= { mats: [] };
    for (const z of [-0.2 - free / 4, -0.2 + free / 4]) groups[gi].mats.push(M.clone().multiply(new THREE.Matrix4().makeTranslation(10 - depth / 2, 0.02, z)));
    const team = SIGN_TEAMS[b % SIGN_TEAMS.length];
    c.set(team.base).lerp(white, 0.15);
    const x0 = -1.96, x1 = 10, z0 = -7.58, z1 = 7.18, y1 = 5.18;
    quad(M, [x0, 0, z1], [x0, y1, z1], [x0, y1, z0], [x0, 0, z0], c);               // back wall, team colour
    quad(M, [x0, 0, z0], [x0, y1, z0], [x1, y1, z0], [x1, 0, z0], white);           // side walls
    quad(M, [x1, 0, z1], [x1, y1, z1], [x0, y1, z1], [x0, 0, z1], white);
    quad(M, [x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], ceil);          // ceiling (light panels)
  }
  const shell = new THREE.BufferGeometry();
  shell.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  shell.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  root.add(new THREE.Mesh(shell, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, color: 0xb8b8b8 })));
  for (const gp of groups) {
    const obj = instanced(gar, gp.mats, { cast: false, receive: false });
    const centre = new THREE.Box3().setFromObject(obj).getCenter(new THREE.Vector3());
    lod.push({ obj, centre, range: 190 });
    root.add(obj);
  }
}

function buildSafetyCar(root, track, scenery) {
  const pit = scenery?.userData.pit; if (!pit) return;
  const car = G.safetycar.scene;
  const box = new THREE.Box3().setFromObject(car), c = box.getCenter(new THREE.Vector3());
  const holder = new THREE.Group();
  car.position.set(-c.x, -box.min.y, -c.z);
  car.traverse(o => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; o.material = fixMaterial(o.material, o.geometry); } });
  holder.add(car);
  // parked past the last garage, clear of the fast lane and of the boxes
  const s = track.startS + 30, i = track.idx(Math.round(s / track.ds));
  holder.applyMatrix4(basis(track.pointAt(s, track.half + 19), new THREE.Vector3(track.tx[i], 0, track.tz[i])));
  root.add(holder);
}

// grandstand crowd: the animated characters frozen in a standing pose, instanced on the terraces
function buildCrowd(root, scenery) {
  const crowd = scenery?.userData.crowd; if (!crowd) return;
  const gl = G.crowd;
  const mixer = new THREE.AnimationMixer(gl.scene);
  if (gl.animations[0]) { mixer.clipAction(gl.animations[0]).play(); mixer.setTime(0.32); }
  gl.scene.updateMatrixWorld(true);
  const chars = [];
  const v = new THREE.Vector3();
  gl.scene.traverse(o => {
    if (!o.isSkinnedMesh) return;
    o.skeleton.update();
    const src = o.geometry, n = src.attributes.position.count, out = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { o.getVertexPosition(i, v); v.applyMatrix4(o.matrixWorld); out.set([v.x, v.y, v.z], i * 3); }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(out, 3));
    if (src.attributes.uv) geo.setAttribute('uv', src.attributes.uv.clone());
    if (src.index) geo.setIndex(src.index.clone());
    geo.computeVertexNormals(); geo.computeBoundingBox();
    const b = geo.boundingBox, h = b.max.y - b.min.y, c = b.getCenter(new THREE.Vector3());
    geo.translate(-c.x, -b.min.y, -c.z);
    const k = 1.72 / h; geo.scale(k, k, k);
    geo.rotateY(-Math.PI / 2); // characters face +z; the terraces face local -x (towards the track)
    chars.push({ geo, mat: o.material });
  });
  if (!chars.length) return null;
  const mat = chars[0].mat.clone(); mat.roughness = 0.85;
  const lists = chars.map(() => []);
  const off = new THREE.Matrix4().makeTranslation(-0.27, 0, 0); // stand at the front of the step, not in the seat
  crowd.base.forEach(m => lists[(rng() * chars.length) | 0].push(m.clone().multiply(off)));
  const meshes = chars.map((c, k) => {
    const im = new THREE.InstancedMesh(c.geo, mat, lists[k].length);
    lists[k].forEach((m, i) => im.setMatrixAt(i, m));
    im.receiveShadow = true; im.computeBoundingSphere();
    root.add(im);
    return im;
  });
  crowd.bodies.visible = crowd.heads.visible = false;
  return meshes;
}
