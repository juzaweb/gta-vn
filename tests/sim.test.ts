import { describe, expect, it } from 'vitest';
import { makeAabb } from '../shared/math';
import { createPlayerState, stepPlayer } from '../shared/sim/player';
import type { FootInput } from '../shared/sim/player';
import { createCarState, stepVehicle } from '../shared/sim/vehicle';
import {
  applySpread,
  castPellets,
  castShot,
  consumeShot,
  createLoadout,
  hasWeapon,
  refillAllAmmo,
  reloadRemaining,
  startReload,
  switchWeapon,
  tickWeapon,
  unlockWeapon,
} from '../shared/sim/combat';
import { SpatialHash } from '../shared/sim/spatial';
import { GRENADE, WEAPON_BY_INDEX, WEAPON_ORDER, WEAPONS } from '../shared/config';
import {
  createGrenade,
  grenadeExplosionDamage,
  stepGrenade,
} from '../shared/sim/grenade';
import { flatWorld } from './support/world';

const DT = 1 / 30;

function footInput(overrides: Partial<FootInput> = {}): FootInput {
  return {
    forward: 0,
    strafe: 0,
    jump: false,
    sprint: false,
    dt: DT,
    yaw: 0,
    pitch: 0,
    ...overrides,
  };
}

describe('player movement', () => {
  it('stops at a wall instead of passing through', () => {
    const wall = makeAabb(0, -2, 6, 1, 10);
    const world = flatWorld([wall]);
    const state = createPlayerState(0, 0);
    for (let i = 0; i < 60; i++) stepPlayer(state, footInput({ forward: 1 }), world);
    expect(state.z).toBeGreaterThan(-1.2);
    expect(state.z).toBeLessThan(-0.9);
  });

  it('slides along a wall when moving diagonally', () => {
    const wall = makeAabb(0, -2, 20, 1, 10);
    const world = flatWorld([wall]);
    const state = createPlayerState(0, 0);
    for (let i = 0; i < 60; i++) {
      stepPlayer(state, footInput({ forward: 1, strafe: 1 }), world);
    }
    expect(state.x).toBeGreaterThan(2);
    expect(state.z).toBeGreaterThan(-1.2);
  });

  it('jumps and lands back on the ground', () => {
    const world = flatWorld();
    const state = createPlayerState(0, 0);
    stepPlayer(state, footInput({ jump: true }), world);
    expect(state.onGround).toBe(false);
    expect(state.y).toBeGreaterThan(0);
    for (let i = 0; i < 60; i++) stepPlayer(state, footInput(), world);
    expect(state.y).toBe(0);
    expect(state.onGround).toBe(true);
  });

  it('falls under gravity', () => {
    const world = flatWorld();
    const state = createPlayerState(0, 0);
    state.y = 5;
    state.onGround = false;
    for (let i = 0; i < 90; i++) stepPlayer(state, footInput(), world);
    expect(state.y).toBe(0);
    expect(state.vy).toBe(0);
  });

  it('walks at a limited speed', () => {
    const world = flatWorld();
    const state = createPlayerState(0, 0);
    for (let i = 0; i < 30; i++) stepPlayer(state, footInput({ forward: 1 }), world);
    expect(Math.hypot(state.vx, state.vz)).toBeLessThanOrEqual(4.4);
  });
});

