// DOM HUD + steering wheel display + track map.
import { CAR } from './physics.js';
import { drawDamage, damageLevel } from './damage.js';
import { COMPOUNDS } from './pitlane.js';

const tyreChip = c => `<span class="tyre" style="--tc:${COMPOUNDS[c].color}">${COMPOUNDS[c].letter}</span>`;

export function fmtTime(t) {
  if (!t || !isFinite(t)) return '--:--.---';
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(3)}`;
}

export class HUD {
  constructor(track) {
    this.track = track;
    this.el = document.getElementById('hud');
    this.$ = id => document.getElementById(id);
    this.leds = this.$('leds');
    for (let i = 0; i < 15; i++) { const d = document.createElement('i'); this.leds.appendChild(d); }
    this.ledEls = [...this.leds.children];
    this.map = this.$('map');
    this.mapCtx = this.map.getContext('2d');
    this.buildMap();
    this.msgTimer = 0;
    this.lastDisp = 0;
  }

  buildMap() {
    const tr = this.track;
    let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
    for (let i = 0; i < tr.n; i++) { minX = Math.min(minX, tr.px[i]); maxX = Math.max(maxX, tr.px[i]); minZ = Math.min(minZ, tr.pz[i]); maxZ = Math.max(maxZ, tr.pz[i]); }
    const W = this.map.width, H = this.map.height, pad = 12;
    const sc = Math.min((W - pad * 2) / (maxX - minX), (H - pad * 2) / (maxZ - minZ));
    this.mapT = (x, z) => [pad + (x - minX) * sc + ((W - pad * 2) - (maxX - minX) * sc) / 2, pad + (z - minZ) * sc + ((H - pad * 2) - (maxZ - minZ) * sc) / 2];
    const off = document.createElement('canvas'); off.width = W; off.height = H;
    const c = off.getContext('2d');
    c.lineJoin = 'round';
    c.strokeStyle = 'rgba(0,0,0,0.6)'; c.lineWidth = 7; this.pathTrack(c); c.stroke();
    c.strokeStyle = 'rgba(255,255,255,0.85)'; c.lineWidth = 3; this.pathTrack(c); c.stroke();
    const [sx, sz] = this.mapT(...tr.pointAt(tr.startS).toArray().filter((_, i) => i !== 1));
    c.fillStyle = '#fff'; c.fillRect(sx - 1, sz - 6, 3, 12);
    this.mapBg = off;
  }
  pathTrack(c) {
    const tr = this.track;
    c.beginPath();
    for (let i = 0; i <= tr.n; i += 4) { const k = i % tr.n; const [x, y] = this.mapT(tr.px[k], tr.pz[k]); i ? c.lineTo(x, y) : c.moveTo(x, y); }
    c.closePath();
  }

  message(text, dur = 2.5, cls = '') {
    const m = this.$('msg');
    m.textContent = text; m.className = 'show ' + cls;
    this.msgTimer = dur;
    this.onMessage?.(text, dur, cls);
  }

  update(dt, race, inputSource) {
    const pc = race.player, p = pc.phys;
    const kmh = Math.max(0, Math.round(Math.abs(p.u) * 3.6));
    this.$('speed').textContent = kmh;
    this.$('gear').textContent = p.gear === -1 ? 'R' : p.gear === 0 ? 'N' : p.gear;
    // shift LEDs
    const r = (p.rpm - 9000) / (CAR.shiftUpRpm - 9000);
    const lit = Math.max(0, Math.min(15, Math.round(r * 15)));
    const flash = p.rpm > CAR.shiftUpRpm && (performance.now() / 70 | 0) % 2;
    this.ledEls.forEach((el, i) => { el.className = flash ? 'b' : i < lit ? (i < 5 ? 'g' : i < 10 ? 'r' : 'v') : ''; });
    this.$('rpmbar').style.width = Math.min(100, p.rpm / CAR.maxRpm * 100) + '%';
    this.$('thr').style.height = (p.throttle * 100) + '%';
    this.$('brk').style.height = (p.brake * 100) + '%';
    // DRS
    const drs = this.$('drs');
    drs.className = p.drsOpen ? 'open' : p.drsAvailable ? 'avail' : '';
    // race info
    const total = race.cars.length;
    if (race.opts.mode === 'race') {
      this.$('pos').textContent = `P${pc.pos}`;
      this.$('posTotal').textContent = `/${total}`;
      this.$('lap').textContent = `LAP ${Math.max(1, Math.min(race.totalLaps, pc.lap))}/${race.totalLaps}`;
    } else {
      this.$('pos').textContent = 'PRACTICE';
      this.$('posTotal').textContent = '';
      this.$('lap').textContent = `LAP ${Math.max(1, pc.lap)}`;
    }
    const cur = race.state === 'grid' || pc.lap < 1 ? 0 : race.raceTime - pc.lapStart;
    this.$('curLap').textContent = fmtTime(cur);
    this.$('lastLap').textContent = fmtTime(pc.lastLap);
    this.$('bestLap').textContent = fmtTime(pc.bestLap);
    const g = Math.hypot(p.ax, p.ay) / 9.81;
    this.$('gforce').textContent = g.toFixed(1) + 'G';
    this.$('input').textContent = inputSource;
    // tyres and pit stop status
    const ty = pc.tyre;
    const need = race.opts.mode === 'race' && pc.used.size < 2 && !pc.finished ? '<span class="need">STOP DUE</span>' : '';
    const tyreHtml = `${tyreChip(ty.compound)}${Math.max(0, Math.round((1 - ty.wear) * 100))}%${need}`;
    if (tyreHtml !== this.lastTyre) { this.$('tyre').innerHTML = tyreHtml; this.lastTyre = tyreHtml; }
    this.$('pitinfo').textContent = pc.pit ? 'PIT LANE' : pc.boxRequest ? `BOX THIS LAP · ${pc.boxRequest.toUpperCase()}` : '';
    this.$('pitlim').className = pc.pit && pc.pit.phase !== 'service' ? 'on' : '';
    this.$('assist').textContent = (pc.autopilotOn ? 'AUTOPILOT  ' : race.opts.drive === 'assist' ? 'ASSISTED  ' : '') + [p.abs && 'ABS', p.tc && 'TC', p.autoGear && 'AUTO'].filter(Boolean).join(' ');
    // gap
    const ahead = race.carAhead(pc);
    this.$('gap').textContent = race.opts.mode === 'race' && ahead && !ahead.car.finished && !pc.finished && race.state === 'racing' ? `+${ahead.gapS.toFixed(1)}s to ${ahead.car.name}` : '';
    // standings tower
    if (race.opts.mode === 'race') {
      const rows = race.order.map((c, i) => `<div class="${c.isPlayer ? 'me' : ''}"><b>${i + 1}</b><i style="background:${c.team.base}"></i>${c.name}${c.pit ? ' <span class="pit">PIT</span>' : ''}${tyreChip(c.tyre.compound)}</div>`).join('');
      if (rows !== this.lastTower) { this.$('tower').innerHTML = rows; this.lastTower = rows; }
    } else this.$('tower').innerHTML = '';
    // damage diagram (damage on, and something is broken)
    const D = p.damage, dm = this.$('dmg');
    if (D && damageLevel(D) > 0.02) {
      dm.style.display = 'block';
      const dc = dm.getContext('2d'); dc.clearRect(0, 0, dm.width, dm.height);
      drawDamage(dc, D, dm.width / 2, dm.height / 2, 28);
    } else if (dm.style.display !== 'none') dm.style.display = 'none';
    // map
    const c = this.mapCtx;
    c.clearRect(0, 0, this.map.width, this.map.height);
    c.drawImage(this.mapBg, 0, 0);
    for (const car of race.cars) {
      const [x, y] = this.mapT(car.phys.x, car.phys.z);
      c.fillStyle = car.isPlayer ? '#ffe600' : car.team.base;
      c.strokeStyle = '#000'; c.lineWidth = 1.5;
      c.beginPath(); c.arc(x, y, car.isPlayer ? 5 : 3.6, 0, Math.PI * 2); c.fill(); c.stroke();
    }
    // messages
    if (this.msgTimer > 0) { this.msgTimer -= dt; if (this.msgTimer <= 0) this.$('msg').className = ''; }
    // start lights overlay
    const sl = this.$('startLights');
    if (race.state === 'grid') {
      sl.style.display = 'flex';
      [...sl.children].forEach((d, i) => d.className = i < race.lightsOn ? 'on' : '');
    } else sl.style.display = 'none';
  }

  // in-car steering wheel display (also visible in VR)
  drawWheel(model, race, dt) {
    this.lastDisp += dt;
    if (this.lastDisp < 1 / 20) return;
    this.lastDisp = 0;
    const { ctx, tex, canvas } = model.display;
    const pc = race.player, p = pc.phys;
    const W = canvas.width, H = canvas.height;
    ctx.fillStyle = '#05070a'; ctx.fillRect(0, 0, W, H);
    // LEDs
    const r = (p.rpm - 9000) / (CAR.shiftUpRpm - 9000);
    const lit = Math.max(0, Math.min(15, Math.round(r * 15)));
    const flash = p.rpm > CAR.shiftUpRpm && (performance.now() / 70 | 0) % 2;
    for (let i = 0; i < 15; i++) {
      ctx.fillStyle = flash ? '#3aa0ff' : i < lit ? (i < 5 ? '#18e05a' : i < 10 ? '#ff2a2a' : '#b44cff') : '#1a1d22';
      ctx.beginPath(); ctx.arc(14 + i * 16.3, 12, 6, 0, Math.PI * 2); ctx.fill();
    }
    // gear
    ctx.fillStyle = '#fff'; ctx.font = 'bold 74px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(p.gear === -1 ? 'R' : p.gear === 0 ? 'N' : String(p.gear), W / 2, 76);
    ctx.font = 'bold 30px Arial';
    ctx.textAlign = 'left'; ctx.fillText(String(Math.max(0, Math.round(p.u * 3.6))), 10, 70);
    ctx.font = '14px Arial'; ctx.fillStyle = '#9aa'; ctx.fillText('KM/H', 12, 96);
    ctx.textAlign = 'right'; ctx.fillStyle = '#fff'; ctx.font = 'bold 26px Arial';
    ctx.fillText(race.opts.mode === 'race' ? 'P' + pc.pos : 'PR', W - 10, 70);
    ctx.font = '14px Arial'; ctx.fillStyle = '#9aa';
    ctx.fillText(race.opts.mode === 'race' ? `L${Math.max(1, Math.min(race.totalLaps, pc.lap))}/${race.totalLaps}` : `L${Math.max(1, pc.lap)}`, W - 12, 96);
    // lap time
    const cur = race.state === 'grid' || pc.lap < 1 ? 0 : race.raceTime - pc.lapStart;
    ctx.textAlign = 'center'; ctx.fillStyle = '#fff'; ctx.font = 'bold 22px monospace';
    ctx.fillText(fmtTime(cur), W / 2, 130);
    // DRS
    ctx.fillStyle = p.drsOpen ? '#18e05a' : p.drsAvailable ? '#ffd000' : '#222';
    ctx.fillRect(8, 116, 46, 26);
    ctx.fillStyle = p.drsOpen || p.drsAvailable ? '#000' : '#555'; ctx.font = 'bold 15px Arial'; ctx.fillText('DRS', 31, 130);
    // delta to best
    if (pc.lastLap) { ctx.fillStyle = '#9aa'; ctx.font = '13px Arial'; ctx.textAlign = 'right'; ctx.fillText('LAST ' + fmtTime(pc.lastLap), W - 8, 150); }
    // tyre compound + life, pit limiter / box call
    const cp = COMPOUNDS[pc.tyre.compound];
    ctx.strokeStyle = cp.color; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(18, 151, 7, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.font = 'bold 9px Arial'; ctx.textAlign = 'center'; ctx.fillText(cp.letter, 18, 152);
    ctx.textAlign = 'left'; ctx.font = '13px Arial'; ctx.fillStyle = '#9aa'; ctx.fillText(Math.max(0, Math.round((1 - pc.tyre.wear) * 100)) + '%', 30, 152);
    if (pc.pit || pc.boxRequest) {
      ctx.fillStyle = pc.pit ? ((performance.now() / 250 | 0) % 2 ? '#3aa0ff' : '#1a4c80') : '#3aa0ff';
      ctx.fillRect(66, 116, 64, 26);
      ctx.fillStyle = '#000'; ctx.font = 'bold 15px Arial'; ctx.textAlign = 'center'; ctx.fillText(pc.pit ? 'PIT' : 'BOX', 98, 130);
    }
    // damage, small, under the lap time (also seen in VR)
    if (p.damage && damageLevel(p.damage) > 0.02) drawDamage(ctx, p.damage, W / 2, 150, 4.2);
    tex.needsUpdate = true;
  }

  showResults(race, onClose) {
    const el = this.$('results');
    const rows = race.classification();
    const winner = rows[0];
    el.querySelector('tbody').innerHTML = rows.map((c, i) => {
      const total = c.finishTime + c.penalty, wTotal = winner.finishTime + winner.penalty;
      let gap = i === 0 ? fmtTime(total) : c.finished ? '+' + (total - wTotal).toFixed(3) : 'running';
      if (c.penalty) gap += ` <small style="color:#ffd000">(+${c.penalty}s, no stop)</small>`;
      return `<tr class="${c.isPlayer ? 'me' : ''}"><td>${i + 1}</td><td><i style="background:${c.team.base}"></i>${c.name}</td><td>${c.team.name}</td><td>${gap}</td><td>${fmtTime(c.bestLap)}</td><td>${c.stops}</td></tr>`;
    }).join('');
    el.style.display = 'flex';
    el.querySelector('button').onclick = () => { el.style.display = 'none'; onClose(); };
  }
}
