# Aurora Archipelago: The Ninth Beacon

[![make.fun · best-open-world-game-20261224-0000](https://make.fun/badge/best-open-world-game-20261224-0000.svg)](https://make.fun/bounty/best-open-world-game-20261224-0000?utm_source=github&utm_medium=readme&utm_campaign=best-open-world-game-20261224-0000)
[![rank](https://make.fun/badge/best-open-world-game-20261224-0000/xuning5618-png/makefun-openworld-game/rank.svg)](https://make.fun/bounty/best-open-world-game-20261224-0000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-open-world-game-20261224-0000)
[![reward](https://make.fun/badge/best-open-world-game-20261224-0000/xuning5618-png/makefun-openworld-game/reward.svg)](https://make.fun/bounty/best-open-world-game-20261224-0000?utm_source=github&utm_medium=readme&utm_campaign=best-open-world-game-20261224-0000)

A true-3D open-world adventure across nine aurora-lit isles. Cross one
seamless archipelago on foot and by hover-skiff: Emberwick Village, the
Gullspire Lighthouse, a blossom shrine, sunken desert ruins, Mirrorfall
Lake, a windmill knoll, a tide shrine, a wrecked bell-ship and the Aurora
Observatory on the snowpeak. Follow a six-quest story — speak with Elder
Mara, gather five star shards, wake the skiff, ride the buoy trial and
relight the Ninth Beacon before the aurora fades.

Rendered by an original hand-written WebGL 3D engine (no libraries):
a merged low-poly heightfield archipelago with directional sunlight,
animated water with shoreline foam, a gradient sky dome with stars and
aurora curtains, solid houses, lighthouse, torii gates, ruins and a
waterfall, plus a living minimap with a gold route and a full parchment
chart. The camera is a fully adjustable god-orbit rig — drag to rotate,
wheel to zoom from close third-person to a whole-archipelago overview,
Q/E to tilt — with 1/2/3 presets for follow, god view and free orbit.
Zero libraries, zero network, zero external assets — every sound is
synthesized with WebAudio.

## Play

Open `game/index.html` in a desktop browser, or serve it:

```
node serve.ts          # http://127.0.0.1:8141/
node main.ts           # build the make.fun dossier into ./out
```

## Controls

- **1 / 2 / 3** camera presets: follow · **god view** · free orbit (or the on-screen buttons)
- **Drag mouse** orbit azimuth + pitch · **wheel** zoom 12–340 · **Q / E** tilt pitch (E tap still talks) · right/middle-drag tilt+zoom · pinch on touch
- **WASD / arrows** move (camera-relative, also in god view)
- **SHIFT** sprint (stamina) · **SPACE** jump, hold in air to glide
- **E** talk / light the beacon · **F** board or leave the hover-skiff
- **M** parchment chart · **P** pause · **N** mute · **R** new voyage

## Features

- One seamless 520×520 world: nine named landmarks joined by lantern-lit
  roads and causeways, discovered with banner callouts as you arrive.
- Two ways to travel: on foot with sprint, jump and glide, or aboard a
  hover-skiff that is faster on open water — the buoy-gate trial needs it.
- Six-quest story chain with NPC dialogue, twelve star shards to find,
  a compass with objective diamond, minimap gold route and full chart.
- Day/night cycle: golden afternoons, dusk lanterns, aurora ribbons,
  stars, fireflies and a rotating lighthouse sweep.
- Storybook rendering: directional sunlight on faceted terrain, drifting
  clouds and birds, shoreline foam and sun glints, contact shadows,
  timber-framed houses with chimney smoke and lit windows, caped hero
  with a hand lantern, and hundreds of trees, bushes, grass tufts,
  mushrooms, crystals, reeds, fences and festival banners.
- Game feel: velocity-damped movement with lean, coyote time and jump
  buffering, landing squash and camera dip, speed FOV kick, skiff wake
  foam and roll, typewriter dialogue, ambient petals/snow/fireflies.
- Layered synth audio: eight-chord aurora pad progression with dreamy
  plucks, regional ambience (birds, gulls, crickets, wind chimes, waves
  that swell near water), surface-aware footsteps, skiff hum that tracks
  speed, shard arpeggios and quest fanfares.
- Title attract orbit, four-step tutorial coach and a completion screen
  with shards, landmarks, time and distance.

MIT licensed. Original code, art and sound — built for the make.fun
open world game bounty.
