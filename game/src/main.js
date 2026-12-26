// Aurora Archipelago: The Ninth Beacon — game state, input, movement,
// quest chain, dialogue, discovery, particles and the main loop.
// An original open-world adventure: cross nine isles on foot and by
// hover-skiff, gather star shards and relight the Ninth Beacon.
//
// ---- game-feel contract for render.js (all fields backward compatible;
// ---- older renderers may ignore every one of them) -------------------
// S.lean        radians, + = bank/lean to the player's right (into a
//               right turn / right strafe). Range about -0.5..0.5.
// S.leanFwd     radians, + = pitch forward (accel / sprint / glide).
// S.squash      + = compressed on landing (scaleY = 1-squash,
//               scaleXZ = 1+squash*0.6), - = stretched on jump.
//               Spring-driven, overshoots both ways, idles with breath.
// S.fovKick     0..1 speed sensation. Suggested focal *= 1 - fovKick*0.13
//               (wider) or dist pullback; a small pullback is already
//               baked into S.cam.dist, so keep the focal change subtle.
// S.camDip      world units, + = camera should sink this much (landing
//               impact), springs back with a slight negative overshoot.
//               NOT baked into cam pitch/dist — render applies it.
// S.camBreath   signed small offset (sprint bob / idle breath). A tiny
//               pitch oscillation is already baked in; apply at most
//               half of this again if you want more.
// S.camBob      signed walk-cycle bob, field only.
// S.camShake    0..1 impact shake amount, decays fast; render may add
//               random screen offset * camShake * ~10px.
// S.camFocus    {x,y,z} lagged look-at point (leads the player by
//               velocity). Render may use it instead of player pos.
// S.skiffBob    wave bob in world units. ALREADY baked into player.y
//               (riding) and skiff.y (parked) — do not add it twice.
// S.skiffRoll   radians, + = bank right. Mirrored to S.skiff.roll.
// S.skiffPitch  radians, + = nose up (acceleration / wave slope).
// S.gliding     bool; S.glideWind / S.wind 0..1 wind intensity trigger
//               for audio / speed-line / scarf effects.
// S.speedNorm   0..1 (speed / 40). S.sprinting, S.exhausted bools.
// S.dialogue.shown  typewriter: chars revealed so far; render should
//               draw text.slice(0, shown). dialogue.done / .progress too.
// Particles keep {x,y,z,vx,vy,vz,life,maxLife,color,size} and may add
// {kind:'dust|foam|spray|streak|confetti|ambient|spark', sub, grav,
// drag, sway, swayFreq, phase, grow}. kind/sub let render pick shapes
// (petal ellipse, foam disc, streak line...); ignoring them is fine.
(function () {
  'use strict';
  const W = window.OW_WORLD, R = window.OW_RENDER, A = window.OW_AUDIO;
  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  // Frame-rate independent exponential approach: the backbone of every
  // smooth curve below (accel, decel, camera lag, lean, FOV...).
  const damp = (cur, target, lambda, dt) => cur + (target - cur) * (1 - Math.exp(-lambda * dt));
  const smoothstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  function wrapAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }
  const params = new URLSearchParams(location.search);
  const shot = params.get('shot');

  const S = {
    mode: 'title', t: 0, elapsed: 0, distance: 0,
    timeOfDay: 0.72, // start in golden late afternoon so the aurora wakes early
    player: { x: 0, z: 78, y: 0, vy: 0, vx: 0, vz: 0, yaw: Math.PI, walkPhase: 0, grounded: true },
    skiff: { x: -6, z: 8, y: 0.4, yaw: Math.PI, roll: 0, pitch: 0, bob: 0 },
    cam: { yaw: Math.PI, pitch: 0.34, dist: 30 }, camMode: 'follow',
    riding: false, moving: false, speed: 0, stamina: 1,
    quest: 0, shards: 0, gatesDone: 0, beaconLit: false,
    dialogue: null, banner: null, tutorial: null, prompt: null,
    mapOpen: false, paused: false,
    discovered: new Set(['village']), regionName: 'Emberwick Village',
    particles: [], questTarget: null, questText: '',
    tutStep: 0, talkedMara: false,
    // ---- game-feel fields (see contract at top of file) ----
    lean: 0, leanFwd: 0, squash: 0,
    fovKick: 0, camDip: 0, camBreath: 0, camBob: 0, camShake: 0,
    camFocus: { x: 0, y: 0, z: 78 },
    skiffBob: 0, skiffRoll: 0, skiffPitch: 0,
    gliding: false, glideWind: 0, wind: 0,
    speedNorm: 0, sprinting: false, exhausted: false,
    airTime: 0, coyote: 0, biome: 'meadow', night: 0,
  };
  S.player.y = Math.max(W.height(S.player.x, S.player.z), 0);
  S.camFocus.y = S.player.y + 4.5;
  const keys = {};
  let ambienceTimer = 0;
  let lastStepPhase = 0, stepSide = 1;

  // ---- internal feel state (not part of the render contract) ----
  const vel = { x: 0, z: 0 };            // horizontal velocity vector
  let prevSpeed = 0, accelAlong = 0;     // smoothed longitudinal accel
  let yawRate = 0;                       // smoothed heading turn rate
  let squashSpring = 0, squashVel = 0;   // landing/jump squash spring
  let dipVel = 0;                        // camera dip spring velocity
  let jumpBuffer = 0, wasGliding = false, glideTime = 0;
  let camTargetYaw = S.cam.yaw, camTargetPitch = S.cam.pitch;
  let camYawSmooth = S.cam.yaw, camPitchSmooth = S.cam.pitch;
  let camTargetDist = 30, dialogueZoom = 0, camManualTimer = 0;
  let wakeAcc = 0, dustAcc = 0, streakAcc = 0, glideTrailAcc = 0;
  let ambientAcc = 0, ambientType = 'pollen', ambientTimer = 0, ambientCount = 0;
  let wasOnWater = false, rippleTimer = 0, blipCounter = 0;
  const scheduled = [];                  // delayed celebration bursts {at, fn}
  const MAX_PARTICLES = 560, MAX_AMBIENT = 115;
  const COYOTE_TIME = 0.12, JUMP_BUFFER = 0.15;

  function questTarget() {
    const q = W.QUESTS[S.quest];
    if (!q) return null;
    if (S.quest === 1) { // nearest untaken shard
      let best = null, bd = 1e18;
      for (const sh of W.SHARDS) {
        if (sh.taken) continue;
        const d = (sh.x - S.player.x) ** 2 + (sh.z - S.player.z) ** 2;
        if (d < bd) { bd = d; best = sh; }
      }
      return best ? { x: best.x, z: best.z } : null;
    }
    if (S.quest === 3) {
      const g = W.GATES[S.gatesDone];
      return g ? { x: g.x, z: g.z } : null;
    }
    return q.target;
  }
  function refreshQuestText() {
    const q = W.QUESTS[Math.min(S.quest, W.QUESTS.length - 1)];
    S.questText = q.text;
    if (S.quest === 1) S.questText += '  (' + S.shards + ' / 5)';
    if (S.quest === 3) S.questText += '  (' + S.gatesDone + ' / 3 gates)';
    S.questTarget = questTarget();
  }

  // ---- particles -----------------------------------------------------
  // spawn() enforces the global cap: ambient motes are evicted first,
  // celebration bursts (force) evict the oldest non-celebration particle,
  // plain dust/foam simply drops when the budget is full.
  function spawn(pt, force) {
    if (S.particles.length >= MAX_PARTICLES) {
      let idx = S.particles.findIndex(p => p.kind === 'ambient');
      if (idx < 0 && force) idx = 0;
      if (idx < 0) return false;
      S.particles.splice(idx, 1);
    }
    if (pt.life === undefined) pt.life = 0;
    if (pt.grav === undefined) pt.grav = 1;
    S.particles.push(pt);
    return true;
  }
  function burst(x, y, z, color, n, spread, up, opts) {
    opts = opts || {};
    for (let i = 0; i < (n || 22); i++) {
      const a = Math.random() * Math.PI * 2, v = (Math.random() * 0.7 + 0.3) * (spread || 7);
      spawn({
        x, y, z, vx: Math.cos(a) * v, vz: Math.sin(a) * v,
        vy: Math.random() * (up || 8) + 2,
        life: 0, maxLife: (opts.life || 0.9) + Math.random() * 0.9,
        color, size: (opts.size || 0.22) + Math.random() * 0.3,
        kind: opts.kind || 'spark', grav: opts.grav !== undefined ? opts.grav : 1,
        drag: opts.drag || 0, sway: opts.sway || 0, phase: Math.random() * 6.28,
      }, opts.force);
    }
  }
  // Flat expanding ring (landing, quest, gate, discovery shockwave).
  function ringBurst(x, y, z, color, n, speed, vy, opts) {
    opts = opts || {};
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.12;
      spawn({
        x: x + Math.cos(a) * (opts.r0 || 0.6), y, z: z + Math.sin(a) * (opts.r0 || 0.6),
        vx: Math.cos(a) * speed * (0.85 + Math.random() * 0.3),
        vz: Math.sin(a) * speed * (0.85 + Math.random() * 0.3),
        vy: (vy || 0) * (0.6 + Math.random() * 0.7),
        life: 0, maxLife: (opts.life || 0.8) + Math.random() * 0.5,
        color, size: (opts.size || 0.26) + Math.random() * 0.18,
        kind: opts.kind || 'spark', grav: opts.grav !== undefined ? opts.grav : 0.35,
        drag: opts.drag !== undefined ? opts.drag : 1.6,
      }, opts.force);
    }
  }
  // Slow-falling coloured confetti for quest completion.
  function confetti(x, y, z, n) {
    const cols = ['#ffd166', '#7fe0c3', '#ff8fab', '#8ec9ff', '#c3a6ff'];
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = Math.random() * 6;
      spawn({
        x: x + (Math.random() - 0.5) * 3, y: y + Math.random() * 2, z: z + (Math.random() - 0.5) * 3,
        vx: Math.cos(a) * v, vz: Math.sin(a) * v, vy: 6 + Math.random() * 7,
        life: 0, maxLife: 1.6 + Math.random() * 1.4,
        color: cols[i % cols.length], size: 0.24 + Math.random() * 0.2,
        kind: 'confetti', grav: 0.32, drag: 1.1,
        sway: 2.4 + Math.random() * 2, swayFreq: 5 + Math.random() * 4, phase: Math.random() * 6.28,
      }, true);
    }
  }
  // Rising spiral of motes (shard pickup, discovery column).
  function spiralBurst(x, y, z, color, n, radius, rise) {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      spawn({
        x: x + Math.cos(a) * radius, y: y + Math.random() * 1.5, z: z + Math.sin(a) * radius,
        vx: -Math.sin(a) * 3.2, vz: Math.cos(a) * 3.2, vy: rise * (0.7 + Math.random() * 0.6),
        life: 0, maxLife: 1.1 + Math.random() * 0.8,
        color, size: 0.2 + Math.random() * 0.22,
        kind: 'spark', grav: 0.08, drag: 0.7,
      }, true);
    }
  }
  function schedule(delay, fn) { scheduled.push({ at: S.t + delay, fn }); }
  function processScheduled() {
    for (let i = scheduled.length - 1; i >= 0; i--) {
      if (S.t >= scheduled[i].at) { const s = scheduled.splice(i, 1)[0]; s.fn(); }
    }
  }
  function celebrate(x, y, z, big) {
    ringBurst(x, y + 1.2, z, '#ffd166', big ? 42 : 28, big ? 13 : 10, 3.5, { force: true, life: 1.0 });
    burst(x, y + 4.5, z, '#ffd166', big ? 44 : 30, 8, 12, { force: true });
    confetti(x, y + 5, z, big ? 46 : 30);
    schedule(0.18, () => ringBurst(x, y + 2.6, z, '#7fe0c3', 30, 10, 4.5, { force: true, life: 1.0 }));
    schedule(0.38, () => {
      burst(x, y + 7, z, '#ff8fab', 26, 7, 9, { force: true });
      spiralBurst(x, y + 1, z, '#ffe9a8', 20, 3.4, 6);
    });
  }

  function banner(text) { S.banner = { text, alpha: 0, age: 0 }; }
  function advanceQuest() {
    S.quest++;
    A.quest();
    celebrate(S.player.x, S.player.y, S.player.z, false);
    S.camShake = Math.max(S.camShake, 0.22);
    if (S.quest >= W.QUESTS.length) {
      S.mode = 'complete';
      for (let i = 0; i < 6; i++) {
        schedule(i * 0.34, () => {
          const bx = S.player.x + (Math.random() - 0.5) * 44;
          const bz = S.player.z + (Math.random() - 0.5) * 44;
          const by = S.player.y + 20 + Math.random() * 15;
          burst(bx, by, bz, ['#ffd166', '#7fe0c3', '#ff8fab', '#8ec9ff'][i % 4], 46, 11, 5, { force: true, life: 1.3 });
          ringBurst(bx, by, bz, '#ffffff', 24, 8, 0, { force: true, grav: 0.15, life: 1.2 });
        });
      }
      schedule(0.5, () => celebrate(S.player.x, S.player.y, S.player.z, true));
    }
    refreshQuestText();
  }

  // ---- dialogue with typewriter --------------------------------------
  function setDialogueLine() {
    const d = S.dialogue;
    d.text = d.lines[d.idx];
    d.shown = 0; d.shownF = 0; d.done = false; d.progress = 0;
    blipCounter = 0;
  }
  function startDialogue(npc) {
    S.dialogue = { name: npc.name, lines: npc.lines, idx: 0, text: '', npcId: npc.id, shown: 0, shownF: 0, done: false, progress: 0 };
    setDialogueLine();
    A.blip();
  }
  // force=true is the playtest-hook path: always move to the next line.
  // Player input first completes the typewriter line, then advances —
  // standard RPG behaviour, and the quest chain is identical either way.
  function nextDialogue(force) {
    if (!S.dialogue) return;
    const d = S.dialogue;
    if (!force && d.shown < d.text.length) {
      d.shown = d.text.length; d.shownF = d.shown; d.done = true; d.progress = 1;
      return;
    }
    d.idx++;
    if (d.idx >= d.lines.length) {
      const id = d.npcId;
      S.dialogue = null;
      if (id === 'mara' && S.quest === 0) { S.talkedMara = true; advanceQuest(); }
    } else {
      setDialogueLine();
      A.blip();
    }
  }
  function updateDialogue(dt) {
    const d = S.dialogue;
    if (!d || d.shown >= d.text.length) { if (d) { d.done = true; d.progress = 1; } return; }
    // ~42 chars/s, with a breath after sentence punctuation.
    const last = d.text[Math.max(0, Math.floor(d.shownF) - 1)];
    const rate = (last === '.' || last === '!' || last === '?') ? 13
      : (last === ',' || last === '—' || last === ';') ? 24 : 42;
    d.shownF = Math.min(d.text.length, d.shownF + rate * dt);
    const shown = Math.floor(d.shownF);
    if (shown !== d.shown) {
      d.shown = shown;
      if (++blipCounter % 7 === 0 && d.text[shown - 1] !== ' ') A.blip();
    }
    d.done = d.shown >= d.text.length;
    d.progress = d.text.length ? d.shown / d.text.length : 1;
  }
  function nearestNPC() {
    let best = null, bd = 11;
    for (const npc of W.NPCS) {
      const d = Math.hypot(npc.x - S.player.x, npc.z - S.player.z);
      if (d < bd) { bd = d; best = npc; }
    }
    return best;
  }
  function syncCamera() {
    camTargetYaw = camYawSmooth = S.cam.yaw;
    camTargetPitch = camPitchSmooth = S.cam.pitch;
    camTargetDist = S.cam.dist;
    S.camFocus.x = S.player.x; S.camFocus.z = S.player.z;
    S.camFocus.y = S.player.y + 4.5;
  }
  // ---- adjustable god-orbit camera presets ----
  // 1 follow: close third-person, auto-follows heading.
  // 2 god: high adjustable overview of the whole archipelago.
  // 3 orbit: free mid-distance orbit. In every mode: drag rotates
  // azimuth+pitch, wheel zooms 12..340, Q/E tilt pitch, right/middle
  // drag tilts + zooms. Movement stays camera-relative throughout.
  function setCamMode(mode) {
    S.camMode = mode;
    if (mode === 'follow') { camTargetPitch = 0.34; camTargetDist = S.riding ? 42 : 30; }
    else if (mode === 'god') { camTargetPitch = 1.18; camTargetDist = 235; }
    else { camTargetPitch = 0.58; camTargetDist = 64; }
    camManualTimer = 2.2;
    document.querySelectorAll('#cambar button').forEach(b =>
      b.classList.toggle('active', b.dataset.cam === mode));
  }
  document.querySelectorAll('#cambar button').forEach(b =>
    b.addEventListener('click', () => { A.init(); setCamMode(b.dataset.cam); }));
  function resetFeel() {
    vel.x = 0; vel.z = 0; prevSpeed = 0; accelAlong = 0; yawRate = 0;
    S.speed = 0; S.speedNorm = 0; S.moving = false; S.sprinting = false;
    S.lean = 0; S.leanFwd = 0; squashSpring = 0; squashVel = 0; S.squash = 0;
    S.fovKick = 0; S.camDip = 0; dipVel = 0; S.camShake = 0; S.camBreath = 0; S.camBob = 0;
    S.skiffBob = 0; S.skiffRoll = 0; S.skiffPitch = 0;
    S.skiff.roll = 0; S.skiff.pitch = 0; S.skiff.bob = 0;
    S.gliding = false; S.glideWind = 0; S.wind = 0; wasGliding = false; glideTime = 0;
    jumpBuffer = 0; S.coyote = 0; S.airTime = 0; S.exhausted = false; S.stamina = 1;
    wakeAcc = 0; dustAcc = 0; streakAcc = 0; glideTrailAcc = 0; dialogueZoom = 0;
    scheduled.length = 0;
  }
  function startGame() {
    if (S.mode !== 'title') return;
    S.mode = 'play';
    A.init();
    S.tutStep = 1;
    S.cam.yaw = S.player.yaw; S.cam.pitch = 0.34; S.cam.dist = 30;
    syncCamera(); setCamMode('follow');
    banner('Emberwick Village');
    refreshQuestText();
  }
  function resetGame() {
    S.mode = 'play'; S.quest = 0; S.shards = 0; S.gatesDone = 0;
    S.beaconLit = false; S.riding = false; S.elapsed = 0; S.distance = 0;
    S.timeOfDay = 0.72; S.dialogue = null; S.mapOpen = false; S.particles = [];
    S.player.x = 0; S.player.z = 78; S.player.yaw = Math.PI;
    S.player.y = Math.max(W.height(0, 78), 0);
    S.player.vy = 0; S.player.grounded = true; S.player.walkPhase = 0;
    S.skiff.x = -6; S.skiff.z = 8; S.skiff.yaw = Math.PI;
    S.skiff.y = Math.max(W.height(-6, 8), 0.4);
    S.cam.yaw = Math.PI; S.cam.pitch = 0.34; S.cam.dist = 30;
    setCamMode('follow');
    for (const sh of W.SHARDS) sh.taken = false;
    S.discovered = new Set(['village']);
    S.regionName = 'Emberwick Village';
    S.tutStep = 1;
    resetFeel();
    syncCamera();
    refreshQuestText();
  }

  // ---- staged screenshot scenes (real renders of the game's own code) ----
  function stageShot(name) {
    S.mode = 'play'; S.tutStep = 0; S.tutorial = null;
    resetFeel();
    if (name === 'title') {
      S.mode = 'title'; S.timeOfDay = 0.705;
      S.player.x = 0; S.player.z = 55; S.player.y = Math.max(W.height(0, 55), 0);
      S.cam.yaw = 2.62; S.cam.pitch = 0.63; S.cam.dist = 248; S.camMode = 'god';
    } else if (name === 'village') {
      // Character close-up: hero three-quarter front, Elder Mara and
      // the village behind, dialogue open.
      S.timeOfDay = 0.70; S.quest = 1; S.shards = 2;
      S.player.x = 4; S.player.z = 52; S.player.y = Math.max(W.height(4, 52), 0);
      S.player.yaw = 0.35; S.cam.yaw = -2.52; S.cam.pitch = 0.3; S.cam.dist = 17; S.camMode = 'follow';
      const line = 'Gather five star shards from the isles, then wake the old skiff at the dock.';
      S.dialogue = { name: 'Elder Mara', lines: [line], idx: 0, text: line, npcId: 'mara',
                     shown: line.length, shownF: line.length, done: true, progress: 1 };
      banner('Emberwick Village'); S.banner.alpha = 1; S.banner.age = 1.2;
    } else if (name === 'skiff') {
      S.timeOfDay = 0.71; S.quest = 3; S.shards = 5; S.gatesDone = 1; S.riding = true;
      S.player.x = -66; S.player.z = 208; S.player.y = 0.4;
      S.player.yaw = Math.atan2(-95 - -66, 190 - 208);
      S.cam.yaw = S.player.yaw + 0.5; S.cam.pitch = 0.80; S.cam.dist = 92; S.camMode = 'god';
      S.speed = 30; S.moving = true; S.speedNorm = 0.75; S.fovKick = 0.78;
      vel.x = Math.sin(S.player.yaw) * 30; vel.z = Math.cos(S.player.yaw) * 30;
      S.lean = 0.16; S.skiffRoll = 0.16; S.skiff.roll = 0.16; S.skiffPitch = 0.05;
      banner('The Buoy Trial'); S.banner.alpha = 1; S.banner.age = 1.2;
    } else if (name === 'beacon') {
      S.timeOfDay = 0.02; S.quest = 5; S.shards = 7; S.beaconLit = true;
      S.discovered = new Set(W.LANDMARKS.map(l => l.id));
      S.player.x = 136; S.player.z = -124; S.player.y = Math.max(W.height(136, -124), 0);
      S.player.yaw = Math.atan2(155 - 136, -145 - -124);
      S.cam.yaw = S.player.yaw + 0.42; S.cam.pitch = 0.13; S.cam.dist = 46; S.camMode = 'orbit';
      banner('Aurora Observatory'); S.banner.alpha = 1; S.banner.age = 1.2;
    } else if (name === 'sakura') {
      S.timeOfDay = 0.68; S.quest = 1; S.shards = 3;
      S.player.x = 158; S.player.z = 92; S.player.y = Math.max(W.height(158, 92), 0);
      S.player.yaw = Math.atan2(175 - 158, 75 - 92);
      S.cam.yaw = S.player.yaw + 0.3; S.cam.pitch = 0.3; S.cam.dist = 44;
      banner('Blossom Shrine'); S.banner.alpha = 1; S.banner.age = 1.2;
    } else if (name === 'lighthouse') {
      S.timeOfDay = 0.80; S.quest = 1; S.shards = 4;
      S.player.x = -128; S.player.z = -100; S.player.y = Math.max(W.height(-128, -100), 0);
      S.player.yaw = Math.atan2(-155 - -128, -125 - -100);
      S.cam.yaw = S.player.yaw + 0.35; S.cam.pitch = 0.22; S.cam.dist = 52;
      banner('Gullspire Lighthouse'); S.banner.alpha = 1; S.banner.age = 1.2;
    } else if (name === 'falls') {
      S.timeOfDay = 0.62; S.quest = 1; S.shards = 2;
      S.player.x = 25; S.player.z = -138; S.player.y = Math.max(W.height(25, -138), 0);
      S.player.yaw = Math.PI; S.cam.yaw = Math.PI + 0.28; S.cam.pitch = 0.26; S.cam.dist = 50;
      banner('Mirrorfall Lake'); S.banner.alpha = 1; S.banner.age = 1.2;
    } else if (name === 'ruins') {
      S.timeOfDay = 0.66; S.quest = 1; S.shards = 3;
      S.player.x = -148; S.player.z = 118; S.player.y = Math.max(W.height(-148, 118), 0);
      S.player.yaw = Math.atan2(-175 - -148, 95 - 118);
      S.cam.yaw = S.player.yaw - 0.3; S.cam.pitch = 0.3; S.cam.dist = 48;
      banner('Sunken Court Ruins'); S.banner.alpha = 1; S.banner.age = 1.2;
    } else if (name === 'complete') {
      S.mode = 'complete'; S.timeOfDay = 0.86; S.quest = 6; S.shards = 9; S.beaconLit = true;
      S.elapsed = 754; S.distance = 8420;
      S.discovered = new Set(W.LANDMARKS.map(l => l.id));
      S.player.x = 0; S.player.z = 55; S.player.y = Math.max(W.height(0, 55), 0);
      S.cam.yaw = 2.62; S.cam.pitch = 0.85; S.cam.dist = 150; S.camMode = 'god';
    } else if (name === 'map') {
      S.timeOfDay = 0.72; S.quest = 1; S.shards = 3; S.mapOpen = true;
      S.player.x = -30; S.player.z = 10; S.player.y = Math.max(W.height(-30, 10), 0);
      S.cam.yaw = Math.PI; S.cam.pitch = 0.4; S.cam.dist = 40;
    }
    syncCamera();
    refreshQuestText();
  }
  if (shot) stageShot(shot); else refreshQuestText();

  // ---- input ----
  addEventListener('keydown', e => {
    keys[e.code] = true;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab'].includes(e.code)) e.preventDefault();
    A.init();
    if (e.repeat) return; // held keys must not re-fire toggles / jumps
    if (S.mode === 'title' && (e.code === 'Enter' || e.code === 'Space')) startGame();
    else if (S.mode === 'complete' && e.code === 'Enter') { S.mode = 'play'; }
    else if (e.code === 'Digit1' && S.mode === 'play') setCamMode('follow');
    else if (e.code === 'Digit2' && S.mode === 'play') setCamMode('god');
    else if (e.code === 'Digit3' && S.mode === 'play') setCamMode('orbit');
    else if (e.code === 'KeyR' && S.mode !== 'title') resetGame();
    else if (e.code === 'KeyM' && S.mode === 'play') S.mapOpen = !S.mapOpen;
    else if (e.code === 'Escape') { S.mapOpen = false; S.dialogue = null; }
    else if (e.code === 'KeyP') S.paused = !S.paused;
    else if (e.code === 'KeyN') A.toggleMute();
    else if (e.code === 'KeyE' && S.mode === 'play') interact();
    else if (e.code === 'KeyF' && S.mode === 'play') toggleSkiff();
    else if (e.code === 'Space' && S.mode === 'play') {
      if (S.dialogue) nextDialogue();
      else if (!S.riding) jumpBuffer = JUMP_BUFFER; // consumed in update (coyote-aware)
    }
  });
  addEventListener('keyup', e => {
    keys[e.code] = false;
    // Variable jump height: releasing SPACE early cuts the rise.
    // Holding it keeps the full jump and then deploys the glide.
    if (e.code === 'Space' && !S.player.grounded && !S.riding && S.player.vy > 4.5)
      S.player.vy *= 0.45;
  });
  let dragging = false, dragButton = 0, lastMX = 0, lastMY = 0, dragMoved = 0;
  const activePointers = new Map();
  let pinchDist = 0;
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('pointerdown', e => {
    A.init(); dragging = true; dragButton = e.button; dragMoved = 0;
    lastMX = e.clientX; lastMY = e.clientY;
    activePointers.set(e.pointerId, [e.clientX, e.clientY]);
    if (activePointers.size === 2) {
      const pts = [...activePointers.values()];
      pinchDist = Math.hypot(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1]);
    }
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* synthetic pointers */ }
  });
  canvas.addEventListener('pointermove', e => {
    if (activePointers.has(e.pointerId)) activePointers.set(e.pointerId, [e.clientX, e.clientY]);
    if (!dragging) return;
    if (activePointers.size === 2) { // pinch: zoom + tilt
      const pts = [...activePointers.values()];
      const d = Math.hypot(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1]);
      if (pinchDist > 0 && d > 0) {
        camTargetDist = clamp(camTargetDist * pinchDist / d, 12, 340);
        camManualTimer = 1.6;
      }
      pinchDist = d;
      dragMoved += 4;
      return;
    }
    const dx = e.clientX - lastMX, dy = e.clientY - lastMY;
    dragMoved += Math.abs(dx) + Math.abs(dy);
    lastMX = e.clientX; lastMY = e.clientY;
    if (S.mode === 'play' || S.mode === 'complete') {
      // Drag moves the camera *target*; the actual camera lags behind
      // it with exponential smoothing (see updateCamera).
      if (dragButton === 2 || dragButton === 1) {
        // right / middle drag: tilt pitch + zoom (god-view adjustment)
        camTargetPitch = clamp(camTargetPitch + dy * 0.005, -0.02, 1.45);
        camTargetDist = clamp(camTargetDist * Math.exp(dx * 0.004), 12, 340);
      } else {
        // Grab-the-world drag: pull right and the scene follows the
        // cursor right (camera orbits the other way); pull down and
        // the camera rises toward god view. Both axes follow the hand.
        camTargetYaw += dx * 0.0052;
        camTargetPitch = clamp(camTargetPitch + dy * 0.0038, -0.02, 1.45);
      }
      camManualTimer = 1.6;
      if (S.tutStep === 2 && dragMoved > 60) S.tutStep = 3;
    }
  });
  const endPointer = e => {
    activePointers.delete(e.pointerId);
    if (activePointers.size < 2) pinchDist = 0;
    if (activePointers.size === 0) {
      dragging = false;
      if (dragMoved < 6 && dragButton === 0) {
        if (S.mode === 'title') startGame();
        else if (S.dialogue) nextDialogue();
      }
    }
  };
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    // Multiplicative zoom across the full god-view range.
    camTargetDist = clamp(camTargetDist * Math.exp(Math.sign(e.deltaY) * 0.16), 12, 340);
    camManualTimer = 1.6;
  }, { passive: false });

  function interact() {
    if (S.dialogue) { nextDialogue(); return; }
    // light the beacon
    if (S.quest === 4 && Math.hypot(S.player.x - 155, S.player.z - -145) < 17) {
      S.beaconLit = true;
      A.beacon();
      const by = W.height(155, -145) + 21;
      burst(155, by, -145, '#a8ffd8', 110, 14, 15, { force: true, life: 1.4 });
      burst(155, by, -145, '#ffd166', 70, 10, 11, { force: true, life: 1.3 });
      ringBurst(155, by, -145, '#a8ffd8', 48, 16, 1, { force: true, grav: 0.1, life: 1.6 });
      spiralBurst(155, W.height(155, -145) + 2, -145, '#a8ffd8', 36, 6, 9);
      schedule(0.45, () => ringBurst(155, by + 6, -145, '#ffd166', 40, 13, 0.5, { force: true, grav: 0.08, life: 1.6 }));
      schedule(0.9, () => burst(155, by + 10, -145, '#ffffff', 60, 12, 6, { force: true, life: 1.5 }));
      S.camShake = Math.max(S.camShake, 0.55);
      banner('The Ninth Beacon Burns Again');
      advanceQuest();
      return;
    }
    const npc = nearestNPC();
    if (npc && !S.riding) startDialogue(npc);
  }
  function splashAt(x, y, z, n, spread) {
    ringBurst(x, Math.max(y, 0.35), z, '#cfeeff', n, spread, 3.2,
      { kind: 'foam', grav: 0.55, drag: 1.2, life: 0.9, size: 0.3 });
    burst(x, Math.max(y, 0.4) + 0.4, z, '#eaf7ff', Math.floor(n * 0.6), spread * 0.55, 6,
      { kind: 'spray', grav: 0.9, life: 0.7, size: 0.24 });
  }
  function toggleSkiff() {
    const P = S.player;
    if (S.riding) {
      S.riding = false;
      S.skiff.x = P.x; S.skiff.z = P.z; S.skiff.yaw = P.yaw;
      S.skiff.y = Math.max(W.height(S.skiff.x, S.skiff.z), 0.4);
      const onWater = W.height(P.x, P.z) < 0.35;
      P.x += Math.cos(P.yaw) * 5;
      P.z -= Math.sin(P.yaw) * 5;
      P.y = Math.max(W.height(P.x, P.z), onWater ? -0.7 : 0);
      vel.x *= 0.22; vel.z *= 0.22;               // step ashore, keep a little momentum
      P.vy = 3.6; P.grounded = false;             // small hop off the deck
      squashVel -= 1.6;
      dipVel += 1.1;
      if (onWater) splashAt(S.skiff.x, 0.4, S.skiff.z, 20, 6);
      else ringBurst(P.x, P.y + 0.4, P.z, '#d8c9a0', 14, 5, 1.6, { kind: 'dust', grav: 0.3, life: 0.7 });
      A.board();
    } else if (Math.hypot(S.skiff.x - P.x, S.skiff.z - P.z) < 13) {
      S.riding = true;
      P.x = S.skiff.x; P.z = S.skiff.z; P.yaw = S.skiff.yaw;
      P.vy = 0; P.grounded = true;
      vel.x = Math.sin(P.yaw) * 2.5; vel.z = Math.cos(P.yaw) * 2.5; // gentle push-off
      squashVel += 2.2;
      dipVel += 1.6;
      A.board();
      if (W.height(P.x, P.z) < 0.6) splashAt(P.x, 0.4, P.z, 24, 7);
      else burst(P.x, P.y + 2, P.z, '#8ec9ff', 18, 6, 5);
      if (S.quest === 2) advanceQuest();
      if (S.tutStep === 4) S.tutStep = 0;
    }
  }

  // ---- surface / ambience helpers ------------------------------------
  function nightFactor() {
    const sunH = Math.sin((S.timeOfDay - 0.25) * Math.PI * 2);
    return clamp((0.10 - sunH) / 0.38, 0, 1);
  }
  function dustColor(biome, onWater) {
    if (onWater) return '#dff2ff';
    switch (biome) {
      case 'snow': return '#ffffff';
      case 'sand': case 'desert': return '#e3cd96';
      case 'sakura': return '#f3c6d4';
      case 'rock': return '#b9b4a6';
      default: return '#cdbb92';
    }
  }
  function spawnDust(x, y, z, vx, vz, color, size, life) {
    spawn({
      x: x + (Math.random() - 0.5) * 1.4, y, z: z + (Math.random() - 0.5) * 1.4,
      vx: vx + (Math.random() - 0.5) * 1.6, vz: vz + (Math.random() - 0.5) * 1.6,
      vy: 0.8 + Math.random() * 1.5,
      life: 0, maxLife: life || (0.55 + Math.random() * 0.5),
      color, size: size || (0.3 + Math.random() * 0.24),
      kind: 'dust', grav: 0.22, drag: 2.0, grow: 0.55,
    });
  }

  // Ambient motes: sakura petals / snow / fireflies / desert sand /
  // waterfall mist / meadow pollen, chosen by biome + time of day.
  function pickAmbientType() {
    const P = S.player;
    const h = W.height(P.x, P.z);
    const biome = W.biomeAt(P.x, P.z, h);
    S.biome = biome;
    S.night = nightFactor();
    if (biome === 'snow' || h > 19) return 'snow';
    if (biome === 'sakura') return S.night > 0.55 && Math.random() < 0.35 ? 'firefly' : 'petal';
    if (S.night > 0.5 && h > 0.4) return 'firefly';
    if (biome === 'desert' || biome === 'sand') return 'sand';
    if (biome === 'falls' || h < 0.35) return 'mist';
    return 'pollen';
  }
  function spawnAmbient() {
    const P = S.player;
    const a = Math.random() * Math.PI * 2;
    const r = 10 + Math.random() * 48;
    const x = clamp(P.x + Math.cos(a) * r, -W.WORLD, W.WORLD);
    const z = clamp(P.z + Math.sin(a) * r, -W.WORLD, W.WORLD);
    const ground = Math.max(W.height(x, z), 0);
    const windX = 0.9 + Math.sin(S.t * 0.07) * 1.1;
    const windZ = Math.cos(S.t * 0.05) * 0.8;
    const base = { x, z, kind: 'ambient', sub: ambientType, phase: Math.random() * 6.28 };
    // Start part-way through life so motes are visible under both
    // fade-in and fade-out particle alpha conventions in render.
    if (ambientType === 'petal') {
      Object.assign(base, {
        y: ground + 5 + Math.random() * 11,
        vx: windX * 0.7, vz: windZ * 0.7, vy: -0.55 - Math.random() * 0.55,
        maxLife: 6 + Math.random() * 4, color: Math.random() < 0.5 ? '#ffb7d5' : '#ff8fab',
        size: 0.24 + Math.random() * 0.2, grav: 0, drag: 0.25,
        sway: 1.8 + Math.random() * 1.4, swayFreq: 1.6 + Math.random() * 1.4,
      });
    } else if (ambientType === 'snow') {
      Object.assign(base, {
        y: ground + 9 + Math.random() * 12,
        vx: windX * 0.55, vz: windZ * 0.55, vy: -1.3 - Math.random() * 1.1,
        maxLife: 7 + Math.random() * 4, color: '#ffffff',
        size: 0.18 + Math.random() * 0.2, grav: 0, drag: 0.2,
        sway: 1.1 + Math.random(), swayFreq: 1.1 + Math.random(),
      });
    } else if (ambientType === 'firefly') {
      Object.assign(base, {
        y: ground + 1 + Math.random() * 4.5,
        vx: (Math.random() - 0.5) * 1.2, vz: (Math.random() - 0.5) * 1.2, vy: 0,
        maxLife: 5 + Math.random() * 5, color: Math.random() < 0.6 ? '#c8ffa8' : '#ffe89a',
        size: 0.17 + Math.random() * 0.13, grav: 0, drag: 0.35,
        sway: 1.5 + Math.random() * 1.5, swayFreq: 0.9 + Math.random() * 1.1, hover: true,
      });
    } else if (ambientType === 'sand') {
      Object.assign(base, {
        y: ground + 0.5 + Math.random() * 3.6,
        vx: 5.5 + Math.random() * 4.5, vz: windZ * 2, vy: 0.15,
        maxLife: 2.6 + Math.random() * 2, color: '#e8d29a',
        size: 0.15 + Math.random() * 0.14, grav: 0.03, drag: 0.12,
        sway: 0.7, swayFreq: 2.4,
      });
    } else if (ambientType === 'mist') {
      Object.assign(base, {
        y: ground + 0.5 + Math.random() * 2.6,
        vx: windX * 0.5, vz: windZ * 0.5, vy: 0.35 + Math.random() * 0.45,
        maxLife: 4 + Math.random() * 3, color: '#cfe9f7',
        size: 0.42 + Math.random() * 0.4, grav: -0.015, drag: 0.3, grow: 0.22,
        sway: 0.8, swayFreq: 0.8,
      });
    } else { // pollen / drifting seeds
      Object.assign(base, {
        y: ground + 1 + Math.random() * 6,
        vx: windX * 0.8, vz: windZ * 0.8, vy: -0.12 + Math.random() * 0.25,
        maxLife: 5 + Math.random() * 4, color: Math.random() < 0.5 ? '#ffe9a8' : '#eaf7c8',
        size: 0.14 + Math.random() * 0.12, grav: 0, drag: 0.2,
        sway: 1.2 + Math.random(), swayFreq: 1.3 + Math.random(),
      });
    }
    base.life = base.maxLife * 0.32;
    spawn(base);
  }
  const AMBIENT_RATES = { petal: 8, snow: 17, firefly: 6, sand: 11, mist: 6, pollen: 4.5 };
  function updateAmbient(dt) {
    ambientTimer -= dt;
    if (ambientTimer <= 0) { ambientTimer = 0.3; ambientType = pickAmbientType(); }
    if (ambientCount >= MAX_AMBIENT) return;
    ambientAcc += dt * (AMBIENT_RATES[ambientType] || 5) * (shot ? 1.6 : 1);
    while (ambientAcc >= 1) { ambientAcc -= 1; spawnAmbient(); }
  }

  // ---- jump / land -----------------------------------------------------
  function doJump() {
    const P = S.player;
    // A tap (SPACE already released) is a short hop; holding gives the
    // full jump and then the glide.
    P.vy = keys.Space ? 11.5 : 7.4;
    P.grounded = false;
    S.coyote = 0; jumpBuffer = 0; S.airTime = 0;
    squashVel -= 3.4;                       // stretch upward
    const onWater = W.height(P.x, P.z) < 0.35;
    ringBurst(P.x, P.y + 0.35, P.z, dustColor(S.biome, onWater), onWater ? 16 : 11,
      onWater ? 6 : 4.6, 1.4, { kind: onWater ? 'foam' : 'dust', grav: 0.3, life: 0.65, size: 0.28 });
    A.jump();
    if (S.tutStep === 3) S.tutStep = 4;
  }
  function doLand(impact, gh, onWater) {
    const P = S.player;
    P.y = gh; P.vy = 0; P.grounded = true; S.coyote = COYOTE_TIME;
    const hard = clamp(impact / 24, 0, 1);
    squashVel += 2.2 + hard * 6.5;          // squash, spring overshoots back
    dipVel += impact * 0.20;                // camera sinks, then rebounds
    if (impact > 15) S.camShake = Math.max(S.camShake, clamp((impact - 15) / 16, 0, 0.6));
    if (impact > 7.5) A.land();
    if (impact > 5) {
      const n = Math.floor(8 + impact * 1.1);
      ringBurst(P.x, gh + 0.4, P.z, dustColor(S.biome, onWater), n,
        3.5 + impact * 0.32, 1.2 + hard * 2.2,
        { kind: onWater ? 'foam' : 'dust', grav: 0.32, drag: 1.8, life: 0.8, size: 0.3 });
      if (onWater) splashAt(P.x, 0.4, P.z, 16, 5.5);
    }
    if (impact > 17) { vel.x *= 0.8; vel.z *= 0.8; } // heavy landing scrubs speed
    // Buffered jump fires the instant we touch down (bunny-hop flow).
    if (jumpBuffer > 0 && S.mode === 'play' && !S.dialogue && !S.mapOpen) doJump();
  }

  // ---- camera ----------------------------------------------------------
  function updateCamera(dt) {
    const P = S.player;
    camManualTimer = Math.max(0, camManualTimer - dt);
    if (S.mode === 'title' && !shot) {
      camTargetYaw += dt * 0.045;
      camTargetPitch = 0.88 + Math.sin(S.t * 0.13) * 0.10; // god panorama attract
      camTargetDist = 190;
    } else if (S.mode === 'complete' && !dragging) {
      camTargetYaw += dt * 0.12;            // slow celebratory orbit
    } else if (S.camMode === 'follow' && !dragging && camManualTimer <= 0 && S.moving && S.mode === 'play' && !S.dialogue) {
      // Auto-follow with lag: ease behind the heading, stronger at speed,
      // but never whip around when running back toward the camera.
      const dyaw = wrapAngle(P.yaw - camTargetYaw);
      if (Math.abs(dyaw) < 1.95) {
        const lambda = (S.riding ? 0.55 : 0.34) + S.speedNorm * (S.riding ? 0.85 : 0.55);
        camTargetYaw += dyaw * (1 - Math.exp(-lambda * dt));
      }
    }
    if (S.mode === 'play') {
      if (keys.KeyQ) { camTargetPitch = clamp(camTargetPitch - dt * 0.85, -0.02, 1.45); camManualTimer = 1.6; }
      if (keys.KeyE && !S.dialogue) { camTargetPitch = clamp(camTargetPitch + dt * 0.85, -0.02, 1.45); camManualTimer = 1.6; }
      if (keys.BracketLeft) { camTargetYaw += dt * 1.6; camManualTimer = 1.6; }
      if (keys.BracketRight) { camTargetYaw -= dt * 1.6; camManualTimer = 1.6; }
      if (keys.Equal) { camTargetDist = clamp(camTargetDist * Math.exp(-dt * 1.1), 12, 340); camManualTimer = 1.6; }
      if (keys.Minus) { camTargetDist = clamp(camTargetDist * Math.exp(dt * 1.1), 12, 340); camManualTimer = 1.6; }
    }
    // Actual camera chases the target: this lag is the smoothing.
    const yawLambda = dragging ? 16 : 7.5;
    camYawSmooth += wrapAngle(camTargetYaw - camYawSmooth) * (1 - Math.exp(-yawLambda * dt));
    camPitchSmooth = damp(camPitchSmooth, camTargetPitch, dragging ? 16 : 8, dt);
    dialogueZoom = damp(dialogueZoom, S.dialogue ? 0.78 : 1, 3.2, dt);
    let distTarget;
    if (S.mode === 'title') distTarget = shot ? S.cam.dist : 190;
    else distTarget = camTargetDist * dialogueZoom + S.fovKick * 5;
    S.cam.dist = damp(S.cam.dist, clamp(distTarget, 11, 345), 2.8, dt);
    S.cam.yaw = camYawSmooth;
    // Tiny baked-in sprint bob; the fuller signal is S.camBreath.
    const bobPitch = S.sprinting ? Math.sin(P.walkPhase * 2) * 0.006 : 0;
    S.cam.pitch = clamp(camPitchSmooth + bobPitch, -0.03, 1.46);
    // Lagged, velocity-led focus point for render.
    const lead = S.riding ? 0.42 : 0.30;
    const fx = P.x + vel.x * lead, fz = P.z + vel.z * lead;
    const fLambda = S.mode === 'title' ? 2.2 : 4.2;
    S.camFocus.x = damp(S.camFocus.x, fx, fLambda, dt);
    S.camFocus.z = damp(S.camFocus.z, fz, fLambda, dt);
    S.camFocus.y = damp(S.camFocus.y, P.y + 4.5, 5.5, dt);
  }

  // Springs + derived feel fields, updated in every live mode.
  function updateFeel(dt) {
    // Squash spring (under-damped: compress -> overshoot stretch -> settle)
    squashVel += (-150 * squashSpring - 13.5 * squashVel) * dt;
    squashSpring = clamp(squashSpring + squashVel * dt, -0.38, 0.52);
    const idle = (!S.moving && S.player.grounded && !S.riding) ? 1 : 0;
    S.squash = squashSpring + Math.sin(S.t * 2.1) * 0.013 * idle;
    // Camera dip spring
    dipVel += (-88 * S.camDip - 10.5 * dipVel) * dt;
    S.camDip = clamp(S.camDip + dipVel * dt, -0.55, 1.9);
    S.camShake = Math.max(0, S.camShake - dt * 2.6);
    // Breath: sprint bob synced to stride, gentle idle breathing.
    const breathTarget = S.sprinting ? Math.sin(S.player.walkPhase * 2) * 0.14
      : Math.sin(S.t * 1.7) * 0.035 * idle;
    S.camBreath = damp(S.camBreath, breathTarget, 10, dt);
    S.camBob = S.moving && !S.riding && S.player.grounded
      ? Math.sin(S.player.walkPhase * 2) * 0.09 * clamp(S.speed / 16, 0, 1) : damp(S.camBob, 0, 8, dt);
    // FOV kick from speed (shaped so walking barely registers).
    const fovTarget = clamp(
      smoothstep(12.5, 38, S.speed) * (S.riding ? 1 : 0.78) + (S.gliding ? 0.30 : 0), 0, 1);
    S.fovKick = damp(S.fovKick, fovTarget, fovTarget > S.fovKick ? 2.1 : 2.9, dt);
    S.speedNorm = clamp(S.speed / 40, 0, 1);
    S.glideWind = damp(S.glideWind, S.gliding ? clamp(0.35 + S.speed / 26, 0, 1) : 0,
      S.gliding ? 3.4 : 2.2, dt);
    S.wind = Math.max(S.glideWind, S.fovKick * 0.65);
  }

  function update(dt) {
    S.t += dt;
    if (shot) {
      processScheduled();
      updateAmbient(dt);
      updateFeel(dt);
      updateParticles(dt);
      return;
    }
    if (S.paused) return;
    processScheduled();
    updateDialogue(dt);
    // title attract: slow orbit around the village isle
    if (S.mode === 'title') {
      S.player.x = 0; S.player.z = 55;
      S.player.y = Math.max(W.height(0, 55), 0);
      S.timeOfDay = 0.86 + Math.sin(S.t * 0.02) * 0.03;
      updateCamera(dt);
      updateAmbient(dt);
      updateFeel(dt);
      updateParticles(dt);
      return;
    }
    if (S.mode === 'play') {
      S.elapsed += dt;
      S.timeOfDay = (S.timeOfDay + dt / 300) % 1; // 5-minute day
    }
    const P = S.player;
    // movement input, camera-relative
    let ix = 0, iz = 0;
    if (keys.KeyW || keys.ArrowUp) iz += 1;
    if (keys.KeyS || keys.ArrowDown) iz -= 1;
    if (keys.KeyA || keys.ArrowLeft) ix -= 1;
    if (keys.KeyD || keys.ArrowRight) ix += 1;
    const wantMove = (ix !== 0 || iz !== 0) && !S.dialogue && !S.mapOpen && S.mode === 'play';
    if (S.stamina <= 0.001) S.exhausted = true;
    if (S.exhausted && S.stamina > 0.28) S.exhausted = false;
    const sprintKey = keys.ShiftLeft || keys.ShiftRight;
    const sprint = sprintKey && !S.exhausted && S.stamina > 0.02;
    const groundRawH = W.height(P.x, P.z);
    const onWater = groundRawH < 0.35;
    S.biome = W.biomeAt(P.x, P.z, groundRawH);
    S.night = nightFactor();
    let maxSpeed = S.riding ? (onWater ? 40 : 30) : (sprint ? 23 : 14.5);
    if (!S.riding && onWater) maxSpeed = 8.5; // wading / swimming
    // Slope: uphill costs speed, downhill gives a little back (on foot).
    if (!S.riding && P.grounded && S.speed > 2) {
      const ahead = W.height(P.x + vel.x / S.speed * 4, P.z + vel.z / S.speed * 4);
      const grade = (ahead - groundRawH) / 4;
      maxSpeed *= clamp(1 - grade * 0.5, 0.58, 1.16);
    }

    // ---- heading: capped turn rate, speed-aware on the skiff ----
    // Camera forward is (sin yaw, cos yaw); the lookAt screen-right
    // vector is (-cos yaw, sin yaw), i.e. heading yaw - PI/2. So D
    // (ix=+1) must SUBTRACT atan2(ix, iz): with a plus, A/D were
    // mirrored (A walked screen-right). W/S were already correct.
    const inputYaw = S.cam.yaw - Math.atan2(ix, iz);
    let appliedYaw = 0;
    if (wantMove) {
      const turnRate = S.riding ? 0.95 + S.speedNorm * 1.45
        : S.gliding ? 3.1 : P.grounded ? 10.5 : 5.5;
      appliedYaw = clamp(wrapAngle(inputYaw - P.yaw), -dt * turnRate, dt * turnRate);
      P.yaw += appliedYaw;
      if (S.tutStep === 1) S.tutStep = 2;
    } else if (S.dialogue) {
      // Turn to face whoever we are talking to.
      const npc = W.NPCS.find(n => n.id === S.dialogue.npcId);
      if (npc) {
        appliedYaw = clamp(wrapAngle(Math.atan2(npc.x - P.x, npc.z - P.z) - P.yaw), -dt * 4.5, dt * 4.5);
        P.yaw += appliedYaw;
      }
    }
    yawRate = damp(yawRate, dt > 0 ? appliedYaw / dt : 0, 8, dt);

    // ---- velocity: exponential approach to desired velocity ----
    // This one change gives smooth starts, gliding stops, arcing
    // direction changes, skiff drift and preserved jump momentum.
    S.gliding = !S.riding && !!keys.Space && !P.grounded && P.vy < 1 && S.mode === 'play' && !S.dialogue;
    let desiredX = 0, desiredZ = 0, lambda;
    const speedBefore = Math.hypot(vel.x, vel.z);
    if (S.riding) {
      if (wantMove) {
        desiredX = Math.sin(inputYaw) * maxSpeed;
        desiredZ = Math.cos(inputYaw) * maxSpeed;
        const aligned = speedBefore < 1.5 ||
          (desiredX * vel.x + desiredZ * vel.z) / (maxSpeed * speedBefore) > -0.25;
        lambda = aligned ? 0.82 : 1.7;      // throttle vs. braking turn
      } else lambda = onWater ? 0.46 : 0.72; // long coast on water
    } else if (!P.grounded) {
      if (S.gliding) {
        // Glide carries you: hold at least cruise speed along heading,
        // steerable with input.
        const cruise = Math.max(speedBefore, 17.5);
        const gy = wantMove ? inputYaw : P.yaw;
        desiredX = Math.sin(gy) * cruise;
        desiredZ = Math.cos(gy) * cruise;
        lambda = 0.85;
      } else if (wantMove) {
        const mag = Math.max(maxSpeed, speedBefore * 0.985); // don't bleed jump speed
        desiredX = Math.sin(inputYaw) * mag;
        desiredZ = Math.cos(inputYaw) * mag;
        lambda = 1.55;                       // gentle air control
      } else {
        desiredX = vel.x; desiredZ = vel.z; lambda = 0; // pure momentum
      }
    } else if (wantMove) {
      desiredX = Math.sin(inputYaw) * maxSpeed;
      desiredZ = Math.cos(inputYaw) * maxSpeed;
      lambda = onWater ? 4.4 : sprint ? 4.7 : 6.3;
    } else {
      lambda = onWater ? 4.8 : 7.2;          // planted stop, still eased
    }
    if (lambda > 0) {
      vel.x = damp(vel.x, desiredX, lambda, dt);
      vel.z = damp(vel.z, desiredZ, lambda, dt);
    }
    // Turning at speed scrubs a little velocity (carving).
    if (appliedYaw !== 0 && speedBefore > 6) {
      const scrub = Math.exp(-Math.abs(appliedYaw) * (S.riding ? 0.30 : 0.10));
      vel.x *= scrub; vel.z *= scrub;
    }
    S.speed = Math.hypot(vel.x, vel.z);
    if (S.speed < 0.05 && !wantMove) { vel.x = 0; vel.z = 0; S.speed = 0; }
    accelAlong = damp(accelAlong, dt > 0 ? (S.speed - prevSpeed) / dt : 0, 6, dt);
    prevSpeed = S.speed;
    S.moving = S.speed > 0.6;
    S.sprinting = sprint && wantMove && S.moving && !S.riding && P.grounded && !onWater;
    P.vx = vel.x; P.vz = vel.z;

    if (S.speed > 0.01 && S.mode === 'play') {
      P.x += vel.x * dt;
      P.z += vel.z * dt;
      if (P.x < -W.WORLD || P.x > W.WORLD) { P.x = clamp(P.x, -W.WORLD, W.WORLD); vel.x = 0; }
      if (P.z < -W.WORLD || P.z > W.WORLD) { P.z = clamp(P.z, -W.WORLD, W.WORLD); vel.z = 0; }
      S.distance += S.speed * dt;
    }
    // Stride cycle, footsteps and per-step dust / splashes.
    if (!S.riding && P.grounded && S.moving) {
      P.walkPhase += dt * S.speed * (S.sprinting ? 0.72 : 0.62);
      if (Math.floor(P.walkPhase / Math.PI) !== Math.floor(lastStepPhase / Math.PI)) {
        A.step(onWater);
        stepSide = -stepSide;
        const rx = Math.cos(P.yaw) * stepSide * 0.85, rz = -Math.sin(P.yaw) * stepSide * 0.85;
        if (onWater) {
          ringBurst(P.x + rx, 0.32, P.z + rz, '#cfeeff', S.sprinting ? 7 : 5, 3.4, 2.4,
            { kind: 'foam', grav: 0.6, life: 0.6, size: 0.26 });
        } else if (S.speed > 4.5) {
          const n = S.sprinting ? 3 : 2;
          for (let i = 0; i < n; i++)
            spawnDust(P.x + rx - vel.x * 0.06, P.y + 0.35, P.z + rz - vel.z * 0.06,
              -vel.x * 0.14, -vel.z * 0.14, dustColor(S.biome, false),
              S.sprinting ? 0.4 : 0.3);
        }
      }
      lastStepPhase = P.walkPhase;
    }

    // ---- ground dust: launch, braking skid, hard-turn scrub ----
    if (!S.riding && P.grounded && S.mode === 'play') {
      const velDirX = S.speed > 0.5 ? vel.x / S.speed : 0;
      const velDirZ = S.speed > 0.5 ? vel.z / S.speed : 0;
      const inputDot = wantMove ? Math.sin(inputYaw) * velDirX + Math.cos(inputYaw) * velDirZ : 0;
      const rightX = Math.cos(P.yaw), rightZ = -Math.sin(P.yaw);
      const lateral = vel.x * rightX + vel.z * rightZ;
      let dustRate = 0;
      if (S.speed > 8.5 && (!wantMove || inputDot < -0.3)) dustRate = S.speed * 1.05;      // braking
      else if (wantMove && S.speed < 4.5 && accelAlong > 7) dustRate = 13;                  // launch
      else if (Math.abs(lateral) > 5.5) dustRate = Math.abs(lateral) * 1.5;                 // skid
      else if (S.sprinting) dustRate = 9;                                                   // sprint trail
      else if (onWater && S.moving) dustRate = S.speed * 1.1;                               // wading wake
      dustAcc += dustRate * dt;
      while (dustAcc >= 1) {
        dustAcc -= 1;
        if (onWater) {
          spawn({ x: P.x + (Math.random() - 0.5) * 2, y: 0.35, z: P.z + (Math.random() - 0.5) * 2,
            vx: -vel.x * 0.18 + (Math.random() - 0.5) * 2, vz: -vel.z * 0.18 + (Math.random() - 0.5) * 2,
            vy: 1.6 + Math.random() * 1.8, life: 0, maxLife: 0.65, color: '#dff2ff',
            size: 0.3, kind: 'foam', grav: 0.65, drag: 1.2, grow: 0.5 });
        } else {
          spawnDust(P.x - velDirX * 1.2, P.y + 0.4, P.z - velDirZ * 1.2,
            velDirX * S.speed * 0.16, velDirZ * S.speed * 0.16, dustColor(S.biome, false), 0.38);
        }
      }
    }

    // stamina
    if (S.sprinting) S.stamina = Math.max(0, S.stamina - dt * 0.24);
    else S.stamina = Math.min(1, S.stamina + dt * 0.17);

    // ---- vertical: coyote time, jump buffer, glide, ground stick ----
    jumpBuffer = Math.max(0, jumpBuffer - dt);
    if (S.riding) {
      // Hover height + wave bob (baked into y; S.skiffBob mirrors it).
      const waveAmp = onWater ? 0.30 + S.speedNorm * 0.34 : 0.10;
      S.skiffBob = Math.sin(S.t * 2.15 + P.x * 0.055 + P.z * 0.045) * waveAmp
                 + Math.sin(S.t * 3.7 + P.z * 0.09) * waveAmp * 0.35
                 + (onWater ? 0 : Math.sin(S.t * 7.5) * 0.045); // hover hum on land
      const baseY = Math.max(groundRawH, 0.35) + 0.55;
      P.y = damp(P.y, baseY + S.skiffBob, 6.5, dt);
      P.vy = 0; P.grounded = true; S.coyote = 0; S.airTime = 0;
      S.skiff.x = P.x; S.skiff.z = P.z; S.skiff.y = P.y; S.skiff.yaw = P.yaw;
      // Shore crossing: hull slaps the waterline.
      if (onWater !== wasOnWater && S.speed > 7) {
        splashAt(P.x, 0.4, P.z, 26, 7.5);
        dipVel += 1.3;
        if (typeof A.splash === 'function') A.splash();
        else A.step(true);
      }
    } else {
      if (jumpBuffer > 0 && (P.grounded || S.coyote > 0) && S.mode === 'play' && !S.dialogue && !S.mapOpen)
        doJump();
      const gh = Math.max(groundRawH, onWater ? -0.7 : 0);
      if (P.grounded && P.vy <= 0) {
        if (gh >= P.y - 2.4) {
          // Stick to slopes smoothly instead of bouncing airborne downhill.
          P.y = damp(P.y, gh, 21, dt);
          if (Math.abs(gh - P.y) < 0.03) P.y = gh;
          if (onWater) P.y += Math.sin(S.t * 2.6 + P.walkPhase) * 0.05; // wading bob
          S.coyote = COYOTE_TIME; S.airTime = 0;
        } else {
          P.grounded = false; P.vy = 0;       // walked off a ledge: coyote starts
        }
      }
      if (!P.grounded) {
        S.airTime += dt;
        S.coyote = Math.max(0, S.coyote - dt);
        if (S.gliding) {
          glideTime += dt;
          P.vy = damp(P.vy, -4.2, 3.1, dt);   // ease into the sink rate
        } else {
          glideTime = 0;
          let g = P.vy > 0 ? 30 : 40.5;       // snappier fall than rise
          if (Math.abs(P.vy) < 3.2) g *= 0.55; // apex hang
          P.vy = Math.max(P.vy - g * dt, -27);
        }
        P.y += P.vy * dt;
        if (P.y <= gh) doLand(-P.vy, gh, onWater);
      }
    }
    wasOnWater = onWater;

    // ---- glide deploy / stow feedback ----
    if (S.gliding && !wasGliding) {
      ringBurst(P.x, P.y + 3.1, P.z, '#a8ffd8', 22, 7.5, 0.6,
        { grav: 0.12, drag: 2.2, life: 0.8, size: 0.26, force: true });
      squashVel -= 2.0;
      dipVel -= 0.7;                          // little lift as the wing bites
      if (typeof A.glide === 'function') A.glide();
    }
    if (S.gliding) {
      // Wingtip trails.
      glideTrailAcc += dt * (20 + S.speed * 0.9);
      const rx = Math.cos(P.yaw), rz = -Math.sin(P.yaw);
      while (glideTrailAcc >= 1) {
        glideTrailAcc -= 1;
        const side = Math.random() < 0.5 ? -1 : 1;
        spawn({ x: P.x + rx * side * 3.3, y: P.y + 3.0, z: P.z + rz * side * 3.3,
          vx: -vel.x * 0.22, vz: -vel.z * 0.22, vy: -0.7,
          life: 0, maxLife: 0.75 + Math.random() * 0.4, color: '#a8ffd8',
          size: 0.24, kind: 'spark', grav: 0.05, drag: 1.4 });
      }
    }
    wasGliding = S.gliding;

    // ---- skiff wake, bow spray, rooster tail ----
    if (S.riding && S.speed > 3.5 && S.mode === 'play') {
      const shallow = groundRawH > -0.6 && groundRawH < 0.6;
      wakeAcc += dt * S.speed * (onWater ? 1.65 : 0.95) * (shallow ? 1.5 : 1);
      const fx = Math.sin(P.yaw), fz = Math.cos(P.yaw);
      const rx = Math.cos(P.yaw), rz = -Math.sin(P.yaw);
      const foamCol = onWater ? '#e8f6ff' : '#d8c9a0';
      while (wakeAcc >= 1) {
        wakeAcc -= 1;
        const side = Math.random() < 0.5 ? -1 : 1;
        const stern = 5.2 + Math.random() * 1.6;
        spawn({
          x: P.x - fx * stern + rx * side * (1.7 + Math.random() * 0.9),
          y: Math.max(groundRawH, 0) + 0.45,
          z: P.z - fz * stern + rz * side * (1.7 + Math.random() * 0.9),
          vx: -vel.x * 0.16 + rx * side * (1.4 + S.speed * 0.05),
          vz: -vel.z * 0.16 + rz * side * (1.4 + S.speed * 0.05),
          vy: onWater ? 1.1 + Math.random() * 1.6 + S.speedNorm * 1.6 : 0.7 + Math.random(),
          life: 0, maxLife: 1.0 + Math.random() * 0.9,
          color: foamCol, size: 0.34 + Math.random() * 0.2,
          kind: onWater ? 'foam' : 'dust', grav: onWater ? 0.5 : 0.25, drag: 1.5, grow: 0.85,
        });
        // Bow spray at speed, centre rooster tail when really flying.
        if (onWater && S.speed > 20 && Math.random() < 0.55) {
          spawn({
            x: P.x + fx * 5.4 + rx * side * 1.9, y: 0.55, z: P.z + fz * 5.4 + rz * side * 1.9,
            vx: rx * side * (3.5 + S.speed * 0.14) - vel.x * 0.1,
            vz: rz * side * (3.5 + S.speed * 0.14) - vel.z * 0.1,
            vy: 2.6 + Math.random() * 2.6, life: 0, maxLife: 0.8,
            color: '#ffffff', size: 0.3, kind: 'spray', grav: 0.85, drag: 0.8, grow: 0.4,
          });
        }
        if (onWater && S.speed > 31 && Math.random() < 0.5) {
          spawn({
            x: P.x - fx * 6.2, y: 0.7, z: P.z - fz * 6.2,
            vx: -vel.x * 0.42 + (Math.random() - 0.5) * 2.4,
            vz: -vel.z * 0.42 + (Math.random() - 0.5) * 2.4,
            vy: 4.5 + Math.random() * 3.5, life: 0, maxLife: 0.95,
            color: '#eaf7ff', size: 0.36, kind: 'spray', grav: 0.9, drag: 0.6, grow: 0.5,
          });
        }
      }
    }
    // Parked skiff: gentle bob + hull ripples.
    if (!S.riding) {
      const skiffWater = W.height(S.skiff.x, S.skiff.z) < 0.6;
      S.skiffBob = Math.sin(S.t * 1.9 + S.skiff.x * 0.05) * (skiffWater ? 0.22 : 0.05);
      S.skiff.y = Math.max(W.height(S.skiff.x, S.skiff.z), 0.4) + S.skiffBob;
      S.skiff.bob = S.skiffBob;
      rippleTimer -= dt;
      if (skiffWater && rippleTimer <= 0 && Math.hypot(S.skiff.x - P.x, S.skiff.z - P.z) < 90) {
        rippleTimer = 0.85;
        ringBurst(S.skiff.x, 0.32, S.skiff.z, '#bfe6ff', 10, 3.2, 0.25,
          { kind: 'foam', grav: 0.12, drag: 1.1, life: 1.3, size: 0.26, r0: 3.4 });
      }
    }

    // ---- lean / roll / pitch from turn rate and lateral velocity ----
    {
      const rightX = Math.cos(P.yaw), rightZ = -Math.sin(P.yaw);
      const lateral = (vel.x * rightX + vel.z * rightZ) / 22;
      const leanTarget = clamp(
        yawRate * (0.055 + S.speedNorm * 0.20) + lateral * 0.16 + (S.gliding ? yawRate * 0.10 : 0),
        -0.5, 0.5);
      S.lean = damp(S.lean, leanTarget, S.riding ? 3.4 : 7.5, dt);
      const fwdTarget = clamp(accelAlong * 0.0075 + (S.sprinting ? 0.13 : 0)
        + (S.gliding ? 0.17 : 0) + (S.riding ? accelAlong * 0.004 : 0), -0.12, 0.32);
      S.leanFwd = damp(S.leanFwd, fwdTarget, 5, dt);
      if (S.riding) {
        S.skiffRoll = damp(S.skiffRoll, clamp(S.lean * 0.92, -0.44, 0.44), 3.2, dt);
        const wavePitch = onWater ? Math.sin(S.t * 1.8 + P.x * 0.04 - P.z * 0.05) * 0.035 : 0;
        S.skiffPitch = damp(S.skiffPitch,
          clamp(accelAlong * 0.010 + wavePitch, -0.16, 0.22), 3.6, dt);
      } else {
        S.skiffRoll = damp(S.skiffRoll, Math.sin(S.t * 1.9) * 0.03, 2.5, dt);
        S.skiffPitch = damp(S.skiffPitch, 0, 2.5, dt);
      }
      S.skiff.roll = S.skiffRoll;
      S.skiff.pitch = S.skiffPitch;
      S.skiff.bob = S.skiffBob;
    }

    // ---- speed streaks (sprint / glide / fast skiff / long fall) ----
    {
      const fallStreak = !P.grounded && P.vy < -15 ? clamp((-P.vy - 15) / 12, 0, 1) : 0;
      const intensity = Math.max(smoothstep(0.38, 0.95, S.fovKick), fallStreak);
      if (intensity > 0.02 && S.mode === 'play') {
        streakAcc += dt * intensity * 30;
        const rx = Math.cos(P.yaw), rz = -Math.sin(P.yaw);
        while (streakAcc >= 1) {
          streakAcc -= 1;
          const side = (Math.random() < 0.5 ? -1 : 1) * (4.5 + Math.random() * 4);
          spawn({
            x: P.x + rx * side + vel.x * 0.22, y: P.y + 0.8 + Math.random() * 4.6,
            z: P.z + rz * side + vel.z * 0.22,
            vx: -vel.x * 0.85, vz: -vel.z * 0.85, vy: fallStreak > 0.4 ? 7 : 0,
            life: 0, maxLife: 0.34, color: '#eaf6ff', size: 0.15,
            kind: 'streak', grav: 0, drag: 0,
          });
        }
      }
    }

    updateCamera(dt);
    updateAmbient(dt);
    updateFeel(dt);

    if (S.mode === 'play') {
      // shard pickup
      for (const sh of W.SHARDS) {
        if (!sh.taken && Math.hypot(sh.x - P.x, sh.z - P.z) < 6.5 && Math.abs(P.y - sh.h) < 9) {
          sh.taken = true; S.shards++;
          A.shard(S.shards);
          spiralBurst(sh.x, sh.h + 1.2, sh.z, '#ffd166', 26, 3.6, 6.5);
          burst(sh.x, sh.h + 3.4, sh.z, '#ffd166', 30, 7, 10, { force: true });
          ringBurst(P.x, P.y + 1.0, P.z, '#ffe9a8', 18, 6.5, 2.2, { force: true, life: 0.8 });
          squashVel -= 1.5; // little hop of delight in the squash spring
          if (S.quest === 1 && S.shards >= 5) advanceQuest(); else refreshQuestText();
        }
      }
      // buoy gates
      if (S.quest === 3 && S.riding) {
        const g = W.GATES[S.gatesDone];
        if (g && Math.hypot(g.x - P.x, g.z - P.z) < 11) {
          S.gatesDone++;
          A.gate();
          ringBurst(g.x, 4.5, g.z, '#7fe0a8', 40, 11, 3, { force: true, life: 1.1 });
          burst(g.x, 5, g.z, '#7fe0a8', 36, 9, 11, { force: true });
          spiralBurst(g.x, 1, g.z, '#c8ffe2', 22, 5.5, 7);
          vel.x *= 1.09; vel.z *= 1.09;       // gate boost pulse
          dipVel -= 0.9;
          S.camShake = Math.max(S.camShake, 0.16);
          if (S.gatesDone >= 3) advanceQuest(); else refreshQuestText();
        }
      }
      // final return
      if (S.quest === 5 && Math.hypot(P.x - 0, P.z - 55) < 20) advanceQuest();
      // landmark discovery + region name
      let nearest = null, nd = 1e9;
      for (const lm of W.LANDMARKS) {
        const d = Math.hypot(lm.x - P.x, lm.z - P.z);
        if (d < nd) { nd = d; nearest = lm; }
        if (d < 46 && !S.discovered.has(lm.id)) {
          S.discovered.add(lm.id);
          banner(lm.name);
          A.discover();
          const ly = Math.max(W.height(lm.x, lm.z), 0);
          ringBurst(P.x, P.y + 1.4, P.z, '#8ec9ff', 34, 10.5, 3.2, { force: true, life: 1.1 });
          spiralBurst(lm.x, ly + 1.5, lm.z, '#bfe6ff', 30, 6.5, 7.5);
          burst(lm.x, ly + 9, lm.z, '#ffd166', 30, 8, 8, { force: true });
          schedule(0.3, () => ringBurst(P.x, P.y + 3.2, P.z, '#ffd166', 26, 8, 2.5, { force: true, life: 1.0 }));
        }
      }
      S.regionName = nd < 70 ? nearest.name : 'The Open Sea';
      // prompt
      S.prompt = null;
      if (!S.dialogue) {
        if (S.quest === 4 && Math.hypot(P.x - 155, P.z - -145) < 17) S.prompt = 'E — Light the Ninth Beacon ✦';
        else if (S.riding) S.prompt = 'F — Step ashore';
        else if (Math.hypot(S.skiff.x - P.x, S.skiff.z - P.z) < 13) S.prompt = 'F — Board the hover-skiff ⛵';
        else { const npc = nearestNPC(); if (npc) S.prompt = 'E — Talk to ' + npc.name; }
      }
      // tutorial coach
      const tutTexts = {
        1: 'Walk with WASD — follow the gold route on your minimap',
        2: 'Drag to orbit · wheel zoom · Q/E tilt · press 2 for GOD VIEW',
        3: 'SPACE to jump — hold it in the air to glide',
        4: 'Find Elder Mara (gold !) and press E to talk',
      };
      S.tutorial = S.tutStep && tutTexts[S.tutStep] && !S.dialogue
        ? { step: S.tutStep, text: tutTexts[S.tutStep] } : null;
      if (S.tutStep === 4 && S.quest > 0) S.tutStep = 0;
      refreshQuestText();
    }
    if (S.banner) {
      S.banner.age += dt;
      S.banner.alpha = S.banner.age < 0.5 ? S.banner.age / 0.5
        : S.banner.age > 3.4 ? Math.max(0, 1 - (S.banner.age - 3.4) / 0.9) : 1;
      if (S.banner.age > 4.4) S.banner = null;
    }
    updateParticles(dt);
    // regional ambience: nearest landmark / biome + night factor
    ambienceTimer -= dt;
    if (ambienceTimer <= 0 && A.setAmbience) {
      ambienceTimer = 1.0;
      let region = 'sea', bd = 1e9;
      for (const lm of W.LANDMARKS) {
        const d = Math.hypot(lm.x - P.x, lm.z - P.z);
        if (d < bd) { bd = d; region = lm.id; }
      }
      if (bd > 85) region = onWater ? 'sea' : W.biomeAt(P.x, P.z, W.height(P.x, P.z));
      const sunH = Math.sin((S.timeOfDay - 0.25) * Math.PI * 2);
      const night01 = Math.max(0, Math.min(1, 1 - (sunH + 0.25) / 0.75 * 1.6));
      A.setAmbience(region, night01);
    }
    A.update(dt, {
      riding: S.riding, speed: S.speed, onWater,
      gliding: S.gliding, glideWind: S.glideWind, wind: S.wind,
      speedNorm: S.speedNorm, sprinting: S.sprinting, fovKick: S.fovKick,
    });
  }
  function updateParticles(dt) {
    let ambient = 0;
    for (let i = S.particles.length - 1; i >= 0; i--) {
      const pt = S.particles[i];
      pt.life += dt;
      if (pt.life >= pt.maxLife) { S.particles.splice(i, 1); continue; }
      if (pt.kind === 'ambient') ambient++;
      if (pt.drag) {
        const d = Math.exp(-pt.drag * dt);
        pt.vx *= d; pt.vz *= d;
        if (pt.kind === 'foam') pt.vy *= d;
      }
      pt.vy -= 7 * (pt.grav !== undefined ? pt.grav : 1) * dt;
      pt.x += pt.vx * dt;
      pt.z += pt.vz * dt;
      pt.y += pt.vy * dt;
      if (pt.sway) {
        const ph = (pt.phase || 0) + S.t * (pt.swayFreq || 2);
        pt.x += Math.sin(ph) * pt.sway * dt;
        pt.z += Math.cos(ph * 0.83) * pt.sway * 0.7 * dt;
        if (pt.hover) pt.y += Math.sin(ph * 1.7) * 0.85 * dt;
      }
      if (pt.grow) pt.size += pt.grow * dt;
      if (pt.kind === 'foam' && pt.y < 0.28) { pt.y = 0.28; pt.vy = Math.max(pt.vy, 0); }
    }
    ambientCount = ambient;
  }

  function resize() {
    const scale = Math.min(innerWidth / 1280, innerHeight / 800);
    const stage = document.getElementById('stage');
    stage.style.width = Math.floor(1280 * scale) + 'px';
    stage.style.height = Math.floor(800 * scale) + 'px';
  }
  addEventListener('resize', resize); resize();

  let last = performance.now();
  function frame(now) {
    const dt = clamp((now - last) / 1000, 0, 0.05);
    last = now;
    update(dt);
    document.body.dataset.mode = S.mode;
    R.draw(ctx, 1280, 800, S);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // Headless playtest hooks.
  window.__ow = {
    get state() { return S.mode; },
    get quest() { return S.quest; },
    get shards() { return S.shards; },
    get riding() { return S.riding; },
    get beaconLit() { return S.beaconLit; },
    get player() { return { x: Math.round(S.player.x), z: Math.round(S.player.z), y: Math.round(S.player.y) }; },
    get discovered() { return S.discovered.size; },
    get camMode() { return S.camMode; },
    get cam() { return { yaw: S.cam.yaw, pitch: S.cam.pitch, dist: S.cam.dist }; },
    get playerExact() { return { x: S.player.x, z: S.player.z, yaw: S.player.yaw }; },
    setCam: setCamMode,
    // Direction-test hooks: pin the orbit camera at an azimuth and
    // stop all momentum so WASD displacement can be projected onto
    // the screen forward/right vectors.
    setCamYaw(yaw, pitch, dist) {
      S.camMode = 'orbit';
      S.cam.yaw = yaw; S.cam.pitch = pitch ?? 0.5; S.cam.dist = dist ?? 60;
      syncCamera(); camManualTimer = 30;
    },
    halt() { vel.x = 0; vel.z = 0; S.speed = 0; S.moving = false; },
    start: startGame,
    teleport(x, z) { S.player.x = x; S.player.z = z; S.player.y = Math.max(W.height(x, z), 0); },
    talk() { const npc = nearestNPC(); if (npc) startDialogue(npc); return !!npc; },
    advanceDialogue() { nextDialogue(true); },
    board() { toggleSkiff(); return S.riding; },
    interact,
    collectAll() { for (const sh of W.SHARDS) if (!sh.taken && S.shards < 5) { sh.taken = true; S.shards++; } if (S.quest === 1) advanceQuest(); },
  };
})();
