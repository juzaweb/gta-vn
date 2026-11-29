import { ENGINE_MULTIPLIERS, MAX_ENGINE_LEVEL, NITRO, VEHICLES, VEHICLE_RAMP, VEHICLE_SLOPE } from '../config';
import type { VehicleType } from '../config';
import {
  clamp,
  damp,
  forwardX,
  forwardZ,
  resolveCircleV,
  rightX,
  rightZ,
  wrapAngle,
} from '../math';
import { surfaceHeight } from './world';
import type { StepWorld, TerrainSlope } from './world';

export interface CarState {
  x: number;
  z: number;
  /** Wheel contact height: terrain, a bridge deck or a tunnel floor. */
  y: number;
  yaw: number;
  speed: number;
  steer: number;
  /** Vertical speed while airborne off a crest. */
  vy: number;
  /** Nose attitude along the heading, radians. Positive climbs. */
  pitch: number;
  /** Bank from the cross-slope, radians. Positive raises the right side. */
  roll: number;
  /** True while the wheels are off the ground. */
  airborne: boolean;
}

export interface CarInput {
  throttle: number;
  steer: number;
  handbrake: boolean;
  dt: number;
}

/** LS Customs upgrades that change how the car drives. */
export interface VehicleTuning {
  engineLevel: number;
  nitroActive: boolean;
}

/** Everything LS Customs stores on a car, shared by the server and the client HUD. */
export interface VehicleTuningState {
  engineLevel: number;
  hasNitro: boolean;
  /** Nitro gauge, `0..100`. */
  nitro: number;
  /** `0` = off, `1..6` = `NEON_COLORS` index. */
  neonColor: number;
  hasArmor: boolean;
}

export function createVehicleTuning(type: VehicleType): VehicleTuningState {
  const nitro = type === 'sport' ? NITRO.sportStartCharge : 0;
  return {
    engineLevel: 0,
    hasNitro: nitro > 0,
    nitro,
    neonColor: 0,
    hasArmor: false,
  };
}

export interface TuningMultipliers {
  accel: number;
  maxSpeed: number;
}

export function createCarState(x: number, z: number, yaw: number, y = 0): CarState {
  return { x, z, y, yaw, speed: 0, steer: 0, vy: 0, pitch: 0, roll: 0, airborne: false };
}

export function engineMultiplier(level: number): number {
  const index = clamp(Math.round(level), 0, MAX_ENGINE_LEVEL);
  return ENGINE_MULTIPLIERS[index];
}

export function tuningMultipliers(tuning?: VehicleTuning): TuningMultipliers {
  const engine = engineMultiplier(tuning?.engineLevel ?? 0);
  const nitro = tuning?.nitroActive === true;
  return {
    accel: engine * (nitro ? NITRO.accelMultiplier : 1),
    maxSpeed: engine * (nitro ? NITRO.speedMultiplier : 1),
  };
}

export interface NitroInput {
  dt: number;
  /** Boost is only spent while the driver holds it and keeps the throttle down. */
  boosting: boolean;
  handbrake: boolean;
}

export function tickNitro(charge: number, input: NitroInput): number {
  const dt = Math.max(0, input.dt);
  if (input.boosting) return clamp(charge - NITRO.drainPerSec * dt, 0, 100);
  const regen = input.handbrake ? NITRO.driftRegenPerSec : NITRO.regenPerSec;
  return clamp(charge + regen * dt, 0, 100);
}

/** A single step never simulates more than this, so a laggy input cannot skip a crest. */
const MAX_STEP_DT = 0.05;
/** Largest downhill drop the wheels can stick to in one step before going airborne. */
const MAX_SNAP_DOWN = 1.5;
/** How far the wheels may sit above the sampled surface and still count as on it. */
const SNAP_TOLERANCE = 0.15;
/** Minimum implied climb speed that launches the car off a crest, m/s. */
const LAUNCH_MIN_VY = 0.5;
/** Below this speed without throttle the car is parked and never creeps downhill. */
const PARK_SPEED = 0.3;

