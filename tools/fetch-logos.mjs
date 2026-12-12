// Downloads the official F1 team logos shown in the team picker of the menu.
// They are trademarks of the teams (most are non-free files on Wikipedia), so — like the car
// models — they are NOT in the repo: run this once for your own private, non-commercial copy.
// Usage: node tools/fetch-logos.mjs        → public/assets/logos/<team>.<ext> + manifest.json
// Without them the menu falls back to the team colours and names.
import fs from 'fs';
import path from 'path';

const OUT = path.resolve('public/assets/logos');
// file names as used in each team's English Wikipedia infobox (2026 season)
const LOGOS = {
  ferrari: 'Scuderia Ferrari HP logo 24.svg',
  mclaren: 'McLarenF1Team.png',
  redbull: 'Red Bull Racing Logo 2026.svg',
  mercedes: 'Mercedes-AMG Petronas F1 Team logo (2026).svg',
  astonmartin: 'Aston Martin Aramco 2024 logo.png',
  audi: 'Audif1.com logo17 (cropped).svg',
  williams: 'Atlassian Williams F1 Team logo.svg',
  haas: 'TGR Haas F1 Team Logo (2026).svg',
  cadillac: 'Cadillac Formula 1 Team Logo (2025).svg',
};
const UA = { 'User-Agent': 'f1-sim-local/0.1 (private hobby project)' };
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function get(url) {
  for (let i = 0; ; i++) {
    const r = await fetch(url, { headers: UA, redirect: 'follow' });
    if (r.ok) return Buffer.from(await r.arrayBuffer());
    if (i >= 3 || (r.status !== 429 && r.status < 500)) throw new Error(`${r.status} ${url}`);
    await sleep(3000 * (i + 1));
  }
}

fs.mkdirSync(OUT, { recursive: true });
const manifest = {};
for (const [team, file] of Object.entries(LOGOS)) {
  const ext = path.extname(file).toLowerCase();
  const dest = path.join(OUT, team + ext);
  try {
    if (!fs.existsSync(dest)) {
      const buf = await get('https://en.wikipedia.org/wiki/Special:FilePath/' + encodeURIComponent(file.replace(/ /g, '_')));
      fs.writeFileSync(dest, buf);
      console.log('↓', team + ext, (buf.length / 1024).toFixed(0) + ' KB');
      await sleep(1200);
    } else console.log('✓', team + ext);
    manifest[team] = team + ext;
  } catch (e) { console.warn('✗', team, e.message); }
}
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(`done: ${Object.keys(manifest).length}/${Object.keys(LOGOS).length} logos`);
