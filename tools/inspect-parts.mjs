// prints every mesh primitive with its material, triangle count and world-space bounds
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
await MeshoptDecoder.ready;
import { getBounds } from '@gltf-transform/functions';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
for (const file of process.argv.slice(2)) {
  const doc = await io.read(file);
  const root = doc.getRoot();
  const sb = getBounds(root.listScenes()[0]);
  console.log('###', file.split('/').slice(-2)[0], 'len', (sb.max[2] - sb.min[2]).toFixed(2), 'w', (sb.max[0] - sb.min[0]).toFixed(2), 'h', (sb.max[1] - sb.min[1]).toFixed(2), 'zmin', sb.min[2].toFixed(2), 'ymin', sb.min[1].toFixed(2));
  for (const n of root.listNodes()) {
    const m = n.getMesh(); if (!m) continue;
    const b = getBounds(n);
    for (const p of m.listPrimitives()) {
      const i = p.getIndices(); const t = (i ? i.getCount() : p.getAttribute('POSITION').getCount()) / 3;
      console.log(`  ${(p.getMaterial()?.getName() || '-').padEnd(26)} ${String(t).padStart(7)}  c=${b.min.map((v, k) => ((v + b.max[k]) / 2).toFixed(2)).join(',')}  s=${b.max.map((v, k) => (v - b.min[k]).toFixed(2)).join(',')}`);
    }
  }
}
