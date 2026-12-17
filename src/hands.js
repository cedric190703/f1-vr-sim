// Driver's hands (racing gloves) for VR and the cockpit view.
// Models: WebXR "generic-hand" (left.glb / right.glb from @webxr-input-profiles/assets, MIT, see
// public/assets/hands/LICENSE.md). Their joints are independent bones placed in hand space, so the fingers
// are curled here with a small forward-kinematics pass.
//  - driving: both hands hold the steering wheel grips and turn with it;
//  - the forearms (race suit sleeve + glove cuff) run from the wrists to the driver's elbows, fixed in the car;
//  - VR menu open: the hands follow the Touch controllers (index finger points, curls with the trigger).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const BASE = (import.meta.env?.BASE_URL ?? '/') + 'assets/hands/';
const FINGERS = ['index', 'middle', 'ring', 'pinky'];
const CHAIN = f => [`${f}-finger-metacarpal`, `${f}-finger-phalanx-proximal`, `${f}-finger-phalanx-intermediate`, `${f}-finger-phalanx-distal`, `${f}-finger-tip`];
const THUMB = ['thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip'];
// flexion (rad) at each joint of a chain for curl = 1 (metacarpal, knuckle, middle, last joint, tip)
const FLEX = [0, 1.3, 1.5, 1.0, 0];
const THUMB_FLEX = [0.35, 0.45, 0.5, 0];

const _v = new THREE.Vector3(), _q = new THREE.Quaternion();
// where the hands hold the wheel, relative to its bounding box: in from the sides, down, towards the driver
const GRIP = { inset: 0.012, dy: -0.04, dz: 0.005, lean: 0.5 };

// a grip frame (WebXR grip-space convention): origin in the curled fingers, -Z along the handle towards the
// thumb, +Y towards the arm, X perpendicular to the back of the hand (+X back of the right hand)
function gripTarget(side) {
  const F = new THREE.Vector3(0, -1, 0);                       // wrist -> knuckles
  const N = new THREE.Vector3(side === 'left' ? 1 : -1, 0, 0); // out of the palm
  return { F, N, C: new THREE.Vector3(0, 0.03, 0).addScaledVector(N, -0.03) }; // palm centre
}

// the driver's elbows, relative to the steering wheel's centre (car frame: +x left, +z forward)
const ELBOW = { x: 0.25, y: -0.2, z: -0.36 };
// sleeve and cuff profiles along +Y: wrist at 0, elbow at 1 (length scaled every frame)
function sleeveGeometry() {
  const p = [];
  for (let i = 0; i <= 28; i++) {
    const t = i / 28, fold = Math.sin(t * 34) * 0.0016 * Math.min(1, t * 5); // the fabric creases a little
    p.push(new THREE.Vector2(0.032 + 0.016 * Math.sqrt(t) + fold, t));
  }
  return new THREE.LatheGeometry(p, 24);
}
const CUFF = new THREE.LatheGeometry([[0.027, -0.012], [0.034, -0.008], [0.0385, 0.03], [0.0405, 0.062], [0.0385, 0.066], [0.034, 0.066]].map(([r, y]) => new THREE.Vector2(r, y)), 24);
const UP = new THREE.Vector3(0, 1, 0);

class Arm {
  constructor(side, geo, suit, glove) {
    this.sx = side === 'left' ? 1 : -1;
    this.root = new THREE.Group(); this.root.name = 'arm-' + side;
    this.sleeve = new THREE.Mesh(geo, suit); this.cuff = new THREE.Mesh(CUFF, glove);
    for (const m of [this.sleeve, this.cuff]) { m.frustumCulled = false; m.receiveShadow = true; this.root.add(m); }
  }

  // from the hand's wrist to the elbow, in the car body's frame
  update(hand, body, wheelPos) {
    if (this.root.parent !== body) { this.root.removeFromParent(); body.add(this.root); }
    const w = body.worldToLocal(hand.bones.wrist.getWorldPosition(this.root.position));
    _v.set(wheelPos.x + this.sx * ELBOW.x, wheelPos.y + ELBOW.y, wheelPos.z + ELBOW.z).sub(w);
    const len = _v.length();
    this.root.quaternion.setFromUnitVectors(UP, _v.multiplyScalar(1 / len));
    this.sleeve.scale.y = Math.min(0.6, len);
  }
}

