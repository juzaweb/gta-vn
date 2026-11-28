# GTA-VN

A GTA-inspired 3D multiplayer sandbox that runs in the browser. One procedural low-poly city, walk / drive / shoot / chat with other players, server-authoritative netcode, persistent guest profiles.

Built with Vite + TypeScript + Three.js on the client and Node + `ws` + `node:sqlite` on the server. All art is generated in code (geometry, canvas textures, WebAudio) — no external assets.

![GTA-VN city](docs/screenshot.png)

## Requirements

- Node.js 24.18+ (uses built-in `node:sqlite`; no native build step)
- npm 11+

## Quick start (development)

```bash
npm install
npm run dev
```

- Client: http://localhost:5173 — open this URL.
- Game server: http://localhost:3001 (`/ws` is proxied by Vite, `/health` reports players and tick).
- Play with a second person on the same LAN: open `http://<your-ip>:5173` from the other machine.

The dev script starts both processes and stops them together with Ctrl+C.

## Production

```bash
npm run build
npm start
```

`npm start` serves `dist/` and the WebSocket endpoint from a single port (default `3001`), so open http://localhost:3001.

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
| `Shift` | Sprint |
| `Space` | Jump (on foot) / handbrake (in vehicle) |
| `F` | Enter or exit the nearest vehicle |
| `L` | Toggle vehicle headlights (auto-on at night) |
| Left mouse | Shoot (pistol is semi-auto, SMG is automatic) |
| `R` | Reload |
| `1` / `2` | Pistol / SMG |
| `Enter` | Chat |
| `Tab` (hold) | Scoreboard |
| `Esc` | Release the mouse |

Click the game view to lock the mouse. If the pointer is unlocked the game pauses input and shows a hint.

## Architecture

```
shared/            deterministic logic used by both sides
  config.ts        speeds, weapons, vehicles, tick rate, limits
  city.ts          seeded city layout + collision boxes
  math.ts          vectors, AABB / ray tests, circle collision
  protocol.ts      message types and validation
  sim/             player, vehicle, combat, spatial hash
server/            authoritative game loop
  gameServer.ts    HTTP + WebSocket transport, tick, heartbeat, rate limits
  room.ts          players, vehicles, damage, spawns, snapshots
  persistence.ts   guest profiles in SQLite
src/               browser client
  net/             socket, prediction/reconciliation, interpolation
  render/          scene, city meshes, humanoids, cars, effects, minimap
  game/            input, camera, audio, orchestration
  ui/              menu, HUD, chat
tests/             unit + WebSocket integration tests
```

- Server tick: 20 Hz snapshots; clients send inputs at 30 Hz with client-side prediction and reconciliation. Remote entities are interpolated with a 100 ms buffer.
- The server owns a synced 24h world clock (12 real minutes per day) and dynamic weather (`clear`, `rain`, `fog`), rerolled every 3–5 minutes. Clients blend sky colors, sun/hemisphere light, fog, lit windows, street lamps, rain particles, and car headlights from the same state.
- Movement, vehicles, and hitscan combat run the same `shared/sim` code on both sides. The server is authoritative for position, ammo, damage, and spawns.
- Interest management: each client only receives entities within 120 m.
- Guests get a random token in `localStorage`; name, money, skin, and position are saved to SQLite (autosave every 30 s and on disconnect).
- Inputs are budgeted (simulated seconds per real second), messages are capped at 4 KB, and chat is rate limited.

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Vite + game server together |
| `npm run build` | Build the client into `dist/` |
| `npm start` | Serve the built client + game server |
| `npm run typecheck` | TypeScript, no emit |
| `npm test` | Vitest unit + integration tests |

## Headless smoke test (optional)

`scripts/smoke.mjs` drives a local Chrome through the DevTools protocol: it joins the city, checks the HUD, optionally moves, shoots, or drives, and saves a screenshot.

```bash
node scripts/smoke.mjs                # menu -> online -> screenshot smoke.png
MOVE=0 SHOOT=1 node scripts/smoke.mjs # also fire 3 shots and reload
```

Environment: `CHROME_PATH`, `CDP_PORT`, `APP_URL`, `PLAYER_NAME`, `SHOT`, `MOVE`, `SHOOT`, `CAR`, `HOLD_MS`.

## Current scope and limits

- One city instance, up to 64 players, one vehicle driver, no passengers.
- No police/wanted system, missions, shops, inventory, or account passwords.
- Vehicles cannot be destroyed; bullets only damage players.
- Intended for localhost/LAN play; add a reverse proxy with TLS for the open internet.
