import { afterEach, describe, expect, it } from 'vitest';
import { MAX_VEHICLE_ROWS, PLAYER, POLICE } from '../shared/config';
import { getCity } from '../shared/city';
import type { PlayerConnection } from '../server/room';
import { GameRoom } from '../server/room';
import { ProfileStore } from '../server/persistence';
import { Predictor } from '../src/net/prediction';
import { createStepWorld } from '../shared/sim/world';
import { getTerrain } from '../shared/terrain';
import type { InputMessage, SelfSnapshot } from '../shared/protocol';

const TOKEN_A = 'aaaaaaaaaaaaaaaaaaaa';
const TOKEN_B = 'bbbbbbbbbbbbbbbbbbbb';

function fakeConnection(): PlayerConnection {
  return { send: () => undefined, close: () => undefined };
}

let openStore: ProfileStore | null = null;

afterEach(() => {
  openStore?.close();
  openStore = null;
});

function harness() {
  const store = new ProfileStore(':memory:');
  openStore = store;
  let clock = 1000;
  const room = new GameRoom(store, () => clock);
  return {
    room,
    store,
    now: () => clock,
    advance(seconds: number) {
      clock += seconds;
    },
  };
}

function input(seq: number, overrides: Partial<InputMessage> = {}): InputMessage {
  return {
    t: 'input',
    seq,
    dt: 1 / 30,
    forward: 0,
    strafe: 0,
    yaw: 0,
    pitch: 0,
    jump: false,
    sprint: false,
    throttle: 0,
    steer: 0,
    handbrake: false,
    weapon: 0,
    lights: false,
    ...overrides,
  };
}

/** Highest non-downtown land point, so `y` is far above the old `<= 0.001` test. */
function hillPoint(): { x: number; z: number; y: number } {
  const terrain = getTerrain();
  const world = createStepWorld(terrain, []);
  let best = { x: 900, z: 0, y: 0 };
  for (let x = -1300; x <= 1300; x += 20) {
    for (let z = -1300; z <= 1300; z += 20) {
      if (Math.hypot(x, z) < 850) continue;
      const y = world.ground(x, z);
      if (y > best.y && Math.abs(y) < 80) best = { x, z, y };
    }
  }
  return best;
}

describe('R1: the server tells the client when it is grounded', () => {
  it('reports onGround and the local terrain height on a 25 m hill', () => {
    const h = harness();
    const player = h.room.addPlayer(fakeConnection(), TOKEN_A, 'Hill Walker');
    const hill = hillPoint();
    expect(hill.y).toBeGreaterThan(1.2);
    player.move.x = hill.x;
    player.move.z = hill.z;
    player.move.y = h.room.world.ground(hill.x, hill.z);
    player.move.onGround = true;

    const snap = h.room.snapshotFor(player);
    expect(snap.self.y).toBeGreaterThan(1.2);
    expect(snap.self.onGround).toBe(true);
    expect(snap.self.groundY).toBeCloseTo(h.room.world.ground(hill.x, hill.z), 1);
    // Walking on a hill is not "at altitude".
    expect(snap.self.altitude).toBe(0);
  });

  it('lets the client predictor agree with the server, so accel and jump work', () => {
    const h = harness();
    const player = h.room.addPlayer(fakeConnection(), TOKEN_A, 'Hill Jumper');
    const hill = hillPoint();
    player.move.x = hill.x;
    player.move.z = hill.z;
    player.move.y = h.room.world.ground(hill.x, hill.z);
    player.move.onGround = true;
    player.move.yaw = 0;

    const snapped = h.room.snapshotFor(player).self;
    expect(snapped.onGround).toBe(true);

    const world = h.room.world;
    const predictor = new Predictor(hill.x, hill.z, 0);
    predictor.applyServer(snapped, new Map(), world);
    expect(predictor.state.onGround).toBe(true);

    // Ground acceleration must be the full walking accel, not the air accel.
    const before = { x: predictor.state.x, z: predictor.state.z };
    const steps = 8;
    for (let seq = snapped.seq + 1; seq <= snapped.seq + steps; seq++) {
      predictor.step(input(seq, { forward: 1 }), world);
    }
    const moved = Math.hypot(predictor.state.x - before.x, predictor.state.z - before.z);
    // Over `steps` ticks at `dt`, a run of constant acceleration builds velocity
    // `accel * n * dt`, so the distance is `accel * dt^2 * n(n+1)/2`. Ground
    // friction trims it, but the air accel is 4x smaller, so the two outcomes
    // are far apart and the ground one is the only one that fits.
    const dt = 1 / 30;
    const groundDistance = PLAYER.accel * dt * dt * ((steps * (steps + 1)) / 2);
    const airDistance = PLAYER.airAccel * dt * dt * ((steps * (steps + 1)) / 2);
    expect(moved).toBeGreaterThan(airDistance * 2);
    expect(moved).toBeLessThanOrEqual(groundDistance + 1e-9);

    // A jump actually leaves the ground instead of being swallowed.
    predictor.step(input(snapped.seq + 9, { jump: true }), world);
    expect(predictor.state.onGround).toBe(false);
    expect(predictor.state.vy).toBeGreaterThan(0);
  });

  it('keeps the old terrain-sample fallback for a pre-onGround server', () => {
    const h = harness();
    const world = h.room.world;
    const hill = hillPoint();
    const legacy: SelfSnapshot = {
      ...h.room.snapshotFor(h.room.addPlayer(fakeConnection(), TOKEN_B, 'Legacy')).self,
      x: hill.x,
      z: hill.z,
      y: h.room.world.ground(hill.x, hill.z),
      onGround: undefined,
      groundY: undefined,
    };
    const predictor = new Predictor(hill.x, hill.z, 0);
    predictor.applyServer(legacy, new Map(), world);
    expect(predictor.state.onGround).toBe(true);
  });
});

