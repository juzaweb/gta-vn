import type { Aabb } from '../../shared/math';
import { ColliderGrid } from '../../shared/sim/colliderGrid';
import type { StepWorld } from '../../shared/sim/world';

/**
 * A `StepWorld` for unit tests: flat ground at `y = 0`, solid everywhere, with
 * the given boxes bucketed into a grid. Pass a custom `ground` for slopes.
 */
export function flatWorld(
  colliders: readonly Aabb[] = [],
  ground: (x: number, z: number) => number = () => 0,
  land: (x: number, z: number) => boolean = () => true,
): StepWorld {
  const grid = new ColliderGrid(32);
  for (const box of colliders) grid.insert(box);
  return { grid, ground, land };
}
