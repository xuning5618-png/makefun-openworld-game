// Aurora Archipelago: The Ninth Beacon — game state, input, movement,
// quest chain, dialogue, discovery, particles and the main loop.
// An original open-world adventure: cross nine isles on foot and by
// hover-skiff, gather star shards and relight the Ninth Beacon.
(function () {
  'use strict';
  const W = window.OW_WORLD, R = window.OW_RENDER, A = window.OW_AUDIO;
  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const params = new URLSearchParams(location.search);
  const shot = params.get('shot');

  const S = {
    mode: 'title', t: 0, elapsed: 0, distance: 0,
    timeOfDay: 0.72, // start in golden late afternoon so the aurora wakes early
    player: { x: 0, z: 78, y: 0, vy: 0, yaw: Math.PI, walkPhase: 0, grounded: true },
    skiff: { x: -6, z: 8, y: 0.4, yaw: Math.PI },
    cam: { yaw: Math.PI, pitch: 0.34, dist: 30 },
    riding: false, moving: false, speed: 0, stamina: 1,
    quest: 0, shards: 0, gatesDone: 0, beaconLit: false,
    dialogue: null, banner: null, tutorial: null, prompt: null,
    mapOpen: false, paused: false,
    discovered: new Set(['village']), regionName: 'Emberwick Village',
    particles: [], questTarget: null, questText: '',
    tutStep: 0, talkedMara: false,
  };
  S.player.y = Math.max(W.height(S.player.x, S.player.z), 0);
  const keys = {};
  let lastStepPhase = 0;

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
  function burst(x, y, z, color, n, spread, up) {
    for (let i = 0; i < (n || 22); i++) {
      const a = Math.random() * Math.PI * 2, v = (Math.random() * 0.7 + 0.3) * (spread || 7);
      S.particles.push({
        x, y, z, vx: Math.cos(a) * v, vz: Math.sin(a) * v,
        vy: Math.random() * (up || 8) + 2,
        life: 0, maxLife: 0.9 + Math.random() * 0.9,
        color, size: 0.22 + Math.random() * 0.3,
      });
    }
  }
  function banner(text) { S.banner = { text, alpha: 0, age: 0 }; }
  function advanceQuest() {
    S.quest++;
    A.quest();
    burst(S.player.x, S.player.y + 5, S.player.z, '#ffd166', 34, 8, 11);
    if (S.quest >= W.QUESTS.length) {
      S.mode = 'complete';
      for (let i = 0; i < 5; i++)
        setTimeout(() => burst(S.player.x + (Math.random() - 0.5) * 40, S.player.y + 22 + Math.random() * 14,
          S.player.z + (Math.random() - 0.5) * 40,
          ['#ffd166', '#7fe0c3', '#ff8fab', '#8ec9ff'][i % 4], 40, 10, 6), i * 320);
    }
    refreshQuestText();
  }
  function startDialogue(npc) {
    S.dialogue = { name: npc.name, lines: npc.lines, idx: 0, text: npc.lines[0], npcId: npc.id };
    A.blip();
  }
  function nextDialogue() {
    if (!S.dialogue) return;
    S.dialogue.idx++;
    if (S.dialogue.idx >= S.dialogue.lines.length) {
      const id = S.dialogue.npcId;
      S.dialogue = null;
      if (id === 'mara' && S.quest === 0) { S.talkedMara = true; advanceQuest(); }
    } else {
      S.dialogue.text = S.dialogue.lines[S.dialogue.idx];
      A.blip();
    }
  }
  function nearestNPC() {
    let best = null, bd = 11;
    for (const npc of W.NPCS) {
      const d = Math.hypot(npc.x - S.player.x, npc.z - S.player.z);
      if (d < bd) { bd = d; best = npc; }
    }
    return best;
  }
  function startGame() {
    if (S.mode !== 'title') return;
    S.mode = 'play';
    A.init();
    S.tutStep = 1;
    banner('Emberwick Village');
    refreshQuestText();
  }
  function resetGame() {
    S.mode = 'play'; S.quest = 0; S.shards = 0; S.gatesDone = 0;
    S.beaconLit = false; S.riding = false; S.elapsed = 0; S.distance = 0;
    S.timeOfDay = 0.72; S.dialogue = null; S.mapOpen = false;
    S.player.x = 0; S.player.z = 78; S.player.yaw = Math.PI;
    S.player.y = Math.max(W.height(0, 78), 0);
    S.skiff.x = -6; S.skiff.z = 8;
    for (const sh of W.SHARDS) sh.taken = false;
    S.discovered = new Set(['village']);
    S.tutStep = 1;
    refreshQuestText();
  }

  // ---- staged screenshot scenes (real renders of the game's own code) ----
  function stageShot(name) {
    S.mode = 'play'; S.tutStep = 0; S.tutorial = null;
    if (name === 'title') {
      S.mode = 'title'; S.timeOfDay = 0.84;
      S.player.x = 0; S.player.z = 55; S.player.y = Math.max(W.height(0, 55), 0);
      S.cam.yaw = 2.62; S.cam.pitch = 0.40; S.cam.dist = 102;
    } else if (name === 'village') {
      S.timeOfDay = 0.70; S.quest = 1; S.shards = 2;
      S.player.x = 6; S.player.z = 74; S.player.y = Math.max(W.height(6, 74), 0);
      S.player.yaw = Math.PI; S.cam.yaw = Math.PI - 0.35; S.cam.pitch = 0.36; S.cam.dist = 34;
      S.dialogue = { name: 'Elder Mara', lines: [], idx: 0, text: 'Gather five star shards from the isles, then wake the old skiff at the dock.', npcId: 'mara' };
      banner('Emberwick Village'); S.banner.alpha = 1; S.banner.age = 1.2;
    } else if (name === 'skiff') {
      S.timeOfDay = 0.745; S.quest = 3; S.shards = 5; S.gatesDone = 1; S.riding = true;
      S.player.x = -66; S.player.z = 208; S.player.y = 0.4;
      S.player.yaw = Math.atan2(-95 - -66, 190 - 208);
      S.cam.yaw = S.player.yaw + 0.34; S.cam.pitch = 0.25; S.cam.dist = 42;
      S.speed = 30; S.moving = true;
      banner('The Buoy Trial'); S.banner.alpha = 1; S.banner.age = 1.2;
    } else if (name === 'beacon') {
      S.timeOfDay = 0.02; S.quest = 5; S.shards = 7; S.beaconLit = true;
      S.discovered = new Set(W.LANDMARKS.map(l => l.id));
      S.player.x = 136; S.player.z = -124; S.player.y = Math.max(W.height(136, -124), 0);
      S.player.yaw = Math.atan2(155 - 136, -145 - -124);
      S.cam.yaw = S.player.yaw + 0.42; S.cam.pitch = 0.15; S.cam.dist = 48;
      banner('Aurora Observatory'); S.banner.alpha = 1; S.banner.age = 1.2;
    } else if (name === 'map') {
      S.timeOfDay = 0.72; S.quest = 1; S.shards = 3; S.mapOpen = true;
      S.player.x = -30; S.player.z = 10; S.player.y = Math.max(W.height(-30, 10), 0);
      S.cam.yaw = Math.PI; S.cam.pitch = 0.4; S.cam.dist = 40;
    }
    refreshQuestText();
  }
  if (shot) stageShot(shot); else refreshQuestText();

  // ---- input ----
  addEventListener('keydown', e => {
    keys[e.code] = true;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab'].includes(e.code)) e.preventDefault();
    A.init();
    if (S.mode === 'title' && (e.code === 'Enter' || e.code === 'Space')) startGame();
    else if (S.mode === 'complete' && e.code === 'Enter') { S.mode = 'play'; }
    else if (e.code === 'KeyR' && S.mode !== 'title') resetGame();
    else if (e.code === 'KeyM' && S.mode === 'play') S.mapOpen = !S.mapOpen;
    else if (e.code === 'Escape') { S.mapOpen = false; S.dialogue = null; }
    else if (e.code === 'KeyP') S.paused = !S.paused;
    else if (e.code === 'KeyN') A.toggleMute();
    else if (e.code === 'KeyE' && S.mode === 'play') interact();
    else if (e.code === 'KeyF' && S.mode === 'play') toggleSkiff();
    else if (e.code === 'Space' && S.mode === 'play' && !S.riding && S.player.grounded) {
      S.player.vy = 11.5; S.player.grounded = false; A.jump();
      if (S.tutStep === 3) S.tutStep = 4;
    }
  });
  addEventListener('keyup', e => { keys[e.code] = false; });
  let dragging = false, lastMX = 0, lastMY = 0, dragMoved = 0;
  canvas.addEventListener('pointerdown', e => {
    A.init(); dragging = true; dragMoved = 0; lastMX = e.clientX; lastMY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', e => {
    if (!dragging) return;
    const dx = e.clientX - lastMX, dy = e.clientY - lastMY;
    dragMoved += Math.abs(dx) + Math.abs(dy);
    lastMX = e.clientX; lastMY = e.clientY;
    if (S.mode === 'play') {
      S.cam.yaw -= dx * 0.0052;
      S.cam.pitch = clamp(S.cam.pitch + dy * 0.0038, 0.08, 1.05);
      if (S.tutStep === 2 && dragMoved > 60) S.tutStep = 3;
    }
  });
  canvas.addEventListener('pointerup', () => {
    dragging = false;
    if (dragMoved < 6) {
      if (S.mode === 'title') startGame();
      else if (S.dialogue) nextDialogue();
    }
  });
  canvas.addEventListener('wheel', e => {
    S.cam.dist = clamp(S.cam.dist + Math.sign(e.deltaY) * 3.5, 16, 64);
  }, { passive: true });

  function interact() {
    if (S.dialogue) { nextDialogue(); return; }
    // light the beacon
    if (S.quest === 4 && Math.hypot(S.player.x - 155, S.player.z - -145) < 17) {
      S.beaconLit = true;
      A.beacon();
      burst(155, W.height(155, -145) + 21, -145, '#a8ffd8', 90, 13, 14);
      burst(155, W.height(155, -145) + 21, -145, '#ffd166', 60, 10, 10);
      banner('The Ninth Beacon Burns Again');
      advanceQuest();
      return;
    }
    const npc = nearestNPC();
    if (npc && !S.riding) startDialogue(npc);
  }
  function toggleSkiff() {
    if (S.riding) {
      S.riding = false;
      S.skiff.x = S.player.x; S.skiff.z = S.player.z; S.skiff.yaw = S.player.yaw;
      S.skiff.y = Math.max(W.height(S.skiff.x, S.skiff.z), 0.4);
      S.player.x += Math.cos(S.player.yaw) * 5;
      S.player.z -= Math.sin(S.player.yaw) * 5;
      S.player.y = Math.max(W.height(S.player.x, S.player.z), 0);
      A.board();
    } else if (Math.hypot(S.skiff.x - S.player.x, S.skiff.z - S.player.z) < 13) {
      S.riding = true;
      S.player.x = S.skiff.x; S.player.z = S.skiff.z; S.player.yaw = S.skiff.yaw;
      A.board();
      burst(S.player.x, S.player.y + 2, S.player.z, '#8ec9ff', 18, 6, 5);
      if (S.quest === 2) advanceQuest();
      if (S.tutStep === 4) S.tutStep = 0;
    }
  }

  function update(dt) {
    S.t += dt;
    if (shot) { updateParticles(dt); return; }
    if (S.paused) return;
    // title attract: slow orbit around the village isle
    if (S.mode === 'title') {
      if (!shot) {
        S.cam.yaw += dt * 0.055;
        S.cam.pitch = 0.34 + Math.sin(S.t * 0.16) * 0.07;
        S.cam.dist = 82;
        S.player.x = 0; S.player.z = 55;
        S.player.y = Math.max(W.height(0, 55), 0);
        S.timeOfDay = 0.86 + Math.sin(S.t * 0.02) * 0.03;
      }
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
    if (keys.KeyQ) S.cam.yaw += dt * 1.7;
    if (keys.KeyE && S.mode === 'play' && !S.dialogue) { /* interact on keydown */ }
    const wantMove = (ix !== 0 || iz !== 0) && !S.dialogue && !S.mapOpen && S.mode === 'play';
    const sprint = (keys.ShiftLeft || keys.ShiftRight) && S.stamina > 0.02;
    const groundH = Math.max(W.height(P.x, P.z), 0);
    const onWater = W.height(P.x, P.z) < 0.35;
    let maxSpeed = S.riding ? (onWater ? 40 : 30) : (sprint ? 23 : 14.5);
    if (!S.riding && onWater) maxSpeed = 8.5; // wading / swimming
    const accel = S.riding ? 26 : 60;
    if (wantMove) {
      const moveYaw = S.cam.yaw + Math.atan2(ix, iz);
      let dyaw = moveYaw - P.yaw;
      while (dyaw > Math.PI) dyaw -= Math.PI * 2;
      while (dyaw < -Math.PI) dyaw += Math.PI * 2;
      P.yaw += clamp(dyaw, -dt * (S.riding ? 2.1 : 7), dt * (S.riding ? 2.1 : 7));
      S.speed = Math.min(maxSpeed, S.speed + accel * dt);
      if (S.tutStep === 1) S.tutStep = 2;
    } else {
      S.speed = Math.max(0, S.speed - (S.riding ? 13 : 46) * dt);
    }
    S.moving = S.speed > 0.6;
    if (S.moving && S.mode === 'play') {
      const vx = Math.sin(P.yaw) * S.speed, vz = Math.cos(P.yaw) * S.speed;
      P.x = clamp(P.x + vx * dt, -W.WORLD, W.WORLD);
      P.z = clamp(P.z + vz * dt, -W.WORLD, W.WORLD);
      S.distance += S.speed * dt;
      P.walkPhase += dt * S.speed * 0.62;
      if (!S.riding && P.grounded && Math.floor(P.walkPhase / Math.PI) !== Math.floor(lastStepPhase / Math.PI))
        A.step(onWater);
      lastStepPhase = P.walkPhase;
      if (S.riding && S.speed > 9 && Math.random() < dt * 22)
        S.particles.push({ x: P.x - Math.sin(P.yaw) * 5.5, y: Math.max(W.height(P.x, P.z), 0) + 0.7,
          z: P.z - Math.cos(P.yaw) * 5.5, vx: (Math.random() - 0.5) * 3, vz: (Math.random() - 0.5) * 3,
          vy: 2.4 + Math.random() * 2.4, life: 0, maxLife: 0.8, color: onWater ? '#bfe6ff' : '#d8c9a0', size: 0.3 });
    }
    // stamina
    if (sprint && S.moving && !S.riding) S.stamina = Math.max(0, S.stamina - dt * 0.24);
    else S.stamina = Math.min(1, S.stamina + dt * 0.17);
    // vertical: gravity, glide, ground follow
    if (S.riding) {
      P.y += ((Math.max(W.height(P.x, P.z), 0.35) + 0.55) - P.y) * Math.min(1, dt * 5);
      P.grounded = true;
    } else {
      const gliding = keys.Space && !P.grounded && P.vy < 1;
      P.vy -= (gliding ? 6.5 : 30) * dt;
      if (gliding) P.vy = Math.max(P.vy, -4.2);
      P.y += P.vy * dt;
      const gh = Math.max(W.height(P.x, P.z), onWater ? -0.7 : 0);
      if (P.y <= gh) {
        if (!P.grounded && P.vy < -9) { A.land(); burst(P.x, gh + 0.6, P.z, '#d8e6f2', 12, 5, 4); }
        P.y = gh; P.vy = 0; P.grounded = true;
      } else P.grounded = false;
      if (gliding && Math.random() < dt * 16)
        S.particles.push({ x: P.x, y: P.y + 2.6, z: P.z, vx: 0, vz: 0, vy: -1,
          life: 0, maxLife: 0.7, color: '#a8ffd8', size: 0.26 });
    }
    // camera follow easing
    if (!dragging && S.moving && S.mode === 'play') {
      let dyaw = P.yaw - S.cam.yaw;
      while (dyaw > Math.PI) dyaw -= Math.PI * 2;
      while (dyaw < -Math.PI) dyaw += Math.PI * 2;
      S.cam.yaw += dyaw * Math.min(1, dt * (S.riding ? 1.5 : 0.55));
    }
    S.cam.dist += ((S.riding ? 40 : 30) - S.cam.dist) * Math.min(1, dt * 1.6);

    if (S.mode === 'play') {
      // shard pickup
      for (const sh of W.SHARDS) {
        if (!sh.taken && Math.hypot(sh.x - P.x, sh.z - P.z) < 6.5 && Math.abs(P.y - sh.h) < 9) {
          sh.taken = true; S.shards++;
          A.shard(S.shards);
          burst(sh.x, sh.h + 3.4, sh.z, '#ffd166', 30, 7, 10);
          if (S.quest === 1 && S.shards >= 5) advanceQuest(); else refreshQuestText();
        }
      }
      // buoy gates
      if (S.quest === 3 && S.riding) {
        const g = W.GATES[S.gatesDone];
        if (g && Math.hypot(g.x - P.x, g.z - P.z) < 11) {
          S.gatesDone++;
          A.gate();
          burst(g.x, 5, g.z, '#7fe0a8', 36, 9, 11);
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
        2: 'Drag the mouse to look around the archipelago',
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
    A.update(dt, { riding: S.riding, speed: S.speed, onWater: W.height(P.x, P.z) < 0.35 });
  }
  function updateParticles(dt) {
    for (const pt of S.particles) {
      pt.life += dt;
      pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.z += pt.vz * dt;
      pt.vy -= 7 * dt;
    }
    S.particles = S.particles.filter(pt => pt.life < pt.maxLife);
  }

  function resize() {
    const scale = Math.min(innerWidth / 1280, innerHeight / 800);
    canvas.style.width = Math.floor(1280 * scale) + 'px';
    canvas.style.height = Math.floor(800 * scale) + 'px';
  }
  addEventListener('resize', resize); resize();

  let last = performance.now();
  function frame(now) {
    const dt = clamp((now - last) / 1000, 0, 0.05);
    last = now;
    update(dt);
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
    start: startGame,
    teleport(x, z) { S.player.x = x; S.player.z = z; S.player.y = Math.max(W.height(x, z), 0); },
    talk() { const npc = nearestNPC(); if (npc) startDialogue(npc); return !!npc; },
    advanceDialogue() { nextDialogue(); },
    board() { toggleSkiff(); return S.riding; },
    interact,
    collectAll() { for (const sh of W.SHARDS) if (!sh.taken && S.shards < 5) { sh.taken = true; S.shards++; } if (S.quest === 1) advanceQuest(); },
  };
})();
