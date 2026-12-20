[![reward](https://make.fun/badge/best-flight-game-20261220-1200.svg)](https://make.fun/bounty/best-flight-game-20261220-1200)
[![rank](https://make.fun/badge/best-flight-game-20261220-1200/dengjunqian2/skyward-courier-ii/rank.svg)](https://make.fun/bounty/best-flight-game-20261220-1200/leaderboard)
[![reward](https://make.fun/badge/best-flight-game-20261220-1200/dengjunqian2/skyward-courier-ii/reward.svg)](https://make.fun/bounty/best-flight-game-20261220-1200)

# 苍穹航线 II · Skyward Courier II

A complete chase-camera flight game in pure static HTML/CSS/JS — no dependencies,
no external assets, no network requests. Everything (terrain, aircraft, clouds,
sound) is procedural. Entry for the [make.fun best flight game bounty](https://make.fun/bounty/best-flight-game-20261220-1200).

![Flight](screenshots/1-flight.jpg)

## Content

- **10 aircraft** — trainer, biplane, seaplane, jet, glider, cargo hauler, stunt
  plane, night flyer, fire bomber, polar explorer; each with its own speed / lift /
  stall / cargo / fuel-burn / wind-resistance parameters, 3 liveries, and a codex
  radar chart. Unlocked with stars.
- **8 maps** — Dawn Archipelago, Canyon Corridor, Snowpeak Pass, Desert Oasis,
  Nightfall Harbour, Storm Cloudsea, Volcano Isle, Aurora Icecap; each with its own
  heightfield terrain, obstacles (towers, windmills, balloons, lighthouses, bridges,
  peaks, bird flocks), weather (fog, rain, snow, crosswind, thermals, thunderstorm)
  and day/night lighting.
- **6 modes** — Courier Route (ring chain + delivery + landing), Checkpoint Race
  (timing + best-run ghost), Free Flight (star/landmark collecting), Stunt Challenge
  (rolls, loops, low passes, bridge threading, combos), Daily Route (date-seeded,
  same for everyone), Rescue Mission (timed SOS + precision cargo drops).
- **48 routes** (8 maps × 6, rising difficulty) + **12 stunt trials** + **8 rescue
  ops**, star ratings, **40 achievements**, statistics, settings, localStorage save,
  full Chinese/English bilingual UI, WebAudio-synthesized engine/wind/chime/alarm
  sound, title screen, tutorial, pause and debrief screens.

## Flight model

Fixed-step physics: lift ∝ airspeed² × angle of attack (flaps add lift and drag),
stall with buffet and nose-drop, pitch/roll/yaw with banked turns, throttle, gear,
brakes, wind + gusts + turbulence, thermals, ground effect, graded collision damage
(terrain / obstacles / birds / water), runway / water / ice landing evaluation
(sink rate, bank, pitch, gear), fuel burn with dead-stick glide, and ballistic
cargo drops with parachute drift.

## Controls

| Key | Action |
|---|---|
| ↑↓←→ / WASD | pitch & roll (hold to loop / barrel-roll) |
| Shift / Ctrl | throttle up / down |
| Space | ground brake |
| F | flaps |
| G | landing gear |
| B | drop cargo |
| C | chase / cockpit / overhead view |
| P / Esc | pause |
| R | restart |

Mouse drag also steers. HUD shows airspeed, altitude, vertical speed, compass
ribbon, fuel/hull/cargo/throttle bars, attitude indicator, minimap, target arrow
with distance, ring counter, timer, and stall/terrain/fuel warnings.

## Run

Serve the folder statically and open `game/index.html`, or build the dossier:

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

`main.ts` (Node 22, standard library only) copies `game/` and `screenshots/` to the
output directory and writes `dossier.json` with the vendored make.fun library.
Screenshot presets: `game/index.html?shot=1` … `?shot=4`.

## License

MIT — see [LICENSE](LICENSE).
