import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';

// GTAO renders a normal/depth pre-pass with an override material: hide what would be wrong there
// (alpha-cut fences, billboard trees, transparent effects, the sky dome).
class SimAOPass extends GTAOPass {
  _overrideVisibility() {
    const cache = this._visibilityCache;
    this.scene.traverse(o => {
      if (!o.visible) return;
      const m = o.material;
      if (o.isPoints || o.isLine || o.isLine2 || o.userData.noAO || (m && (m.transparent || m.alphaTest > 0))) { o.visible = false; cache.push(o); }
    });
  }
}
import { loadAssets, ASSETS } from './assets.js';
import { loadRealCars } from './realcar.js';
import { loadProps, buildProps } from './props.js';
import { Track } from './track.js';
import { buildScenery } from './scenery.js';
import { Race, needsRepair } from './race.js';
import { DamageVisual } from './damage.js';
import { CrowdLife } from './crowd.js';
import { buildPitLane } from './pitlane.js';
import { HUD, fmtTime } from './hud.js';
import { Input } from './input.js';
import { VRUI } from './vrui.js';
import { DriverHands } from './hands.js';
import { AudioEngine } from './audio.js';
import { Effects } from './effects.js';
import { openPadSetup } from './padsetup.js';
import { TEAMS, EYE } from './car.js';
const DEFAULT_EYE = EYE.clone();

// ---------------- settings ----------------
const DPR = window.devicePixelRatio || 1;
const QUALITY = {
  low: { mirrors: false, pixelRatio: 1, shadow: 1024, shadowRange: 50, texSize: 512, aniso: 4, terrainRes: 10, trees: 700, treeShadows: false, fences: false, bloom: false, msaa: 0, skyRes: '1k', crowd: 0.45, crowdDetail: 0, cornerStands: 5 },
  medium: { pixelRatio: Math.min(DPR, 1.25), shadow: 2048, shadowRange: 60, texSize: 1024, aniso: 8, terrainRes: 7, trees: 1600, treeShadows: false, fences: true, bloom: true, msaa: 4, skyRes: '4k', crowd: 0.7, crowdDetail: 45, cornerStands: 9 },
  high: { pixelRatio: Math.min(DPR, 1.5), shadow: 4096, shadowRange: 75, texSize: 1024, aniso: 16, terrainRes: 5, trees: 2600, treeShadows: true, fences: true, bloom: true, msaa: 4, skyRes: '4k', crowd: 0.86, crowdDetail: 62, cornerStands: 14 },
  ultra: { pixelRatio: Math.min(DPR, 2), shadow: 4096, shadowRange: 90, texSize: 2048, aniso: 16, terrainRes: 4, trees: 4200, treeShadows: true, fences: true, bloom: true, msaa: 8, skyRes: '4k', crowd: 0.93, crowdDetail: 95, cornerStands: 18, ao: true },
};
const store = {
  get(k, d) { try { const v = localStorage.getItem('apexgp.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('apexgp.' + k, JSON.stringify(v)); } catch { /* ignore */ } },
};
const settings = Object.assign({
  mode: 'race', laps: 3, opponents: 9, aiSkill: 0.945, grid: 'back', assists: ['abs', 'tc', 'auto', 'steer'], quality: 'high', team: 0, vrSteer: 'stick', drive: 'manual', damage: 'off',
}, store.get('settings', {}));
if (!(settings.team >= 0 && settings.team < TEAMS.length)) settings.team = 0;
const params = new URLSearchParams(location.search);
if (params.get('q') && QUALITY[params.get('q')]) settings.quality = params.get('q');
const builtQuality = settings.quality;
const Q = { ...QUALITY[builtQuality] };
if (params.has('nobloom')) Q.bloom = false;

// ---------------- renderer ----------------
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Q.pixelRatio);
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = params.get('tm') === 'aces' ? THREE.ACESFilmicToneMapping : params.get('tm') === 'neutral' ? THREE.NeutralToneMapping : params.get('tm') === 'agx' ? THREE.AgXToneMapping : THREE.NeutralToneMapping;
renderer.toneMappingExposure = +(params.get('exp') || 0.62);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local');
renderer.xr.setFoveation(1); // Quest fixed foveation: full-res centre, cheaper edges

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0xbcccdc, 0.00017);

// ---------------- sky (photographed HDRI), sun, environment ----------------
{
  const bar = document.getElementById('loadBar');
  await loadAssets(renderer, Q, f => { if (bar) bar.style.width = (f * 60).toFixed(0) + '%'; });
  document.getElementById('loadText').textContent = 'LOADING 2026 CARS…';
  await loadRealCars(TEAMS.map(t => t.model), f => { if (bar) bar.style.width = (60 + f * 30).toFixed(0) + '%'; });
  document.getElementById('loadText').textContent = 'LOADING CIRCUIT…';
  await loadProps(f => { if (bar) bar.style.width = (90 + f * 10).toFixed(0) + '%'; });
  document.getElementById('loadText').textContent = 'BUILDING CIRCUIT…';
}
const sunDir = ASSETS.sunDir.clone();
scene.background = ASSETS.hdri;
scene.backgroundIntensity = 1.0;
{
  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromEquirectangular(ASSETS.hdriLow);
  scene.environment = rt.texture;
  scene.environmentIntensity = 1.0;
  pmrem.dispose();
}
scene.fog.color.copy(ASSETS.horizon).multiplyScalar(0.92);
const sun = new THREE.DirectionalLight(0xfff4e6, 3.2);
sun.castShadow = true;
sun.shadow.mapSize.set(Q.shadow, Q.shadow);
const sr = Q.shadowRange;
Object.assign(sun.shadow.camera, { left: -sr, right: sr, top: sr, bottom: -sr, near: 1, far: 600 });
sun.shadow.bias = -0.0003;
sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);

