// Track: centreline sampling, spatial queries, racing line, and mesh generation.
import * as THREE from 'three';
import { TRACK_POINTS, TRACK_WIDTH, SURF } from './trackLayout.js';
import { kerbTexture, roadWearTexture, advertTexture, fenceTexture, fbm, makeRng } from './textures.js';
import { CAR } from './physics.js';
import { scannedMaterial } from './assets.js';

const SAMPLE = 1; // metres between centreline samples
export { SURF };

const LINE_MARGIN = 0.93; // share of the tyre grip used by the racing-line speed profile

export class Track {
  constructor() {
    this.width = TRACK_WIDTH;
    this.half = TRACK_WIDTH / 2;
    this.curve = new THREE.CatmullRomCurve3(
      TRACK_POINTS.map(p => new THREE.Vector3(p[0], p[2], p[1])), true, 'centripetal', 0.5);
    this.length = this.curve.getLength();
    this.n = Math.round(this.length / SAMPLE);
    this.ds = this.length / this.n;
    const pts = this.curve.getSpacedPoints(this.n);
    const n = this.n;
    this.px = new Float32Array(n); this.py = new Float32Array(n); this.pz = new Float32Array(n);
    this.tx = new Float32Array(n); this.tz = new Float32Array(n); this.slope = new Float32Array(n);
    this.k = new Float32Array(n); // signed curvature (+ = right turn)
    for (let i = 0; i < n; i++) { this.px[i] = pts[i].x; this.py[i] = pts[i].y; this.pz[i] = pts[i].z; }
    for (let i = 0; i < n; i++) {
      const a = (i - 1 + n) % n, b = (i + 1) % n;
      const dx = this.px[b] - this.px[a], dz = this.pz[b] - this.pz[a];
      const l = Math.hypot(dx, dz);
      this.tx[i] = dx / l; this.tz[i] = dz / l;
      this.slope[i] = (this.py[b] - this.py[a]) / l;
    }
    for (let i = 0; i < n; i++) {
      const a = (i - 3 + n) % n, b = (i + 3) % n;
      const cross = this.tx[a] * this.tz[b] - this.tz[a] * this.tx[b];
      const dot = this.tx[a] * this.tx[b] + this.tz[a] * this.tz[b];
      this.k[i] = Math.atan2(cross, dot) / (6 * this.ds);
    }
    this.startS = 250;          // start/finish line position
    this.buildLayoutData();
    this.buildSpatialHash();
    this.computeRacingLine();
  }

  idx(i) { return ((i % this.n) + this.n) % this.n; }
  // right-hand normal (in XZ)
  nx(i) { return -this.tz[i]; }
  nz(i) { return this.tx[i]; }

  smooth(arr, win) {
    const n = this.n, out = new Float32Array(n);
    let acc = 0;
    for (let j = -win; j <= win; j++) acc += arr[this.idx(j)];
    for (let i = 0; i < n; i++) {
      out[i] = acc / (2 * win + 1);
      acc += arr[this.idx(i + win + 1)] - arr[this.idx(i - win)];
    }
    return out;
  }

  buildLayoutData() {
    const n = this.n, half = this.half;
    const absK = this.smooth(Float32Array.from(this.k, Math.abs), 6);
    // corners
    this.corners = [];
    let inC = false, st = 0;
    for (let i = 0; i <= n; i++) {
      const c = i < n && absK[i] > 1 / 170;
      if (c && !inC) { inC = true; st = i; }
      if (!c && inC) {
        inC = false;
        let sumK = 0, apex = st, maxK = 0;
        for (let j = st; j < i; j++) { sumK += this.k[j]; if (absK[j] > maxK) { maxK = absK[j]; apex = j; } }
        this.corners.push({ start: st, end: i, apex, dir: Math.sign(sumK), radius: 1 / maxK });
      }
    }
    // kerbs (both sides) around corners
    this.kerb = [new Uint8Array(n), new Uint8Array(n)]; // [left, right]
    for (const c of this.corners) {
      for (let j = c.start - 18; j < c.end + 22; j++) { this.kerb[0][this.idx(j)] = 1; this.kerb[1][this.idx(j)] = 1; }
    }
    // runoff / walls
    const wall = [new Float32Array(n).fill(half + 13), new Float32Array(n).fill(half + 13)];
    this.runoff = [new Uint8Array(n).fill(SURF.GRASS), new Uint8Array(n).fill(SURF.GRASS)];
    this.corners.forEach((c, ci) => {
      const outside = c.dir > 0 ? 0 : 1; // right turn -> outside is left
      const type = ci % 3 === 1 ? SURF.ASPHALT : SURF.GRAVEL;
      const extra = Math.min(28, 8 + 1800 / Math.max(c.radius, 30) * 0.5);
      for (let j = c.start - 70; j < c.end + 45; j++) {
        const k = this.idx(j);
        wall[outside][k] = Math.max(wall[outside][k], half + 13 + extra);
        if (j > c.start - 25 && j < c.end + 30) this.runoff[outside][k] = type;
      }
    });
    // main straight: grandstands on the left, pit wall on the right
    for (let j = this.startS - 330; j < this.startS + 200; j++) {
      const k = this.idx(j);
      wall[0][k] = Math.min(wall[0][k], half + 7);
      wall[1][k] = half + 5;
      this.kerb[0][k] = 0; this.kerb[1][k] = 0;
    }
    this.wall = [this.smooth(wall[0], 30), this.smooth(wall[1], 30)];
    // keep inside walls clear of the centre of curvature
    const radius = this.smooth(Float32Array.from(this.k, v => Math.abs(v)), 10);
    for (let i = 0; i < n; i++) {
      const R = 1 / Math.max(radius[i], 1e-4);
      const inside = this.k[i] > 0 ? 1 : 0;
      this.wall[inside][i] = Math.min(this.wall[inside][i], R * 0.72);
      this.wall[inside][i] = Math.max(this.wall[inside][i], half + 3.5);
    }
    // final light smoothing
    this.wall = [this.smooth(this.wall[0], 8), this.smooth(this.wall[1], 8)];
    // depth of tyre walls / TecPro in front of the wall (filled by props.js); physics stops the car on them
    this.barrier = [new Float32Array(n), new Float32Array(n)];
    this.buildPitLayout();
  }

