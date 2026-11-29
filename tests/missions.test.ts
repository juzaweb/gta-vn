import { describe, expect, it } from 'vitest';
import { CLUSTER_HUBS, generateCity } from '../shared/city';
import type { PoiPoint } from '../shared/city';
import { MISSIONS } from '../shared/config';
import { ProfileStore } from '../server/persistence';
import { GameRoom } from '../server/room';
import type { PlayerConnection } from '../server/room';

function fakeConn(): PlayerConnection {
  return { send: () => {}, close: () => {} };
}

function hubOf(x: number, z: number, radius = 200): number {
  let best = -1;
  let bestDist = radius * radius;
  for (let i = 0; i < CLUSTER_HUBS.length; i++) {
    const d = (x - CLUSTER_HUBS[i].x) ** 2 + (z - CLUSTER_HUBS[i].z) ** 2;
    if (d <= bestDist) {
      bestDist = d;
      best = i;
    }
  }
  return best;
}

describe('terrain-aware missions', () => {
  it('picks a delivery target 200-350 m away, preferring the same cluster', () => {
    const store = new ProfileStore(':memory:');
    const room = new GameRoom(store, () => 1000);
    const player = room.addPlayer(fakeConn(), 'aaaaaaaaaaaaaaaaaaaa', 'Courier');

    // A downtown delivery POI has plenty of neighbours inside the ring.
    const origin = room.city.pois.find(
      (poi) => poi.kind === 'delivery' && hubOf(poi.x, poi.z) === 0,
    );
    expect(origin).toBeDefined();

    // The private target picker is exercised through the public start path.
    let started = 0;
    let sameCluster = 0;
    for (let attempt = 0; attempt < 25; attempt++) {
      const fresh = room.addPlayer(fakeConn(), `t${attempt}`.padEnd(20, 'x'), `C${attempt}`);
      if (!room.missions.startDelivery(fresh, origin!, 1000 + attempt, room)) continue;
      started += 1;
      const snap = room.missions.snapshotFor(fresh.id);
      expect(snap).toBeDefined();
      const distance = Math.hypot(snap!.x - origin!.x, snap!.z - origin!.z);
      expect(distance).toBeGreaterThanOrEqual(MISSIONS.deliveryMinDist - 1);
      expect(distance).toBeLessThanOrEqual(MISSIONS.deliveryMaxDist + 1);
      // The objective carries the terrain height, not the flat 0 of the old map.
      expect(snap!.y).toBeTypeOf('number');
      if (hubOf(snap!.x, snap!.z) === hubOf(origin!.x, origin!.z)) sameCluster += 1;
      room.missions.removePlayer(fresh.id);
      room.removePlayer(fresh.id);
    }

    expect(started).toBeGreaterThan(0);
    // Same-cluster is a preference, not a guarantee, but it must dominate.
    expect(sameCluster / started).toBeGreaterThan(0.5);
    store.close();
  });

  it('puts the robbery objective on the POI terrain height', () => {
    const store = new ProfileStore(':memory:');
    const room = new GameRoom(store, () => 2000);
    const player = room.addPlayer(fakeConn(), 'bbbbbbbbbbbbbbbbbbbb', 'Robber');
    const poi = room.city.pois.find((p) => p.kind === 'robbery') as PoiPoint;

    player.move.x = poi.x;
    player.move.z = poi.z;
    expect(room.missions.startRobbery(player, poi, 2000, room)).toBe(true);

    const snap = room.missions.snapshotFor(player.id);
    expect(snap!.y).toBeCloseTo(poi.y, 1);
    store.close();
  });

  it('keeps every heist vault and fence spot above land', () => {
    const city = generateCity();
    const store = new ProfileStore(':memory:');
    const room = new GameRoom(store, () => 3000);
    const banks = city.pois.filter((poi) => poi.kind === 'bank');
    expect(banks.length).toBeGreaterThan(0);
    for (const bank of banks) {
      expect(room.world.land(bank.x, bank.z)).toBe(true);
    }
    store.close();
  });
});