describe('vehicle physics', () => {
  it('accelerates when throttling', () => {
    const world = flatWorld();
    const car = createCarState(0, 0, 0);
    for (let i = 0; i < 60; i++) stepVehicle(car, { throttle: 1, steer: 0, handbrake: false, dt: DT }, 'sedan', world);
    expect(car.speed).toBeGreaterThan(5);
    expect(car.z).toBeLessThan(-2);
  });

  it('cannot exceed top speed', () => {
    const world = flatWorld();
    const car = createCarState(0, 0, 0);
    for (let i = 0; i < 300; i++) {
      stepVehicle(car, { throttle: 1, steer: 0, handbrake: false, dt: DT }, 'sport', world);
    }
    expect(car.speed).toBeLessThanOrEqual(34.01);
  });

  it('turns while moving', () => {
    const world = flatWorld();
    const car = createCarState(0, 0, 0);
    for (let i = 0; i < 60; i++) stepVehicle(car, { throttle: 1, steer: 0, handbrake: false, dt: DT }, 'sedan', world);
    const yawBefore = car.yaw;
    for (let i = 0; i < 30; i++) {
      stepVehicle(car, { throttle: 1, steer: 1, handbrake: false, dt: DT }, 'sedan', world);
    }
    expect(Math.abs(car.yaw - yawBefore)).toBeGreaterThan(0.1);
  });

  it('stops when hitting a wall', () => {
    const wall = makeAabb(0, -9, 12, 1, 10);
    const world = flatWorld([wall]);
    const car = createCarState(0, 0, 0);
    let collided = false;
    for (let i = 0; i < 120; i++) {
      collided = stepVehicle(car, { throttle: 1, steer: 0, handbrake: false, dt: DT }, 'sedan', world) || collided;
    }
    expect(collided).toBe(true);
    expect(car.z).toBeGreaterThan(-9);
    expect(Math.abs(car.speed)).toBeLessThan(3);
  });

  it('does not move without throttle', () => {
    const world = flatWorld();
    const car = createCarState(5, 5, 1);
    for (let i = 0; i < 30; i++) stepVehicle(car, { throttle: 0, steer: 1, handbrake: false, dt: DT }, 'sedan', world);
    expect(car.x).toBe(5);
    expect(car.z).toBe(5);
  });
});

describe('combat', () => {
  it('hits the closest player in front of the shot', () => {
    const result = castShot(
      { x: 0, y: 1.5, z: 0 },
      { x: 0, y: 0, z: -1 },
      100,
      [
        { id: 1, x: 0, y: 0, z: -5, alive: true },
        { id: 2, x: 0, y: 0, z: -9, alive: true },
      ],
      [],
    );
    expect(result.kind).toBe('player');
    expect(result.targetId).toBe(1);
    expect(result.t).toBeCloseTo(5 - 0.45, 1);
  });

  it('is blocked by a wall', () => {
    const wall = makeAabb(0, -3, 6, 1, 8);
    const result = castShot(
      { x: 0, y: 1.5, z: 0 },
      { x: 0, y: 0, z: -1 },
      100,
      [{ id: 1, x: 0, y: 0, z: -6, alive: true }],
      [wall],
    );
    expect(result.kind).toBe('world');
    expect(result.targetId).toBe(-1);
  });

  it('ignores dead targets and the shooter', () => {
    const result = castShot(
      { x: 0, y: 1.5, z: 0 },
      { x: 0, y: 0, z: -1 },
      100,
      [
        { id: 1, x: 0, y: 0, z: -5, alive: false },
        { id: 2, x: 0, y: 0, z: -6, alive: true },
      ],
      [],
      2,
    );
    expect(result.kind).toBe('none');
  });

  it('respects weapon range', () => {
    const result = castShot(
      { x: 0, y: 1.5, z: 0 },
      { x: 0, y: 0, z: -1 },
      10,
      [{ id: 1, x: 0, y: 0, z: -30, alive: true }],
      [],
    );
    expect(result.kind).toBe('none');
  });

  it('lets a drive-by shot ignore the vehicle the shooter is sitting in', () => {
    const ownCar = {
      id: 7,
      x: 0,
      y: 0,
      z: 0,
      yaw: 0,
      width: 1.9,
      height: 1.35,
      length: 4.4,
      alive: true,
    };
    const target = { id: 1, x: 0, y: 0, z: -8, alive: true };
    const origin = { x: 0, y: 1.25, z: 0 };

    const blocked = castShot(origin, { x: 0, y: 0, z: -1 }, 60, [target], [], -1, [ownCar]);
    expect(blocked.kind).toBe('vehicle');
    expect(blocked.targetId).toBe(7);

    const through = castShot(origin, { x: 0, y: 0, z: -1 }, 60, [target], [], -1, [ownCar], 7);
    expect(through.kind).toBe('player');
    expect(through.targetId).toBe(1);
  });

  it('spreads shots deterministically for a fixed rng', () => {
    const base = { x: 0, y: 0, z: -1 };
    const spread = applySpread(base, 0.05, () => 0.5);
    expect(spread.x).toBeCloseTo(base.x, 5);
    expect(spread.z).toBeCloseTo(base.z, 5);
  });

  it('hits a rotated vehicle bounding box and ignores the shooter vehicle', () => {
    const vehicle = {
      id: 42,
      x: 0,
      y: 0,
      z: -10,
      yaw: Math.PI / 2,
      width: 2,
      height: 1.5,
      length: 4.5,
      alive: true,
    };
    const hit = castShot(
      { x: 0, y: 1.0, z: 0 },
      { x: 0, y: 0, z: -1 },
      50,
      [],
      [],
      -1,
      [vehicle],
    );
    expect(hit.kind).toBe('vehicle');
    expect(hit.targetId).toBe(42);
    expect(hit.t).toBeCloseTo(9, 1);

    const ignored = castShot(
      { x: 0, y: 1.0, z: 0 },
      { x: 0, y: 0, z: -1 },
      50,
      [],
      [],
      -1,
      [vehicle],
      42,
    );
    expect(ignored.kind).toBe('none');
  });
});