describe('R3: altitude means height above the road, for aircraft only', () => {
  it('stays 0 for a player walking and driving on a hill', () => {
    const h = harness();
    const player = h.room.addPlayer(fakeConnection(), TOKEN_A, 'Driver');
    const hill = hillPoint();
    player.move.x = hill.x;
    player.move.z = hill.z;
    player.move.y = h.room.world.ground(hill.x, hill.z);
    expect(h.room.snapshotFor(player).self.altitude).toBe(0);

    // Sit in a parked car on the same hill: still no altitude, no flight HUD.
    const car = [...h.room.vehicles.values()].find((v) => !v.heli)!;
    car.car.x = hill.x;
    car.car.z = hill.z;
    car.car.y = h.room.world.ground(hill.x, hill.z);
    car.driverId = player.id;
    player.vehicleId = car.id;
    player.seat = 0;
    const snap = h.room.snapshotFor(player);
    expect(snap.self.altitude).toBe(0);
    expect(snap.self.inVehicle).toBe(car.id);
  });

  it('reports the airframe height when piloting a helicopter', () => {
    const h = harness();
    const player = h.room.addPlayer(fakeConnection(), TOKEN_A, 'Pilot');
    const heli = [...h.room.vehicles.values()].find((v) => v.heli)!;
    heli.driverId = player.id;
    player.vehicleId = heli.id;
    player.seat = 0;
    // Lift 42 m above whatever ground the pad stands on.
    const pad = h.room.world.ground(heli.car.x, heli.car.z);
    heli.heli!.y = pad + 42;
    const snap = h.room.snapshotFor(player);
    expect(snap.self.altitude).toBeCloseTo(42, 1);
  });
});

describe('N2: safehouse ownership resets when the world version changes', () => {
  it('clears stored safehouses when the city version differs', () => {
    const store = new ProfileStore(':memory:');
    try {
      const city = getCity();
      // Pretend a safehouse was bought in the previous world version.
      store.buySafehouse(city.pois.find((p) => p.kind === 'safehouse')!.id, TOKEN_A);
      store.setMeta('safehouse_version', 'stale-version');
      expect(store.listSafehouses().length).toBeGreaterThan(0);

      const room = new GameRoom(store);
      // The room drops the stale rows and stamps the new version.
      expect(store.listSafehouses()).toHaveLength(0);
      expect(store.getMeta('safehouse_version')).toBe(city.version);
      // And the in-memory map matches the emptied store.
      expect(room.safehouseStatesFor(room.addPlayer(fakeConnection(), TOKEN_A, 'Owner')).every(
        (state) => !state.owned,
      )).toBe(true);
    } finally {
      store.close();
    }
  });

  it('keeps safehouses when the version is unchanged', () => {
    const store = new ProfileStore(':memory:');
    try {
      const city = getCity();
      const poi = city.pois.find((p) => p.kind === 'safehouse')!;
      store.buySafehouse(poi.id, TOKEN_A);
      store.setMeta('safehouse_version', city.version);

      const room = new GameRoom(store);
      expect(store.listSafehouses()).toHaveLength(1);
      const player = room.addPlayer(fakeConnection(), TOKEN_A, 'Owner');
      const state = room.safehouseStatesFor(player).find((entry) => entry.poi === poi.id);
      expect(state?.owned).toBe(true);
    } finally {
      store.close();
    }
  });
});

