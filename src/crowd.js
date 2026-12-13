// A living grandstand crowd.
// The scanned characters (a Mixamo rig with a walk cycle) are re-posed procedurally into standing loops: a calm
// one (arms down, arms crossed, filming with a phone, hands on the railing) and an excited one (arms up, clapping,
// waving, fist pumps, a little jump). Each loop is baked once into a vertex animation texture, so thousands of
// spectators animate on the GPU from one instanced draw per character. Who cheers is decided per spectator in
// the vertex shader: the cars passing in front of them, plus moments of the race (lights out, the finish…).
// About half the fans wear team colours (the shirt is found from the skinning weights), some wave team flags.
import * as THREE from 'three';
import { TEAMS } from './car.js';

const F = 16;           // frames per loop
const MAX_CARS = 6;     // cars the crowd reacts to (the nearest to the stands)
const _v = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();

// ---------- procedural posing on the Mixamo rig ----------
function boneMap(skel) {
  const m = {};
  for (const b of skel.bones) {
    const k = /mixamorig:?([A-Za-z]+)/.exec(b.name)?.[1];
    if (k) m[k] = b;
  }
  return m;
}
// rotate `bone` so that the segment bone → child points along `dir` (scene space), keeping the hierarchy
function aim(bone, child, dir) {
  bone.updateWorldMatrix(true, true);
  bone.getWorldPosition(_a); child.getWorldPosition(_b);
  const cur = _b.sub(_a).normalize();
  _q.setFromUnitVectors(cur, _v.copy(dir).normalize());
  bone.getWorldQuaternion(_q2);
  _q2.premultiply(_q);                                       // new world rotation
  bone.parent.getWorldQuaternion(_q).invert();
  bone.quaternion.copy(_q.multiply(_q2));
  bone.updateWorldMatrix(false, true);
}
function turn(bone, axis, angle) {
  bone.getWorldQuaternion(_q2);
  _q2.premultiply(_q.setFromAxisAngle(axis, angle));
  bone.parent.getWorldQuaternion(_q).invert();
  bone.quaternion.copy(_q.multiply(_q2));
  bone.updateWorldMatrix(false, true);
}
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const Y = V(0, 1, 0);

// arm directions (scene space: the character faces +z, its left hand is +x); s = +1 left arm, -1 right arm
const CALM = [
  (s, t) => ({ arm: V(s * 0.22, -1, 0.06), fore: V(s * 0.08, -1, 0.22 + 0.04 * Math.sin(t * 6.28)) }),       // arms down
  (s) => ({ arm: V(s * 0.18, -0.75, 0.45), fore: V(-s * 0.95, 0.12, 0.3) }),                                 // arms crossed
  (s, t) => s < 0 ? { arm: V(-0.12, -0.25, 0.95), fore: V(0.25, 0.85, 0.45 + 0.05 * Math.sin(t * 6.28)) }     // filming with a phone
    : { arm: V(0.22, -1, 0.08), fore: V(0.05, -1, 0.3) },
  (s) => ({ arm: V(s * 0.2, -0.55, 0.8), fore: V(s * 0.05, -0.65, 0.75) }),                                   // hands on the railing
];
const EXCITED = [
  (s, t) => { const k = Math.sin(t * 12.57); return { arm: V(s * 0.5, 1, 0.12), fore: V(s * (0.25 + 0.2 * k), 1, 0.25 - 0.2 * k) }; }, // arms up, pumping
  (s, t) => { const k = 0.5 + 0.5 * Math.cos(t * 25.13); return { arm: V(s * 0.22, 0.05, 0.95), fore: V(-s * (0.15 + 0.55 * k), 0.5, 0.8) }; }, // clapping
  (s, t) => s < 0 ? { arm: V(-0.45, 1, 0.08), fore: V(-0.25 + 0.75 * Math.sin(t * 12.57), 1, 0.15) }         // waving
    : { arm: V(0.25, -1, 0.15), fore: V(0.1, -0.6, 0.7) },
  (s, t) => s < 0 ? { arm: V(-0.3, 0.75 + 0.35 * Math.sin(t * 12.57), 0.5), fore: V(-0.1, 1, 0.15) }          // fist pump
    : { arm: V(0.3, 0.75 + 0.35 * Math.sin(t * 12.57 + 1), 0.5), fore: V(0.1, 1, 0.15) },
];

