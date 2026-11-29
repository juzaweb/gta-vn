import { PARACHUTE, PLAYER } from '../config';
import {
  clamp,
  forwardX,
  forwardZ,
  moveTowards,
  resolveCircleV,
  rightX,
  rightZ,
} from '../math';
import type { StepWorld } from './world';

export interface PlayerMoveState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  pitch: number;
  onGround: boolean;
  /** True while the canopy is open and the fall speed is clamped. */
  parachuting: boolean;
  /** Highest altitude reached since the last landing, drives fall damage. */
  fallPeakY: number;
}

export interface FootInput {
  forward: number;
  strafe: number;
  /** Landing on the ground, or opening the canopy while free-falling. */
  jump: boolean;
  sprint: boolean;
  dt: number;
  yaw: number;
  pitch: number;
}

/** What the last step did, so the server can apply fall damage authoritatively. */
export interface PlayerStepResult {
  landed: boolean;
  fallDamage: number;
  parachuteDeployed: boolean;
}

/** Tallest ledge the feet snap onto without jumping. */
const STEP_UP = 0.35;
/** A single step never simulates more than this, so a laggy input cannot skip a cliff. */
const MAX_STEP_DT = 0.05;

export function createPlayerState(x: number, z: number, yaw = 0, y = 0): PlayerMoveState {
  return {
    x,
    y,
    z,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw,
    pitch: 0,
    onGround: true,
    parachuting: false,
    fallPeakY: y,
  };
}

/**
 * Highest support under the player's footprint: the terrain, or any roof whose
 * top is no higher than `feetY + STEP_UP`. The circle radius is included so a
 * 0.30 m stair is stepped onto as soon as the feet touch it, while standing
 * inside a tunnel still reports the tunnel floor, never the roof overhead.
 */
function supportHeight(world: StepWorld, x: number, z: number, feetY: number): number {
  let height = world.ground(x, z);
  const r = PLAYER.radius;
  const boxes = world.grid.query(x, z, r);
  for (const box of boxes) {
    if (box.maxY > feetY + STEP_UP) continue;
    if (box.maxY <= height) continue;
    const closestX = clamp(x, box.minX, box.maxX);
    const closestZ = clamp(z, box.minZ, box.maxZ);
    const dx = x - closestX;
    const dz = z - closestZ;
    if (dx * dx + dz * dz > r * r) continue;
    height = box.maxY;
  }
  return height;
}

/**
 * Moves one axis. A ledge taller than `STEP_UP` rejects the move instead of
 * teleporting the player onto it, then the circle is pushed out of every box
 * that spans the body height.
 */
function moveAxis(state: PlayerMoveState, world: StepWorld, dx: number, dz: number): boolean {
  const px = state.x;
  const pz = state.z;
  state.x += dx;
  state.z += dz;
  const stepY = supportHeight(world, state.x, state.z, state.y);
  if (stepY - state.y > STEP_UP) {
    state.x = px;
    state.z = pz;
    return false;
  }
  if (state.onGround && stepY > state.y) {
    state.y = stepY;
    state.vy = 0;
  }
  const probe = { x: state.x, z: state.z };
  const boxes = world.grid.query(state.x, state.z, PLAYER.radius);
  const hit = resolveCircleV(
    probe,
    PLAYER.radius,
    boxes,
    2,
    state.y,
    state.y + PLAYER.height,
  );
  if (hit) {
    state.x = px;
    state.z = pz;
    return false;
  }
  return true;
}

export function canDeployParachute(state: PlayerMoveState): boolean {
  return (
    !state.parachuting &&
    !state.onGround &&
    state.y > PARACHUTE.minDeployHeight &&
    state.vy < -PARACHUTE.minDeployFallSpeed
  );
}

/** Fall damage for a drop of `height` metres; zero when the canopy was open. */
export function fallDamageFor(height: number): number {
  if (height <= PARACHUTE.damageHeight) return 0;
  return Math.min(
    PARACHUTE.maxDamage,
    Math.round((height - PARACHUTE.damageHeight) * PARACHUTE.damagePerMeter),
  );
}