// ---------------- world ----------------
const track = new Track();
track.build(scene, Q);
const scenery = buildScenery(scene, track, Q);
buildPitLane(scene, track);
const props = buildProps(scene, track, Q, scenery.group);
const effects = new Effects(scene);
const crowdLife = new CrowdLife(props.crowd);

// ---------------- camera & post ----------------
const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.08, 12000);
camera.rotation.order = 'YXZ';
scene.add(camera);
const xrRig = new THREE.Group();
xrRig.position.copy(EYE); xrRig.rotation.y = Math.PI;

let composer = null, bloom = null;
function setupComposer() {
  const rt = new THREE.WebGLRenderTarget(innerWidth * Q.pixelRatio, innerHeight * Q.pixelRatio, { type: THREE.HalfFloatType, samples: Q.msaa });
  composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));
  if (Q.ao && !params.has('noao')) {
    const ao = new SimAOPass(scene, camera, innerWidth * Q.pixelRatio * 0.5, innerHeight * Q.pixelRatio * 0.5);
    const ss = ao.setSize.bind(ao); ao.setSize = (w, h) => ss(w * 0.5, h * 0.5); // AO at half resolution
    ao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.5, thickness: 1.5, scale: 1.0, samples: 12 });
    ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
    ao.blendIntensity = 0.85;
    composer.addPass(ao);
  }
  if (Q.bloom) { bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.35, 0.35, 18.0); composer.addPass(bloom); }
  composer.addPass(new OutputPass());
}
setupComposer();
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  composer.setSize(innerWidth, innerHeight);
});

// ---------------- rear-view mirrors (render-to-texture) ----------------
const MIRROR = { enabled: Q.mirrors !== false, w: 512, h: 160 };
const mirrorRT = new THREE.WebGLRenderTarget(MIRROR.w, MIRROR.h, { samples: 2 });
mirrorRT.texture.colorSpace = THREE.SRGBColorSpace;
const mirrorCams = [-0.12, 0.12].map(yaw => { const c = new THREE.PerspectiveCamera(20, (MIRROR.w / 2) / MIRROR.h, 0.3, 1500); c.rotation.set(0.0, yaw, 0); return c; });
const mirrorMat = new THREE.MeshBasicMaterial({ map: mirrorRT.texture });
function setupMirrors(model) {
  EYE.copy(model.eye || DEFAULT_EYE);
  if (model.mirrorsReady) {
    model.mirrors.forEach(g => { g.material = mirrorMat; });
    model.mirrorCamPos.forEach((p, k) => mirrorCams[k].position.copy(p).add(new THREE.Vector3(0, 0.02, 0)));
    mirrorCams.forEach(c => model.body.add(c));
    return;
  }
  // left glass shows left half of the target (flipped), right glass the right half
  model.mirrors.forEach((g, k) => {
    g.geometry = g.geometry.clone();
    const uv = g.geometry.attributes.uv;
    for (let i = 0; i < uv.count; i++) { const u = uv.getX(i); uv.setX(i, k * 0.5 + (1 - u) * 0.5); }
    uv.needsUpdate = true;
    g.material = mirrorMat;
  });
  mirrorCams[0].position.set(0.5, 0.76, 0.3); mirrorCams[1].position.set(-0.5, 0.76, 0.3);
  mirrorCams.forEach(c => model.body.add(c));
}
let mirrorFrame = 0;
function renderMirrors() {
  if (!MIRROR.enabled || (mirrorFrame++ % (renderer.xr.isPresenting ? 3 : 2))) return;
  const xrOn = renderer.xr.enabled;
  renderer.xr.enabled = false;
  const shadowAuto = renderer.shadowMap.autoUpdate;
  renderer.shadowMap.autoUpdate = false;
  const prevRT = renderer.getRenderTarget();
  mirrorRT.scissorTest = true;
  for (let k = 0; k < 2; k++) {
    // k=0 -> left camera (car's left, +x) into the left half
    mirrorRT.viewport.set(k * MIRROR.w / 2, 0, MIRROR.w / 2, MIRROR.h);
    mirrorRT.scissor.set(k * MIRROR.w / 2, 0, MIRROR.w / 2, MIRROR.h);
    renderer.setRenderTarget(mirrorRT);
    renderer.render(scene, mirrorCams[k]);
  }
  renderer.setRenderTarget(prevRT);
  renderer.shadowMap.autoUpdate = shadowAuto;
  renderer.xr.enabled = xrOn;
}

// ---------------- systems ----------------
const input = new Input();
const audio = new AudioEngine();
const hud = new HUD(track);
input.settings.vrSteer = settings.vrSteer;
input.profiles = store.get('pads', {});
input.onProfiles = p => store.set('pads', p);
// in-headset menus, heads-up strip and laser pointers (the DOM overlays are not drawn inside VR)
const vrui = new VRUI(renderer, xrRig, {
  settings, quality: builtQuality,
  setSetting(k, v) {
    settings[k] = v;
    if (k === 'vrSteer') input.settings.vrSteer = v;
    if (k === 'drive') setDriveMode(v);
    saveSettings(); syncMenuUI();
    if (k === 'opponents' || k === 'grid' || k === 'team') newRace(true);
  },
  start() {
    // a graphics change needs a reload, which leaves VR: come back to the menu and press Enter VR again
    if (settings.quality !== builtQuality) { saveSettings(); location.reload(); return; }
    audio.start(); startRace();
  },
  resume: () => setPaused(false),
  restart: () => { setPaused(false); startRace(); },
  toMenu: () => { if (audio.ctx) audio.ctx.resume(); toMenu(); },
  exitVR: () => renderer.xr.getSession()?.end(),
  recenter: () => recenterVR(),
});
hud.onMessage = (text, dur, cls) => vrui.message(text, dur, cls);
// gloved hands: on the steering wheel while driving (VR and cockpit view), on the controllers in the VR menus
const hands = new DriverHands(renderer, xrRig);
let race = null;
let mode = 'menu'; // menu | race | paused | results
let camMode = store.get('camMode', 0);
const CAM_MODES = ['cockpit', 'tcam', 'nose', 'chase', 'chasefar', 'tv'];
const CAM_LABELS = { cockpit: 'COCKPIT', tcam: 'T-CAM', nose: 'NOSE CAM', chase: 'CHASE CAM', chasefar: 'FAR CHASE', tv: 'TV CAMERA' };
if (!(camMode >= 0 && camMode < CAM_MODES.length)) camMode = 0;
let muted = false, hudHidden = false;
let resultsTimer = 0;

