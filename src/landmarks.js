import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Circuit de la Vallée, beyond the first corner. Keep the supports clear of trees.
export const wheelSite = { x: 724, z: 65 };

const ivory = 0xfff6df, red = 0xe82e36, navy = 0x173453, gold = 0xffb025;

function painted(geometry, tint) {
  const color = new THREE.Color(tint);
  const rgb = new THREE.BufferAttribute(new Float32Array(geometry.attributes.position.count * 3), 3);
  for (let i = 0; i < rgb.count; i++) rgb.setXYZ(i, color.r, color.g, color.b);
  return geometry.setAttribute('color', rgb);
}

function beam(a, b, radius, color) {
  const dir = b.clone().sub(a);
  const geo = new THREE.CylinderGeometry(radius, radius, dir.length(), 6);
  geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
  return painted(geo.translate(...a.clone().lerp(b, 0.5).toArray()), color);
}

export function buildLandmarks(group, track, quality) {
  const paint = new THREE.MeshLambertMaterial({ vertexColors: true });
  const wheel = new THREE.Group();
  const { x, z } = wheelSite;
  wheel.position.set(x, track.terrainHeight(x, z, track.nearestGlobal(x, z, 1)) + 42, z);
  wheel.rotation.y = -1.32;
  group.add(wheel);

  const V = THREE.Vector3;
  const frame = [beam(new V(0, 0, -6), new V(0, 0, 6), 2.6, red)];
  const supports = [painted(new THREE.BoxGeometry(46, 5, 23).translate(0, -42, 0), navy)];
  const count = 24, step = Math.PI * 2 / count;
  const point = (angle, radius, depth) => new V(radius * Math.cos(angle), radius * Math.sin(angle), depth);
  for (const side of [-1, 1]) {
    const hub = new V(0, 0, side * 5);
    for (const foot of [-18, 18]) supports.push(beam(hub, new V(foot, -42, side * 9), 1.15, ivory));
    for (let i = 0; i < count; i++) {
      const outer = point(i * step, 35, side * 2);
      const next = point((i + 1) * step, 35, side * 2);
      const inner = point((i + 0.5) * step, 32, side * 2);
      frame.push(beam(outer, next, 0.47, red), beam(outer, inner, 0.23, ivory),
        beam(inner, next, 0.23, ivory), beam(inner, new V(0, 0, side * 2), 0.16, ivory));
    }
  }
  const rotor = new THREE.Mesh(mergeGeometries(frame), paint);
  const cabin = mergeGeometries([
    painted(new THREE.BoxGeometry(3.6, 2.1, 3.4), navy),
    painted(new THREE.BoxGeometry(3.9, 0.55, 3.7).translate(0, 1.2, 0), ivory),
    painted(new THREE.BoxGeometry(3.8, 1.2, 3.6).translate(0, -1.3, 0), red),
  ]);
  const pods = new THREE.InstancedMesh(cabin, paint, count);
  pods.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  pods.boundingSphere = new THREE.Sphere(new V(), 40);
  wheel.add(new THREE.Mesh(mergeGeometries(supports), paint), rotor, pods);

  const fleet = new THREE.Mesh(mergeGeometries([
    balloon(red, ivory, quality), balloon(gold, navy, quality), balloon(0x10abb2, ivory, quality),
  ].map((geo, i) => geo.translate(...[[315, 108, 790], [230, 143, 845], [-695, 89, 350]][i]))), paint);
  group.add(fleet);

  const matrix = new THREE.Matrix4();
  let time = 0;
  function update(dt) {
    time += dt;
    fleet.position.x = 35 * Math.sin(time * 0.018);
    fleet.position.y = 4 * Math.sin(time * 0.09);
    rotor.rotation.z = time * 0.035;
    // Translate independently so the gondolas stay upright.
    for (let i = 0; i < count; i++) {
      const a = i * step + rotor.rotation.z;
      pods.setMatrixAt(i, matrix.makeTranslation(35 * Math.cos(a), 35 * Math.sin(a) - 1.4, 0));
    }
    pods.instanceMatrix.needsUpdate = true;
  }
  update(0);
  return update;
}

function balloon(primary, accent, quality) {
  const profile = [[1.6, -12], [3, -9], [7, -4], [9, 1], [9, 4], [8, 7], [6, 9], [3, 10], [0, 10.4]];
  const curve = profile.map(p => new THREE.Vector2(...p));
  const parts = [painted(new THREE.BoxGeometry(2.4, 1.8, 2.4).translate(0, -14, 0), 0x92512c)];
  for (let i = 0; i < 12; i++) {
    parts.push(painted(new THREE.LatheGeometry(curve, quality.skyRes === "1k" ? 2 : 4, i * Math.PI / 6, Math.PI / 6),
      i % 2 ? primary : accent));
  }
  parts.push(painted(new THREE.CylinderGeometry(1.6, 1, 1.5, 8).translate(0, -12.6, 0), navy));
  return mergeGeometries(parts);
}
