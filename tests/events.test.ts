import { describe, expect, it } from 'vitest';
import { generateCity } from '../shared/city';
import { FREEMODE_EVENTS, VEHICLE_SLOPE } from '../shared/config';
import { pointInsideAabb } from '../shared/math';
import { isValidFreemodeEventState } from '../shared/protocol';
import { createStepWorld } from '../shared/sim/world';
import { getTerrain } from '../shared/terrain';
import { generateRaceCheckpoints, pickTurfZone } from '../server/events';
import { ProfileStore } from '../server/persistence';
import { GameRoom } from '../server/room';
import type { PlayerConnection } from '../server/room';
import { seedMaxProgression } from './support/progression';

function fakeConn(): PlayerConnection {
  return { send: () => {}, close: () => {} };
}

describe('Freemode events helpers & validation', () => {
  it('generates race checkpoints clear of all building colliders', () => {
    const city = generateCity();
    const checkpoints = generateRaceCheckpoints(city, FREEMODE_EVENTS.race.checkpointCount);
    expect(checkpoints).toHaveLength(FREEMODE_EVENTS.race.checkpointCount);
    for (const cp of checkpoints) {
      const insideBuilding = city.colliders.some((box) => pointInsideAabb(cp.x, cp.z, box));
      expect(insideBuilding).toBe(false);
    }
  });

  it('picks an open plaza, park or lot block for turf war', () => {
    const city = generateCity();
    const zone = pickTurfZone(city);
    expect(zone.radius).toBe(FREEMODE_EVENTS.turf.radius);
    const matching = city.blocks.some(
      (b) =>
        (b.kind === 'park' ||
          b.kind === 'lot' ||
          (b.kind === 'build' && (b.archetype === 'plaza' || b.archetype === 'container_yard'))) &&
        Math.hypot(b.x - zone.x, b.z - zone.z) < 0.05,
    );
    expect(matching).toBe(true);
  });

  it('keeps every race checkpoint on drivable ground', () => {
    const city = generateCity();
    const world = createStepWorld(getTerrain(city.seed), city.colliders);
    const checkpoints = generateRaceCheckpoints(
      city,
      FREEMODE_EVENTS.race.checkpointCount,
      Math.random,
      world,
    );
    for (const cp of checkpoints) {
      expect(world.land(cp.x, cp.z)).toBe(true);
      expect(cp.y).toBeCloseTo(world.ground(cp.x, cp.z), 5);
      expect(world.slope!(cp.x, cp.z).deg).toBeLessThanOrEqual(VEHICLE_SLOPE.limitDeg);
    }
  });

  it('validates FreemodeEventState payloads strictly', () => {
    expect(
      isValidFreemodeEventState({
        kind: 'race',
        phase: 'active',
        timeLeft: 45.2,
        x: 10,
        z: -20,
        radius: 6.5,
        checkpoint: 2,
        totalCheckpoints: 8,
        top: [[1, 'Alice', 2]],
      }),
    ).toBe(true);

    expect(isValidFreemodeEventState(null)).toBe(false);
    expect(isValidFreemodeEventState({ kind: 'unknown', phase: 'active', timeLeft: 10, x: 0, z: 0, top: [] })).toBe(false);
    expect(isValidFreemodeEventState({ kind: 'turf', phase: 'active', timeLeft: -1, x: 0, z: 0, top: [] })).toBe(false);
    expect(isValidFreemodeEventState({ kind: 'turf', phase: 'active', timeLeft: 10, x: 0, z: 0, top: [['bad', 'A', 1]] })).toBe(false);
  });
});

describe('FreemodeEventManager gameplay', () => {
  it('awards turf war points and prizes and resets when players leave', () => {
    const store = new ProfileStore(':memory:');
    let clock = 1000;
    const room = new GameRoom(store, () => clock);
    seedMaxProgression(store, 'tokentest_1111');
    seedMaxProgression(store, 'tokentest_2222');
    const p1 = room.addPlayer(fakeConn(), 'tokentest_1111', 'Alpha');
    const p2 = room.addPlayer(fakeConn(), 'tokentest_2222', 'Bravo');

    room.freemodeEvents.startEvent('turf', room, true);
    const ev0 = room.freemodeEvents.snapshotFor(p1.id, room);
    expect(ev0?.kind).toBe('turf');
    expect(ev0?.phase).toBe('active');
    expect(isValidFreemodeEventState(ev0)).toBe(true);

    p1.move.x = ev0!.x;
    p1.move.z = ev0!.z;
    p2.move.x = ev0!.x + 3;
    p2.move.z = ev0!.z;

    const p1Before = p1.money;
    // Run > 60s (dt is clamped to 0.25s per tick in GameRoom)
    for (let i = 0; i < 120; i++) {
      clock += 0.25;
      room.tick();
    }
    p2.move.x += 50;
    for (let i = 0; i < 130; i++) {
      clock += 0.25;
      room.tick();
    }

    expect(room.freemodeEvents.phase).toBe('idle');
    expect(p1.money).toBe(p1Before + FREEMODE_EVENTS.turf.rewards[0]);

    // Cancels active event if all players disconnect
    room.freemodeEvents.startEvent('race', room, false);
    expect(room.freemodeEvents.phase).toBe('announce');
    room.removePlayer(p1.id);
    room.removePlayer(p2.id);
    clock += 0.1;
    room.tick();
    expect(room.freemodeEvents.phase).toBe('idle');

    store.close();
  });

  it('rewards armored truck destruction and adds 3 wanted stars', () => {
    const store = new ProfileStore(':memory:');
    let clock = 2000;
    const room = new GameRoom(store, () => clock);
    seedMaxProgression(store, 'tokentest_3333');
    const p1 = room.addPlayer(fakeConn(), 'tokentest_3333', 'Heist');

    room.freemodeEvents.startEvent('armored_truck', room, true);
    const truckId = room.freemodeEvents.activeTruckId;
    expect(truckId).not.toBeNull();
    const truck = room.vehicles.get(truckId!)!;
    expect(truck.maxHp).toBe(FREEMODE_EVENTS.armoredTruck.maxHp);

    const before = p1.money;
    room.damageVehicle(truck, truck.maxHp, p1, clock);

    expect(p1.wanted).toBeGreaterThanOrEqual(FREEMODE_EVENTS.armoredTruck.wantedStars);
    expect(p1.money).toBeGreaterThanOrEqual(before + FREEMODE_EVENTS.armoredTruck.minReward);
    expect(p1.money).toBeLessThanOrEqual(before + FREEMODE_EVENTS.armoredTruck.maxReward);
    expect(room.freemodeEvents.phase).toBe('idle');

    store.close();
  });
});