function pose(B, kind, variant, t) {
  const calm = kind === 0;
  // legs: standing, knees a little soft
  for (const [up, leg, foot, s] of [[B.LeftUpLeg, B.LeftLeg, B.LeftFoot, 1], [B.RightUpLeg, B.RightLeg, B.RightFoot, -1]]) {
    if (!up || !leg || !foot) continue;
    aim(up, leg, V(s * 0.09, -1, 0.05));
    aim(leg, foot, V(s * 0.02, -1, -0.05));
  }
  // spine: sway when calm, leaning in when excited
  if (B.Spine2 && B.Neck) aim(B.Spine2, B.Neck, calm ? V(0.03 * Math.sin(t * 6.28), 1, 0.02) : V(0.04 * Math.sin(t * 12.57), 1, 0.12));
  // arms
  const fn = (calm ? CALM : EXCITED)[variant % 4];
  for (const [arm, fore, end, s] of [[B.LeftArm, B.LeftForeArm, null, 1], [B.RightArm, B.RightForeArm, null, -1]]) {
    if (!arm || !fore) continue;
    const d = fn(s, t);
    aim(arm, fore, d.arm);
    // the forearm has no child joint: aim it with the vector elbow → its first skinned extremity (approximated
    // by continuing along the bone's own axis, measured once in the bind pose)
    aimFore(fore, d.fore);
  }
  // head follows the action a little
  if (B.Neck) turn(B.Neck, Y, calm ? 0.25 * Math.sin(t * 6.28 + variant) : 0.1 * Math.sin(t * 12.57));
}
// forearm: rotate so its long axis (stored in userData.axis, bone-local) points along dir
function aimFore(bone, dir) {
  bone.updateWorldMatrix(true, false);
  const ax = bone.userData.axis;
  bone.getWorldQuaternion(_q2);
  const cur = _a.copy(ax).applyQuaternion(_q2).normalize();
  _q.setFromUnitVectors(cur, _v.copy(dir).normalize());
  _q2.premultiply(_q);
  bone.parent.getWorldQuaternion(_q).invert();
  bone.quaternion.copy(_q.multiply(_q2));
  bone.updateWorldMatrix(false, true);
}

