// Pit crew made of a real rigged character (Sketchfab, CC BY — see README), posed procedurally.
// Same interface as the simple instanced crew in pitlane.js: begin(), add(pose, suit, helmet, trim) -> hands, end().
//
// Posing is direction based so it works whatever pose the model was saved in: every driven bone is first
// turned into a canonical T-pose (arms out, legs down, spine up), then swung towards the direction the pose
// asks for (thigh / shin pitch, arm pitch and spread, elbow bend, torso lean...).
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

const HEIGHT = 1.78;
const SHOES = new THREE.MeshStandardMaterial({ color: 0x1b1b1d, roughness: 0.5 });
const VISOR = new THREE.MeshPhysicalMaterial({ color: 0x0b0c10, roughness: 0.05, metalness: 0.3, clearcoat: 1 });
const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _v = new THREE.Vector3(), _v2 = new THREE.Vector3();
const _m = new THREE.Matrix4(), _e = new THREE.Euler();

// bone roles -> name patterns (Mixamo rigs: "mixamorig:LeftArm", "mixamorig1:LeftArm_09" once sanitised...)
const ROLES = {
  hips: 'Hips', spine: 'Spine', spine1: 'Spine1', spine2: 'Spine2', neck: 'Neck', head: 'Head',
  shoulderL: 'LeftShoulder', armL: 'LeftArm', foreL: 'LeftForeArm', handL: 'LeftHand',
  shoulderR: 'RightShoulder', armR: 'RightArm', foreR: 'RightForeArm', handR: 'RightHand',
  thighL: 'LeftUpLeg', shinL: 'LeftLeg', footL: 'LeftFoot', toeL: 'LeftToeBase',
  thighR: 'RightUpLeg', shinR: 'RightLeg', footR: 'RightFoot', toeR: 'RightToeBase',
};
const findBone = (root, key) => {
  const re = new RegExp(`(^|[^A-Za-z])${key}(_\\d+)?$|rig\\d*:?${key}(_\\d+)?$`);
  let hit = null;
  root.traverse(o => { if (!hit && o.isBone && re.test(o.name)) hit = o; });
  return hit;
};

// ---------- team-coloured materials: the texture's light/dark detail, re-coloured ----------
function lumaOf(tex) {
  const img = tex?.image; if (!img || !img.width) return 0.2;
  const cv = document.createElement('canvas'); cv.width = cv.height = 32;
  const x = cv.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0, 32, 32);
  const d = x.getImageData(0, 0, 32, 32).data, ls = [];
  const lin = c => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 128) ls.push(0.2126 * lin(d[i]) + 0.7152 * lin(d[i + 1]) + 0.0722 * lin(d[i + 2]));
  ls.sort((a, b) => a - b);
  return Math.max(0.01, ls[Math.floor(ls.length * 0.5)] || 0.2); // median: the main cloth colour
}
function tinted(src, color, ref, opts = {}) {
  const m = new THREE.MeshStandardMaterial({ map: src.map, normalMap: src.normalMap || null, roughness: opts.roughness ?? 0.78, metalness: opts.metalness ?? 0, color: 0xffffff });
  const tint = { value: new THREE.Color(color) }, refL = { value: ref };
  m.onBeforeCompile = sh => {
    sh.uniforms.tint = tint; sh.uniforms.refL = refL;
    sh.fragmentShader = 'uniform vec3 tint;\nuniform float refL;\n' + sh.fragmentShader.replace('#include <map_fragment>', `
#ifdef USE_MAP
  vec4 texel = texture2D( map, vMapUv );
  float l = dot( texel.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
  float k = l / refL;
  // main cloth -> team colour, darker panels stay dark, light piping/logos -> lighter team colour
  vec3 c = tint * clamp( k, 0.0, 1.0 ) + ( vec3( 1.0 ) - tint ) * clamp( ( k - 1.0 ) * 0.12, 0.0, 0.75 );
  diffuseColor.rgb *= c;
#endif`);
  };
  m.customProgramCacheKey = () => 'crew-tint';
  return m;
}

export class SkinnedCrew {
  // gltf: the loaded character; kind: 'rider' (textured suit) or 'driver' (low poly)
  constructor(parent, gltf, max = 64) {
    this.parent = parent; this.max = max;
    this.pool = []; this.n = 0;
    this.mats = new Map();
    this.hands = [new THREE.Vector3(), new THREE.Vector3()];
    if (!gltf.userData.crewRig) { this.prepare(gltf.scene); gltf.userData.crewRig = { ...this, pool: undefined, mats: undefined, hands: undefined, parent: undefined, max: undefined, n: undefined }; }
    for (const [k, v] of Object.entries(gltf.userData.crewRig)) if (v !== undefined) this[k] = v;
  }