// TV camera spots
const tvSpots = [];
for (let s = 0; s < track.length; s += 170) {
  const i = track.idx(Math.round(s / track.ds));
  const rel = track.relS(s), pits = rel > track.pit.entry - 20 && rel < track.pit.exit + 110;
  const side = pits || track.k[i] > 0 ? 0 : 1; // outside of corners, opposite the pits on the main straight
  // on a platform right behind the barrier, looking over the catch fence (4.3 m high), never through it
  const d = (track.wallVis[side][i] + 1.1) * (side ? 1 : -1);
  const p = track.pointAt(s, d); p.y += 5.6 + (tvSpots.length % 3) * 0.7;
  tvSpots.push({ s, p });
}

// ---------------- race setup ----------------
function raceOptions(menuPreview = false) {
  const opp = settings.opponents;
  const total = opp + 1;
  const gridPos = settings.grid === 'pole' ? 0 : settings.grid === 'mid' ? Math.floor(total / 2) : total - 1;
  return {
    mode: menuPreview ? 'race' : settings.mode,
    laps: settings.laps, opponents: opp, practiceAI: 3, aiSkill: settings.aiSkill, gridPos, drive: settings.drive, damage: settings.damage,
    playerTeam: settings.team,
    abs: settings.assists.includes('abs'), tc: settings.assists.includes('tc'), autoGear: settings.assists.includes('auto'), steerAssist: settings.assists.includes('steer'),
  };
}
function newRace(preview = false) {
  if (race) race.dispose();
  race = new Race(scene, track, raceOptions(preview));
  race.preview = preview;
  effects.clearDebris();
  setupMirrors(race.player.model);
  attachCamera();
}

function setCamMode(i) {
  camMode = i; store.set('camMode', camMode); attachCamera(); chaseInit = false;
  hud.message(CAM_LABELS[CAM_MODES[camMode]], 0.8);
}
addEventListener('keydown', e => {
  const n = /^Digit([1-9])$/.exec(e.code);
  if (n && mode === 'race' && +n[1] <= CAM_MODES.length) setCamMode(+n[1] - 1);
});

function attachCamera() {
  const m = race.player.model;
  if (camera.parent) camera.parent.remove(camera);
  if (xrRig.parent) xrRig.parent.remove(xrRig);
  m.body.add(xrRig);
  vrui.attach(m.body, EYE);
  const cm = CAM_MODES[camMode];
  if (renderer.xr.isPresenting) { xrRig.add(camera); camera.position.set(0, 0, 0); camera.rotation.set(0, 0, 0); m.driver.visible = false; return; }
  if (mode === 'menu') { scene.add(camera); m.driver.visible = true; return; }
  if (cm === 'cockpit' || cm === 'tcam' || cm === 'nose') { m.body.add(camera); }
  else scene.add(camera);
  m.driver.visible = cm !== 'cockpit';
  camera.near = cm === 'cockpit' ? 0.04 : cm === 'nose' || cm === 'tcam' ? 0.06 : 0.1;
  camera.updateProjectionMatrix();
}

