// Shared Sketchfab download helper (token asked with hidden input, never written to disk).
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';

// ask for the token with hidden input if it is not in the environment
export async function askHidden(question) {
  process.stdout.write(question);
  const stdin = process.stdin;
  stdin.setRawMode?.(true); stdin.resume(); stdin.setEncoding('utf8');
  return new Promise(resolve => {
    let s = '';
    stdin.on('data', function onData(ch) {
      if (ch === '\r' || ch === '\n' || ch === '\u0004') {
        stdin.setRawMode?.(false); stdin.pause(); stdin.removeListener('data', onData);
        process.stdout.write('\n'); resolve(s.trim());
      } else if (ch === '\u0003') { process.exit(1); }
      else if (ch === '\u007f') { s = s.slice(0, -1); }
      else { s += ch; process.stdout.write('*'.repeat(ch.length)); }
    });
  });
}
export async function downloadAll(models, outDir, only = []) {
  const token = process.env.SKETCHFAB_TOKEN || await askHidden('Colle ta clé API Sketchfab puis Entrée : ');
  if (!token) { console.error('Pas de clé API.'); process.exit(1); }
  const OUT = path.resolve(outDir);
  for (const [id, uid] of Object.entries(models)) {
    if (only.length && !only.includes(id)) continue;
    const dir = path.join(OUT, id);
    if (fs.existsSync(path.join(dir, 'scene.gltf')) || fs.existsSync(path.join(dir, 'scene.glb'))) { console.log('✓', id, '(already here)'); continue; }
    const r = await fetch(`https://api.sketchfab.com/v3/models/${uid}/download`, { headers: { Authorization: `Token ${token}` } });
    if (!r.ok) { console.error('✗', id, r.status, r.status === 401 ? '(bad token)' : await r.text()); continue; }
    const info = await r.json();
    const pick = info.glb || info.gltf;
    if (!pick) { console.error('✗', id, 'no glTF download offered'); continue; }
    console.log('↓', id, (pick.size / 1e6).toFixed(0), 'MB');
    const bin = Buffer.from(await (await fetch(pick.url)).arrayBuffer());
    fs.mkdirSync(dir, { recursive: true });
    if (info.glb) fs.writeFileSync(path.join(dir, 'scene.glb'), bin);
    else {
      const zip = path.join(dir, 'model.zip');
      fs.writeFileSync(zip, bin);
      execFileSync('unzip', ['-o', '-q', zip, '-d', dir]);
      fs.unlinkSync(zip);
    }
    console.log('✓', id);
  }
}
