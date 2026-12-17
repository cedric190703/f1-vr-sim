// A living grandstand crowd.
// The scanned characters (a Mixamo rig with a walk cycle) are re-posed procedurally into standing loops: a calm
// one (arms down, arms crossed, filming with a phone, hands on the railing) and an excited one (arms up, clapping,
// waving, fist pumps, a little jump). Each loop is baked once into a vertex animation texture, so thousands of
// spectators animate on the GPU from one instanced draw per character. Who cheers is decided per spectator in
// the vertex shader: the cars passing in front of them, plus moments of the race (lights out, the finish…), and a
// Mexican wave when it's quiet. They turn to follow the cars. Fans of a team sit together in its colours (the shirt
// is found from the skinning weights) with their flags and banners.
// Only the stands near the camera use these characters (~600 triangles a fan); the others use light figures
// (~70 triangles) with the same clothes and the same reactions.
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
  uniform vec4 uWave;      // Mexican wave: direction along the straight (x, z), position of the crest, strength
  attribute vec4 aFan;     // phase, personal excitability, threshold, speed
  float crowdExcite(vec3 ip) {
    float near = 0.0;
    for (int i = 0; i < ${MAX_CARS}; i++) near = max(near, smoothstep(95.0, 18.0, distance(ip.xz, uCars[i].xz)));
    float crest = uWave.w * smoothstep(13.0, 3.0, abs(dot(ip.xz, uWave.xy) - uWave.z + aFan.x * 3.0));
    return clamp(max(aFan.y * (uGlobal + near * 1.1), crest), 0.0, 1.0);
  }
  // how far this fan (facing local -x) has to turn to look at the cars around, as a 2D rotation
  vec2 crowdLook(mat3 im, vec3 ip) {
    vec2 sum = vec2(0.0);
    for (int i = 0; i < ${MAX_CARS}; i++) {
      vec2 d = uCars[i].xz - ip.xz; float l = length(d);
      sum += d / max(l, 1.0) * smoothstep(170.0, 40.0, l) * (40.0 / (40.0 + l));
    }
    float w = length(sum);
    if (w < 1e-3) return vec2(1.0, 0.0);
    vec3 loc = vec3(sum.x, 0.0, sum.y) * im;          // transposed: world to local (the scale is uniform)
    float a = atan(loc.z, -loc.x) * min(1.0, w * 2.5) * 0.85;
    a = clamp(a, -1.15, 1.15);
    return vec2(cos(a), sin(a));
  }
  // facing -x: a positive angle turns towards +z
  vec3 lookTurn(vec3 p, vec2 cs, float k) {
    vec2 r = normalize(mix(vec2(1.0, 0.0), cs, k));
    return vec3(p.x * r.x + p.z * r.y, p.y, -p.x * r.y + p.z * r.x);
  }
`;

function crowdMaterial(base, ch, U) {
  const m = base.clone();
  m.roughness = 0.85;
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, U, { uPos: { value: ch.posTex }, uNrm: { value: ch.nrmTex } });
    sh.vertexShader = COMMON + /* glsl */`
      uniform sampler2D uPos, uNrm;
      attribute vec4 aShirtC;  // shirt colour (rgb), worn (a)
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
        // the hips turn a little, the shoulders and the head all the way
        vec2 look = crowdLook(mat3(modelMatrix) * mat3(instanceMatrix), ip);
        float turnK = 0.25 + 0.75 * smoothstep(0.95, 1.45, pc.y);
        vatPos = lookTurn(vatPos, look, turnK); vatNrm = lookTurn(vatNrm, look, turnK);
        vShirt = vec4(aShirtC.rgb, aShirt * aShirtC.a);
      }
    ` + sh.vertexShader
      .replace('#include <beginnormal_vertex>', 'vat();\nvec3 objectNormal = vatNrm;\n#ifdef USE_TANGENT\nvec3 objectTangent = vec3( tangent.xyz );\n#endif')
      .replace('#include <begin_vertex>', 'vec3 transformed = vatPos;');
    sh.fragmentShader = 'varying vec4 vShirt;\n' + sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
      float lum = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
      diffuseColor.rgb = mix(diffuseColor.rgb, vShirt.rgb * clamp(0.6 + 0.8 * lum, 0.6, 1.0), vShirt.a);
      diffuseColor.rgb = pow(max(diffuseColor.rgb, vec3(1e-4)), vec3(0.86));  // the scanned clothes are very dark under the roof`);
  };
  m.customProgramCacheKey = () => 'crowdVAT';
  return m;
}

