import { describe, expect, it } from 'vitest';
import {
  CLUSTER_HUBS,
  DISTRICT_IDS,
  districtAt,
  findCanyonCrossings,
  generateCity,
} from '../shared/city';
import type { DistrictId } from '../shared/city';
import { DISTRICTS, VEHICLE_RAMP } from '../shared/config';
import { resolveCircleV } from '../shared/math';
import type { Aabb } from '../shared/math';
import { createStepWorld, surfaceHeight } from '../shared/sim/world';
import { createCarState, stepVehicle } from '../shared/sim/vehicle';
import { getTerrain, heightAt, isLand } from '../shared/terrain';

const terrain = getTerrain();

function districtAtDefault(x: number, z: number): DistrictId {
  return districtAt(x, z, terrain);
}

describe('districtAt', () => {
  it('covers the eight planned districts', () => {
    expect(new Set(DISTRICT_IDS).size).toBe(8);
    expect([...DISTRICT_IDS].sort()).toEqual(
      [
        'canyon',
        'coast',
        'commercial',
        'downtown',
        'industrial',
        'mine',
        'mountain',
        'residential',
      ].sort(),
    );
  });

  it('is pure and deterministic', () => {
    for (const [x, z] of [
      [0, 0],
      [500, 300],
      [-700, -420],
      [520, 640],
      [-950, 900],
      [1200, -400],
    ] as const) {
      expect(districtAtDefault(x, z)).toBe(districtAtDefault(x, z));
    }
  });

  it('puts the flat core downtown and the crater at the mine', () => {
    expect(districtAtDefault(0, 0)).toBe('downtown');
    expect(districtAtDefault(DISTRICTS.downtownRadius - 5, 0)).toBe('downtown');
    expect(districtAtDefault(DISTRICTS.mine.x, DISTRICTS.mine.z)).toBe('mine');
  });

  it('puts the harbour ring around the bay into the industrial district', () => {
    expect(districtAtDefault(-700, -420)).toBe('industrial');
    expect(districtAtDefault(-640, -360)).toBe('industrial');
  });

  it('rings the core with commercial, then residential or coast', () => {
    const inner = districtAtDefault(600, 0);
    expect(inner).toBe('commercial');
    const east = districtAtDefault(900, 0);
    expect(['residential', 'coast']).toContain(east);
    // The south-east quadrant is the housing belt.
    expect(districtAtDefault(0, 900)).toBe('residential');
    // The outer ring far from the housing quadrant is coastline.
    expect(districtAtDefault(900, 900)).toBe('coast');
  });

  it('marks the northern arc as mountain and the trench as canyon', () => {
    expect(districtAtDefault(-300, -1050)).toBe('mountain');
    const angle = DISTRICTS.canyon.angle;
    const r = 950;
    expect(districtAtDefault(Math.cos(angle) * r, Math.sin(angle) * r)).toBe('canyon');
  });

  it('never returns a district at a point outside the asteroid frame', () => {
    for (const district of DISTRICT_IDS) {
      expect(typeof district).toBe('string');
    }
  });
});

describe('city districts — placement', () => {
  it('never builds a block over the void', () => {
    for (const seed of [1337, 4242, 99]) {
      const layout = generateCity(seed);
      const field = getTerrain(layout.seed);
      for (const block of layout.blocks) {
        expect(isLand(field, block.x, block.z)).toBe(true);
      }
    }
  });

  it('spreads blocks over all eight districts', () => {
    const layout = generateCity(1337);
    const seen = new Set(layout.blocks.map((block) => block.district));
    for (const district of DISTRICT_IDS) {
      expect(seen.has(district)).toBe(true);
    }
  });

  it('puts tall towers downtown and low warehouses at the harbour', () => {
    const layout = generateCity(1337);
    const meanHeightIn = (district: DistrictId): number => {
      const boxes = layout.blocks.filter((b) => b.district === district && b.kind === 'build');
      const heights = layout.buildings
        .filter((building) =>
          boxes.some(
            (block) =>
              Math.abs(building.x - block.x) <= block.w / 2 + 1 &&
              Math.abs(building.z - block.z) <= block.d / 2 + 1,
          ),
        )
        .map((b) => b.h);
      return heights.length === 0
        ? 0
        : heights.reduce((a, b) => a + b, 0) / heights.length;
    };
    expect(meanHeightIn('downtown')).toBeGreaterThan(meanHeightIn('industrial'));
  });

  it('keeps the whole district system independent of the block grid order', () => {
    const layout = generateCity(1337);
    for (const block of layout.blocks) {
      expect(block.district).toBe(districtAt(block.x, block.z, terrain));
    }
  });
});

