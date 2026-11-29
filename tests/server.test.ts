import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { generateCity } from '../shared/city';
import {
  CASINO,
  GANG_COLORS,
  GANG_CREATE_COST,
  NITRO,
  PLAYER,
  POLICE,
  RP_REWARDS,
  SAFEHOUSE_CONFIG,
  TUNING_ARMOR_HP_MULTIPLIER,
  TUNING_COSTS,
  UNLOCKS,
  VEHICLES,
  WEAPONS,
  tuningFlags,
} from '../shared/config';
import { GameRoom } from '../server/room';
import type { PlayerConnection, ServerPlayer } from '../server/room';
import { ProfileStore } from '../server/persistence';
import { switchWeapon, unlockWeapon } from '../shared/sim/combat';
import { createGameServer } from '../server/gameServer';
import type { GameServer } from '../server/gameServer';
import type { ServerMessage, SnapshotMessage } from '../shared/protocol';
import { seedMaxProgression, seedProgressionLevel } from './support/progression';

const TOKEN_A = 'aaaaaaaaaaaaaaaaaaaa';
const TOKEN_B = 'bbbbbbbbbbbbbbbbbbbb';
const TOKEN_C = 'cccccccccccccccccccc';

/** A freshly installed kit arrives `installCharge` percent full. */
function startNitroCharge(): number {
  return NITRO.installCharge;
}

function fakeConnection(messages: ServerMessage[]): PlayerConnection {
  return {
    send: (data: string) => {
      messages.push(JSON.parse(data) as ServerMessage);
    },
    close: () => undefined,
  };
}

function inputFor(seq: number, overrides: Record<string, unknown> = {}) {
  return {
    t: 'input',
    seq,
    dt: 1 / 30,
    forward: 1,
    strafe: 0,
    yaw: 0,
    pitch: 0,
    jump: false,
    sprint: false,
    throttle: 0,
    steer: 0,
    handbrake: false,
    weapon: WEAPONS.pistol.index,
    lights: false,
    ...overrides,
  };
}