export function stepPlayer(
  state: PlayerMoveState,
  input: FootInput,
  world: StepWorld,
): PlayerStepResult {
  const dt = Math.min(input.dt, MAX_STEP_DT);
  state.yaw = input.yaw;
  state.pitch = input.pitch;

  const onGround = state.onGround;
  const speed = state.parachuting
    ? PARACHUTE.glideSpeed
    : input.sprint
      ? PLAYER.sprintSpeed
      : PLAYER.walkSpeed;
  const fx = forwardX(input.yaw);
  const fz = forwardZ(input.yaw);
  const rx = rightX(input.yaw);
  const rz = rightZ(input.yaw);

  let wishX = fx * input.forward + rx * input.strafe;
  let wishZ = fz * input.forward + rz * input.strafe;
  const wishLen = Math.hypot(wishX, wishZ);
  if (wishLen > 1) {
    wishX /= wishLen;
    wishZ /= wishLen;
  }

  const accel = state.parachuting
    ? PARACHUTE.glideAccel
    : onGround
      ? PLAYER.accel
      : PLAYER.airAccel;
  state.vx = moveTowards(state.vx, wishX * speed, accel * dt);
  state.vz = moveTowards(state.vz, wishZ * speed, accel * dt);

  let parachuteDeployed = false;

  if (input.jump) {
    if (state.parachuting) {
      // The canopy is already open: the press does nothing until touchdown.
    } else if (canDeployParachute(state)) {
      state.parachuting = true;
      parachuteDeployed = true;
    } else if (state.onGround) {
      state.vy = PLAYER.jumpSpeed;
      state.onGround = false;
      state.fallPeakY = state.y;
    }
  }

  if (state.parachuting) {
    state.vy = -PARACHUTE.fallSpeed;
  } else {
    state.vy -= PLAYER.gravity * dt;
  }

  // Vertical first, so a parachutist can settle on a roof instead of being
  // pushed sideways by the building they are about to land on.
  const previousY = state.y;
  state.y += state.vy * dt;
  if (state.y > state.fallPeakY) state.fallPeakY = state.y;

  // Sample roofs from the height the feet entered the tick at. Clamping to zero
  // would make a player standing on negative ground snap onto a roof overhead.
  const groundY = supportHeight(world, state.x, state.z, previousY);
  let landed = false;
  if (state.y <= groundY) {
    state.y = groundY;
    state.vy = 0;
    if (!state.onGround) landed = true;
    state.onGround = true;
  } else {
    state.onGround = false;
  }

  const planarSpeed = Math.hypot(state.vx, state.vz);
  const steps = Math.min(4, Math.max(1, Math.ceil((planarSpeed * dt) / 0.3)));
  const sdt = dt / steps;
  for (let i = 0; i < steps; i++) {
    const movedX = moveAxis(state, world, state.vx * sdt, 0);
    if (!movedX) state.vx = 0;
    const movedZ = moveAxis(state, world, 0, state.vz * sdt);
    if (!movedZ) state.vz = 0;
  }

  // Step-down snap: walking downhill must stick to the surface instead of
  // spending most ticks in free fall and bouncing.
  if (state.onGround) {
    const support = supportHeight(world, state.x, state.z, state.y);
    if (state.y - support <= STEP_UP) {
      state.y = support;
      state.vy = 0;
      state.onGround = true;
    }
  }

  let fallDamage = 0;
  if (landed) {
    const drop = Math.max(0, state.fallPeakY - state.y);
    if (!state.parachuting) fallDamage = fallDamageFor(drop);
    state.parachuting = false;
    state.fallPeakY = state.y;
  }

  return { landed, fallDamage, parachuteDeployed };
}

export function playerSpeed(state: PlayerMoveState): number {
  return Math.hypot(state.vx, state.vz);
}
