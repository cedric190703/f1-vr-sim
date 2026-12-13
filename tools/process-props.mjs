// Optimises the raw Sketchfab trackside models (see tools/fetch-props.mjs) for real-time use.
// Usage: node tools/process-props.mjs [id ...]
import fs from 'fs';
import path from 'path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, flatten, prune, weld, join, simplify, simplifyPrimitive, textureCompress, meshopt, clearNodeTransform, resample } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const RAW = path.resolve('assets-src/props/raw');
const OUT = path.resolve('public/assets/props');
await MeshoptEncoder.ready; await MeshoptDecoder.ready; await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
fs.mkdirSync(OUT, { recursive: true });

const setDoc = () => doc => { crunch.doc = doc; };
const bake = () => doc => { for (const n of doc.getRoot().listNodes()) if (n.getMesh()) clearNodeTransform(n); };
// per-mesh simplification: ratio chosen from the node name
const simplifyBy = rules => doc => {
  for (const n of doc.getRoot().listNodes()) {
    const m = n.getMesh(); if (!m) continue;
    const rule = rules.find(r => r.test.test(n.getName()));
    if (!rule) continue;
    if (rule.crunch) { for (const p of m.listPrimitives()) if (rule.crunch.test(p.getMaterial()?.getName() || '')) crunch(p, rule.ratio, rule.error); continue; }
    for (const p of m.listPrimitives()) simplifyPrimitive(p, { simplifier: MeshoptSimplifier, ratio: rule.ratio, error: rule.error ?? 0.01, lockBorder: false });
  }
};
// per-material: drop tiny props or simplify heavy ones (garage)
const byMaterial = ({ drop = [], rules = [] }) => doc => {
  for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) {
    const name = p.getMaterial()?.getName() || '';
    if (drop.some(r => r.test(name))) { p.dispose(); continue; }
    const rule = rules.find(r => r.test.test(name));
    if (rule?.crunch) crunch(p, rule.ratio, rule.error);
    else if (rule) simplifyPrimitive(p, { simplifier: MeshoptSimplifier, ratio: rule.ratio, error: rule.error ?? 0.02, lockBorder: false });
  }
};
// geometry-only reduction: drop every attribute but POSITION (normals are recomputed at load), weld, simplify
function crunch(p, ratio, error) {
  const doc = crunch.doc;
  const pos = p.getAttribute('POSITION'), idxA = p.getIndices();
  const n = pos.getCount(), ids = new Uint32Array(n), map = new Map(), out = [], v = [0, 0, 0];
  for (let i = 0; i < n; i++) {             // weld by quantised position (0.5 mm)
    pos.getElement(i, v);
    const k = `${Math.round(v[0] * 2000)},${Math.round(v[1] * 2000)},${Math.round(v[2] * 2000)}`;
    let id = map.get(k); if (id === undefined) { id = out.length / 3; map.set(k, id); out.push(v[0], v[1], v[2]); }
    ids[i] = id;
  }
  const src = idxA ? idxA.getArray() : Uint32Array.from({ length: n }, (_, i) => i);
  const tri = new Uint32Array(src.length); for (let i = 0; i < src.length; i++) tri[i] = ids[src[i]];
  const P = new Float32Array(out);
  const [res] = MeshoptSimplifier.simplify(tri, P, 3, Math.floor(tri.length * ratio / 3) * 3, error, ['LockBorder'].slice(1));
  for (const sem of p.listSemantics()) p.setAttribute(sem, null);
  p.setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(P).setBuffer(pos.getBuffer()));
  p.setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(res)).setBuffer(pos.getBuffer()));
}
const dropAnims = () => doc => { for (const a of doc.getRoot().listAnimations()) a.dispose(); };
const dropMeshes = re => doc => { for (const n of doc.getRoot().listNodes()) { const m = n.getMesh(); if (m && m.listPrimitives().some(p => re.test(p.getMaterial()?.getName() || ''))) { n.setMesh(null); } } };
const tex = (size, quality = 85) => textureCompress({ encoder: sharp, targetFormat: 'webp', quality, resize: [size, size] });

const RECIPES = {
  racepack: [setDoc(), dedup(), flatten(), bake(), weld(),
    simplifyBy([{ test: /barrier_tyre/, crunch: /^barrier_tyre(_2)?$/, ratio: 0.04, error: 0.01 }, { test: /lighting_mast|lights/, ratio: 0.2 }, { test: /conus|post/, ratio: 0.4 }]),
    prune(), tex(1024)],
  tecpro: [setDoc(), dedup(), flatten(), bake(), weld(), byMaterial({ rules: [{ test: /TECPRO/, crunch: true, ratio: 0.12, error: 0.004 }] }), prune(), tex(256)],
  safetycar: [dedup(), flatten(), bake(), weld(), simplify({ simplifier: MeshoptSimplifier, ratio: 0.3, error: 0.001 }), prune(), tex(1024)],
  garage: [setDoc(), dedup(), flatten(), bake(), join(), weld(),
    byMaterial({
      drop: [/VRAY_ALUMNUM|mounted_fluorescent|lambert1|FRONT_RIM|MEDIUM_TYRE|^material$|SCREW|BRAKES|wrench|Drill|lubricant|oil_tin|cables|_glass|_paper|wall_clock/i],
      rules: [{ test: /FRONT_RIM|^material$/, crunch: true, ratio: 0.08, error: 0.02 }, { test: /TYRE/, ratio: 0.12, error: 0.05 },
        { test: /lambert1|power_box|drawer|tool_chest|toolbox|jerrycan|extinguisher|stool|fluorescent|Material_0/, ratio: 0.25, error: 0.02 }],
    }),
    prune(), tex(512, 80)],
  crowd: [dedup(), prune(), resample(), tex(1024)], // skinned + animated: keep the hierarchy
  // pit crew: skinned characters posed procedurally in src/pitlane.js (animations dropped, face parts hidden by the helmet removed)
  crew: [dropAnims(), dropMeshes(/Eye|Teeth/), dedup(), prune(), weld(), simplify({ simplifier: MeshoptSimplifier, ratio: 0.6, error: 0.0004 }), prune(), tex(1024)],
};
const tris = doc => { let t = 0; for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) { const i = p.getIndices(); t += (i ? i.getCount() : p.getAttribute('POSITION').getCount()) / 3; } return t; };

const ids = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(RECIPES).filter(id => fs.existsSync(path.join(RAW, id, 'scene.glb')));
for (const id of ids) {
  const src = path.join(RAW, id, 'scene.glb'), dst = path.join(OUT, `${id}.glb`);
  const t0 = Date.now();
  const doc = await io.read(src);
  const before = tris(doc);
  await doc.transform(...RECIPES[id], meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  await io.write(dst, doc);
  console.log(`✓ ${id}: ${before} → ${tris(doc)} tris, ${(fs.statSync(src).size / 1e6).toFixed(1)} → ${(fs.statSync(dst).size / 1e6).toFixed(1)} MB (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
}