// ---------------- camera update ----------------
const head = new THREE.Vector3();
const tmpV = new THREE.Vector3(), tmpV2 = new THREE.Vector3();
const chasePos = new THREE.Vector3();
let chaseInit = false, chaseYaw = 0, chaseY = 0;
const CAM_FALLBACK = { tcam: new THREE.Vector3(0, 1.1, -0.38), nose: new THREE.Vector3(0, 0.55, 2.3) };
let menuOrbit = 0;
function updateCamera(dt, lookBack) {
  const pc = race.player, p = pc.phys;
  if (renderer.xr.isPresenting) return;
  if (window.__f1?.freeCam) { // debug: window.__f1.freeCam = { p: [x,y,z], t: [x,y,z], fov }
    const fc = window.__f1.freeCam;
    if (camera.parent !== scene) scene.add(camera);
    camera.position.fromArray(fc.p); camera.lookAt(...fc.t); camera.fov = fc.fov || 50; camera.updateProjectionMatrix();
    return;
  }
  const cm = mode === 'menu' ? 'menu' : CAM_MODES[camMode];
  const speed = Math.abs(p.u);
  let fov = 62;
  // outside views cut to a camera on the pit box during the player's stop
  const cine = (cm === 'chase' || cm === 'chasefar' || cm === 'tv') && race.pits.cinematic(pc);
  if (cine) {
    camera.position.copy(cine.pos); camera.lookAt(cine.target);
    if (Math.abs(camera.fov - 42) > 0.05) { camera.fov = 42; camera.updateProjectionMatrix(); }
    chaseInit = false;
    return;
  }
  if (cm === 'cockpit') {
    // head moves with G-forces + high-speed buffeting
    const tx = THREE.MathUtils.clamp(-p.ay * 0.0019, -0.05, 0.05);
    const tz = THREE.MathUtils.clamp(-p.ax * 0.0011, -0.035, 0.05);
    head.x += (tx - head.x) * Math.min(1, dt * 7);
    head.z += (tz - head.z) * Math.min(1, dt * 7);
    const buzz = Math.min(1, speed / 90) * 0.0016 + (p.onKerb ? 0.004 : 0);
    camera.position.set(EYE.x + head.x + (Math.random() - 0.5) * buzz, EYE.y + (Math.random() - 0.5) * buzz, EYE.z + head.z);
    camera.rotation.set(-0.05 + (Math.random() - 0.5) * buzz * 0.4, lookBack ? 0 : Math.PI, -head.x * 0.6);
    fov = 64 + Math.min(6, speed * 0.06);
  } else if (cm === 'tcam' || cm === 'nose') {
    // fixed onboard cameras on the real car: above the roll hoop / on the nose
    const anchors = pc.model.cams || CAM_FALLBACK;
    const buzz = Math.min(1, speed / 90) * (cm === 'nose' ? 0.0022 : 0.0012) + (p.onKerb ? 0.005 : 0);
    camera.position.copy(anchors[cm]);
    camera.position.x += (Math.random() - 0.5) * buzz; camera.position.y += (Math.random() - 0.5) * buzz;
    camera.rotation.set(cm === 'tcam' ? -0.085 : -0.075, lookBack ? 0 : Math.PI, 0);
    fov = (cm === 'tcam' ? 68 : 72) + Math.min(6, speed * 0.06);
  } else if (cm === 'chase' || cm === 'chasefar') {
    // game-style chase cam: rigid distance, yaw follows the car with a little lag
    const far = cm === 'chasefar';
    const dist = far ? 8.6 : 5.6, h = far ? 2.7 : 1.65;
    let target = p.heading + (lookBack ? Math.PI : 0);
    if (!chaseInit) { chaseYaw = target; chaseY = p.y; chaseInit = true; }
    let dy = target - chaseYaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    chaseYaw += dy * (1 - Math.exp(-dt * (far ? 5 : 6.5)));
    chaseY += (p.y - chaseY) * (1 - Math.exp(-dt * 8));
    const sh = Math.sin(chaseYaw), ch = Math.cos(chaseYaw);
    camera.position.set(p.x - sh * dist, chaseY + h, p.z - ch * dist);
    const hs = Math.sin(target), hc = Math.cos(target);
    camera.lookAt(p.x + hs * (far ? 6 : 4.5), chaseY + (far ? 0.9 : 0.85), p.z + hc * (far ? 6 : 4.5));
    fov = (far ? 58 : 62) + Math.min(8, speed * 0.08);
  } else if (cm === 'tv') {
    let best = null, bd = Infinity;
    for (const sp of tvSpots) {
      let ds = sp.s - p.q.s; if (ds < -track.length / 2) ds += track.length; if (ds > track.length / 2) ds -= track.length;
      if (ds < -60 || ds > 140) continue;
      const d = Math.abs(ds - 30);
      if (d < bd) { bd = d; best = sp; }
    }
    if (best) camera.position.copy(best.p);
    tmpV.set(p.x, p.y + 0.6, p.z);
    camera.lookAt(tmpV);
    const dist = camera.position.distanceTo(tmpV);
    fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(2 * Math.atan(5 / dist)), 8, 60);
  } else if (cm === 'menu') {
    // slow cinematic sweep around the player's car on the grid (stays inside the circuit)
    menuOrbit += dt * 0.12;
    const c = race.player.phys;
    const a = Math.PI * 0.15 + Math.sin(menuOrbit) * Math.PI * 0.42;
    const r = 6.2 + Math.sin(menuOrbit * 0.6) * 1.2;
    const sh = Math.sin(c.heading), ch = Math.cos(c.heading);
    const lx = Math.sin(a) * r, lz = Math.cos(a) * r; // car-local offset (x left, z forward)
    camera.position.set(c.x + lx * ch + lz * sh, c.y + 1.1 + Math.sin(menuOrbit * 0.8) * 0.4, c.z - lx * sh + lz * ch);
    camera.lookAt(c.x + sh * 0.3, c.y + 0.45, c.z + ch * 0.3);
    fov = 40;
  }
  if (Math.abs(camera.fov - fov) > 0.05) { camera.fov += (fov - camera.fov) * Math.min(1, dt * 4); camera.updateProjectionMatrix(); }
}

// shadow camera follows the player (texel snapped)
function updateSun() {
  const p = race ? race.player.phys : { x: 0, y: 0, z: 0 };
  const texel = (2 * Q.shadowRange) / Q.shadow;
  const fx = Math.sin(p.heading || 0) * Q.shadowRange * 0.5, fz = Math.cos(p.heading || 0) * Q.shadowRange * 0.5;
  const cx = Math.round((p.x + fx) / texel) * texel, cz = Math.round((p.z + fz) / texel) * texel;
  sun.target.position.set(cx, p.y, cz);
  sun.position.set(cx + sunDir.x * 300, p.y + sunDir.y * 300, cz + sunDir.z * 300);
}

