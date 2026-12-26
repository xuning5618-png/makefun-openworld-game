// Aurora Archipelago — layered synthesized audio: pad music, wind/water
// ambience, footsteps, skiff hum and one-shot chimes. All WebAudio, no assets.
(function () {
  'use strict';
  let ctx = null, master = null, musicGain = null, ambGain = null, engine = null, engineGain = null;
  let muted = false, chordTimer = 0, chordIdx = 0;
  const CHORDS = [ // gentle aurora pads: Am7 Fmaj7 Cmaj7 G6 (Hz)
    [220.0, 261.63, 329.63, 392.0],
    [174.61, 220.0, 261.63, 329.63],
    [196.0, 246.94, 293.66, 392.0],
    [164.81, 220.0, 261.63, 329.63],
  ];
  function init() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      master = ctx.createGain(); master.gain.value = muted ? 0 : 0.8; master.connect(ctx.destination);
      musicGain = ctx.createGain(); musicGain.gain.value = 0.16; musicGain.connect(master);
      ambGain = ctx.createGain(); ambGain.gain.value = 0.05; ambGain.connect(master);
      // Wind / water: looped filtered noise with slow LFO.
      const len = ctx.sampleRate * 2, buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = buf.getChannelData(0); let last = 0;
      for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; last = (last + 0.03 * w) / 1.03; d[i] = last * 3.2; }
      const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
      const filt = ctx.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = 480;
      const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07;
      const lfoG = ctx.createGain(); lfoG.gain.value = 190;
      lfo.connect(lfoG); lfoG.connect(filt.frequency);
      src.connect(filt); filt.connect(ambGain); src.start(); lfo.start();
      // Skiff engine hum (gain driven by speed).
      engine = ctx.createOscillator(); engine.type = 'sawtooth'; engine.frequency.value = 55;
      const ef = ctx.createBiquadFilter(); ef.type = 'lowpass'; ef.frequency.value = 320;
      engineGain = ctx.createGain(); engineGain.gain.value = 0;
      engine.connect(ef); ef.connect(engineGain); engineGain.connect(master); engine.start();
    } catch (e) { ctx = null; }
  }
  function pad(freq, t, dur) {
    const o = ctx.createOscillator(), o2 = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'triangle'; o.frequency.value = freq;
    o2.type = 'sine'; o2.frequency.value = freq * 2.001;
    const g2 = ctx.createGain(); g2.gain.value = 0.25;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.5, t + dur * 0.35);
    g.gain.linearRampToValueAtTime(0, t + dur);
    o.connect(g); o2.connect(g2); g2.connect(g); g.connect(musicGain);
    o.start(t); o2.start(t); o.stop(t + dur + 0.1); o2.stop(t + dur + 0.1);
  }
  function tone(freq, dur, type, vol, slideTo, delay) {
    if (!ctx) return;
    const t = ctx.currentTime + (delay || 0);
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(vol || 0.2, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.05);
  }
  function noiseBurst(dur, freq, vol) {
    if (!ctx) return;
    const len = Math.floor(ctx.sampleRate * dur), buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource(); src.buffer = buf;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq;
    const g = ctx.createGain(); g.gain.value = vol;
    src.connect(f); f.connect(g); g.connect(master); src.start();
  }
  window.OW_AUDIO = {
    init,
    update(dt, opts) {
      if (!ctx) return;
      chordTimer -= dt;
      if (chordTimer <= 0) {
        chordTimer = 6.4;
        const t = ctx.currentTime + 0.05;
        for (const f of CHORDS[chordIdx % CHORDS.length]) pad(f, t, 7.2);
        chordIdx++;
      }
      if (engineGain) {
        const target = opts && opts.riding ? 0.05 + Math.min(0.09, (opts.speed || 0) * 0.0028) : 0;
        engineGain.gain.setTargetAtTime(target, ctx.currentTime, 0.12);
        engine.frequency.setTargetAtTime(52 + (opts ? opts.speed || 0 : 0) * 2.6, ctx.currentTime, 0.12);
      }
      if (ambGain) ambGain.gain.setTargetAtTime(opts && opts.onWater ? 0.09 : 0.045, ctx.currentTime, 0.4);
    },
    step(onWater) { noiseBurst(0.09, onWater ? 900 : 380, 0.10); },
    jump() { tone(320, 0.22, 'sine', 0.12, 560); },
    land() { noiseBurst(0.12, 240, 0.14); },
    shard(n) { const base = 660 * Math.pow(1.122, n || 0); tone(base, 0.5, 'sine', 0.22); tone(base * 1.5, 0.7, 'sine', 0.16, null, 0.07); tone(base * 2, 0.9, 'triangle', 0.10, null, 0.14); },
    blip() { tone(880, 0.08, 'square', 0.05); },
    gate() { tone(523.25, 0.4, 'triangle', 0.2); tone(783.99, 0.6, 'triangle', 0.2, null, 0.12); },
    quest() { [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, 0.7, 'triangle', 0.2, null, i * 0.13)); },
    beacon() { [392, 523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => tone(f, 1.6, 'sine', 0.22, null, i * 0.22)); noiseBurst(1.2, 2400, 0.05); },
    board() { tone(196, 0.3, 'triangle', 0.18, 294); },
    discover() { tone(739.99, 0.5, 'sine', 0.14); tone(1108.7, 0.8, 'sine', 0.10, null, 0.1); },
    toggleMute() { muted = !muted; if (master) master.gain.value = muted ? 0 : 0.8; return muted; },
    get muted() { return muted; },
  };
})();
