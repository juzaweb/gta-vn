import { ENGINE_MULTIPLIERS, MAX_ENGINE_LEVEL, NITRO, VEHICLES } from '../config';
import type { VehicleType } from '../config';
import { clamp, damp, forwardX, forwardZ, resolveCircleV, wrapAngle } from '../math';
import type { StepWorld } from './world';

export interface CarState {
  x: number;
  z: number;
  yaw: number;
  speed: number;
  steer: number;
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

export function createCarState(x: number, z: number, yaw: number): CarState {
  return { x, z, yaw, speed: 0, steer: 0 };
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
  const dt = input.dt;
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
  const travel = state.speed * dt;
  const maxSteps = Math.abs(state.speed) > 40 ? 8 : 4;
  const steps = Math.min(maxSteps, Math.max(1, Math.ceil(Math.abs(travel) / 0.5)));
  const step = travel / steps;
  let collided = false;

  for (let i = 0; i < steps; i++) {
    state.x += fx * step;
    state.z += fz * step;
    const probe = { x: state.x, z: state.z };
    const boxes = world.grid.query(state.x, state.z, spec.radius);
    if (resolveCircleV(probe, spec.radius, boxes, 2, 0, spec.height)) {
      collided = true;
      state.x = probe.x;
      state.z = probe.z;
      state.speed = -state.speed * 0.18;
      break;
    }
  }

  return collided;
}

export function vehicleSphere(x: number, z: number, type: VehicleType): { x: number; z: number; r: number } {
  return { x, z, r: VEHICLES[type].radius };
}