// ---------------- VR ----------------
const vrBtn = document.getElementById('vrBtn');
let xrSupported = false;
if (navigator.xr) navigator.xr.isSessionSupported('immersive-vr').then(ok => { xrSupported = ok; if (!ok) { vrBtn.textContent = 'VR not available'; vrBtn.classList.add('unsupported'); } }).catch(() => {});
else { vrBtn.textContent = location.protocol !== 'https:' && location.hostname !== 'localhost' ? 'VR needs HTTPS' : 'VR not available'; vrBtn.classList.add('unsupported'); }
vrBtn.onclick = async () => {
  if (!xrSupported) { alert('WebXR VR is not available in this browser.\n\n• Meta Quest: open this page in the Quest Browser (HTTPS).\n• PC VR: use Chrome/Edge with SteamVR or Quest Link.'); return; }
  try {
    const session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking'] });
    audio.start();
    vrPerformance(true);
    await renderer.xr.setSession(session);
    // 72 Hz leaves the Quest more time per frame than 90/120 Hz
    if (session.updateTargetFrameRate && session.supportedFrameRates?.includes(72)) session.updateTargetFrameRate(72).catch(() => {});
    input.xrSession = session;
    attachCamera();
    // from the menu you sit in the car on the grid with the VR menu in front of you
    vrui.open(mode === 'menu' ? 'main' : mode === 'paused' ? 'pause' : mode === 'results' ? 'results' : null, race);
    setTimeout(recenterVR, 600);
    session.addEventListener('end', () => { input.xrSession = null; input.xrWheel = null; vrui.open(null); vrPerformance(false); attachCamera(); });
  } catch (e) { vrPerformance(false); console.error(e); alert('Could not start VR: ' + e.message); }
};
// The headset draws everything twice (one view per eye) on a phone-class GPU: lighten the scene while in VR.
// The desktop look is restored on exit.
const vrStaticCasters = [];
function vrPerformance(on) {
  if (on === !!vrPerformance.on) return;
  vrPerformance.on = on;
  props.setLiteCrowd(on);             // ~70 instead of ~600 triangles per spectator
  props.lodScale = on ? 0.5 : 1;      // detailed garages only when close
  // only the cars cast shadows (the static scenery's shadow pass alone can be hundreds of draw calls)
  if (on) {
    const carRoots = new Set(race ? race.cars.map(c => c.model.root) : []);
    scene.traverse(o => {
      if (!o.isMesh || !o.castShadow) return;
      for (let a = o; a; a = a.parent) if (carRoots.has(a)) return;
      vrStaticCasters.push(o); o.castShadow = false;
    });
  } else { vrStaticCasters.forEach(o => { o.castShadow = true; }); vrStaticCasters.length = 0; }
  const size = on ? Math.min(Q.shadow, 2048) : Q.shadow;
  if (sun.shadow.mapSize.x !== size) { sun.shadow.mapSize.set(size, size); sun.shadow.map?.dispose(); sun.shadow.map = null; }
  mirrorCams.forEach(c => { c.far = on ? 400 : 1500; c.updateProjectionMatrix(); });
}
function recenterVR() {
  if (!renderer.xr.isPresenting) return;
  // headset pose expressed in the rig's local frame
  const xrCam = renderer.xr.getCamera();
  xrRig.updateMatrixWorld(true);
  const local = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  new THREE.Matrix4().copy(xrRig.matrixWorld).invert().multiply(xrCam.matrixWorld).decompose(local, q, s);
  const headYaw = new THREE.Euler().setFromQuaternion(q, 'YXZ').y;
  // rotate the rig so the head faces the car's forward (+Z) and sits at the driver's eye point
  const rigYaw = Math.PI - headYaw;
  xrRig.rotation.set(0, rigYaw, 0);
  xrRig.position.copy(EYE).sub(local.applyAxisAngle(new THREE.Vector3(0, 1, 0), rigYaw));
}

// ---------------- menu wiring ----------------
const menu = document.getElementById('menu');
const hudEl = document.getElementById('hud');
const teamsEl = document.getElementById('teams');
const teamNameEl = document.getElementById('teamName');
const showTeamName = t => { teamNameEl.innerHTML = ''; teamNameEl.append(t.name); const n = document.createElement('small'); n.textContent = '#' + t.num; teamNameEl.append(n); };
TEAMS.forEach((t, i) => {
  const b = document.createElement('button');
  b.className = 'team' + (i === settings.team ? ' on' : '');
  b.style.setProperty('--base', t.base); b.style.setProperty('--acc', t.accent);
  b.title = t.name; b.setAttribute('aria-pressed', i === settings.team);
  const plate = document.createElement('div'); plate.className = 'plate nologo'; plate.textContent = t.name;
  const meta = document.createElement('div'); meta.className = 'meta';
  const nm = document.createElement('span'); nm.textContent = t.name;
  const num = document.createElement('b'); num.textContent = '#' + t.num;
  meta.append(nm, num); b.append(plate, meta);
  b.onclick = () => {
    settings.team = i;
    [...teamsEl.children].forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); });
    showTeamName(t); saveSettings(); newRace(true);
  };
  teamsEl.appendChild(b);
});
showTeamName(TEAMS[settings.team]);
// real team logos, if downloaded with tools/fetch-logos.mjs (not in the repo: trademarks)
const LOGO_BASE = (import.meta.env?.BASE_URL ?? '/') + 'assets/logos/';
fetch(LOGO_BASE + 'manifest.json').then(r => r.ok ? r.json() : {}).then(m => {
  TEAMS.forEach((t, i) => {
    if (!m[t.model]) return;
    const img = new Image(); img.alt = t.name; img.decoding = 'async';
    img.onload = () => { const plate = teamsEl.children[i].querySelector('.plate'); plate.className = 'plate'; plate.replaceChildren(img); };
    img.src = LOGO_BASE + m[t.model];
  });
}).catch(() => {});
// reflect settings in the DOM menu (also after changes made in the VR menu)
function syncMenuUI() {
  document.querySelectorAll('.seg').forEach(seg => {
    const key = seg.dataset.opt, multi = seg.classList.contains('multi');
    [...seg.children].forEach(b => b.classList.toggle('on', multi ? settings.assists.includes(b.dataset.v) : String(settings[key]) === b.dataset.v));
  });
  [...teamsEl.children].forEach((x, i) => { x.classList.toggle('on', i === settings.team); x.setAttribute('aria-pressed', i === settings.team); });
  showTeamName(TEAMS[settings.team]);
}
syncMenuUI();
document.querySelectorAll('.seg').forEach(seg => {
  const key = seg.dataset.opt;
  const multi = seg.classList.contains('multi');
  [...seg.children].forEach(b => {
    const v = b.dataset.v;
    b.onclick = () => {
      if (multi) {
        b.classList.toggle('on');
        settings.assists = [...seg.children].filter(x => x.classList.contains('on')).map(x => x.dataset.v);
      } else {
        [...seg.children].forEach(x => x.classList.remove('on')); b.classList.add('on');
        settings[key] = isNaN(+v) ? v : +v;
      }
      saveSettings();
      if (key === 'drive') setDriveMode(settings.drive);
      if (key === 'opponents' || key === 'grid') newRace(true);
    };
  });
});
function saveSettings() { store.set('settings', settings); }
// driving mode can change mid-race (VR pause menu)
const DRIVE_LABEL = { manual: 'MANUAL DRIVING', assist: 'ASSISTED DRIVING', auto: 'AUTOPILOT ON' };
function setDriveMode(v) {
  if (!race) return;
  race.opts.drive = v;
  race.player.autopilotOn = v === 'auto';
  if (mode === 'race' || mode === 'paused') hud.message(DRIVE_LABEL[v], 1.5);
}

