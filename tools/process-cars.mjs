// Optimises the raw Sketchfab car models for real-time use:
//  - bakes the node hierarchy into world-space geometry (Y-up, metres, front = +Z)
//  - welds/dedups, converts textures to WebP
//  - writes a full-detail model and a simplified LOD (for cars far from the camera)
//  - meshopt-compresses both
// Usage: node tools/process-cars.mjs [id ...]
import fs from 'fs';
import path from 'path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, flatten, prune, weld, simplify, textureCompress, meshopt, clearNodeTransform, resample } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const RAW = path.resolve('assets-src/cars/raw');
const OUT = path.resolve('public/assets/cars');
await MeshoptEncoder.ready; await MeshoptDecoder.ready; await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
fs.mkdirSync(OUT, { recursive: true });

const ids = process.argv.slice(2).length ? process.argv.slice(2) : fs.readdirSync(RAW).filter(d => fs.existsSync(path.join(RAW, d, 'scene.glb')));
const bakeTransforms = () => (doc) => {
  for (const node of doc.getRoot().listNodes()) if (node.getMesh()) clearNodeTransform(node);
};
for (const id of ids) {
  const src = path.join(RAW, id, 'scene.glb');
  const t0 = Date.now();
  // full detail
  const doc = await io.read(src);
  await doc.transform(dedup(), flatten(), bakeTransforms(), weld(), prune(), resample(),
    textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 88, resize: [1024, 1024] }));
  const hi = path.join(OUT, `${id}.glb`);
  const lodDoc = await io.readBinary(await io.writeBinary(doc)); // copy before compression
  await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  await io.write(hi, doc);
  // LOD: ~15% of the triangles, small textures
  await lodDoc.transform(
    simplify({ simplifier: MeshoptSimplifier, ratio: 0.15, error: 0.002, lockBorder: false }),
    textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 80, resize: [256, 256] }),
    prune(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  const lo = path.join(OUT, `${id}_lod.glb`);
  await io.write(lo, lodDoc);
  console.log(`✓ ${id}: ${(fs.statSync(src).size / 1e6).toFixed(1)} MB → ${(fs.statSync(hi).size / 1e6).toFixed(1)} MB (+ LOD ${(fs.statSync(lo).size / 1e6).toFixed(1)} MB) in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}