  // normalise the template once: 1.78 m tall, facing +Z, feet on y = 0; record the canonical bone frames
  prepare(scene) {
    const holder = new THREE.Group(), inner = new THREE.Group();
    holder.add(inner); inner.add(scene);
    scene.updateMatrixWorld(true);
    const B = {};
    for (const [role, key] of Object.entries(ROLES)) B[role] = findBone(scene, key);
    if (!B.hips || !B.armL || !B.thighL || !B.shinL || !B.footL || !B.head) throw new Error('crew rig not recognised');
    const wp = b => b.getWorldPosition(new THREE.Vector3());
    // facing: from the left foot to its toes; height: feet to top of head
    const fwd = (B.toeL ? wp(B.toeL) : wp(B.footL).add(new THREE.Vector3(0, 0, 1))).sub(wp(B.footL)); fwd.y = 0;
    const left = wp(B.armL).sub(wp(B.armR || B.armL)); // left of the character
    let yaw = Math.atan2(fwd.x, fwd.z);
    if (fwd.lengthSq() < 1e-8) yaw = Math.atan2(-left.z, left.x); // toes missing: use the shoulders
    inner.rotation.y = -yaw;
    inner.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(scene);
    const headTop = wp(B.head).y + (wp(B.head).y - wp(B.neck || B.head).y) * 1.8;
    const sc = HEIGHT / Math.max(0.1, Math.min(box.max.y, headTop) - box.min.y);
    inner.scale.setScalar(sc);
    inner.updateMatrixWorld(true);
    const box2 = new THREE.Box3().setFromObject(scene), hp = wp(B.hips);
    inner.position.set(-hp.x, -box2.min.y, -hp.z);
    holder.updateMatrixWorld(true);

    // rest frames in character (holder) space
    const qW = b => b.getWorldQuaternion(new THREE.Quaternion());
    const childDir = (b, c) => c ? wp(c).sub(wp(b)).normalize() : null;
    const canon = {
      spine: Y, spine1: Y, spine2: Y, neck: Y, head: Y,
      shoulderL: X, armL: X, foreL: X, handL: X, shoulderR: X.clone().negate(), armR: X.clone().negate(), foreR: X.clone().negate(), handR: X.clone().negate(),
      thighL: Y.clone().negate(), shinL: Y.clone().negate(), thighR: Y.clone().negate(), shinR: Y.clone().negate(),
      footL: new THREE.Vector3(0, -0.25, 1).normalize(), footR: new THREE.Vector3(0, -0.25, 1).normalize(),
    };
    const next = { spine: 'spine1', spine1: 'spine2', spine2: 'neck', neck: 'head', shoulderL: 'armL', armL: 'foreL', foreL: 'handL', shoulderR: 'armR', armR: 'foreR', foreR: 'handR', thighL: 'shinL', shinL: 'footL', thighR: 'shinR', shinR: 'footR', footL: 'toeL', footR: 'toeR' };
    const middle = b => b.children.find(c => c.isBone && /Middle/.test(c.name)) || b.children.find(c => c.isBone);
    this.rig = {};
    for (const role of Object.keys(canon)) {
      const b = B[role]; if (!b) continue;
      let dir = null;
      if (role === 'head') dir = new THREE.Vector3(0, 1, 0); // keep the head as modelled
      else if (role === 'handL' || role === 'handR') { const c = middle(b); dir = c ? childDir(b, c) : null; }
      else dir = childDir(b, B[next[role]]);
      if (!dir || dir.lengthSq() < 1e-8) continue;
      // canonical frame = rest frame swung so the bone points along its T-pose direction
      const cw = new THREE.Quaternion().setFromUnitVectors(dir, canon[role]).multiply(qW(b));
      this.rig[role] = { name: b.name, canonW: cw, canonDir: canon[role].clone() };
    }
    // hips: rest frame, and how to place it from character space
    this.hipsName = B.hips.name;
    this.hipsW = qW(B.hips);
    this.hipsParentInv = B.hips.parent.matrixWorld.clone().invert(); // holder is at identity here
    this.hipsParentQ = B.hips.parent.getWorldQuaternion(new THREE.Quaternion());
    // leg geometry for the hip height
    const len = (a, b) => wp(a).distanceTo(wp(b));
    this.thighLen = len(B.thighL, B.shinL); this.shinLen = len(B.shinL, B.footL);
    this.ankleH = Math.max(0.04, wp(B.footL).y);
    this.hipAbove = wp(B.hips).y - wp(B.thighL).y;
    this.order = ['spine', 'spine1', 'spine2', 'neck', 'head', 'shoulderL', 'armL', 'foreL', 'handL', 'shoulderR', 'armR', 'foreR', 'handR', 'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR'].filter(r => this.rig[r]);
    this.parentRole = {};
    for (const r of this.order) {
      const b = B[r]; let p = b.parent, pr = null;
      while (p && !pr) { pr = Object.keys(B).find(k => B[k] === p && (this.rig[k] || k === 'hips')) || null; if (!pr) p = p.parent; }
      this.parentRole[r] = pr || 'hips';
      // world rest frames of bones between the driven parent and this bone stay rigid relative to the parent
      const pw = B[this.parentRole[r]] ? qW(B[this.parentRole[r]]) : this.hipsW;
      this.rig[r].fromParent = pw.clone().invert(); // (parent rest)^-1, used for bones in between
      this.rig[r].between = []; let q = b.parent; while (q && q !== B[this.parentRole[r]]) { this.rig[r].between.unshift(q); q = q.parent; }
    }
    // materials, per mesh
    this.meshInfo = [];
    const hidden = [];
    scene.traverse(o => {
      if (!o.isSkinnedMesh && !o.isMesh) return;
      const name = (o.material?.name || '') + ' ' + o.name;
      const low = new THREE.Box3().setFromObject(o).max.y < HEIGHT * 0.2;
      const kind = /Wolf3D_Skin|Wolf3D_Body|Eye|Teeth/i.test(name) ? 'hidden' : /Footwear|Shoe|Boot/i.test(name) || low ? 'shoes' : /Outfit|Suit|Body|Top|Bottom/i.test(name) ? 'suit' : /Headwear|Helmet/i.test(name) ? 'helmet' : /Glass|Visor/i.test(name) ? 'visor' : 'keep';
      // a texture whose main colour is light (white/red/yellow blocks of the low-poly model) is not re-coloured: flat team colour instead
      const ref = kind === 'suit' || kind === 'helmet' ? lumaOf(o.material.map) : 0;
      this.meshInfo.push({ name: o.name, kind, ref, flat: ref > 0.12, src: o.material, sphere: null });
      o.castShadow = true; o.receiveShadow = true;
      // culling sphere big enough for any pose (the rest pose is not the one drawn)
      o.computeBoundingSphere(); o.boundingSphere.radius *= 1.4;
      this.meshInfo[this.meshInfo.length - 1].sphere = o.boundingSphere.clone();
      if (kind === 'hidden') hidden.push(o); // face / neck skin: all inside the helmet and the suit collar
      if (kind === 'shoes') o.material = SHOES;
      if (kind === 'visor') o.material = VISOR;
    });
    for (const o of hidden) o.parent.remove(o);
    this.template = holder;
  }

