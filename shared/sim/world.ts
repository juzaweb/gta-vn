import type { Aabb } from '../math';
import { heightAt, isLand } from '../terrain';
import type { TerrainData } from '../terrain';
import { ColliderGrid } from './colliderGrid';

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
  };
}
