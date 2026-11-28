import { PARACHUTE, PLAYER } from '../config';
import {
  forwardX,
  forwardZ,
  moveTowards,
  pointInsideAabb,
  resolveCircle,
  rightX,
  rightZ,
} from '../math';
import type { Aabb } from '../math';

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

export function createPlayerState(x: number, z: number, yaw = 0): PlayerMoveState {
  return {
    x,
    y: 0,
    z,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw,
    pitch: 0,
    onGround: true,
    parachuting: false,
    fallPeakY: 0,
  };
}

/** Highest roof under the player's footprint that is not above their feet. */
function supportHeight(colliders: readonly Aabb[], x: number, z: number, feetY: number): number {
  let height = 0;
  for (const box of colliders) {
    if (box.maxY > feetY + 0.35) continue;
    if (!pointInsideAabb(x, z, box, 0)) continue;
    if (box.maxY > height) height = box.maxY;
  }
  return height;
}

function moveAxis(
  state: PlayerMoveState,
  colliders: readonly Aabb[],
  dx: number,
  dz: number,
): boolean {
  const px = state.x;
  const pz = state.z;
  state.x += dx;
  state.z += dz;
  const probe = { x: state.x, z: state.z };
  const hit = resolveCircle(probe, PLAYER.radius, colliders, 2, state.y);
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
  colliders: readonly Aabb[],
): PlayerStepResult {
  const dt = input.dt;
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

  const groundY = supportHeight(colliders, state.x, state.z, Math.max(previousY, 0));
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
    const movedX = moveAxis(state, colliders, state.vx * sdt, 0);
    if (!movedX) state.vx = 0;
    const movedZ = moveAxis(state, colliders, 0, state.vz * sdt);
    if (!movedZ) state.vz = 0;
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
