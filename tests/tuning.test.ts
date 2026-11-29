import { describe, expect, it } from 'vitest';
import {
  ENGINE_MULTIPLIERS,
  MAX_ENGINE_LEVEL,
  NEON_COLORS,
  NITRO,
  TUNING_COSTS,
  VEHICLES,
  tuningFlags,
} from '../shared/config';
import {
  createCarState,
  createVehicleTuning,
  engineMultiplier,
  stepVehicle,
  tickNitro,
  tuningMultipliers,
} from '../shared/sim/vehicle';
import { flatWorld } from './support/world';

const DT = 1 / 30;
const FLAT = flatWorld();

function drive(
  type: 'sedan' | 'sport' | 'truck' | 'police',
  tuning: { engineLevel: number; nitroActive: boolean },
  steps: number,
) {
  const car = createCarState(0, 0, 0);
  for (let i = 0; i < steps; i++) {
    stepVehicle(car, { throttle: 1, steer: 0, handbrake: false, dt: DT }, type, FLAT, tuning);
  }
  return car;
}

describe('vehicle tuning multipliers', () => {
  it('maps engine levels onto the configured multipliers and clamps bad values', () => {
    expect(engineMultiplier(0)).toBe(1);
    expect(engineMultiplier(1)).toBe(1.1);
    expect(engineMultiplier(2)).toBe(1.2);
    expect(engineMultiplier(3)).toBe(1.3);
    expect(engineMultiplier(-5)).toBe(1);
    expect(engineMultiplier(MAX_ENGINE_LEVEL + 4)).toBe(ENGINE_MULTIPLIERS[MAX_ENGINE_LEVEL]);
    expect(engineMultiplier(1.6)).toBe(1.2);
  });

  it('stacks the nitro bonus on top of the engine level', () => {
    expect(tuningMultipliers()).toEqual({ accel: 1, maxSpeed: 1 });
    expect(tuningMultipliers({ engineLevel: 3, nitroActive: false })).toEqual({
      accel: 1.3,
      maxSpeed: 1.3,
    });
    const boosted = tuningMultipliers({ engineLevel: 3, nitroActive: true });
    expect(boosted.maxSpeed).toBeCloseTo(1.3 * NITRO.speedMultiplier, 6);
    expect(boosted.accel).toBeCloseTo(1.3 * NITRO.accelMultiplier, 6);
  });
});

describe('stepVehicle with tuning', () => {
  it('reaches a higher top speed with a maxed engine than stock', () => {
    const stock = drive('sport', { engineLevel: 0, nitroActive: false }, 400);
    const tuned = drive('sport', { engineLevel: 3, nitroActive: false }, 400);
    expect(tuned.speed).toBeGreaterThan(stock.speed);
    expect(tuned.speed).toBeLessThanOrEqual(VEHICLES.sport.maxSpeed * 1.3 + 0.01);
  });
  it('boosts acceleration from the same speed', () => {
    const plain = drive('sedan', { engineLevel: 0, nitroActive: false }, 20);
    const boosted = drive('sedan', { engineLevel: 0, nitroActive: true }, 20);
    expect(boosted.speed).toBeGreaterThan(plain.speed);
  });

  it('adds no throttle acceleration above the boosted speed ceiling', () => {
    const ceiling = VEHICLES.sedan.maxSpeed * NITRO.speedMultiplier;
    const car = createCarState(0, 0, 0);
    car.speed = ceiling + 8;
    stepVehicle(car, { throttle: 1, steer: 0, handbrake: false, dt: DT }, 'sedan', FLAT, {
      engineLevel: 0,
      nitroActive: true,
    });
    expect(car.speed).toBeLessThan(ceiling + 8);
  });

  it('keeps momentum instead of snapping back when nitro cuts out', () => {
    const car = createCarState(0, 0, 0);
    car.speed = VEHICLES.sedan.maxSpeed * NITRO.speedMultiplier;
    stepVehicle(car, { throttle: 1, steer: 0, handbrake: false, dt: DT }, 'sedan', FLAT, {
      engineLevel: 0,
      nitroActive: false,
    });
    expect(car.speed).toBeGreaterThan(VEHICLES.sedan.maxSpeed);
  });

  it('still collides with walls at boosted speed', () => {
    const car = createCarState(0, 0, 0);
    const wall = {
      minX: -60,
      maxX: 60,
      minY: 0,
      maxY: 10,
      minZ: -140,
      maxZ: -136,
    };
    let collided = false;
    const world = flatWorld([wall]);
    for (let i = 0; i < 900; i++) {
      collided =
        stepVehicle(
          car,
          { throttle: 1, steer: 0, handbrake: false, dt: DT },
          'sport',
          world,
          { engineLevel: 3, nitroActive: true },
        ) || collided;
    }
    expect(collided).toBe(true);
    expect(car.z).toBeGreaterThan(wall.minZ);
  });
});

describe('nitro gauge', () => {
  it('drains while boosting and regenerates while idle', () => {
    const drained = tickNitro(100, { dt: 1, boosting: true, handbrake: false });
    expect(drained).toBeCloseTo(100 - NITRO.drainPerSec, 6);

    const regen = tickNitro(10, { dt: 1, boosting: false, handbrake: false });
    expect(regen).toBeCloseTo(10 + NITRO.regenPerSec, 6);
  });

  it('never leaves the 0..100 range', () => {
    expect(tickNitro(5, { dt: 10, boosting: true, handbrake: false })).toBe(0);
    expect(tickNitro(99, { dt: 10, boosting: false, handbrake: false })).toBe(100);
    expect(tickNitro(50, { dt: 0, boosting: true, handbrake: false })).toBe(50);
  });

  it('refills faster while drifting', () => {
    const drift = tickNitro(20, { dt: 1, boosting: false, handbrake: true });
    const idle = tickNitro(20, { dt: 1, boosting: false, handbrake: false });
    expect(drift).toBeGreaterThan(idle);
    expect(drift - idle).toBeCloseTo(NITRO.driftRegenPerSec - NITRO.regenPerSec, 6);
  });
});

describe('vehicle tuning state', () => {
  it('gives sports cars a charged nitro bottle and other cars a bare shell', () => {
    const sport = createVehicleTuning('sport');
    expect(sport.hasNitro).toBe(true);
    expect(sport.nitro).toBe(NITRO.sportStartCharge);

    const sedan = createVehicleTuning('sedan');
    expect(sedan.hasNitro).toBe(false);
    expect(sedan.nitro).toBe(0);
    expect(sedan.engineLevel).toBe(0);
    expect(sedan.neonColor).toBe(0);
    expect(sedan.hasArmor).toBe(false);
  });

  it('packs engine level and upgrades into the snapshot bitmask', () => {
    expect(tuningFlags(0, false, false)).toBe(0);
    expect(tuningFlags(3, false, false)).toBe(3);
    expect(tuningFlags(0, true, false)).toBe(4);
    expect(tuningFlags(0, false, true)).toBe(8);
    expect(tuningFlags(2, true, true)).toBe(2 | 4 | 8);
  });

  it('prices every LS Customs upgrade', () => {
    expect(TUNING_COSTS.engine1).toBe(150);
    expect(TUNING_COSTS.engine2).toBe(300);
    expect(TUNING_COSTS.engine3).toBe(500);
    expect(TUNING_COSTS.nitro).toBe(250);
    expect(TUNING_COSTS.neon).toBe(120);
    expect(TUNING_COSTS.armor).toBe(200);
    expect(NEON_COLORS.length).toBe(6);
  });
});