  // signed distance along the track from the start/finish line, in (-L/2, L/2]
  relS(s) { const L = this.length; let r = ((s - this.startS) % L + L) % L; if (r > L / 2) r -= L; return r; }

  // ---------------- pit lane (right-hand side of the main straight) ----------------
  // Positions are relative to the start/finish line (rel = s - startS, metres).
  // Physics knows one wall per side, so: the entry/exit roads are open run-off up to an outer wall, the pit
  // lane itself sits behind the pit wall and is driven "on rails" by pitlane.js (like the auto pit of F1 games).
  buildPitLayout() {
    const half = this.half;
    const P = this.pit = {
      entry: -470,          // pit entry: the pit stop takes over the car here
      wallStart: -365,      // nose of the pit wall
      limitStart: -350,     // speed limit line
      s0: -340, bays: 20, bayLen: 16, // pit boxes / garages (one team sign per garage)
      limitEnd: 60,         // end of the speed limit
      wallEnd: 100,         // end of the pit wall
      exit: 130,            // control handed back
      wallD: half + 5,      // track-side face of the pit wall
      laneD: half + 9.5,    // fast lane (car centre)
      boxD: half + 17.6,    // car centre in its box
      garageD: half + 22,   // garage fronts
      roadOuter: half + 13, // outer wall along the entry and exit roads
      lotOuter: half + 23,  // outer wall along the pit lane past the garages
      speed: 80 / 3.6,      // pit lane speed limit (m/s)
    };
    P.s1 = P.s0 + P.bays * P.bayLen;
    P.bayRel = b => P.s0 + b * P.bayLen + P.bayLen / 2;
    const n = this.n;
    // what is drawn (outer walls) may differ from what the physics sees (pit wall)
    this.wallVis = [Float32Array.from(this.wall[0]), Float32Array.from(this.wall[1])];
    this.wallHide = [new Uint8Array(n), new Uint8Array(n)];
    const ramp = (r, a, b, va, vb) => { const t = Math.min(1, Math.max(0, (r - a) / (b - a))); return va + (vb - va) * t * t * (3 - 2 * t); };
    for (let i = 0; i < n; i++) {
      const r = this.relS(i * this.ds);
      if (r < P.entry - 20 || r > P.exit + 140) continue;
      const W = this.wall[1];
      if (r < P.wallStart) { W[i] = Math.max(W[i], P.roadOuter); this.runoff[1][i] = SURF.RUNOFF; }
      else if (r < P.wallEnd) W[i] = P.wallD;
      else { W[i] = Math.max(W[i], P.roadOuter); if (r < P.exit + 110) this.runoff[1][i] = SURF.RUNOFF; }
      // visible outer wall: entry road -> widens to the garages -> pit lane -> narrows to the exit road
      let v;
      if (r < P.s0) v = ramp(r, P.wallStart - 8, P.s0 - 2, P.roadOuter, P.lotOuter);
      else if (r < P.s1) { v = P.lotOuter; this.wallHide[1][i] = 1; } // the garages are the boundary
      else v = ramp(r, P.limitEnd, P.wallEnd + 10, P.lotOuter, P.roadOuter);
      this.wallVis[1][i] = Math.max(v, r > P.wallEnd + 10 ? W[i] : 0);
    }
  }

  buildSpatialHash() {
    this.cell = 20;
    this.hash = new Map();
    for (let i = 0; i < this.n; i += 2) {
      const key = this.key(Math.floor(this.px[i] / this.cell), Math.floor(this.pz[i] / this.cell));
      let a = this.hash.get(key); if (!a) this.hash.set(key, a = []); a.push(i);
    }
  }
  key(cx, cz) { return cx * 73856093 ^ cz * 19349663; }

