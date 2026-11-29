# GTA-VN

A GTA-inspired 3D multiplayer sandbox that runs in the browser. One procedural 2880 m asteroid: a downtown core ringed by harbour, mine, canyon, northern mountains and a wavy coastline, floating in space. Walk / drive / shoot / chat with other players, server-authoritative netcode, persistent guest profiles.

Built with Vite + TypeScript + Three.js on the client and Node + `ws` + `node:sqlite` on the server. All art is generated in code (geometry, canvas textures, WebAudio) — no external assets.

![GTA-VN city](docs/screenshot.png)

## Requirements

- Node.js 24.18+ (uses built-in `node:sqlite`; no native build step)
- pnpm 12+

## Quick start (development)

```bash
pnpm install
pnpm dev
```

- Client: http://localhost:5173 — open this URL.
- Game server: http://localhost:3001 (`/ws` is proxied by Vite, `/health` reports players and tick).
- Play with a second person on the same LAN: open `http://<your-ip>:5173` from the other machine.

The dev script starts both processes and stops them together with Ctrl+C.

## Production

```bash
pnpm build
pnpm start
```

`pnpm start` serves `dist/` and the WebSocket endpoint from a single port (default `3001`), so open http://localhost:3001.

Environment variables:

| Name | Default | Description |
|---|---|---|
| `PORT` | `3001` | HTTP + WebSocket port |
| `HOST` | `0.0.0.0` | Listen address |
| `DB_FILE` | `data/gta-vn.db` | SQLite profile database |
| `STATIC_DIR` | `dist` | Built client directory |

For public hosting, put the server behind a reverse proxy that upgrades `/ws` (wss in HTTPS).

## Controls

| Input | Action |
|---|---|
| `W A S D` | Move / drive |
| Mouse | Look |
| `Shift` | Sprint, or nitro boost while driving |
| `Space` | Jump (on foot) / handbrake (in vehicle) / deploy parachute while falling / climb while flying |
| `Ctrl` / `C` | Descend while flying a helicopter |
| `F` | Enter or exit the nearest vehicle, including as a passenger |
| `L` | Toggle vehicle headlights (auto-on at night) |
| `N` | Cycle the car radio channel |
| `Left mouse` | Shoot / melee (drive-by allowed with pistol and SMG) |
| `G` | Throw a grenade |
| `R` | Reload |
| `1` – `6` | Bat / pistol / SMG / shotgun / carbine / grenade |
| `E` | Interact (shop, LS Customs, missions, safehouse, bank heist, bounty board, **taxi stand**) |
| `B` | Gang panel |
| `M` | Full asteroid map (drag to pan, scroll to zoom) |
| `Enter` | Chat, including `/g` for gang chat and `/santlung <tên> <tiền>` to fund a bounty |
| `Tab` (hold) | Scoreboard |
| `Esc` | Release the mouse |

Click the game view to lock the mouse. If the pointer is unlocked the game pauses input and shows a hint.

## Architecture

```
shared/            deterministic logic used by both sides
  config.ts        speeds, weapons, vehicles, tuning, heists, tick rate, limits
  terrain.ts       the asteroid heightfield, land mask and ground sampler
  city.ts          seeded city layout, districts, colliders and points of interest
  city/            districts, block kits, structures, clustered POI generation
  math.ts          vectors, AABB / ray tests, vertical circle collision
  protocol.ts      message types and validation
  sim/             player, vehicle, helicopter, grenade, combat, collider grid, spatial hash
server/            authoritative game loop
  gameServer.ts    HTTP + WebSocket transport, tick, heartbeat, rate limits
  room.ts          players, vehicles, damage, spawns, snapshots
  police.ts        wanted levels and pursuit AI
  traffic.ts       ambient traffic driving, hub-aware spawning
  civilians.ts     ambient pedestrians, district-aware spawning
  missions.ts      robbery and delivery missions, clustered delivery targets
  events.ts        freemode events (armoured truck, race, turf war) on terrain
  heists.ts        co-op bank heist state machine
  bounties.ts      player-funded bounty contracts with escrow and refunds
  taxi.ts          paid fast travel between the four hubs
  persistence.ts   guest profiles, gangs and safehouses in SQLite
src/               browser client
  net/             socket, prediction/reconciliation, interpolation
  render/          scene, terrain streaming, city meshes, humanoids, cars, minimap
  game/            input, camera, audio (engine, radio, weapons), orchestration
  ui/              menu, HUD, chat, shop, tuning, gang, safehouse, casino, taxi, map
tests/             unit + WebSocket integration tests
```

- Server tick: 20 Hz snapshots; clients send inputs at 30 Hz with client-side prediction and reconciliation. Remote entities are interpolated with a 100 ms buffer.
- The server owns a synced 24h world clock (12 real minutes per day) and dynamic weather (`clear`, `rain`, `fog`), rerolled every 3–5 minutes. Clients blend sky colors, sun/hemisphere light, fog, lit windows, street lamps, rain particles, and car headlights from the same state.
- Movement, vehicles, helicopters, projectiles and hitscan combat run the same `shared/sim` code on both sides. The server is authoritative for position, ammo, damage, payouts and spawns.
- Interest management: each client only receives entities within 200 m, capped to the nearest 26 vehicles, 16 cops and 32 pedestrians.
- Guests get a random token in `localStorage`; name, money, skin, position, unlocked weapons, gang membership and safehouse ownership are saved to SQLite (autosave every 30 s and on disconnect).
- Inputs are budgeted (simulated seconds per real second), messages are capped at 4 KB, and chat is rate limited.