document.getElementById('startBtn').onclick = () => {
  if (settings.quality !== builtQuality) { saveSettings(); store.set('autostart', true); location.reload(); return; }
  audio.start();
  startRace();
};
function startRace() {
  menu.classList.add('hidden');
  hudEl.classList.toggle('hidden', hudHidden);
  mode = 'race';
  vrui.open(null);
  newRace(false);
  chaseInit = false;
  if (race.opts.mode === 'practice') hud.message('PRACTICE SESSION', 2.5);
}
function toMenu() {
  mode = 'menu';
  document.getElementById('pause').style.display = 'none';
  document.getElementById('results').style.display = 'none';
  hudEl.classList.add('hidden');
  menu.classList.remove('hidden');
  vrui.open('main');
  newRace(true);
}
function setPaused(p) {
  if (mode !== 'race' && mode !== 'paused') return;
  mode = p ? 'paused' : 'race';
  document.getElementById('pause').style.display = p ? 'flex' : 'none';
  vrui.open(p ? 'pause' : null);
  if (audio.ctx) p ? audio.ctx.suspend() : audio.ctx.resume();
}
// leaving the tab pauses the race (the engine would keep droning while the picture is frozen)
document.addEventListener('visibilitychange', () => { if (document.hidden && mode === 'race' && !renderer.xr.isPresenting) setPaused(true); });
document.getElementById('resumeBtn').onclick = () => setPaused(false);
document.getElementById('restartBtn').onclick = () => { setPaused(false); startRace(); };
document.getElementById('quitBtn').onclick = () => { if (audio.ctx) audio.ctx.resume(); toMenu(); };

// gamepad status in menu
const padStatus = document.getElementById('padStatus');
input.onGamepad = id => { padStatus.textContent = '🎮 Connected: ' + id; padStatus.classList.add('ok'); };
const wheelBtn = document.getElementById('wheelBtn');
wheelBtn.onclick = () => openPadSetup(input, () => wheelBtn.focus());

// ---------------- main loop ----------------
const clock = new THREE.Timer();
const PHYS_DT = 1 / 300;
let acc = 0;
let rumbleT = 0;
const listener = { pos: new THREE.Vector3(), fwd: new THREE.Vector3() };
let drsLatch = false;
const crewViewer = new THREE.Vector3();

function handleEvents() {
  for (const e of race.events) {
    if (e.type === 'light') audio.beep(520, 0.18, 0.2);
    if (e.type === 'go') { audio.beep(1040, 0.5, 0.25); hud.message('LIGHTS OUT!', 2.2, 'green'); crowdLife.event('go'); for (let k = 0; k < 6; k++) audio.crowdCall(k % 2 ? 'whistle' : 'horn', 0.2 + Math.random() * 2.5); }
    if (e.type === 'finish' || e.type === 'leaderFinished') { crowdLife.event(e.type); for (let k = 0; k < 8; k++) audio.crowdCall(k % 3 ? 'horn' : 'whistle', Math.random() * 3); }
    if (e.type === 'bestlap') crowdLife.event('fastLap');
    if (e.type === 'pitStop') crowdLife.event('pitStop');
    if (e.type === 'damage' && e.to >= 0.95 && e.from < 0.95) crowdLife.event('crash');
    if (e.type === 'lap') hud.message('LAP  ' + fmtTime(e.t), 3);
    if (e.type === 'bestlap') setTimeout(() => hud.message('PERSONAL BEST  ' + fmtTime(e.t), 3, 'purple'), 50);
    if (e.type === 'finalLap') setTimeout(() => hud.message('FINAL LAP', 2.5, 'red'), 3100);
    if (e.type === 'finish') { hud.message(`CHEQUERED FLAG — P${e.pos}` + (race.player.penalty ? ` (+${race.player.penalty}s: NO STOP)` : ''), 5); resultsTimer = 6; }
    if (e.type === 'pitIn' && e.car.isPlayer) hud.message('PIT LANE — LIMITER ON', 2.2, 'blue');
    if (e.type === 'pitStop' && e.car.isPlayer) { hud.message(`PIT STOP  ${e.t.toFixed(2)}s`, 3, e.t < 2.6 ? 'green' : ''); }
    if (e.type === 'pitOut' && e.car.isPlayer) hud.message('PIT EXIT', 1.2);
    if (e.type === 'damage') onDamage(e);
    if (e.type === 'repairing' && e.car.isPlayer) hud.message(e.front && e.rear ? 'NEW NOSE AND REAR WING' : e.front ? 'NEW NOSE — FRONT WING CHANGE' : 'REAR WING CHANGE', 3, 'blue');
    if (e.type === 'gun' || e.type === 'jack') {
      const d = camera.getWorldPosition(tmpV).distanceTo(e.pos);
      const g = Math.max(0, 1 - d / 70) ** 2;
      if (e.type === 'gun') audio.gun(g); else audio.clunk(g);
    }
  }
  race.events.length = 0;
}