describe('game room', () => {
  it('starts vehicles from parking spots and welcomes players', () => {
    const store = new ProfileStore(':memory:');
    const messages: ServerMessage[] = [];
    const room = new GameRoom(store);
    const player = room.addPlayer(fakeConnection(messages), TOKEN_A, 'Tester');
    expect(room.vehicles.size).toBeGreaterThan(0);
    expect(messages[0].t).toBe('welcome');
    if (messages[0].t === 'welcome') {
      expect(messages[0].id).toBe(player.id);
      expect(messages[0].profile.name).toBe('Tester');
      expect(messages[0].cfg.terrainVersion).toBe(room.terrain.version);
      expect(messages[0].cfg.terrainRes).toBe(room.terrain.res);
      expect(messages[0].spawn.y).toBeCloseTo(player.move.y, 2);
    }
    store.close();
  });

  it('moves a player with inputs and stops unauthorized fast inputs', () => {
    const store = new ProfileStore(':memory:');
    const room = new GameRoom(store);
    const player = room.addPlayer(fakeConnection([]), TOKEN_A, 'Runner');
    const startZ = player.move.z;
    for (let seq = 1; seq <= 10; seq++) room.handleInput(player, inputFor(seq));
    expect(player.move.z).toBeLessThan(startZ);
    const before = player.move.z;
    for (let seq = 11; seq <= 200; seq++) room.handleInput(player, inputFor(seq));
    expect(Math.abs(player.move.z - before)).toBeLessThan(40);
    store.close();
  });

  it('damages, kills and respawns players', () => {
    const store = new ProfileStore(':memory:');
    let clock = 1000;
    const room = new GameRoom(store, () => clock);
    const shooter = room.addPlayer(fakeConnection([]), TOKEN_A, 'Shooter');
    const victim = room.addPlayer(fakeConnection([]), TOKEN_B, 'Victim');
    victim.move.x = shooter.move.x;
    victim.move.z = shooter.move.z - 4;
    victim.move.yaw = 0;
    shooter.move.yaw = 0;
    for (let i = 0; i < 5; i++) {
      room.handleShoot(shooter, 0, 0);
      clock += 0.4;
    }
    expect(victim.dead).toBe(true);
    expect(shooter.kills).toBe(1);
    expect(victim.deaths).toBe(1);
    expect(shooter.money).toBe(PLAYER.startMoney + PLAYER.killReward);
    clock += PLAYER.respawnDelay + 0.1;
    room.tick();
    expect(victim.dead).toBe(false);
    expect(victim.hp).toBe(PLAYER.maxHealth);
    store.close();
  });

  it('rejects shots through walls', () => {
    const store = new ProfileStore(':memory:');
    const room = new GameRoom(store);
    const shooter = room.addPlayer(fakeConnection([]), TOKEN_A, 'Shooter');
    const victim = room.addPlayer(fakeConnection([]), TOKEN_B, 'Victim');
    // Pick a tower tall enough that the round cannot clear it: the world now
    // also contains low container stacks, which a shot legitimately flies over.
    const building = room.city.buildings
      .filter((b) => b.h >= 12 && b.d >= 8)
      .sort((a, b) => b.h - a.h)[0];
    expect(building).toBeDefined();
    shooter.move.x = building.x;
    shooter.move.z = building.z + building.d / 2 + 1.2;
    shooter.move.yaw = 0;
    victim.move.x = building.x;
    victim.move.z = building.z - building.d / 2 - 1.2;
    room.handleShoot(shooter, 0, 0);
    expect(victim.hp).toBe(PLAYER.maxHealth);
    store.close();
  });

  it('spawns new players apart from each other', () => {
    const store = new ProfileStore(':memory:');
    const room = new GameRoom(store);
    const first = room.addPlayer(fakeConnection([]), TOKEN_A, 'Một');
    const second = room.addPlayer(fakeConnection([]), TOKEN_B, 'Hai');
    const distance = Math.hypot(first.move.x - second.move.x, first.move.z - second.move.z);
    expect(distance).toBeGreaterThan(5);
    store.close();
  });

  it('lets a player enter and drive, and a second player ride as a passenger', () => {
    const store = new ProfileStore(':memory:');
    const room = new GameRoom(store);
    const player = room.addPlayer(fakeConnection([]), TOKEN_A, 'Driver');
    const other = room.addPlayer(fakeConnection([]), TOKEN_B, 'Other');
    const vehicle = [...room.vehicles.values()][0];

    player.move.x = vehicle.car.x + 0.4;
    player.move.z = vehicle.car.z;
    room.handleVehicle(player, 'enter');
    expect(player.vehicleId).toBe(vehicle.id);
    expect(player.seat).toBe(0);
    expect(vehicle.driverId).toBe(player.id);

    other.move.x = vehicle.car.x;
    other.move.z = vehicle.car.z + 0.5;
    room.handleVehicle(other, 'enter');
    expect(other.vehicleId).toBe(vehicle.id);
    expect(other.seat).toBe(1);
    expect(vehicle.driverId).toBe(player.id);
    expect(vehicle.passengers[0]).toBe(other.id);

    // A passenger cannot drive: throttle input leaves the car parked.
    const parkedX = vehicle.car.x;
    const parkedZ = vehicle.car.z;
    for (let seq = 1; seq <= 10; seq++) {
      room.handleInput(other, inputFor(seq, { throttle: 1, steer: 0 }));
    }
    expect(vehicle.car.x).toBe(parkedX);
    expect(vehicle.car.z).toBe(parkedZ);

    const beforeX = vehicle.car.x;
    const beforeZ = vehicle.car.z;
    for (let seq = 1; seq <= 10; seq++) {
      room.handleInput(player, inputFor(seq, { throttle: 1, steer: 0 }));
    }
    expect(Math.hypot(vehicle.car.x - beforeX, vehicle.car.z - beforeZ)).toBeGreaterThan(0.2);

    // Drive-by shooting is now allowed with a whitelisted weapon.
    room.handleShoot(player, 0, 0);
    expect(room.events.some((event) => event.k === 'shot')).toBe(true);

    room.handleVehicle(player, 'exit');
    expect(player.vehicleId).toBeNull();
    expect(vehicle.driverId).toBeNull();
    store.close();
  });

  it('assigns driver and passenger seats and rejects a full vehicle', () => {
    const store = new ProfileStore(':memory:');
    const room = new GameRoom(store);
    const vehicle = [...room.vehicles.values()][0];
    const seats = VEHICLES[vehicle.type].seats;
    for (const other of [...room.vehicles.values()]) {
      if (other.id !== vehicle.id) room.vehicles.delete(other.id);
    }

    const occupants: ServerPlayer[] = [];
    for (let i = 0; i < seats; i++) {
      const player = room.addPlayer(
        fakeConnection([]),
        `seat-token-${i}`.padEnd(20, 'x'),
        `Seat${i}`,
      );
      player.move.x = vehicle.car.x + 0.2;
      player.move.z = vehicle.car.z;
      room.handleVehicle(player, 'enter');
      occupants.push(player);
    }

    expect(vehicle.driverId).toBe(occupants[0].id);
    expect(occupants[0].seat).toBe(0);
    for (let seat = 1; seat < seats; seat++) {
      expect(occupants[seat].seat).toBe(seat);
      expect(vehicle.passengers[seat - 1]).toBe(occupants[seat].id);
    }
    const snap = room.snapshotFor(occupants[1]);
    expect(snap.self.seat).toBe(1);
    expect(snap.self.inVehicle).toBe(vehicle.id);

    const extra = room.addPlayer(fakeConnection([]), 'seat-token-extra-xxxx', 'Extra');
    extra.move.x = vehicle.car.x;
    extra.move.z = vehicle.car.z;
    room.handleVehicle(extra, 'enter');
    expect(extra.vehicleId).toBeNull();
    expect(extra.seat).toBe(-1);

    room.handleVehicle(occupants[0], 'exit');
    expect(vehicle.driverId).toBeNull();
    room.handleVehicle(occupants[1], 'exit');
    expect(vehicle.passengers[0]).toBe(0);
    store.close();
  });

  it('keeps passengers synced to their seat offset as the vehicle moves', () => {
    const store = new ProfileStore(':memory:');
    let clock = 20_000;
    const room = new GameRoom(store, () => clock);
    const vehicle = [...room.vehicles.values()][0];
    for (const other of [...room.vehicles.values()]) {
      if (other.id !== vehicle.id) room.vehicles.delete(other.id);
    }
    const driver = room.addPlayer(fakeConnection([]), TOKEN_A, 'Driver');
    const passenger = room.addPlayer(fakeConnection([]), TOKEN_B, 'Rider');
    driver.move.x = vehicle.car.x + 0.3;
    driver.move.z = vehicle.car.z;
    room.handleVehicle(driver, 'enter');
    passenger.move.x = vehicle.car.x + 0.3;
    passenger.move.z = vehicle.car.z + 0.2;
    room.handleVehicle(passenger, 'enter');
    expect(passenger.seat).toBe(1);

    vehicle.car.x = 0;
    vehicle.car.z = 4;
    vehicle.car.yaw = 0.6;
    clock += 0.1;
    room.handleInput(driver, inputFor(1, { throttle: 0, steer: 0 }));
    room.tick();

    const offsets = VEHICLES[vehicle.type].seatOffsets;
    const offset = offsets[1];
    const cos = Math.cos(vehicle.car.yaw);
    const sin = Math.sin(vehicle.car.yaw);
    expect(passenger.move.x).toBeCloseTo(vehicle.car.x + offset.x * cos + offset.z * sin, 4);
    expect(passenger.move.z).toBeCloseTo(vehicle.car.z - offset.x * sin + offset.z * cos, 4);

    for (let seq = 2; seq <= 12; seq++) {
      room.handleInput(driver, inputFor(seq, { throttle: 1 }));
    }
    clock += 0.1;
    room.tick();
    const cos2 = Math.cos(vehicle.car.yaw);
    const sin2 = Math.sin(vehicle.car.yaw);
    expect(passenger.move.x).toBeCloseTo(vehicle.car.x + offset.x * cos2 + offset.z * sin2, 4);
    expect(passenger.move.z).toBeCloseTo(vehicle.car.z - offset.x * sin2 + offset.z * cos2, 4);
    expect(
      Math.hypot(passenger.move.x - vehicle.car.x, passenger.move.z - vehicle.car.z),
    ).toBeGreaterThan(0.2);
    store.close();
  });

  it('lets a passenger shoot out of the window without hitting their own vehicle', () => {
    const store = new ProfileStore(':memory:');
    let clock = 30_000;
    const room = new GameRoom(store, () => clock);
    const vehicle = [...room.vehicles.values()][0];
    for (const other of [...room.vehicles.values()]) {
      if (other.id !== vehicle.id) room.vehicles.delete(other.id);
    }
    const driver = room.addPlayer(fakeConnection([]), TOKEN_A, 'Wheelman');
    const passenger = room.addPlayer(fakeConnection([]), TOKEN_B, 'Gunner');
    const victim = room.addPlayer(fakeConnection([]), 'victim-token-xxxxxx', 'Target');

    driver.move.x = vehicle.car.x + 0.3;
    driver.move.z = vehicle.car.z;
    room.handleVehicle(driver, 'enter');
    passenger.move.x = vehicle.car.x + 0.3;
    passenger.move.z = vehicle.car.z + 0.2;
    room.handleVehicle(passenger, 'enter');
    expect(passenger.seat).toBe(1);

    // Clear intersection so the shot has no buildings or other cars in the way.
    vehicle.car.x = 0;
    vehicle.car.z = 4;
    vehicle.car.yaw = 0;
    room.handleInput(driver, inputFor(1, { throttle: 0, steer: 0 }));
    room.handleInput(passenger, inputFor(1));
    victim.move.x = passenger.move.x + 0.55;
    victim.move.z = vehicle.car.z - 8;
    victim.move.yaw = 0;

    const vehicleHp = vehicle.hp;
    room.handleShoot(passenger, 0, 0);

    expect(victim.hp).toBeLessThan(PLAYER.maxHealth);
    expect(vehicle.hp).toBe(vehicleHp);
    expect(passenger.loadout.ammo.pistol.mag).toBe(11);
    const shot = room.events.find((event) => event.k === 'shot' && event.id === passenger.id);
    expect(shot).toBeDefined();
    if (shot && shot.k === 'shot') {
      expect(shot.oy).toBeCloseTo(1.25, 2);
    }
    store.close();
  });

  it('rejects drive-by shots with a non-drive-by weapon', () => {
    const store = new ProfileStore(':memory:');
    const room = new GameRoom(store);
    const vehicle = [...room.vehicles.values()][0];
    const driver = room.addPlayer(fakeConnection([]), TOKEN_A, 'Driver');
    driver.move.x = vehicle.car.x + 0.3;
    driver.move.z = vehicle.car.z;
    room.handleVehicle(driver, 'enter');
    driver.loadout.unlocked |= 1 << 2;
    driver.loadout.current = 'shotgun';
    const eventsBefore = room.events.length;
    room.handleShoot(driver, 0, 0);
    expect(room.events.length).toBe(eventsBefore);
    store.close();
  });

  it('relocates a saved position that is inside a building', () => {
    const store = new ProfileStore(':memory:');
    const city = generateCity();
    const building = city.buildings[0];
    store.save({
      token: TOKEN_A,
      name: 'Stuck',
      money: 100,
      skin: 1,
      x: building.x,
      z: building.z,
      yaw: 0,
      armor: 0,
      unlockedWeapons: 3,
      chips: 0,
      rp: 0,
      level: 1,
    });
    const room = new GameRoom(store);
    const player = room.addPlayer(fakeConnection([]), TOKEN_A, 'Stuck');
    const inside = Math.abs(player.move.x - building.x) < building.w / 2 && Math.abs(player.move.z - building.z) < building.d / 2;
    expect(inside).toBe(false);
    store.close();
  });

  it('increases wanted stars on shooting/killing, spawns police, and clears on evade or death', () => {
    const store = new ProfileStore(':memory:');
    let clock = 2000;
    const room = new GameRoom(store, () => clock);
    const shooter = room.addPlayer(fakeConnection([]), TOKEN_A, 'Outlaw');
    const victim = room.addPlayer(fakeConnection([]), TOKEN_B, 'Target');
    victim.move.x = shooter.move.x;
    victim.move.z = shooter.move.z - 4;
    shooter.move.yaw = 0;

    // Shooting a player raises wanted to at least 1
    room.handleShoot(shooter, 0, 0);
    expect(shooter.wanted).toBe(1);

    // Killing the player raises wanted further
    for (let i = 0; i < 5; i++) {
      clock += 0.4;
      room.handleShoot(shooter, 0, 0);
    }
    expect(victim.dead).toBe(true);
    expect(shooter.wanted).toBeGreaterThanOrEqual(2);

    // Tick enough for police forces to spawn
    for (let i = 0; i < 25; i++) {
      clock += 0.05;
      room.tick();
    }
    expect(room.police.cops.size).toBeGreaterThan(0);
    const snap = room.snapshotFor(shooter);
    expect(snap.self.wanted).toBe(shooter.wanted);
    expect(snap.police?.length ?? 0).toBeGreaterThan(0);

    // Evading out of sight clears wanted and grants reward
    for (const cop of room.police.cops.values()) {
      cop.move.x = shooter.move.x + 120;
      cop.move.z = shooter.move.z + 120;
      if (cop.vehicleId !== null) {
        const vehicle = room.vehicles.get(cop.vehicleId);
        if (vehicle) {
          vehicle.car.x = cop.move.x;
          vehicle.car.z = cop.move.z;
        }
      }
    }
    const moneyBeforeEvade = shooter.money;
    const wantedBeforeEvade = shooter.wanted;
    clock += 0.1;
    room.tick();
    expect(shooter.evading).toBe(true);
    shooter.evadeTimer = 0.15;
    for (let i = 0; i < 3; i++) {
      clock += 0.1;
      room.tick();
    }
    expect(shooter.wanted).toBe(0);
    expect(shooter.evading).toBe(false);
    expect(shooter.money).toBe(moneyBeforeEvade + POLICE.evadeRewardPerStar * wantedBeforeEvade);

    // Death clears wanted and charges hospital fee
    shooter.wanted = 2;
    const beforeFee = shooter.money;
    room.damageFromCop(-1, shooter, 200, 0);
    expect(shooter.dead).toBe(true);
    expect(shooter.wanted).toBe(0);
    expect(shooter.money).toBe(beforeFee - POLICE.hospitalFee);
    store.close();
  });

  it('damages and explodes vehicles, dealing area damage and emitting explode event', () => {
    const store = new ProfileStore(':memory:');
    let clock = 3000;
    const room = new GameRoom(store, () => clock);
    const shooter = room.addPlayer(fakeConnection([]), TOKEN_A, 'Pyro');
    const bystander = room.addPlayer(fakeConnection([]), TOKEN_B, 'Bystander');

    const vehicle = [...room.vehicles.values()][0];
    vehicle.car.x = shooter.move.x;
    vehicle.car.z = shooter.move.z - 12;
    vehicle.car.yaw = 0;
    bystander.move.x = vehicle.car.x + 2;
    bystander.move.z = vehicle.car.z;

    const initialHp = vehicle.hp;
    room.handleShoot(shooter, 0, -0.05);
    expect(vehicle.hp).toBeLessThan(initialHp);

    // Finish off the vehicle
    room.damageVehicle(vehicle, vehicle.hp, shooter, clock);
    expect(vehicle.wrecked).toBe(true);
    expect(vehicle.hp).toBe(0);
    expect(room.events.some((e) => e.k === 'explode' && e.id === vehicle.id)).toBe(true);
    expect(bystander.hp).toBeLessThan(100);

    const snap = room.snapshotFor(shooter);
    const vrow = snap.v.find((row) => row[0] === vehicle.id);
    expect(vrow?.[8]).toBe(0);
    store.close();
  });

  it('fires every shotgun pellet in a single trigger pull', () => {
    const store = new ProfileStore(':memory:');
    let clock = 2500;
    const room = new GameRoom(store, () => clock);
    const shooter = room.addPlayer(fakeConnection([]), TOKEN_A, 'Shotgunner');
    const victim = room.addPlayer(fakeConnection([]), TOKEN_B, 'Target');
    unlockWeapon(shooter.loadout, 'shotgun');
    switchWeapon(shooter.loadout, 'shotgun');

    shooter.move.yaw = 0;
    victim.move.x = shooter.move.x;
    // Close enough that even the worst-case vertical spread still lands on the
    // 1.8 m tall target, so this test never depends on random pellet spread.
    victim.move.z = shooter.move.z - 2;
    victim.move.yaw = 0;

    const shotsBefore = room.events.filter((event) => event.k === 'shot').length;
    room.handleShoot(shooter, 0, 0);
    const shotsAfter = room.events.filter((event) => event.k === 'shot').length;
    expect(shotsAfter - shotsBefore).toBe(WEAPONS.shotgun.pellets);
    expect(victim.hp).toBeLessThan(PLAYER.maxHealth - WEAPONS.shotgun.damage * 3);
    store.close();
  });

  it('gates bat melee hits by range without consuming ammo', () => {
    const store = new ProfileStore(':memory:');
    let clock = 2600;
    const room = new GameRoom(store, () => clock);
    const attacker = room.addPlayer(fakeConnection([]), TOKEN_A, 'Batter');
    const victim = room.addPlayer(fakeConnection([]), TOKEN_B, 'Battered');
    expect(switchWeapon(attacker.loadout, 'bat')).toBe(true);

    attacker.move.yaw = 0;
    victim.move.x = attacker.move.x;
    victim.move.z = attacker.move.z - 5;
    room.handleShoot(attacker, 0, 0);
    expect(victim.hp).toBe(PLAYER.maxHealth);

    victim.move.z = attacker.move.z - 1.5;
    attacker.loadout.nextFire = 0;
    room.handleShoot(attacker, 0, 0);
    expect(victim.hp).toBe(PLAYER.maxHealth - WEAPONS.bat.damage);
    expect(attacker.loadout.ammo.bat.mag).toBe(WEAPONS.bat.magSize);
    store.close();
  });

  it('enforces the grenade throw interval across weapon switches', () => {
    const store = new ProfileStore(':memory:');
    let clock = 2650;
    const room = new GameRoom(store, () => clock);
    seedProgressionLevel(store, TOKEN_A, UNLOCKS.grenade);
    const thrower = room.addPlayer(fakeConnection([]), TOKEN_A, 'Thrower');
    unlockWeapon(thrower.loadout, 'grenade');
    switchWeapon(thrower.loadout, 'grenade');

    room.handleShoot(thrower, 0, 0);
    expect(room.grenades.size).toBe(1);
    expect(thrower.loadout.ammo.grenade.mag).toBe(WEAPONS.grenade.magSize - 1);

    switchWeapon(thrower.loadout, 'pistol');
    switchWeapon(thrower.loadout, 'grenade');
    clock += 0.2;
    room.handleShoot(thrower, 0, 0);
    expect(room.grenades.size).toBe(1);

    clock += 1.0;
    room.handleShoot(thrower, 0, 0);
    expect(room.grenades.size).toBe(2);
    store.close();
  });

  it('detonates a thrown grenade with falloff AoE damage on players and vehicles', () => {
    const store = new ProfileStore(':memory:');
    let clock = 2700;
    const room = new GameRoom(store, () => clock);
    seedProgressionLevel(store, TOKEN_A, UNLOCKS.grenade);
    const thrower = room.addPlayer(fakeConnection([]), TOKEN_A, 'Bomber');
    const near = room.addPlayer(fakeConnection([]), TOKEN_B, 'Near');
    const far = room.addPlayer(fakeConnection([]), TOKEN_C, 'Far');
    unlockWeapon(thrower.loadout, 'grenade');
    switchWeapon(thrower.loadout, 'grenade');

    room.handleShoot(thrower, 0, 0);
    expect(room.grenades.size).toBe(1);
    const grenade = [...room.grenades.values()][0];
    grenade.x = thrower.move.x;
    grenade.y = 0.15;
    grenade.z = thrower.move.z - 5;
    grenade.vx = 0;
    grenade.vy = 0;
    grenade.vz = 0;
    grenade.fuseRemaining = 0.01;

    near.move.x = grenade.x;
    near.move.z = grenade.z + 1;
    far.move.x = grenade.x;
    far.move.z = grenade.z - 6;

    const vehicle = [...room.vehicles.values()][0];
    vehicle.car.x = grenade.x + 2;
    vehicle.car.z = grenade.z;
    vehicle.hp = vehicle.maxHp;

    clock += 0.25;
    room.tick();
    expect(room.grenades.size).toBe(0);
    expect(room.events.some((event) => event.k === 'explode')).toBe(true);

    const nearDamage = PLAYER.maxHealth - near.hp;
    const farDamage = PLAYER.maxHealth - far.hp;
    expect(nearDamage).toBeGreaterThan(0);
    expect(nearDamage).toBeGreaterThan(farDamage);
    expect(vehicle.hp).toBeLessThan(vehicle.maxHp);
    store.close();
  });

  it('spawns civilians and traffic, and awards money + wanted on killing a civilian', () => {
    const store = new ProfileStore(':memory:');
    let clock = 4000;
    const room = new GameRoom(store, () => clock);
    const player = room.addPlayer(fakeConnection([]), TOKEN_A, 'Citizen');

    for (let i = 0; i < 40; i++) {
      clock += 0.1;
      room.tick();
    }

    expect(room.civilians.civilians.size).toBeGreaterThan(0);
    expect(room.traffic.units.size).toBeGreaterThan(0);

    const civ = [...room.civilians.civilians.values()][0];
    civ.move.x = player.move.x;
    civ.move.z = player.move.z - 5;

    const snap = room.snapshotFor(player);
    expect((snap.civilians?.length ?? 0)).toBeGreaterThan(0);

    const moneyBefore = player.money;
    room.civilians.damageCivilian(civ.id, 100, player, 0, clock, room);
    expect(civ.dead).toBe(true);
    expect(player.money).toBeGreaterThan(moneyBefore);
    expect(player.wanted).toBeGreaterThanOrEqual(1);
    store.close();
  });

  it('supports Ammu-Nation shop, armor absorption, Pay n Spray, and store robbery missions', () => {
    const store = new ProfileStore(':memory:');
    let clock = 5000;
    const room = new GameRoom(store, () => clock);
    seedMaxProgression(store, TOKEN_A);
    seedMaxProgression(store, TOKEN_B);
    const player = room.addPlayer(fakeConnection([]), TOKEN_A, 'Hustler');
    const attacker = room.addPlayer(fakeConnection([]), TOKEN_B, 'Raider');
    player.money = 1000;

    // 1. Ammu-Nation: buy armor and shotgun
    const ammu = room.city.pois.find((p) => p.kind === 'ammu')!;
    player.move.x = ammu.x;
    player.move.z = ammu.z;
    room.handleShop(player, 'armor');
    expect(player.armor).toBe(100);
    expect(player.money).toBe(880);

    room.handleShop(player, 'shotgun');
    expect(player.loadout.unlocked & (1 << WEAPONS.shotgun.index)).not.toBe(0);
    expect(player.loadout.current).toBe('shotgun');
    expect(player.money).toBe(580);

    // Armor absorbs damage before HP
    room.damageFromCop(-1, player, 40, 0);
    expect(player.armor).toBe(60);
    expect(player.hp).toBe(100);

    // 2. Pay 'n' Spray: repair vehicle, change paint color, and clear wanted stars
    const vehicle = [...room.vehicles.values()][0];
    vehicle.hp = 50;
    const initialColor = vehicle.colorSeed ?? vehicle.id;
    player.wanted = 3;
    player.vehicleId = vehicle.id;
    player.seat = 0;
    vehicle.driverId = player.id;
    const spray = room.city.pois.find((p) => p.kind === 'spray')!;
    vehicle.car.x = spray.x;
    vehicle.car.z = spray.z;
    player.move.x = spray.x;
    player.move.z = spray.z;

    room.handleInteract(player);
    expect(player.wanted).toBe(0);
    expect(vehicle.hp).toBe(vehicle.maxHp);
    expect(vehicle.colorSeed).not.toBe(initialColor);
    expect(player.money).toBe(480);

    // Cooldown prevents spamming Pay 'n' Spray
    player.wanted = 2;
    room.handleInteract(player);
    expect(player.wanted).toBe(2);

    // Exit vehicle and test Store Robbery mission
    room.handleVehicle(player, 'exit');
    player.wanted = 0;
    player.armor = 500;
    const robbery = room.city.pois.find((p) => p.kind === 'robbery')!;
    player.move.x = robbery.x;
    player.move.z = robbery.z;
    const beforeRobbery = player.money;
    room.handleInteract(player);
    expect(player.wanted).toBeGreaterThanOrEqual(2);
    expect(room.missions.hasActive(player.id)).toBe(true);

    // Hold position for 15s
    for (let i = 0; i < 160; i++) {
      clock += 0.1;
      room.tick();
    }
    expect(room.missions.hasActive(player.id)).toBe(false);
    expect(player.money).toBeGreaterThanOrEqual(beforeRobbery + 200);

    // Delivery mission steal on kill
    const delivery = room.city.pois.find((p) => p.kind === 'delivery')!;
    player.move.x = delivery.x;
    player.move.z = delivery.z;
    room.handleInteract(player);
    expect(room.missions.hasActive(player.id)).toBe(true);
    const attackerBefore = attacker.money;
    room.missions.onPlayerKilled(player.id, attacker.id, room);
    expect(attacker.money).toBe(attackerBefore + 100);
    expect(room.missions.hasActive(player.id)).toBe(false);

    store.close();
  });

  it('migrates legacy SQLite players table missing armor and unlocked_weapons', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'gta-vn-migrate-'));
    const tmpDb = path.join(dir, 'legacy.db');
    try {
      const legacy = new DatabaseSync(tmpDb);
      legacy.exec(`
        CREATE TABLE players (
          token TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          money INTEGER NOT NULL DEFAULT 0,
          skin INTEGER NOT NULL DEFAULT 0,
          x REAL NOT NULL DEFAULT 4,
          z REAL NOT NULL DEFAULT 20,
          yaw REAL NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        INSERT INTO players (token, name, money, skin, x, z, yaw, created_at, updated_at)
        VALUES ('${TOKEN_A}', 'Legacy', 777, 2, 10, 10, 0, 1, 1);
      `);
      legacy.close();

      const store = new ProfileStore(tmpDb);
      const loaded = store.load(TOKEN_A, 'Legacy');
      expect(loaded.money).toBe(777);
      expect(loaded.armor).toBe(0);
      expect(loaded.unlockedWeapons).toBe(3);
      expect(loaded.chips).toBe(0);
      store.save({ ...loaded, armor: 80, unlockedWeapons: 7, chips: 1200 });
      const reloaded = store.load(TOKEN_A, 'Legacy');
      expect(reloaded.armor).toBe(80);
      expect(reloaded.unlockedWeapons).toBe(7);
      expect(reloaded.chips).toBe(1200);
      store.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('sells LS Customs upgrades and syncs them into the snapshot', () => {
    const store = new ProfileStore(':memory:');
    let clock = 9000;
    const room = new GameRoom(store, () => clock);
    seedMaxProgression(store, TOKEN_A);
    const player = room.addPlayer(fakeConnection([]), TOKEN_A, 'Tuner');
    player.money = 2000;

    const customs = room.city.pois.find((p) => p.kind === 'customs');
    expect(customs).toBeDefined();

    const vehicle = [...room.vehicles.values()].find((candidate) => candidate.type === 'sedan');
    expect(vehicle).toBeDefined();
    const car = vehicle!;
    car.car.x = customs!.x;
    car.car.z = customs!.z;
    player.move.x = customs!.x;
    player.move.z = customs!.z;
    player.vehicleId = car.id;
    car.driverId = player.id;

    // Engine levels are bought in order and cost the planned prices.
    room.handleTune(player, 'engine1');
    expect(car.tuning.engineLevel).toBe(1);
    expect(player.money).toBe(2000 - TUNING_COSTS.engine1);
    room.handleTune(player, 'engine2');
    room.handleTune(player, 'engine3');
    expect(car.tuning.engineLevel).toBe(3);
    expect(player.money).toBe(2000 - TUNING_COSTS.engine1 - TUNING_COSTS.engine2 - TUNING_COSTS.engine3);

    // Re-buying the same level is rejected without charging.
    const moneyAfterEngine = player.money;
    room.handleTune(player, 'engine3');
    expect(player.money).toBe(moneyAfterEngine);

    room.handleTune(player, 'nitro');
    expect(car.tuning.hasNitro).toBe(true);
    expect(car.tuning.nitro).toBe(startNitroCharge());

    const hpBefore = car.maxHp;
    room.handleTune(player, 'armor');
    expect(car.tuning.hasArmor).toBe(true);
    expect(car.maxHp).toBe(Math.round(hpBefore * TUNING_ARMOR_HP_MULTIPLIER));

    room.handleTune(player, 'neon', 4);
    expect(car.tuning.neonColor).toBe(4);

    const snap = room.snapshotFor(player);
    const row = snap.v.find((entry) => entry[0] === car.id);
    expect(row).toBeDefined();
    expect(row![11]).toBe(tuningFlags(3, true, true));
    expect(row![12]).toBe(4);
    expect(snap.self.tuning).toBe(tuningFlags(3, true, true));
    expect(snap.self.nitro).toBeCloseTo(startNitroCharge(), 2);

    store.close();
  });

  it('rejects tuning away from LS Customs and without enough money', () => {
    const store = new ProfileStore(':memory:');
    let clock = 9500;
    const room = new GameRoom(store, () => clock);
    const player = room.addPlayer(fakeConnection([]), TOKEN_A, 'Broke');
    player.money = 1000;

    const vehicle = [...room.vehicles.values()].find((car) => car.type === 'sedan')!;
    player.vehicleId = vehicle.id;
    vehicle.driverId = player.id;
    expect(vehicle.tuning.hasNitro).toBe(false);

    // Far away from any LS Customs bay.
    vehicle.car.x = 0;
    vehicle.car.z = 0;
    room.handleTune(player, 'nitro');
    expect(vehicle.tuning.hasNitro).toBe(false);
    expect(player.money).toBe(1000);

    const customs = room.city.pois.find((p) => p.kind === 'customs')!;
    vehicle.car.x = customs.x;
    vehicle.car.z = customs.z;
    player.money = 50;
    room.handleTune(player, 'nitro');
    expect(player.money).toBe(50);
    expect(vehicle.tuning.hasNitro).toBe(false);

    // On foot there is no car to upgrade.
    player.vehicleId = null;
    vehicle.driverId = null;
    player.money = 1000;
    room.handleTune(player, 'nitro');
    expect(player.money).toBe(1000);

    store.close();
  });

  it('drives a nitro car faster than the same car without a kit', () => {
    const store = new ProfileStore(':memory:');
    let clock = 9800;

    function driveSedan(withNitro: boolean): number {
      const room = new GameRoom(store, () => clock);
      const player = room.addPlayer(fakeConnection([]), TOKEN_A, 'Racer');
      const vehicle = [...room.vehicles.values()].find((car) => car.type === 'sedan')!;
      vehicle.tuning.hasNitro = withNitro;
      vehicle.tuning.nitro = withNitro ? 100 : 0;
      player.move.x = vehicle.car.x;
      player.move.z = vehicle.car.z;
      player.move.yaw = vehicle.car.yaw;
      room.handleVehicle(player, 'enter');
      for (let seq = 1; seq <= 40; seq++) {
        clock += 1 / 30;
        room.handleInput(player, inputFor(seq, { throttle: 1, boost: withNitro, yaw: vehicle.car.yaw }));
      }
      return vehicle.car.speed;
    }

    const plainSpeed = driveSedan(false);
    const boostedSpeed = driveSedan(true);
    expect(boostedSpeed).toBeGreaterThan(plainSpeed);

    store.close();
  });

  it('drains the nitro bottle while boosting and refills it while coasting', () => {
    const store = new ProfileStore(':memory:');
    let clock = 9900;
    const room = new GameRoom(store, () => clock);
    const player = room.addPlayer(fakeConnection([]), TOKEN_A, 'Burner');
    const vehicle = [...room.vehicles.values()].find((car) => car.type === 'sedan')!;
    vehicle.tuning.hasNitro = true;
    vehicle.tuning.nitro = 100;
    player.move.x = vehicle.car.x;
    player.move.z = vehicle.car.z;
    room.handleVehicle(player, 'enter');

    for (let seq = 1; seq <= 10; seq++) {
      clock += 1 / 30;
      room.handleInput(player, inputFor(seq, { throttle: 1, boost: true }));
    }
    expect(player.boosting).toBe(true);
    clock += 0.2;
    room.tick();
    const afterBoost = vehicle.tuning.nitro;
    expect(afterBoost).toBeLessThan(100);
    expect(afterBoost).toBeGreaterThan(100 - NITRO.drainPerSec);

    const snap = room.snapshotFor(player);
    expect(snap.self.nitro).toBeCloseTo(afterBoost, 2);

    // Releasing Shift refills at the idle rate.
    clock += 1 / 30;
    room.handleInput(player, inputFor(11, { throttle: 1, boost: false }));
    expect(player.boosting).toBe(false);
    clock += 0.5;
    room.tick();
    expect(vehicle.tuning.nitro).toBeGreaterThan(afterBoost);

    store.close();
  });

  it('triggers a freemode race event, includes it in snapshots, and awards finish prize', () => {
    const store = new ProfileStore(':memory:');
    let clock = 7000;
    const room = new GameRoom(store, () => clock);
    seedMaxProgression(store, TOKEN_A);
    const sent: ServerMessage[] = [];
    const racer = room.addPlayer(fakeConnection(sent), TOKEN_A, 'Racer');

    room.freemodeEvents.startEvent('race', room, true);
    const before = racer.money;

    for (let step = 0; step < 8; step++) {
      const ev = room.freemodeEvents.snapshotFor(racer.id, room);
      expect(ev?.kind).toBe('race');
      expect(ev?.phase).toBe('active');
      racer.move.x = ev!.x;
      racer.move.z = ev!.z;
      clock += 0.1;
      room.tick();
    }

    expect(room.freemodeEvents.phase).toBe('idle');
    expect(racer.money).toBe(before + 350);
    expect(room.events.some((e) => e.k === 'event_msg')).toBe(true);
    store.close();
  });
});

