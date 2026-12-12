// Downloads the CC0 assets (Poly Haven, https://polyhaven.com — public domain) used by the sim.
// Usage: node tools/fetch-assets.mjs
import fs from 'fs';
import path from 'path';

const OUT = path.resolve('public/assets');
const TEX = {
  asphalt_track: ['Diffuse', 'nor_gl', 'arm'],
  leafy_grass: ['Diffuse', 'nor_gl', 'arm'],
  gravel_floor: ['Diffuse', 'nor_gl', 'arm'],
  concrete_wall_008: ['Diffuse', 'nor_gl', 'arm'],
};
const RES = '2k';
const HDRI = { id: 'kloofendal_48d_partly_cloudy_puresky', res: ['4k', '1k'] };

async function json(url) { const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status); return r.json(); }
async function download(url, file) {
  if (fs.existsSync(file) && fs.statSync(file).size > 0) { console.log('✓', path.relative(OUT, file)); return; }
  const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
  console.log('↓', path.relative(OUT, file), (fs.statSync(file).size / 1e6).toFixed(1) + ' MB');
}

for (const [id, maps] of Object.entries(TEX)) {
  const files = await json(`https://api.polyhaven.com/files/${id}`);
  for (const m of maps) {
    const f = files[m][RES].jpg;
    const short = { Diffuse: 'diff', nor_gl: 'nor', arm: 'arm' }[m];
    await download(f.url, path.join(OUT, 'textures', `${id}_${short}.jpg`));
  }
}
const h = await json(`https://api.polyhaven.com/files/${HDRI.id}`);
for (const r of HDRI.res) await download(h.hdri[r].hdr.url, path.join(OUT, 'hdri', `sky_${r}.hdr`));
console.log('done');
