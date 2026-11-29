import { HELI_PHYSICS, VEHICLES } from '../config';
import type { VehicleType } from '../config';
import { clamp, damp, forwardX, forwardZ, wrapAngle } from '../math';
import type { Aabb } from '../math';
import type { StepWorld } from './world';

/** Airframe state of a flying vehicle. `y` is the altitude of the skids. */
export interface HeliState {
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Nose attitude: negative tips the nose down while flying forward. */
  pitch: number;
  /** Bank into a turn: positive raises the right side. */
  roll: number;
  vx: number;
  vy: number;
  vz: number;
  /** Engine spool-up `0..1`, drives the rotor visuals and the audio pitch. */
  rotor: number;
}

export interface HeliInput {
  /** `-1..1` nose tilt: positive pushes the airframe forward. */
  throttle: number;
  /** `-1..1` yaw torque. */
  steer: number;
  /** `-1..1` collective: positive climbs, negative sinks. */
  lift: number;
  dt: number;
}

/** How fast grounded skids bleed off lateral speed, in 1/s. */
const GROUND_DRAG = 8;

export interface HeliStepResult {
  /** The airframe hit a building or the world wall this step. */
  collided: boolean;
  /** Horizontal speed at the moment of that collision, `0` when clear. */
  impactSpeed: number;
  /** Skids are resting on the ground. */
  grounded: boolean;
  /** Downward speed on the frame the airframe touched down, `0` otherwise. */
  groundImpact: number;
}

export function createHeliState(x: number, z: number, yaw: number, y = 0): HeliState {
  return { x, y, z, yaw, pitch: 0, roll: 0, vx: 0, vy: 0, vz: 0, rotor: 0 };
}

/** Horizontal airspeed, used by the HUD and for crash damage. */
export function heliSpeed(state: HeliState): number {
  return Math.hypot(state.vx, state.vz);
}

/** A building only blocks flight while the skids are below its roof. */
function blocksAltitude(box: Aabb, y: number): boolean {
  return y < box.maxY - 0.2;
}

/** Push the airframe out of one box on the XZ plane, mirroring the circle push-out. */
function pushOut(state: HeliState, box: Aabb, radius: number): void {
  const closestX = clamp(state.x, box.minX, box.maxX);
  const closestZ = clamp(state.z, box.minZ, box.maxZ);
  const dx = state.x - closestX;
  const dz = state.z - closestZ;
  const d2 = dx * dx + dz * dz;
  if (d2 >= radius * radius) return;
  if (d2 > 1e-8) {
    const d = Math.sqrt(d2);
    const push = radius - d;
    state.x += (dx / d) * push;
    state.z += (dz / d) * push;
    return;
  }
  const left = state.x - box.minX;
  const right = box.maxX - state.x;
  const back = state.z - box.minZ;
  const front = box.maxZ - state.z;
  const min = Math.min(left, right, back, front);
  if (min === left) state.x = box.minX - radius;
  else if (min === right) state.x = box.maxX + radius;
  else if (min === back) state.z = box.minZ - radius;
  else state.z = box.maxZ + radius;
}

/**
 * Deterministic 3D flight integration shared by the server and the client
 * predictor, so a predicted airframe ends up exactly where the server puts it.
 * Buildings only collide while the skids are below their roof height, so
 * flying over a tower is never blocked by an invisible wall.
 */