describe('helicopter and parachute', () => {
  function heliInput(seq: number, overrides: Record<string, unknown> = {}) {
    return inputFor(seq, { throttle: 0, steer: 0, lift: 0, ...overrides });
  }

  it('spawns a helicopter on every helipad', () => {
    const store = new ProfileStore(':memory:');
    const room = new GameRoom(store);
    const pads = room.city.helipads;
    expect(pads.length).toBeGreaterThanOrEqual(2);
    for (const pad of pads) {
      const heli = [...room.vehicles.values()].find(
        (v) =>
          v.type === 'heli' && Math.hypot(v.car.x - pad.x, v.car.z - pad.z) < 0.01,
      );
      expect(heli).toBeDefined();
      expect(heli!.heli).not.toBeNull();
      expect(heli!.heli!.y).toBe(0);
      expect(heli!.helipadSpot).toBeDefined();
    }
    store.close();
  });

  it('lifts off, banks and reports altitude through the snapshot', () => {
    const store = new ProfileStore(':memory:');
    let clock = 40_000;
    const room = new GameRoom(store, () => clock);
    seedMaxProgression(store, TOKEN_A);
    const pilot = room.addPlayer(fakeConnection([]), TOKEN_A, 'Pilot');
    const heli = [...room.vehicles.values()].find((v) => v.type === 'heli')!;

    pilot.move.x = heli.car.x;
    pilot.move.z = heli.car.z;
    room.handleVehicle(pilot, 'enter');
    expect(pilot.seat).toBe(0);
    expect(heli.driverId).toBe(pilot.id);

    for (let seq = 1; seq <= 40; seq++) {
      clock += 1 / 20;
      room.handleInput(pilot, heliInput(seq, { lift: 1 }));
    }
    expect(heli.heli!.y).toBeGreaterThan(3);
    expect(pilot.move.y).toBeCloseTo(heli.heli!.y, 4);

    const snap = room.snapshotFor(pilot);
    expect(snap.self.altitude).toBeGreaterThan(3);
    const row = snap.v.find((entry) => entry[0] === heli.id)!;
    expect(row[3]).toBeCloseTo(heli.heli!.y, 1);

    // Forward throttle leans the nose and rolls into a turn.
    for (let seq = 41; seq <= 80; seq++) {
      clock += 1 / 20;
      room.handleInput(pilot, heliInput(seq, { lift: 0.3, throttle: 1, steer: 1 }));
    }
    expect(heli.heli!.pitch).toBeLessThan(0);
    expect(heli.heli!.roll).toBeGreaterThan(0);
    const attitude = room.snapshotFor(pilot).v.find((entry) => entry[0] === heli.id)!;
    expect(attitude[13]).toBeLessThan(0);
    expect(attitude[14]).toBeGreaterThan(0);

    store.close();
  });

  it('lets the pilot bail out, open a canopy and land unhurt', () => {
    const store = new ProfileStore(':memory:');
    let clock = 50_000;
    const room = new GameRoom(store, () => clock);
    seedMaxProgression(store, TOKEN_A);
    const pilot = room.addPlayer(fakeConnection([]), TOKEN_A, 'Jumper');
    const heli = [...room.vehicles.values()].find((v) => v.type === 'heli')!;

    pilot.move.x = heli.car.x;
    pilot.move.z = heli.car.z;
    room.handleVehicle(pilot, 'enter');
    heli.heli!.y = 55;
    for (let seq = 1; seq <= 5; seq++) {
      clock += 1 / 20;
      room.handleInput(pilot, heliInput(seq, { lift: 1 }));
    }

    room.handleVehicle(pilot, 'exit');
    expect(pilot.vehicleId).toBeNull();
    expect(pilot.move.y).toBeGreaterThan(20);
    expect(pilot.move.onGround).toBe(false);

    // Free-fall for a moment, then deploy the canopy.
    for (let seq = 6; seq <= 20; seq++) {
      clock += 1 / 20;
      room.handleInput(pilot, heliInput(seq));
    }
    expect(pilot.move.vy).toBeLessThan(0);
    room.handleInput(pilot, heliInput(21, { jump: true }));
    expect(pilot.move.parachuting).toBe(true);
    expect(room.snapshotFor(pilot).self.parachuting).toBe(true);

    const hpBefore = pilot.hp;
    for (let seq = 22; seq <= 400 && !pilot.move.onGround; seq++) {
      clock += 1 / 20;
      room.handleInput(pilot, heliInput(seq));
    }
    // The pads sit on real terrain now, so the landing height is the ground
    // under the pilot, not the old flat y = 0 plane.
    expect(pilot.move.y).toBeCloseTo(room.world.ground(pilot.move.x, pilot.move.z), 3);
    expect(pilot.move.onGround).toBe(true);
    expect(pilot.move.parachuting).toBe(false);
    expect(pilot.hp).toBe(hpBefore);
    expect(pilot.dead).toBe(false);
    store.close();
  });

  it('hurts a player who hits the road without a canopy', () => {
    const store = new ProfileStore(':memory:');
    let clock = 60_000;
    const room = new GameRoom(store, () => clock);
    const player = room.addPlayer(fakeConnection([]), TOKEN_A, 'Faller');
    player.move.y = 26;
    player.move.onGround = false;
    player.move.fallPeakY = 26;

    for (let seq = 1; seq <= 200 && !player.move.onGround; seq++) {
      clock += 1 / 20;
      room.handleInput(player, heliInput(seq));
    }
    expect(player.move.y).toBe(0);
    expect(player.hp).toBeLessThan(PLAYER.maxHealth);
    expect(room.events.some((e) => e.k === 'hit' && e.target === player.id)).toBe(true);
    store.close();
  });

  it('crashes and respawns an abandoned helicopter left in the air', () => {
    const store = new ProfileStore(':memory:');
    let clock = 70_000;
    const room = new GameRoom(store, () => clock);
    const heli = [...room.vehicles.values()].find((v) => v.type === 'heli')!;
    heli.heli!.y = 40;

    // Nobody is flying: the empty airframe sinks and detonates on impact.
    for (let i = 0; i < 600 && !heli.wrecked; i++) {
      clock += 1 / 20;
      room.tick();
    }
    expect(heli.wrecked).toBe(true);
    expect(room.events.some((e) => e.k === 'explode' && e.id === heli.id)).toBe(true);

    // The wreck despawns and a fresh airframe returns to the same helipad.
    clock += 20;
    room.tick();
    const replacement = [...room.vehicles.values()].find(
      (v) =>
        v.type === 'heli' &&
        !v.wrecked &&
        v.helipadSpot !== undefined &&
        Math.abs(v.car.x - heli.helipadSpot!.x) < 0.01 &&
        Math.abs(v.car.z - heli.helipadSpot!.z) < 0.01,
    );
    expect(replacement).toBeDefined();
    store.close();
  });

  it('lands a piloted helicopter without destroying it', () => {
    const store = new ProfileStore(':memory:');
    let clock = 80_000;
    const room = new GameRoom(store, () => clock);
    seedMaxProgression(store, TOKEN_A);
    const pilot = room.addPlayer(fakeConnection([]), TOKEN_A, 'Landing');
    const heli = [...room.vehicles.values()].find((v) => v.type === 'heli')!;

    pilot.move.x = heli.car.x;
    pilot.move.z = heli.car.z;
    room.handleVehicle(pilot, 'enter');
    for (let seq = 1; seq <= 60; seq++) {
      clock += 1 / 20;
      room.handleInput(pilot, heliInput(seq, { lift: 1 }));
    }
    expect(heli.heli!.y).toBeGreaterThan(5);

    for (let seq = 61; seq <= 400 && heli.heli!.y > 0; seq++) {
      clock += 1 / 20;
      room.handleInput(pilot, heliInput(seq, { lift: -1 }));
    }
    expect(heli.heli!.y).toBe(0);
    expect(heli.wrecked).toBe(false);
    expect(pilot.dead).toBe(false);
    expect(pilot.move.y).toBe(0);
    store.close();
  });

  it('refuses to board an airframe hovering off the ground', () => {
    const store = new ProfileStore(':memory:');
    const room = new GameRoom(store);
    const pilot = room.addPlayer(fakeConnection([]), TOKEN_A, 'Boarder');
    const heli = [...room.vehicles.values()].find((v) => v.type === 'heli')!;
    heli.heli!.y = 20;
    pilot.move.x = heli.car.x;
    pilot.move.z = heli.car.z;
    room.handleVehicle(pilot, 'enter');
    expect(pilot.vehicleId).toBeNull();
    store.close();
  });
});

