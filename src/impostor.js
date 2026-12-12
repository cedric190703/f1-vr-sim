// Billboard impostors for photo-scanned trees. Each species is pre-rendered from N angles
// (colour + normal atlas, see tools/bake-trees). At runtime every instance is a camera-facing
// quad that picks/cross-fades the two nearest baked views and is lit with the baked normals,
// so it reacts to the real sun, receives and casts shadows.
import * as THREE from 'three';

const VERT_PARS = /* glsl */`
  uniform float uViews;
  varying vec2 vUvA; varying vec2 vUvB; varying float vBlend;
  varying vec3 vRight; varying vec3 vFwd;
`;
const VERT_MAIN = /* glsl */`
  vec3 bbCenter = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vec3 c0 = instanceMatrix[0].xyz;
  float bbScale = length(c0);
  float bbYaw = atan(-c0.z, c0.x);
  vec2 toCam = cameraPosition.xz - bbCenter.xz;
  vec2 dh = length(toCam) > 1e-4 ? normalize(toCam) : vec2(0.0, 1.0);
  float phi = atan(dh.x, dh.y) - bbYaw;
  float f = fract(phi / 6.2831853) * uViews;
  float k0 = floor(f);
  float k1 = mod(k0 + 1.0, uViews);
  vBlend = f - k0;
  vec3 bbRight = vec3(dh.y, 0.0, -dh.x);
  vRight = bbRight; vFwd = vec3(dh.x, 0.0, dh.y);
  vUvA = vec2((k0 + position.x + 0.5) / uViews, position.y);
  vUvB = vec2((k1 + position.x + 0.5) / uViews, position.y);
  float bbH = length(instanceMatrix[1].xyz);
  vec3 bbWorld = bbCenter + bbRight * position.x * bbScale + vec3(0.0, 1.0, 0.0) * position.y * bbH;
  // nudge toward the viewer so the quad does not clip into slopes
  bbWorld += vec3(dh.x, 0.0, dh.y) * 0.25 * bbScale;
`;
const FRAG_PARS = /* glsl */`
  varying vec2 vUvA; varying vec2 vUvB; varying float vBlend;
  varying vec3 vRight; varying vec3 vFwd;
`;
const FRAG_MAP = /* glsl */`
  vec4 cA = texture2D(map, vUvA), cB = texture2D(map, vUvB);
  vec4 texelColor = mix(cA, cB, vBlend);
  texelColor.a = mix(cA.a, cB.a, vBlend);
  diffuseColor *= texelColor;
`;

function patchVertex(src) {
  return src
    .replace('#include <common>', '#include <common>\n' + VERT_PARS)
    .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + VERT_MAIN)
    .replace('#include <project_vertex>', 'vec4 mvPosition = viewMatrix * vec4(bbWorld, 1.0);\ngl_Position = projectionMatrix * mvPosition;')
    .replace('#include <worldpos_vertex>', 'vec4 worldPosition = vec4(bbWorld, 1.0);');
}

export function makeImpostorMaterials(species) {
  const views = { value: species.views };
  const normalAtlas = { value: species.normal };
  const mat = new THREE.MeshStandardMaterial({
    map: species.color, alphaTest: 0.5, roughness: 0.85, metalness: 0, side: THREE.FrontSide,
  });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uViews = views;
    sh.uniforms.uNormalAtlas = normalAtlas;
    sh.vertexShader = patchVertex(sh.vertexShader);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uNormalAtlas;\n' + FRAG_PARS)
      .replace('#include <map_fragment>', FRAG_MAP)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        vec3 nA = texture2D(uNormalAtlas, vUvA).xyz * 2.0 - 1.0;
        vec3 nB = texture2D(uNormalAtlas, vUvB).xyz * 2.0 - 1.0;
        vec3 nb = normalize(mix(nA, nB, vBlend));
        vec3 wn = normalize(vRight * nb.x + vec3(0.0, 1.0, 0.0) * nb.y + vFwd * nb.z);
        normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
        `)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        #if NUM_DIR_LIGHTS > 0
          // foliage translucency + wrap lighting: leaves transmit sunlight, so shaded/back-lit sides are not black
          vec3 Ld = directionalLights[0].direction;
          float backlit = pow(max(dot(normalize(vViewPosition), -Ld), 0.0), 3.0);
          float wrap = clamp((dot(normal, Ld) + 0.6) / 1.6, 0.0, 1.0);
          reflectedLight.directDiffuse += diffuseColor.rgb * directionalLights[0].color * (0.18 * wrap + 0.45 * backlit) * vec3(0.9, 1.0, 0.6);
        #endif
        reflectedLight.indirectDiffuse *= 2.2;
        `);
  };
  mat.color.setRGB(1.25, 1.3, 1.1);
  mat.customProgramCacheKey = () => "impostor";

  const depth = new THREE.MeshDepthMaterial({ map: species.color, alphaTest: 0.5 });
  depth.onBeforeCompile = (sh) => {
    sh.uniforms.uViews = views;
    sh.vertexShader = patchVertex(sh.vertexShader);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + FRAG_PARS)
      .replace('#include <map_fragment>', FRAG_MAP);
  };
  depth.customProgramCacheKey = () => 'impostor-depth';
  return { mat, depth };
}

// quad: x in [-0.5, 0.5], y in [0, 1]
export function impostorGeometry() {
  const g = new THREE.PlaneGeometry(1, 1);
  g.translate(0, 0.5, 0);
  return g;
}