export function stepHelicopter(
  state: HeliState,
  input: HeliInput,
  type: VehicleType,
  world: StepWorld,
): HeliStepResult {
  const spec = VEHICLES[type];
  const dt = Math.max(0, input.dt);
  state.rotor = damp(state.rotor, 1, 2.6, dt);

  const lift = clamp(input.lift, -1, 1);
  const targetVy = lift >= 0 ? lift * HELI_PHYSICS.climbMax : lift * HELI_PHYSICS.sinkMax;
  state.vy = damp(state.vy, targetVy, HELI_PHYSICS.liftResponse, dt);

  const throttle = clamp(input.throttle, -1, 1);
  const steer = clamp(input.steer, -1, 1);
  state.yaw = wrapAngle(state.yaw + steer * spec.steerRate * dt);

  const airborne = state.y > world.ground(state.x, state.z) + 0.01;
  const targetSpeed = throttle >= 0 ? throttle * spec.maxSpeed : throttle * spec.reverseMax;
  if (airborne || lift > 0) {
    const fx = forwardX(state.yaw);
    const fz = forwardZ(state.yaw);
    const dvx = fx * targetSpeed - state.vx;
    const dvz = fz * targetSpeed - state.vz;
    const dv = Math.hypot(dvx, dvz);
    if (dv > 1e-6) {
      const step = Math.min(dv, spec.accel * dt);
      state.vx += (dvx / dv) * step;
      state.vz += (dvz / dv) * step;
    }
  } else {
    // Skids drag on the tarmac: the airframe only creeps while grounded.
    state.vx = damp(state.vx, 0, GROUND_DRAG, dt);
    state.vz = damp(state.vz, 0, GROUND_DRAG, dt);
  }

  state.pitch = damp(state.pitch, -throttle * HELI_PHYSICS.maxPitch, HELI_PHYSICS.pitchRate, dt);
  state.roll = damp(state.roll, steer * HELI_PHYSICS.maxRoll, HELI_PHYSICS.rollRate, dt);

  let collided = false;
  let impactSpeed = 0;
  const travel = Math.hypot(state.vx, state.vz) * dt;
  const steps = Math.min(8, Math.max(1, Math.ceil(travel / 0.5)));
  const sdt = dt / steps;

  for (let i = 0; i < steps; i++) {
    state.x += state.vx * sdt;
    state.z += state.vz * sdt;
    const boxes = world.grid.query(state.x, state.z, spec.radius);
    for (const box of boxes) {
      if (!blocksAltitude(box, state.y)) continue;
      const closestX = clamp(state.x, box.minX, box.maxX);
      const closestZ = clamp(state.z, box.minZ, box.maxZ);
      const dx = state.x - closestX;
      const dz = state.z - closestZ;
      if (dx * dx + dz * dz >= spec.radius * spec.radius) continue;
      collided = true;
      impactSpeed = Math.max(impactSpeed, Math.hypot(state.vx, state.vz));
      pushOut(state, box, spec.radius);
      state.vx = -state.vx * 0.1;
      state.vz = -state.vz * 0.1;
      break;
    }
    if (collided) break;
  }

  // Off the asteroid there is nothing to land on: the void wind bleeds the
  // airframe back toward the centre instead of letting it fly away forever.
  if (!world.land(state.x, state.z)) {
    const len = Math.hypot(state.x, state.z);
    if (len > 1e-3) {
      const pull = spec.maxSpeed * 0.6;
      state.vx = damp(state.vx, (-state.x / len) * pull, 1.2, dt);
      state.vz = damp(state.vz, (-state.z / len) * pull, 1.2, dt);
    }
  }

  state.y += state.vy * dt;
  if (state.y > HELI_PHYSICS.ceiling) {
    state.y = HELI_PHYSICS.ceiling;
    if (state.vy > 0) state.vy = 0;
  }

  const groundY = world.ground(state.x, state.z);
  if (state.y <= groundY) {
    const groundImpact = Math.max(0, -state.vy);
    state.y = groundY;
    state.vy = 0;
    state.vx = damp(state.vx, 0, GROUND_DRAG, dt);
    state.vz = damp(state.vz, 0, GROUND_DRAG, dt);
    state.pitch = damp(state.pitch, 0, 6, dt);
    state.roll = damp(state.roll, 0, 6, dt);
    return { collided, impactSpeed, grounded: true, groundImpact };
  }

  return { collided, impactSpeed, grounded: false, groundImpact: 0 };
}