describe('gangs and safehouses', () => {
  it('creates, joins and leaves a gang with persisted membership', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'gta-vn-gangs-'));
    const file = path.join(dir, 'gangs.db');
    try {
      const store = new ProfileStore(file);
      const room = new GameRoom(store);
      const leader = room.addPlayer(fakeConnection([]), TOKEN_A, 'Thủ Lĩnh');
      const recruit = room.addPlayer(fakeConnection([]), TOKEN_B, 'Lính Mới');
      leader.money = GANG_CREATE_COST;

      room.handleGang(leader, { t: 'gang', action: 'create', tag: 'vns', color: GANG_COLORS[1] });
      expect(leader.gangTag).toBe('VNS');
      expect(leader.gangColor).toBe(GANG_COLORS[1]);
      expect(leader.gangLeader).toBe(true);
      expect(leader.money).toBe(0);

      // Duplicate tags are rejected and never charge the player.
      const second = room.addPlayer(fakeConnection([]), 'cccccccccccccccccccc', 'Kẻ Trộm Tag');
      second.money = GANG_CREATE_COST;
      room.handleGang(second, { t: 'gang', action: 'create', tag: 'VNS' });
      expect(second.gangTag).toBeNull();
      expect(second.money).toBe(GANG_CREATE_COST);

      room.handleGang(recruit, { t: 'gang', action: 'join', tag: 'vns' });
      expect(recruit.gangId).toBe(leader.gangId);
      expect(recruit.gangLeader).toBe(false);

      const snapshot = room.gangSnapshotFor(leader);
      expect(snapshot?.tag).toBe('VNS');
      expect(snapshot?.members).toHaveLength(2);
      room.saveAll();

      // Both membership rows and the gang survive a full server restart.
      const reopened = new ProfileStore(file);
      expect(reopened.findGangByTag('VNS')?.leaderToken).toBe(TOKEN_A);
      expect(reopened.findGangByMember(TOKEN_B)?.tag).toBe('VNS');
      expect(reopened.countGangMembers(leader.gangId!)).toBe(2);

      const restarted = new GameRoom(reopened);
      const returning = restarted.addPlayer(fakeConnection([]), TOKEN_B, 'Lính Mới');
      expect(returning.gangTag).toBe('VNS');
      expect(restarted.gangSnapshotFor(returning)?.members).toHaveLength(1);
      reopened.close();
      store.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('lets the leader kick members and disbands the crew when the leader leaves', () => {
    const store = new ProfileStore(':memory:');
    const room = new GameRoom(store);
    const leader = room.addPlayer(fakeConnection([]), TOKEN_A, 'Thủ Lĩnh');
    const member = room.addPlayer(fakeConnection([]), TOKEN_B, 'Thành Viên');
    const outsider = room.addPlayer(fakeConnection([]), 'cccccccccccccccccccc', 'Người Ngoài');
    leader.money = GANG_CREATE_COST;

    room.handleGang(leader, { t: 'gang', action: 'create', tag: 'K9' });
    room.handleGang(member, { t: 'gang', action: 'join', tag: 'K9' });

    // Members cannot kick their leader, and outsiders cannot be kicked.
    room.handleGang(member, { t: 'gang', action: 'kick', tag: 'K9', target: leader.id });
    expect(leader.gangTag).toBe('K9');
    room.handleGang(leader, { t: 'gang', action: 'kick', tag: 'K9', target: outsider.id });
    expect(outsider.gangTag).toBeNull();

    room.handleGang(leader, { t: 'gang', action: 'kick', tag: 'K9', target: member.id });
    expect(member.gangTag).toBeNull();
    expect(room.gangSnapshotFor(leader)?.members).toHaveLength(1);

    room.handleGang(member, { t: 'gang', action: 'join', tag: 'K9' });
    room.handleGang(leader, { t: 'gang', action: 'leave' });
    expect(leader.gangTag).toBeNull();
    expect(member.gangTag).toBeNull();
    expect(room.gangSnapshotFor(member)).toBeNull();
    expect(store.findGangByTag('K9')).toBeNull();
    store.close();
  });

  it('blocks friendly-fire between gang mates but not against outsiders', () => {
    const store = new ProfileStore(':memory:');
    let clock = 1000;
    const room = new GameRoom(store, () => clock);
    const shooter = room.addPlayer(fakeConnection([]), TOKEN_A, 'Xạ Thủ');
    const mate = room.addPlayer(fakeConnection([]), TOKEN_B, 'Đồng Đội');
    const outsider = room.addPlayer(fakeConnection([]), 'cccccccccccccccccccc', 'Người Lạ');
    shooter.money = GANG_CREATE_COST;

    room.handleGang(shooter, { t: 'gang', action: 'create', tag: 'VNS' });
    room.handleGang(mate, { t: 'gang', action: 'join', tag: 'VNS' });

    shooter.move.yaw = 0;
    shooter.move.x = 0;
    shooter.move.z = 40;
    mate.move.x = 0;
    mate.move.z = 36;
    outsider.move.x = 22;
    outsider.move.z = 22;

    for (let i = 0; i < 5; i++) {
      clock += 0.4;
      room.handleShoot(shooter, 0, 0);
    }
    expect(mate.dead).toBe(false);
    expect(mate.hp).toBe(PLAYER.maxHealth);
    expect(shooter.wanted).toBe(0);

    // Explosion splash follows the same friendly-fire guard.
    mate.hp = PLAYER.maxHealth;
    outsider.hp = PLAYER.maxHealth;
    const blast = [...room.vehicles.values()][0];
    blast.hp = 1;
    blast.car.x = mate.move.x + 1.5;
    blast.car.z = mate.move.z;
    blast.driverId = null;
    outsider.move.x = blast.car.x + 2;
    outsider.move.z = blast.car.z;
    room.damageVehicle(blast, blast.hp, shooter, clock);
    expect(mate.hp).toBe(PLAYER.maxHealth);
    expect(outsider.hp).toBeLessThan(PLAYER.maxHealth);
    store.close();
  });

  it('routes /g chat only to gang members', () => {
    const store = new ProfileStore(':memory:');
    let clock = 5000;
    const room = new GameRoom(store, () => clock);
    const outbox: ServerMessage[] = [];
    const leader = room.addPlayer(fakeConnection(outbox), TOKEN_A, 'Đầu Đàn');
    const outsiderMessages: ServerMessage[] = [];
    const outsider = room.addPlayer(fakeConnection(outsiderMessages), TOKEN_B, 'Ngoài Cuộc');
    leader.money = GANG_CREATE_COST;
    leader.lastChatAt = 0;

    room.handleGang(leader, { t: 'gang', action: 'create', tag: 'VNS' });
    room.handleChat(leader, '/g giữ vị trí nhà an toàn');

    const gangChat = outbox.filter((message) => message.t === 'chat');
    expect(gangChat).toHaveLength(1);
    if (gangChat[0].t === 'chat') {
      expect(gangChat[0].text).toBe('giữ vị trí nhà an toàn');
      expect(gangChat[0].name).toContain('[VNS]');
    }
    expect(outsiderMessages.some((message) => message.t === 'chat')).toBe(false);

    // Normal chat still reaches everybody.
    clock += 2;
    outsider.lastChatAt = 0;
    room.handleChat(outsider, 'chào thành phố');
    expect(outbox.some((message) => message.t === 'chat' && message.text === 'chào thành phố')).toBe(
      true,
    );
    store.close();
  });

  it('buys a safehouse once, rests there and respawns at its door', () => {
    const store = new ProfileStore(':memory:');
    let clock = 10_000;
    const room = new GameRoom(store, () => clock);
    seedMaxProgression(store, TOKEN_A);
    seedMaxProgression(store, TOKEN_B);
    const buyer = room.addPlayer(fakeConnection([]), TOKEN_A, 'Chủ Nhà');
    const rival = room.addPlayer(fakeConnection([]), TOKEN_B, 'Kẻ Tranh Mua');
    const house = room.city.pois.find((poi) => poi.kind === 'safehouse')!;
    const price = house.price!;
    buyer.money = price + 500;
    rival.money = price + 500;

    buyer.move.x = house.x;
    buyer.move.z = house.z;
    room.handleSafehouse(buyer, 'buy', house.id);
    expect(buyer.money).toBe(500);
    expect(room.safehouseStatesFor(buyer).find((s) => s.poi === house.id)?.owned).toBe(true);

    // A second buyer cannot complete the purchase and is not charged.
    rival.move.x = house.x;
    rival.move.z = house.z;
    room.handleSafehouse(rival, 'buy', house.id);
    expect(rival.money).toBe(price + 500);
    expect(room.safehouseStatesFor(rival).find((s) => s.poi === house.id)?.owned).toBe(false);

    // Resting at a safehouse that is not yours is refused.
    buyer.hp = 20;
    rival.hp = 20;
    room.handleSafehouse(rival, 'rest', house.id);
    expect(rival.hp).toBe(20);

    // Resting refills health and ammo at your own safehouse.
    buyer.wanted = 2;
    buyer.evading = true;
    buyer.safehouseCooldownUntil = 0;
    const ammoBefore = buyer.loadout.reloadEnd;
    room.handleSafehouse(buyer, 'rest', house.id);
    expect(buyer.hp).toBe(PLAYER.maxHealth);
    expect(buyer.wanted).toBe(0);
    expect(buyer.loadout.reloadEnd).toBeLessThanOrEqual(ammoBefore);

    // A nearby parked car is recorded in the garage, then restored on respawn.
    const parked = [...room.vehicles.values()].find(
      (vehicle) => !vehicle.wrecked && vehicle.spawnSpot,
    )!;
    const garage = house.garagePos!;
    parked.car.x = garage.x;
    parked.car.z = garage.z;
    parked.car.yaw = 0;
    const parkedType = parked.type;
    room.handleSafehouse(buyer, 'rest', house.id);
    const savedState = room.safehouseStatesFor(buyer).find((s) => s.poi === house.id)!;
    expect(savedState.savedVehicle).toBe(VEHICLES[parkedType].index);

    // Gang mates may share the safehouse; outsiders cannot.
    buyer.money = GANG_CREATE_COST;
    room.handleGang(buyer, { t: 'gang', action: 'create', tag: 'VNS' });
    room.handleGang(rival, { t: 'gang', action: 'join', tag: 'VNS' });
    rival.hp = 30;
    room.handleSafehouse(rival, 'rest', house.id);
    expect(rival.hp).toBe(PLAYER.maxHealth);
    expect(room.safehouseStatesFor(rival).find((s) => s.poi === house.id)?.shared).toBe(true);

    // Death respawns the owner at the safehouse door instead of a random spawn.
    buyer.spawnSafehouse = house.id;
    room.damageFromCop(-1, buyer, 500, 0);
    expect(buyer.dead).toBe(true);
    clock += PLAYER.respawnDelay + 0.1;
    room.tick();
    expect(buyer.dead).toBe(false);
    expect(buyer.move.x).toBeCloseTo(house.spawnPos!.x, 1);
    expect(buyer.move.z).toBeCloseTo(house.spawnPos!.z, 1);
    const restored = [...room.vehicles.values()].find(
      (vehicle) =>
        vehicle.type === parkedType &&
        Math.hypot(vehicle.car.x - garage.x, vehicle.car.z - garage.z) < 1,
    );
    expect(restored).toBeDefined();
    store.close();
  });

  it('awards reputation on a player kill and increments its counter', () => {
    const store = new ProfileStore(':memory:');
    let clock = 1000;
    const room = new GameRoom(store, () => clock);
    const shooter = room.addPlayer(fakeConnection([]), TOKEN_A, 'RepHunter');
    const victim = room.addPlayer(fakeConnection([]), TOKEN_B, 'RepVictim');
    shooter.move.yaw = 0;
    victim.move.x = shooter.move.x;
    victim.move.z = shooter.move.z - 4;

    for (let i = 0; i < 5; i++) {
      clock += 0.4;
      room.handleShoot(shooter, 0, 0);
    }
    expect(victim.dead).toBe(true);
    expect(room.progression.rpOf(shooter.id)).toBeGreaterThanOrEqual(RP_REWARDS.playerKill);
    expect(room.progression.counterOf(shooter.id, 'playerKills')).toBe(1);
    store.close();
  });

  it('gates the bank heist, helicopter, grenade and LS Customs by level', () => {
    const store = new ProfileStore(':memory:');
    let clock = 6000;
    const room = new GameRoom(store, () => clock);
    const player = room.addPlayer(fakeConnection([]), TOKEN_A, 'LowLevel');

    // Bank heist is refused below the gate.
    const bank = room.city.pois.find((poi) => poi.kind === 'bank')!;
    player.move.x = bank.x;
    player.move.z = bank.z;
    room.handleInteract(player);
    expect(room.heists.isParticipant(player.id)).toBe(false);

    // Helicopter entry is refused, the seat stays empty.
    const heli = [...room.vehicles.values()].find((v) => v.type === 'heli')!;
    player.move.x = heli.car.x;
    player.move.z = heli.car.z;
    room.handleVehicle(player, 'enter');
    expect(player.vehicleId).toBeNull();
    expect(heli.driverId).toBeNull();

    // Grenade is not sold and cannot be thrown.
    const ammu = room.city.pois.find((poi) => poi.kind === 'ammu')!;
    player.money = 5000;
    player.move.x = ammu.x;
    player.move.z = ammu.z;
    room.handleShop(player, 'grenade');
    expect(player.loadout.unlocked & (1 << WEAPONS.grenade.index)).toBe(0);
    expect(room.grenades.size).toBe(0);

    // LS Customs refuses to tune.
    const customs = room.city.pois.find((poi) => poi.kind === 'customs')!;
    const sedan = [...room.vehicles.values()].find((v) => v.type === 'sedan')!;
    sedan.car.x = customs.x;
    sedan.car.z = customs.z;
    player.vehicleId = sedan.id;
    player.seat = 0;
    sedan.driverId = player.id;
    room.handleTune(player, 'nitro');
    expect(sedan.tuning.hasNitro).toBe(false);
    store.close();
  });

  it('keeps the wanted cooldown active for thirty seconds after resting', () => {
    const store = new ProfileStore(':memory:');
    let clock = 20_000;
    const room = new GameRoom(store, () => clock);
    seedMaxProgression(store, TOKEN_A);
    const owner = room.addPlayer(fakeConnection([]), TOKEN_A, 'Ẩn Náu');
    const house = room.city.pois.find((poi) => poi.kind === 'safehouse')!;
    owner.money = house.price!;
    owner.move.x = house.x;
    owner.move.z = house.z;
    room.handleSafehouse(owner, 'buy', house.id);

    owner.wanted = 2;
    owner.evading = true;
    room.handleSafehouse(owner, 'rest', house.id);
    expect(owner.wanted).toBe(0);
    const state = room.safehouseStatesFor(owner).find((s) => s.poi === house.id)!;
    expect(state.cooldown).toBe(SAFEHOUSE_CONFIG.wantedCooldownSec);

    // Stars raised inside the cooldown window are not shaken off.
    owner.wanted = 2;
    owner.evading = true;
    clock += 5;
    room.handleSafehouse(owner, 'rest', house.id);
    expect(owner.wanted).toBe(2);

    // Once the cooldown elapses, resting clears stars again.
    clock += SAFEHOUSE_CONFIG.wantedCooldownSec;
    room.handleSafehouse(owner, 'rest', house.id);
    expect(owner.wanted).toBe(0);
    store.close();
  });

  it('persists safehouse ownership across a new store instance', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'gta-vn-safehouse-'));
    const file = path.join(dir, 'world.db');
    try {
      const store = new ProfileStore(file);
      const house = generateCity().pois.find((poi) => poi.kind === 'safehouse')!;
      expect(store.buySafehouse(house.id, TOKEN_A)).toBe(true);
      expect(store.buySafehouse(house.id, TOKEN_B)).toBe(false);
      store.saveSafehouseVehicle(house.id, TOKEN_A, 'sport', 2);
      store.close();

      const reopened = new ProfileStore(file);
      const stored = reopened.findSafehouse(house.id);
      expect(stored?.ownerToken).toBe(TOKEN_A);
      expect(stored?.savedVehicleType).toBe('sport');
      expect(stored?.savedVehicleColor).toBe(2);
      reopened.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

class TestClient {
  readonly messages: ServerMessage[] = [];
  private waiters: Array<{ check: (messages: ServerMessage[]) => boolean; resolve: () => void }> = [];
  private readonly ws: WebSocket;
  id = 0;

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.on('message', (data) => {
      const message = JSON.parse(data.toString()) as ServerMessage;
      this.messages.push(message);
      if (message.t === 'welcome') this.id = message.id;
      this.flush();
    });
  }

  static connect(port: number): Promise<TestClient> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      ws.once('open', () => resolve(new TestClient(ws)));
      ws.once('error', reject);
    });
  }

  send(message: unknown): void {
    this.ws.send(JSON.stringify(message));
  }

  join(token: string, name: string): void {
    this.send({ t: 'join', token, name });
  }

  private flush(): void {
    for (const waiter of [...this.waiters]) {
      if (waiter.check(this.messages)) {
        this.waiters.splice(this.waiters.indexOf(waiter), 1);
        waiter.resolve();
      }
    }
  }

  waitFor<T extends ServerMessage>(
    predicate: (message: ServerMessage) => message is T,
    timeoutMs = 3000,
  ): Promise<T> {
    const existing = this.messages.find(predicate);
    if (existing) return Promise.resolve(existing);
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((waiter) => waiter !== entry);
        reject(new Error('timed out waiting for message'));
      }, timeoutMs);
      const entry = {
        check: (messages: ServerMessage[]) => messages.some(predicate),
        resolve: () => {
          clearTimeout(timer);
          const found = this.messages.find(predicate);
          if (found) resolve(found as T);
          else reject(new Error('message missing'));
        },
      };
      this.waiters.push(entry);
    });
  }

  lastSnapshot(): SnapshotMessage | undefined {
    for (let i = this.messages.length - 1; i >= 0; i--) {
      const message = this.messages[i];
      if (message.t === 'snap') return message;
    }
    return undefined;
  }

  close(): void {
    this.ws.close();
  }
}

