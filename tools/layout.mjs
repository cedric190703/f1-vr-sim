import * as THREE from 'three';
import { TRACK_POINTS } from '../src/trackLayout.js';
import { writePNG } from './png.mjs';

const curve = new THREE.CatmullRomCurve3(TRACK_POINTS.map(p => new THREE.Vector3(p[0], p[2], p[1])), true, 'centripetal', 0.5);
const len = curve.getLength();
const N = Math.round(len);
const pts = curve.getSpacedPoints(N);
let minR = 1e9, minAt = 0;
const radii = [];
for (let i = 0; i < N; i++) {
  const a = pts[(i - 4 + N) % N], b = pts[i], c = pts[(i + 4) % N];
  const ab = Math.hypot(b.x - a.x, b.z - a.z), bc = Math.hypot(c.x - b.x, c.z - b.z), ca = Math.hypot(a.x - c.x, a.z - c.z);
  const cross = (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
  const R = cross === 0 ? 1e9 : (ab * bc * ca) / (2 * Math.abs(cross));
  radii.push(R);
  if (R < minR) { minR = R; minAt = i; }
}
console.log('length', len.toFixed(0), 'm; min radius', minR.toFixed(1), 'at s=', minAt, pts[minAt]);
// list corners (R < 150)
let inC = false, start = 0;
for (let i = 0; i < N; i++) {
  const c = radii[i] < 160;
  if (c && !inC) { inC = true; start = i; }
  if (!c && inC) { inC = false; let m = 1e9; for (let j = start; j < i; j++) m = Math.min(m, radii[j]); console.log(`corner s=${start}-${i} minR=${m.toFixed(0)}`); }
}
const W = 900, H = 900, sc = 0.7, ox = 450, oy = 60;
const img = Buffer.alloc(W * H * 3, 30);
for (let i = 0; i < N; i++) {
  const p = pts[i];
  const x = Math.round(ox + p.x * sc), y = Math.round(oy + p.z * sc);
  const t = Math.min(1, radii[i] / 300);
  for (let dx = -3; dx <= 3; dx++) for (let dy = -3; dy <= 3; dy++) {
    const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
    const k = (Y * W + X) * 3; img[k] = 255 * (1 - t); img[k + 1] = 255 * t; img[k + 2] = (p.y * 20) | 0;
  }
}
// start marker
const s = pts[0]; for (let d = -8; d <= 8; d++) { const k = ((Math.round(oy + s.z * sc) + d) * W + Math.round(ox + s.x * sc)) * 3; img[k] = img[k + 1] = img[k + 2] = 255; }
writePNG(process.argv[2] || 'layout.png', W, H, img);
