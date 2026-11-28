import { PLAYER } from '../config';
import { forwardX, forwardZ, moveTowards, resolveCircle, rightX, rightZ } from '../math';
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
}

export interface FootInput {
  forward: number;
  strafe: number;
  jump: boolean;
  sprint: boolean;
  dt: number;
  yaw: number;
  pitch: number;
}

export function createPlayerState(x: number, z: number, yaw = 0): PlayerMoveState {
  return { x, y: 0, z, vx: 0, vy: 0, vz: 0, yaw, pitch: 0, onGround: true };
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
  const hit = resolveCircle(probe, PLAYER.radius, colliders);
  if (hit) {
    state.x = px;
    state.z = pz;
    return false;
  }
  return true;
}

export function stepPlayer(
  state: PlayerMoveState,
  input: FootInput,
  colliders: readonly Aabb[],
): void {
  const dt = input.dt;
  state.yaw = input.yaw;
  state.pitch = input.pitch;

  const speed = input.sprint ? PLAYER.sprintSpeed : PLAYER.walkSpeed;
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

  const accel = state.onGround ? PLAYER.accel : PLAYER.airAccel;
  state.vx = moveTowards(state.vx, wishX * speed, accel * dt);
  state.vz = moveTowards(state.vz, wishZ * speed, accel * dt);

  if (input.jump && state.onGround) {
    state.vy = PLAYER.jumpSpeed;
    state.onGround = false;
  }

  state.vy -= PLAYER.gravity * dt;

  const planarSpeed = Math.hypot(state.vx, state.vz);
  const steps = Math.min(4, Math.max(1, Math.ceil((planarSpeed * dt) / 0.3)));
  const sdt = dt / steps;
  for (let i = 0; i < steps; i++) {
    const movedX = moveAxis(state, colliders, state.vx * sdt, 0);
    if (!movedX) state.vx = 0;
    const movedZ = moveAxis(state, colliders, 0, state.vz * sdt);
    if (!movedZ) state.vz = 0;
  }

  state.y += state.vy * dt;
  if (state.y <= 0) {
    state.y = 0;
    state.vy = 0;
    state.onGround = true;
  }
}

export function playerSpeed(state: PlayerMoveState): number {
  return Math.hypot(state.vx, state.vz);
}