describe('game server integration', () => {
  let server: GameServer | null = null;
  let clients: TestClient[] = [];

  afterEach(async () => {
    for (const client of clients) client.close();
    clients = [];
    if (server) await server.close();
    server = null;
  });

  it('accepts two players and syncs movement and chat', async () => {
    server = await createGameServer({
      port: 0,
      host: '127.0.0.1',
      dbFile: ':memory:',
      staticDir: 'dist',
      tickMs: 20,
      logger: () => undefined,
    });

    const a = await TestClient.connect(server.port);
    const b = await TestClient.connect(server.port);
    clients.push(a, b);

    a.join(TOKEN_A, 'Anh A');
    b.join(TOKEN_B, 'Chị B');

    const welcomeA = await a.waitFor((m): m is Extract<ServerMessage, { t: 'welcome' }> => m.t === 'welcome');
    const welcomeB = await b.waitFor((m): m is Extract<ServerMessage, { t: 'welcome' }> => m.t === 'welcome');
    expect(welcomeA.id).not.toBe(welcomeB.id);
    expect(welcomeA.profile.chips).toBe(0);
    expect(welcomeB.profile.chips).toBe(0);
    expect(welcomeB.roster.some((entry) => entry.name === 'Anh A')).toBe(true);

    const start = welcomeA.spawn;
    for (let seq = 1; seq <= 12; seq++) {
      a.send({
        t: 'input',
        seq,
        dt: 1 / 30,
        forward: 1,
        strafe: 0,
        yaw: 0,
        pitch: 0,
        jump: false,
        sprint: false,
        throttle: 0,
        steer: 0,
        handbrake: false,
        weapon: WEAPONS.pistol.index,
        lights: false,
      });
    }

    const moved = await a.waitFor((m): m is SnapshotMessage => {
      if (m.t !== 'snap') return false;
      return Math.abs(m.self.z - start.z) > 0.3;
    });
    expect(moved.self.id).toBe(welcomeA.id);
    expect(moved.self.seq).toBeGreaterThanOrEqual(12);
    expect(moved.self.chips).toBe(0);

    const seesA = await b.waitFor((m): m is SnapshotMessage => {
      if (m.t !== 'snap') return false;
      return m.p.some((row) => row[0] === welcomeA.id);
    });
    const rowA = seesA.p.find((row) => row[0] === welcomeA.id);
    expect(rowA).toBeDefined();

    a.send({ t: 'chat', text: 'Chào thành phố!' });
    const chat = await b.waitFor((m) => m.t === 'chat');
    if (chat.t === 'chat') {
      expect(chat.text).toBe('Chào thành phố!');
      expect(chat.name).toBe('Anh A');
    }
  });

  it('syncs chips over the wire and restores them after a reconnect', async () => {
    server = await createGameServer({
      port: 0,
      host: '127.0.0.1',
      dbFile: ':memory:',
      staticDir: 'dist',
      tickMs: 20,
      logger: () => undefined,
    });
    const room = server.room;

    const a = await TestClient.connect(server.port);
    clients.push(a);
    a.join(TOKEN_A, 'Chip');
    const welcome = await a.waitFor(
      (m): m is Extract<ServerMessage, { t: 'welcome' }> => m.t === 'welcome',
    );
    expect(welcome.profile.chips).toBe(0);

    const player = room.players.get(welcome.id)!;
    player.money = 500;
    const casino = room.city.pois.find((poi) => poi.kind === 'casino')!;
    player.move.x = casino.x;
    player.move.z = casino.z;
    a.send({ t: 'casino', action: 'buy', amount: 500 });

    const bought = await a.waitFor(
      (m): m is SnapshotMessage =>
        m.t === 'snap' && m.self.id === welcome.id && (m.self.chips ?? 0) === 500,
    );
    expect(bought.self.money).toBe(0);

    a.close();
    clients = clients.filter((client) => client !== a);
    await new Promise((resolve) => setTimeout(resolve, 80));

    const again = await TestClient.connect(server.port);
    clients.push(again);
    again.join(TOKEN_A, 'Chip');
    const welcomeAgain = await again.waitFor(
      (m): m is Extract<ServerMessage, { t: 'welcome' }> => m.t === 'welcome',
    );
    expect(welcomeAgain.profile.chips).toBe(500);
  });

  it('keeps the connection alive on invalid input and removes players on disconnect', async () => {
    server = await createGameServer({
      port: 0,
      host: '127.0.0.1',
      dbFile: ':memory:',
      staticDir: 'dist',
      tickMs: 20,
      logger: () => undefined,
    });

    const a = await TestClient.connect(server.port);
    const b = await TestClient.connect(server.port);
    clients.push(a, b);

    a.join(TOKEN_A, 'Lỗi');
    b.join(TOKEN_B, 'Xem');
    await a.waitFor((m) => m.t === 'welcome');
    const welcomeB = await b.waitFor((m) => m.t === 'welcome');

    a.send({ t: 'input', seq: 1, dt: 99 });
    const error = await a.waitFor((m) => m.t === 'error');
    expect(error.t).toBe('error');

    a.close();
    clients = clients.filter((client) => client !== a);
    const left = await b.waitFor((m): m is SnapshotMessage => {
      if (m.t !== 'snap') return false;
      return !m.p.some((row) => row[0] === welcomeB.id) && m.ev.some((event) => event.k === 'leave');
    });
    expect(left.ev.some((event) => event.k === 'leave')).toBe(true);
  });
});