// ---------- baking ----------
// one character: returns its normalised geometry (with vertex ids + shirt mask) and the two looping animations
function bakeCharacter(o, gl) {
  const skel = o.skeleton, B = boneMap(skel);
  const src = o.geometry, n = src.attributes.position.count;
  // the nodes' own pose as the starting point (Skeleton.pose() would apply the armature's transform twice)
  const rest = skel.bones.map(b => [b.position.clone(), b.quaternion.clone(), b.scale.clone()]);
  const reset = () => { skel.bones.forEach((b, i) => { b.position.copy(rest[i][0]); b.quaternion.copy(rest[i][1]); b.scale.copy(rest[i][2]); }); gl.scene.updateMatrixWorld(true); };
  // forearm axis: from the elbow towards the vertices it mostly moves (the hand)
  reset();
  for (const fore of [B.LeftForeArm, B.RightForeArm]) {
    if (!fore) continue;
    const bi = skel.bones.indexOf(fore), sum = new THREE.Vector3(), elbow = fore.getWorldPosition(new THREE.Vector3());
    let cnt = 0;
    const si = src.attributes.skinIndex, sw = src.attributes.skinWeight;
    for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) if (si.getComponent(i, k) === bi && sw.getComponent(i, k) > 0.6) { o.getVertexPosition(i, _v); _v.applyMatrix4(o.matrixWorld); sum.add(_v); cnt++; }
    const tip = cnt ? sum.divideScalar(cnt) : elbow.clone().add(V(0, -0.2, 0));
    const wq = fore.getWorldQuaternion(new THREE.Quaternion()).invert();
    fore.userData.axis = tip.sub(elbow).applyQuaternion(wq).normalize();
  }
  // shirt: the torso and the upper arms (dominant bone), between the waist and the shoulders (set below)
  const shirtBones = new Set([B.Spine2, B.Hips, B.LeftShoulder, B.RightShoulder, B.LeftArm, B.RightArm].filter(Boolean).map(b => skel.bones.indexOf(b)));
  const mask = new Float32Array(n);
  { const si = src.attributes.skinIndex, sw = src.attributes.skinWeight;
    for (let i = 0; i < n; i++) { let best = -1, bw = 0; for (let k = 0; k < 4; k++) if (sw.getComponent(i, k) > bw) { bw = sw.getComponent(i, k); best = si.getComponent(i, k); } mask[i] = shirtBones.has(best) ? 1 : 0; } }
  const frames = [];
  const variant = (o.id * 7) % 4, variantX = (o.id * 5 + 1) % 4;
  for (const kind of [0, 1]) for (let f = 0; f < F; f++) {
    reset();
    pose(B, kind, kind ? variantX : variant, f / F);
    gl.scene.updateMatrixWorld(true);
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { o.getVertexPosition(i, _v); _v.applyMatrix4(o.matrixWorld); pos[i * 3] = _v.x; pos[i * 3 + 1] = _v.y; pos[i * 3 + 2] = _v.z; }
    frames.push(pos);
  }
  reset();
  // normalise from the first calm frame: feet on the ground, 1.72 m tall, facing local -x (the track)
  const box = new THREE.Box3();
  for (let i = 0; i < n; i++) box.expandByPoint(_v.fromArray(frames[0], i * 3));
  const c = box.getCenter(new THREE.Vector3()), h = box.max.y - box.min.y, k = 1.72 / h;
  const N = new THREE.Matrix4().makeRotationY(-Math.PI / 2).multiply(new THREE.Matrix4().makeScale(k, k, k)).multiply(new THREE.Matrix4().makeTranslation(-c.x, -box.min.y, -c.z));
  for (let f = 0; f < frames.length; f++) {
    const p = frames[f], bounce = f >= F ? 0.045 * Math.max(0, Math.sin((f - F) / F * 12.57)) : 0;
    for (let i = 0; i < n; i++) { _v.fromArray(p, i * 3).applyMatrix4(N); _v.y += bounce; _v.toArray(p, i * 3); }
  }
  // shirt height band, on the normalised calm pose
  const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  for (let i = 0; i < n; i++) { const y = frames[0][i * 3 + 1]; mask[i] *= sm(0.92, 1.0, y) * (1 - sm(1.42, 1.5, y)); }
  // normals per frame from the posed surface
  const tmp = new THREE.BufferGeometry(); if (src.index) tmp.setIndex(src.index);
  const normals = frames.map(p => { tmp.setAttribute('position', new THREE.BufferAttribute(p, 3)); tmp.computeVertexNormals(); return tmp.attributes.normal.array.slice(); });
  // textures: one row per frame
  const posData = new Uint16Array(n * frames.length * 4), nrmData = new Uint8Array(n * frames.length * 4);
  frames.forEach((p, f) => {
    for (let i = 0; i < n; i++) {
      const o4 = (f * n + i) * 4;
      posData[o4] = THREE.DataUtils.toHalfFloat(p[i * 3]); posData[o4 + 1] = THREE.DataUtils.toHalfFloat(p[i * 3 + 1]); posData[o4 + 2] = THREE.DataUtils.toHalfFloat(p[i * 3 + 2]); posData[o4 + 3] = THREE.DataUtils.toHalfFloat(1);
      const nn = normals[f];
      nrmData[o4] = (nn[i * 3] * 0.5 + 0.5) * 255; nrmData[o4 + 1] = (nn[i * 3 + 1] * 0.5 + 0.5) * 255; nrmData[o4 + 2] = (nn[i * 3 + 2] * 0.5 + 0.5) * 255; nrmData[o4 + 3] = 255;
    }
  });
  const posTex = new THREE.DataTexture(posData, n, frames.length, THREE.RGBAFormat, THREE.HalfFloatType);
  const nrmTex = new THREE.DataTexture(nrmData, n, frames.length, THREE.RGBAFormat, THREE.UnsignedByteType);
  for (const t of [posTex, nrmTex]) { t.minFilter = t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; t.needsUpdate = true; }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(frames[0].slice(), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals[0].slice(), 3));
  if (src.attributes.uv) geo.setAttribute('uv', src.attributes.uv.clone());
  if (src.index) geo.setIndex(src.index.clone());
  const vid = new Float32Array(n); for (let i = 0; i < n; i++) vid[i] = i;
  geo.setAttribute('aVid', new THREE.BufferAttribute(vid, 1));
  geo.setAttribute('aShirt', new THREE.BufferAttribute(mask, 1));
  geo.computeBoundingBox(); geo.boundingBox.max.y += 0.8; // arms up
  return { geo, posTex, nrmTex };
}

