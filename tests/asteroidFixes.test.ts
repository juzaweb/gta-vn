import { describe, expect, it } from 'vitest';
import { PLAYER, VEHICLE_RAMP } from '../shared/config';
import { makeAabb } from '../shared/math';
import type { Aabb } from '../shared/math';
import { castShot } from '../shared/sim/combat';
import type { ShotTarget } from '../shared/sim/combat';
import { createPlayerState, stepPlayer } from '../shared/sim/player';
import type { FootInput } from '../shared/sim/player';
import { createCarState, stepVehicle } from '../shared/sim/vehicle';
import { VOID_GROUND, addRampTreads, createStepWorld } from '../shared/sim/world';
import { TERRAIN_M, getTerrain, heightAt, isLand, segmentBlockedByTerrain } from '../shared/terrain';
import { flatWorld } from './support/world';

const DT = 1 / 30;

function footInput(overrides: Partial<FootInput> = {}): FootInput {
  return {
    forward: 0,
    strafe: 0,
    jump: false,
    sprint: false,
    dt: DT,
    yaw: 0,
    pitch: 0,
    ...overrides,
  };
}

describe('C1: the void is not walkable ground', () => {
  const terrain = getTerrain();

  it('returns ground far below the kill plane off the coastline', () => {
    const world = createStepWorld(terrain, []);
    // A point well outside the asteroid frame used to clamp to the nearest edge
    // row and report ~33 m of invisible ground.
    const [x, z] = [2000, 2000];
    expect(isLand(terrain, x, z)).toBe(false);
    expect(world.ground(x, z)).toBe(VOID_GROUND);
    expect(world.ground(x, z)).toBeLessThan(TERRAIN_M.voidFloor);
    expect(world.ground(x, z)).toBe(TERRAIN_M.voidFloor - 50);
  });

  it('still reports the real heightfield on land', () => {
    const world = createStepWorld(terrain, []);
    for (const [x, z] of [
      [0, 0],
      [820, -430],
      [920, -430],
    ] as const) {
      expect(isLand(terrain, x, z)).toBe(true);
      expect(world.ground(x, z)).toBeCloseTo(heightAt(terrain, x, z), 6);
    }
  });

  /** First point walking +x from the plateau where land ends and the void starts. */
  function coastEdge(): { x: number; z: number } {
    for (let x = 1200; x <= 1400; x += 2) {
      if (isLand(terrain, x, 0) && !isLand(terrain, x + 8, 0)) return { x, z: 0 };
    }
    throw new Error('no coastline found on +x');
  }

  it('drops a player who walks off the coast instead of letting them hover', () => {
    const world = createStepWorld(terrain, []);
    const start = coastEdge();
    const state = createPlayerState(start.x - 6, start.z, 0);
    state.y = heightAt(terrain, start.x - 6, start.z);
    state.onGround = true;

    let lowest = state.y;
    let fellPastKillPlane = false;
    for (let i = 0; i < 600; i++) {
      // Walk toward -z? The coast is on +x, so drive along +x with yaw -PI/2.
      stepPlayer(state, footInput({ forward: 1, sprint: true, yaw: -Math.PI / 2 }), world);
      lowest = Math.min(lowest, state.y);
      if (state.y < TERRAIN_M.voidFloor) {
        fellPastKillPlane = true;
        break;
      }
    }
    // No invisible floor: the body falls through the kill plane.
    expect(fellPastKillPlane).toBe(true);
    expect(lowest).toBeLessThan(TERRAIN_M.voidFloor);
    expect(state.onGround).toBe(false);
  });

  it('lets a car fall off the coast instead of parking on the void', () => {
    const world = createStepWorld(terrain, []);
    const start = coastEdge();
    // yaw = -PI/2 makes forward point along +x.
    const car = createCarState(
      start.x - 8,
      start.z,
      -Math.PI / 2,
      heightAt(terrain, start.x - 8, start.z),
    );
    let lowest = car.y;
    for (let i = 0; i < 600; i++) {
      stepVehicle(car, { throttle: 1, steer: 0, handbrake: false, dt: 0.05 }, 'sedan', world);
      lowest = Math.min(lowest, car.y);
      if (car.y < TERRAIN_M.voidFloor) break;
    }
    expect(lowest).toBeLessThan(TERRAIN_M.voidFloor);
  });
});

describe('R2: a roof at negative ground does not snap the player up', () => {
  it('ignores a roof overhead when the feet are on negative terrain', () => {
    // Base at -9.45 with a 4.4 m roof (top -5.05). Standing 0.3 m outside the
    // footprint must not teleport onto the roof: the old `max(feetY, 0)` would
    // treat the roof as a 0.35 m step and lift the player ~4.4 m.
    const roof = makeAabb(0, 0, 10, 10, 4.4, -9.45);
    const world = flatWorld([roof], () => -9.45);
    const state = createPlayerState(5.3, 0, 0, -9.45);
    for (let i = 0; i < 30; i++) stepPlayer(state, footInput(), world);
    expect(state.y).toBeCloseTo(-9.45, 5);
    expect(state.onGround).toBe(true);
  });

  it('still steps onto a low roof from ground level', () => {
    const roof = makeAabb(0, 0, 10, 10, 0.3);
    const world = flatWorld([roof], () => 0);
    const state = createPlayerState(0, 0, 0, 0);
    for (let i = 0; i < 20; i++) stepPlayer(state, footInput(), world);
    expect(state.y).toBeCloseTo(0.3, 5);
    expect(state.onGround).toBe(true);
  });
});