  material(info, color) {
    const key = info.name + '|' + color.getHexString();
    let m = this.mats.get(key);
    if (!m) {
      m = info.src.map && !info.flat ? tinted(info.src, color, info.ref, info.kind === 'helmet' ? { roughness: 0.25, metalness: 0.1 } : {})
        : new THREE.MeshStandardMaterial({ color, roughness: info.kind === 'helmet' ? 0.25 : 0.75 });
      this.mats.set(key, m);
    }
    return m;
  }

  instance(i) {
    let c = this.pool[i];
    if (c) return c;
    const root = cloneSkinned(this.template);
    const bones = {};
    root.traverse(o => { if (o.isBone) bones[o.name] = o; });
    const by = role => bones[this.rig[role]?.name];
    c = { root, hips: bones[this.hipsName], b: {}, between: {}, meshes: [], key: '' };
    for (const r of this.order) { c.b[r] = by(r); c.between[r] = this.rig[r].between.map(x => bones[x.name]); }
    root.traverse(o => { if (o.isMesh) { c.meshes.push({ mesh: o, info: this.meshInfo.find(m => m.name === o.name) }); if (o.isSkinnedMesh) o.boundingSphere = this.meshInfo.find(m => m.name === o.name)?.sphere?.clone() ?? o.boundingSphere; } });
    root.visible = false;
    this.parent.add(root);
    this.pool[i] = c;
    return c;
  }

  // build characters and team materials up front, so a stop starting mid-race does not stutter
  warm(count, colours) {
    for (let i = 0; i < Math.min(count, this.max); i++) this.instance(i);
    for (const [suit, helmet] of colours) for (const info of this.meshInfo) {
      if (info.kind === 'suit') this.material(info, suit);
      if (info.kind === 'helmet') this.material(info, helmet);
    }
  }

  begin() { this.n = 0; }

