// Aurora Archipelago — world geography: analytic heightfield islands,
// landmarks, roads, seeded decoration, NPCs, shards and quest data.
// Original code; no libraries, no assets, no network.
//
// Decoration contract for render.js (all arrays are static, seeded):
//   Every item has { x, z, h } (h = terrain height at x,z) plus, where
//   noted, s (scale), rot (yaw radians), ph (animation phase 0..2π),
//   c (palette/variant index) and kind (string variant).
//   TREES    { s, kind:'pine'|'oak'|'sakura', ph, rot, c:0..2, lean, village? }
//   ROCKS    { s, rot, c:0..2, ph }        FLOWERS { c:0..3, ph, s, hue:0..1 }
//   LANTERNS { s, ph, c:0..1 }             CACTI   { s, rot, ph, c:0..1 }
//   BUSHES   { s, rot, c:0..3, ph }        GRASS   { s, rot, c:0..2, ph }
//   MUSHROOMS{ s, rot, c:0..2, ph }        CRYSTALS{ s, rot, c:0..2, ph }
//   REEDS    { s, rot, c:0..1, ph }        CRATES  { s, rot, kind:'crate'|'barrel', c:0..2, stack:0|1 }
//   BANNERS  { s, rot, c:0..4, ph }        FENCES  { x2, z2, h2, rot, len, s, c:0..1 }
//   Render should distance-cull GRASS/FLOWERS hard (<=90) and the rest
//   at <=240; counts are sized for that (see totals at the bottom).
(function () {
  'use strict';
  // Deterministic RNG so every visit sees the same archipelago.
  let seed = 20261226;
  function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
  function rr(a, b) { return a + rnd() * (b - a); }
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  const WORLD = 260; // half-extent of the playable sea
  // Gaussian islands: x, z, radius, height, biome tint key
  const ISLANDS = [
    { x: 0,    z: 55,   r: 105, h: 13, biome: 'meadow' },
    { x: -155, z: -125, r: 58,  h: 20, biome: 'rock'   }, // lighthouse isle
    { x: 155,  z: -145, r: 78,  h: 38, biome: 'snow'   }, // snowpeak
    { x: 175,  z: 75,   r: 62,  h: 12, biome: 'sakura' },
    { x: -175, z: 95,   r: 68,  h: 10, biome: 'desert' },
    { x: 25,   z: -185, r: 55,  h: 16, biome: 'falls'  }, // waterfall lake isle
    { x: -60,  z: -55,  r: 46,  h: 8,  biome: 'meadow' }, // windmill knoll
    { x: 95,   z: -35,  r: 40,  h: 7,  biome: 'meadow' }, // shrine islet
  ];
  // Quest / landmark anchors: fine terrain detail fades to zero near
  // these so gameplay points never drift when detail is added.
  const ANCHORS = [
    [0, 55], [-155, -125], [155, -145], [175, 75], [-175, 95], [25, -185],
    [-60, -55], [95, -35], [-95, 165], [4, 48], [-6, 8], [70, 60],
    [-70, 75], [45, 5], [-30, 10],
  ];
  function noise(x, z) {
    return Math.sin(x * 0.045 + z * 0.021) * 1.1
         + Math.sin(x * 0.013 - z * 0.037 + 2.1) * 1.6
         + Math.sin((x + z) * 0.09) * 0.45;
  }
  // Small-amplitude detail octave: breaks up the perfectly round
  // coastlines and adds gentle undulation inland. Max |detail| ~0.26,
  // scaled by land-ness and faded out near anchors, so the large-scale
  // height pattern (and every quest point) is unchanged.
  function detail(x, z) {
    return Math.sin(x * 0.31 + z * 0.17) * 0.09
         + Math.sin(x * 0.13 - z * 0.29 + 1.7) * 0.12
         + Math.sin((x - z) * 0.53 + 0.6) * 0.05;
  }
  function height(x, z) {
    let h = -3.2;
    for (const i of ISLANDS) {
      const dx = x - i.x, dz = z - i.z;
      h += i.h * Math.exp(-(dx * dx + dz * dz) / (i.r * i.r));
    }
    const land = clamp((h + 1) / 6, 0, 1);
    // Coast factor reaches a little below sea level so shorelines wiggle.
    const coast = clamp((h + 2.2) / 5, 0, 1);
    let anchorFade = 1;
    for (const [ax, az] of ANCHORS) {
      const d = Math.hypot(x - ax, z - az);
      if (d < 32) anchorFade = Math.min(anchorFade, clamp((d - 10) / 22, 0, 1));
    }
    return h + noise(x, z) * land + detail(x, z) * coast * anchorFade;
  }
  function biomeAt(x, z, h) {
    if (h < 0.55) return 'sand';
    let best = null, bd = 1e9;
    for (const i of ISLANDS) {
      const d = (x - i.x) ** 2 + (z - i.z) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    const base = best ? best.biome : 'meadow';
    // Wavy snowline + rocky band below it (desert keeps its own tint).
    const snowLine = 23 + Math.sin(x * 0.05 + z * 0.031) * 1.6;
    if (h > snowLine) return 'snow';
    if (h > 17.5 && base !== 'desert') return 'rock';
    // Steep ground reads as exposed rock/cliff, whatever the island.
    if (h > 2.5 && base !== 'desert' && base !== 'sand') {
      const e = 2.2;
      const gx = (height(x + e, z) - height(x - e, z)) / (2 * e);
      const gz = (height(x, z + e) - height(x, z - e)) / (2 * e);
      if (gx * gx + gz * gz > 0.85) return 'rock';
    }
    return base;
  }

  const LANDMARKS = [
    { id: 'village',    name: 'Emberwick Village', x: 0,    z: 55,   icon: '⌂' },
    { id: 'lighthouse', name: 'Gullspire Lighthouse', x: -155, z: -125, icon: '♜' },
    { id: 'snowpeak',   name: 'Aurora Observatory', x: 155, z: -145, icon: '✦' },
    { id: 'sakura',     name: 'Blossom Shrine', x: 175, z: 75,  icon: '❀' },
    { id: 'ruins',      name: 'Sunken Court Ruins', x: -175, z: 95, icon: '♟' },
    { id: 'falls',      name: 'Mirrorfall Lake', x: 25, z: -185, icon: '≈' },
    { id: 'windmill',   name: 'Windmill Knoll', x: -60, z: -55, icon: '✿' },
    { id: 'shrine',     name: 'Tide Shrine Islet', x: 95, z: -35, icon: '⛩' },
    { id: 'wreck',      name: 'Wreck of the Ninth Bell', x: -95, z: 165, icon: '⚓' },
  ];
  // Roads / causeways between landmarks (drawn as ribbons, flattened feel).
  const ROADS = [
    [[0, 55], [-30, 10], [-60, -55], [-105, -95], [-155, -125]],
    [[0, 55], [45, 5], [95, -35], [130, -95], [155, -145]],
    [[0, 55], [70, 60], [130, 70], [175, 75]],
    [[0, 55], [-70, 75], [-130, 88], [-175, 95]],
    [[-60, -55], [-15, -120], [25, -185]],
    [[95, -35], [70, -115], [25, -185]],
    [[0, 55], [-45, 120], [-95, 165]],
  ];
  function distToRoads(x, z) {
    let best = 1e9;
    for (const road of ROADS) for (let i = 0; i < road.length - 1; i++) {
      const [ax, az] = road[i], [bx, bz] = road[i + 1];
      const dx = bx - ax, dz = bz - az;
      const t = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz), 0, 1);
      const px = ax + dx * t - x, pz = az + dz * t - z;
      best = Math.min(best, px * px + pz * pz);
    }
    return Math.sqrt(best);
  }

  const HOUSES = [];
  const houseSpots = [[-16, 38], [14, 34], [-24, 62], [22, 66], [-8, 82], [16, 88], [-34, 44], [34, 48], [2, 24]];
  for (const [x, z] of houseSpots) HOUSES.push({ x, z, rot: rr(-0.5, 0.5), s: rr(0.85, 1.25), hue: rr(0, 1) });
  function distToHouses(x, z) {
    let best = 1e9;
    for (const hs of HOUSES) best = Math.min(best, Math.hypot(x - hs.x, z - hs.z));
    return best;
  }
  // Bias samples toward island landmass so density lands where the
  // player actually walks, instead of wasting attempts on open sea.
  function samplePoint() {
    if (rnd() < 0.74) {
      const isl = ISLANDS[Math.floor(rnd() * ISLANDS.length)];
      const a = rr(0, Math.PI * 2), r = isl.r * Math.sqrt(rnd()) * 1.02;
      return [isl.x + Math.cos(a) * r, isl.z + Math.sin(a) * r];
    }
    return [rr(-248, 248), rr(-248, 248)];
  }

  const TREES = [], ROCKS = [], FLOWERS = [], LANTERNS = [], CACTI = [];
  const BUSHES = [], GRASS = [], MUSHROOMS = [], CRYSTALS = [], REEDS = [];
  const FENCES = [], CRATES = [], BANNERS = [];

  // ---- trees: ~492 wild + ~28 village ornamentals = ~520 ----
  for (let n = 0; n < 4200 && TREES.length < 492; n++) {
    const [x, z] = samplePoint(), h = height(x, z);
    if (h < 1.3 || h > 26.5) continue;
    if (distToRoads(x, z) < 5.5) continue;
    if (Math.hypot(x, z - 55) < 34) continue; // village gets its own trees below
    const b = biomeAt(x, z, h);
    if (b === 'desert' && rnd() < 0.85) continue; // desert stays sparse
    TREES.push({
      x, z, h, s: rr(0.75, 1.8), rot: rr(0, 6.28), c: Math.floor(rr(0, 3)),
      lean: rr(-0.06, 0.06),
      kind: b === 'sakura' ? 'sakura' : (b === 'snow' || b === 'rock' ? 'pine' : (rnd() < 0.52 ? 'pine' : 'oak')),
      ph: rr(0, 6.28),
    });
  }
  // Village ornamentals: sakura + oak dotted between the houses,
  // kept off roads, doorways and the plaza centre.
  for (let n = 0; n < 600 && TREES.length < 520; n++) {
    const a = rr(0, Math.PI * 2), r = rr(9, 36);
    const x = Math.cos(a) * r, z = 55 + Math.sin(a) * r, h = height(x, z);
    if (h < 1 || distToRoads(x, z) < 6 || distToHouses(x, z) < 8.5) continue;
    if (Math.hypot(x - 4, z - 48) < 7 || Math.hypot(x + 12, z - 30) < 7) continue; // NPC spots
    TREES.push({
      x, z, h, s: rr(0.62, 1.12), rot: rr(0, 6.28), c: Math.floor(rr(0, 3)),
      lean: rr(-0.04, 0.04), kind: rnd() < 0.55 ? 'sakura' : 'oak',
      ph: rr(0, 6.28), village: true,
    });
  }

  // ---- rocks: boulders, cliff scree and shoreline stones ----
  for (let n = 0; n < 900 && ROCKS.length < 340; n++) {
    const [x, z] = samplePoint(), h = height(x, z);
    if (h < -0.9) continue;
    if (h > 1.2 && distToRoads(x, z) < 4.5) continue;
    if (Math.hypot(x, z - 55) < 30 && rnd() < 0.8) continue;
    ROCKS.push({ x, z, h, s: h < 0.6 ? rr(0.5, 1.5) : rr(0.55, 2.8), rot: rr(0, 6.28), c: Math.floor(rr(0, 3)), ph: rr(0, 6.28) });
  }

  // ---- flowers: meadows in bloom (~900, cull hard in render) ----
  for (let n = 0; n < 3200 && FLOWERS.length < 900; n++) {
    const [x, z] = samplePoint(), h = height(x, z);
    if (h < 0.9 || h > 20 || distToRoads(x, z) < 3.2) continue;
    const b = biomeAt(x, z, h);
    if ((b === 'desert' || b === 'rock' || b === 'snow') && rnd() < 0.88) continue;
    FLOWERS.push({ x, z, h, c: Math.floor(rr(0, 4)), hue: rnd(), s: rr(0.7, 1.5), ph: rr(0, 6.28) });
  }

  // ---- lanterns: denser along roads, alternating sides, + village ring ----
  for (const road of ROADS) for (let i = 0; i < road.length - 1; i++) {
    const [ax, az] = road[i], [bx, bz] = road[i + 1];
    const len = Math.hypot(bx - ax, bz - az), steps = Math.floor(len / 19);
    const nx = -(bz - az) / len, nz = (bx - ax) / len;
    for (let s = 1; s <= steps; s++) {
      const t = s / (steps + 1), side = s % 2 ? 1 : -1;
      const x = ax + (bx - ax) * t + nx * 4.1 * side;
      const z = az + (bz - az) * t + nz * 4.1 * side;
      const h = height(x, z);
      if (h > 0.35) LANTERNS.push({ x, z, h, s: rr(0.9, 1.15), c: rnd() < 0.75 ? 0 : 1, ph: rr(0, 6.28) });
    }
  }
  for (let i = 0; i < 10; i++) {
    const a = i / 10 * Math.PI * 2 + 0.31;
    const x = Math.cos(a) * 13.5, z = 55 + Math.sin(a) * 13.5;
    if (distToRoads(x, z) > 4) LANTERNS.push({ x, z, h: height(x, z), s: 1.1, c: 0, ph: rr(0, 6.28) });
  }

  for (let n = 0; n < 220 && CACTI.length < 95; n++) {
    const x = -175 + rr(-52, 52), z = 95 + rr(-52, 52), h = height(x, z);
    if (h > 1.1 && distToRoads(x, z) > 5.5)
      CACTI.push({ x, z, h, s: rr(0.7, 1.8), rot: rr(0, 6.28), c: Math.floor(rr(0, 2)), ph: rr(0, 6.28) });
  }

  // ---- bushes: soft green (and blossom) mounds everywhere inhabited ----
  for (let n = 0; n < 1600 && BUSHES.length < 430; n++) {
    const [x, z] = samplePoint(), h = height(x, z);
    if (h < 0.9 || h > 21 || distToRoads(x, z) < 3.6) continue;
    const b = biomeAt(x, z, h);
    if (b === 'snow' || b === 'rock') continue;
    if (b === 'desert' && rnd() < 0.7) continue;
    if (distToHouses(x, z) < 5) continue;
    BUSHES.push({
      x, z, h, s: rr(0.6, 1.6), rot: rr(0, 6.28), ph: rr(0, 6.28),
      c: b === 'sakura' ? (rnd() < 0.6 ? 3 : 0) : Math.floor(rr(0, 3)),
    });
  }

  // ---- grass tufts: ground texture near the player (~1300 points) ----
  for (let n = 0; n < 4200 && GRASS.length < 1300; n++) {
    const [x, z] = samplePoint(), h = height(x, z);
    if (h < 0.75 || h > 19 || distToRoads(x, z) < 2.6) continue;
    const b = biomeAt(x, z, h);
    if (b === 'snow' || b === 'rock') continue;
    GRASS.push({
      x, z, h, s: rr(0.6, 1.5), rot: rr(0, 6.28), ph: rr(0, 6.28),
      c: b === 'desert' ? 2 : Math.floor(rr(0, 2)), // c:2 = dry straw
    });
  }

  // ---- mushrooms: clustered at tree bases, glow at night ----
  for (let n = 0; n < 500 && MUSHROOMS.length < 150; n++) {
    const tr = TREES[Math.floor(rnd() * TREES.length)];
    if (!tr || tr.kind === 'sakura' && rnd() < 0.5) continue;
    const a = rr(0, 6.28), r = rr(1.4, 4.2);
    const x = tr.x + Math.cos(a) * r, z = tr.z + Math.sin(a) * r, h = height(x, z);
    if (h < 0.9 || h > 22 || distToRoads(x, z) < 3) continue;
    MUSHROOMS.push({ x, z, h, s: rr(0.5, 1.5), rot: rr(0, 6.28), c: Math.floor(rr(0, 3)), ph: rr(0, 6.28) });
  }

  // ---- crystal clusters: snowpeak, lighthouse rock, falls, shrine ----
  const crystalSpots = [[155, -145, 46], [-155, -125, 34], [25, -185, 32], [95, -35, 24], [175, 75, 30]];
  for (let n = 0; n < 600 && CRYSTALS.length < 110; n++) {
    const [cx, cz, cr] = crystalSpots[Math.floor(rnd() * crystalSpots.length)];
    const a = rr(0, 6.28), r = cr * Math.sqrt(rnd());
    const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r, h = height(x, z);
    if (h < 1.2 || distToRoads(x, z) < 5) continue;
    if (Math.hypot(x - cx, z - cz) < 9) continue; // keep landmark footprints clear
    CRYSTALS.push({ x, z, h, s: rr(0.5, 1.9), rot: rr(0, 6.28), c: Math.floor(rr(0, 3)), ph: rr(0, 6.28) });
  }

  // ---- reeds at the waterline ----
  for (let n = 0; n < 4000 && REEDS.length < 280; n++) {
    // Sample the island fringe where the waterline actually is.
    const isl = ISLANDS[Math.floor(rnd() * ISLANDS.length)];
    const a = rr(0, 6.28), r = isl.r * rr(0.78, 1.32);
    const x = isl.x + Math.cos(a) * r, z = isl.z + Math.sin(a) * r, h = height(x, z);
    if (h < -0.35 || h > 0.95 || distToRoads(x, z) < 3.5) continue;
    REEDS.push({ x, z, h: Math.max(h, -0.2), s: rr(0.7, 1.6), rot: rr(0, 6.28), c: Math.floor(rr(0, 2)), ph: rr(0, 6.28) });
  }

  // ---- fences: village ring (gaps at road exits) + a pasture pen ----
  (function fences() {
    const exits = [[-30, 10], [45, 5], [70, 60], [-70, 75], [-45, 120]]
      .map(([x, z]) => Math.atan2(z - 55, x));
    const R = 40, step = 4.3 / R;
    for (let a = 0; a < Math.PI * 2; a += step) {
      const mid = a + step / 2;
      if (exits.some(e => Math.abs(Math.atan2(Math.sin(mid - e), Math.cos(mid - e))) < 0.17)) continue;
      const x = Math.cos(a) * R, z = 55 + Math.sin(a) * R;
      const x2 = Math.cos(a + step) * R, z2 = 55 + Math.sin(a + step) * R;
      if (distToRoads(x, z) < 4.6 || distToHouses(x, z) < 6) continue;
      FENCES.push({ x, z, h: height(x, z), x2, z2, h2: height(x2, z2), rot: -mid, len: 4.3, s: 1, c: 0 });
    }
    // rectangular pasture west of the village
    const pen = [[-44, 72], [-26, 72], [-26, 88], [-44, 88]];
    for (let e = 0; e < 4; e++) {
      const [ax, az] = pen[e], [bx, bz] = pen[(e + 1) % 4];
      const len = Math.hypot(bx - ax, bz - az), segs = Math.floor(len / 4.3);
      for (let sgm = 0; sgm < segs; sgm++) {
        if (e === 1 && sgm === 1) continue; // gate gap
        const x = ax + (bx - ax) * sgm / segs, z = az + (bz - az) * sgm / segs;
        const x2 = ax + (bx - ax) * (sgm + 1) / segs, z2 = az + (bz - az) * (sgm + 1) / segs;
        FENCES.push({ x, z, h: height(x, z), x2, z2, h2: height(x2, z2), rot: Math.atan2(bz - az, bx - ax), len: len / segs, s: 0.95, c: 1 });
      }
    }
  })();

  // ---- crates & barrels: by houses, the dock and landmark yards ----
  (function crates() {
    const spots = [];
    for (const hs of HOUSES) spots.push([hs.x + rr(4.5, 7) * (rnd() < 0.5 ? -1 : 1), hs.z + rr(-4, 4), 3]);
    spots.push([-11, 16, 4], [-1, 20, 3], [-10, 4, 3]);        // dock
    spots.push([166, 84, 3], [-166, -116, 3], [86, -27, 2], [-52, -47, 3], [-186, 86, 2], [34, -176, 2]);
    for (const [cx, cz, count] of spots) {
      for (let i = 0; i < count; i++) {
        const x = cx + rr(-2.4, 2.4), z = cz + rr(-2.4, 2.4), h = height(x, z);
        if (distToRoads(x, z) < 3.4) continue;
        CRATES.push({
          x, z, h: Math.max(h, 0.2), s: rr(0.8, 1.25), rot: rr(0, 6.28),
          kind: rnd() < 0.55 ? 'crate' : 'barrel', c: Math.floor(rr(0, 3)),
          stack: rnd() < 0.3 ? 1 : 0,
        });
      }
    }
  })();

  // ---- banner poles: plaza ring, road gates, shrine approaches ----
  (function banners() {
    const add = (x, z, s) => {
      if (distToRoads(x, z) < 3.8 || distToHouses(x, z) < 5) return;
      BANNERS.push({ x, z, h: height(x, z), s: s || rr(0.9, 1.2), rot: rr(0, 6.28), c: Math.floor(rr(0, 5)), ph: rr(0, 6.28) });
    };
    for (let i = 0; i < 8; i++) {
      const a = i / 8 * Math.PI * 2 + 0.39;
      add(Math.cos(a) * 10.5, 55 + Math.sin(a) * 10.5, 1.15);
    }
    // pairs flanking each road exit from the village
    for (const [tx, tz] of [[-30, 10], [45, 5], [70, 60], [-70, 75], [-45, 120]]) {
      const dx = tx, dz = tz - 55, len = Math.hypot(dx, dz);
      const ux = dx / len, uz = dz / len, px = -uz, pz = ux;
      add(ux * 30 + px * 5.2, 55 + uz * 30 + pz * 5.2);
      add(ux * 30 - px * 5.2, 55 + uz * 30 - pz * 5.2);
    }
    add(168, 66); add(182, 66); add(88, -28); add(102, -28);   // shrines
    add(-162, -117); add(-148, -117); add(-67, -48); add(-53, -48); // lighthouse, windmill
    add(18, -176); add(32, -176); add(-183, 87); add(-167, 87);     // falls, ruins
  })();

  const SHARDS = [
    [-60, -55], [95, -35], [175, 75], [-175, 95], [25, -185], [-155, -125],
    [155, -145], [-95, 165], [70, 60], [-70, 75], [45, 5], [-30, 10],
  ].map(([x, z], i) => ({ id: i, x, z, h: Math.max(height(x, z), 0), taken: false }));

  const NPCS = [
    { id: 'mara', name: 'Elder Mara', x: 4, z: 48, color: '#c94f6d',
      lines: ['The Ninth Beacon has gone dark, traveller, and the aurora is fading with it.',
              'Gather five star shards from the isles, then wake the old skiff at the dock.',
              'Ride the buoy gates, climb to the Observatory, and light the beacon once more.'] },
    { id: 'pip', name: 'Pip the Fisher', x: -12, z: 30, color: '#3f8f6f',
      lines: ['Fish jump where the water sparkles. So do star shards, come to think of it.',
              'Your skiff loves open water — she is faster there than on land, mind.'] },
    { id: 'sana', name: 'Sana of the Shrine', x: 168, z: 68, color: '#e58bb1',
      lines: ['The blossoms fall upward here when the aurora sings. Watch at dusk.',
              'Press M for the chart. The gold route always knows the way.'] },
    { id: 'rook', name: 'Keeper Rook', x: -148, z: -118, color: '#5b7fb8',
      lines: ['Gullspire has burned for ninety years. The Ninth Beacon is older still.',
              'Mind the snowpeak wind — glide with SPACE and it will carry you home.'] },
  ];

  const GATES = [ // buoy gates for the skiff trial, across the southern bay
    { x: -40, z: 150 }, { x: -95, z: 190 }, { x: -160, z: 150 },
  ];

  const QUESTS = [
    { title: 'The Darkening Sky', text: 'Speak with Elder Mara in Emberwick Village', target: { x: 4, z: 48 } },
    { title: 'Star Shards', text: 'Gather 5 star shards across the isles', target: null },
    { title: 'Wake the Skiff', text: 'Board the hover-skiff at the village dock (F)', target: { x: -6, z: 8 } },
    { title: 'The Buoy Trial', text: 'Ride the skiff through 3 buoy gates in the bay', target: null },
    { title: 'The Ninth Beacon', text: 'Climb to the Aurora Observatory and light the beacon (E)', target: { x: 155, z: -145 } },
    { title: 'Aurora Restored', text: 'Return to Emberwick Village for the festival', target: { x: 0, z: 55 } },
  ];

  window.OW_WORLD = { WORLD, ISLANDS, height, biomeAt, LANDMARKS, ROADS, HOUSES,
    TREES, ROCKS, FLOWERS, LANTERNS, CACTI, BUSHES, GRASS, MUSHROOMS, CRYSTALS,
    REEDS, FENCES, CRATES, BANNERS, SHARDS, NPCS, GATES, QUESTS, distToRoads };
})();
