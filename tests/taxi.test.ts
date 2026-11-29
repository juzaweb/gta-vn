import { afterEach, describe, expect, it } from 'vitest';
import { CLUSTER_HUBS } from '../shared/city';
import type { PoiPoint } from '../shared/city';
import {
  CIVILIANS,
  PLAYER,
  POLICE,
  TAXI,
  TRAFFIC,
  VEHICLE_SLOPE,
} from '../shared/config';
import { isValidTaxiStateMessage, parseClientMessage } from '../shared/protocol';
import { ProfileStore } from '../server/persistence';
import { GameRoom } from '../server/room';
import type { PlayerConnection, ServerPlayer } from '../server/room';

const TOKEN_A = 'aaaaaaaaaaaaaaaaaaaa';
const TOKEN_B = 'bbbbbbbbbbbbbbbbbbbb';

function fakeConn(): PlayerConnection {
  return { send: () => {}, close: () => {} };
}

interface Harness {
  room: GameRoom;
  store: ProfileStore;
  advance(seconds: number): void;
}

let openStore: ProfileStore | null = null;

afterEach(() => {
  openStore?.close();
  openStore = null;
});

function harness(): Harness {
  const store = new ProfileStore(':memory:');
  openStore = store;
  let clock = 1000;
  const room = new GameRoom(store, () => clock);
  return {
    room,
    store,
    advance(seconds: number) {
      let left = seconds;
      let guard = 0;
      while (left > 1e-9 && guard++ < 50_000) {
        const step = Math.min(0.25, left);
        clock += step;
        room.tick();
        left -= step;
      }
    },
  };
}

function standsOf(room: GameRoom): PoiPoint[] {
  return room.city.pois.filter((poi) => poi.kind === 'taxi');
}

/** Puts a player on the taxi stand of hub `hub` with enough cash to ride. */
function riderAt(h: Harness, hub = 0, token = TOKEN_A, name = 'Rider'): ServerPlayer {
  const player = h.room.addPlayer(fakeConn(), token, name);
  const stand = standsOf(h.room)[hub];
  player.move.x = stand.x;
  player.move.z = stand.z;
  player.money = 1000;
  return player;
}

describe('taxi fast travel', () => {
  it('places exactly one stand in every content hub', () => {
    const h = harness();
    const stands = standsOf(h.room);
    expect(stands).toHaveLength(CLUSTER_HUBS.length);
    for (const hub of CLUSTER_HUBS) {
      const near = stands.some((stand) => Math.hypot(stand.x - hub.x, stand.z - hub.z) <= 160);
      expect(near).toBe(true);
    }
  });

  it('moves a passenger onto the destination stand and charges the fare', () => {
    const h = harness();
    const player = riderAt(h, 0);
    const destination = standsOf(h.room)[2];
    const before = player.money;

    h.room.handleTaxi(player, 2);

    expect(player.money).toBe(before - TAXI.fare);
    expect(player.move.x).toBeCloseTo(destination.x, 1);
    expect(player.move.z).toBeCloseTo(destination.z, 1);
    expect(player.move.y).toBeCloseTo(destination.y, 1);
  });

  it('refuses a ride without a stand, a same-hub trip, or without the fare', () => {
    const h = harness();
    const player = riderAt(h, 0);

    player.move.x += 80;
    player.move.z += 80;
    h.room.handleTaxi(player, 1);
    expect(player.move.x).toBeCloseTo(standsOf(h.room)[0].x + 80, 1);

    const stand = standsOf(h.room)[0];
    player.move.x = stand.x;
    player.move.z = stand.z;
    h.room.handleTaxi(player, 0);
    expect(player.move.x).toBeCloseTo(stand.x, 1);

    player.money = TAXI.fare - 1;
    h.room.handleTaxi(player, 3);
    expect(player.move.x).toBeCloseTo(stand.x, 1);
    expect(player.money).toBe(TAXI.fare - 1);
  });

  it('enforces the 60 s cooldown between rides', () => {
    const h = harness();
    const player = riderAt(h, 0);
    h.room.handleTaxi(player, 1);
    const landedX = player.move.x;
    const landedZ = player.move.z;
    const moneyAfterFirst = player.money;
    // Stand on the new stand, then try again immediately.
    h.room.handleTaxi(player, 2);
    expect(player.move.x).toBeCloseTo(landedX, 1);
    expect(player.move.z).toBeCloseTo(landedZ, 1);
    expect(player.money).toBe(moneyAfterFirst);

    h.advance(TAXI.cooldownSec + 1);
    h.room.handleTaxi(player, 2);
    expect(player.money).toBe(moneyAfterFirst - TAXI.fare);
  });

  it('exits the car before teleporting and never lets a client set the target', () => {
    const h = harness();
    const player = riderAt(h, 0);
    const car = [...h.room.vehicles.values()].find((vehicle) => !vehicle.heli)!;
    car.driverId = player.id;
    player.vehicleId = car.id;
    player.seat = 0;

    h.room.handleTaxi(player, 1);

    expect(player.vehicleId).toBeNull();
    expect(car.driverId).not.toBe(player.id);
    const destination = standsOf(h.room)[1];
    expect(player.move.x).toBeCloseTo(destination.x, 1);
  });

  it('pushes a well-formed taxi dialog payload', () => {
    const h = harness();
    const player = riderAt(h, 0);
    const state = h.room.taxi.stateFor(player, 1000, h.room);
    expect(isValidTaxiStateMessage(state)).toBe(true);
    expect(state.destinations).toHaveLength(CLUSTER_HUBS.length);
    expect(state.destinations[0].here).toBe(true);
    expect(state.destinations.filter((d) => d.here)).toHaveLength(1);
    expect(state.money).toBe(player.money);
  });

  it('rejects out-of-range hubs at the protocol layer', () => {
    expect(parseClientMessage(JSON.stringify({ t: 'taxi', hub: 1 })).ok).toBe(true);
    expect(parseClientMessage(JSON.stringify({ t: 'taxi', hub: CLUSTER_HUBS.length })).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ t: 'taxi', hub: -1 })).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ t: 'taxi', hub: 1.5 })).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ t: 'taxi' })).ok).toBe(false);
  });

  it('drops the client back on the destination via a respawn event', () => {
    const h = harness();
    const player = riderAt(h, 0);
    h.room.events.length = 0;
    h.room.handleTaxi(player, 3);
    const event = h.room.events.find((entry) => entry.k === 'respawn' && entry.id === player.id);
    expect(event).toBeDefined();
    if (event && event.k === 'respawn') {
      expect(event.x).toBeCloseTo(player.move.x, 1);
      expect(event.z).toBeCloseTo(player.move.z, 1);
    }
  });
});