describe('bounty hunting over the wire', () => {
  let server: GameServer | null = null;
  let clients: TestClient[] = [];

  afterEach(async () => {
    for (const client of clients) client.close();
    clients = [];
    if (server) await server.close();
    server = null;
  });

  it('escrows a contract, tracks the target, and pays the hunter without echoing the command', async () => {
    server = await createGameServer({
      port: 0,
      host: '127.0.0.1',
      dbFile: ':memory:',
      staticDir: 'dist',
      tickMs: 20,
      logger: () => undefined,
    });
    const room = server.room;

    const placer = await TestClient.connect(server.port);
    const target = await TestClient.connect(server.port);
    const hunter = await TestClient.connect(server.port);
    clients.push(placer, target, hunter);

    placer.join(TOKEN_A, 'Placer');
    target.join(TOKEN_B, 'Biker');
    hunter.join(TOKEN_C, 'Hunter');
    const welcomePlacer = await placer.waitFor((m): m is Extract<ServerMessage, { t: 'welcome' }> => m.t === 'welcome');
    const welcomeTarget = await target.waitFor((m): m is Extract<ServerMessage, { t: 'welcome' }> => m.t === 'welcome');
    const welcomeHunter = await hunter.waitFor((m): m is Extract<ServerMessage, { t: 'welcome' }> => m.t === 'welcome');

    const board = room.city.pois.find((poi) => poi.kind === 'bounty')!;
    const spawn = room.city.spawns[0];
    const placerPlayer = room.players.get(welcomePlacer.id)!;
    const targetPlayer = room.players.get(welcomeTarget.id)!;
    const hunterPlayer = room.players.get(welcomeHunter.id)!;
    placerPlayer.move.x = board.x;
    placerPlayer.move.z = board.z;
    placerPlayer.money = 3000;
    // Park the target and hunter on a clear spawn so no building blocks the shot.
    targetPlayer.move.x = spawn.x;
    targetPlayer.move.z = spawn.z;
    hunterPlayer.move.x = spawn.x;
    hunterPlayer.move.z = spawn.z + 5;

    placer.send({ t: 'chat', text: '/santlung Biker 800' });

    const broadcast = await hunter.waitFor(
      (m): m is SnapshotMessage =>
        m.t === 'snap' && m.ev.some((e) => e.k === 'event_msg' && e.text.includes('$800')),
    );
    expect(broadcast.ev.some((e) => e.k === 'event_msg' && e.text.includes('Placer'))).toBe(true);
    // The command text itself never reaches the normal chat channel.
    expect(hunter.messages.some((m) => m.t === 'chat')).toBe(false);
    expect(placerPlayer.money).toBe(3000 - 800);

    // Every client, not just the placer, sees the marker tracked to the target.
    targetPlayer.move.x = spawn.x + 12;
    const tracked = await hunter.waitFor((m): m is SnapshotMessage => {
      if (m.t !== 'snap' || !m.bounties) return false;
      const row = m.bounties.find((entry) => entry.targetId === welcomeTarget.id);
      return !!row && Math.abs(row.x - (spawn.x + 12)) < 1;
    });
    expect(tracked.bounties?.find((row) => row.targetId === welcomeTarget.id)?.amount).toBe(800);
    // Walk back to the clear spawn so the shot is not blocked by a building.
    targetPlayer.move.x = spawn.x;
    targetPlayer.move.z = spawn.z;
    hunterPlayer.move.x = spawn.x;
    hunterPlayer.move.z = spawn.z + 5;

    const moneyBefore = hunterPlayer.money;
    targetPlayer.hp = 1;
    for (let i = 0; i < 4; i++) {
      hunter.send({ t: 'shoot', seq: i + 1, yaw: 0, pitch: 0 });
      await new Promise((resolve) => setTimeout(resolve, 40));
    }

    const killed = await hunter.waitFor(
      (m): m is SnapshotMessage =>
        m.t === 'snap' && m.ev.some((e) => e.k === 'kill' && e.target === welcomeTarget.id),
    );
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(targetPlayer.dead).toBe(true);
    expect(room.bounties.hasBounty(welcomeTarget.id)).toBe(false);
    expect(hunterPlayer.money).toBe(moneyBefore + PLAYER.killReward + 800);
    // Only the "shooting at a player" star remains; the bounty kill adds none.
    expect(hunterPlayer.wanted).toBe(1);
  });
});

