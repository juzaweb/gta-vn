import { describe, expect, it } from 'vitest';
import { VEHICLE_RAMP, VEHICLE_SLOPE } from '../shared/config';
import { makeAabb } from '../shared/math';
import { createCarState, stepVehicle } from '../shared/sim/vehicle';
import { addStaircase, surfaceHeight } from '../shared/sim/world';
import { visualNeedsSnap } from '../src/net/prediction';
import { crestWorld, deckWorld, flatWorld, tiltedWorld } from './support/world';

const DT = 1 / 20;

function drive(
  car: ReturnType<typeof createCarState>,
  world: ReturnType<typeof flatWorld>,
  steps: number,
  throttle = 1,
  steer = 0,
) {
  let collided = false;
  for (let i = 0; i < steps; i++) {
    collided =
      stepVehicle(car, { throttle, steer, handbrake: false, dt: DT }, 'sedan', world) || collided;
  }
  return collided;
}

describe('vehicle terrain — grade gate', () => {
  it('climbs a 20° grade under throttle', () => {
    const world = tiltedWorld(20);
    const start = world.ground(0, 40);
    const car = createCarState(0, 40, 0, start);
    drive(car, world, 120);
    expect(car.y - start).toBeGreaterThan(10);
    expect(car.z).toBeLessThan(20);
    expect(world.ground(car.x, car.z)).toBeCloseTo(car.y, 2);
  });

  it('stalls on a 35° grade above the wheel limit', () => {
    expect(VEHICLE_SLOPE.limitDeg).toBe(30);
    const world = tiltedWorld(35);
    const car = createCarState(0, 40, 0, world.ground(0, 40));
    drive(car, world, 200);
    // It may creep while the grade force and throttle fight, but it never drives away.
    expect(car.z).toBeGreaterThan(30);
    expect(car.y).toBeLessThan(10);
  });

  it('sticks to a 20° downhill instead of bouncing off it', () => {
    const grade = Math.tan((20 * Math.PI) / 180);
    const downhill = flatWorld([], (_x, z) => z * grade, () => true, () => ({
      dx: 0,
      dz: grade,
      deg: 20,
    }));
    const car = createCarState(0, 0, 0, downhill.ground(0, 0));
    car.speed = 8;
    let airborne = 0;
    for (let i = 0; i < 200; i++) {
      stepVehicle(car, { throttle: 0, steer: 0, handbrake: false, dt: DT }, 'sedan', downhill);
      if (car.airborne) airborne++;
      expect(car.y).toBeCloseTo(downhill.ground(car.x, car.z), 2);
    }
    expect(airborne).toBe(0);
    // Rolling drag roughly cancels the grade push at this angle; the point is
    // that the car keeps its momentum instead of stalling on the face.
    expect(car.speed).toBeGreaterThan(5);
    expect(car.z).toBeLessThan(-20);
  });

  it('holds a parked car still on a 20° grade', () => {
    const world = tiltedWorld(20);
    const car = createCarState(0, 0, 0, world.ground(0, 0));
    for (let i = 0; i < 300; i++) {
      stepVehicle(car, { throttle: 0, steer: 0, handbrake: false, dt: DT }, 'sedan', world);
    }
    expect(Math.abs(car.speed)).toBeLessThan(0.01);
    expect(Math.abs(car.z)).toBeLessThan(0.01);
  });
});

describe('vehicle terrain — pitch and roll', () => {
  it('pitches the nose up on an uphill and down on a downhill', () => {
    const uphill = tiltedWorld(20);
    const car = createCarState(0, 20, 0, uphill.ground(0, 20));
    drive(car, uphill, 40);
    expect(car.pitch).toBeGreaterThan(0.2);

    const downhill = flatWorld([], (_x, z) => z * Math.tan(0.35), () => true, () => ({
      dx: 0,
      dz: Math.tan(0.35),
      deg: 20,
    }));
    const down = createCarState(0, 20, 0, downhill.ground(0, 20));
    drive(down, downhill, 40);
    expect(down.pitch).toBeLessThan(-0.2);
  });

  it('banks into a cross-slope and keeps the sign after turning around', () => {
    const bank = Math.tan(0.2);
    const world = flatWorld([], (x) => -x * bank, () => true, () => ({
      dx: -bank,
      dz: 0,
      deg: 11.4,
    }));
    const car = createCarState(0, 0, 0, world.ground(0, 0));
    for (let i = 0; i < 30; i++) {
      stepVehicle(car, { throttle: 0, steer: 0, handbrake: false, dt: DT }, 'sedan', world);
    }
    expect(car.roll).toBeLessThan(-0.1);

    const flipped = createCarState(0, 0, Math.PI, world.ground(0, 0));
    for (let i = 0; i < 30; i++) {
      stepVehicle(flipped, { throttle: 0, steer: 0, handbrake: false, dt: DT }, 'sedan', world);
    }
    expect(flipped.roll).toBeGreaterThan(0.1);
  });
});

