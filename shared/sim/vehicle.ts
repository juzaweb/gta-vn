import { VEHICLES } from '../config';
import type { VehicleType } from '../config';
import { clamp, damp, forwardX, forwardZ, resolveCircle, wrapAngle } from '../math';
import type { Aabb } from '../math';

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

export function createCarState(x: number, z: number, yaw: number): CarState {
  return { x, z, yaw, speed: 0, steer: 0 };
}

export function stepVehicle(
  state: CarState,
  input: CarInput,
  type: VehicleType,
  colliders: readonly Aabb[],
): boolean {
  const spec = VEHICLES[type];
  const dt = input.dt;
  const speed = state.speed;
  const absSpeed = Math.abs(speed);

  const speedFactor = clamp(1 - absSpeed / (spec.maxSpeed * 1.35), 0.28, 1);
  const steerTarget = clamp(input.steer, -1, 1) * spec.steerRate * speedFactor;
  state.steer = damp(state.steer, steerTarget, 14, dt);

  const direction = speed >= -0.2 ? 1 : -1;
  const steeringGrip = Math.min(1, absSpeed / 2.5);
  state.yaw = wrapAngle(state.yaw + state.steer * dt * direction * steeringGrip);

  if (input.throttle > 0) {
    if (speed < 0) {
      state.speed += spec.brake * input.throttle * dt;
    } else {
      state.speed += spec.accel * input.throttle * dt * clamp(1 - absSpeed / spec.maxSpeed, 0, 1);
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
  state.speed = clamp(state.speed, -spec.reverseMax, spec.maxSpeed);

  const fx = forwardX(state.yaw);
  const fz = forwardZ(state.yaw);
  const travel = state.speed * dt;
  const steps = Math.min(4, Math.max(1, Math.ceil(Math.abs(travel) / 0.5)));
  const step = travel / steps;
  let collided = false;

  for (let i = 0; i < steps; i++) {
    state.x += fx * step;
    state.z += fz * step;
    const probe = { x: state.x, z: state.z };
    if (resolveCircle(probe, spec.radius, colliders)) {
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
