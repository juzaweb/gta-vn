import { GRENADE } from '../config';
import { clamp } from '../math';
import { shotDirection } from './combat';
import type { StepWorld } from './world';

export interface GrenadeState {
  id: number;
  ownerId: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  fuseRemaining: number;
}

export interface GrenadeStepResult {
  bounced: boolean;
  exploded: boolean;
}

export interface GrenadeOrigin {
  x: number;
  y: number;
  z: number;
}

export function createGrenade(
  id: number,
  ownerId: number,
  origin: GrenadeOrigin,
  yaw: number,
  pitch: number,
): GrenadeState {
  const dir = shotDirection(yaw, clamp(pitch + GRENADE.throwLift, -1.5, 1.5));
  return {
    id,
    ownerId,
    x: origin.x,
    y: origin.y,
    z: origin.z,
    vx: dir.x * GRENADE.throwSpeed,
    vy: dir.y * GRENADE.throwSpeed,
    vz: dir.z * GRENADE.throwSpeed,
    fuseRemaining: GRENADE.fuseSec,
  };
}

/** Push the grenade out of world boxes and reflect its velocity on the contact axis. */
function resolveCollisions(grenade: GrenadeState, world: StepWorld): boolean {
  const r = GRENADE.bodyRadius;
  const boxes = world.grid.query(grenade.x, grenade.z, r);
  let bounced = false;
  for (const box of boxes) {
    if (grenade.x < box.minX - r || grenade.x > box.maxX + r) continue;
    if (grenade.z < box.minZ - r || grenade.z > box.maxZ + r) continue;
    if (grenade.y < box.minY - r || grenade.y > box.maxY + r) continue;

    const left = grenade.x - (box.minX - r);
    const right = box.maxX + r - grenade.x;
    const back = grenade.z - (box.minZ - r);
    const front = box.maxZ + r - grenade.z;
    const bottom = grenade.y - (box.minY - r);
    const top = box.maxY + r - grenade.y;
    const min = Math.min(left, right, back, front, bottom, top);

    if (min === left) {
      grenade.x = box.minX - r;
      if (grenade.vx > 0) grenade.vx = -grenade.vx * GRENADE.restitution;
    } else if (min === right) {
      grenade.x = box.maxX + r;
      if (grenade.vx < 0) grenade.vx = -grenade.vx * GRENADE.restitution;
    } else if (min === back) {
      grenade.z = box.minZ - r;
      if (grenade.vz > 0) grenade.vz = -grenade.vz * GRENADE.restitution;
    } else if (min === front) {
      grenade.z = box.maxZ + r;
      if (grenade.vz < 0) grenade.vz = -grenade.vz * GRENADE.restitution;
    } else if (min === bottom) {
      grenade.y = box.minY - r;
      if (grenade.vy > 0) grenade.vy = -grenade.vy * GRENADE.restitution;
    } else {
      grenade.y = box.maxY + r;
      if (grenade.vy < 0) grenade.vy = -grenade.vy * GRENADE.restitution;
    }
    bounced = true;
  }
  return bounced;
}

/**
 * Advance one deterministic grenade by `dt`. Movement is sub-stepped so fast
 * throws cannot tunnel through thin colliders. Detonation is reported to the
 * caller; the server owns the resulting damage and entity lifetime.
 */
export function stepGrenade(
  grenade: GrenadeState,
  dt: number,
  world: StepWorld,
): GrenadeStepResult {
  grenade.fuseRemaining -= dt;

  const speed = Math.hypot(grenade.vx, grenade.vy, grenade.vz);
  const steps = Math.max(1, Math.ceil((speed * dt) / GRENADE.maxStep));
  const stepDt = dt / steps;
  let bounced = false;

  for (let step = 0; step < steps; step++) {
    grenade.vy -= GRENADE.gravity * stepDt;
    grenade.x += grenade.vx * stepDt;
    grenade.y += grenade.vy * stepDt;
    grenade.z += grenade.vz * stepDt;

    if (resolveCollisions(grenade, world)) bounced = true;

    const floor = world.ground(grenade.x, grenade.z) + GRENADE.groundY;
    if (grenade.y <= floor) {
      grenade.y = floor;
      if (grenade.vy < 0) {
        grenade.vy = -grenade.vy * GRENADE.restitution;
        if (Math.abs(grenade.vy) < GRENADE.sleepSpeed) grenade.vy = 0;
        bounced = true;
      }
      grenade.vx *= GRENADE.groundFriction;
      grenade.vz *= GRENADE.groundFriction;
    }
  }

  return { bounced, exploded: grenade.fuseRemaining <= 0 };
}

/** Linear falloff: full damage at the centre, zero at the blast radius. */
export function grenadeExplosionDamage(distance: number): number {
  if (distance >= GRENADE.radius) return 0;
  return GRENADE.maxDamage * (1 - distance / GRENADE.radius);
}
