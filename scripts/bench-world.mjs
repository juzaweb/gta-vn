/**
 * World benchmark for the 2880 m asteroid map (plan §P7.4).
 *
 *   node scripts/bench-world.mjs
 *
 * Prints generation cost, collider / content counts, the deterministic step and
 * query costs, the live tick budget with every NPC cap full, and the estimated
 * snapshot payload. Results are also written to `docs/bench-world.json`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { register } from 'tsx/esm/api';

register();
await run();

async function run() {
  const { generateCity } = await import('../shared/city.ts');
  const { CIVILIANS, POLICE, INTEREST_RADIUS, TICK_MS, TICK_RATE, WORLD } = await import(
    '../shared/config.ts'
  );
  const { getTerrain, heightAt, isLand, slopeAt } = await import('../shared/terrain.ts');
  const { createStepWorld } = await import('../shared/sim/world.ts');
  const { createPlayerState, stepPlayer } = await import('../shared/sim/player.ts');
  const { createCarState, stepVehicle } = await import('../shared/sim/vehicle.ts');
  const { ProfileStore } = await import('../server/persistence.ts');
  const { GameRoom } = await import('../server/room.ts');

  const hr = () => Number(process.hrtime.bigint()) / 1e6;

  /**
   * Timings are batched so each sample does real work: a single call on this
   * hardware is often below the clock resolution.
   */
  function timePerCall(fn, inner) {
    for (let i = 0; i < Math.min(inner, 200); i++) fn();
    let best = Infinity;
    for (let round = 0; round < 5; round++) {
      const start = hr();
      for (let i = 0; i < inner; i++) fn();
      best = Math.min(best, hr() - start);
    }
    return (best / inner) * 1000; // µs per call
  }

  const out = {};

  // --- Generation -----------------------------------------------------------
  let start = hr();
  const layout = generateCity(WORLD.seed);
  out.genCityMs = round(hr() - start, 2);

  start = hr();
  const terrain = getTerrain(WORLD.seed);
  out.genTerrainMs = round(hr() - start, 2);

  start = hr();
  const world = createStepWorld(terrain, layout.colliders);
  out.buildGridMs = round(hr() - start, 2);

  out.content = {
    colliders: layout.colliders.length,
    buildings: layout.buildings.length,
    blocks: layout.blocks.length,
    pois: layout.pois.length,
    landmarks: layout.landmarks.length,
    parking: layout.parking.length,
    helipads: layout.helipads.length,
  };
  out.mapSizeM = layout.size;
  out.poisPerKm2 = round(out.content.pois / ((layout.size / 1000) ** 2), 1);

  // --- Deterministic step / query costs ------------------------------------
  const grid = world.grid;
  out.gridQueryUs = round(timePerCall(() => grid.query(120, 140, 2), 5000), 3);
  out.heightAtUs = round(timePerCall(() => heightAt(terrain, 210.5, -330.25), 5000), 3);
  out.slopeAtUs = round(timePerCall(() => slopeAt(terrain, 210.5, -330.25), 5000), 3);

  // A walked player banked against a downtown block: the hot sim path.
  out.stepPlayerUs = round(
    timePerCall(() => {
      const state = createPlayerState(120, 140, 0);
      for (let i = 0; i < 4; i++) {
        stepPlayer(
          state,
          { forward: 1, strafe: 0, jump: false, sprint: true, dt: 1 / TICK_RATE, yaw: 0, pitch: 0 },
          world,
        );
      }
    }, 2000) / 4,
    3,
  );

  out.stepVehicleUs = round(
    timePerCall(() => {
      const car = createCarState(120, 140, 0, world.ground(120, 140));
      for (let i = 0; i < 4; i++) {
        stepVehicle(
          car,
          { throttle: 1, steer: 0.1, handbrake: false, dt: 1 / TICK_RATE },
          'sedan',
          world,
        );
      }
    }, 2000) / 4,
    3,
  );

  // --- Land share -----------------------------------------------------------
  let land = 0;
  let total = 0;
  for (let z = -1400; z <= 1400; z += 40) {
    for (let x = -1400; x <= 1400; x += 40) {
      total += 1;
      if (isLand(terrain, x, z)) land += 1;
    }
  }
  out.landFraction = round(land / total, 3);

  // --- Live room with every NPC cap saturated ------------------------------
  const store = new ProfileStore(':memory:');
  let clock = 1000;
  const room = new GameRoom(store, () => clock);
  const ticksPerSecond = 1 / TICK_RATE;
  const tokens = Array.from({ length: 8 }, (_, i) => `${i}`.padStart(3, 'p') + 'x'.repeat(17));

  const players = tokens.map((token, index) => {
    const player = room.addPlayer({ send: () => {}, close: () => {} }, token, `Bot${index}`);
    const angle = (index / tokens.length) * Math.PI * 2;
    player.move.x = Math.cos(angle) * 300;
    player.move.z = Math.sin(angle) * 300;
    player.move.y = room.world.ground(player.move.x, player.move.z);
    player.wanted = 5;
    player.evadeTimer = 1e9;
    return player;
  });
  // Keep them wanted: evasion would otherwise clear the pursuit after a while.
  const keepWanted = setInterval(() => {
    for (const player of players) {
      player.wanted = 5;
      player.evadeTimer = 1e9;
    }
  }, 5);
  keepWanted.unref();

  // 400 ticks = 20 s of simulated time: pools fill, traffic circulates, pursuit runs.
  for (let i = 0; i < 400; i++) {
    clock += ticksPerSecond;
    room.tick();
    room.clearEvents();
  }

  const live = {
    traffic: room.traffic.units.size,
    trafficCap: (await import('../shared/config.ts')).TRAFFIC.maxGlobal,
    civilians: room.civilians.civilians.size,
    civilianCap: CIVILIANS.maxGlobal,
    cops: room.police.cops.size,
    copCap: POLICE.maxUnitsGlobal,
    policeCars: room.police.policeVehicles.size,
    policeCarCap: POLICE.maxVehiclesGlobal,
    vehicles: room.vehicles.size,
  };

  const samples = 300;
  const tickStart = hr();
  for (let i = 0; i < samples; i++) {
    clock += ticksPerSecond;
    room.tick();
    room.clearEvents();
  }
  const tickMs = (hr() - tickStart) / samples;
  clearInterval(keepWanted);

  out.tick = {
    msPerTick: round(tickMs, 3),
    budgetMs: TICK_MS,
    achievedHz: round(1000 / tickMs, 1),
    headroomPct: round((1 - tickMs / TICK_MS) * 100, 1),
    npc: live,
  };

  // --- Snapshot payload ----------------------------------------------------
  const snap = room.snapshotFor(players[0]);
  const bytes = Buffer.byteLength(JSON.stringify(snap), 'utf8');
  out.payload = {
    bytes,
    kb: round(bytes / 1024, 2),
    kbPerSecond: round((bytes / 1024) * TICK_RATE, 1),
    interestRadius: INTEREST_RADIUS,
    rows: {
      players: snap.p.length,
      vehicles: snap.v.length,
      police: snap.police?.length ?? 0,
      civilians: snap.civilians?.length ?? 0,
    },
  };

  store.close();

  const dir = path.resolve('docs');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'bench-world.json'), JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out, null, 2));
}

function round(value, digits) {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}
