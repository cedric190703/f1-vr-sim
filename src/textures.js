// Procedural texture generation (no external assets needed).
import * as THREE from 'three';

// ---------- tileable value noise ----------
function makeRng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; };
}

class TileNoise {
  constructor(period, seed = 1) {
    this.p = period;
    const r = makeRng(seed);
    this.v = new Float32Array(period * period);
    for (let i = 0; i < this.v.length; i++) this.v[i] = r();
  }
  get(x, y) {
    const p = this.p;
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const x0 = ((xi % p) + p) % p, y0 = ((yi % p) + p) % p;
    const x1 = (x0 + 1) % p, y1 = (y0 + 1) % p;
    const u = xf * xf * (3 - 2 * xf), w = yf * yf * (3 - 2 * yf);
    const a = this.v[y0 * p + x0], b = this.v[y0 * p + x1], c = this.v[y1 * p + x0], d = this.v[y1 * p + x1];
    return a + (b - a) * u + (c - a) * w + (a - b - c + d) * u * w;
  }
}

// fractal tileable noise over a size x size image, base frequency `freq` cells
function fbm(size, freq, octaves, seed, gain = 0.5) {
  const out = new Float32Array(size * size);
  let amp = 1, total = 0;
  for (let o = 0; o < octaves; o++) {
    const f = freq << o;
    const n = new TileNoise(f, seed + o * 101);
    const k = f / size;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) out[y * size + x] += n.get(x * k, y * k) * amp;
    total += amp; amp *= gain;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

function canvas(w, h = w) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

function toTexture(c, { srgb = true, repeat = true, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = aniso;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.needsUpdate = true;
  return t;
}

function heightToNormal(h, size, strength) {
  const c = canvas(size);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const xl = (x - 1 + size) % size, xr = (x + 1) % size, yu = (y - 1 + size) % size, yd = (y + 1) % size;
    const dx = (h[y * size + xr] - h[y * size + xl]) * strength;
    const dy = (h[yd * size + x] - h[yu * size + x]) * strength;
    const l = Math.hypot(dx, dy, 1);
    const i = (y * size + x) * 4;
    img.data[i] = (-dx / l * 0.5 + 0.5) * 255;
    img.data[i + 1] = (dy / l * 0.5 + 0.5) * 255;
    img.data[i + 2] = (1 / l * 0.5 + 0.5) * 255;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return toTexture(c, { srgb: false });
}

// ---------- asphalt ----------
export function asphaltTextures(size = 1024) {
  const rng = makeRng(7);
  const base = fbm(size, 8, 6, 11, 0.55);
  const h = new Float32Array(size * size);
  const c = canvas(size), ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const rc = canvas(size), rctx = rc.getContext('2d');
  const rimg = rctx.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const r = rng();
    let v = 0.21 + (base[i] - 0.5) * 0.1;
    let hh = base[i] * 0.3;
    if (r > 0.93) { v += (rng() - 0.3) * 0.18; hh += 0.7; } // aggregate stones
    else if (r < 0.04) { v -= 0.06; hh -= 0.4; } // pits
    h[i] = hh;
    const g = Math.max(0, Math.min(1, v)) * 255;
    img.data[i * 4] = g; img.data[i * 4 + 1] = g; img.data[i * 4 + 2] = g * 1.03; img.data[i * 4 + 3] = 255;
    const rough = 0.82 + (r > 0.93 ? -0.25 : 0) + (base[i] - 0.5) * 0.15;
    rimg.data[i * 4] = rimg.data[i * 4 + 1] = rimg.data[i * 4 + 2] = Math.max(0, Math.min(1, rough)) * 255;
    rimg.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  rctx.putImageData(rimg, 0, 0);
  // light longitudinal tyre wear streaks
  ctx.globalAlpha = 0.05;
  for (let i = 0; i < 60; i++) {
    ctx.fillStyle = rng() > 0.5 ? '#000' : '#555';
    ctx.fillRect(rng() * size, 0, 2 + rng() * 10, size);
  }
  ctx.globalAlpha = 1;
  return { map: toTexture(c), roughnessMap: toTexture(rc, { srgb: false }), normalMap: heightToNormal(h, size, 2.2) };
}

// ---------- grass ----------
export function grassTextures(size = 1024) {
  const rng = makeRng(3);
  const base = fbm(size, 4, 6, 21, 0.6);
  const fine = fbm(size, 64, 3, 41, 0.5);
  const h = new Float32Array(size * size);
  const c = canvas(size), ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const blade = rng();
    const v = base[i] * 0.6 + fine[i] * 0.4 + (blade - 0.5) * 0.25;
    h[i] = fine[i] + blade * 0.6;
    img.data[i * 4] = (0.16 + v * 0.13) * 255;
    img.data[i * 4 + 1] = (0.30 + v * 0.22) * 255;
    img.data[i * 4 + 2] = (0.08 + v * 0.06) * 255;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return { map: toTexture(c), normalMap: heightToNormal(h, size, 1.5) };
}

// ---------- gravel ----------
export function gravelTextures(size = 512) {
  const rng = makeRng(5);
  const base = fbm(size, 8, 4, 31);
  const h = new Float32Array(size * size);
  const c = canvas(size), ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const r = rng();
    const v = 0.55 + (base[i] - 0.5) * 0.3 + (r - 0.5) * 0.35;
    h[i] = r;
    img.data[i * 4] = v * 205; img.data[i * 4 + 1] = v * 185; img.data[i * 4 + 2] = v * 150; img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return { map: toTexture(c), normalMap: heightToNormal(h, size, 3) };
}

// ---------- kerb (red/white) ----------
export function kerbTexture() {
  const c = canvas(64, 256), ctx = c.getContext('2d');
  ctx.fillStyle = '#d8d8d4'; ctx.fillRect(0, 0, 64, 256);
  ctx.fillStyle = '#c4161c'; ctx.fillRect(0, 0, 64, 128);
  // slight grime
  const rng = makeRng(9);
  ctx.globalAlpha = 0.12;
  for (let i = 0; i < 400; i++) { ctx.fillStyle = '#000'; ctx.fillRect(rng() * 64, rng() * 256, 2, 2); }
  return toTexture(c);
}

// ---------- carbon fibre ----------
export function carbonTexture() {
  const s = 256, c = canvas(s), ctx = c.getContext('2d');
  const cell = 16;
  for (let y = 0; y < s; y += cell) for (let x = 0; x < s; x += cell) {
    const odd = ((x + y) / cell) % 2;
    const g = ctx.createLinearGradient(x, y, odd ? x + cell : x, odd ? y : y + cell);
    g.addColorStop(0, '#121214'); g.addColorStop(0.5, '#2a2a2e'); g.addColorStop(1, '#121214');
    ctx.fillStyle = g; ctx.fillRect(x, y, cell, cell);
  }
  return toTexture(c);
}

// ---------- tyre ----------
export function tyreTexture(compoundColor = '#e10600') {
  const w = 512, hgt = 128;
  const c = canvas(w, hgt), ctx = c.getContext('2d');
  // v: 0 = inner sidewall edge, 1 = outer sidewall edge (lathe profile)
  ctx.fillStyle = '#151515'; ctx.fillRect(0, 0, w, hgt);
  // tread region (middle) slightly lighter, rubbered
  ctx.fillStyle = '#1d1d1d'; ctx.fillRect(0, hgt * 0.3, w, hgt * 0.4);
  // compound bands on both sidewalls
  ctx.fillStyle = compoundColor;
  ctx.fillRect(0, hgt * 0.12, w, hgt * 0.035);
  ctx.fillRect(0, hgt * 0.845, w, hgt * 0.035);
  // lettering blocks
  ctx.fillStyle = '#d0d0d0';
  ctx.font = 'bold 13px sans-serif';
  for (let i = 0; i < 4; i++) {
    ctx.save(); ctx.translate(i * w / 4 + 30, hgt * 0.06 + 10); ctx.fillText('APEX  P-ZERO', 0, 0); ctx.restore();
    ctx.save(); ctx.translate(i * w / 4 + 60, hgt * 0.94); ctx.fillText('APEX  P-ZERO', 0, 0); ctx.restore();
  }
  const t = toTexture(c);
  return t;
}

// ---------- advertising boards (fictional brands) ----------
const BRANDS = [
  ['APEX', '#0b0b0b', '#ffcc00'], ['VELOCE', '#c8102e', '#ffffff'], ['NORDWIND', '#0033a0', '#ffffff'],
  ['KESTREL', '#ffffff', '#111111'], ['SOLIS ENERGY', '#ff6a00', '#ffffff'], ['ORBIT TELECOM', '#2b2b2b', '#00e0ff'],
  ['HALCYON', '#006b3f', '#ffffff'], ['LUMEN', '#ffffff', '#c8102e'],
];
export function advertTexture() {
  const W = 2048, H = 128;
  const c = canvas(W, H), ctx = c.getContext('2d');
  const n = BRANDS.length;
  const bw = W / n;
  BRANDS.forEach(([name, bg, fg], i) => {
    ctx.fillStyle = bg; ctx.fillRect(i * bw, 0, bw, H);
    ctx.fillStyle = fg;
    let size = 64;
    ctx.font = `900 ${size}px "Arial Black", Arial, sans-serif`;
    const wdt = ctx.measureText(name).width;
    if (wdt > bw * 0.86) { size = Math.floor(size * bw * 0.86 / wdt); ctx.font = `900 ${size}px "Arial Black", Arial, sans-serif`; }
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(name, i * bw + bw / 2, H / 2 + 3);
  });
  return toTexture(c);
}

export function bannerTexture(text, bg = '#111', fg = '#fff', w = 1024, h = 128) {
  const c = canvas(w, h), ctx = c.getContext('2d');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = fg;
  ctx.font = `900 ${Math.round(h * 0.55)}px "Arial Black", Arial, sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, h / 2 + 2);
  return toTexture(c);
}

// distance board (e.g. 100 / 50)
export function distanceBoardTexture(n) {
  const c = canvas(128, 128), ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = '#111'; ctx.lineWidth = 8; ctx.strokeRect(4, 4, 120, 120);
  ctx.fillStyle = '#111'; ctx.font = '900 64px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(String(n), 64, 68);
  return toTexture(c, { repeat: false });
}

// chain-link catch fence (alpha)
export function fenceTexture() {
  const s = 128, c = canvas(s), ctx = c.getContext('2d');
  ctx.clearRect(0, 0, s, s);
  ctx.strokeStyle = 'rgba(170,175,180,1)'; ctx.lineWidth = 2.2;
  const step = 16;
  for (let i = -s; i < s * 2; i += step) {
    ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i + s, s); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(i, s); ctx.lineTo(i + s, 0); ctx.stroke();
  }
  return toTexture(c);
}

// crowd texture for grandstands (rows of spectators)
export function crowdTexture() {
  const W = 1024, H = 256, c = canvas(W, H), ctx = c.getContext('2d');
  const rng = makeRng(77);
  ctx.fillStyle = '#3a3a40'; ctx.fillRect(0, 0, W, H);
  const rows = 8, rh = H / rows;
  const shirts = ['#d32f2f', '#1976d2', '#fbc02d', '#ffffff', '#388e3c', '#f57c00', '#7b1fa2', '#212121', '#e91e63', '#00bcd4'];
  const skins = ['#f1c27d', '#e0ac69', '#c68642', '#8d5524', '#ffdbac'];
  for (let r = 0; r < rows; r++) {
    for (let x = 0; x < W; x += 9 + rng() * 4) {
      if (rng() < 0.08) continue;
      const y = r * rh + rh * 0.35 + rng() * 3;
      ctx.fillStyle = shirts[(rng() * shirts.length) | 0];
      ctx.fillRect(x, y, 8, rh * 0.6);
      ctx.fillStyle = skins[(rng() * skins.length) | 0];
      ctx.beginPath(); ctx.arc(x + 4, y - 3, 3.5, 0, Math.PI * 2); ctx.fill();
    }
  }
  return toTexture(c);
}

// generic livery number decal
export function numberTexture(num, color = '#fff') {
  const c = canvas(256, 256), ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 256, 256);
  ctx.fillStyle = color; ctx.font = 'italic 900 180px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(String(num), 128, 138);
  return toTexture(c, { repeat: false });
}

export { makeRng, fbm };