describe('vehicle terrain — crests and decks', () => {
  it('leaves the ground over a crest and lands again', () => {
    const crestHeight = 5;
    const world = crestWorld(20, crestHeight);
    const car = createCarState(0, 30, 0, world.ground(0, 30));
    car.speed = 18;
    let airborneTicks = 0;
    let launchVy = 0;
    let peak = car.y;
    let landedAfterFlight = false;
    for (let i = 0; i < 160; i++) {
      const wasAirborne = car.airborne;
      stepVehicle(car, { throttle: 1, steer: 0, handbrake: false, dt: DT }, 'sedan', world);
      if (car.airborne && !wasAirborne && launchVy === 0) launchVy = car.vy;
      if (car.airborne) airborneTicks++;
      else if (airborneTicks > 0) landedAfterFlight = true;
      peak = Math.max(peak, car.y);
    }
    // It carries the climb speed off the lip instead of gluing to the drop.
    expect(launchVy).toBeGreaterThan(0.5);
    expect(airborneTicks).toBeGreaterThan(0);
    expect(landedAfterFlight).toBe(true);
    expect(peak).toBeGreaterThan(crestHeight + 0.1);
    expect(car.y).toBeCloseTo(world.ground(car.x, car.z), 2);
  });

  it('never treats a deck 7 m overhead as a wall or as ground', () => {
    const world = deckWorld(7);
    const car = createCarState(0, 30, 0, world.ground(0, 30));
    const collided = drive(car, world, 120);
    expect(collided).toBe(false);
    expect(car.z).toBeLessThan(-10);
    expect(car.y).toBe(0);
    // The deck roof only becomes ground for a body already standing at its lip.
    expect(surfaceHeight(world, car.x, car.z, 8.0, 1.5)).toBeCloseTo(8.2, 5);
    expect(surfaceHeight(world, car.x, car.z, 6.8, 1.5)).toBe(0);
  });

  it('drives up a ramp of 0.28 m steps as continuous ground', () => {
    const steps = [];
    for (let i = 0; i < 10; i++) {
      steps.push(makeAabb(0, 10 - i * 1.0, 6, 1.0, (i + 1) * VEHICLE_RAMP.stepHeight));
    }
    const world = flatWorld(steps);
    const car = createCarState(0, 20, 0, 0);
    drive(car, world, 60);
    expect(car.y).toBeGreaterThan(2);
    expect(car.y).toBeLessThanOrEqual(10 * VEHICLE_RAMP.stepHeight + 0.01);
  });
});

describe('addStaircase', () => {
  it('builds risers within the wheel ramp step for a 3 m climb', () => {
    const colliders: ReturnType<typeof makeAabb>[] = [];
    const steps = addStaircase(colliders, 0, 0, 0, 0, 3);
    expect(steps.length).toBeGreaterThan(0);
    expect(steps.length).toBe(colliders.length);
    let previousTop = 0;
    for (const box of steps) {
      expect(box.maxY - previousTop).toBeLessThanOrEqual(VEHICLE_RAMP.stepHeight + 1e-6);
      previousTop = box.maxY;
    }
    expect(previousTop).toBeCloseTo(3, 5);
  });

  it('walks up from the low end and down from the high end', () => {
    const up: ReturnType<typeof makeAabb>[] = [];
    addStaircase(up, 0, 0, 0, 0, 2);
    expect(up[0].minY).toBe(0);
    expect(up[0].maxY).toBeLessThanOrEqual(VEHICLE_RAMP.stepHeight + 1e-6);
    expect(up[up.length - 1].maxY).toBeCloseTo(2, 5);

    const down: ReturnType<typeof makeAabb>[] = [];
    addStaircase(down, 0, 0, 0, 2, 0);
    expect(down[0].minY).toBe(0);
    expect(down[0].maxY).toBeLessThan(2);
    let previousTop = down[0].maxY;
    for (const box of down.slice(1)) {
      expect(previousTop - box.maxY).toBeLessThanOrEqual(VEHICLE_RAMP.stepHeight + 1e-6);
      expect(box.maxY).toBeLessThan(previousTop);
      previousTop = box.maxY;
    }
    // The last tread sits within one riser of the ground it descends to.
    expect(previousTop).toBeLessThanOrEqual(VEHICLE_RAMP.stepHeight + 1e-6);
  });

  it('produces nothing for a flat run', () => {
    const colliders: ReturnType<typeof makeAabb>[] = [];
    expect(addStaircase(colliders, 0, 0, 0, 4, 4)).toHaveLength(0);
  });
});

describe('vehicle terrain — reconciliation thresholds', () => {
  it('does not snap for a vertical wobble small enough to be terrain', () => {
    expect(visualNeedsSnap(0, 0.8, 0)).toBe(false);
    expect(visualNeedsSnap(1, 3.9, 1)).toBe(false);
  });

  it('snaps when the car is genuinely out of place', () => {
    expect(visualNeedsSnap(5, 0, 0)).toBe(true);
    expect(visualNeedsSnap(0, 4.1, 0)).toBe(true);
    expect(visualNeedsSnap(0, -4.5, 0)).toBe(true);
  });

  it('stays put while driving a slope tick after tick', () => {
    const world = tiltedWorld(20);
    const car = createCarState(0, 40, 0, world.ground(0, 40));
    let snaps = 0;
    for (let i = 0; i < 200; i++) {
      stepVehicle(car, { throttle: 1, steer: 0, handbrake: false, dt: DT }, 'sedan', world);
      const expectedY = world.ground(car.x, car.z);
      if (visualNeedsSnap(0, car.y - expectedY, 0)) snaps++;
    }
    expect(snaps).toBe(0);
  });
});