describe('casino', () => {
  const CASINO_TOKEN = 'dddddddddddddddddddd';

  interface CasinoHarness {
    store: ProfileStore;
    room: GameRoom;
    advance(seconds: number): void;
  }

  /** The first random draw seeds the weather; the rest feed the casino RNG. */
  function casinoHarness(values: number[]): CasinoHarness {
    const store = new ProfileStore(':memory:');
    let clock = 1000;
    let calls = 0;
    const random = (): number => {
      const index = calls++;
      if (index === 0) return 0.5;
      return values[index - 1] ?? 0.1;
    };
    const room = new GameRoom(store, () => clock, random);
    return { store, room, advance: (seconds: number) => (clock += seconds) };
  }

  function placeAtCasino(room: GameRoom, player: ServerPlayer): void {
    const casino = room.city.pois.find((poi) => poi.kind === 'casino')!;
    player.move.x = casino.x;
    player.move.z = casino.z;
  }

  it('exposes chips in welcome and snapshot, and moves the wallet through buy/slots/cashout', () => {
    const h = casinoHarness([0.1, 0.1, 0.1]);
    const messages: ServerMessage[] = [];
    const player = h.room.addPlayer(fakeConnection(messages), CASINO_TOKEN, 'Gambler');
    player.money = 1000;
    placeAtCasino(h.room, player);

    expect(h.room.welcomeFor(player).profile.chips).toBe(0);
    expect(h.room.snapshotFor(player).self.chips).toBe(0);

    h.room.handleCasino(player, { t: 'casino', action: 'buy', amount: 500 });
    expect(player.money).toBe(500);
    expect(player.chips).toBe(500);
    expect(h.store.load(CASINO_TOKEN, 'Gambler').chips).toBe(500);
    expect(h.room.snapshotFor(player).self.chips).toBe(500);

    h.advance(1);
    h.room.handleCasino(player, { t: 'casino', action: 'slots', stake: 100 });
    expect(player.chips).toBe(900);
    expect(h.store.load(CASINO_TOKEN, 'Gambler').chips).toBe(900);
    const result = h.room.events.find((event) => event.k === 'casino_result');
    expect(result).toBeDefined();
    if (result && result.k === 'casino_result') {
      expect(result.id).toBe(player.id);
      expect(result.game).toBe('slots');
      expect(result.stake).toBe(100);
      expect(result.payout).toBe(500);
      expect(result.reels).toEqual([0, 0, 0]);
    }

    h.advance(1);
    h.room.handleCasino(player, { t: 'casino', action: 'cashout', amount: 500 });
    expect(player.chips).toBe(400);
    expect(player.money).toBe(1000);
    expect(h.store.load(CASINO_TOKEN, 'Gambler').chips).toBe(400);
    h.store.close();
  });

  it('keeps chips across a reconnect and gives a fresh session the same wallet', () => {
    const h = casinoHarness([]);
    const first = h.room.addPlayer(fakeConnection([]), CASINO_TOKEN, 'Rejoiner');
    first.money = 800;
    placeAtCasino(h.room, first);
    h.room.handleCasino(first, { t: 'casino', action: 'buy', amount: 500 });
    expect(first.chips).toBe(500);

    h.room.removePlayer(first.id);
    const messages: ServerMessage[] = [];
    const reborn = h.room.addPlayer(fakeConnection(messages), CASINO_TOKEN, 'Rejoiner');
    expect(reborn.chips).toBe(500);
    expect(reborn.money).toBe(300);
    const welcome = messages.find((message) => message.t === 'welcome');
    expect(welcome && welcome.t === 'welcome' ? welcome.profile.chips : undefined).toBe(500);
    h.store.close();
  });

  it('rejects casino actions away from the POI, inside a vehicle or while dead', () => {
    const h = casinoHarness([]);
    const player = h.room.addPlayer(fakeConnection([]), CASINO_TOKEN, 'Outlaw');
    player.money = 2000;

    player.move.x = 0;
    player.move.z = 0;
    h.room.handleCasino(player, { t: 'casino', action: 'buy', amount: 100 });
    expect(player.chips).toBe(0);
    expect(player.money).toBe(2000);

    placeAtCasino(h.room, player);
    player.vehicleId = 999;
    h.room.handleCasino(player, { t: 'casino', action: 'buy', amount: 100 });
    expect(player.chips).toBe(0);

    player.vehicleId = null;
    player.dead = true;
    h.room.handleCasino(player, { t: 'casino', action: 'buy', amount: 100 });
    expect(player.chips).toBe(0);
    h.store.close();
  });

  it('enforces the 0.9 s cooldown between consecutive actions', () => {
    const h = casinoHarness([]);
    const player = h.room.addPlayer(fakeConnection([]), CASINO_TOKEN, 'Spammer');
    player.money = 2000;
    placeAtCasino(h.room, player);

    h.room.handleCasino(player, { t: 'casino', action: 'buy', amount: 100 });
    h.room.handleCasino(player, { t: 'casino', action: 'buy', amount: 100 });
    expect(player.chips).toBe(100);
    expect(player.money).toBe(1900);

    h.advance(CASINO.rollCooldownSec + 0.1);
    h.room.handleCasino(player, { t: 'casino', action: 'buy', amount: 100 });
    expect(player.chips).toBe(200);
    expect(player.money).toBe(1800);
    h.store.close();
  });

  it('broadcasts a jackpot to the city only for a large slot payout', () => {
    const h = casinoHarness([0.99, 0.99, 0.99]);
    const player = h.room.addPlayer(fakeConnection([]), CASINO_TOKEN, 'Lucky');
    placeAtCasino(h.room, player);
    player.chips = 250;

    h.room.handleCasino(player, { t: 'casino', action: 'slots', stake: 250 });
    expect(player.chips).toBe(3750);
    expect(
      h.room.events.some(
        (event) => event.k === 'event_msg' && event.text.includes('jackpot'),
      ),
    ).toBe(true);
    h.store.close();
  });
});

describe('profile persistence', () => {
  it('stores money and position across store instances', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'gta-vn-'));
    const file = path.join(dir, 'players.db');
    try {
      const store = new ProfileStore(file);
      const profile = store.load(TOKEN_A, 'Lưu Trữ');
      profile.money = 1234;
      profile.x = 12.5;
      profile.z = -8.25;
      profile.yaw = 1.2;
      store.save(profile);
      store.close();

      const reopened = new ProfileStore(file);
      const loaded = reopened.load(TOKEN_A, 'Khác');
      expect(loaded.money).toBe(1234);
      expect(loaded.x).toBeCloseTo(12.5);
      expect(loaded.z).toBeCloseTo(-8.25);
      expect(loaded.skin).toBe(profile.skin);
      reopened.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('creates a starting profile once', () => {
    const store = new ProfileStore(':memory:');
    const profile = store.load(TOKEN_B, 'Mới');
    expect(profile.money).toBe(PLAYER.startMoney);
    const second = store.load(TOKEN_B, 'Mới');
    expect(second).toEqual(profile);
    store.close();
  });
});
