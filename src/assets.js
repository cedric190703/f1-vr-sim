// Loads the photo-scanned CC0 assets (Poly Haven) and builds PBR materials from them.
import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';

const BASE = (import.meta.env?.BASE_URL ?? "/") + 'assets/';
export const ASSETS = { tex: {}, hdri: null, hdriLow: null, trees: null, sunDir: new THREE.Vector3(0, 1, 0), horizon: new THREE.Color() };

const TEX_SETS = ['asphalt_track', 'leafy_grass', 'gravel_floor', 'concrete_wall_008'];

export async function loadAssets(renderer, quality, onProgress = () => {}) {
  const tl = new THREE.TextureLoader();
  const aniso = Math.min(quality.aniso, renderer.capabilities.getMaxAnisotropy());
  const jobs = [];
  let done = 0, total = 0;
  const track = p => { total++; return p.then(v => { onProgress(++done / total); return v; }); };
  for (const id of TEX_SETS) {
    ASSETS.tex[id] = {};
    for (const m of ['diff', 'nor', 'arm']) {
      jobs.push(track(tl.loadAsync(`${BASE}textures/${id}_${m}.jpg`)).then(t => {
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = aniso;
        if (m === 'diff') t.colorSpace = THREE.SRGBColorSpace;
        ASSETS.tex[id][m] = t;
      }));
    }
  }
  // trees (pre-baked impostor atlases)
  jobs.push(track(fetch(`${BASE}trees/trees.json`).then(r => r.json())).then(async meta => {
    ASSETS.trees = {};
    await Promise.all(Object.keys(meta).map(async id => {
      const [color, normal] = await Promise.all([tl.loadAsync(`${BASE}trees/${id}_color.png`), tl.loadAsync(`${BASE}trees/${id}_normal.png`)]);
      color.colorSpace = THREE.SRGBColorSpace;
      for (const t of [color, normal]) { t.anisotropy = 4; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; }
      ASSETS.trees[id] = { ...meta[id], color, normal };
    }));
  }));
  // sky: low-res HDRI for lighting analysis + environment, high-res for the visible background
  const hl = new HDRLoader().setDataType(THREE.FloatType);
  jobs.push(track(hl.loadAsync(`${BASE}hdri/sky_1k.hdr`)).then(t => { t.mapping = THREE.EquirectangularReflectionMapping; ASSETS.hdriLow = t; analyseSky(t); }));
  const hiRes = quality.skyRes === '4k';
  if (hiRes) jobs.push(track(new HDRLoader().setDataType(THREE.HalfFloatType).loadAsync(`${BASE}hdri/sky_4k.hdr`)).then(t => { t.mapping = THREE.EquirectangularReflectionMapping; ASSETS.hdri = t; }));
  await Promise.all(jobs);
  if (!ASSETS.hdri) ASSETS.hdri = ASSETS.hdriLow;
  return ASSETS;
}

// find the sun (brightest region) and the average horizon colour of the HDRI
function analyseSky(tex) {
  const { data, width: W, height: H } = tex.image;
  let best = -1, bx = 0, by = 0;
  for (let y = 0; y < H / 2; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    const l = data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722;
    if (l > best) { best = l; bx = x; by = y; }
  }
  // three's equirect mapping: u = atan(z, x)/2π + 0.5, v = asin(y)/π + 0.5 ; image row 0 = top (flipY)
  const u = (bx + 0.5) / W, v = 1 - (by + 0.5) / H;
  const phi = (u - 0.5) * Math.PI * 2, lat = (v - 0.5) * Math.PI;
  ASSETS.sunDir.set(Math.cos(phi) * Math.cos(lat), Math.sin(lat), Math.sin(phi) * Math.cos(lat)).normalize();
  // horizon colour: rows slightly above the horizon
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = Math.floor(H * 0.47); y < Math.floor(H * 0.49); y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4; r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
  }
  ASSETS.horizon.setRGB(r / n, g / n, b / n);
  ASSETS.sunPeak = best;
}