describe('R4: the heightfield blocks bullets and sightlines', () => {
  const terrain = getTerrain();

  /** A ridge 27 m above the plain, with a clear gap between its two sides. */
  function ridgeWorld() {
    const ridgeX = 700;
    const ground = (x: number): number => Math.abs(x - ridgeX) < 12 ? 27 : 0;
    const world: ReturnType<typeof flatWorld> = {
      grid: flatWorld().grid,
      ground: (x: number) => ground(x),
      land: () => true,
    };
    return { world, ridgeX };
  }

  it('reports a segment crossing a 27 m ridge as blocked', () => {
    const { ridgeX } = ridgeWorld();
    const terrainData = {
      ...terrain,
      heights: terrain.heights.slice(),
      land: terrain.land.slice(),
    };
    // Overwrite a column of the heightfield so the ridge exists in `heightAt`.
    const n = terrainData.n;
    const res = terrainData.res;
    const half = terrainData.half;
    const ix = Math.round((ridgeX + half) / res);
    for (let iz = 0; iz < n; iz++) {
      terrainData.heights[iz * n + ix] = 27;
      terrainData.land[iz * n + ix] = 255;
    }
    const z = 0;
    expect(
      segmentBlockedByTerrain(terrainData, ridgeX - 40, 1.7, z, ridgeX + 40, 1.7, z, 2),
    ).toBe(true);
    // A segment that stays above the ridge is clear.
    expect(
      segmentBlockedByTerrain(terrainData, ridgeX - 40, 60, z, ridgeX + 40, 60, z, 2),
    ).toBe(false);
  });

  it('stops a shot at the ridge instead of hitting a player behind it', () => {
    const terrainData = {
      ...terrain,
      heights: terrain.heights.slice(),
      land: terrain.land.slice(),
    };
    const n = terrainData.n;
    const res = terrainData.res;
    const half = terrainData.half;
    const ridgeX = 700;
    const ix = Math.round((ridgeX + half) / res);
    for (let iz = 0; iz < n; iz++) {
      terrainData.heights[iz * n + ix] = 27;
      terrainData.land[iz * n + ix] = 255;
    }
    // Flat plain on both sides of the ridge.
    for (let iz = 0; iz < n; iz++) {
      for (const ox of [-1, 1]) {
        const jx = ix + ox * 4;
        if (jx >= 0 && jx < n) terrainData.heights[iz * n + jx] = 0;
      }
    }
    const target: ShotTarget = { id: 7, x: ridgeX + 30, y: 0, z: 0, alive: true };
    const origin = { x: ridgeX - 30, y: 1.7, z: 0 };
    const dir = { x: 1, y: 0, z: 0 };

    const withTerrain = castShot(origin, dir, 120, [target], [], -1, [], 0, {
      terrain: terrainData,
    });
    expect(withTerrain.kind).not.toBe('player');
    expect(withTerrain.kind).toBe('world');
    expect(withTerrain.x).toBeLessThan(ridgeX + 30);

    // Without the terrain argument the old AABB-only result still reaches the
    // target, which is exactly the bug the occlusion fixes.
    const withoutTerrain = castShot(origin, dir, 120, [target], [], -1);
    expect(withoutTerrain.kind).toBe('player');
    expect(withoutTerrain.targetId).toBe(7);
  });
});

describe('ramp tread geometry', () => {
  it('keeps every riser within the wheel step for a long climb', () => {
    const colliders: Aabb[] = [];
    const deckY = 30;
    // The run climbs towards -z from z = 10, and the treads overlap so the union
    // reads as continuous ground. The run is sized the way the bridges size it:
    // one riser per 2.4 m of tread, so a car's 1.45 m radius straddles each step.
    const steps = Math.ceil(deckY / (VEHICLE_RAMP.stepHeight * 0.98));
    const run = steps * 2.4;
    const treads = addRampTreads(colliders, 0, 10, 0, -1, 0, deckY, run, 6);
    expect(treads.length).toBeGreaterThan(10);

    // Riser = rise between consecutive tread tops; the lowest tread's riser is
    // measured from the road bed the car starts on.
    let previousTop = 0;
    for (const box of treads) {
      expect(box.maxY - previousTop).toBeLessThanOrEqual(VEHICLE_RAMP.stepHeight + 1e-9);
      previousTop = box.maxY;
    }
    expect(previousTop).toBeCloseTo(deckY, 5);
    // Every tread is deep enough that the car's 1.45 m radius can straddle it.
    for (const box of treads) {
      expect(box.maxZ - box.minZ).toBeGreaterThan(2);
    }

    const world = flatWorld(colliders);
    // yaw 0 makes forward -z, i.e. into the rising treads.
    const car = createCarState(0, 14, 0, 0);
    for (let i = 0; i < 900; i++) {
      stepVehicle(car, { throttle: 1, steer: 0, handbrake: false, dt: 0.05 }, 'sedan', world);
      if (car.y >= deckY - 0.01) break;
    }
    expect(car.y).toBeGreaterThan(deckY - 1);
  });
});

describe('player support sampling stays above the feet clamp', () => {
  it('never treats a 0.35 m roof as support while standing at -9.45', () => {
    const roof = makeAabb(0, 0, 4, 4, 0.35, -9.45);
    const world = flatWorld([roof], () => -9.45);
    // At the footprint centre the roof is the floor; one step outside it is not.
    const inside = createPlayerState(0, 0, 0, -9.1);
    inside.onGround = true;
    stepPlayer(inside, footInput(), world);
    expect(inside.y).toBeCloseTo(-9.1, 3);

    const outside = createPlayerState(6, 0, 0, -9.45);
    outside.onGround = true;
    stepPlayer(outside, footInput(), world);
    expect(outside.y).toBeCloseTo(-9.45, 3);
    expect(PLAYER.height).toBeGreaterThan(0);
    void DT;
  });
});
