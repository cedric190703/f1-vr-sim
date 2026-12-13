// Synthesised audio: turbo-hybrid V6 engine, tyres, wind, kerbs, impacts, nearby opponents, the crowd.
export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.others = [];
  }

  start() {
    if (this.ctx) { this.ctx.resume(); return; }
    const ctx = this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.master = ctx.createGain(); this.master.gain.value = 0.55;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4;
    this.master.connect(comp).connect(ctx.destination);
    this.noiseBuf = this.makeNoise(2);
    this.engineWave = this.makeEngineWave();

    // ---- player engine ----
    const e = this.engine = this.makeEngineVoice(this.master, 1);
    // turbo / MGU-H whine
    e.turbo = ctx.createOscillator(); e.turbo.type = 'sine';
    e.turboGain = ctx.createGain(); e.turboGain.gain.value = 0;
    e.turbo.connect(e.turboGain).connect(this.master); e.turbo.start();

    // ---- tyre squeal ----
    const sq = ctx.createBufferSource(); sq.buffer = this.noiseBuf; sq.loop = true;
    const sqf = ctx.createBiquadFilter(); sqf.type = 'bandpass'; sqf.frequency.value = 1100; sqf.Q.value = 6;
    const sqf2 = ctx.createBiquadFilter(); sqf2.type = 'peaking'; sqf2.frequency.value = 2400; sqf2.gain.value = 12; sqf2.Q.value = 4;
    this.squealGain = ctx.createGain(); this.squealGain.gain.value = 0;
    sq.connect(sqf).connect(sqf2).connect(this.squealGain).connect(this.master); sq.start();
    this.squealFilter = sqf;
    // ---- wind ----
    const wn = ctx.createBufferSource(); wn.buffer = this.noiseBuf; wn.loop = true;
    const wf = ctx.createBiquadFilter(); wf.type = 'lowpass'; wf.frequency.value = 600;
    this.windGain = ctx.createGain(); this.windGain.gain.value = 0;
    wn.connect(wf).connect(this.windGain).connect(this.master); wn.start();
    this.windFilter = wf;
    // ---- kerb rumble ----
    this.kerbOsc = ctx.createOscillator(); this.kerbOsc.type = 'square';
    const kf = ctx.createBiquadFilter(); kf.type = 'lowpass'; kf.frequency.value = 180;
    this.kerbGain = ctx.createGain(); this.kerbGain.gain.value = 0;
    this.kerbOsc.connect(kf).connect(this.kerbGain).connect(this.master); this.kerbOsc.start();
    // ---- surface (gravel/grass) noise ----
    const gn = ctx.createBufferSource(); gn.buffer = this.noiseBuf; gn.loop = true;
    const gf = ctx.createBiquadFilter(); gf.type = 'bandpass'; gf.frequency.value = 400; gf.Q.value = 0.7;
    this.gravelGain = ctx.createGain(); this.gravelGain.gain.value = 0;
    gn.connect(gf).connect(this.gravelGain).connect(this.master); gn.start();

    this.makeCrowd();

    // ---- opponents (3 nearest, spatialised) ----
    for (let i = 0; i < 3; i++) {
      const pan = ctx.createPanner();
      pan.panningModel = 'HRTF'; pan.distanceModel = 'inverse'; pan.refDistance = 6; pan.rolloffFactor = 1.3; pan.maxDistance = 400;
      pan.connect(this.master);
      const v = this.makeEngineVoice(pan, 0.55);
      v.pan = pan;
      this.others.push(v);
    }
  }

  // ---- crowd: a murmur that swells into a roar, applause, air horns and whistles, from the nearest stand ----
  makeCrowd() {
    const ctx = this.ctx;
    const pan = this.crowdPan = ctx.createPanner();
    pan.panningModel = 'equalpower'; pan.distanceModel = 'inverse'; pan.refDistance = 30; pan.rolloffFactor = 1.1; pan.maxDistance = 2000;
    this.crowdOut = ctx.createGain(); this.crowdOut.gain.value = 0;
    this.crowdOut.connect(pan).connect(this.master);
    // voices: noise through three vocal formants, each slowly swelling on its own (thousands of people talking)
    this.crowdF = [[380, 1.1, 0.5], [950, 1.3, 0.35], [2300, 2.2, 0.16]].map(([f, q, g], k) => {
      const src = ctx.createBufferSource(); src.buffer = this.noiseBuf; src.loop = true;
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = q;
      const amp = ctx.createGain(); amp.gain.value = g;
      const lfo = ctx.createOscillator(); lfo.frequency.value = 0.21 + k * 0.17;
      const depth = ctx.createGain(); depth.gain.value = g * 0.35; lfo.connect(depth).connect(amp.gain); lfo.start();
      src.connect(bp).connect(amp).connect(this.crowdOut); src.start(0, Math.random() * 2);
      return { bp, f };
    });
    // applause: a loop of thousands of short hand claps
    const sr = ctx.sampleRate, len = sr * 3, buf = ctx.createBuffer(1, len, sr), d = buf.getChannelData(0);
    for (let k = 0; k < 3 * 900; k++) {
      const at = (Math.random() * len) | 0, a = 0.15 + Math.random() * 0.85, dur = (0.004 + Math.random() * 0.006) * sr;
      for (let i = 0; i < dur && at + i < len; i++) d[at + i] += (Math.random() * 2 - 1) * a * Math.exp(-i / (dur * 0.3));
    }
    const ap = ctx.createBufferSource(); ap.buffer = buf; ap.loop = true;
    const hp = ctx.createBiquadFilter(); hp.type = 'bandpass'; hp.frequency.value = 1800; hp.Q.value = 0.6;
    this.clapGain = ctx.createGain(); this.clapGain.gain.value = 0;
    ap.connect(hp).connect(this.clapGain).connect(this.crowdOut); ap.start();
    // far-away circuit ambience, everywhere
    const amb = ctx.createBufferSource(); amb.buffer = this.noiseBuf; amb.loop = true;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 700;
    this.ambGain = ctx.createGain(); this.ambGain.gain.value = 0;
    amb.connect(lp).connect(this.ambGain).connect(this.master); amb.start();
  }

  // level 0..1 (calm → roaring), pos: the nearest stand
  crowd(level, pos) {
    if (!this.ctx || !this.crowdOut) return;
    const t = this.ctx.currentTime;
    this.crowdOut.gain.setTargetAtTime(0.1 + 0.6 * level, t, level > this.crowdLevel ? 0.25 : 1.2);
    this.clapGain.gain.setTargetAtTime(Math.max(0, level - 0.35) * 1.1, t, 0.4);
    this.crowdF.forEach(v => v.bp.frequency.setTargetAtTime(v.f * (1 + 0.35 * level), t, 0.5));
    this.ambGain.gain.setTargetAtTime(0.012 + 0.02 * level, t, 1);
    this.crowdLevel = level;
    if (pos && this.crowdPan.positionX) {
      this.crowdPan.positionX.setTargetAtTime(pos.x, t, 0.3); this.crowdPan.positionY.setTargetAtTime(pos.y, t, 0.3); this.crowdPan.positionZ.setTargetAtTime(pos.z, t, 0.3);
    }
  }

  // an air horn (two detuned reeds) or a whistle, from the crowd
  crowdCall(kind = 'horn', delay = 0) {
    if (!this.ctx || !this.crowdOut) return;
    const ctx = this.ctx, t = ctx.currentTime + delay;
    const g = ctx.createGain(); g.connect(this.crowdOut);
    if (kind === 'horn') {
      const dur = 0.5 + Math.random() * 0.7, f = 380 + Math.random() * 120;
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.09, t + 0.03); g.gain.setValueAtTime(0.09, t + dur); g.gain.exponentialRampToValueAtTime(0.001, t + dur + 0.15);
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2200; lp.connect(g);
      for (const k of [1, 1.26]) { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f * k; o.connect(lp); o.start(t); o.stop(t + dur + 0.2); }
    } else {
      const dur = 0.35 + Math.random() * 0.4, f = 2500 + Math.random() * 700;
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.05, t + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      const o = ctx.createOscillator(); o.frequency.value = f;
      const vib = ctx.createOscillator(); vib.frequency.value = 28; const vd = ctx.createGain(); vd.gain.value = 120; vib.connect(vd).connect(o.frequency);
      o.connect(g); o.start(t); o.stop(t + dur + 0.05); vib.start(t); vib.stop(t + dur + 0.05);
    }
  }

  makeNoise(sec) {
    const ctx = this.ctx, len = ctx.sampleRate * sec;
    const b = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }

  // harmonic recipe: fundamental = crank rotation; V6 firing order emphasises 3rd, 6th, 9th...
  makeEngineWave() {
    const N = 48;
    const re = new Float32Array(N), im = new Float32Array(N);
    for (let h = 1; h < N; h++) {
      let a = 0.18 / h;
      if (h % 3 === 0) a = 1.0 / Math.pow(h / 3, 0.75);
      if (h % 6 === 0) a *= 1.15;
      if (h === 1 || h === 2) a = 0.12;
      if (h % 3 === 1 || h % 3 === 2) a += 0.05 * Math.sin(h * 1.7) ** 2;
      re[h] = 0; im[h] = a * (h % 2 ? 1 : -1);
    }
    return this.ctx.createPeriodicWave(re, im, { disableNormalization: false });
  }

  makeEngineVoice(dest, level) {
    const ctx = this.ctx;
    const v = {};
    v.o1 = ctx.createOscillator(); v.o1.setPeriodicWave(this.engineWave);
    v.o2 = ctx.createOscillator(); v.o2.setPeriodicWave(this.engineWave); v.o2.detune.value = 9;
    v.sub = ctx.createOscillator(); v.sub.type = 'sawtooth';
    const g1 = ctx.createGain(); g1.gain.value = 0.5;
    const g2 = ctx.createGain(); g2.gain.value = 0.35;
    const gs = ctx.createGain(); gs.gain.value = 0.18;
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) { const x = i / 512 - 1; curve[i] = Math.tanh(x * 2.6); }
    shaper.curve = curve; shaper.oversample = '2x';
    v.filter = ctx.createBiquadFilter(); v.filter.type = 'lowpass'; v.filter.Q.value = 1.2;
    v.body = ctx.createBiquadFilter(); v.body.type = 'peaking'; v.body.frequency.value = 900; v.body.Q.value = 1; v.body.gain.value = 5;
    // intake/exhaust rasp
    const n = ctx.createBufferSource(); n.buffer = this.noiseBuf; n.loop = true;
    v.noiseF = ctx.createBiquadFilter(); v.noiseF.type = 'bandpass'; v.noiseF.Q.value = 2.5;
    v.noiseG = ctx.createGain(); v.noiseG.gain.value = 0;
    n.connect(v.noiseF).connect(v.noiseG);
    v.out = ctx.createGain(); v.out.gain.value = 0;
    v.o1.connect(g1).connect(shaper); v.o2.connect(g2).connect(shaper); v.sub.connect(gs).connect(shaper);
    shaper.connect(v.filter).connect(v.body).connect(v.out);
    v.noiseG.connect(v.out);
    v.out.connect(dest);
    v.level = level;
    v.o1.start(); v.o2.start(); v.sub.start(); n.start();
    return v;
  }

  setVoice(v, rpm, throttle, t) {
    const f = rpm / 60;
    const k = 0.03;
    v.o1.frequency.setTargetAtTime(f, t, k);
    v.o2.frequency.setTargetAtTime(f, t, k);
    v.sub.frequency.setTargetAtTime(f * 1.5, t, k);
    v.filter.frequency.setTargetAtTime(700 + rpm * 0.38 + throttle * 2600, t, 0.05);
    v.body.frequency.setTargetAtTime(400 + rpm * 0.08, t, 0.05);
    v.noiseF.frequency.setTargetAtTime(f * 6, t, k);
    v.noiseG.gain.setTargetAtTime(0.05 + throttle * 0.12, t, 0.05);
    v.out.gain.setTargetAtTime(v.level * (0.22 + throttle * 0.55 + rpm / 12500 * 0.25), t, 0.04);
  }

  update(dt, car, listener, others, inCockpit) {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    this.setVoice(this.engine, car.rpm, car.throttle, t);
    // cockpit: muffled by helmet; outside: brighter
    if (inCockpit) this.engine.filter.frequency.setTargetAtTime(500 + car.rpm * 0.3 + car.throttle * 1800, t, 0.05);
    this.engine.turbo.frequency.setTargetAtTime(2600 + car.rpm * 0.55, t, 0.08);
    this.engine.turboGain.gain.setTargetAtTime(0.008 + car.throttle * 0.012 * (car.rpm / 12000), t, 0.1);
    // lift-off pops
    if (this.lastThrottle > 0.7 && car.throttle < 0.2 && car.rpm > 9000) this.pops = 0.35;
    this.lastThrottle = car.throttle;
    if (this.pops > 0) { this.pops -= dt; if (Math.random() < dt * 30) this.burst(0.18, 120 + Math.random() * 300, 0.03); }

    let slide = 0;
    for (const w of car.wheels) slide = Math.max(slide, w.slide);
    const onGravel = car.wheels.some(w => w.surface >= 2 && w.surface <= 3);
    this.squealGain.gain.setTargetAtTime(onGravel ? 0 : Math.min(0.35, Math.max(0, slide - 0.15) * 0.4), t, 0.05);
    this.squealFilter.frequency.setTargetAtTime(900 + Math.random() * 250, t, 0.02);
    const sp = Math.abs(car.u);
    this.windGain.gain.setTargetAtTime(Math.min(0.5, sp * sp * 0.00003), t, 0.1);
    this.windFilter.frequency.setTargetAtTime(300 + sp * 18, t, 0.1);
    this.kerbOsc.frequency.setTargetAtTime(Math.max(20, sp / 0.9), t, 0.02);
    this.kerbGain.gain.setTargetAtTime(car.onKerb && sp > 5 ? 0.25 : 0, t, 0.02);
    this.gravelGain.gain.setTargetAtTime(onGravel && sp > 2 ? Math.min(0.4, sp * 0.015) : 0, t, 0.05);
    if (car.justShifted) { this.burst(0.12, 300, 0.04); car.justShifted = 0; }

    // listener
    const L = this.ctx.listener;
    if (L.positionX) {
      L.positionX.setTargetAtTime(listener.pos.x, t, 0.02); L.positionY.setTargetAtTime(listener.pos.y, t, 0.02); L.positionZ.setTargetAtTime(listener.pos.z, t, 0.02);
      L.forwardX.setTargetAtTime(listener.fwd.x, t, 0.02); L.forwardY.setTargetAtTime(listener.fwd.y, t, 0.02); L.forwardZ.setTargetAtTime(listener.fwd.z, t, 0.02);
      L.upX.value = 0; L.upY.value = 1; L.upZ.value = 0;
    }
    // nearest opponents
    for (let i = 0; i < this.others.length; i++) {
      const v = this.others[i], o = others[i];
      if (!o) { v.out.gain.setTargetAtTime(0, t, 0.1); continue; }
      this.setVoice(v, o.rpm, o.throttle, t);
      if (v.pan.positionX) {
        v.pan.positionX.setTargetAtTime(o.x, t, 0.03); v.pan.positionY.setTargetAtTime(o.y + 0.6, t, 0.03); v.pan.positionZ.setTargetAtTime(o.z, t, 0.03);
      }
    }
  }

  impact(strength) {
    if (!this.ctx) return;
    this.burst(Math.min(1, strength * 0.08), 180, 0.25);
  }

  burst(gain, freq, dur) {
    const ctx = this.ctx, t = ctx.currentTime;
    const s = ctx.createBufferSource(); s.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq * 6;
    const g = ctx.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f).connect(g).connect(this.master);
    s.start(t, Math.random()); s.stop(t + dur + 0.05);
  }

  beep(freq = 880, dur = 0.25, gain = 0.25) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.frequency.value = freq; o.type = 'sine';
    const g = ctx.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.master); o.start(t); o.stop(t + dur + 0.05);
  }

  // pneumatic wheel gun: a buzzing burst
  gun(gain) {
    if (!this.ctx || gain < 0.01) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const s = ctx.createBufferSource(); s.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 2400; f.Q.value = 1.2;
    const am = ctx.createGain(); am.gain.value = 0.5;
    const lfo = ctx.createOscillator(); lfo.type = 'square'; lfo.frequency.value = 58 + Math.random() * 10;
    const depth = ctx.createGain(); depth.gain.value = 0.5; lfo.connect(depth).connect(am.gain);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(gain * 0.6, t + 0.015);
    g.gain.setValueAtTime(gain * 0.6, t + 0.24); g.gain.exponentialRampToValueAtTime(0.001, t + 0.34);
    s.connect(f).connect(am).connect(g).connect(this.master);
    s.start(t, Math.random()); s.stop(t + 0.4); lfo.start(t); lfo.stop(t + 0.4);
  }
  // air jack / metal clunk
  clunk(gain) { if (this.ctx && gain > 0.01) this.burst(gain * 0.45, 240, 0.14); }

  setMuted(m) { if (this.master) this.master.gain.value = m ? 0 : 0.55; }
}
