// In-headset UI for WebXR: floating menus (main / pause / results) you point at with the
// controller laser and click with the trigger, a heads-up strip with race info and messages,
// and the two-handed "hold the wheel" steering angle.
import * as THREE from 'three';
import { fmtTime } from './hud.js';
import { TEAMS } from './car.js';

const PW = 1024, PH = 640;     // menu canvas (px)
const MW = 1.0, MH = MW * PH / PW; // menu panel (m)
const SW = 1024, SH = 192;     // HUD strip canvas
const STRIP_W = 0.62, STRIP_H = STRIP_W * SH / SW;
const WHEEL_LOCK = 1.6;
const DRIVE = [['manual', 'Manual'], ['assist', 'Assisted'], ['auto', 'Autopilot']];
const STEER = [['stick', 'Thumbstick'], ['wheel', 'Hold the wheel (2 hands)']];        // hand rotation (rad) for full lock: matches the in-car wheel's own rotation

function panelMesh(w, h, cw, ch) {
  const canvas = document.createElement('canvas'); canvas.width = cw; canvas.height = ch;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, fog: false });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  mesh.renderOrder = 1000; mesh.frustumCulled = false; mesh.visible = false;
  mesh.userData.noAO = true;
  return { mesh, canvas, ctx: canvas.getContext('2d'), tex };
}

function rrect(c, x, y, w, h, r) {
  c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}