describe('scaled ambient population', () => {
  it('uses the enlarged global caps from the config', () => {
    expect(TRAFFIC.maxGlobal).toBe(128);
    expect(CIVILIANS.maxGlobal).toBe(240);
    expect(POLICE.maxUnitsGlobal).toBe(32);
    expect(POLICE.maxVehiclesGlobal).toBe(12);
    expect(TRAFFIC.despawnDist).toBe(400);
    expect(CIVILIANS.despawnDist).toBe(350);
  });

  it('spawns several traffic cars around a hub without scanning every vehicle', () => {
    const h = harness();
    h.room.addPlayer(fakeConn(), TOKEN_A, 'Driver');
    // Let the ambient pass run a few times (it spawns every 0.8 s).
    h.advance(6);
    expect(h.room.traffic.units.size).toBeGreaterThan(0);
    expect(h.room.traffic.units.size).toBeLessThanOrEqual(TRAFFIC.maxGlobal);
    for (const unit of h.room.traffic.units.values()) {
      const vehicle = h.room.vehicles.get(unit.vehicleId);
      expect(vehicle).toBeDefined();
      expect(vehicle!.npcTraffic).toBe(true);
      // Ambient cars must start on drivable ground so they never stall on a cliff.
      if (h.room.world.slope) {
        expect(h.room.world.slope(vehicle!.car.x, vehicle!.car.z).deg).toBeLessThanOrEqual(
          VEHICLE_SLOPE.limitDeg,
        );
      }
    }
  });

  it('respawns a hunted player at the farthest taxi stand', () => {
    const h = harness();
    const player = h.room.addPlayer(fakeConn(), TOKEN_A, 'Hunted');
    // Stand downtown and fund a contract so the respawn path is exercised.
    const board = h.room.city.pois.find((poi) => poi.kind === 'bounty')!;
    player.move.x = board.x;
    player.move.z = board.z;
    player.money = 5000;
    const target = h.room.addPlayer(fakeConn(), TOKEN_B, 'Bounty Target');
    h.room.handleChat(player, '/santlung Bounty Target 800');
    h.advance(0.1);
    expect(h.room.bounties.hasBounty(target.id)).toBe(true);

    // Kill the hunted target; it respawns after the delay.
    target.move.x = 400;
    target.move.z = 400;
    h.room.damageFromCop(-1, target, 10_000, 0);
    expect(target.dead).toBe(true);
    h.advance(PLAYER.respawnDelay + 0.5);

    // The respawn point is the taxi stand farthest from where they fell.
    const stands = standsOf(h.room);
    const nearestToDeath = Math.min(
      ...stands.map((stand) => Math.hypot(stand.x - 400, stand.z - 400)),
    );
    const landed = Math.min(
      ...stands.map((stand) => Math.hypot(stand.x - target.move.x, stand.z - target.move.z)),
    );
    expect(landed).toBeCloseTo(0, 0);
    expect(Math.hypot(target.move.x - 400, target.move.z - 400)).toBeGreaterThan(nearestToDeath);
  });
});