describe('police sightlines respect the terrain', () => {
  it('does not see a player when a ridge stands between them', () => {
    const h = harness();
    const terrain = h.room.terrain;
    // Find a ridge crest that is high enough to hide a body behind it: sample
    // pairs 36 m apart along x where the midpoint is far above both ends. The
    // pair must be inside `POLICE.sightRadius`, so only the ridge can block it.
    const world = h.room.world;
    let pair: { ax: number; az: number; bx: number; bz: number } | null = null;
    for (let z = -1200; z <= 1200 && !pair; z += 20) {
      for (let x = -1200; x <= 1200; x += 20) {
        const ax = x - 18;
        const bx = x + 18;
        if (Math.hypot(ax, z) > 1150 || Math.hypot(bx, z) > 1150) continue;
        const mid = world.ground(x, z);
        const left = world.ground(ax, z);
        const right = world.ground(bx, z);
        if (mid - Math.max(left, right) > 8) {
          pair = { ax, az: z, bx, bz: z };
          break;
        }
      }
    }
    expect(pair).not.toBeNull();
    expect(Math.hypot(pair!.ax - pair!.bx, pair!.az - pair!.bz)).toBeLessThan(
      POLICE.sightRadius,
    );

    const player = h.room.addPlayer(fakeConnection(), TOKEN_A, 'Hidden');
    player.move.x = pair!.bx;
    player.move.z = pair!.bz;
    player.move.y = world.ground(pair!.bx, pair!.bz);

    const cop = h.room.police;
    // Plant a cop right on the other crest and ask whether it can see.
    const copId = 4242;
    (cop.cops as Map<number, unknown>).set(copId, {
      id: copId,
      move: {
        x: pair!.ax,
        y: world.ground(pair!.ax, pair!.az),
        z: pair!.az,
        vx: 0,
        vy: 0,
        vz: 0,
        yaw: 0,
        pitch: 0,
        onGround: true,
        parachuting: false,
        fallPeakY: 0,
      },
      hp: POLICE.maxHealth,
      dead: false,
      deadAt: 0,
      weapon: 'pistol',
      nextFire: 0,
      targetId: null,
      vehicleId: null,
      stuckTime: 0,
      reverseUntil: 0,
      lostTime: 0,
    });
    // Distance is inside the sight radius, so only the ridge can keep the cop
    // from seeing; without terrain occlusion this returns true.
    expect(cop.anyCopSees(player, h.room)).toBe(false);
    void terrain;
  });
});

describe('N6: occupied vehicles always reach the snapshot', () => {
  it('keeps another player`s car even when the nearest cars are parked', () => {
    const h = harness();
    const viewer = h.room.addPlayer(fakeConnection(), TOKEN_A, 'Viewer');
    const other = h.room.addPlayer(fakeConnection(), TOKEN_B, 'Other');
    viewer.move.x = 0;
    viewer.move.z = 0;

    // More parked cars than the row cap, all right on top of the viewer, then one
    // occupied car further away. The occupied one must survive the trim.
    const cars = [...h.room.vehicles.values()].filter((v) => !v.heli);
    const parked = cars.slice(0, MAX_VEHICLE_ROWS + 4);
    parked.forEach((car, i) => {
      car.driverId = null;
      car.passengers = [];
      car.car.x = 1 + i * 0.01;
      car.car.z = 1;
      car.car.y = 0;
    });
    const driven = cars[parked.length];
    expect(driven).toBeDefined();
    driven.driverId = other.id;
    driven.passengers = [];
    other.vehicleId = driven.id;
    other.seat = 0;
    driven.car.x = 60;
    driven.car.z = 0;
    driven.car.y = 0;

    const snap = h.room.snapshotFor(viewer);
    const row = snap.v.find((entry) => entry[0] === driven.id);
    expect(row).toBeDefined();
    expect(row![7]).toBe(other.id);
    // The cap still bounds the payload; the occupied car occupies one row.
    expect(snap.v.length).toBeLessThanOrEqual(MAX_VEHICLE_ROWS);
  });
});