class Hand {
  constructor(gltf, side) {
    this.side = side;
    this.root = new THREE.Group(); this.root.name = 'hand-' + side;
    this.model = gltf.scene;
    this.bones = {};
    this.model.traverse(o => {
      if (o.isBone) this.bones[o.name] = o;
      if (o.isSkinnedMesh) { this.mesh = o; o.frustumCulled = false; o.castShadow = false; o.receiveShadow = true; }
    });
    this.glove = new THREE.MeshStandardMaterial({ color: 0x202020, roughness: 0.72, metalness: 0.0 });
    this.mesh.material = this.glove;
    this.rest = {};
    for (const [n, b] of Object.entries(this.bones)) this.rest[n] = { p: b.position.clone(), q: b.quaternion.clone() };
    const P = n => this.rest[n].p;
    // hand frame from the rest pose
    const W = P('wrist'), M = P('middle-finger-phalanx-proximal');
    const F = M.clone().sub(W).normalize();
    const lat = P('index-finger-phalanx-proximal').clone().sub(P('pinky-finger-phalanx-proximal')).normalize();
    const N = new THREE.Vector3().crossVectors(F, lat).normalize();
    if (N.dot(P('thumb-tip').clone().sub(W)) < 0) N.negate(); // the relaxed thumb sits in front of the palm
    N.addScaledVector(F, -N.dot(F)).normalize();
    this.F = F; this.N = N; this.C = W.clone().add(M).multiplyScalar(0.5);
    // flexion axis of each finger, signed so that a positive angle closes the finger towards the palm
    this.axes = {};
    for (const f of FINGERS) this.axes[f] = this.flexAxis(CHAIN(f));
    // the thumb wraps over the handle: it turns about the same axis as the fingers, the other way round
    this.axes.thumb = this.axes.index.clone().negate();
    this.model.position.set(0, 0, 0);
    this.root.add(this.model);
    this.pose(0, 0, 0);
  }

  flexAxis(chain) {
    const a = this.rest[chain[1]].p, b = this.rest[chain[chain.length - 1]].p;
    const d = b.clone().sub(a).normalize();
    const ax = new THREE.Vector3().crossVectors(d, this.N).normalize();
    const test = d.clone().applyAxisAngle(ax, 0.2);
    if (test.dot(this.N) < d.dot(this.N)) ax.negate();
    return ax;
  }

  // curl a joint chain: rotations at every joint after the first, pivoting the rest of the chain
  bend(chain, axis, angles) {
    let R = new THREE.Quaternion();
    let prev = this.rest[chain[0]].p.clone(), prevRest = this.rest[chain[0]].p;
    for (let k = 0; k < chain.length; k++) {
      const b = this.bones[chain[k]], r = this.rest[chain[k]];
      if (!b) continue;
      if (k > 0) { prev = prev.add(_v.copy(r.p).sub(prevRest).applyQuaternion(R)); prevRest = r.p; }
      if (angles[k]) R = R.clone().multiply(_q.setFromAxisAngle(axis, angles[k])); // pivot at this joint
      b.position.copy(prev);
      b.quaternion.copy(R).multiply(r.q);
    }
  }

  // index / other fingers / thumb curl, 0 (open) .. 1 (closed)
  pose(index, others, thumb) {
    FINGERS.forEach(f => this.bend(CHAIN(f), this.axes[f], FLEX.map(a => a * (f === 'index' ? index : others))));
    this.bend(THUMB, this.axes.thumb, THUMB_FLEX.map(a => a * thumb));
  }

  // place the hand in a grip frame (see gripTarget), as a child of `parent`
  attach(parent) {
    if (this.root.parent !== parent) { this.root.removeFromParent(); parent.add(this.root); }
    if (this.placed) return;
    const t = gripTarget(this.side);
    const basis = (F, N) => new THREE.Matrix4().makeBasis(F, N, new THREE.Vector3().crossVectors(F, N));
    const R = basis(t.F, t.N).multiply(basis(this.F, this.N).transpose());
    this.root.quaternion.setFromRotationMatrix(R);
    this.root.position.copy(t.C).sub(this.C.clone().applyMatrix4(R));
    this.placed = true;
  }
}