// ---- damage ----
const WHEEL_NAMES = ['FRONT LEFT', 'FRONT RIGHT', 'REAR LEFT', 'REAR RIGHT'];
let dmgMsgT = 0;
function onDamage(e) {
  const c = e.car, p = c.phys, D = p.damage;
  // debris where it happened, carried by the car
  const paint = new THREE.Color(c.team.base).getHex();
  const n = e.part === 'fw' || e.part === 'rw' ? Math.round(6 + 40 * (e.to - e.from) + (e.to >= 0.95 && e.from < 0.95 ? 20 : 0)) : e.part === 'susp' ? 6 : e.part === 'punct' ? 5 : 0;
  if (n) {
    const f = e.part === 'fw' ? 2.4 : e.part === 'rw' ? -2.3 : 0, sh = Math.sin(p.heading), ch = Math.cos(p.heading);
    effects.emitDebris(p.x + f * sh, p.y, p.z + f * ch, p.vx, p.vz, n, paint, e.part === 'fw' || e.part === 'rw' ? 1 : 0.6);
  }
  if (!c.isPlayer) {
    const d = camera.getWorldPosition(tmpV).distanceTo(tmpV2.set(p.x, p.y, p.z));
    if (d < 120 && e.imp) audio.impact(e.imp * Math.max(0, 1 - d / 120) ** 2);
    return;
  }
  const box = needsRepair(D) && !pc().boxRequest && !pc().pit ? ' — BOX (P)' : '';
  if (e.part === 'repaired') { hud.message('REPAIRED', 2, 'green'); return; }
  if (e.part === 'punct') { hud.message(`PUNCTURE — ${WHEEL_NAMES[e.wheel]}${box}`, 3.5, 'red'); return; }
  if ((e.part === 'fw' || e.part === 'rw') && e.to < 0.1) return; // a scrape: the diagram is enough
  if (e.part === 'fw') hud.message(e.to >= 0.95 ? 'FRONT WING LOST' + box : `FRONT WING DAMAGE ${Math.round(e.to * 100)}%${box}`, 3, 'red');
  else if (e.part === 'rw') hud.message(e.to >= 0.95 ? 'REAR WING LOST' + box : `REAR WING DAMAGE ${Math.round(e.to * 100)}%${box}`, 3, 'red');
  else if (e.part === 'engine') hud.message('ENGINE DAMAGE — POWER LOSS', 3, 'red');
  else if (e.part === 'susp' && performance.now() - dmgMsgT > 4000) { dmgMsgT = performance.now(); hud.message('SUSPENSION DAMAGE', 2.5, 'red'); }
}
const pc = () => race.player;
let lastPos = 0;
const crowdCars = [];
function syncDamage() {
  for (const c of race.cars) {
    const D = c.phys.damage; if (!D) continue;
    (c.dmgVis ??= new DamageVisual(c.model)).update(D);
  }
}

