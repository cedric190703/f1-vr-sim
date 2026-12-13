// Trackside scenery: grandstands, pit building, start lights, bridge, trees, boards, distant hills.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ASSETS, scannedMaterial } from './assets.js';
import { TEAMS as SIGN_TEAMS } from './car.js';
import { makeImpostorMaterials, impostorGeometry } from './impostor.js';
import { bannerTexture, distanceBoardTexture, makeRng } from './textures.js';

function prep(list) {
  return list.map(g => {
    let n = g.index ? g.toNonIndexed() : g;
    if (!n.attributes.uv) n.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(n.attributes.position.count * 2), 2));
    for (const k of Object.keys(n.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) n.deleteAttribute(k);
    return n;
  });
}

// place a geometry in track space: s along, d lateral, h height, facing track direction
function trackMatrix(track, s, d, h = 0, yawOffset = 0) {
  const p = track.pointAt(s, d);
  const yaw = track.headingAt(s) + yawOffset;
  return new THREE.Matrix4().compose(new THREE.Vector3(p.x, p.y + h, p.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw), new THREE.Vector3(1, 1, 1));
}

export function buildScenery(scene, track, quality) {
  const g = new THREE.Group();
  g.name = 'scenery';
  const concrete = scannedMaterial('concrete_wall_008', { worldUV: 3, brightness: 1.0, macro: 0.25 });
  const cladding = scannedMaterial('concrete_wall_008', { worldUV: 4, tint: 0xf4f4f2, recolor: 0.6, brightness: 1.35, macro: 0.12 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x6a7078, roughness: 0.38, metalness: 0.85 });
  const darkGlass = new THREE.MeshPhysicalMaterial({ color: 0x223040, roughness: 0.04, metalness: 0.6, clearcoat: 1, clearcoatRoughness: 0.02 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0xdfe2e6, roughness: 0.35, metalness: 0.55, side: THREE.DoubleSide });

  const S0 = track.startS;
  const half = track.half;

  // ---------- grandstands (left side of the main straight) ----------
  const standGeos = [], roofGeos = [], steelGeos = [], railGeos = [], fasciaGeos = [];
  const seatM = [], personM = [];
  const rng = makeRng(7);
  const density = quality.crowd ?? 0.75;
  const tmpM = new THREE.Matrix4(), off = new THREE.Matrix4();
  const stands = []; // centre of each stand (crowd sound, crowd reactions)
  for (let s = S0 - 300; s < S0 + 160; s += 46) {
    const sMid = s + 21;
    const iMid = track.idx(Math.round(sMid / track.ds));
    const dIn = track.wall[0][iMid] + 4;
    const len = 42, rows = 16, rowD = 0.85, rowH = 0.42, base = 2.2;
    const M = trackMatrix(track, sMid, -dIn, 0);
    stands.push({ pos: new THREE.Vector3(rows * rowD / 2, base + rows * rowH / 2, 0).applyMatrix4(M), len });
    // stepped concrete terraces (local +x = away from the track)
    for (let r = 0; r < rows; r++) {
      const h = base + rowH * r;
      const b = new THREE.BoxGeometry(rowD, h, len); b.translate(r * rowD + rowD / 2, h / 2 - 0.2, 0);
      b.applyMatrix4(M); standGeos.push(b);
    }
    // concrete front parapet + glass/steel railing
    { const b = new THREE.BoxGeometry(0.3, base + 1.0, len); b.translate(-0.15, (base + 1.0) / 2 - 0.2, 0); b.applyMatrix4(M); standGeos.push(b); }
    { const r = new THREE.BoxGeometry(0.06, 0.06, len); r.translate(-0.15, base + 1.9, 0); r.applyMatrix4(M); railGeos.push(r); }
    for (let z = -len / 2; z <= len / 2; z += 2) { const p = new THREE.BoxGeometry(0.05, 1.0, 0.05); p.translate(-0.15, base + 1.3, z); p.applyMatrix4(M); railGeos.push(p); }
    // aisle stairs every 14 m: no seats there
    const aisle = z => Math.abs(((z + len / 2) % 14) - 7) < 0.6;
    for (let r = 0; r < rows; r++) {
      const y = base + rowH * r - 0.2, x = r * rowD + 0.42;
      for (let z = -len / 2 + 0.3; z < len / 2 - 0.2; z += 0.52) {
        if (aisle(z)) continue;
        off.makeTranslation(x, y, z);
        tmpM.multiplyMatrices(M, off);
        seatM.push(tmpM.clone());
        if (rng() < density) {
          const yaw = (rng() - 0.5) * 0.5, sc = 0.9 + rng() * 0.2;
          off.compose(new THREE.Vector3(x + 0.05, y, z + (rng() - 0.5) * 0.06), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw), new THREE.Vector3(sc, sc, sc));
          tmpM.multiplyMatrices(M, off);
          personM.push(tmpM.clone());
        }
      }
    }
    // cantilever roof: rear columns, sloped trusses, roof sheet, sponsor fascia
    const depth = rows * rowD, topY = base + rows * rowH;
    const roofY0 = topY + 6.5, roofY1 = topY + 8.5; // front lower edge, rear higher
    const roof = new THREE.BoxGeometry(depth + 4.5, 0.12, len + 0.5);
    roof.rotateZ(Math.atan2(roofY1 - roofY0, depth + 4.5));
    roof.translate((depth + 4.5) / 2 - 3.5, (roofY0 + roofY1) / 2, 0);
    roof.applyMatrix4(M); roofGeos.push(roof);
    const fascia = new THREE.PlaneGeometry(len, 1.6); fascia.rotateY(-Math.PI / 2); fascia.translate(-3.55, roofY0 - 0.6, 0);
    fascia.applyMatrix4(M); fasciaGeos.push(fascia);
    for (let z = -len / 2 + 0.5; z <= len / 2; z += 10.25) {
      const col = new THREE.BoxGeometry(0.5, roofY1 + 0.5, 0.5); col.translate(depth + 0.6, (roofY1 + 0.5) / 2 - 0.2, z); col.applyMatrix4(M); steelGeos.push(col);
      // truss top + bottom chords and diagonals
      const L = depth + 4.5;
      const chord = (x0, y0, x1, y1, t) => {
        const dx = x1 - x0, dy = y1 - y0, l = Math.hypot(dx, dy);
        const b = new THREE.BoxGeometry(l, t, t); b.rotateZ(Math.atan2(dy, dx)); b.translate((x0 + x1) / 2, (y0 + y1) / 2, z); b.applyMatrix4(M); steelGeos.push(b);
      };
      const yTop = x => roofY0 + (roofY1 - roofY0) * ((x + 3.5) / L) - 0.1;
      chord(-3.5, yTop(-3.5), depth + 1, yTop(depth + 1), 0.22);
      chord(-3.5, yTop(-3.5) - 0.3, depth + 1, yTop(depth + 1) - 2.2, 0.18);
      for (let k = 0; k < 6; k++) {
        const xa = -3.5 + (depth + 4.5) * k / 6, xb = -3.5 + (depth + 4.5) * (k + 1) / 6;
        const ya = yTop(xa), yb = yTop(xb) - 0.3 - 1.9 * ((xb + 3.5) / (depth + 4.5));
        chord(xa, ya, xb, yb, 0.1);
      }
      // back tie-down
      chord(depth + 0.6, yTop(depth + 0.6), depth + 0.6, topY - 0.5, 0.25);
    }
  }
  g.add(mk(standGeos, concrete), mk(roofGeos, roofMat), mk(steelGeos, steel), mk(railGeos, steel, false));
  const fasciaMat = new THREE.MeshStandardMaterial({ map: bannerTexture('APEX  •  SOLIS ENERGY  •  ORBIT TELECOM  •  HALCYON', '#0d1b3d', '#ffffff', 2048, 96), roughness: 0.5 });
  g.add(mk(fasciaGeos, fasciaMat, false));
  // plastic seats (seat pan + back) and the crowd
  {
    const pan = new THREE.BoxGeometry(0.4, 0.06, 0.44); pan.translate(-0.06, 0.42, 0);
    const back = new THREE.BoxGeometry(0.05, 0.38, 0.42); back.translate(0.16, 0.62, 0);
    const seatGeo = mergeGeometries(prep([pan, back]));
    const seats = new THREE.InstancedMesh(seatGeo, new THREE.MeshStandardMaterial({ roughness: 0.45 }), seatM.length);
    const blue = new THREE.Color(0x1d4fa8), white = new THREE.Color(0xe8e8e8), red = new THREE.Color(0xc0202a);
    seatM.forEach((m, i) => { seats.setMatrixAt(i, m); const t = (i * 7919) % 97; seats.setColorAt(i, t < 6 ? white : t < 9 ? red : blue); });
    seats.receiveShadow = true;
    g.add(seats);
    // seated spectator: legs, torso, arms (one mesh, shirt colour) + head (skin / cap)
    const legs = new THREE.BoxGeometry(0.42, 0.13, 0.32); legs.translate(-0.22, 0.52, 0);
    const shins = new THREE.BoxGeometry(0.12, 0.45, 0.3); shins.translate(-0.42, 0.25, 0);
    const torso = new THREE.CapsuleGeometry(0.16, 0.36, 3, 8); torso.scale(0.8, 1, 1.15); torso.translate(0.06, 0.86, 0);
    const armL = new THREE.CapsuleGeometry(0.05, 0.4, 2, 6); armL.rotateZ(0.5); armL.translate(-0.06, 0.82, 0.22);
    const armR = armL.clone(); armR.translate(0, 0, -0.44);
    const bodyGeo = mergeGeometries(prep([legs, shins, torso, armL, armR]));
    const headGeo = new THREE.SphereGeometry(0.11, 10, 8); headGeo.scale(1, 1.15, 0.95); headGeo.translate(0.04, 1.24, 0);
    const bodies = new THREE.InstancedMesh(bodyGeo, new THREE.MeshStandardMaterial({ roughness: 0.85 }), personM.length);
    const heads = new THREE.InstancedMesh(headGeo, new THREE.MeshStandardMaterial({ roughness: 0.7 }), personM.length);
    const shirts = [0xe10600, 0xe10600, 0xffffff, 0x101010, 0x1e3a8a, 0xff8000, 0x00a19c, 0xf5d000, 0x6b7280, 0x2d6a4f, 0x9b1c31, 0xd1d5db];
    const skins = [0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0xffdbac, 0x5c3a21];
    const c = new THREE.Color();
    personM.forEach((m, i) => {
      bodies.setMatrixAt(i, m); heads.setMatrixAt(i, m);
      bodies.setColorAt(i, c.setHex(shirts[(rng() * shirts.length) | 0]).multiplyScalar(0.75 + rng() * 0.3));
      heads.setColorAt(i, rng() < 0.25 ? c.setHex(shirts[(rng() * shirts.length) | 0]) : c.setHex(skins[(rng() * skins.length) | 0]));
    });
    bodies.receiveShadow = heads.receiveShadow = true;
    for (const im of [bodies, heads]) { im.computeBoundingSphere(); g.add(im); }
    seats.computeBoundingSphere();
    // fans move a little (waving / shifting) — cheap animation of a subset
    // VR version: same people (shared instance matrices and colours) as a standing low-poly figure + a 20-triangle head,
    // ~60 triangles a person instead of ~600, with cheaper Lambert shading
    bodyGeo.computeBoundingBox();
    const bb = bodyGeo.boundingBox, bs = bb.getSize(new THREE.Vector3()), bc = bb.getCenter(new THREE.Vector3());
    // standing fan, ~60 triangles: legs (dark trousers), a torso wider at the shoulders, two arms (raised by
    // the crowd shader when they cheer) — the step's front edge, like the detailed crowd
    const liteBodyGeo = (() => {
      const X = -0.27;
      const legs = new THREE.BoxGeometry(0.2, 0.86, 0.3); legs.translate(X, 0.43, 0);
      const torso = new THREE.BoxGeometry(0.22, 0.6, 0.34);
      const tp = torso.attributes.position;
      for (let i = 0; i < tp.count; i++) if (tp.getY(i) > 0) tp.setZ(i, tp.getZ(i) * 1.3); // shoulders
      torso.translate(X, 1.16, 0);
      const parts = [legs, torso];
      for (const sz of [1, -1]) { const a = new THREE.BoxGeometry(0.085, 0.56, 0.085); a.translate(X, 1.42 - 0.28, sz * 0.27); parts.push(a); }
      const pp = prep(parts);
      // faces nobody sees (soles, tops hidden by the torso, the backs away from the track): out
      const drop = (g, test) => {
        const keep = [], pos = g.attributes.position, nrm = g.attributes.normal;
        for (let t = 0; t < pos.count; t += 3) if (!test(nrm.getX(t), nrm.getY(t))) keep.push(t, t + 1, t + 2);
        const out = new THREE.BufferGeometry();
        for (const k of Object.keys(g.attributes)) {
          const a = g.attributes[k], arr = new Float32Array(keep.length * a.itemSize);
          keep.forEach((v, i) => { for (let c = 0; c < a.itemSize; c++) arr[i * a.itemSize + c] = a.array[v * a.itemSize + c]; });
          out.setAttribute(k, new THREE.BufferAttribute(arr, a.itemSize));
        }
        return out;
      };
      pp[0] = drop(pp[0], (nx, ny) => Math.abs(ny) > 0.9 || nx > 0.9);
      pp[1] = drop(pp[1], (nx, ny) => ny < -0.9 || nx > 0.9);
      const merged = mergeGeometries(pp);
      const n = merged.attributes.position.count, arm = new Float32Array(n), leg = new Float32Array(n);
      leg.fill(1, 0, pp[0].attributes.position.count);
      let o = pp[0].attributes.position.count + pp[1].attributes.position.count;
      for (const [k, sz] of [[2, 1], [3, -1]]) { const c = pp[k].attributes.position.count; arm.fill(sz, o, o + c); o += c; }
      merged.setAttribute('aArm', new THREE.BufferAttribute(arm, 1));
      merged.setAttribute('aLeg', new THREE.BufferAttribute(leg, 1));
      return merged;
    })();
    const liteHeadGeo = new THREE.IcosahedronGeometry(0.105, 0); liteHeadGeo.scale(1, 1.15, 0.95); liteHeadGeo.translate(-0.27, 1.6, 0);
    const lite = [[liteBodyGeo, bodies], [liteHeadGeo, heads]].map(([geo, src]) => {
      const im = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial(), personM.length);
      im.instanceMatrix = src.instanceMatrix; im.instanceColor = src.instanceColor;
      im.boundingSphere = src.boundingSphere; im.visible = false;
      g.add(im);
      return im;
    });
    g.userData.crowd = { bodies, heads, lite, base: personM, rng, stands };
  }

  // ---------- pit building (right side) ----------
  const pitGeos = [], glassGeos = [], interiorGeos = [], frameGeos = [], lightGeos = [], signGeos = [];
  const pitLen = 320, pitS = S0 - 180;
  const pitD = half + 22; // building front face distance
  let bay = 0;
  for (let s = pitS - pitLen / 2; s < pitS + pitLen / 2; s += 16, bay++) {
    const M = trackMatrix(track, s + 8, pitD + 10, 0);
    // local +x = toward the track here (right side): front face at x = -10 relative? building centred at pitD+10, front at pitD
    const add = (arr, geo) => { geo.applyMatrix4(M); arr.push(geo); };
    // structure: side walls between garages, back block, upper floor
    add(pitGeos, (() => { const b = new THREE.BoxGeometry(8, 5.2, 16); b.translate(-6, 2.6, 0); return b; })());     // rear block
    add(pitGeos, (() => { const b = new THREE.BoxGeometry(20, 1.1, 16); b.translate(0, 5.75, 0); return b; })());    // slab
    add(pitGeos, (() => { const b = new THREE.BoxGeometry(20, 1.0, 16); b.translate(0, 9.6, 0); return b; })());     // roof slab
    add(pitGeos, (() => { const b = new THREE.BoxGeometry(12, 5.2, 0.8); b.translate(4, 2.6, 7.6); return b; })()); // garage divider
    // garage interior: light floor, dark walls, ceiling light strips
    add(interiorGeos, (() => { const b = new THREE.PlaneGeometry(12, 15.2); b.rotateX(-Math.PI / 2); b.translate(4, 0.02, -0.4); return b; })());
    for (const z of [-4, 0, 4]) add(lightGeos, (() => { const b = new THREE.BoxGeometry(10, 0.05, 0.3); b.translate(4, 5.15, z); return b; })());
    // upper hospitality glass (slanted) + mullions
    add(glassGeos, (() => { const b = new THREE.BoxGeometry(0.1, 3.4, 16); b.rotateZ(-0.12); b.translate(9.6, 7.9, 0); return b; })());
    for (const z of [-8, -4, 0, 4]) add(frameGeos, (() => { const b = new THREE.BoxGeometry(0.16, 3.5, 0.12); b.rotateZ(-0.12); b.translate(9.6, 7.9, z); return b; })());
    // team sign above the garage
    add(signGeos, (() => {
      const b = new THREE.PlaneGeometry(12, 1.1); b.rotateY(Math.PI / 2); b.translate(10.08, 5.7, 0);
      const uv = b.attributes.uv, cell = bay % SIGN_TEAMS.length; // one team per garage (atlas row)
      for (let i = 0; i < uv.count; i++) uv.setY(i, (cell + uv.getY(i)) / SIGN_TEAMS.length);
      return b;
    })());
  }
  void bay;
  // pit layout for props.js (garages, safety car, cones)
  g.userData.pit = { s0: pitS - pitLen / 2, s1: pitS + pitLen / 2, bays: Math.ceil(pitLen / 16), bayMatrix: s => trackMatrix(track, s, pitD + 10, 0) };
  const signTex = (() => {
    const c = document.createElement('canvas'); c.width = 1024; c.height = 96 * SIGN_TEAMS.length;
    const x = c.getContext('2d');
    SIGN_TEAMS.forEach((t, k) => {
      const y = c.height - (k + 1) * 96; // uv row k counts from the bottom
      x.fillStyle = t.base; x.fillRect(0, y, 1024, 96);
      x.fillStyle = t.accent; x.fillRect(0, y + 84, 1024, 12);
      const light = new THREE.Color(t.base); const lum = light.r * 0.3 + light.g * 0.59 + light.b * 0.11;
      x.fillStyle = lum > 0.55 ? '#111' : '#fff'; x.font = '900 58px "Arial Black", Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillText(t.name.toUpperCase(), 512, y + 44);
    });
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8; return tex;
  })();
  g.add(
    mk(pitGeos, cladding), mk(glassGeos, darkGlass, false), mk(frameGeos, steel, false),
    mk(interiorGeos, new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.25, metalness: 0.1 }), false),
    mk(lightGeos, new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 6 }), false),
    mk(signGeos, new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.4 }), false),
  );
  // pit building banner
  const bannerMat = new THREE.MeshStandardMaterial({ map: bannerTexture('CIRCUIT DE LA VALLÉE', '#0b0b0b', '#ffffff', 2048, 128), roughness: 0.6 });
  const bannerGeo = new THREE.PlaneGeometry(120, 2.6);
  bannerGeo.rotateY(Math.PI / 2);
  bannerGeo.applyMatrix4(trackMatrix(track, pitS, pitD - 0.12, 9.6));
  g.add(new THREE.Mesh(bannerGeo, bannerMat));

  // ---------- start lights gantry ----------
  const lights = buildStartLights(track, S0 + 6);
  g.add(lights.group);

  // ---------- bridge with banner over the back straight ----------
  const bridgeS = 1720;
  {
    const M = trackMatrix(track, bridgeS, 0, 0);
    const geos = [];
    const span = track.width + 14;
    const deck = new THREE.BoxGeometry(span, 0.8, 3.5); deck.translate(0, 7, 0); geos.push(deck);
    for (const x of [-span / 2, span / 2]) { const p = new THREE.BoxGeometry(1.2, 7, 3.5); p.translate(x, 3.5, 0); geos.push(p); }
    const rail = new THREE.BoxGeometry(span, 1.1, 0.1); rail.translate(0, 7.95, 1.7); geos.push(rail.clone()); rail.translate(0, 0, -3.4); geos.push(rail);
    geos.forEach(x => x.applyMatrix4(M));
    g.add(mk(geos, concrete));
    const bt = bannerTexture('VELOCE  •  APEX  •  NORDWIND', '#c8102e', '#ffffff', 2048, 128);
    const bmesh = new THREE.Mesh(new THREE.PlaneGeometry(span, 1.6), new THREE.MeshStandardMaterial({ map: bt, roughness: 0.6, side: THREE.DoubleSide }));
    bmesh.position.set(0, 6.0, -1.78); bmesh.rotation.y = Math.PI;
    bmesh.applyMatrix4(M);
    g.add(bmesh);
  }

  // ---------- distance boards before heavy braking zones ----------
  const boardGeos = { 150: [], 100: [], 50: [] };
  for (const c of track.corners) {
    const entry = track.lineSpeed[track.idx(c.start - 120)], apex = track.lineSpeed[c.apex];
    if (entry - apex < 22) continue;
    // braking point ~ where line speed starts dropping
    let bp = c.apex;
    for (let k = 0; k < 400; k++) { const i = track.idx(c.apex - k); if (track.lineSpeed[i] >= entry - 1) { bp = i; break; } }
    const side = c.dir > 0 ? -1 : 1; // boards on the outside
    for (const dist of [150, 100, 50]) {
      const s = (bp + 10) * track.ds - dist + 50;
      const d = side * (half + 3.2);
      const M = trackMatrix(track, s, d, 0.4, Math.PI);
      const geo = new THREE.PlaneGeometry(1.2, 1.2); geo.translate(0, 0.6, 0); geo.applyMatrix4(M);
      boardGeos[dist].push(geo);
    }
  }
  for (const k of [150, 100, 50]) if (boardGeos[k].length) {
    const b = mk(boardGeos[k], new THREE.MeshStandardMaterial({ map: distanceBoardTexture(k), roughness: 0.6, side: THREE.DoubleSide }), false);
    b.userData.distanceBoard = true; g.add(b);
  }

  // ---------- trees ----------
  g.add(buildTrees(track, quality));

  // ---------- distant hills (noise-displaced ring) ----------
  {
    const segA = 160, segR = 24;
    const pos = [], col = [], idx = [];
    const rIn = 1300, rOut = 6500;
    const cx = 0, cz = 300;
    const cA = new THREE.Color(0x5d7348), cB = new THREE.Color(0x7b8a5a), cC = new THREE.Color(0x8c9aa6);
    const tmp = new THREE.Color();
    for (let j = 0; j <= segR; j++) {
      const t = j / segR;
      const r = rIn + (rOut - rIn) * Math.pow(t, 1.4);
      for (let i = 0; i <= segA; i++) {
        const a = (i / segA) * Math.PI * 2;
        const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
        const n = Math.sin(a * 3 + 1.2) * 0.5 + Math.sin(a * 7 + 0.4) * 0.3 + Math.sin(a * 17) * 0.12 + Math.sin(a * 31 + 2.0) * 0.05;
        const ridge = Math.sin(Math.PI * Math.min(1, t * 1.15));
        const h = Math.max(0, (90 + 260 * (n * 0.5 + 0.5)) * ridge * (0.35 + 0.65 * t)) + (j === 0 ? -5 : 0);
        pos.push(x, h - 4, z);
        tmp.copy(cA).lerp(cB, Math.max(0, Math.min(1, h / 300))).lerp(cC, Math.min(1, t * 0.9));
        col.push(tmp.r, tmp.g, tmp.b);
      }
    }
    const W = segA + 1;
    for (let j = 0; j < segR; j++) for (let i = 0; i < segA; i++) {
      const a = j * W + i, b = a + 1, c = a + W, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    const hg = new THREE.BufferGeometry();
    hg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    hg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    hg.setIndex(idx); hg.computeVertexNormals();
    const hills = new THREE.Mesh(hg, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
    hills.material.color.setRGB(0.8, 0.85, 0.75);
    g.add(hills);
  }

  // ---------- marshal posts ----------
  const posts = [];
  for (let s = 100; s < track.length; s += 260) {
    for (const side of [0, 1]) {
      const i = track.idx(Math.round(s / track.ds));
      if (side === 1 && track.pit && track.relS(s) > track.pit.entry - 30 && track.relS(s) < track.pit.exit + 160) continue; // pit roads
      const d = (track.wall[side][i] + 1.5) * (side ? 1 : -1);
      const b = new THREE.BoxGeometry(2, 2.4, 2); b.translate(0, 1.2, 0); b.applyMatrix4(trackMatrix(track, s, d));
      posts.push(b);
    }
  }
  g.add(mk(posts, new THREE.MeshStandardMaterial({ color: 0xff6a00, roughness: 0.7 })));

  scene.add(g);
  return { group: g, lights };
}

function mk(geos, mat, cast = true, receive = true) {
  const m = new THREE.Mesh(mergeGeometries(prep(geos)), mat);
  m.castShadow = cast; m.receiveShadow = receive;
  return m;
}

function buildStartLights(track, s) {
  const group = new THREE.Group();
  const M = trackMatrix(track, s, 0, 0);
  const steel = new THREE.MeshStandardMaterial({ color: 0x2a2c30, roughness: 0.5, metalness: 0.6 });
  const span = track.width + 6;
  const geos = [];
  for (const x of [-span / 2, span / 2]) { const p = new THREE.BoxGeometry(0.6, 7.5, 0.6); p.translate(x, 3.75, 0); geos.push(p); }
  const beam = new THREE.BoxGeometry(span, 0.8, 0.8); beam.translate(0, 7.2, 0); geos.push(beam);
  const housing = new THREE.BoxGeometry(5.2, 1.6, 0.5); housing.translate(0, 6.2, -0.1); geos.push(housing);
  geos.forEach(x => x.applyMatrix4(M));
  group.add(mk(geos, steel));
  const lamps = [];
  const lampGeo = new THREE.CircleGeometry(0.22, 20);
  for (let i = 0; i < 5; i++) {
    const col = [];
    for (let r = 0; r < 2; r++) {
      const mat = new THREE.MeshStandardMaterial({ color: 0x220000, emissive: 0xff0000, emissiveIntensity: 0, roughness: 0.3 });
      const m = new THREE.Mesh(lampGeo, mat);
      // lights face oncoming cars (towards -s direction)
      m.position.set(-2 + i, 6.55 - r * 0.6, -0.36);
      m.rotation.y = Math.PI;
      m.applyMatrix4(M);
      group.add(m);
      col.push(mat);
    }
    lamps.push(col);
  }
  return {
    group,
    set(n) { lamps.forEach((col, i) => col.forEach(m => { m.emissiveIntensity = i < n ? 40 : 0; m.color.setHex(i < n ? 0xff2020 : 0x220000); })); },
  };
}

function buildTrees(track, quality) {
  const rng = makeRng(42);
  const count = quality.trees;
  const species = Object.values(ASSETS.trees);
  // per-species scale range so the scanned (small) trees reach realistic heights (8–14 m)
  const target = [[9, 14], [7.5, 12]];
  const meshes = species.map(sp => {
    const { mat, depth } = makeImpostorMaterials(sp);
    const m = new THREE.InstancedMesh(impostorGeometry(), mat, count);
    m.customDepthMaterial = depth;
    m.castShadow = quality.treeShadows; m.receiveShadow = true;
    m.count = 0;
    return m;
  });
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), pos = new THREE.Vector3();
  const col = new THREE.Color();
  const up = new THREE.Vector3(0, 1, 0);
  let placed = 0, tries = 0;
  while (placed < count && tries < count * 20) {
    tries++;
    const x = -1050 + rng() * 2100, z = -600 + rng() * 1800;
    const near = track.nearestGlobal(x, z, 10);
    const side = ((x - track.px[near.i]) * track.nx(near.i) + (z - track.pz[near.i]) * track.nz(near.i)) < 0 ? 0 : 1;
    const wall = track.wall[side][near.i];
    if (near.dist < wall + 10) continue;
    // keep the main straight surroundings clear (stands / pits)
    const sAlong = near.i * track.ds;
    if (Math.abs(sAlong - track.startS + 60) < 300 && near.dist < 90) continue;
    // clustering: prefer forest patches
    const patch = Math.sin(x * 0.011) * Math.cos(z * 0.013) + Math.sin((x + z) * 0.004);
    if (patch < -0.2 && rng() > 0.15) continue;
    const y = track.terrainHeight(x, z, { i: near.i, dist: near.dist });
    const k = rng() < 0.55 ? 0 : 1;
    const sp = species[k % species.length], mesh = meshes[k % species.length];
    const [h0, h1] = target[k % target.length];
    const h = h0 + rng() * (h1 - h0);
    const s = (h / sp.height) * sp.size;           // quad size in metres
    pos.set(x, y - 0.15, z);
    q.setFromAxisAngle(up, rng() * Math.PI * 2);
    sc.set(s, s * (0.9 + rng() * 0.2), s);
    m.compose(pos, q, sc);
    mesh.setMatrixAt(mesh.count, m);
    col.setRGB(0.85 + rng() * 0.25, 0.85 + rng() * 0.25, 0.8 + rng() * 0.2);
    mesh.setColorAt(mesh.count, col);
    mesh.count++;
    placed++;
  }
  const g = new THREE.Group();
  for (const mesh of meshes) { mesh.instanceMatrix.needsUpdate = true; mesh.computeBoundingSphere(); g.add(mesh); }
  return g;
}