describe('weapon loadout', () => {
  it('consumes ammo and enforces the fire interval', () => {
    const loadout = createLoadout();
    expect(consumeShot(loadout, 0)).toBe(true);
    expect(loadout.ammo.pistol.mag).toBe(WEAPONS.pistol.magSize - 1);
    expect(consumeShot(loadout, 0.05)).toBe(false);
    expect(consumeShot(loadout, WEAPONS.pistol.fireInterval + 0.01)).toBe(true);
  });

  it('reloads from reserve', () => {
    const loadout = createLoadout();
    consumeShot(loadout, 0);
    expect(startReload(loadout, 0.5)).toBe(true);
    expect(reloadRemaining(loadout, 0.6)).toBeGreaterThan(0);
    expect(consumeShot(loadout, 0.7)).toBe(false);
    expect(tickWeapon(loadout, 0.5 + WEAPONS.pistol.reloadTime + 0.01)).toBe(true);
    expect(loadout.ammo.pistol.mag).toBe(WEAPONS.pistol.magSize);
    expect(loadout.ammo.pistol.reserve).toBe(47);
  });

  it('never fires while the magazine is empty', () => {
    const loadout = createLoadout();
    loadout.ammo.pistol.mag = 0;
    expect(consumeShot(loadout, 1)).toBe(false);
  });

  it('tracks unlocked weapons, blocks locked switching, and casts shotgun pellets', () => {
    const loadout = createLoadout();
    expect(hasWeapon(loadout, 'pistol')).toBe(true);
    expect(hasWeapon(loadout, 'shotgun')).toBe(false);
    expect(switchWeapon(loadout, 'shotgun')).toBe(false);

    unlockWeapon(loadout, 'shotgun');
    expect(hasWeapon(loadout, 'shotgun')).toBe(true);
    expect(switchWeapon(loadout, 'shotgun')).toBe(true);
    expect(loadout.current).toBe('shotgun');

    loadout.ammo.shotgun.mag = 0;
    loadout.ammo.shotgun.reserve = 0;
    refillAllAmmo(loadout);
    expect(loadout.ammo.shotgun.mag).toBe(WEAPONS.shotgun.magSize);
    expect(loadout.ammo.shotgun.reserve).toBe(WEAPONS.shotgun.reserveMax);

    const pellets = castPellets(
      { x: 0, y: 1.5, z: 0 },
      0,
      0,
      WEAPONS.shotgun,
      [{ id: 1, x: 0, y: 0, z: -6, alive: true }],
      [],
      -1,
      [],
      0,
      () => 0.5,
    );
    expect(pellets.length).toBe(WEAPONS.shotgun.pellets);
    expect(pellets.every((p) => p.kind === 'player' && p.targetId === 1)).toBe(true);
  });
});

