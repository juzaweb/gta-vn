import { VEHICLE_RAMP } from '../config';
import { clamp, forwardX, forwardZ, makeAabb } from '../math';
import type { Aabb } from '../math';
import { heightAt, isLand, slopeAt } from '../terrain';
import type { TerrainData } from '../terrain';
import { ColliderGrid } from './colliderGrid';

/** Signed ground gradient at a point, `dx`/`dz` in metres of rise per metre. */
export interface TerrainSlope {
  dx: number;
  dz: number;
  deg: number;
}

/**
 * Everything the deterministic step functions need to know about the world.
 * The server builds one from the real terrain; tests build a flat one.
 */
export interface StepWorld {
  /** Static AABB colliders, already bucketed. */
  grid: ColliderGrid;
  /** Ground height sampler. Downtown returns 0. */
  ground(x: number, z: number): number;
  /** True when the point is over solid ground (not the void). */
  land(x: number, z: number): boolean;
  /** Terrain gradient, used for vehicle pitch/roll and the slope gate. */
  slope?(x: number, z: number): TerrainSlope;
}

/** Build a `StepWorld` from the asteroid terrain and its static colliders. */
export function createStepWorld(
  terrain: TerrainData,
  colliders: readonly Aabb[],
  cellSize?: number,
): StepWorld {
  const grid = new ColliderGrid(cellSize);
  for (let i = 0; i < colliders.length; i++) grid.insert(colliders[i]);
  return {
    grid,
    ground: (x: number, z: number) => heightAt(terrain, x, z),
    land: (x: number, z: number) => isLand(terrain, x, z),
    slope: (x: number, z: number) => slopeAt(terrain, x, z),
  };
}

/**
 * Highest surface a wheel can rest on at `(x, z)`: the terrain, or the roof of
 * any collider within one ramp step of `feetY`. Roofs far above the feet (a
 * bridge deck, a tunnel ceiling) are ignored, so a car drives under them.
 *
 * Pass the already-queried `boxes` when the caller needs the same footprint for
 * collision; otherwise the grid lookup runs here.
 */
export function surfaceHeight(
  world: StepWorld,
  x: number,
  z: number,
  feetY: number,
  radius = 1.5,
  boxes: readonly Aabb[] = world.grid.query(x, z, radius),
): number {
  let height = world.ground(x, z);
  const reach = feetY + VEHICLE_RAMP.stepHeight;
  for (const box of boxes) {
    if (box.maxY > reach) continue;
    if (box.maxY <= height) continue;
    const closestX = clamp(x, box.minX, box.maxX);
    const closestZ = clamp(z, box.minZ, box.maxZ);
    const dx = x - closestX;
    const dz = z - closestZ;
    if (dx * dx + dz * dz > radius * radius) continue;
    height = box.maxY;
  }
  return height;
}

/** Depth of one staircase tread, metres. */
const STAIR_TREAD = 0.8;
/** Riser height: low enough for the 0.35 m walk-up and the 0.28 m ramp step. */
const STAIR_RISER = VEHICLE_RAMP.stepHeight;

/**
 * Append a straight run of stair colliders from `fromY` up (or down) to `toY`,
 * starting at `(x, z)` and walking along `yaw`. Every riser stays within
 * `STAIR_RISER`, so the player's 0.35 m step-up and a wheel's ramp step both
 * climb it as continuous ground.
 */
export function addStaircase(
  colliders: Aabb[],
  x: number,
  z: number,
  yaw: number,
  fromY: number,
  toY: number,
  width = 2.4,
): Aabb[] {
  const rise = toY - fromY;
  if (Math.abs(rise) < 1e-3) return [];
  const steps = Math.max(1, Math.ceil(Math.abs(rise) / STAIR_RISER));
  const riser = rise / steps;
  const base = Math.min(fromY, toY);
  const fx = forwardX(yaw);
  const fz = forwardZ(yaw);
  const created: Aabb[] = [];
  for (let i = 0; i < steps; i++) {
    const top = fromY + riser * (i + 1);
    const height = top - base;
    if (height <= 1e-3) continue;
    const box = makeAabb(
      x + fx * STAIR_TREAD * (i + 0.5),
      z + fz * STAIR_TREAD * (i + 0.5),
      width,
      STAIR_TREAD,
      height,
      base,
    );
    colliders.push(box);
    created.push(box);
  }
  return created;
}
