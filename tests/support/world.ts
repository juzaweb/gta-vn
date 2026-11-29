import type { Aabb } from '../../shared/math';
import { ColliderGrid } from '../../shared/sim/colliderGrid';
import type { StepWorld, TerrainSlope } from '../../shared/sim/world';

/**
 * A `StepWorld` for unit tests: flat ground at `y = 0`, solid everywhere, with
 * the given boxes bucketed into a grid. Pass a custom `ground` for slopes; when
 * `slope` is omitted `stepVehicle` derives the gradient from `ground`.
 */
export function flatWorld(
  colliders: readonly Aabb[] = [],
  ground: (x: number, z: number) => number = () => 0,
  land: (x: number, z: number) => boolean = () => true,
  slope?: (x: number, z: number) => TerrainSlope,
): StepWorld {
  const grid = new ColliderGrid(32);
  for (const box of colliders) grid.insert(box);
  return slope ? { grid, ground, land, slope } : { grid, ground, land };
}

/**
 * A world tilted by `deg` around the x axis: height rises toward -z, which is
 * the direction a car faces at `yaw = 0`.
 */
export function tiltedWorld(deg: number, colliders: readonly Aabb[] = []): StepWorld {
  const grade = Math.tan((deg * Math.PI) / 180);
  return flatWorld(colliders, (_x, z) => -z * grade, () => true, () => ({
    dx: 0,
    dz: -grade,
    deg: Math.abs(deg),
  }));
}

/**
 * A sharp crest along -z: flat ground until `z = 0`, a ramp climbing `riseM`
 * over `runM`, then a cliff back down to 0 right after the peak.
 */
export function crestWorld(
  runM: number,
  riseM: number,
  colliders: readonly Aabb[] = [],
): StepWorld {
  const ground = (z: number): number => {
    if (z >= 0) return 0;
    if (z <= -runM) return 0;
    return (-z / runM) * riseM;
  };
  return flatWorld(colliders, (_x, z) => ground(z));
}

/** A flat asphalt deck `deckY` metres above the road, as one AABB roof. */
export function deckWorld(deckY: number): StepWorld {
  const roof = {
    minX: -40,
    maxX: 40,
    minY: deckY,
    maxY: deckY + 1.2,
    minZ: -200,
    maxZ: 200,
  };
  return flatWorld([roof]);
}