/** Terrain gradient at a point; flat test worlds fall back to a finite difference. */
function gradeAt(world: StepWorld, x: number, z: number): TerrainSlope {
  if (world.slope) return world.slope(x, z);
  const d = 0.5;
  const dx = (world.ground(x + d, z) - world.ground(x - d, z)) / (2 * d);
  const dz = (world.ground(x, z + d) - world.ground(x, z - d)) / (2 * d);
  return { dx, dz, deg: (Math.atan(Math.hypot(dx, dz)) * 180) / Math.PI };
}

/**
 * Gradient of the surface the wheels stand on. On a ramp or a deck the raw
 * heightfield is irrelevant — a bridge crosses a 35° canyon wall, so the
 * terrain grade would stall the car on a ramp that is only 18° — and the slope
 * gate must judge the ramp instead. The sampled radius stays small so one tread
 * of a staircase ramp is enough to read its own step.
 */
function surfaceGradeAt(
  world: StepWorld,
  x: number,
  z: number,
  feetY: number,
): TerrainSlope {
  const d = 0.5;
  const r = 0.8;
  const sample = (px: number, pz: number): number => surfaceHeight(world, px, pz, feetY, r);
  const dx = (sample(x + d, z) - sample(x - d, z)) / (2 * d);
  const dz = (sample(x, z + d) - sample(x, z - d)) / (2 * d);
  return { dx, dz, deg: (Math.atan(Math.hypot(dx, dz)) * 180) / Math.PI };
}

/**
 * Drive one tick of a wheeled vehicle on the asteroid terrain.
 *
 * The car follows the surface instead of the `y = 0` plane: it stalls on grades
 * above `VEHICLE_SLOPE.limitDeg`, loses speed climbing under gravity, rolls
 * over ramp steps no taller than `VEHICLE_RAMP.stepHeight`, launches off a
 * crest with the vertical speed it built up, and banks into cross-slopes.
 */