## Map and content budget

The world is a **2880 × 2880 m** asteroid built from a deterministic heightfield (`shared/terrain.ts`, 8 m resolution, seed 1337): about **4.14 km² of land (49.9%)**, elevation −52…+177 m, a flat downtown plateau at y = 0 inside a 780 m radius, and a 90 m cliff down to the void at the coastline.

| Content | Count |
|---|---|
| Districts | 8 (downtown, commercial, residential, industrial, mine, canyon, mountain, coast) |
| Blocks | ~770 buildable blocks of a 40 × 40 grid |
| Buildings | ~4500 |
| Colliders | ~5500 (buildings, bridges, overpasses, tunnels, stairs) |
| POIs | 130–180, clustered around 4 hubs |
| Landmarks | 14 |
| Helipads | 12 |
| Parked cars | 400 |
| Ambient traffic | 128, spawning between the nearest hub and the player, despawning past 400 m |
| Pedestrians | 240, picked from the player's district, despawning past 350 m |
| Police | 32 units / 12 cars, disbanding after 6 s beyond 420 m |

Each snapshot sends only the nearest **26 vehicles, 16 cops and 32 pedestrians** inside the 200 m interest radius, which keeps the payload at **~58 KB/s per client**.
Because walking from the harbour to downtown takes minutes, three shortcuts exist: **helipads**, **paid taxi stands** at every hub (flat fare, 60 s cooldown, server-owned landing spot), and **respawns at the hub farthest from the killer** when a hunted player dies.

## Performance

`node scripts/bench-world.mjs` regenerates the world, fills every NPC pool and prints timings. Measured on the development machine:

| Measurement | Value |
|---|---|
| `generateCity` | ~140 ms |
| Colliders / buildings / POIs | 5512 / 4495 / 136 |
| `ColliderGrid.query` | ~0.1 µs |
| `heightAt` | ~0.03 µs |
| `stepPlayer` (with collision) | ~0.9 µs |
| `stepVehicle` (with slope + ground) | ~0.5 µs |
| Server tick, 8 players, 128 traffic + 240 civilians + 32 cops | **~1.0 ms** of a 50 ms budget (~98% headroom) |
| Snapshot payload | ~2.9 KB → **~58 KB/s per client** |

## Scripts

| Command | Purpose |
|---|---|
| `pnpm dev` | Vite + game server together |
| `pnpm build` | Build the client into `dist/` |
| `pnpm start` | Serve the built client + game server |
| `pnpm typecheck` | TypeScript, no emit |
| `pnpm test` | Vitest unit + integration tests |
| `node scripts/bench-world.mjs` | World + tick + payload benchmark |

## Headless smoke test (optional)

`scripts/smoke.mjs` drives a local Chrome through the DevTools protocol: it joins the city, checks the HUD, optionally moves, shoots, or drives, and saves a screenshot.

```bash
node scripts/smoke.mjs                # menu -> online -> screenshot smoke.png
MOVE=0 SHOOT=1 node scripts/smoke.mjs # also fire 3 shots and reload
REGIONS=1 node scripts/smoke.mjs      # also photograph downtown, harbour, crater and canyon
```

Environment: `CHROME_PATH`, `CDP_PORT`, `APP_URL`, `PLAYER_NAME`, `SHOT`, `MOVE`, `SHOOT`, `CAR`, `MAP`, `REGIONS`, `REGION_DIR`, `HOLD_MS`.

`REGIONS=1` needs `pnpm dev` running: it uses the dev-only `window.__GTA__.game.observeCamera` hook to frame each region without moving the player, and writes `smoke-region-<region>.png` next to the main shot.

## Current scope and limits

- One asteroid instance, up to 64 players, one driver plus passenger seats per vehicle.
- Implemented systems: police wanted levels and AI pursuit, traffic and civilians, vehicle damage and explosions, shops and Pay 'n' Spray, robbery and delivery missions, freemode events (armoured truck, checkpoint race, turf war), a synced day/night cycle with weather, vehicle tuning with nitro at LS Customs, multi-seat drive-by combat and a procedural car radio, an expanded arsenal with projectiles and melee, gangs with `/g` chat and friendly-fire immunity, purchasable safehouses with garage and respawn, helicopters with parachutes, a co-op bank heist, player-funded bounty hunting with minimap tracking and escrow refunds, four-hub fast travel by taxi, and a 2880 m terrain world with bridges, tunnels and a full map on `M`.
- No account passwords: guests get a random `localStorage` token that maps to a persistent profile.
- Intended for localhost/LAN play; add a reverse proxy with TLS for the open internet.