function frame() {
  clock.update();
  const dt = Math.min(0.05, clock.getDelta());
  const pc = race.player, p = pc.phys;
  input.xrWheel = renderer.xr.isPresenting ? vrui.wheelAngle(pc.model.body) : null;
  race.pits.crewRange = renderer.xr.isPresenting ? 90 : Infinity;
  race.pits.viewer = camera.getWorldPosition(crewViewer);
  const st = input.update(dt, p.u);
  // edges
  if (input.consume('pause')) { if (mode === 'race') setPaused(true); else if (mode === 'paused') setPaused(false); }
  if (input.consume('camera') && mode === 'race') setCamMode((camMode + 1) % CAM_MODES.length);
  if (input.consume('mute')) { muted = !muted; audio.setMuted(muted); }
  if (input.consume('hud')) { hudHidden = !hudHidden; if (mode === 'race') hudEl.classList.toggle('hidden', hudHidden); }
  if (input.consume('recenter')) recenterVR();
  if (mode === 'race') {
    if (input.consume('up')) p.shift(1);
    if (input.consume('down')) p.shift(-1);
    if (input.consume('reset')) race.resetPlayer();
    if (input.consume('autopilot')) { pc.autopilotOn = !pc.autopilotOn; hud.message(pc.autopilotOn ? 'AUTOPILOT ON' : race.opts.drive === 'assist' ? 'AUTOPILOT OFF · ASSISTED' : 'AUTOPILOT OFF', 1.2); }
    if (input.consume('drsToggle')) drsLatch = true;
    if (input.consume('box')) {
      const b = race.cycleBox(pc);
      if (b.state === 'box') { hud.message(`BOX, BOX — ${b.compound.toUpperCase()}`, 2, 'blue'); audio.beep(660, 0.12, 0.15); }
      else if (b.state === 'cancel') hud.message('BOX CANCELLED', 1.5);
      else if (b.state === 'final') hud.message('NO STOP ON THE FINAL LAP', 1.8);
    }
  } else input.edges.clear();

  if (mode === 'race') {
    st.drsPressed = st.drs || drsLatch; drsLatch = false;
    race.update(dt, st);
    acc += dt;
    let steps = 0;
    while (acc >= PHYS_DT && steps < 20) { race.physicsStep(PHYS_DT); acc -= PHYS_DT; steps++; }
    if (steps >= 20) acc = 0;
    race.post(dt);
    handleEvents();
    // live pit stop timer
    if (pc.pit && pc.pit.phase === 'service') hud.message(pc.pit.t.toFixed(1) + 's', 0.2, 'blue');
    // feedback
    if (p.impact > 3) { audio.impact(p.impact); input.rumble(Math.min(1, p.impact / 15), 0.6, 220); }
    rumbleT -= dt;
    if (rumbleT <= 0) {
      let slide = 0; for (const w of p.wheels) slide = Math.max(slide, w.slide);
      const kerb = p.onKerb && Math.abs(p.u) > 5 ? 0.45 : 0;
      const off = p.offTrack && Math.abs(p.u) > 3 ? 0.35 : 0;
      const eng = p.rpm > 11500 ? 0.05 : 0;
      if (kerb || slide > 0.3 || off || eng) input.rumble(kerb * 0.6 + off, Math.max(kerb, slide * 0.5, eng, off), 70);
      rumbleT = 0.06;
    }
    for (const c of race.cars) { c.phys.impact = 0; }
    if (resultsTimer > 0) { resultsTimer -= dt; if (resultsTimer <= 0 && race.opts.mode === 'race') { mode = 'results'; hud.showResults(race, toMenu); vrui.open('results', race); } }
  } else if (mode === 'results') {
    // keep the race running in the background under autopilot
    race.update(dt, st);
    acc += dt; let steps = 0;
    while (acc >= PHYS_DT && steps < 20) { race.physicsStep(PHYS_DT); acc -= PHYS_DT; steps++; }
    race.post(dt); race.events.length = 0;
  }
  race.sync(dt);
  syncDamage();
  // the crowd: cheers the cars passing in front, lights out, overtakes, the finish
  if (mode === 'race' && race.state === 'racing' && lastPos && pc.pos < lastPos) crowdLife.event('overtake');
  lastPos = pc.pos;
  crowdCars.length = 0; for (const c of race.cars) crowdCars.push(c.phys);
  if (mode !== 'paused') scenery.update(dt);
  crowdLife.update(mode === 'paused' ? 0 : dt, crowdCars);
  if (mode !== 'paused') {
    camera.getWorldPosition(tmpV);
    audio.crowd(mode === 'menu' ? 0.15 : crowdLife.level, crowdLife.nearestStand(tmpV));
    // now and then a horn or a whistle, more when it's exciting
    if (mode !== 'menu' && Math.random() < dt * (0.05 + 0.8 * crowdLife.level ** 2)) audio.crowdCall(Math.random() < 0.6 ? 'horn' : 'whistle');
  }
  // effects
  if (mode !== 'paused') {
    for (const c of race.cars) effects.carEffects(c.phys, dt, camera.getWorldPosition(tmpV));
    effects.update(dt);
  }
  updateCamera(dt, st.lookBack);
  updateSun();
  // HUD
  if ((mode === 'race' || mode === 'results') && !renderer.xr.isPresenting) hud.update(dt, race, input.source === 'gamepad' ? '🎮 ' + (input.isWheel ? 'Wheel' : 'Gamepad') : input.source === 'xr' ? 'VR controllers' : '⌨ Keyboard');
  hud.drawWheel(pc.model, race, dt);
  vrui.update(dt, race, mode, hudHidden);
  const inVR = renderer.xr.isPresenting;
  hands.update(race.player, { free: inVR && !!vrui.screen, show: inVR || (mode !== 'menu' && CAM_MODES[camMode] === 'cockpit' && !window.__f1?.freeCam) });
  // audio
  if (mode === 'race' || mode === 'results') {
    camera.getWorldPosition(listener.pos);
    camera.getWorldDirection(listener.fwd);
    const near = race.cars.filter(c => !c.isPlayer).map(c => ({ c, d: (c.phys.x - p.x) ** 2 + (c.phys.z - p.z) ** 2 })).sort((a, b) => a.d - b.d).slice(0, 3).map(o => o.c.phys);
    audio.update(dt, p, listener, near, CAM_MODES[camMode] === 'cockpit' || renderer.xr.isPresenting);
  }
  // render
  props.update(camera);
  const cmNow = CAM_MODES[camMode];
  if (mode !== 'menu' && (renderer.xr.isPresenting || cmNow === 'cockpit' || cmNow === 'tcam')) renderMirrors();
  if (renderer.xr.isPresenting) renderer.render(scene, camera);
  else composer.render();
}

// ---------------- boot ----------------
newRace(true);
document.getElementById('loading').classList.add('hidden');
renderer.compile(scene, camera);
if (store.get('autostart', false)) { store.set('autostart', false); menu.classList.add('hidden'); startRace(); }
else menu.classList.remove('hidden');
// first user gesture unlocks audio
addEventListener('pointerdown', () => audio.ctx && audio.ctx.resume(), { once: true });
renderer.setAnimationLoop(frame);
// expose for debugging
import('./realcar.js').then(m => { window.__f1.cars = m.carTemplates; });
window.__f1 = { race: () => race, track, renderer, scene, camera, vrui, props, vrPerformance, hands, setCam: i => { camMode = i; attachCamera(); chaseInit = false; }, CAM_MODES };
