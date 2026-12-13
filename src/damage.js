// Visible damage (only when the race is run with damage on): a lost front wing takes the nose with it, a lost
// rear wing goes, bent suspension shows as camber, a puncture drops the corner. The parts are cut out of the
// body in its fragment shader, so the merged car meshes don't need to be split.
import * as THREE from 'three';

const _inv = new THREE.Matrix4();

export class DamageVisual {
  constructor(model) {
    this.model = model;
    this.ready = false;
    // body-space axles (forward = +z)
    const w = model.wheels;
    this.frontZ = (w[0].group.position.z + w[1].group.position.z) / 2;
    this.rearZ = (w[2].group.position.z + w[3].group.position.z) / 2;
    this.wheelY = w.map(x => x.group.position.y);
    this.uniforms = {
      uDmgInv: { value: new THREE.Matrix4() },
      uCutF: { value: 1e5 },   // body z beyond which the nose is gone
      uCutRz: { value: -1e5 }, // rear wing: behind this z...
      uCutRy: { value: 1e5 },  // ...and above this height
    };
  }

  // the first time a wing goes: this car's body gets its own materials with the cut in them
  prepare() {
    if (this.ready) return;
    this.ready = true;
    const m = this.model, skip = new Set();
    m.steeringWheel?.traverse(o => skip.add(o));
    m.wheels.forEach(w => w.group.traverse(o => skip.add(o)));
    (m.mirrors || []).forEach(o => skip.add(o));
    const U = this.uniforms, cache = new Map();
    const patch = mat => {
      if (cache.has(mat)) return cache.get(mat);
      const c = mat.clone();
      c.onBeforeCompile = sh => {
        Object.assign(sh.uniforms, U);
        sh.vertexShader = 'uniform mat4 uDmgInv;\nvarying vec3 vDmg;\n' + sh.vertexShader.replace('#include <project_vertex>',
          '#include <project_vertex>\n  vDmg = (uDmgInv * modelMatrix * vec4(transformed, 1.0)).xyz;');
        sh.fragmentShader = 'uniform float uCutF, uCutRz, uCutRy;\nvarying vec3 vDmg;\n' + sh.fragmentShader.replace(/void main\(\) \{/,
          'void main() {\n  if (vDmg.z > uCutF || (vDmg.z < uCutRz && vDmg.y > uCutRy)) discard;');
      };
      c.customProgramCacheKey = () => 'carDamage';
      cache.set(mat, c);
      return c;
    };
    m.body.traverse(o => {
      if (!o.isMesh || skip.has(o)) return;
      o.material = Array.isArray(o.material) ? o.material.map(patch) : patch(o.material);
    });
  }

  update(D) {
    const U = this.uniforms, m = this.model;
    const lostF = D.fw >= 0.95, lostR = D.rw >= 0.95;
    if ((lostF || lostR) && !this.ready) this.prepare();
    if (this.ready) {
      m.body.updateWorldMatrix(true, false);
      U.uDmgInv.value.copy(_inv.copy(m.body.matrixWorld).invert());
      U.uCutF.value = lostF ? this.frontZ + 0.42 : 1e5;
      U.uCutRz.value = lostR ? this.rearZ - 0.2 : -1e5;
      U.uCutRy.value = lostR ? 0.56 : 1e5;
    }
    // bent suspension: camber; puncture: the corner sits on the rim
    m.wheels.forEach((w, i) => {
      const side = i % 2 === 0 ? 1 : -1;
      w.group.rotation.z = side * 0.22 * D.susp[i];
      w.group.position.y = this.wheelY[i] - (D.punct[i] ? 0.05 : 0);
    });
  }
}

// top view of the car, nose up, coloured by damage: green → yellow → red, lost parts dark
const col = v => v >= 0.95 ? '#5a0d0d' : v > 0.6 ? '#ff2d2d' : v > 0.3 ? '#ff9a1a' : v > 0.04 ? '#ffd21a' : '#2fd35a';
export function drawDamage(ctx, D, cx, cy, s) {
  const r = (x, y, w, h, v) => { ctx.fillStyle = col(v); ctx.fillRect(cx + x * s, cy + y * s, w * s, h * s); };
  ctx.fillStyle = 'rgba(255,255,255,0.18)'; ctx.fillRect(cx - 0.22 * s, cy - 1.45 * s, 0.44 * s, 2.9 * s); // chassis
  r(-0.95, -1.75, 1.9, 0.24, D.fw);               // front wing
  r(-0.62, 1.45, 1.24, 0.26, D.rw);               // rear wing
  r(-0.2, 0.25, 0.4, 0.6, D.engine);              // power unit
  const wx = [-0.95, 0.65, -0.95, 0.65], wy = [-1.15, -1.15, 0.55, 0.55];
  const blink = (performance.now() / 300 | 0) % 2;
  for (let i = 0; i < 4; i++) r(wx[i], wy[i], 0.3, 0.6, D.punct[i] ? (blink ? 1 : 0.7) : D.susp[i]);
}

// worst damage as a 0..1 figure (to hide the indicator when the car is clean)
export const damageLevel = D => D ? Math.max(D.fw, D.rw, D.engine, ...D.susp, D.punct.some(Boolean) ? 1 : 0) : 0;