  add(p, suit, helmet) {
    if (this.n >= this.max) return null;
    const c = this.instance(this.n++);
    c.root.visible = true;
    const key = suit.getHexString() + helmet.getHexString();
    if (c.key !== key) {
      c.key = key;
      for (const { mesh, info } of c.meshes) if (info && (info.kind === 'suit' || info.kind === 'helmet')) mesh.material = this.material(info, info.kind === 'suit' ? suit : helmet);
    }
    c.root.position.set(p.x, p.y, p.z);
    c.root.rotation.set(0, p.yaw, 0);
    this.pose(c, p);
    c.root.updateMatrixWorld(true);
    for (const k of [0, 1]) {
      const h = c.b[k ? 'handR' : 'handL'] || c.b[k ? 'foreR' : 'foreL'];
      h.getWorldPosition(this.hands[k]);
      // palm centre: a little further along the forearm
      const f = c.b[k ? 'foreR' : 'foreL'];
      if (f) this.hands[k].add(_v.copy(this.hands[k]).sub(f.getWorldPosition(_v2)).normalize().multiplyScalar(0.07));
    }
    return this.hands;
  }

  pose(c, p) {
    const W = {}; // driven world (character space) frames
    const lean = p.lean, nod = p.nod || 0;
    // hips: as high as the deeper leg needs (foot flat on the ground, or knee on the ground when kneeling)
    const depth = (th, sh) => Math.max(this.thighLen * Math.cos(th) + this.shinLen * Math.cos(sh) + this.ankleH, this.thighLen * Math.cos(th) + 0.06);
    const hipY = Math.max(depth(p.thighL, p.shinL), depth(p.thighR, p.shinR)) + this.hipAbove;
    c.hips.position.copy(_v.set(0, hipY, 0).applyMatrix4(this.hipsParentInv));
    W.hips = _q2.setFromAxisAngle(X, lean * 0.35).multiply(this.hipsW).clone(); // the pelvis tips forward with the back
    c.hips.quaternion.copy(this.hipsParentQ).invert().multiply(W.hips);

    const dir = (pitch, roll = 0, out = new THREE.Vector3()) => out.set(0, -1, 0).applyAxisAngle(X, -pitch).applyAxisAngle(Z, roll);
    const up = a => new THREE.Vector3(0, Math.cos(a), Math.sin(a));
    const T = {
      spine: up(lean * 0.6), spine1: up(lean * 0.95), spine2: up(lean * 1.15), neck: up(lean * 0.75 + nod * 0.5), head: up(lean * 0.45 + nod),
      thighL: dir(p.thighL, 0.04), shinL: dir(p.shinL, 0.02), thighR: dir(p.thighR, -0.04), shinR: dir(p.shinR, -0.02),
    };
    const foot = sh => new THREE.Vector3(0, -0.25, 1).normalize().applyAxisAngle(X, THREE.MathUtils.clamp(-(sh + 0.25) * 1.4, 0, 1.75));
    T.footL = foot(p.shinL); T.footR = foot(p.shinR);
    for (const [k, sd] of [['L', 1], ['R', -1]]) {
      const arm = p['arm' + k], spread = p['spread' + k], elbow = p['elbow' + k] ?? 0.3;
      const a = new THREE.Vector3(0, -1, 0).applyAxisAngle(X, -(arm - lean)).applyAxisAngle(Z, sd * spread).applyAxisAngle(X, lean);
      const f = new THREE.Vector3(0, -1, 0).applyAxisAngle(X, -(arm + elbow - lean)).applyAxisAngle(Z, sd * spread * 0.6).applyAxisAngle(X, lean);
      T['shoulder' + k] = new THREE.Vector3(sd, 0.12, -0.05).normalize().applyAxisAngle(X, lean);
      T['arm' + k] = a; T['fore' + k] = f; T['hand' + k] = f.clone().applyAxisAngle(X, -0.15);
    }
    for (const r of this.order) {
      const rig = this.rig[r], b = c.b[r]; if (!b) continue;
      const w = _q.setFromUnitVectors(rig.canonDir, T[r].normalize()).multiply(rig.canonW).clone();
      // parent frame: the driven parent, then any undriven bones in between (kept as modelled)
      const pw = (W[this.parentRole[r]] || this.hipsW).clone();
      for (const mid of c.between[r]) pw.multiply(mid.quaternion);
      b.quaternion.copy(pw.invert().multiply(w));
      W[r] = w;
    }
  }

  end() { for (let i = this.n; i < this.pool.length; i++) this.pool[i].root.visible = false; }
  dispose() {
    for (const c of this.pool) { this.parent.remove(c.root); for (const { mesh } of c.meshes) mesh.skeleton?.dispose(); }
    for (const m of this.mats.values()) m.dispose();
    this.pool = []; this.mats.clear();
  }
}
