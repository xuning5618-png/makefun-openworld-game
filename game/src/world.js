// Aurora Archipelago — world geography: analytic heightfield islands,
// landmarks, roads, seeded decoration, NPCs, shards and quest data.
// Original code; no libraries, no assets, no network.
(function () {
  'use strict';
  // Deterministic RNG so every visit sees the same archipelago.
  let seed = 20261226;
  function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
  function rr(a, b) { return a + rnd() * (b - a); }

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
  function noise(x, z) {
    return Math.sin(x * 0.045 + z * 0.021) * 1.1
         + Math.sin(x * 0.013 - z * 0.037 + 2.1) * 1.6
         + Math.sin((x + z) * 0.09) * 0.45;
  }
  function height(x, z) {
    let h = -3.2;
    for (const i of ISLANDS) {
      const dx = x - i.x, dz = z - i.z;
      h += i.h * Math.exp(-(dx * dx + dz * dz) / (i.r * i.r));
    }
    const land = Math.max(0, Math.min(1, (h + 1) / 6));
    return h + noise(x, z) * land;
  }
  function biomeAt(x, z, h) {
    if (h < 0.6) return 'sand';
    let best = null, bd = 1e9;
    for (const i of ISLANDS) {
      const d = (x - i.x) ** 2 + (z - i.z) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    if (h > 24) return 'snow';
    return best ? best.biome : 'meadow';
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
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
      const px = ax + dx * t - x, pz = az + dz * t - z;
      best = Math.min(best, px * px + pz * pz);
    }
    return Math.sqrt(best);
  }

  const HOUSES = [];
  const houseSpots = [[-16, 38], [14, 34], [-24, 62], [22, 66], [-8, 82], [16, 88], [-34, 44], [34, 48], [2, 24]];
  for (const [x, z] of houseSpots) HOUSES.push({ x, z, rot: rr(-0.5, 0.5), s: rr(0.85, 1.25), hue: rr(0, 1) });

  const TREES = [], ROCKS = [], FLOWERS = [], LANTERNS = [], CACTI = [];
  for (let n = 0; n < 900 && TREES.length < 340; n++) {
    const x = rr(-245, 245), z = rr(-245, 245), h = height(x, z);
    if (h < 1.4 || h > 26) continue;
    if (distToRoads(x, z) < 7) continue;
    if (Math.hypot(x, z - 55) < 42) continue; // keep village clear
    const b = biomeAt(x, z, h);
    TREES.push({ x, z, h, s: rr(0.8, 1.7), kind: b === 'sakura' ? 'sakura' : (b === 'snow' || b === 'rock' ? 'pine' : (rnd() < 0.55 ? 'pine' : 'oak')), ph: rr(0, 6.28) });
  }
  for (let n = 0; n < 260; n++) {
    const x = rr(-250, 250), z = rr(-250, 250), h = height(x, z);
    if (h < -0.5) continue;
    ROCKS.push({ x, z, h, s: rr(0.6, 2.6), rot: rr(0, 6.28) });
  }
  for (let n = 0; n < 420; n++) {
    const x = rr(-240, 240), z = rr(-240, 240), h = height(x, z);
    if (h < 1 || h > 20 || distToRoads(x, z) < 4) continue;
    FLOWERS.push({ x, z, h, c: Math.floor(rr(0, 4)), ph: rr(0, 6.28) });
  }
  for (const road of ROADS) for (let i = 0; i < road.length - 1; i++) {
    const [ax, az] = road[i], [bx, bz] = road[i + 1];
    const len = Math.hypot(bx - ax, bz - az), steps = Math.floor(len / 26);
    for (let s = 1; s <= steps; s++) {
      const t = s / (steps + 1), x = ax + (bx - ax) * t, z = az + (bz - az) * t;
      const h = height(x, z);
      if (h > 0.4) LANTERNS.push({ x: x + 3.4, z: z + 2.2, h });
    }
  }
  for (let n = 0; n < 60; n++) {
    const x = -175 + rr(-48, 48), z = 95 + rr(-48, 48), h = height(x, z);
    if (h > 1.2 && distToRoads(x, z) > 6) CACTI.push({ x, z, h, s: rr(0.8, 1.6) });
  }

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
    TREES, ROCKS, FLOWERS, LANTERNS, CACTI, SHARDS, NPCS, GATES, QUESTS, distToRoads };
})();