export function stepVehicle(
  state: CarState,
  input: CarInput,
  type: VehicleType,
  world: StepWorld,
  tuning?: VehicleTuning,
): boolean {
  const spec = VEHICLES[type];
  const multipliers = tuningMultipliers(tuning);
  const maxSpeed = spec.maxSpeed * multipliers.maxSpeed;
  const accel = spec.accel * multipliers.accel;
  const dt = Math.min(Math.max(input.dt, 0), MAX_STEP_DT);
  const speed = state.speed;
  const absSpeed = Math.abs(speed);

  const speedFactor = clamp(1 - absSpeed / (maxSpeed * 1.35), 0.28, 1);
  const steerTarget = clamp(input.steer, -1, 1) * spec.steerRate * speedFactor;
  state.steer = damp(state.steer, steerTarget, 14, dt);

  const direction = speed >= -0.2 ? 1 : -1;
  const steeringGrip = Math.min(1, absSpeed / 2.5);
  state.yaw = wrapAngle(state.yaw + state.steer * dt * direction * steeringGrip);

  if (input.throttle > 0) {
    if (speed < 0) {
      state.speed += spec.brake * input.throttle * dt;
    } else {
      state.speed += accel * input.throttle * dt * clamp(1 - absSpeed / maxSpeed, 0, 1);
    }
  } else if (input.throttle < 0) {
    if (speed > 0.2) {
      state.speed += spec.brake * input.throttle * dt;
    } else {
      state.speed += spec.accel * 0.55 * input.throttle * dt;
    }
  }

  const drag = spec.drag * (input.handbrake ? 4 : 1);
  state.speed -= state.speed * drag * dt;
  if (Math.abs(state.speed) < 0.12 && input.throttle === 0) state.speed = 0;
  // Keep momentum gained while the bottle was open instead of snapping back to the stock cap.
  state.speed = clamp(state.speed, -spec.reverseMax, Math.max(maxSpeed, speed));

  const fx = forwardX(state.yaw);
  const fz = forwardZ(state.yaw);
  const rx = rightX(state.yaw);
  const rz = rightZ(state.yaw);
  const grade = !state.airborne && state.y > world.ground(state.x, state.z) + 0.05
    ? surfaceGradeAt(world, state.x, state.z, state.y)
    : gradeAt(world, state.x, state.z);
  const slopeAlong = grade.dx * fx + grade.dz * fz;
  const slopeCross = grade.dx * rx + grade.dz * rz;
  const pitchTarget = Math.atan(slopeAlong);
  const rollTarget = Math.atan(slopeCross);
  /**
   * Vertical speed the surface imparts to the wheels this tick: moving
   * `speed * dt` along a grade changes height by `speed * slopeAlong * dt`.
   */
  const surfaceVy = state.speed * slopeAlong;
  /** What the wheels carried in from the previous tick; a crest hands it on. */
  const carriedVy = state.vy;

  if (!state.airborne) {
    // A grade steeper than the wheels allow stalls the climb, but the car is
    // not glued: on such a face gravity always wins and it slides downhill.
    const overLimit = grade.deg > VEHICLE_SLOPE.limitDeg;
    const uphill = state.speed * slopeAlong > 0;
    if (overLimit && uphill) state.speed = 0;

    // Gravity along the grade: climbing bleeds speed, descending adds it. A
    // parked car holds its brakes instead of creeping down forever, unless the
    // face is too steep to hold.
    if (overLimit || input.throttle !== 0 || Math.abs(state.speed) > PARK_SPEED) {
      state.speed -= VEHICLE_SLOPE.gravity * Math.sin(pitchTarget) * dt;
    }
    if (!overLimit && input.throttle === 0 && Math.abs(state.speed) < PARK_SPEED) state.speed = 0;
  }

  const travel = state.speed * dt;
  const maxSteps = Math.abs(state.speed) > 40 ? 8 : 4;
  const steps = Math.min(maxSteps, Math.max(1, Math.ceil(Math.abs(travel) / 0.5)));
  const step = travel / steps;
  let collided = false;

  for (let i = 0; i < steps; i++) {
    state.x += fx * step;
    state.z += fz * step;
    // One footprint query serves both the ramp step-up and the wall push-out.
    const boxes = world.grid.query(state.x, state.z, spec.radius);
    // Ramp treads are ground, not walls: lift the wheels onto a step no taller
    // than one ramp riser before the circle push-out runs.
    if (!state.airborne) {
      const support = surfaceHeight(world, state.x, state.z, state.y, spec.radius, boxes);
      if (support > state.y && support - state.y <= VEHICLE_RAMP.stepHeight) {
        state.y = support;
      }
    }
    const probe = { x: state.x, z: state.z };
    if (
      resolveCircleV(
        probe,
        spec.radius,
        boxes,
        2,
        state.y,
        state.y + spec.height,
      )
    ) {
      collided = true;
      state.x = probe.x;
      state.z = probe.z;
      state.speed = -state.speed * 0.18;
      break;
    }
  }

  const groundY = surfaceHeight(world, state.x, state.z, state.y, spec.radius);
  // Where the wheels would be if they kept following the surface for this tick.
  const expected = state.y + surfaceVy * dt;
  if (!state.airborne) {
    if (groundY >= expected - SNAP_TOLERANCE) {
      // The surface is under the wheels, uphill, flat or downhill: stick to it
      // instead of spending ticks in free fall down every slope.
      state.y = groundY;
      state.vy = surfaceVy;
    } else if (carriedVy > LAUNCH_MIN_VY) {
      // Past a crest the surface falls away faster than gravity can pull the
      // car down. The climb speed the wheels built up on the way in carries it
      // over the lip; the face it just crossed may already read downhill.
      state.vy = carriedVy;
      state.airborne = true;
    } else if (state.y - groundY <= MAX_SNAP_DOWN) {
      state.y = groundY;
      state.vy = 0;
    } else {
      state.vy = 0;
      state.airborne = true;
    }
  }
  if (state.airborne) {
    const fallFrom = state.y;
    state.vy -= VEHICLE_SLOPE.gravity * dt;
    state.y += state.vy * dt;
    // Sample the surface from the height the wheels started the tick at, so a
    // fast fall still lands on a deck it passed through instead of tunnelling.
    const landY = surfaceHeight(world, state.x, state.z, fallFrom, spec.radius);
    if (state.y <= landY) {
      state.y = landY;
      state.vy = 0;
      state.airborne = false;
    }
  }

  state.pitch = damp(state.pitch, state.airborne ? 0 : pitchTarget, 10, dt);
  state.roll = damp(state.roll, state.airborne ? 0 : rollTarget, 10, dt);

  return collided;
}

export function vehicleSphere(x: number, z: number, type: VehicleType): { x: number; z: number; r: number } {
  return { x, z, r: VEHICLES[type].radius };
}