export class VRUI {
  // actions: { settings, setSetting(k, v), start(), resume(), restart(), toMenu(), exitVR(), recenter(), quality }
  constructor(renderer, rig, actions) {
    this.renderer = renderer;
    this.rig = rig;
    this.a = actions;
    this.screen = null;
    this.menu = panelMesh(MW, MH, PW, PH);
    this.strip = panelMesh(STRIP_W, STRIP_H, SW, SH);
    this.buttons = [];
    this.dirty = true;
    this.msg = null; this.msgT = 0;
    this.stripT = 0;
    this.results = null;
    this.raycaster = new THREE.Raycaster();

    // controllers: laser + cursor, trigger "select" clicks
    this.ctrls = [0, 1].map(i => {
      const c = renderer.xr.getController(i);
      const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1)]);
      const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0x7fd4ff, transparent: true, opacity: 0.85, depthTest: false }));
      line.renderOrder = 1001; line.visible = false; line.frustumCulled = false;
      c.add(line);
      const dot = new THREE.Mesh(new THREE.CircleGeometry(0.008, 16), new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, toneMapped: false }));
      dot.renderOrder = 1002; dot.visible = false;
      c.userData = { line, dot, src: null, hover: null };
      c.addEventListener('connected', e => { c.userData.src = e.data; });
      c.addEventListener('disconnected', () => { c.userData.src = null; });
      c.addEventListener('select', () => this.click(c));
      rig.add(c);
      return c;
    });
  }

  // put the panels in front of the driver's seat of the given car body (car forward = +Z)
  attach(body, eye) {
    for (const p of [this.menu.mesh, this.strip.mesh]) { if (p.parent) p.parent.remove(p); body.add(p); }
    this.menu.mesh.position.set(eye.x, eye.y + 0.02, eye.z + 1.05);
    this.menu.mesh.rotation.set(0, Math.PI, 0);
    this.strip.mesh.position.set(eye.x, eye.y + 0.2, eye.z + 1.6);
    this.strip.mesh.rotation.set(-0.12, Math.PI, 0);
    for (const c of this.ctrls) { if (c.userData.dot.parent) c.userData.dot.parent.remove(c.userData.dot); body.add(c.userData.dot); }
  }

  open(screen, data) {
    this.screen = screen;
    if (screen === 'results') this.results = data;
    this.dirty = true;
  }

  message(text, dur = 2.5, cls = '') { this.msg = { text, cls }; this.msgT = dur; this.stripT = 1; }

  get presenting() { return this.renderer.xr.isPresenting; }

  // ---------- two-handed steering: angle of the line between the hands, seen from the seat ----------
  wheelAngle(body) {
    let L = null, R = null;
    for (const c of this.ctrls) {
      const h = c.userData.src?.handedness;
      if (h === 'left') L = c; else if (h === 'right') R = c;
    }
    if (!L || !R || !L.visible || !R.visible) return null;
    const l = body.worldToLocal(L.getWorldPosition(new THREE.Vector3()));
    const r = body.worldToLocal(R.getWorldPosition(new THREE.Vector3()));
    const d = r.sub(l);
    const across = Math.hypot(d.x, d.z) * (d.x <= 0 ? 1 : -1); // car's right is -X
    if (Math.hypot(across, d.y) < 0.12) return null;            // hands together: not holding a wheel
    return THREE.MathUtils.clamp(Math.atan2(-d.y, across) / WHEEL_LOCK, -1, 1);
  }

  click(c) {
    const b = c.userData.hover;
    if (!b || !this.screen || !this.presenting) return;
    const h = c.userData.src?.gamepad?.hapticActuators?.[0];
    if (h?.pulse) h.pulse(0.5, 30);
    b.onClick();
    this.dirty = true;
  }

  update(dt, race, mode, hudHidden) {
    const on = this.presenting;
    const menuOn = on && !!this.screen;
    this.menu.mesh.visible = menuOn;
    // pointing
    for (const c of this.ctrls) {
      const u = c.userData;
      u.line.visible = menuOn && !!u.src && c.visible;
      u.dot.visible = false;
      let hover = null;
      if (u.line.visible) {
        this.raycaster.setFromXRController(c);
        const hit = this.raycaster.intersectObject(this.menu.mesh, false)[0];
        if (hit) {
          u.line.scale.z = hit.distance;
          u.dot.visible = true;
          u.dot.position.copy(this.menu.mesh.parent.worldToLocal(hit.point.clone()));
          u.dot.quaternion.copy(this.menu.mesh.quaternion);
          const x = hit.uv.x * PW, y = (1 - hit.uv.y) * PH;
          hover = this.buttons.find(b => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) || null;
        } else u.line.scale.z = 3;
      }
      // buttons are rebuilt on every redraw: compare by position, not identity
      const same = hover && u.hover && hover.x === u.hover.x && hover.y === u.hover.y;
      if (!same && (hover || u.hover)) {
        if (hover && u.src?.gamepad?.hapticActuators?.[0]?.pulse) u.src.gamepad.hapticActuators[0].pulse(0.15, 12);
        this.dirty = true;
      }
      u.hover = hover;
    }
    if (menuOn && this.dirty) this.drawMenu(race);
    // heads-up strip
    if (this.msgT > 0) { this.msgT -= dt; if (this.msgT <= 0) { this.msg = null; this.stripT = 1; } }
    const stripOn = on && !hudHidden && !menuOn && (mode === 'race' || mode === 'results');
    this.strip.mesh.visible = stripOn;
    if (stripOn && (this.stripT += dt) > 0.1) { this.stripT = 0; this.drawStrip(race); }
  }

  // ---------- drawing ----------
  btn(x, y, w, h, label, onClick, { on = false, big = false, accent = false, dim = false } = {}) {
    const b = { x, y, w, h, onClick };
    this.buttons.push(b);
    const hov = this.ctrls.some(c => c.userData.hover && c.userData.hover.x === x && c.userData.hover.y === y);
    const c = this.menu.ctx;
    rrect(c, x, y, w, h, 12);
    c.fillStyle = accent ? (hov ? '#ff3b3b' : '#e10600') : on ? (hov ? '#ffffff' : '#e8e8e8') : hov ? '#3a4352' : '#222833';
    c.fill();
    if (hov) { c.lineWidth = 3; c.strokeStyle = '#7fd4ff'; c.stroke(); }
    c.fillStyle = on && !accent ? '#0b0d12' : dim ? '#8a93a3' : '#fff';
    c.font = `${big ? 'bold 40px' : 'bold 26px'} Arial`;
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(label, x + w / 2, y + h / 2 + 1);
  }

  seg(y, label, key, opts, h = 48) {
    const c = this.menu.ctx, s = this.a.settings;
    c.fillStyle = '#9aa4b5'; c.font = 'bold 24px Arial'; c.textAlign = 'left'; c.textBaseline = 'middle';
    c.fillText(label, 48, y + h / 2);
    const x0 = 260, w = (PW - 48 - x0 - 10 * (opts.length - 1)) / opts.length;
    opts.forEach(([v, text], i) => {
      const cur = s[key];
      this.btn(x0 + i * (w + 10), y, w, h, text, () => this.a.setSetting(key, v), { on: String(cur) === String(v) });
    });
  }

  frame(title) {
    const c = this.menu.ctx;
    this.buttons = [];
    c.clearRect(0, 0, PW, PH);
    rrect(c, 4, 4, PW - 8, PH - 8, 28);
    c.fillStyle = 'rgba(10,12,18,0.92)'; c.fill();
    c.lineWidth = 4; c.strokeStyle = '#e10600'; c.stroke();
    c.fillStyle = '#fff'; c.font = 'bold 44px Arial'; c.textAlign = 'left'; c.textBaseline = 'middle';
    c.fillText(title, 48, 54);
  }

  hint(text, y = PH - 30) {
    const c = this.menu.ctx;
    c.fillStyle = '#7b8496'; c.font = '20px Arial'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(text, PW / 2, y);
  }

  drawMenu(race) {
    this.dirty = false;
    const c = this.menu.ctx, s = this.a.settings;
    if (this.screen === 'main') {
      this.frame('APEX GP  ·  VR');
      const row = i => 88 + i * 46, H = 40;
      this.seg(row(0), 'Driving', 'drive', DRIVE, H);
      this.seg(row(1), 'Mode', 'mode', [['race', 'Race'], ['practice', 'Practice']], H);
      this.seg(row(2), 'Laps', 'laps', [[3, '3'], [5, '5'], [10, '10'], [20, '20']], H);
      this.seg(row(3), 'Opponents', 'opponents', [[3, '3'], [5, '5'], [9, '9']], H);
      this.seg(row(4), 'AI level', 'aiSkill', [[0.9, 'Easy'], [0.945, 'Medium'], [0.975, 'Hard'], [0.995, 'Alien']], H);
      this.seg(row(5), 'Damage', 'damage', [['off', 'Off'], ['on', 'Realistic']], H);
      this.seg(row(6), 'Steering', 'vrSteer', STEER, H);
      // team picker
      const t = TEAMS[s.team], ty = row(7);
      c.fillStyle = '#9aa4b5'; c.font = 'bold 24px Arial'; c.textAlign = 'left'; c.fillText('Team', 48, ty + H / 2);
      this.btn(260, ty, 70, H, '◀', () => this.a.setSetting('team', (s.team + TEAMS.length - 1) % TEAMS.length));
      rrect(c, 340, ty, 534, H, 12); c.fillStyle = t.base; c.fill();
      c.fillStyle = '#fff'; c.font = 'bold 26px Arial'; c.textAlign = 'center'; c.fillText(`${t.name}  #${t.num}`, 607, ty + H / 2 + 1);
      this.btn(884, ty, 92, H, '▶', () => this.a.setSetting('team', (s.team + 1) % TEAMS.length));
      this.seg(row(8), 'Graphics', 'quality', [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra']], H);
      this.btn(48, 512, 520, 70, 'START', () => this.a.start(), { accent: true, big: true });
      this.btn(584, 512, 190, 70, 'Recenter', () => this.a.recenter());
      this.btn(786, 512, 190, 70, 'Exit VR', () => this.a.exitVR());
      this.hint(s.quality !== this.a.quality ? 'Graphics change: the page reloads when you press START (enter VR again after)' : 'Point with a controller, pull the trigger to select  ·  Medium/Low graphics run best on Quest', PH - 22);
    } else if (this.screen === 'pause') {
      this.frame('PAUSED');
      this.btn(48, 100, 290, 80, 'Resume', () => this.a.resume(), { accent: true, big: true });
      this.btn(366, 100, 290, 80, 'Restart', () => this.a.restart(), { big: true });
      this.btn(684, 100, 290, 80, 'Main menu', () => this.a.toMenu(), { big: true });
      this.seg(200, 'Driving', 'drive', DRIVE, 46);
      this.seg(254, 'Steering', 'vrSteer', STEER, 46);
      this.btn(260, 308, 350, 46, 'Recenter view', () => this.a.recenter());
      this.btn(626, 308, 350, 46, 'Exit VR', () => this.a.exitVR());
      const lines = [
        ['Right trigger', 'Throttle', 'Left trigger', 'Brake'],
        [s.vrSteer === 'wheel' ? 'Both hands' : 'Thumbstick', s.drive === 'assist' ? 'Move off the line' : 'Steer', 'A / X', 'Gear up / down'],
        ['Right grip', 'DRS', 'B', 'Camera'],
        ['Left stick up', 'Box (pit stop)', 'Left grip', 'Autopilot'],
        ['Left stick click', 'Reset car', 'Right stick click', 'Recenter'],
        ['Y', 'Pause / resume', '', ''],
      ];
      c.font = '22px Arial'; c.textBaseline = 'middle';
      lines.forEach((l, i) => {
        const y = 396 + i * 38;
        c.textAlign = 'left';
        c.fillStyle = '#fff'; c.fillText(l[0], 60, y); c.fillText(l[2], 540, y);
        c.fillStyle = '#9aa4b5'; c.fillText(l[1], 290, y); c.fillText(l[3], 770, y);
      });
    } else if (this.screen === 'results') {
      this.frame('CLASSIFICATION');
      const rows = this.results?.order ? this.results.classification() : [];
      const w = rows[0];
      c.font = 'bold 20px Arial'; c.textBaseline = 'middle'; c.textAlign = 'left'; c.fillStyle = '#7b8496';
      c.fillText('POS', 56, 104); c.fillText('DRIVER', 130, 104); c.fillText('TIME', 560, 104); c.fillText('BEST LAP', 760, 104); c.fillText('STOPS', 910, 104);
      rows.forEach((r, i) => {
        const y = 140 + i * 38;
        if (r.isPlayer) { rrect(c, 40, y - 17, PW - 80, 34, 8); c.fillStyle = 'rgba(255,230,0,0.18)'; c.fill(); }
        const total = r.finishTime + r.penalty, wTotal = w.finishTime + w.penalty;
        const gap = i === 0 ? fmtTime(total) : r.finished ? '+' + (total - wTotal).toFixed(3) : 'running';
        c.font = '22px Arial'; c.fillStyle = '#fff';
        c.fillText(String(i + 1), 60, y);
        c.fillStyle = r.team.base; c.fillRect(100, y - 12, 8, 24);
        c.fillStyle = '#fff'; c.fillText(r.name, 130, y);
        c.fillStyle = '#9aa4b5'; c.fillText(r.team.name, 300, y);
        c.fillStyle = '#fff'; c.fillText(gap + (r.penalty ? `  (+${r.penalty}s)` : ''), 560, y);
        c.fillText(fmtTime(r.bestLap), 760, y); c.fillText(String(r.stops), 930, y);
      });
      this.btn(PW / 2 - 200, PH - 84, 400, 64, 'Continue', () => this.a.toMenu(), { accent: true, big: true });
    }
    void race;
    this.menu.tex.needsUpdate = true;
  }

  drawStrip(race) {
    const c = this.strip.ctx, pc = race.player;
    c.clearRect(0, 0, SW, SH);
    rrect(c, 4, 4, SW - 8, SH - 8, 22);
    c.fillStyle = 'rgba(8,10,16,0.62)'; c.fill();
    c.textBaseline = 'middle';
    // left: position + lap
    c.textAlign = 'left'; c.fillStyle = '#fff'; c.font = 'bold 64px Arial';
    const isRace = race.opts.mode === 'race';
    c.fillText(isRace ? `P${pc.pos ?? "-"}` : "PR", 28, 70);
    c.font = 'bold 28px Arial'; c.fillStyle = '#9aa4b5';
    c.fillText(isRace ? `LAP ${Math.max(1, Math.min(race.totalLaps, pc.lap))}/${race.totalLaps}` : `LAP ${Math.max(1, pc.lap)}`, 30, 134);
    // right: lap time, best, gap
    const cur = race.state === 'grid' || pc.lap < 1 ? 0 : race.raceTime - pc.lapStart;
    c.textAlign = 'right'; c.fillStyle = '#fff'; c.font = 'bold 40px monospace';
    c.fillText(fmtTime(cur), SW - 28, 62);
    c.font = '24px Arial'; c.fillStyle = '#b48cff';
    c.fillText('BEST ' + fmtTime(pc.bestLap), SW - 28, 108);
    const ahead = race.carAhead(pc);
    if (isRace && ahead && !ahead.car.finished && !pc.finished && race.state === 'racing') {
      c.fillStyle = '#9aa4b5'; c.fillText(`+${ahead.gapS.toFixed(1)}s ${ahead.car.name}`, SW - 28, 148);
    }
    // centre: start lights, message, or pit / autopilot status
    c.textAlign = 'center';
    if (race.state === 'grid') {
      for (let i = 0; i < 5; i++) {
        c.beginPath(); c.arc(SW / 2 - 120 + i * 60, SH / 2, 24, 0, Math.PI * 2);
        c.fillStyle = i < race.lightsOn ? '#ff1e1e' : '#20242c'; c.fill();
      }
    } else if (this.msg) {
      const col = { green: '#18e05a', purple: '#b48cff', red: '#ff3b3b', blue: '#3aa0ff' }[this.msg.cls] || '#fff';
      c.fillStyle = col; c.font = 'bold 40px Arial';
      let fs = 40; while (c.measureText(this.msg.text).width > 440 && fs > 22) { fs -= 2; c.font = `bold ${fs}px Arial`; }
      c.fillText(this.msg.text, SW / 2, SH / 2);
    } else {
      const status = pc.pit ? 'PIT LANE' : pc.boxRequest ? `BOX THIS LAP · ${pc.boxRequest.toUpperCase()}` : pc.autopilotOn ? 'AUTOPILOT' : '';
      if (status) { c.fillStyle = '#3aa0ff'; c.font = 'bold 30px Arial'; c.fillText(status, SW / 2, SH / 2); }
    }
    this.strip.tex.needsUpdate = true;
  }
}