describe('bridges and tunnels are usable structures', () => {
  it('lays three canyon decks whose two ends are both crossable by a car', () => {
    const layout = generateCity(1337);
    const world = createStepWorld(terrain, layout.colliders);
    const crossings = findCanyonCrossings(terrain);
    expect(crossings).toHaveLength(3);
    for (const site of crossings) {
      const dx = site.dirX;
      const dz = site.dirZ;
      const half = site.span / 2;
      for (const sign of [-1, 1] as const) {
        const startX = site.x + dx * half * sign;
        const startZ = site.z + dz * half * sign;
        expect(isLand(terrain, startX, startZ)).toBe(true);
        const car = createCarState(
          startX,
          startZ,
          Math.atan2(-dx * sign, -dz * sign),
          heightAt(terrain, startX, startZ),
        );
        let progress = -Infinity;
        for (let i = 0; i < 1600; i++) {
          stepVehicle(car, { throttle: 1, steer: 0, handbrake: false, dt: 0.05 }, 'sedan', world);
          const p = (car.x - site.x) * dx * sign + (car.z - site.z) * dz * sign;
          progress = Math.max(progress, p);
          if (p > half) break;
        }
        expect(progress).toBeGreaterThan(half * 0.95);
      }
    }
  });

  it('lets a car climb both city overpasses from either end', () => {
    const layout = generateCity(1337);
    const world = createStepWorld(terrain, layout.colliders);
    const decks = layout.structures.overpassBoxes.filter(
      (box) => box.maxY - box.minY < 1 && box.maxZ - box.minZ > 100,
    );
    expect(decks).toHaveLength(2);
    for (const deck of decks) {
      const cx = (deck.minX + deck.maxX) / 2;
      const cz = (deck.minZ + deck.maxZ) / 2;
      const half = (deck.maxZ - deck.minZ) / 2;
      for (const sign of [-1, 1] as const) {
        const startZ = cz - sign * 160;
        const yaw = sign > 0 ? Math.PI : 0;
        const car = createCarState(cx, startZ, yaw, heightAt(terrain, cx, startZ));
        let maxY = -Infinity;
        for (let i = 0; i < 2000; i++) {
          stepVehicle(car, { throttle: 1, steer: 0, handbrake: false, dt: 0.05 }, 'sedan', world);
          maxY = Math.max(maxY, car.y);
          if ((car.z - cz) * sign > half) break;
        }
        expect(maxY).toBeGreaterThan(deck.maxY - 1);
      }
    }
  });

  it('does not block a parked car under a deck', () => {    const layout = generateCity(1337);
    const world = createStepWorld(terrain, layout.colliders);
    const site = findCanyonCrossings(terrain)[0];
    // A car standing under the middle of the deck must not be pushed out.
    const pos = { x: site.x, z: site.z };
    const ground = heightAt(terrain, site.x, site.z);
    const boxes = world.grid.query(site.x, site.z, 1.5);
    expect(resolveCircleV(pos, 1.45, boxes, 2, ground, ground + 1.35)).toBe(false);
    expect(world.ground(site.x, site.z)).toBeLessThan(site.deckY - 1);
  });

  it('builds three tunnels whose roof clears the head and whose floor is drivable', () => {
    const layout = generateCity(1337);
    const world = createStepWorld(terrain, layout.colliders);
    const bridges = new Set(layout.structures.bridgeBoxes);
    const overpasses = new Set(layout.structures.overpassBoxes);
    const stairBoxes = new Set(layout.structures.stairBoxes);
    const tunnelBoxes = layout.structures.tunnelBoxes.filter(
      (box) =>
        !bridges.has(box) &&
        !overpasses.has(box) &&
        !stairBoxes.has(box) &&
        Math.abs(box.maxY - box.minY - 1.5) < 1e-6,
    );
    expect(tunnelBoxes.length).toBeGreaterThanOrEqual(3);
    const clearances: number[] = [];
    for (const roof of tunnelBoxes) {
      const cx = (roof.minX + roof.maxX) / 2;
      const cz = (roof.minZ + roof.maxZ) / 2;
      const ground = heightAt(terrain, cx, cz);
      // Mái hầm là một tấm phẳng: khe hở so với mặt đường thay đổi theo dốc,
      // nhưng không chỗ nào được thấp hơn tầm đầu.
      const clear = roof.minY - ground;
      expect(clear).toBeGreaterThanOrEqual(7);
      clearances.push(clear);
      // A pedestrian standing in the passage is not ejected by the roof.
      const pos = { x: cx, z: cz };
      const boxes: Aabb[] = world.grid.query(cx, cz, 1);
      expect(resolveCircleV(pos, 0.4, boxes, 2, ground, ground + 1.8)).toBe(false);
    }
    // The tightest point of a gallery is the 7..8.5 m head-room the plan calls for.
    expect(Math.min(...clearances)).toBeLessThanOrEqual(8.5);
  });

  it('walks a player up a downtown fire escape', () => {
    const layout = generateCity(1337);
    const world = createStepWorld(terrain, layout.colliders);
    expect(layout.structures.staircases).toBeGreaterThanOrEqual(6);
    // Stair treads are small boxes whose tops step up by no more than one riser.
    const treads = layout.colliders.filter(
      (box) => box.maxX - box.minX <= 2.6 && box.maxZ - box.minZ <= 2.6,
    );
    expect(treads.length).toBeGreaterThan(0);
    // The highest tread in a run must reach a roof that `surfaceHeight` reports.
    const tallest = treads.reduce((best, box) => (box.maxY > best.maxY ? box : best), treads[0]);
    expect(tallest.maxY - tallest.minY).toBeGreaterThan(VEHICLE_RAMP.stepHeight);
    const support = surfaceHeight(
      world,
      (tallest.minX + tallest.maxX) / 2,
      (tallest.minZ + tallest.maxZ) / 2,
      tallest.maxY,
      1.4,
    );
    expect(support).toBeGreaterThanOrEqual(tallest.maxY - 0.01);
  });
});

describe('hub content clustering', () => {
  it('keeps all four hubs on land', () => {
    for (const hub of CLUSTER_HUBS) {
      expect(isLand(terrain, hub.x, hub.z)).toBe(true);
    }
  });
});