// ---------- light figures (far stands, VR, and every stand when the scanned characters are not installed) ----------
// A standing fan facing -x, feet at the origin. aPart: 0 shirt, 1 trousers, 2 skin (head, hands); aArm: +1 / -1 arm.
const SHOULDER = { y: 1.42, z: 0.25 };
function fanGeometry(detailed) {
  const P = [], N = [], part = [], arm = [];
  const add = (geo, pt, a = 0, skip = null) => {
    const g = geo.index ? geo.toNonIndexed() : geo, p = g.attributes.position, n = g.attributes.normal;
    for (let t = 0; t < p.count; t += 3) {
      if (skip && skip(n.getX(t), n.getY(t))) continue;
      for (let v = t; v < t + 3; v++) {
        P.push(p.getX(v), p.getY(v), p.getZ(v)); N.push(n.getX(v), n.getY(v), n.getZ(v));
        part.push(typeof pt === 'function' ? pt(p.getY(v)) : pt); arm.push(a);
      }
    }
  };
  // faces nobody sees (soles, backs away from the track) are left out of the light version
  const back = (nx, ny) => nx > 0.9 || ny < -0.9;
  if (detailed) {
    for (const z of [0.09, -0.09]) { const l = new THREE.CapsuleGeometry(0.075, 0.72, 3, 8); l.translate(0, 0.44, z); add(l, 1); }
    const torso = new THREE.CapsuleGeometry(0.155, 0.34, 5, 12); torso.scale(0.82, 1, 1.22); torso.translate(0, 1.15, 0); add(torso, 0);
    const neck = new THREE.CylinderGeometry(0.05, 0.055, 0.12, 8); neck.translate(0, 1.48, 0); add(neck, 2);
    const head = new THREE.SphereGeometry(0.105, 12, 9); head.scale(1, 1.18, 0.9); head.translate(-0.01, 1.61, 0); add(head, 2);
    const hair = new THREE.SphereGeometry(0.112, 12, 6, 0, Math.PI * 2, 0, Math.PI * 0.5); hair.scale(1, 1.15, 0.94); hair.rotateZ(-0.35); hair.translate(0.005, 1.62, 0); add(hair, 3);
    for (const s of [1, -1]) { const a = new THREE.CapsuleGeometry(0.043, 0.5, 3, 7); a.translate(0, SHOULDER.y - 0.27, s * SHOULDER.z); add(a, y => y < 1.12 ? 2 : 0, s); }
  } else {
    const legs = new THREE.BoxGeometry(0.2, 0.88, 0.3); legs.translate(0, 0.44, 0); add(legs, 1, 0, (nx, ny) => back(nx, ny) || ny > 0.9);
    const torso = new THREE.BoxGeometry(0.22, 0.6, 0.34), tp = torso.attributes.position;
    for (let i = 0; i < tp.count; i++) if (tp.getY(i) > 0) tp.setZ(i, tp.getZ(i) * 1.3); // shoulders
    torso.translate(0, 1.17, 0); add(torso, 0, 0, back);
    const head = new THREE.IcosahedronGeometry(0.112, 0); head.scale(1, 1.2, 0.92); head.translate(-0.01, 1.6, 0); add(head, y => y > 1.66 ? 3 : 2);
    for (const s of [1, -1]) { const a = new THREE.BoxGeometry(0.085, 0.56, 0.085); a.translate(0, SHOULDER.y - 0.28, s * SHOULDER.z); add(a, y => y < 1 ? 2 : 0, s, (nx, ny) => ny > 0.9); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1));
  g.setAttribute('aArm', new THREE.Float32BufferAttribute(arm, 1));
  return g;
}

