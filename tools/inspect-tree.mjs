// prints the node hierarchy (to a depth) with aggregated triangle counts and world bounds
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { getBounds } from '@gltf-transform/functions';
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const [file, depthArg] = process.argv.slice(2); const maxDepth = +(depthArg || 3);
const doc = await io.read(file);
const tris = n => { let t = 0; n.traverse(c => { const m = c.getMesh(); if (m) for (const p of m.listPrimitives()) { const i = p.getIndices(); t += (i ? i.getCount() : p.getAttribute('POSITION').getCount()) / 3; } }); return t; };
const mats = n => { const s = new Set(); n.traverse(c => { const m = c.getMesh(); if (m) for (const p of m.listPrimitives()) s.add(p.getMaterial()?.getName()); }); return [...s].slice(0, 4).join(','); };
function walk(n, d) {
  const t = tris(n); if (!t) return;
  const b = getBounds(n);
  console.log(`${'  '.repeat(d)}${n.getName() || '-'}  tris=${t}  c=${b.min.map((v, k) => ((v + b.max[k]) / 2).toFixed(2)).join(',')}  s=${b.max.map((v, k) => (v - b.min[k]).toFixed(2)).join(',')}  [${mats(n)}]`);
  if (d < maxDepth) for (const c of n.listChildren()) walk(c, d + 1);
}
for (const s of doc.getRoot().listScenes()) for (const n of s.listChildren()) walk(n, 0);
console.log('materials:', doc.getRoot().listMaterials().length, 'textures:', doc.getRoot().listTextures().length, 'anims:', doc.getRoot().listAnimations().map(a => a.getName()).join(','));