// ---------- shaders ----------
const COMMON = /* glsl */`
  uniform float uTime, uGlobal;
  uniform vec3 uCars[${MAX_CARS}];
  attribute vec4 aFan;     // phase, personal excitability, threshold, speed
  attribute vec4 aShirtC;  // team shirt colour (rgb), worn (a)
  float crowdExcite(vec3 ip) {
    float near = 0.0;
    for (int i = 0; i < ${MAX_CARS}; i++) near = max(near, smoothstep(95.0, 18.0, distance(ip.xz, uCars[i].xz)));
    return clamp(aFan.y * (uGlobal + near * 1.1), 0.0, 1.0);
  }
`;

function crowdMaterial(base, ch, U) {
  const m = base.clone();
  m.roughness = 0.85;
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, U, { uPos: { value: ch.posTex }, uNrm: { value: ch.nrmTex } });
    sh.vertexShader = COMMON + /* glsl */`
      uniform sampler2D uPos, uNrm;
      attribute float aVid, aShirt;
      varying vec4 vShirt;
      vec3 vatPos, vatNrm;
      void vat() {
        vec3 ip = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float e = crowdExcite(ip);
        float x = smoothstep(aFan.z - 0.07, aFan.z + 0.07, e);
        float t = fract(uTime * aFan.w * mix(0.55, 1.0, x) + aFan.x) * ${F}.0;
        int f0 = int(t), f1 = (f0 + 1) % ${F};
        float w = fract(t);
        int id = int(aVid + 0.5);
        vec3 pc = mix(texelFetch(uPos, ivec2(id, f0), 0).xyz, texelFetch(uPos, ivec2(id, f1), 0).xyz, w);
        vec3 pe = mix(texelFetch(uPos, ivec2(id, f0 + ${F}), 0).xyz, texelFetch(uPos, ivec2(id, f1 + ${F}), 0).xyz, w);
        vec3 nc = mix(texelFetch(uNrm, ivec2(id, f0), 0).xyz, texelFetch(uNrm, ivec2(id, f1), 0).xyz, w);
        vec3 ne = mix(texelFetch(uNrm, ivec2(id, f0 + ${F}), 0).xyz, texelFetch(uNrm, ivec2(id, f1 + ${F}), 0).xyz, w);
        vatPos = mix(pc, pe, x);
        vatNrm = normalize(mix(nc, ne, x) * 2.0 - 1.0);
        vShirt = vec4(aShirtC.rgb, aShirt * aShirtC.a);
      }
    ` + sh.vertexShader
      .replace('#include <beginnormal_vertex>', 'vat();\nvec3 objectNormal = vatNrm;\n#ifdef USE_TANGENT\nvec3 objectTangent = vec3( tangent.xyz );\n#endif')
      .replace('#include <begin_vertex>', 'vec3 transformed = vatPos;');
    sh.fragmentShader = 'varying vec4 vShirt;\n' + sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
      float lum = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
      diffuseColor.rgb = mix(diffuseColor.rgb, vShirt.rgb * clamp(0.45 + 0.75 * lum, 0.45, 1.0), vShirt.a);`);
  };
  m.customProgramCacheKey = () => 'crowdVAT';
  return m;
}

// flag: a cloth on a pole, held up by a fan, waving harder when they cheer
function flagMaterial(U) {
  const m = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = COMMON + `attribute vec3 aC1, aC2; varying vec3 vC1, vC2; varying vec2 vUv2;\n` + sh.vertexShader.replace('#include <begin_vertex>', `
      vec3 transformed = position;
      vec3 ip = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      float e = crowdExcite(ip);
      float cloth = step(0.02, uv.x);              // the pole (uv.x = 0) stays put
      float sway = sin(uTime * (2.0 + 5.0 * e) + aFan.x * 6.28) * (0.15 + 0.5 * e);
      transformed.z += cloth * uv.x * (0.18 * sin(uv.x * 5.0 - uTime * (4.0 + 6.0 * e) + aFan.x * 6.28) + sway * 0.5);
      transformed.x += sway * (position.y - 1.25) * 0.35;
      vC1 = aC1; vC2 = aC2; vUv2 = uv;`);
    sh.fragmentShader = 'varying vec3 vC1, vC2; varying vec2 vUv2;\n' + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      diffuseColor.rgb = vUv2.x < 0.02 ? vec3(0.75) : (abs(vUv2.y - 0.5) < 0.16 ? vC2 : vC1);`);
  };
  m.customProgramCacheKey = () => 'crowdFlag';
  return m;
}

