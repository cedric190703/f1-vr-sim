import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
await MeshoptDecoder.ready;
import { getBounds } from '@gltf-transform/functions';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const file = process.argv[2], detail = process.argv[3] === '-v';
const doc = await io.read(file);
const root = doc.getRoot();
const scene = root.getDefaultScene() || root.listScenes()[0];
const b = getBounds(scene);
console.log('bounds min', b.min.map(v => v.toFixed(2)), 'max', b.max.map(v => v.toFixed(2)));
console.log('nodes', root.listNodes().length, 'meshes', root.listMeshes().length, 'materials', root.listMaterials().length, 'textures', root.listTextures().length);
console.log('extensions', root.listExtensionsUsed().map(e => e.extensionName).join(','));
let tris = 0;
const meshInfo = root.listMeshes().map(m => { let t = 0; for (const p of m.listPrimitives()) { const i = p.getIndices(); t += (i ? i.getCount() : p.getAttribute('POSITION').getCount()) / 3; } tris += t; return [m.getName(), t]; });
console.log('tris', tris);
console.log('textures:', root.listTextures().map(t => `${t.getName()||t.getURI()} ${t.getSize()?.join('x')} ${t.getMimeType()} ${(t.getImage()?.byteLength/1e6).toFixed(1)}MB`).join('\n  '));
console.log('materials:', root.listMaterials().map(m => m.getName()).join(' | '));
if (detail) {
  const walk = (n, d) => { const bb = n.getMesh() ? getBounds(n) : null; console.log('  '.repeat(d) + n.getName() + (n.getMesh() ? ` [mesh ${n.getMesh().getName()}] c=${bb.min.map((v,i)=>((v+bb.max[i])/2).toFixed(2))} s=${bb.max.map((v,i)=>(v-bb.min[i]).toFixed(2))}` : '') + (n.getTranslation().some(v=>v)?' t='+n.getTranslation().map(v=>v.toFixed(2)):'') + (n.getScale().some(v=>v!==1)?' sc='+n.getScale().map(v=>v.toFixed(3)):'') + (n.getRotation()[3]!==1?' r='+n.getRotation().map(v=>v.toFixed(2)):'')); n.listChildren().forEach(c => walk(c, d + 1)); };
  scene.listChildren().forEach(c => walk(c, 0));
}