export class DriverHands {
  constructor(renderer, rig) {
    this.renderer = renderer;
    this.rig = rig;
    this.hands = null;
    this.grips = [0, 1].map(i => {
      const g = renderer.xr.getControllerGrip(i);
      g.userData.src = null;
      g.addEventListener('connected', e => { g.userData.src = e.data; });
      g.addEventListener('disconnected', () => { g.userData.src = null; });
      rig.add(g);
      return g;
    });
    this.wheelGrips = null; this.wheelOf = null;
    this.grip = { ...GRIP };
    this.colour = null;
    const loader = new GLTFLoader();
    Promise.all(['left', 'right'].map(s => loader.loadAsync(BASE + s + '.glb'))).then(([l, r]) => {
      this.hands = { left: new Hand(l, 'left'), right: new Hand(r, 'right') };
      this.suit = new THREE.MeshStandardMaterial({ color: 0x303030, roughness: 0.88, metalness: 0, side: THREE.DoubleSide });
      const geo = sleeveGeometry();
      this.arms = { left: new Arm('left', geo, this.suit, this.hands.left.glove), right: new Arm('right', geo, this.suit, this.hands.right.glove) };
    }).catch(e => console.warn('hand models not available', e));
  }

  // grip frames on the steering wheel's side handles (in the wheel's own space, so they turn with it)
  wheelGripsFor(model) {
    if (this.wheelOf === model) return this.wheelGrips;
    const sw = model.steeringWheel;
    sw.updateMatrixWorld(true);
    const inv = sw.matrixWorld.clone().invert(), box = new THREE.Box3(), b = new THREE.Box3();
    sw.traverse(o => {
      if (!o.isMesh || !o.geometry) return;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      box.union(b.copy(o.geometry.boundingBox).applyMatrix4(inv.clone().multiply(o.matrixWorld)));
    });
    if (box.isEmpty()) box.set(new THREE.Vector3(-0.14, -0.08, -0.03), new THREE.Vector3(0.14, 0.08, 0.03));
    const c = box.getCenter(new THREE.Vector3()), half = (box.max.x - box.min.x) / 2;
    // the handles lean outwards at the bottom (thumbs up and in, towards the buttons); the arm comes from
    // behind and below the wheel: +Y towards the driver and down, -Z (thumb) up along the handle
    const G = this.grip;
    const frame = s => {
      const Z = new THREE.Vector3(s * G.lean, -1, 0.4).normalize();
      const Y = new THREE.Vector3(0, -0.4, -1); Y.addScaledVector(Z, -Y.dot(Z)).normalize();
      const X = new THREE.Vector3().crossVectors(Y, Z);
      return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Y, Z));
    };
    this.wheelGrips = { left: new THREE.Object3D(), right: new THREE.Object3D() };
    this.wheelGrips.left.quaternion.copy(frame(1)); this.wheelGrips.right.quaternion.copy(frame(-1));
    // the car's left is +X: the left hand holds the +X handle
    this.wheelGrips.left.position.set(c.x + half - G.inset, c.y + G.dy, box.min.z + G.dz);
    this.wheelGrips.right.position.set(c.x - half + G.inset, c.y + G.dy, box.min.z + G.dz);
    for (const g of Object.values(this.wheelGrips)) sw.add(g);
    this.wheelOf = model;
    return this.wheelGrips;
  }

  // car: race.player; free: hands follow the controllers (VR menu open); show: draw the hands at all
  update(car, { free = false, show = true } = {}) {
    if (!this.hands) return;
    const H = this.hands;
    if (!show || !car) { for (const side of ['left', 'right']) H[side].root.visible = this.arms[side].root.visible = false; return; }
    const col = car.team.base;
    if (col !== this.colour) {
      this.colour = col;
      const c = new THREE.Color(col).lerp(new THREE.Color(0x0b0b0b), 0.78);
      H.left.glove.color.copy(c); H.right.glove.color.copy(c);
      this.suit.color.set(col).lerp(new THREE.Color(0x101012), 0.38);
    }
    if (free && this.renderer.xr.isPresenting) {
      for (const side of ['left', 'right']) {
        const g = this.grips.find(x => x.userData.src?.handedness === side);
        const h = H[side];
        h.root.visible = !!g && g.visible;
        this.arms[side].root.visible = h.root.visible;
        if (!h.root.visible) continue;
        h.attach(g);
        const gp = g.userData.src.gamepad;
        const trig = gp?.buttons[0]?.value ?? 0, squeeze = gp?.buttons[1]?.value ?? 0;
        h.pose(0.12 + trig * 0.75, 0.55 + squeeze * 0.4, 0.35);
        this.arms[side].update(h, car.model.body, car.model.steeringWheel.position);
      }
      return;
    }
    const grips = this.wheelGripsFor(car.model);
    for (const side of ['left', 'right']) {
      const h = H[side];
      h.root.visible = true;
      h.attach(grips[side]);
      h.pose(0.9, 0.95, 0.75);
      this.arms[side].root.visible = true;
      this.arms[side].update(h, car.model.body, car.model.steeringWheel.position);
    }
  }
}
