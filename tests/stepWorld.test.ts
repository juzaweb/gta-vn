import { describe, expect, it } from 'vitest';
import { makeAabb } from '../shared/math';
import { TERRAIN_M, generateTerrain, heightAt, isLand } from '../shared/terrain';
import { VOID_GROUND, createStepWorld } from '../shared/sim/world';

const terrain = generateTerrain(1337);

describe('createStepWorld', () => {
  it('samples ground and land straight from the terrain', () => {
    const world = createStepWorld(terrain, []);
    for (const [x, z] of [
      [0, 0],
      [920, -430],
      [-610, 1120],
    ]) {
      expect(world.land(x, z)).toBe(isLand(terrain, x, z));
      // On land the heightfield is the ground. Off it, the world reports the
      // void instead of the clamped edge height (see the next test).
      if (isLand(terrain, x, z)) {
        expect(world.ground(x, z)).toBeCloseTo(heightAt(terrain, x, z), 6);
      } else {
        expect(world.ground(x, z)).toBe(VOID_GROUND);
      }
    }
  });

  it('returns the void floor instead of the clamped edge height off the coast', () => {
    const world = createStepWorld(terrain, []);
    const far = terrain.half * 2;
    expect(isLand(terrain, far, far)).toBe(false);
    expect(world.ground(far, far)).toBe(VOID_GROUND);
    expect(world.ground(far, far)).toBeLessThan(TERRAIN_M.voidFloor);
    // The raw heightfield still clamps; only the StepWorld knows about the void.
    expect(heightAt(terrain, far, far)).toBeGreaterThan(TERRAIN_M.voidFloor);
  });

  it('reports the downtown plateau as flat ground', () => {
    const world = createStepWorld(terrain, []);
    expect(world.ground(0, 0)).toBe(0);
    expect(world.land(0, 0)).toBe(true);
  });

  it('buckets every collider into the grid', () => {
    const boxes = [makeAabb(0, 0, 4, 4, 10), makeAabb(120, -80, 6, 6, 10)];
    const world = createStepWorld(terrain, boxes);
    expect(world.grid.query(0, 0, 1)).toContain(boxes[0]);
    expect(world.grid.query(120, -80, 1)).toContain(boxes[1]);
    expect(world.grid.query(600, 600, 1)).toHaveLength(0);
  });
});