function fanMaterial(U) {
  const m = new THREE.MeshLambertMaterial();
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = COMMON + /* glsl */`
      attribute float aPart, aArm;
      attribute vec4 aShirtC;
      varying vec3 vFan;
      float fanHash(float n) { return fract(sin(n * 91.7) * 43758.5453); }
      vec3 fanPos, fanNrm;
      void fan() {
        vec3 ip = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float x = smoothstep(aFan.z - 0.07, aFan.z + 0.07, crowdExcite(ip)), h = fanHash(aFan.x);
        fanPos = position; fanNrm = normal;
        if (aArm != 0.0) {
          // the arm swings about the shoulder: down -> up in front; some raise both and wave, some clap, some raise one
          float up = h < 0.2 && aArm > 0.0 ? 0.35 : h > 0.75 ? 1.9 + 0.1 * sin(uTime * 22.0 + aFan.x * 6.28) : 2.75 + 0.3 * sin(uTime * 9.0 * aFan.w + aFan.x * 6.28 + aArm);
          float calm = h > 0.6 ? 1.15 : 0.12 + 0.2 * fanHash(aFan.x + aArm); // hands on the railing, or down
          float a = mix(calm, up, x), c = cos(a), s = sin(a);
          vec3 sh0 = vec3(0.0, ${SHOULDER.y}, aArm * ${SHOULDER.z}), d = fanPos - sh0;
          d = vec3(c * d.x + s * d.y, -s * d.x + c * d.y, d.z);
          fanNrm = vec3(c * fanNrm.x + s * fanNrm.y, -s * fanNrm.x + c * fanNrm.y, fanNrm.z);
          d.z += aArm * x * (h > 0.75 ? -0.35 : 0.22) * length(d.xy);
          fanPos = sh0 + d;
        }
        vec2 look = crowdLook(mat3(modelMatrix) * mat3(instanceMatrix), ip);
        float k = 0.25 + 0.75 * smoothstep(0.95, 1.45, position.y);
        fanPos = lookTurn(fanPos, look, k); fanNrm = lookTurn(fanNrm, look, k);
        fanPos.y += x * 0.06 * max(0.0, sin(uTime * 12.0 * aFan.w + aFan.x * 6.28));
        float t = fanHash(aFan.x * 3.1), q = fanHash(aFan.x * 7.7);
        vec3 trousers = t < 0.45 ? vec3(0.035, 0.05, 0.1) : t < 0.75 ? vec3(0.02) : t < 0.9 ? vec3(0.32, 0.25, 0.16) : vec3(0.25);
        vec3 skin = mix(vec3(0.68, 0.4, 0.26), vec3(0.12, 0.055, 0.03), q * q);
        vec3 hair = t < 0.35 ? aShirtC.rgb * 0.8 : mix(vec3(0.02, 0.014, 0.01), vec3(0.3, 0.17, 0.07), q);  // or a team cap
        vFan = aPart < 0.5 ? aShirtC.rgb * 0.85 : aPart < 1.5 ? trousers : aPart < 2.5 ? skin : hair;
      }
    ` + sh.vertexShader
      .replace('#include <beginnormal_vertex>', 'fan();\nvec3 objectNormal = fanNrm;')
      .replace('#include <begin_vertex>', 'vec3 transformed = fanPos;');
    sh.fragmentShader = 'varying vec3 vFan;\n' + sh.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n  diffuseColor.rgb = vFan;');
  };
  m.customProgramCacheKey = () => 'crowdFan';
  return m;
}

