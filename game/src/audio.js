// Aurora Archipelago — layered synthesized audio: pad music, regional
// ambience (wind / waves / birds / gulls / crickets / chimes), footsteps,
// skiff hum and one-shot chimes. All WebAudio, no assets, no network.
//
// Interface (existing names unchanged; all calls safe before init()):
//   init()  update(dt, {riding, speed, onWater, region?, night?})
//   setAmbience(regionId, night01)   // NEW: region + 0(day)..1(night)
//   step(onWaterBool | 'grass'|'sand'|'rock'|'snow'|'water'|'wood')
//   footstep(surface)                // NEW alias, same surfaces
//   splash(intensity01)  windGust(intensity01)  chime(n?)   // NEW
//   bird()  gull()  cricket()                               // NEW one-shots
//   jump() land() shard(n) blip() gate() quest() beacon() board() discover()
//   toggleMute() -> muted,  muted getter
// regionId accepts landmark ids (village/lighthouse/snowpeak/sakura/
// ruins/falls/windmill/shrine/wreck), biome names (meadow/desert/snow/
// rock/sand) and 'water'/'sea'; unknown ids fall back to meadow.
// If setAmbience is never called, defaults are meadow + daytime and
// update()'s onWater flag still drives the wave layer.
(function () {
  'use strict';
  let ctx = null, master = null, musicGain = null, ambGain = null, sfxGain = null;
  let delaySend = null, noiseBuf = null;
  let windFilter = null, windGain = null, waveFilter = null, waveGain = null, waveBase = 0.02;
  let engine = null, engineGain = null;
  let muted = false, chordTimer = 0, chordIdx = 0, pluckTimer = 3;
  let birdTimer = 6, gullTimer = 11, cricketTimer = 2, chimeTimer = 14, gustTimer = 18;
  let stepSide = 1;
  const amb = { region: 'meadow', night: 0 };

  // Am–F–C–G, two passes with richer voicings (bass root + 4 pad tones).
  const CHORDS = [
    [110.0, 220.0, 261.63, 329.63, 493.88], // Am9
    [87.31, 174.61, 220.0, 261.63, 329.63], // Fmaj7
    [130.81, 196.0, 261.63, 329.63, 587.33], // Cmaj9
    [98.0, 196.0, 246.94, 293.66, 392.0],   // G6
    [110.0, 164.81, 261.63, 392.0, 493.88], // Am7 (open)
    [87.31, 174.61, 261.63, 329.63, 392.0], // Fmaj9
    [130.81, 164.81, 246.94, 329.63, 392.0], // Cmaj7
    [98.0, 146.83, 246.94, 392.0, 440.0],   // G add9
  ];
  const PLUCK_SCALE = [440, 523.25, 587.33, 659.25, 783.99, 880];
  // Per-region ambience: wind filter/gain, wave level, wildlife rates
  // (mean seconds between calls; 0 = never), chime/gust propensity.
  const REGIONS = {
    village:    { wind: 420, windG: 0.030, wave: 0.012, bird: 9,  gull: 40, cricket: 1.6, chime: 16, gust: 0 },
    meadow:     { wind: 480, windG: 0.040, wave: 0.010, bird: 7,  gull: 0,  cricket: 1.3, chime: 0,  gust: 55 },
    windmill:   { wind: 640, windG: 0.055, wave: 0.014, bird: 10, gull: 0,  cricket: 2.2, chime: 0,  gust: 26 },
    sakura:     { wind: 400, windG: 0.032, wave: 0.010, bird: 6,  gull: 0,  cricket: 1.8, chime: 11, gust: 0 },
    shrine:     { wind: 440, windG: 0.036, wave: 0.030, bird: 9,  gull: 22, cricket: 2.0, chime: 9,  gust: 0 },
    desert:     { wind: 720, windG: 0.052, wave: 0.006, bird: 26, gull: 0,  cricket: 3.2, chime: 0,  gust: 20 },
    ruins:      { wind: 680, windG: 0.050, wave: 0.008, bird: 20, gull: 0,  cricket: 2.6, chime: 0,  gust: 24 },
    snow:       { wind: 900, windG: 0.070, wave: 0.004, bird: 0,  gull: 0,  cricket: 0,   chime: 0,  gust: 13 },
    snowpeak:   { wind: 980, windG: 0.078, wave: 0.003, bird: 0,  gull: 0,  cricket: 0,   chime: 22, gust: 11 },
    rock:       { wind: 820, windG: 0.062, wave: 0.040, bird: 0,  gull: 16, cricket: 0,   chime: 0,  gust: 15 },
    lighthouse: { wind: 860, windG: 0.066, wave: 0.055, bird: 0,  gull: 9,  cricket: 0,   chime: 0,  gust: 16 },
    falls:      { wind: 520, windG: 0.040, wave: 0.075, bird: 11, gull: 0,  cricket: 1.7, chime: 18, gust: 0 },
    wreck:      { wind: 560, windG: 0.046, wave: 0.060, bird: 0,  gull: 8,  cricket: 0,   chime: 0,  gust: 30 },
    sand:       { wind: 540, windG: 0.042, wave: 0.052, bird: 0,  gull: 14, cricket: 0,   chime: 0,  gust: 34 },
    water:      { wind: 600, windG: 0.048, wave: 0.085, bird: 0,  gull: 12, cricket: 0,   chime: 0,  gust: 28 },
  };
  REGIONS.sea = REGIONS.water;
  const preset = () => REGIONS[amb.region] || REGIONS.meadow;
  const clamp01 = v => Math.max(0, Math.min(1, +v || 0));

  function makeNoise() {
    const len = ctx.sampleRate * 2, buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0); let last = 0;
    for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; last = (last + 0.03 * w) / 1.03; d[i] = last * 3.2; }
    return buf;
  }
  function noiseLoop(filterType, freq, q) {
    const src = ctx.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
    src.playbackRate.value = 0.85 + Math.random() * 0.3;
    const f = ctx.createBiquadFilter(); f.type = filterType; f.frequency.value = freq; f.Q.value = q || 0.6;
    const g = ctx.createGain(); g.gain.value = 0;
    src.connect(f); f.connect(g); g.connect(ambGain); src.start();
    return { src, f, g };
  }
  function lfo(rate, depth, param) {
    const o = ctx.createOscillator(); o.frequency.value = rate;
    const g = ctx.createGain(); g.gain.value = depth;
    o.connect(g); g.connect(param); o.start();
    return o;
  }

  function init() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
      master = ctx.createGain(); master.gain.value = muted ? 0 : 0.8;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -18; comp.ratio.value = 5; comp.attack.value = 0.01; comp.release.value = 0.24;
      master.connect(comp); comp.connect(ctx.destination);
      musicGain = ctx.createGain(); musicGain.gain.value = 0.15; musicGain.connect(master);
      ambGain = ctx.createGain(); ambGain.gain.value = 1; ambGain.connect(master);
      sfxGain = ctx.createGain(); sfxGain.gain.value = 1; sfxGain.connect(master);
      // Dreamy echo send for chimes / shards / fanfares.
      const delay = ctx.createDelay(1); delay.delayTime.value = 0.29;
      const fb = ctx.createGain(); fb.gain.value = 0.34;
      const damp = ctx.createBiquadFilter(); damp.type = 'lowpass'; damp.frequency.value = 2600;
      const wet = ctx.createGain(); wet.gain.value = 0.5;
      delaySend = ctx.createGain(); delaySend.gain.value = 1;
      delaySend.connect(delay); delay.connect(damp); damp.connect(fb); fb.connect(delay);
      delay.connect(wet); wet.connect(master);

      noiseBuf = makeNoise();
      // Wind: lowpassed noise, filter slowly wandering.
      const wind = noiseLoop('lowpass', 480, 0.4);
      windFilter = wind.f; windGain = wind.g;
      lfo(0.07, 170, windFilter.frequency);
      lfo(0.045, 0.012, windGain.gain);
      // Waves: bandpassed noise swelling on a slow LFO (~9s period).
      // The swell is a multiplier stage (0.65 ± 0.35) ahead of the
      // level gain, so it scales with whatever waveBase is set to.
      const wave = noiseLoop('bandpass', 620, 0.5);
      waveFilter = wave.f; waveGain = wave.g;
      const swell = ctx.createGain(); swell.gain.value = 0.65;
      wave.f.disconnect(); wave.f.connect(swell); swell.connect(waveGain);
      lfo(0.11, 0.35, swell.gain);
      lfo(0.09, 190, waveFilter.frequency);
      // Skiff engine hum (gain driven by speed).
      engine = ctx.createOscillator(); engine.type = 'sawtooth'; engine.frequency.value = 55;
      const ef = ctx.createBiquadFilter(); ef.type = 'lowpass'; ef.frequency.value = 320;
      engineGain = ctx.createGain(); engineGain.gain.value = 0;
      engine.connect(ef); ef.connect(engineGain); engineGain.connect(master); engine.start();
      applyAmbience(0.1);
    } catch (e) { ctx = null; }
  }

  function applyAmbience(tc) {
    if (!ctx) return;
    const p = preset(), t = ctx.currentTime, k = tc || 1.2;
    // Night: wind softens a touch, waves carry further, music dims.
    if (windFilter) windFilter.frequency.setTargetAtTime(p.wind * (1 - amb.night * 0.18), t, k);
    if (windGain) windGain.gain.setTargetAtTime(p.windG * (1 - amb.night * 0.25), t, k);
    waveBase = p.wave * (1 + amb.night * 0.35);
    if (waveGain) waveGain.gain.setTargetAtTime(waveBase, t, k);
    if (musicGain) musicGain.gain.setTargetAtTime(0.15 - amb.night * 0.035, t, k);
  }
  function setAmbience(regionId, night01) {
    if (regionId != null) amb.region = String(regionId).toLowerCase();
    if (night01 != null) amb.night = clamp01(night01);
    applyAmbience(1.4);
  }

  function pad(freq, t, dur, vol) {
    const o = ctx.createOscillator(), o2 = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'triangle'; o.frequency.value = freq;
    o2.type = 'sine'; o2.frequency.value = freq * 2.001;
    const g2 = ctx.createGain(); g2.gain.value = 0.22;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol || 0.42, t + dur * 0.38);
    g.gain.linearRampToValueAtTime(0, t + dur);
    o.connect(g); o2.connect(g2); g2.connect(g); g.connect(musicGain);
    o.start(t); o2.start(t); o.stop(t + dur + 0.1); o2.stop(t + dur + 0.1);
  }
  // wet: 0..1 amount of echo send. delay: seconds from now.
  function tone(freq, dur, type, vol, slideTo, delay, wet) {
    if (!ctx) return;
    const t = ctx.currentTime + (delay || 0);
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol || 0.2, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(sfxGain);
    if (wet && delaySend) { const w = ctx.createGain(); w.gain.value = wet; g.connect(w); w.connect(delaySend); }
    o.start(t); o.stop(t + dur + 0.05);
  }
  function noiseBurst(dur, freq, vol, type, delay, slideTo) {
    if (!ctx) return;
    const t = ctx.currentTime + (delay || 0);
    const src = ctx.createBufferSource(); src.buffer = noiseBuf;
    src.playbackRate.value = 0.9 + Math.random() * 0.35;
    const f = ctx.createBiquadFilter(); f.type = type || 'bandpass'; f.frequency.setValueAtTime(freq, t);
    if (slideTo) f.frequency.exponentialRampToValueAtTime(Math.max(40, slideTo), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f); f.connect(g); g.connect(sfxGain);
    src.start(t, Math.random() * 1.2); src.stop(t + dur + 0.05);
  }
  // Brass-ish horn note for quest fanfares.
  function horn(freq, delay, dur, vol) {
    if (!ctx) return;
    const t = ctx.currentTime + (delay || 0);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass';
    f.frequency.setValueAtTime(freq * 2.2, t);
    f.frequency.linearRampToValueAtTime(freq * 4.5, t + dur * 0.4);
    f.frequency.linearRampToValueAtTime(freq * 2.4, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol || 0.16, t + 0.07);
    g.gain.setValueAtTime(vol || 0.16, t + dur * 0.7);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    f.connect(g); g.connect(sfxGain);
    if (delaySend) { const w = ctx.createGain(); w.gain.value = 0.35; g.connect(w); w.connect(delaySend); }
    for (const det of [-4, 3]) {
      const o = ctx.createOscillator(); o.type = 'sawtooth';
      o.frequency.value = freq; o.detune.value = det;
      o.connect(f); o.start(t); o.stop(t + dur + 0.05);
    }
  }

  // ---- wildlife / atmosphere one-shots (also used by the scheduler) ----
  function bird() {
    if (!ctx) return;
    const base = 2400 + Math.random() * 1400, n = 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++)
      tone(base * (1 + Math.random() * 0.18), 0.11, 'sine', 0.035, base * 1.35, i * 0.14, 0.25);
  }
  function gull() {
    if (!ctx) return;
    const base = 1250 + Math.random() * 350;
    tone(base, 0.42, 'sawtooth', 0.028, base * 0.62, 0, 0.4);
    if (Math.random() < 0.6) tone(base * 1.06, 0.34, 'sawtooth', 0.022, base * 0.66, 0.5, 0.4);
  }
  function cricket() {
    if (!ctx) return;
    const base = 4200 + Math.random() * 500;
    for (let i = 0; i < 4; i++) tone(base, 0.045, 'sine', 0.016, null, i * 0.075, 0.15);
  }
  function chime(n) {
    if (!ctx) return;
    const scale = [1567.98, 1760, 2093, 2349.3, 2637]; // G6 A6 C7 D7 E7
    const hits = 2 + Math.floor(Math.random() * 3) + (n ? 1 : 0);
    for (let i = 0; i < hits; i++) {
      const f = scale[Math.floor(Math.random() * scale.length)];
      tone(f, 1.5, 'sine', 0.055, null, i * (0.16 + Math.random() * 0.22), 0.7);
      tone(f * 2.76, 0.5, 'sine', 0.014, null, i * 0.18, 0.5);
    }
  }
  function windGust(intensity) {
    if (!ctx) return;
    const k = intensity == null ? 0.7 : clamp01(intensity);
    noiseBurst(1.6 + k * 1.4, 380, 0.05 + k * 0.11, 'bandpass', 0, 950 + k * 500);
    noiseBurst(1.2 + k, 900, 0.02 + k * 0.04, 'bandpass', 0.25, 420);
  }
  function splash(intensity) {
    if (!ctx) return;
    const k = intensity == null ? 0.6 : clamp01(intensity);
    noiseBurst(0.32 + k * 0.4, 1500, 0.10 + k * 0.16, 'bandpass', 0, 480);
    noiseBurst(0.18, 2600, 0.05 + k * 0.07, 'highpass', 0.03, 1200);
    for (let i = 0; i < 3; i++)
      tone(700 + Math.random() * 700, 0.09, 'sine', 0.03, 320, 0.08 + i * 0.09, 0.3);
  }

  const SURFACES = {
    grass:  { f: 420,  v: 0.085, d: 0.10, type: 'bandpass' },
    meadow: { f: 420,  v: 0.085, d: 0.10, type: 'bandpass' },
    sand:   { f: 900,  v: 0.070, d: 0.13, type: 'bandpass' },
    desert: { f: 900,  v: 0.070, d: 0.13, type: 'bandpass' },
    rock:   { f: 1500, v: 0.075, d: 0.07, type: 'highpass' },
    snow:   { f: 650,  v: 0.095, d: 0.16, type: 'lowpass' },
    wood:   { f: 300,  v: 0.11,  d: 0.09, type: 'bandpass' },
    water:  { f: 950,  v: 0.10,  d: 0.14, type: 'bandpass' },
  };
  function footstep(surface) {
    if (!ctx) return;
    let key = 'grass';
    if (surface === true) key = 'water';
    else if (typeof surface === 'string') key = surface.toLowerCase();
    else if (surface && typeof surface === 'object')
      key = surface.onWater ? 'water' : (surface.surface || surface.biome || 'grass');
    const s = SURFACES[key] || SURFACES.grass;
    stepSide = -stepSide;
    const vary = 1 + stepSide * 0.07 + (Math.random() - 0.5) * 0.16;
    noiseBurst(s.d, s.f * vary, s.v, s.type);
    if (key === 'water') splash(0.25);
    else if (key === 'wood') tone(150 * vary, 0.09, 'sine', 0.05, 95);
    else noiseBurst(0.05, 190 * vary, 0.035, 'lowpass'); // soft heel thump
  }

  window.OW_AUDIO = {
    init, setAmbience, footstep, splash, windGust, chime, bird, gull, cricket,
    update(dt, opts) {
      if (!ctx || !(dt > 0)) return;
      dt = Math.min(dt, 0.25);
      opts = opts || {};
      if (opts.region != null || opts.night != null) setAmbience(opts.region, opts.night);
      const p = preset(), night = amb.night;
      // Chord pad progression.
      chordTimer -= dt;
      if (chordTimer <= 0) {
        chordTimer = 6.4;
        const t = ctx.currentTime + 0.05, chord = CHORDS[chordIdx % CHORDS.length];
        chord.forEach((f, i) => pad(f, t + i * 0.06, 7.6, i === 0 ? 0.30 : 0.40));
        chordIdx++;
      }
      // Sparse dreamy plucks over the pads (rarer, lower at night).
      pluckTimer -= dt;
      if (pluckTimer <= 0) {
        pluckTimer = (night > 0.5 ? 5.5 : 3.2) + Math.random() * 4;
        const f = PLUCK_SCALE[Math.floor(Math.random() * PLUCK_SCALE.length)] * (night > 0.5 ? 0.5 : 1);
        tone(f, 1.4, 'sine', 0.045, null, 0, 0.65);
        if (Math.random() < 0.4) tone(f * 1.5, 1.1, 'sine', 0.028, null, 0.22, 0.65);
      }
      // Regional wildlife / atmosphere scheduler.
      const schedule = (timer, mean, fn) => {
        timer -= dt;
        if (timer <= 0 && mean > 0) { fn(); return mean * (0.45 + Math.random() * 1.1); }
        return Math.max(timer, 0.4);
      };
      if (night < 0.55) birdTimer = schedule(birdTimer, p.bird, bird);
      gullTimer = schedule(gullTimer, p.gull, gull);
      if (night > 0.35) cricketTimer = schedule(cricketTimer, p.cricket, cricket);
      chimeTimer = schedule(chimeTimer, p.chime, () => chime());
      gustTimer = schedule(gustTimer, p.gust, () => windGust(0.45 + Math.random() * 0.5));
      // Engine + wave swell follow the skiff / water.
      if (engineGain) {
        const target = opts.riding ? 0.05 + Math.min(0.09, (opts.speed || 0) * 0.0028) : 0;
        engineGain.gain.setTargetAtTime(target, ctx.currentTime, 0.12);
        engine.frequency.setTargetAtTime(52 + (opts.speed || 0) * 2.6, ctx.currentTime, 0.12);
      }
      if (waveGain) {
        const target = Math.max(waveBase, opts.onWater ? 0.085 : 0) * (opts.riding ? 1.25 : 1);
        waveGain.gain.setTargetAtTime(target, ctx.currentTime, 0.5);
      }
    },
    step: footstep,
    jump() { tone(320, 0.22, 'sine', 0.11, 580, 0, 0.2); noiseBurst(0.08, 700, 0.04, 'bandpass', 0, 1400); },
    land() { noiseBurst(0.13, 230, 0.15, 'lowpass'); tone(95, 0.14, 'sine', 0.07, 60); },
    shard(n) {
      // Dreamy rising arpeggio; each shard starts a step higher.
      const base = 659.25 * Math.pow(1.122, Math.min(n || 0, 8));
      [1, 1.25, 1.5, 2, 2.5].forEach((m, i) =>
        tone(base * m, 1.15 - i * 0.1, 'sine', 0.15 - i * 0.018, null, i * 0.085, 0.75));
      tone(base * 4, 0.8, 'triangle', 0.045, null, 0.36, 0.8);
      noiseBurst(0.5, 4200, 0.025, 'highpass', 0, 7000);
    },
    blip() { tone(880, 0.08, 'square', 0.045, null, 0, 0.15); },
    gate() {
      horn(523.25, 0, 0.42, 0.11); horn(783.99, 0.13, 0.6, 0.11);
      tone(1046.5, 0.8, 'sine', 0.08, null, 0.26, 0.6);
    },
    quest() {
      // Little horn fanfare over a warm chord + sparkle tail.
      [523.25, 659.25, 783.99].forEach((f, i) => horn(f, i * 0.16, 0.5, 0.15));
      horn(1046.5, 0.48, 1.05, 0.17);
      [261.63, 329.63, 392, 523.25].forEach(f => horn(f, 0.48, 1.15, 0.07));
      [1567.98, 2093].forEach((f, i) => tone(f, 1.2, 'sine', 0.05, null, 0.62 + i * 0.14, 0.75));
    },
    beacon() {
      [392, 523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => {
        horn(f, i * 0.24, 1.7, 0.13);
        tone(f * 2, 1.6, 'sine', 0.07, null, i * 0.24, 0.8);
      });
      noiseBurst(1.6, 2400, 0.05, 'bandpass', 0.2, 5200);
      chime(1);
    },
    board() { tone(196, 0.3, 'triangle', 0.16, 294, 0, 0.25); splash(0.35); },
    discover() {
      tone(739.99, 0.6, 'sine', 0.12, null, 0, 0.6);
      tone(1108.7, 0.9, 'sine', 0.09, null, 0.12, 0.65);
      tone(1479.98, 1.1, 'sine', 0.05, null, 0.26, 0.7);
    },
    toggleMute() {
      muted = !muted;
      if (master) master.gain.setTargetAtTime(muted ? 0 : 0.8, ctx.currentTime, 0.03);
      return muted;
    },
    get muted() { return muted; },
    get ambience() { return { region: amb.region, night: amb.night }; },
  };
})();
