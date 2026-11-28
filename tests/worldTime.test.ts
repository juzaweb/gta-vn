import { describe, expect, it } from 'vitest';
import { TIME_CYCLE } from '../shared/config';
import {
  advanceWorldTime,
  daylightFactor,
  formatWorldTime,
  isNight,
  nightFactor,
  normalizeWorldTime,
  pickWeather,
  weatherDuration,
  weatherIcon,
  weatherLabel,
} from '../shared/worldTime';
import { ProfileStore } from '../server/persistence';
import { GameRoom } from '../server/room';
import type { PlayerConnection } from '../server/room';
import type { ServerMessage, WelcomeMessage } from '../shared/protocol';

function fakeConnection(messages: ServerMessage[] = []): PlayerConnection {
  return {
    send: (data: string) => {
      messages.push(JSON.parse(data) as ServerMessage);
    },
    close: () => undefined,
  };
}

describe('world clock helpers', () => {
  it('wraps world time into [0, 1)', () => {
    expect(normalizeWorldTime(0.25)).toBeCloseTo(0.25);
    expect(normalizeWorldTime(1.25)).toBeCloseTo(0.25);
    expect(normalizeWorldTime(-0.01)).toBeCloseTo(0.99);
    expect(normalizeWorldTime(Number.NaN)).toBe(0);
  });

  it('advances one full day in dayLengthSec and wraps at midnight', () => {
    expect(advanceWorldTime(0.9, 0)).toBeCloseTo(0.9);
    expect(advanceWorldTime(0.9, TIME_CYCLE.dayLengthSec * 0.2)).toBeCloseTo(0.1);
    expect(advanceWorldTime(0.5, TIME_CYCLE.dayLengthSec)).toBeCloseTo(0.5);
    expect(advanceWorldTime(0.5, -3)).toBeCloseTo(0.5);
  });

  it('formats a 24h HH:MM clock', () => {
    expect(formatWorldTime(0)).toBe('00:00');
    expect(formatWorldTime(0.5)).toBe('12:00');
    expect(formatWorldTime(0.25)).toBe('06:00');
    expect(formatWorldTime(21.75 / 24)).toBe('21:45');
    expect(formatWorldTime(1)).toBe('00:00');
  });

  it('computes night, daylight and night factors consistently', () => {
    expect(isNight(0)).toBe(true);
    expect(isNight(0.5)).toBe(false);
    expect(isNight(21 / 24)).toBe(true);
    expect(nightFactor(0.5)).toBeCloseTo(0);
    expect(nightFactor(0)).toBeCloseTo(1);
    expect(daylightFactor(0.5) + nightFactor(0.5)).toBeCloseTo(1);
  });

  it('picks a different weather kind with weights and clamps durations', () => {
    expect(weatherDuration(() => 0)).toBe(TIME_CYCLE.weatherMinSec);
    expect(weatherDuration(() => 1)).toBe(TIME_CYCLE.weatherMaxSec);
    expect(weatherDuration(() => 0.5)).toBeCloseTo(
      (TIME_CYCLE.weatherMinSec + TIME_CYCLE.weatherMaxSec) / 2,
    );
    expect(pickWeather('clear', () => 0)).toBe('rain');
    expect(pickWeather('clear', () => 0.999)).toBe('fog');
    expect(pickWeather('rain', () => 0)).toBe('clear');
    expect(pickWeather('fog', () => 0.999)).toBe('rain');
  });

  it('labels and icons every weather kind', () => {
    expect(weatherLabel('clear')).toBe('Trời quang');
    expect(weatherLabel('rain')).toBe('Mưa');
    expect(weatherLabel('fog')).toBe('Sương mù');
    expect(weatherIcon('rain')).not.toBe(weatherIcon('clear'));
  });
});

describe('server world clock sync', () => {
  it('sends the clock and weather in the welcome message', () => {
    const store = new ProfileStore(':memory:');
    const messages: ServerMessage[] = [];
    const room = new GameRoom(store, () => 1000, () => 0.5);
    room.addPlayer(fakeConnection(messages), 'tokentest_1111', 'Clock');

    const welcome = messages.find((m): m is WelcomeMessage => m.t === 'welcome');
    expect(welcome).toBeTruthy();
    expect(welcome!.worldTime).toBeCloseTo(TIME_CYCLE.startTime);
    expect(welcome!.weather).toBe(TIME_CYCLE.startWeather);
    store.close();
  });

  it('advances the clock and rerolls weather after 3–5 minutes', () => {
    const store = new ProfileStore(':memory:');
    let clock = 5000;
    const room = new GameRoom(store, () => clock, () => 0.5);
    const player = room.addPlayer(fakeConnection(), 'tokentest_2222', 'Clock');

    for (let i = 0; i < 4; i++) {
      clock += 0.25;
      room.tick();
    }
    expect(room.worldTime).toBeGreaterThan(TIME_CYCLE.startTime);
    expect(room.weather).toBe('clear');

    const duration = weatherDuration(() => 0.5);
    for (let i = 0; i < Math.ceil(duration / 0.25) + 2; i++) {
      clock += 0.25;
      room.tick();
    }
    expect(room.weather).not.toBe('clear');
    const snap = room.snapshotFor(player);
    expect(snap.wx).toBe(room.weather);
    expect(snap.wt).toBeGreaterThanOrEqual(0);
    expect(snap.wt).toBeLessThan(1);
    store.close();
  });

  it('syncs driver headlight flags and auto-lights NPC cars at night', () => {
    const store = new ProfileStore(':memory:');
    const room = new GameRoom(store, () => 10_000, () => 0.5);
    const player = room.addPlayer(fakeConnection(), 'tokentest_3333', 'Driver');
    const vehicle = [...room.vehicles.values()][0];
    vehicle.driverId = player.id;
    player.vehicleId = vehicle.id;
    player.move.x = vehicle.car.x;
    player.move.z = vehicle.car.z;

    room.handleInput(player, {
      seq: 1,
      dt: 1 / 30,
      forward: 0,
      strafe: 0,
      yaw: 0,
      pitch: 0,
      jump: false,
      sprint: false,
      throttle: 0,
      steer: 0,
      handbrake: true,
      weapon: 0,
      lights: true,
    });

    let row = room.snapshotFor(player).v.find((v) => v[0] === vehicle.id);
    expect(row?.[10]).toBe(1);

    room.handleInput(player, {
      seq: 2,
      dt: 1 / 30,
      forward: 0,
      strafe: 0,
      yaw: 0,
      pitch: 0,
      jump: false,
      sprint: false,
      throttle: 0,
      steer: 0,
      handbrake: true,
      weapon: 0,
      lights: false,
    });
    row = room.snapshotFor(player).v.find((v) => v[0] === vehicle.id);
    expect(row?.[10]).toBe(0);

    const npcCar = [...room.vehicles.values()].find((v) => v.id !== vehicle.id)!;
    npcCar.driverId = -1;
    room.worldTime = 0.9;
    player.move.x = npcCar.car.x;
    player.move.z = npcCar.car.z;
    row = room.snapshotFor(player).v.find((v) => v[0] === npcCar.id);
    expect(row?.[10]).toBe(1);
    store.close();
  });
});
