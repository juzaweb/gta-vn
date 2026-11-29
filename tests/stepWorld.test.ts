import { describe, expect, it } from 'vitest';
import { makeAabb } from '../shared/math';
import { generateTerrain, heightAt, isLand } from '../shared/terrain';
import { createStepWorld } from '../shared/sim/world';

const terrain = generateTerrain(1337);

describe('createStepWorld', () => {
  it('samples ground and land straight from the terrain', () => {
    const world = createStepWorld(terrain, []);
    for (const [x, z] of [
      [0, 0],
      [920, -430],
      [-610, 1120],
    ]) {
      expect(world.ground(x, z)).toBeCloseTo(heightAt(terrain, x, z), 6);
      expect(world.land(x, z)).toBe(isLand(terrain, x, z));
    }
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
