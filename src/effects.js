// Particle effects: tyre smoke and floor sparks.
import * as THREE from 'three';

export class Effects {
  constructor(scene) {
    // ---- smoke (points with per-particle size/alpha) ----
    this.maxSmoke = 600;
    const sg = new THREE.BufferGeometry();
    this.sPos = new Float32Array(this.maxSmoke * 3);
    this.sAttr = new Float32Array(this.maxSmoke * 2); // size, alpha
    sg.setAttribute('position', new THREE.BufferAttribute(this.sPos, 3).setUsage(THREE.DynamicDrawUsage));
    sg.setAttribute('sa', new THREE.BufferAttribute(this.sAttr, 2).setUsage(THREE.DynamicDrawUsage));
    this.smoke = Array.from({ length: this.maxSmoke }, () => ({ life: 0, max: 1, vx: 0, vy: 0, vz: 0, size: 1 }));
    const smat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uScale: { value: 600 }, uColor: { value: new THREE.Color(0xdcdcdc) } },
      vertexShader: `attribute vec2 sa; varying float vA; uniform float uScale;
        void main(){ vA = sa.y; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_PointSize = sa.x * uScale / -mv.z; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying float vA; uniform vec3 uColor;
        void main(){ vec2 c = gl_PointCoord - 0.5; float d = length(c); if (d > 0.5) discard; float a = smoothstep(0.5, 0.0, d) * vA; gl_FragColor = vec4(uColor, a); }`,
    });
    this.smokePoints = new THREE.Points(sg, smat);
    this.smokePoints.frustumCulled = false;
    scene.add(this.smokePoints);
    this.smokeIdx = 0;

    // ---- sparks (line streaks, additive) ----
    this.maxSparks = 400;
    const pg = new THREE.BufferGeometry();
    this.pPos = new Float32Array(this.maxSparks * 6);
    this.pCol = new Float32Array(this.maxSparks * 6);
    pg.setAttribute('position', new THREE.BufferAttribute(this.pPos, 3).setUsage(THREE.DynamicDrawUsage));
    pg.setAttribute('color', new THREE.BufferAttribute(this.pCol, 3).setUsage(THREE.DynamicDrawUsage));
    this.sparks = Array.from({ length: this.maxSparks }, () => ({ life: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 }));
    this.sparkLines = new THREE.LineSegments(pg, new THREE.LineBasicMaterial({ vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false }));
    this.sparkLines.frustumCulled = false;
    scene.add(this.sparkLines);
    this.sparkIdx = 0;
  }

  emitSmoke(x, y, z, vx, vz, intensity) {
    const p = this.smoke[this.smokeIdx]; this.smokeIdx = (this.smokeIdx + 1) % this.maxSmoke;
    p.life = p.max = 1.2 + Math.random() * 1.6;
    p.x = x + (Math.random() - 0.5) * 0.3; p.y = y + 0.15; p.z = z + (Math.random() - 0.5) * 0.3;
    p.vx = vx * 0.25 + (Math.random() - 0.5) * 1.5; p.vy = 0.6 + Math.random() * 0.8; p.vz = vz * 0.25 + (Math.random() - 0.5) * 1.5;
    p.size = 0.6 + Math.random() * 0.5; p.a = Math.min(0.5, intensity * 0.45);
  }

  emitSparks(x, y, z, vx, vz, n) {
    for (let k = 0; k < n; k++) {
      const p = this.sparks[this.sparkIdx]; this.sparkIdx = (this.sparkIdx + 1) % this.maxSparks;
      p.life = 0.25 + Math.random() * 0.35;
      p.x = x + (Math.random() - 0.5) * 0.6; p.y = y + 0.03; p.z = z + (Math.random() - 0.5) * 0.3;
      const sp = 0.55 + Math.random() * 0.3;
      p.vx = vx * sp + (Math.random() - 0.5) * 5; p.vy = 0.5 + Math.random() * 2.5; p.vz = vz * sp + (Math.random() - 0.5) * 5;
    }
  }

  // emit effects for one car
  carEffects(phys, dt, camPos) {
    const dx = phys.x - camPos.x, dz = phys.z - camPos.z;
    if (dx * dx + dz * dz > 250 * 250) return;
    const sh = Math.sin(phys.heading), ch = Math.cos(phys.heading);
    const vx = phys.vx, vz = phys.vz;
    // smoke from sliding wheels
    const wp = [[0.8, 1.98], [-0.8, 1.98], [0.78, -1.62], [-0.78, -1.62]];
    for (let i = 0; i < 4; i++) {
      const w = phys.wheels[i];
      const onTarmac = w.surface !== 2 && w.surface !== 3;
      const s = w.slide;
      if (s > 0.35 && Math.random() < dt * 60 * s) {
        const [lx, lz] = wp[i];
        const wx = phys.x + lx * ch + lz * sh, wz = phys.z - lx * sh + lz * ch;
        if (onTarmac) this.emitSmoke(wx, phys.y, wz, vx, vz, s);
        else { // dust
          this.smokePoints.material.uniforms.uColor.value.setHex(0xdcdcdc);
          this.emitSmoke(wx, phys.y, wz, vx * 0.5, vz * 0.5, s * 0.8);
        }
      }
    }
    // titanium skid-block sparks at high speed over bumps / kerbs / compressions
    const u = phys.u;
    if (u > 60) {
      const chance = (u - 60) / 40 * (phys.onKerb ? 4 : 0.35) + (phys.ax < -25 ? 1.5 : 0);
      if (Math.random() < chance * dt * 6) {
        const lz = -1.2 - Math.random() * 0.8;
        this.emitSparks(phys.x + lz * sh, phys.y, phys.z + lz * ch, vx, vz, 6 + (Math.random() * 10 | 0));
      }
    }
  }

  update(dt) {
    // smoke
    for (let i = 0; i < this.maxSmoke; i++) {
      const p = this.smoke[i];
      if (p.life > 0) {
        p.life -= dt;
        p.vx *= 1 - dt * 1.5; p.vz *= 1 - dt * 1.5; p.vy *= 1 - dt * 0.5;
        p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
        const t = 1 - p.life / p.max;
        this.sPos[i * 3] = p.x; this.sPos[i * 3 + 1] = p.y; this.sPos[i * 3 + 2] = p.z;
        this.sAttr[i * 2] = p.size * (1 + t * 5);
        this.sAttr[i * 2 + 1] = p.a * (1 - t) * Math.min(1, t * 8);
      } else this.sAttr[i * 2 + 1] = 0;
    }
    this.smokePoints.geometry.attributes.position.needsUpdate = true;
    this.smokePoints.geometry.attributes.sa.needsUpdate = true;
    // sparks
    for (let i = 0; i < this.maxSparks; i++) {
      const p = this.sparks[i], o = i * 6;
      if (p.life > 0) {
        p.life -= dt;
        p.vy -= 9.81 * dt;
        p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
        const k = 0.018;
        this.pPos[o] = p.x; this.pPos[o + 1] = p.y; this.pPos[o + 2] = p.z;
        this.pPos[o + 3] = p.x - p.vx * k; this.pPos[o + 4] = p.y - p.vy * k; this.pPos[o + 5] = p.z - p.vz * k;
        const b = Math.min(1, p.life * 4);
        this.pCol[o] = 40 * b; this.pCol[o + 1] = 18 * b; this.pCol[o + 2] = 4 * b;
        this.pCol[o + 3] = 6 * b; this.pCol[o + 4] = 1.5 * b; this.pCol[o + 5] = 0.2 * b;
      } else {
        for (let k = 0; k < 6; k++) this.pCol[o + k] = 0;
        this.pPos[o + 3] = this.pPos[o]; this.pPos[o + 4] = this.pPos[o + 1]; this.pPos[o + 5] = this.pPos[o + 2];
      }
    }
    this.sparkLines.geometry.attributes.position.needsUpdate = true;
    this.sparkLines.geometry.attributes.color.needsUpdate = true;
  }
}