// ---- PBR material from a scanned set, with anti-tiling macro variation ----
// opts: tint (Color), recolor (0..1 amount of luminance re-tint toward `tint`), macro (strength), macroScale,
//       normalScale, roughness multiplier, extra MeshStandardMaterial params
export function scannedMaterial(id, opts = {}) {
  const t = ASSETS.tex[id];
  const mat = new THREE.MeshStandardMaterial({
    map: t.diff, normalMap: t.nor, roughnessMap: t.arm, aoMap: t.arm, aoMapIntensity: opts.ao ?? 0.8,
    roughness: opts.roughness ?? 1, metalness: 0,
    normalScale: new THREE.Vector2(opts.normalScale ?? 1, opts.normalScale ?? 1),
    ...(opts.params || {}),
  });
  const tint = new THREE.Color(opts.tint ?? 0xffffff);
  const uniforms = {
    uTint: { value: tint }, uRecolor: { value: opts.recolor ?? 0 },
    uMacro: { value: opts.macro ?? 0.35 }, uMacroScale: { value: opts.macroScale ?? 0.045 },
    uBright: { value: opts.brightness ?? 1 },
  };
  mat.userData.uniforms = uniforms;
  const worldUV = opts.worldUV || 0;
  // extra: { id, uniforms, vertexPars, vertex, fragmentPars, fragment } painted over the scanned colour (texelColor);
  // the fragment code can also set `matte` (0 = as scanned, 1 = fully rough)
  const extra = opts.extra;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms, extra?.uniforms);
    if (extra) {
      sh.vertexShader = extra.vertexPars + sh.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\n' + extra.vertex);
    }
    if (worldUV) {
      // box-projected world-space UVs: any geometry gets correctly scaled texture without unwrapping
      sh.vertexShader = sh.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>
        {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          #ifdef USE_INSTANCING
            wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
          #endif
          vec3 wn = normalize(mat3(modelMatrix) * normal);
          vec2 wuv;
          if (abs(wn.y) > 0.7) wuv = wp.xz;
          else { vec2 t = normalize(vec2(-wn.z, wn.x)); wuv = vec2(dot(wp.xz, t), wp.y); }
          wuv /= ${worldUV.toFixed(3)};
          vMapUv = wuv; vNormalMapUv = wuv; vRoughnessMapUv = wuv; vAoMapUv = wuv;
        }`);
    }
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform vec3 uTint; uniform float uRecolor, uMacro, uMacroScale, uBright;`)
      .replace('#include <map_fragment>', `
        vec4 texelColor = texture2D(map, vMapUv);
        // second sample at a rotated, different scale breaks visible repetition
        vec2 ruv = mat2(0.8, -0.6, 0.6, 0.8) * vMapUv * 0.37 + vec2(0.31, 0.77);
        vec4 tc2 = texture2D(map, ruv);
        texelColor.rgb = mix(texelColor.rgb, tc2.rgb, 0.3);
        // low-frequency macro variation
        float mac = dot(texture2D(map, vMapUv * uMacroScale).rgb, vec3(0.333)) + dot(texture2D(map, ruv * uMacroScale * 0.31).rgb, vec3(0.333));
        texelColor.rgb *= 1.0 + uMacro * (mac * 2.2 - 1.0) ;
        float lum = dot(texelColor.rgb, vec3(0.2126, 0.7152, 0.0722));
        texelColor.rgb = mix(texelColor.rgb * uTint, lum * uTint * 2.0, uRecolor) * uBright;
        float matte = 0.0;
        ${extra ? extra.fragment : ''}
        diffuseColor *= texelColor;`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n  roughnessFactor = mix(roughnessFactor, 1.0, matte);');
    if (extra) sh.fragmentShader = extra.fragmentPars + sh.fragmentShader;
  };
  mat.customProgramCacheKey = () => 'scanned' + worldUV + (extra ? extra.id : '');
  return mat;
}