// ---------- build ----------
export function buildLivingCrowd(root, gl, placements, rng) {
  const chars = [];
  gl.scene.updateMatrixWorld(true);
  gl.scene.traverse(o => { if (o.isSkinnedMesh) chars.push(o); });
  if (!chars.length) return null;
  const U = { uTime: { value: 0 }, uGlobal: { value: 0.1 }, uCars: { value: Array.from({ length: MAX_CARS }, () => new THREE.Vector3(1e6, 0, 1e6)) } };
  const baked = chars.map(o => bakeCharacter(o, gl));
  const base = chars[0].material;
  // team shirts: the more popular teams more often
  const fanTeams = [0, 0, 0, 1, 1, 2, 3, 4, 5, 6, 7, 8].map(i => TEAMS[i % TEAMS.length]);
  const lists = chars.map(() => []);
  placements.forEach(m => lists[(rng() * chars.length) | 0].push(m));
  const meshes = baked.map((ch, k) => {
    const list = lists[k];
    const im = new THREE.InstancedMesh(ch.geo, crowdMaterial(base, ch, U), list.length);
    const fan = new Float32Array(list.length * 4), shirt = new Float32Array(list.length * 4);
    const c = new THREE.Color();
    list.forEach((m, i) => {
      im.setMatrixAt(i, m);
      fan.set([rng(), 0.35 + rng() * 0.75, 0.15 + rng() * 0.55, 0.8 + rng() * 0.4], i * 4);
      const team = rng() < 0.5 ? fanTeams[(rng() * fanTeams.length) | 0] : null;
      if (team) { c.set(rng() < 0.8 ? team.base : team.accent); shirt.set([c.r, c.g, c.b, 1], i * 4); }
    });
    im.geometry = ch.geo.clone();
    im.geometry.setAttribute('aFan', new THREE.InstancedBufferAttribute(fan, 4));
    im.geometry.setAttribute('aShirtC', new THREE.InstancedBufferAttribute(shirt, 4));
    im.receiveShadow = true; im.computeBoundingSphere();
    im.boundingSphere.radius += 2;
    root.add(im);
    return im;
  });
  // flags: ~4% of the fans
  const flagGeo = (() => {
    const cloth = new THREE.PlaneGeometry(0.95, 0.62, 10, 4); cloth.translate(0.475 + 0.02, 2.25, 0);
    const pole = new THREE.CylinderGeometry(0.012, 0.012, 1.45, 5); pole.translate(0, 1.85, 0);
    const uvP = pole.attributes.uv; for (let i = 0; i < uvP.count; i++) uvP.setXY(i, 0, 0.5);
    const g = new THREE.BufferGeometry();
    const merge = [cloth, pole].map(x => x.toNonIndexed());
    const pos = [], nrm = [], uv = [];
    for (const x of merge) { pos.push(...x.attributes.position.array); nrm.push(...x.attributes.normal.array); uv.push(...x.attributes.uv.array); }
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.rotateY(-Math.PI / 2); // cloth flies along the terrace, towards the track side
    return g;
  })();
  const flagM = placements.filter(() => rng() < 0.045);
  const flags = new THREE.InstancedMesh(flagGeo, flagMaterial(U), flagM.length);
  const c1 = new Float32Array(flagM.length * 3), c2 = new Float32Array(flagM.length * 3), ff = new Float32Array(flagM.length * 4);
  const off = new THREE.Matrix4().makeTranslation(-0.1, 0, 0.18);
  flagM.forEach((m, i) => {
    flags.setMatrixAt(i, m.clone().multiply(off));
    const t = fanTeams[(rng() * fanTeams.length) | 0], a = new THREE.Color(t.base), b = new THREE.Color(t.accent);
    a.toArray(c1, i * 3); b.toArray(c2, i * 3);
    ff.set([rng(), 0.6 + rng() * 0.5, 0.3, 1], i * 4);
  });
  flags.geometry.setAttribute('aC1', new THREE.InstancedBufferAttribute(c1, 3));
  flags.geometry.setAttribute('aC2', new THREE.InstancedBufferAttribute(c2, 3));
  flags.geometry.setAttribute('aFan', new THREE.InstancedBufferAttribute(ff, 4));
  flags.computeBoundingSphere(); flags.boundingSphere.radius += 2;
  root.add(flags);
  return { meshes, flags, uniforms: U };
}