// ---------- flags and banners ----------
const luma = hex => { const c = new THREE.Color(hex); return c.r * 0.3 + c.g * 0.59 + c.b * 0.11; };
const inkOn = hex => luma(hex) > 0.3 ? '#101014' : '#ffffff';
const FLAG_COLS = 4, FLAG_ROWS = 3; // 9 teams, chequered, 2 circuit flags
function flagAtlas() {
  const W = 256, H = 168, c = document.createElement('canvas'); c.width = W * FLAG_COLS; c.height = H * FLAG_ROWS;
  const x = c.getContext('2d');
  const tile = (k, draw) => { x.save(); x.beginPath(); x.rect((k % FLAG_COLS) * W, Math.floor(k / FLAG_COLS) * H, W, H); x.clip(); x.translate((k % FLAG_COLS) * W, Math.floor(k / FLAG_COLS) * H); draw(); x.restore(); };
  const text = (t, px, py, size, color, max = W - 24) => { x.fillStyle = color; x.font = `italic 900 ${size}px "Titillium Web", Arial, sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(t, px, py, max); };
  TEAMS.forEach((t, k) => tile(k, () => {
    x.fillStyle = t.base; x.fillRect(0, 0, W, H);
    x.fillStyle = t.accent;
    if (k % 3 === 0) { x.beginPath(); x.moveTo(0, H); x.lineTo(0, H * 0.45); x.lineTo(W * 0.42, H); x.fill(); x.beginPath(); x.moveTo(W, 0); x.lineTo(W, H * 0.55); x.lineTo(W * 0.58, 0); x.fill(); }
    else if (k % 3 === 1) x.fillRect(0, H * 0.74, W, H * 0.26);
    else { x.fillRect(0, 0, W, 16); x.fillRect(0, H - 16, W, 16); }
    text(String(t.num), W / 2, H * 0.4, 96, inkOn(t.base));
    text(t.name.toUpperCase(), W / 2, H * (k % 3 === 1 ? 0.87 : 0.78), 28, k % 3 === 1 ? inkOn(t.accent) : inkOn(t.base));
  }));
  tile(9, () => { for (let i = 0; i < 8; i++) for (let j = 0; j < 5; j++) { x.fillStyle = (i + j) % 2 ? '#0c0c0e' : '#f4f4f4'; x.fillRect(i * 32, j * 34, 32, 34); } });
  tile(10, () => { x.fillStyle = '#e10600'; x.fillRect(0, 0, W, H); text('APEX GP', W / 2, H / 2, 58, '#ffffff'); });
  tile(11, () => { x.fillStyle = '#12305f'; x.fillRect(0, 0, W, H); x.fillStyle = '#ffffff'; x.fillRect(0, H * 0.68, W, 8); text('LA VALLÉE', W / 2, H * 0.4, 46, '#ffffff'); });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

// a cloth on a pole held up by a fan, waving harder when they cheer
function flagMaterial(U) {
  const m = new THREE.MeshLambertMaterial({ map: flagAtlas(), side: THREE.DoubleSide });
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = COMMON + `attribute float aTile, aCloth; varying float vCloth, vFold;\n` + sh.vertexShader
      .replace('#include <uv_vertex>', `#include <uv_vertex>
        vMapUv = (vec2(mod(aTile, ${FLAG_COLS}.0), ${FLAG_ROWS - 1}.0 - floor(aTile / ${FLAG_COLS}.0)) + vec2(0.015) + uv * 0.97) / vec2(${FLAG_COLS}.0, ${FLAG_ROWS}.0);`)
      .replace('#include <begin_vertex>', `
        vec3 transformed = position;
        float e = crowdExcite((modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz);
        float w = uv.x * aCloth, ph = aFan.x * 6.28;
        float ripple = sin(uv.x * 7.0 - uTime * (5.0 + 6.0 * e) + ph) + 0.4 * sin(uv.x * 13.0 + uv.y * 3.0 - uTime * 11.0 + ph);
        vFold = aCloth * w * cos(uv.x * 7.0 - uTime * (5.0 + 6.0 * e) + ph);
        transformed.x += w * 0.11 * ripple;
        transformed.y -= w * w * 0.12 * (1.0 - e);
        // the whole flag sweeps from side to side about the fan's hands
        float sway = sin(uTime * (1.6 + 3.2 * e) + ph) * (0.1 + 0.45 * e), c = cos(sway), s = sin(sway);
        vec2 d = vec2(transformed.z, transformed.y - 1.3);
        transformed.zy = vec2(c * d.x + s * d.y, -s * d.x + c * d.y + 1.3);
        vCloth = aCloth;`);
    sh.fragmentShader = 'varying float vCloth, vFold;\n' + sh.fragmentShader.replace('#include <map_fragment>', `
      if (vCloth < 0.5) diffuseColor.rgb = vec3(0.6);
      else diffuseColor.rgb = texture2D(map, vMapUv).rgb * (1.0 + 0.28 * vFold);`);
  };
  m.customProgramCacheKey = () => 'crowdFlag';
  return m;
}
function flagGeometry() {
  const cloth = new THREE.PlaneGeometry(1.15, 0.75, 12, 3); cloth.rotateY(-Math.PI / 2); cloth.translate(0, 2.35, 0.59);
  const pole = new THREE.CylinderGeometry(0.013, 0.013, 1.75, 5, 1, true); pole.translate(0, 1.86, 0);
  const P = [], N = [], UV = [], C = [];
  for (const [g0, k] of [[cloth, 1], [pole, 0]]) {
    const g = g0.toNonIndexed();
    P.push(...g.attributes.position.array); N.push(...g.attributes.normal.array); UV.push(...g.attributes.uv.array);
    for (let i = 0; i < g.attributes.position.count; i++) C.push(k);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
  g.setAttribute('aCloth', new THREE.Float32BufferAttribute(C, 1));
  return g;
}

// home-made banners hung on the front wall of the stands
const SLOGANS = ['ALLEZ ALLEZ ALLEZ !', 'FLAT OUT !', 'BOX BOX BOX', 'LIGHTS OUT & AWAY WE GO', 'VAMOS !', 'SEND IT !', 'PLEIN GAZ', 'WE ♥ LA VALLÉE', 'GO GO GO !', 'LEAVE ME ALONE, I KNOW WHAT I\'M DOING', 'HAMMER TIME', 'LAST LAP = BEST LAP'];
const BAN_COLS = 3;
function bannerAtlas() {
  const n = SLOGANS.length + TEAMS.length, rows = Math.ceil(n / BAN_COLS), W = 640, H = 128;
  const c = document.createElement('canvas'); c.width = W * BAN_COLS; c.height = H * rows;
  const x = c.getContext('2d');
  const inks = ['#c4121a', '#12305f', '#101014', '#0a6b4b', '#d05a00'];
  for (let k = 0; k < n; k++) {
    const team = k >= SLOGANS.length ? TEAMS[k - SLOGANS.length] : null, X = (k % BAN_COLS) * W, Yy = Math.floor(k / BAN_COLS) * H;
    const bg = team ? team.base : k % 4 === 1 ? '#ffd400' : k % 4 === 3 ? '#12305f' : '#f1efe8', ink = team ? inkOn(bg) : k % 4 === 3 ? '#ffffff' : inks[k % inks.length];
    x.fillStyle = bg; x.fillRect(X, Yy, W, H);
    if (team) { x.fillStyle = team.accent; x.fillRect(X, Yy, W, 12); x.fillRect(X, Yy + H - 12, W, 12); }
    x.fillStyle = ink; x.textAlign = 'center'; x.textBaseline = 'middle';
    const t = team ? `GO ${team.name.toUpperCase()}  #${team.num}` : SLOGANS[k];
    // painted by hand: every letter a little off
    let size = 84; const font = s => { x.font = `900 ${s}px "Titillium Web", Arial, sans-serif`; };
    font(size); while (x.measureText(t).width > W - 50 && size > 20) font(size -= 4);
    let px = X + W / 2 - x.measureText(t).width / 2;
    [...t].forEach((ch, i) => { const w = x.measureText(ch).width; x.save(); x.translate(px + w / 2, Yy + H / 2 + Math.sin(i * 2.7 + k) * (team ? 0 : 4)); x.rotate(Math.sin(i * 1.9 + k) * (team ? 0 : 0.05)); x.fillText(ch, 0, 0); x.restore(); px += w; });
    x.strokeStyle = 'rgba(0,0,0,0.12)'; x.lineWidth = 3; // creases
    for (let i = 1; i < 5; i++) { x.beginPath(); x.moveTo(X + W * i / 5 + 6 * Math.sin(i + k), Yy); x.lineTo(X + W * i / 5, Yy + H); x.stroke(); }
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return { tex: t, n, rows };
}
function buildBanners(stands, rng) {
  const at = bannerAtlas(), P = [], UV = [], I = [], v = new THREE.Vector3();
  for (const st of stands) {
    let z = -st.len / 2 + 0.8 + rng() * 1.5;
    while (z < st.len / 2 - 4) {
      const w = 4 + rng() * 2.4, h = w / 5, block = Math.floor((z + w / 2 + st.len / 2 + 7) / 14);
      if (z + w > st.len / 2 - 0.4) break;
      const team = st.teams[block] ?? -1;
      const k = team >= 0 && rng() < 0.55 ? SLOGANS.length + team : (rng() * SLOGANS.length) | 0;
      const u0 = (k % BAN_COLS) / BAN_COLS, v1 = 1 - Math.floor(k / BAN_COLS) / at.rows, u1 = u0 + 1 / BAN_COLS, v0 = v1 - 1 / at.rows;
      const top = st.front.top - 0.05 - rng() * 0.15, tilt = (rng() - 0.5) * 0.08, cols = 6;
      // seen from the track (looking along +x) +z is on the right; the cloth sags between its ties
      const b = P.length / 3;
      for (let c = 0; c <= cols; c++) {
        const t = c / cols, sag = 0.07 * Math.sin(t * Math.PI) + tilt * t, bulge = 0.03 + 0.03 * Math.abs(Math.sin(t * Math.PI * 3));
        for (const r of [0, 1]) {
          v.set(st.front.x - bulge * (r ? 1 : 0.3), top - sag - r * h, z + t * w).applyMatrix4(st.M);
          P.push(v.x, v.y, v.z); UV.push(u0 + (u1 - u0) * t, r ? v0 : v1);
        }
        if (c < cols) { const q = b + c * 2; I.push(q, q + 1, q + 2, q + 2, q + 1, q + 3); }
      }
      z += w + 0.4 + rng() * 3;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
  g.setIndex(I); g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: at.tex, roughness: 0.9, side: THREE.DoubleSide }));
  m.receiveShadow = true;
  return m;
}

// ---------- build ----------
// casual clothes for those who don't wear a team shirt
const CASUAL = ['#f5f5f2', '#f5f5f2', '#d9dde2', '#2b3038', '#16181d', '#31507f', '#9fc3e6', '#c9302c', '#e8c547', '#4f8f5b', '#e79ab0', '#8c6bb1', '#d98a4e', '#7b8794'].map(h => new THREE.Color(h));

// data: { stands, rng } from scenery.js; gl: the scanned characters, or undefined when they are not installed
export function buildCrowd(root, data, gl, quality) {
  const { stands, rng } = data;
  const U = { uTime: { value: 0 }, uGlobal: { value: 0.1 }, uWave: { value: new THREE.Vector4(1, 0, 0, 0) }, uCars: { value: Array.from({ length: MAX_CARS }, () => new THREE.Vector3(1e6, 0, 1e6)) } };
  const chars = [];
  if (gl) { gl.scene.updateMatrixWorld(true); gl.scene.traverse(o => { if (o.isSkinnedMesh) chars.push(o); }); }
  const baked = chars.map(o => bakeCharacter(o, gl));
  const near = baked.length ? baked.map(ch => ({ geo: ch.geo, mat: crowdMaterial(chars[0].material, ch, U) })) : [{ geo: fanGeometry(true), mat: fanMaterial(U) }];
  const far = { geo: fanGeometry(false), mat: near[0].mat.type === 'MeshLambertMaterial' ? near[0].mat : fanMaterial(U) };
  // the more popular teams more often
  const fanTeams = [0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 5, 6, 7, 8];
  const c = new THREE.Color(), flagM = [], flagT = [];
  const batch = ({ geo, mat }, list) => { // list of fans -> one instanced draw
    const g = new THREE.BufferGeometry(); // shares the vertex data, its own per-fan data
    for (const k of Object.keys(geo.attributes)) g.setAttribute(k, geo.attributes[k]);
    g.setIndex(geo.index); g.boundingBox = geo.boundingBox;
    const im = new THREE.InstancedMesh(g, mat, list.length);
    const fan = new Float32Array(list.length * 4), shirt = new Float32Array(list.length * 4);
    list.forEach((p, i) => { im.setMatrixAt(i, p.m); fan.set(p.fan, i * 4); shirt.set(p.shirt, i * 4); });
    g.setAttribute('aFan', new THREE.InstancedBufferAttribute(fan, 4));
    g.setAttribute('aShirtC', new THREE.InstancedBufferAttribute(shirt, 4));
    im.receiveShadow = true; im.computeBoundingSphere(); im.boundingSphere.radius += 1.5;
    im.visible = false;
    root.add(im);
    return im;
  };
  for (const st of stands) {
    // most blocks belong to a team's fan club, the others are mixed
    st.teams = Array.from({ length: Math.ceil(st.len / 14) + 2 }, () => rng() < 0.7 ? fanTeams[(rng() * fanTeams.length) | 0] : -1);
    const fans = st.people.map((m, i) => {
      const club = st.teams[st.block[i]], r = rng();
      const team = club >= 0 && r < 0.62 ? club : r > 0.82 ? fanTeams[(rng() * fanTeams.length) | 0] : -1;
      if (team >= 0) c.set(rng() < 0.8 ? TEAMS[team].base : TEAMS[team].accent); else c.copy(CASUAL[(rng() * CASUAL.length) | 0]);
      c.multiplyScalar(0.82 + rng() * 0.3);
      if (rng() < (team >= 0 ? 0.075 : 0.015)) { flagM.push(m); flagT.push(team >= 0 ? team : 9 + ((rng() * 3) | 0)); }
      return { m, fan: [rng(), 0.35 + rng() * 0.75, 0.15 + rng() * 0.55, 0.8 + rng() * 0.4], shirt: [c.r, c.g, c.b, 1] };
    });
    // in no particular order, so that drawing only the first ones (VR) thins the crowd evenly
    const mixed = fans.slice(); for (let i = mixed.length - 1; i > 0; i--) { const j = (rng() * (i + 1)) | 0; [mixed[i], mixed[j]] = [mixed[j], mixed[i]]; }
    st.far = mixed.length ? batch(far, mixed) : null;
    const lists = near.map(() => []);
    fans.forEach(f => lists[(rng() * near.length) | 0].push(f));
    st.near = quality.crowdDetail ? lists.map((l, k) => l.length ? batch(near[k], l) : null).filter(Boolean) : [];
    st.detail = false;
  }
  // flags
  const off = new THREE.Matrix4().makeTranslation(-0.16, 0, 0.16), fg = flagGeometry(), n = flagM.length;
  const flags = new THREE.InstancedMesh(fg, flagMaterial(U), n), ff = new Float32Array(n * 4);
  flagM.forEach((m, i) => {
    const k = rng() < 0.15 ? 1.5 : 0.85 + rng() * 0.3; // a few big ones
    flags.setMatrixAt(i, m.clone().multiply(off).scale(new THREE.Vector3(k, k, k)));
    ff.set([rng(), 0.6 + rng() * 0.5, 0.3, 1], i * 4);
  });
  fg.setAttribute('aTile', new THREE.InstancedBufferAttribute(Float32Array.from(flagT), 1));
  fg.setAttribute('aFan', new THREE.InstancedBufferAttribute(ff, 4));
  flags.computeBoundingSphere(); flags.boundingSphere.radius += 3;
  root.add(flags, buildBanners(stands, rng));

  const REF = Math.tan(THREE.MathUtils.degToRad(31));
  return {
    uniforms: U, stands, lite: false,
    // detailed fans only in the stands that are close (or that a long lens brings close)
    update(camera, eye) {
      const zoom = Math.min(1.2, Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / REF);
      for (const st of stands) {
        const d = Math.max(0, eye.distanceTo(st.pos) - st.len / 2) * zoom, range = quality.crowdDetail || 0;
        st.detail = !this.lite && st.near.length > 0 && d < range * (st.detail ? 1.12 : 1);
        for (const im of st.near) im.visible = st.detail;
        if (st.far) { st.far.visible = !st.detail; st.far.count = Math.ceil(st.people.length * (this.lite ? 0.55 : 1)); }
      }
    },
  };
}

// ---------- excitement, shared by the crowd animation and the crowd sound ----------
export class CrowdLife {
  constructor({ uniforms, stands }) {
    this.U = uniforms; this.stands = stands;
    // the Mexican wave runs along the main straight (the covered stands)
    const row = stands.filter(s => s.covered), a = row[0].pos, b = row[row.length - 1].pos;
    this.waveDir = new THREE.Vector2(b.x - a.x, b.z - a.z).normalize();
    this.waveFrom = a.x * this.waveDir.x + a.z * this.waveDir.y - 45;
    this.waveTo = b.x * this.waveDir.x + b.z * this.waveDir.y + 45;
    this.wave = null; this.quiet = 0; this.nextWave = 14;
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
    // nothing to watch for a while: somebody starts a wave
    const W = this.U.uWave.value;
    if (this.wave !== null) {
      this.wave += dt * 24;
      if (this.wave > this.waveTo || near > 0.35) { this.wave = null; this.quiet = 0; this.nextWave = 25 + Math.random() * 30; }
    } else if (near < 0.05 && this.boost < 0.15) { this.quiet += dt; if (this.quiet > this.nextWave) this.wave = this.waveFrom; } else this.quiet = 0;
    const on = this.wave !== null ? 1 : 0;
    W.set(this.waveDir.x, this.waveDir.y, on ? this.wave : W.z, on || Math.max(0, W.w - dt * 2));
  }
  nearestStand(p) {
    let best = null, bd = Infinity;
    for (const s of this.stands) { const d = s.pos.distanceToSquared(p); if (d < bd) { bd = d; best = s.pos; } }
    return best;
  }
  get level() { return Math.min(1, this.base + this.boost + this.near * 0.6 + (this.wave !== null ? 0.22 : 0)); }
}