describe('grenade simulation', () => {
  it('settles on the ground after bouncing', () => {
    const world = flatWorld();
    const grenade = createGrenade(1, 1, { x: 0, y: 5, z: 0 }, 0, 0);
    grenade.vx = 0;
    grenade.vy = 0;
    grenade.vz = 0;
    for (let i = 0; i < 150; i++) stepGrenade(grenade, 1 / 60, world);
    expect(grenade.y).toBeCloseTo(GRENADE.groundY, 2);
    expect(grenade.vy).toBe(0);
  });

  it('bounces off a wall and does not tunnel through it at high speed', () => {
    const wall = makeAabb(0, -2, 6, 1, 10);
    const world = flatWorld([wall]);
    const grenade = createGrenade(1, 1, { x: 0, y: 1, z: 0 }, 0, 0);
    grenade.vx = 0;
    grenade.vy = 0;
    grenade.vz = -60;
    stepGrenade(grenade, 1 / 20, world);
    expect(grenade.z).toBeGreaterThan(wall.minZ);
    expect(grenade.vz).toBeGreaterThan(0);
  });

  it('is deterministic for identical inputs', () => {
    const world = flatWorld();
    const a = createGrenade(1, 1, { x: 0, y: 3, z: 0 }, 0.4, 0.2);
    const b = createGrenade(1, 1, { x: 0, y: 3, z: 0 }, 0.4, 0.2);
    for (let i = 0; i < 20; i++) {
      stepGrenade(a, 1 / 30, world);
      stepGrenade(b, 1 / 30, world);
    }
    expect(a).toEqual(b);
  });

  it('applies linear AoE falloff and reports detonation time', () => {
    const world = flatWorld();
    expect(grenadeExplosionDamage(0)).toBe(GRENADE.maxDamage);
    expect(grenadeExplosionDamage(GRENADE.radius / 2)).toBeCloseTo(GRENADE.maxDamage / 2, 5);
    expect(grenadeExplosionDamage(GRENADE.radius)).toBe(0);
    expect(grenadeExplosionDamage(50)).toBe(0);

    const grenade = createGrenade(1, 1, { x: 0, y: 1, z: 0 }, 0, 0);
    expect(stepGrenade(grenade, GRENADE.fuseSec + 0.01, world).exploded).toBe(true);
  });
});

describe('weapon catalog', () => {
  it('keeps weapon ids, order and indexes consistent', () => {
    expect(WEAPON_ORDER).toHaveLength(6);
    expect(WEAPON_BY_INDEX).toEqual(WEAPON_ORDER);
    WEAPON_ORDER.forEach((id, i) => {
      expect(WEAPONS[id].index).toBe(i);
      expect(WEAPON_BY_INDEX[i]).toBe(id);
    });
    expect(WEAPONS.grenade.magSize).toBe(GRENADE.maxCarry);
    expect(WEAPONS.shotgun.pellets).toBe(8);

    const loadout = createLoadout();
    expect(loadout.current).toBe('pistol');
    expect(hasWeapon(loadout, 'bat')).toBe(true);
    expect(hasWeapon(loadout, 'pistol')).toBe(true);
    expect(hasWeapon(loadout, 'grenade')).toBe(false);
    unlockWeapon(loadout, 'grenade');
    expect(loadout.ammo.grenade.mag).toBe(GRENADE.maxCarry);
    loadout.ammo.grenade.mag = 0;
    refillAllAmmo(loadout);
    expect(loadout.ammo.grenade.mag).toBe(0);
  });
});

describe('spatial hash', () => {  it('returns only nearby entities', () => {
    const hash = new SpatialHash<{ id: number; x: number; z: number }>(50);
    hash.insert({ id: 1, x: 0, z: 0 }, 0, 0);
    hash.insert({ id: 2, x: 10, z: 10 }, 10, 10);
    hash.insert({ id: 3, x: 500, z: 500 }, 500, 500);
    const found = hash.query(0, 0, 30).map((item) => item.id);
    expect(found).toContain(1);
    expect(found).toContain(2);
    expect(found).not.toContain(3);
  });
});