  // nearest sample index; brute-force via hash (radius in cells)
  nearestGlobal(x, z, maxCells = 8) {
    const cx = Math.floor(x / this.cell), cz = Math.floor(z / this.cell);
    let best = -1, bd = Infinity;
    for (let r = 0; r <= maxCells; r++) {
      for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== r) continue;
        const a = this.hash.get(this.key(cx + i, cz + j)); if (!a) continue;
        for (const s of a) { const d = (this.px[s] - x) ** 2 + (this.pz[s] - z) ** 2; if (d < bd) { bd = d; best = s; } }
      }
      if (best >= 0 && Math.sqrt(bd) < (r) * this.cell) break;
    }
    if (best < 0) {
      for (let s = 0; s < this.n; s += 4) { const d = (this.px[s] - x) ** 2 + (this.pz[s] - z) ** 2; if (d < bd) { bd = d; best = s; } }
    }
    return { i: best, dist: Math.sqrt(bd) };
  }

  // Track-relative query. hint = previous index for fast local search.
  query(x, z, hint = -1, out = {}) {
    let i;
    if (hint < 0) i = this.nearestGlobal(x, z).i;
    else {
      i = hint;
      let d0 = (this.px[i] - x) ** 2 + (this.pz[i] - z) ** 2;
      for (let it = 0; it < 80; it++) {
        const a = this.idx(i + 1), b = this.idx(i - 1);
        const da = (this.px[a] - x) ** 2 + (this.pz[a] - z) ** 2;
        const db = (this.px[b] - x) ** 2 + (this.pz[b] - z) ** 2;
        if (da < d0) { i = a; d0 = da; } else if (db < d0) { i = b; d0 = db; } else break;
      }
    }
    const dx = x - this.px[i], dz = z - this.pz[i];
    const along = dx * this.tx[i] + dz * this.tz[i];
    const d = dx * this.nx(i) + dz * this.nz(i);
    const j = along >= 0 ? this.idx(i + 1) : this.idx(i - 1);
    const f = Math.min(1, Math.abs(along) / this.ds);
    out.i = i;
    out.s = (i * this.ds + along + this.length) % this.length;
    out.d = d;
    out.y = this.py[i] + (this.py[j] - this.py[i]) * f;
    out.slope = this.slope[i];
    out.tx = this.tx[i]; out.tz = this.tz[i];
    const side = d < 0 ? 0 : 1;
    const ad = Math.abs(d);
    out.wall = this.wall[side][i] - this.barrier[side][i];
    let surf;
    if (ad <= this.half) surf = SURF.ASPHALT;
    else if (ad <= this.half + 1.6 && this.kerb[side][i]) surf = SURF.KERB;
    else if (ad <= this.half + 2.2) surf = SURF.RUNOFF;
    else surf = this.runoff[side][i];
    out.surface = surf;
    // kerb bump height
    out.bump = surf === SURF.KERB ? 0.035 * (0.6 + 0.4 * Math.sin(out.s * Math.PI * 2 / 0.9)) * Math.min(1, (ad - this.half) / 0.4) : 0;
    return out;
  }

  pointAt(s, d = 0, out = new THREE.Vector3()) {
    const f = ((s % this.length) + this.length) % this.length / this.ds;
    const i = Math.floor(f) % this.n, j = (i + 1) % this.n, t = f - Math.floor(f);
    const x = this.px[i] + (this.px[j] - this.px[i]) * t;
    const y = this.py[i] + (this.py[j] - this.py[i]) * t;
    const z = this.pz[i] + (this.pz[j] - this.pz[i]) * t;
    return out.set(x + this.nx(i) * d, y, z + this.nz(i) * d);
  }
  headingAt(s) {
    const i = Math.floor(((s % this.length) + this.length) % this.length / this.ds) % this.n;
    return Math.atan2(this.tx[i], this.tz[i]);
  }

  // ---------------- racing line + speed profile ----------------
  // highest steady speed (m/s) through a bend of curvature k, with the downforce it generates
  cornerSpeed(k) {
    const g = 9.81, m = CAR.mass, cL = 0.5 * 1.225 * CAR.clA;
    k = Math.max(k, 1e-5);
    let v = 40;
    for (let it = 0; it < 8; it++) {
      const mu = LINE_MARGIN * CAR.mu * (1 - CAR.loadSens * ((m * g + cL * v * v) / 4 / CAR.fz0 - 1));
      const den = m * k - mu * cL;
      v = den <= 0 ? 110 : Math.min(110, Math.sqrt(mu * m * g / den));
    }
    return v;
  }
  computeRacingLine() {
    const lim = this.half - 1.25;
    let prev = null, prevStep = 0, step = 0, m = 0, off = null;
    // coarse-to-fine minimum-curvature optimisation
    for (const st of [40, 20, 10, 5]) {
      step = st; m = Math.floor(this.n / step);
      off = new Float32Array(m);
      if (prev) for (let a = 0; a < m; a++) {
        const f = a * step / prevStep, i0 = Math.floor(f) % prev.length, i1 = (i0 + 1) % prev.length, t = f - Math.floor(f);
        off[a] = prev[i0] + (prev[i1] - prev[i0]) * t;
      }
      const P = (a) => {
        const k = ((a % m) + m) % m, i = k * step;
        return [this.px[i] + this.nx(i) * off[k], this.pz[i] + this.nz(i) * off[k]];
      };
      for (let it = 0; it < 4000; it++) {
        for (let a = 0; a < m; a++) {
          const p2 = P(a - 2), p1 = P(a - 1), c = P(a), q1 = P(a + 1), q2 = P(a + 2);
          const tx = (-p2[0] + 4 * p1[0] + 4 * q1[0] - q2[0]) / 6;
          const tz = (-p2[1] + 4 * p1[1] + 4 * q1[1] - q2[1]) / 6;
          const ia = a * step;
          const delta = (tx - c[0]) * this.nx(ia) + (tz - c[1]) * this.nz(ia);
          off[a] = Math.max(-lim, Math.min(lim, off[a] + delta * 0.5));
        }
      }
      prev = off; prevStep = step;
    }
    // upsample to every sample
    this.line = new Float32Array(this.n);
    for (let i = 0; i < this.n; i++) {
      const a = Math.floor(i / step) % m, b = (a + 1) % m, t = (i % step) / step;
      this.line[i] = off[a] + (off[b] - off[a]) * t;
    }
    this.line = this.smooth(this.line, 3);
    // curvature of the line
    const n = this.n;
    const lx = new Float32Array(n), lz = new Float32Array(n);
    for (let i = 0; i < n; i++) { lx[i] = this.px[i] + this.nx(i) * this.line[i]; lz[i] = this.pz[i] + this.nz(i) * this.line[i]; }
    const kl = new Float32Array(n), dsl = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = this.idx(i - 4), b = i, c = this.idx(i + 4);
      const ab = Math.hypot(lx[b] - lx[a], lz[b] - lz[a]), bc = Math.hypot(lx[c] - lx[b], lz[c] - lz[b]), ca = Math.hypot(lx[a] - lx[c], lz[a] - lz[c]);
      const cross = (lx[b] - lx[a]) * (lz[c] - lz[a]) - (lz[b] - lz[a]) * (lx[c] - lx[a]);
      kl[i] = (2 * Math.abs(cross)) / Math.max(1e-6, ab * bc * ca);
      const nn = this.idx(i + 1);
      dsl[i] = Math.hypot(lx[nn] - lx[i], lz[nn] - lz[i]);
    }
    const kls = this.smooth(kl, 3);
    // speed profile
    const g = 9.81, m_ = CAR.mass, cL = 0.5 * 1.225 * CAR.clA, cD = 0.5 * 1.225 * CAR.cdA;
    const muAt = vv => LINE_MARGIN * CAR.mu * (1 - CAR.loadSens * ((m_ * g + cL * vv * vv) / 4 / CAR.fz0 - 1));
    const v = new Float32Array(n);
    for (let i = 0; i < n; i++) v[i] = this.cornerSpeed(kls[i]);
    for (let pass = 0; pass < 3; pass++) {
      // braking (backwards)
      for (let c = 0; c < n * 2; c++) {
        const i = this.idx(-c), j = this.idx(-c + 1);
        const vj = v[j];
        const aMax = muAt(vj) * 0.9 * (m_ * g + cL * vj * vj) / m_;
        const aLat = vj * vj * kls[j];
        const dec = aMax * Math.sqrt(Math.max(0.08, 1 - (aLat / aMax) ** 2)) + cD * vj * vj / m_;
        const lim = Math.sqrt(vj * vj + 2 * dec * dsl[i]);
        if (v[i] > lim) v[i] = lim;
      }
      // acceleration (forwards)
      for (let c = 0; c < n * 2; c++) {
        const i = this.idx(c), j = this.idx(c + 1);
        const vi = Math.max(v[i], 5);
        const aMaxA = muAt(vi) * (m_ * g + cL * vi * vi) / m_;
        const latF = Math.sqrt(Math.max(0.05, 1 - (vi * vi * kls[i] / aMaxA) ** 2));
        const fTrac = Math.min(CAR.power / vi, muAt(vi) * 0.5 * (m_ * g + cL * vi * vi) * latF);
        const acc = (fTrac - cD * vi * vi) / m_;
        const lim = Math.sqrt(Math.max(0, vi * vi + 2 * acc * dsl[i]));
        if (v[j] > lim) v[j] = lim;
      }
    }
    this.lineSpeed = v;
    this.lineK = kls;
  }

  // ---------------- meshes ----------------
  build(scene, quality) {
    const group = new THREE.Group();
    group.name = 'track';
    const aniso = quality.aniso;
    const wear = roadWearTexture(); wear.anisotropy = aniso;
    // asphalt with its history: rubber on the racing line, skid marks where they brake, joints, repairs, sections
    // resurfaced at different times. All of it in the road's own shader (no transparent layers on top).
    this.asphaltMat = scannedMaterial('asphalt_track', { tint: 0xfffdf8, brightness: 1.95, macro: 0.3, macroScale: 0.03, normalScale: 0.9, roughness: 1.0, extra: {
      id: 'road', uniforms: { uWear: { value: wear } },
      vertexPars: 'attribute vec4 aRoad; varying vec4 vRoad; varying vec2 vSD;\n',
      vertex: `vRoad = aRoad; vSD = vec2((uv.x / 3.5 - 0.5) * ${(2 * this.half).toFixed(2)}, uv.y * 3.5);`,
      fragmentPars: 'uniform sampler2D uWear; varying vec4 vRoad; varying vec2 vSD;\n', // vRoad: line offset, rubber, braking, tone
      fragment: `
        float lx = vSD.x - vRoad.x;
        float tracks = exp(-pow((abs(lx) - 0.8) / 0.42, 2.0)), wide = exp(-pow(lx / 2.3, 2.0));
        float streak = texture2D(uWear, vec2(lx / 6.0 + 0.5, vSD.y / 71.0)).r + 0.6 * texture2D(uWear, vec2(lx / 7.5 + 0.5, vSD.y / 187.0)).r;
        float inLine = step(abs(lx), 3.0);
        float rubber = vRoad.y * (0.34 * wide + 0.42 * tracks + 0.75 * streak * inLine * (0.35 + wide));
        rubber += vRoad.z * 1.25 * texture2D(uWear, vec2(lx / 6.0 + 0.5, vSD.y / 53.0)).b * inLine;
        // wheelspin off the grid: two columns of cars
        float g0 = vSD.y - ${(this.startS - 168).toFixed(1)}, launch = smoothstep(0.0, 12.0, g0) * smoothstep(190.0, 150.0, g0);
        rubber += launch * 0.6 * exp(-pow((abs(abs(abs(vSD.x) - 2.6) - 0.8)) / 0.2, 2.0)) * (0.45 + 1.4 * texture2D(uWear, vec2(vSD.x / 5.0, vSD.y / 37.0)).r);
        rubber = clamp(rubber, 0.0, 0.86);
        float joints = texture2D(uWear, vec2(vSD.x / ${(2 * this.half).toFixed(2)} + 0.5, vSD.y / 137.0)).g;
        texelColor.rgb *= vRoad.w * (1.0 - 0.6 * joints);
        // dust and marbles gather off the line
        texelColor.rgb *= 1.0 + 0.16 * vRoad.y * smoothstep(2.6, 5.0, abs(lx)) * vec3(1.05, 1.0, 0.92);
        texelColor.rgb = mix(texelColor.rgb, texelColor.rgb * 0.16 + vec3(0.0035), rubber);
        matte = max(0.35, rubber);`,
    } });
    const roadMat = this.asphaltMat;
    const offset = k => ({ polygonOffset: true, polygonOffsetFactor: -k, polygonOffsetUnits: -k });
    const runoffMat = scannedMaterial('asphalt_track', { tint: 0xf0ece4, brightness: 1.7, macro: 0.4, macroScale: 0.05, normalScale: 0.9, params: offset(1) });
    // run-off areas: worn blue and red stripes painted along the track, and the marks of those who missed the corner
    const paintedMat = scannedMaterial('asphalt_track', { tint: 0xf0ece4, brightness: 1.7, macro: 0.4, macroScale: 0.05, normalScale: 0.9, params: offset(1), extra: {
      id: 'runoff', uniforms: { uWear: { value: wear } },
      vertexPars: 'varying vec2 vSD;\n', vertex: 'vSD = uv * 3.5;',
      fragmentPars: 'uniform sampler2D uWear; varying vec2 vSD;\n',
      fragment: `
        float e = abs(vSD.x) - ${(this.half + 2.2).toFixed(2)}, aw = fwidth(e) * 0.7 + 0.01;
        float p = mod(e - 1.5, 3.0), band = smoothstep(-aw, aw, p) * smoothstep(1.25 + aw, 1.25 - aw, p);
        band = mix(band, 0.417, smoothstep(0.6, 1.6, aw)) * smoothstep(1.4, 1.6, e);
        float worn = smoothstep(0.015, 0.06, lum) * 0.35 + 0.5;
        vec3 paint = mix(vec3(0.025, 0.13, 0.5), vec3(0.6, 0.03, 0.035), smoothstep(13.3, 13.6, e));
        texelColor.rgb = mix(texelColor.rgb, paint * (0.55 + lum * 5.0), band * worn);
        float skid = texture2D(uWear, vec2((vSD.x + vSD.y * 0.12) / 9.0, vSD.y / 61.0)).b;
        texelColor.rgb *= 1.0 - 0.75 * min(1.0, skid * 1.3);`,
    } });
    const greenMat = new THREE.MeshStandardMaterial({ color: 0x1f6b3a, roughness: 0.9, ...offset(2) });

    const kerbMat = new THREE.MeshStandardMaterial({ ...kerbTexture(), roughness: 0.62, ...offset(2) });
    kerbMat.map.anisotropy = kerbMat.normalMap.anisotropy = aniso;
    const lineMat = new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    const gravelMat = scannedMaterial('gravel_floor', { tint: 0xfff2dc, recolor: 0.45, brightness: 1.25, macro: 0.25, normalScale: 1.2,
      params: { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 } });

    const half = this.half;
    // road
    group.add(this.ribbon(0, this.n, i => [[-half, 0], [-half * 0.5, 0.012], [0, 0.02], [half * 0.5, 0.012], [half, 0]], roadMat, { uScale: 3.5, vScale: 3.5, receive: true, data: this.roadData() }));
    // white edge lines
    for (const sgn of [-1, 1]) {
      group.add(this.ribbon(0, this.n, () => sgn < 0 ? [[-half, 0.005], [-half + 0.22, 0.008]] : [[half - 0.22, 0.008], [half, 0.005]], lineMat, { vScale: 10 }));
    }
    // paved shoulder (both sides) under kerbs
    for (const side of [0, 1]) {
      const sg = side ? 1 : -1;
      group.add(this.ribbon(0, this.n, () => side ? [[half, 0], [half + 2.2, -0.03]] : [[-half - 2.2, -0.03], [-half, 0]], runoffMat, { uScale: 0.6, vScale: 3.5 }));
      // kerbs
      for (const [a, b] of this.ranges(this.kerb[side])) {
        group.add(this.ribbon(a, b, i => {
          const p = [[half, 0.0], [half + 0.4, 0.045], [half + 1.2, 0.05], [half + 1.6, 0.0]];
          return side ? p : p.map(([d, y]) => [-d, y]).reverse();
        }, kerbMat, { uScale: 1, vScale: 10, receive: true, flipU: !side }));
        // green strip behind the kerb
        group.add(this.ribbon(a, b, () => side ? [[half + 1.58, -0.02], [half + 2.2, -0.028]] : [[-half - 2.2, -0.028], [-half - 1.58, -0.02]], greenMat, { vScale: 3.5 }));
      }
      // gravel & asphalt runoff zones
      for (const type of [SURF.GRAVEL, SURF.ASPHALT]) {
        const mask = Uint8Array.from(this.runoff[side], v => v === type ? 1 : 0);
        for (const [a, b] of this.ranges(mask)) {
          const mat = type === SURF.GRAVEL ? gravelMat : paintedMat;
          group.add(this.ribbon(a, b, i => {
            const w = this.wall[side][i] - 0.6;
            const p = [[half + 2.1, -0.035], [w, -0.05]];
            return side ? p : p.map(([d, y]) => [-d, y]).reverse();
          }, mat, { uScale: type === SURF.GRAVEL ? 2.2 : 3.5, vScale: type === SURF.GRAVEL ? 2.2 : 3.5, worldU: true }));
        }
      }
      void sg;
    }
    // start/finish line + grid boxes
    group.add(this.buildStartLine(lineMat));
    // walls, fences
    group.add(this.buildWalls(quality));
    // terrain
    group.add(this.buildTerrain(quality));
    scene.add(group);
    this.group = group;
    return group;
  }

  // per sample: lateral position of the racing line, amount of rubber, braking, tone of the asphalt
  roadData() {
    const n = this.n, v = this.lineSpeed, clamp = x => Math.min(1, Math.max(0, x));
    const rubber = new Float32Array(n), brake = new Float32Array(n), tone = new Float32Array(n), out = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const acc = (v[this.idx(i + 3)] ** 2 - v[this.idx(i - 3)] ** 2) / (12 * this.ds), lat = v[i] * v[i] * this.lineK[i];
      brake[i] = clamp((-acc - 6) / 18);
      rubber[i] = 0.5 + 0.5 * Math.max(brake[i], clamp(lat / 32), clamp((acc - 4) / 8) * 0.7);
    }
    // sections resurfaced at different times
    const rng = makeRng(5); let left = 0, t = 1;
    for (let i = 0; i < n; i++) { if (left-- <= 0) { left = (140 + rng() * 380) / this.ds; t = 0.8 + rng() * 0.4; } tone[i] = t; }
    const R = this.smooth(rubber, 14), B = this.smooth(brake, 8);
    for (let i = 0; i < n; i++) out.set([this.line[i], R[i], B[i], tone[i]], i * 4);
    return out;
  }

  ranges(mask) {
    const out = []; const n = this.n;
    let start = -1;
    // find a zero to start scanning from so wrapping ranges stay contiguous
    let z0 = 0; while (z0 < n && mask[z0]) z0++;
    if (z0 === n) return [[0, n]];
    for (let c = 1; c <= n; c++) {
      const i = (z0 + c) % n;
      if (mask[i] && start < 0) start = z0 + c;
      if (!mask[i] && start >= 0) { out.push([start, z0 + c]); start = -1; }
    }
    return out;
  }

  // Generic cross-section ribbon from sample a to b (b may exceed n; wraps)
  ribbon(a, b, profile, material, { uScale = 1, vScale = 4, receive = true, worldU = false, flipU = false, data = null } = {}) {
    const step = 1;
    const count = Math.floor((b - a) / step) + 1;
    const closed = b - a >= this.n;
    const prof0 = profile(this.idx(a));
    const cols = prof0.length;
    const pos = new Float32Array(count * cols * 3), uv = new Float32Array(count * cols * 2);
    for (let r = 0; r < count; r++) {
      const ii = this.idx(a + r * step);
      const prof = profile(ii);
      const s = (a + r * step) * this.ds;
      for (let c = 0; c < cols; c++) {
        const [d, y] = prof[c];
        const k = (r * cols + c);
        pos[k * 3] = this.px[ii] + this.nx(ii) * d;
        pos[k * 3 + 1] = this.py[ii] + y;
        pos[k * 3 + 2] = this.pz[ii] + this.nz(ii) * d;
        uv[k * 2] = worldU ? d / uScale : (flipU ? 1 - c / (cols - 1) : c / (cols - 1)) * uScale;
        uv[k * 2 + 1] = s / vScale;
      }
    }
    const idx = [];
    for (let r = 0; r < count - 1; r++) for (let c = 0; c < cols - 1; c++) {
      const i0 = r * cols + c, i1 = i0 + 1, i2 = i0 + cols, i3 = i2 + 1;
      idx.push(i0, i1, i2, i1, i3, i2);
    }
    void closed;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    if (data) { // four values per sample, the same across the road
      const ex = new Float32Array(count * cols * 4);
      for (let r = 0; r < count; r++) for (let c = 0; c < cols; c++) for (let q = 0; q < 4; q++) ex[(r * cols + c) * 4 + q] = data[this.idx(a + r) * 4 + q];
      g.setAttribute('aRoad', new THREE.BufferAttribute(ex, 4));
    }
    g.setIndex(idx);
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, material);
    mesh.receiveShadow = receive;
    return mesh;
  }

  buildStartLine(lineMat) {
    const g = new THREE.Group();
    const geos = [];
    const addQuad = (s, d, len, wid, y = 0.03) => {
      const i = this.idx(Math.round(s / this.ds));
      const p = this.pointAt(s, d);
      const geo = new THREE.PlaneGeometry(wid, len);
      geo.rotateX(-Math.PI / 2);
      geo.rotateY(Math.atan2(this.tx[i], this.tz[i]));
      geo.translate(p.x, p.y + y, p.z);
      geos.push(geo);
    };
    // chequered start line
    const cw = 0.5;
    const checkerMatA = new THREE.MeshStandardMaterial({ color: 0xf0f0f0, roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    const checkerMatB = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    const ga = [], gb = [];
    for (let r = 0; r < 3; r++) for (let c = 0; c < this.width / cw; c++) {
      const i = this.idx(Math.round(this.startS / this.ds));
      const s = this.startS + (r - 1) * cw;
      const d = -this.half + cw / 2 + c * cw;
      const p = this.pointAt(s, d);
      const geo = new THREE.PlaneGeometry(cw, cw); geo.rotateX(-Math.PI / 2); geo.rotateY(Math.atan2(this.tx[i], this.tz[i]));
      geo.translate(p.x, p.y + 0.03, p.z);
      ((r + c) % 2 ? ga : gb).push(geo);
    }
    g.add(new THREE.Mesh(mergeGeos(ga), checkerMatA), new THREE.Mesh(mergeGeos(gb), checkerMatB));
    // grid boxes
    for (let k = 0; k < 20; k++) {
      const s = this.gridS(k), d = this.gridD(k);
      addQuad(s + 0.6, d, 0.12, 2.2);            // front bar
      addQuad(s - 0.4, d - 1.1, 2.0, 0.12);      // side bars
      addQuad(s - 0.4, d + 1.1, 2.0, 0.12);
    }
    // pit exit line etc (decorative)
    g.add(new THREE.Mesh(mergeGeos(geos), lineMat));
    g.traverse(o => { if (o.isMesh) o.receiveShadow = true; });
    return g;
  }
  gridS(k) { return this.startS - 12 - k * 8; }
  gridD(k) { return k % 2 === 0 ? -2.6 : 2.6; }

  buildWalls(quality) {
    const g = new THREE.Group();
    const adv = advertTexture();
    adv.anisotropy = quality.aniso;
    const wallMat = new THREE.MeshStandardMaterial({ map: adv, roughness: 0.7, side: THREE.DoubleSide });
    const capMat = scannedMaterial('concrete_wall_008', { brightness: 0.9, params: { side: THREE.DoubleSide } });
    const fence = fenceTexture();
    fence.repeat.set(1, 1);
    const fenceMat = new THREE.MeshStandardMaterial({ map: fence, alphaTest: 0.5, alphaToCoverage: true, transparent: false, side: THREE.DoubleSide, roughness: 0.5, metalness: 0.6, color: 0xbfc4c8 });
    const n = this.n, P = this.pit;
    // pit wall: its own short ribbon between the track and the pit lane
    const pitRows = [];
    for (let i = 0; i < n; i++) { const r = this.relS(i * this.ds); if (r >= P.wallStart && r <= P.wallEnd) pitRows.push([r, i]); }
    pitRows.sort((a, b) => a[0] - b[0]);
    const specs = [
      { side: 0, rowsI: null, d: i => this.wallVis[0][i], hide: this.wallHide[0] },
      { side: 1, rowsI: null, d: i => this.wallVis[1][i], hide: this.wallHide[1] },
      { side: 1, rowsI: pitRows.map(x => x[1]), d: () => P.wallD + 0.1, hide: null, pit: true },
    ];
    for (const spec of specs) {
      const side = spec.side;
      const sgn = side ? 1 : -1;
      const H = 1.1;
      const rowsI = spec.rowsI;
      const rows = rowsI ? rowsI.length : n + 1;
      const rowIdx = r => rowsI ? rowsI[r] : r % n;
      // barrier face (vertical ribbon) : 2 verts per row
      const pos = new Float32Array(rows * 2 * 3), uv = new Float32Array(rows * 2 * 2);
      const capPos = new Float32Array(rows * 2 * 3);
      const fPos = new Float32Array(rows * 2 * 3), fUv = new Float32Array(rows * 2 * 2);
      let sAcc = 0;
      for (let r = 0; r < rows; r++) {
        const i = rowIdx(r);
        const d = spec.d(i) * sgn;
        const x = this.px[i] + this.nx(i) * d, z = this.pz[i] + this.nz(i) * d, y = this.py[i] - 0.1;
        if (r > 0) {
          const p = rowIdx(r - 1), dp = spec.d(p) * sgn;
          sAcc += Math.hypot(x - (this.px[p] + this.nx(p) * dp), z - (this.pz[p] + this.nz(p) * dp));
        }
        pos.set([x, y, z, x, y + H, z], r * 6);
        const uu = (side ? -sAcc : sAcc) / 40;
        uv.set([uu, 0, uu, 1], r * 4);
        const ox = this.nx(i) * 0.5 * sgn, oz = this.nz(i) * 0.5 * sgn;
        capPos.set([x, y + H, z, x + ox, y + H, z + oz], r * 6);
        fPos.set([x + ox * 0.5, y + H, z + oz * 0.5, x + ox * 0.5, y + H + 3.2, z + oz * 0.5], r * 6);
        fUv.set([sAcc / 1.6, 0, sAcc / 1.6, 2], r * 4);
      }
      const idx = [];
      for (let r = 0; r < rows - 1; r++) {
        if (spec.hide && (spec.hide[rowIdx(r)] || spec.hide[rowIdx(r + 1)])) continue; // gap (pit garages)
        const a = r * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
      const mk = (p, u, mat, shadow) => {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(p, 3));
        if (u) geo.setAttribute('uv', new THREE.BufferAttribute(u, 2));
        geo.setIndex(idx); geo.computeVertexNormals();
        const m = new THREE.Mesh(geo, mat); m.castShadow = shadow; m.receiveShadow = true;
        return m;
      };
      // ads only on the track-facing side of the barrier; the back is plain painted concrete
      const face = mk(pos, uv, wallMat, true);
      {
        const gp = face.geometry.attributes.position, gn = face.geometry.attributes.normal;
        const i0 = rowIdx(0);
        const toTrack = new THREE.Vector3(this.px[i0] - gp.getX(0), 0, this.pz[i0] - gp.getZ(0));
        const front = new THREE.Vector3(gn.getX(0), 0, gn.getZ(0)).dot(toTrack) > 0;
        const m = wallMat.clone();
        m.onBeforeCompile = sh => {
          sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
            if (gl_FrontFacing != ${front ? 'true' : 'false'}) diffuseColor.rgb = vec3(0.32, 0.32, 0.3);`);
        };
        m.customProgramCacheKey = () => 'wall' + front;
        face.material = m;
      }
      g.add(face);
      g.add(mk(capPos, null, capMat, false));
      if (quality.fences) g.add(mk(fPos, fUv, fenceMat, false));
    }
    return g;
  }

  // Ground height used for terrain (not physics) — natural hills far from track
  terrainHeight(x, z, nearest) {
    const { i, dist } = nearest;
    const side = ((x - this.px[i]) * this.nx(i) + (z - this.pz[i]) * this.nz(i)) < 0 ? 0 : 1;
    let wall = (this.wallVis || this.wall)[side][i];
    // flat ground under the pit building (right side of the main straight)
    if (side === 1) { const r = this.relS(i * this.ds); if (r > -360 && r < 0) wall = Math.max(wall, this.half + 48); }
    const trackY = this.py[i] - 0.14;
    if (dist < wall + 2) return trackY;
    const t = Math.min(1, (dist - wall - 2) / 140);
    const s = t * t * (3 - 2 * t);
    const hills = this.hillNoise(x, z);
    return trackY * (1 - s) + hills * s;
  }
  hillNoise(x, z) {
    return 6 + 10 * Math.sin(x * 0.004 + 1.3) * Math.cos(z * 0.005) + 4 * Math.sin(x * 0.013 + z * 0.009);
  }

  buildTerrain(quality) {
    const g = new THREE.Group();
    const minX = -1100, maxX = 1100, minZ = -650, maxZ = 1250;
    const res = quality.terrainRes;
    const nx = Math.round((maxX - minX) / res), nz = Math.round((maxZ - minZ) / res);
    const geo = new THREE.PlaneGeometry(maxX - minX, maxZ - minZ, nx, nz);
    geo.rotateX(-Math.PI / 2);
    geo.translate((minX + maxX) / 2, 0, (minZ + maxZ) / 2);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3), edge = new Float32Array(pos.count);
    const macro = fbm(256, 4, 4, 99);
    const colA = new THREE.Color(0xffffff), colB = new THREE.Color(0xc8d6b4), colC = new THREE.Color(0xf0e2b0);
    const tmp = new THREE.Color();
    for (let v = 0; v < pos.count; v++) {
      const x = pos.getX(v), z = pos.getZ(v);
      const near = this.nearestGlobal(x, z, 9);
      const h = this.terrainHeight(x, z, near);
      pos.setY(v, h);
      const mx = ((x - minX) / (maxX - minX) * 255) | 0, mz = ((z - minZ) / (maxZ - minZ) * 255) | 0;
      const m = macro[(mz & 255) * 256 + (mx & 255)];
      tmp.copy(colA).lerp(colB, m);
      if (near.dist > 60) tmp.lerp(colC, Math.min(0.35, (near.dist - 60) / 600));
      edge[v] = near.dist - this.half; // metres from the edge of the road
      colors.set([tmp.r, tmp.g, tmp.b], v * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('aEdge', new THREE.BufferAttribute(edge, 1));
    geo.computeVertexNormals();
    // world-space UVs
    const uv = geo.attributes.uv;
    for (let v = 0; v < pos.count; v++) uv.setXY(v, pos.getX(v) / 3.2, pos.getZ(v) / 3.2);
    const mat = scannedMaterial('leafy_grass', { tint: 0x6f9a3c, recolor: 0.75, brightness: 1.0, macro: 0.45, macroScale: 0.02, normalScale: 1.0, params: { vertexColors: true }, extra: {
      id: 'grass', uniforms: {}, vertexPars: 'attribute float aEdge; varying float vEdge;\n', vertex: 'vEdge = aEdge;', fragmentPars: 'varying float vEdge;\n',
      // mown in bands along the track, worn to the earth right beside it
      fragment: `
        float aw = fwidth(vEdge) * 0.5 + 0.12, mown = smoothstep(-aw, aw, abs(mod(vEdge, 6.4) - 3.2) - 1.6);
        texelColor.rgb *= 1.0 + (mown - 0.5) * 0.2 * smoothstep(34.0, 22.0, vEdge) * smoothstep(2.0, 0.8, aw);
        float bare = smoothstep(4.6, 2.3, vEdge + (mac - 0.5) * 3.0) * 0.6;
        texelColor.rgb = mix(texelColor.rgb, vec3(0.17, 0.125, 0.075) * (0.6 + lum * 2.5), bare);`,
    } });
    this.grassMat = mat;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    g.add(mesh);
    // far ground ring
    const far = new THREE.Mesh(new THREE.PlaneGeometry(20000, 20000, 1, 1), new THREE.MeshStandardMaterial({ color: 0x55703a, roughness: 1 }));
    far.rotation.x = -Math.PI / 2; far.position.y = -2;
    g.add(far);
    this.terrainMesh = mesh;
    return g;
  }
}

export function mergeGeos(list) {
  // simple merge for non-indexed / indexed geometry with same attributes
  let vcount = 0, icount = 0;
  const attrs = Object.keys(list[0].attributes);
  for (const g of list) { vcount += g.attributes.position.count; icount += g.index ? g.index.count : g.attributes.position.count; }
  const out = new THREE.BufferGeometry();
  for (const a of attrs) {
    const sz = list[0].attributes[a].itemSize;
    const arr = new Float32Array(vcount * sz);
    let o = 0;
    for (const g of list) { arr.set(g.attributes[a].array, o); o += g.attributes[a].array.length; }
    out.setAttribute(a, new THREE.BufferAttribute(arr, sz));
  }
  const idx = new Uint32Array(icount);
  let io = 0, vo = 0;
  for (const g of list) {
    if (g.index) for (let k = 0; k < g.index.count; k++) idx[io++] = g.index.array[k] + vo;
    else for (let k = 0; k < g.attributes.position.count; k++) idx[io++] = k + vo;
    vo += g.attributes.position.count;
  }
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}