// VR: the light crowd (a box and a head per fan) raises and waves its arms on the same cues
export function animateLiteCrowd(liteMeshes, U) {
  const [bodies] = liteMeshes;
  const m = bodies.material;
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = 'float fanY;\n' + COMMON.replace(/attribute vec4 aFan;.*\n/, '').replace(/attribute vec4 aShirtC;.*\n/, '').replace(/aFan\.y/g, 'fanY') + `
      attribute float aArm, aLeg;
      float hash(float n) { return fract(sin(n) * 43758.5453); }
    ` + sh.vertexShader
      .replace('#include <begin_vertex>', `
        vec3 transformed = position;
        float id = float(gl_InstanceID);
        fanY = 0.35 + 0.75 * hash(id * 1.7);
        if (aArm != 0.0) {
          vec3 ip = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          float e = crowdExcite(ip);
          float th = 0.15 + 0.55 * hash(id * 3.1);
          float x = smoothstep(th - 0.07, th + 0.07, e);
          float ph = hash(id * 5.3) * 6.28;
          // swing the arm about the shoulder: down -> up in front, waving when up
          float a = x * (2.7 + 0.35 * sin(uTime * 9.0 + ph + aArm)) + (1.0 - x) * 0.25 * hash(id + aArm);
          vec3 sh0 = vec3(-0.27, 1.42, aArm * 0.27);
          vec3 d = transformed - sh0;
          float c = cos(a), s = sin(a);
          d = vec3(c * d.x + s * d.y, -s * d.x + c * d.y, d.z);
          d.z += aArm * x * 0.12 * (d.y > 0.0 ? 1.0 : 0.0);
          transformed = sh0 + d;
        }`);
  };
  const frag = m.onBeforeCompile;
  m.onBeforeCompile = sh => {
    frag(sh);
    sh.vertexShader = sh.vertexShader.replace('#include <color_vertex>', '#include <color_vertex>\n  vColor.xyz = mix(vColor.xyz, vec3(0.07, 0.08, 0.12), aLeg * 0.85);');
  };
  m.customProgramCacheKey = () => 'crowdLite';
  m.needsUpdate = true;
}

// ---------- excitement, shared by the crowd animation and the crowd sound ----------
export class CrowdLife {
  constructor(uniforms, stands) {
    this.U = uniforms; this.stands = stands; // [{ pos: Vector3, len }]
    this.boost = 0.25; this.base = 0.08; this.time = 0;
    this.near = 0; // 0..1: how close the action is to the stands (for the sound)
  }
  event(kind) {
    const k = { go: 1.1, finish: 1.2, leaderFinished: 1.0, overtake: 0.35, crash: 0.6, pitStop: 0.25, fastLap: 0.4 }[kind] ?? 0;
    this.boost = Math.max(this.boost, k);
  }
  update(dt, cars) {
    this.time += dt;
    this.boost = Math.max(0, this.boost - dt * 0.12);
    if (!this.U) return;
    this.U.uTime.value = this.time;
    this.U.uGlobal.value = this.base + this.boost;
    // the cars nearest to the stands
    const arr = this.U.uCars.value;
    const scored = [];
    let near = 0;
    for (const c of cars) {
      let best = 1e9;
      for (const s of this.stands) best = Math.min(best, (c.x - s.pos.x) ** 2 + (c.z - s.pos.z) ** 2);
      scored.push([best, c]);
    }
    scored.sort((a, b) => a[0] - b[0]);
    for (let i = 0; i < MAX_CARS; i++) {
      const c = scored[i]?.[1];
      if (c) { arr[i].set(c.x, c.y, c.z); near = Math.max(near, 1 - Math.min(1, Math.sqrt(scored[i][0]) / 120)); } else arr[i].set(1e6, 0, 1e6);
    }
    this.near = near;
  }
  nearestStand(p) {
    let best = null, bd = Infinity;
    for (const s of this.stands) { const d = s.pos.distanceToSquared(p); if (d < bd) { bd = d; best = s.pos; } }
    return best;
  }
  get level() { return Math.min(1, this.base + this.boost + this.near * 0.6); }
}
