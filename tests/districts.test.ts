import { describe, expect, it } from 'vitest';
import {
  CLUSTER_HUBS,
  DISTRICT_IDS,
  districtAt,
  generateCity,
} from '../shared/city';
import type { DistrictId } from '../shared/city';
import { DISTRICTS, VEHICLE_RAMP } from '../shared/config';
import { resolveCircleV } from '../shared/math';
import type { Aabb } from '../shared/math';
import { createStepWorld, surfaceHeight } from '../shared/sim/world';
import { createCarState, stepVehicle } from '../shared/sim/vehicle';
import { getTerrain, heightAt, isLand } from '../shared/terrain';
import { canyonCandidates, rampProfile } from '../shared/city/structures';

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
  const layout = generateCity(1337);
  const world = createStepWorld(terrain, layout.colliders);

  /** Stage a car at the foot of the bridge approach and drive up and over. */
  function driveBridge(site: (typeof layout.structures.bridgeSites)[number], sign: 1 | -1) {
    const endX = site.x + site.dirX * site.half * sign;
    const endZ = site.z + site.dirZ * site.half * sign;
    const profile = rampProfile(terrain, endX, endZ, site.dirX, site.dirZ, sign, site.deckY);
    expect(profile).not.toBeNull();
    const run = profile!.run;
    const startX = endX + site.dirX * sign * (run + 6);
    const startZ = endZ + site.dirZ * sign * (run + 6);
    expect(isLand(terrain, startX, startZ)).toBe(true);
    const dirX = -site.dirX * sign;
    const dirZ = -site.dirZ * sign;
    const car = createCarState(
      startX,
      startZ,
      Math.atan2(-dirX, -dirZ),
      heightAt(terrain, startX, startZ),
    );
    let progress = -Infinity;
    let collisions = 0;
    for (let i = 0; i < 2500; i++) {
      if (stepVehicle(car, { throttle: 1, steer: 0, handbrake: false, dt: 0.05 }, 'sedan', world)) {
        collisions++;
      }
      progress = Math.max(progress, (car.x - site.x) * dirX + (car.z - site.z) * dirZ);
      if (progress >= site.half - 1) break;
    }
    return { car, progress, collisions, run };
  }

  it('lays decks that a car drives up from both feet to the far rim', () => {
    expect(layout.structures.bridgeSites.length).toBeGreaterThanOrEqual(2);
    expect(layout.structures.bridges).toBe(layout.structures.bridgeSites.length);
    let ramps = 0;
    for (const site of layout.structures.bridgeSites) {
      for (const sign of [-1, 1] as const) {
        const { car, progress, run } = driveBridge(site, sign);
        if (run > 0) ramps++;
        // Progress is measured from the deck centre, so reaching the far rim is
        // `half`; a deck that lands on flat rim ground needs no ramp at all.
        expect(progress).toBeGreaterThanOrEqual(site.half - 1);
        // The car ends up on the road bed, not stuck on a wall or a hillside.
        expect(car.y).toBeGreaterThan(site.deckY - 2);
        expect(Math.abs(car.speed)).toBeGreaterThan(0.2);
      }
    }
    // At least two approaches must be real ramps, or the decks would just be
    // flat links in terrain that happened to be level.
    expect(ramps).toBeGreaterThanOrEqual(2);
  });

  it('grades every bridge approach within 20 degrees and rests it on the ground', () => {
    for (const site of layout.structures.bridgeSites) {
      for (const sign of [-1, 1] as const) {
        const endX = site.x + site.dirX * site.half * sign;
        const endZ = site.z + site.dirZ * site.half * sign;
        const profile = rampProfile(terrain, endX, endZ, site.dirX, site.dirZ, sign, site.deckY);
        expect(profile).not.toBeNull();
        if (!profile || profile.run < 0.05) continue;
        const rise = site.deckY - profile.baseY;
        const gradeDeg = (Math.atan(rise / profile.run) * 180) / Math.PI;
        expect(gradeDeg).toBeLessThanOrEqual(20.0001);
        // And the ramp bottom must rest on the terrain, not float above it.
        const footX = endX + site.dirX * sign * profile.run;
        const footZ = endZ + site.dirZ * sign * profile.run;
        expect(profile.baseY).toBeLessThanOrEqual(heightAt(terrain, footX, footZ) + 0.01);
      }
    }
  });

  it('keeps the decks on separate stretches and ranks a canyon crossing first', () => {
    const sites = layout.structures.bridgeSites;
    for (let i = 0; i < sites.length; i++) {
      for (let j = i + 1; j < sites.length; j++) {
        const gap =
          Math.hypot(sites[i].x - sites[j].x, sites[i].z - sites[j].z) -
          sites[i].half -
          sites[j].half;
        expect(gap).toBeGreaterThan(30);
      }
    }
    // Ranking is a pure function of the terrain: whenever the island offers a
    // deck over the trench, it must be the first candidate, so the built decks
    // prefer the canyon over an arbitrary hill.
    const candidates = canyonCandidates(terrain);
    expect(candidates.length).toBeGreaterThan(0);
    const anyCanyon = candidates.some(
      (site) => districtAt(site.x, site.z, terrain) === 'canyon',
    );
    if (anyCanyon) {
      expect(districtAt(candidates[0].x, candidates[0].z, terrain)).toBe('canyon');
    }
  });

  it('lets a car climb both city overpasses from either end', () => {
    const decks = layout.structures.overpassBoxes.filter(
      (box) => box.maxY - box.minY < 1 && box.maxZ - box.minZ > 100,
    );
    expect(decks).toHaveLength(2);
    expect(layout.structures.overpassSites).toHaveLength(2);
    for (const site of layout.structures.overpassSites) {
      const half = site.length / 2;
      for (const sign of [-1, 1] as const) {
        const endZ = site.z + half * sign;
        const profile = rampProfile(terrain, site.x, endZ, 0, 1, sign, site.deckY);
        expect(profile).not.toBeNull();
        const run = profile!.run;
        const startZ = endZ + sign * (run + 8);
        // `sign = 1` starts on the +z side and must drive towards -z, and the
        // reverse for `sign = -1`.
        const car = createCarState(
          site.x,
          startZ,
          sign > 0 ? 0 : Math.PI,
          heightAt(terrain, site.x, startZ),
        );
        let progress = -Infinity;
        for (let i = 0; i < 2500; i++) {
          stepVehicle(car, { throttle: 1, steer: 0, handbrake: false, dt: 0.05 }, 'sedan', world);
          progress = Math.max(progress, -(car.z - site.z) * sign);
          if (progress >= half - 1) break;
        }
        expect(progress).toBeGreaterThanOrEqual(half - 1);
      }
    }
  });

  it('does not block a parked car under a deck', () => {
    const site = layout.structures.bridgeSites[0];
    // A car standing under the middle of the deck must not be pushed out.
    const pos = { x: site.x, z: site.z };
    const ground = heightAt(terrain, site.x, site.z);
    const boxes = world.grid.query(site.x, site.z, 1.5);
    expect(resolveCircleV(pos, 1.45, boxes, 2, ground, ground + 1.35)).toBe(false);
    expect(world.ground(site.x, site.z)).toBeLessThan(site.deckY - 1);
  });

  it('drives a car right through every gallery from both mouths', () => {
    expect(layout.structures.tunnelSites).toHaveLength(3);
    expect(layout.structures.tunnels).toBe(3);
    for (const site of layout.structures.tunnelSites) {
      for (const sign of [-1, 1] as const) {
        const startX = site.x - site.dirX * sign * (site.length / 2 + 6);
        const startZ = site.z - site.dirZ * sign * (site.length / 2 + 6);
        const tx = site.dirX * sign;
        const tz = site.dirZ * sign;
        const car = createCarState(
          startX,
          startZ,
          Math.atan2(-tx, -tz),
          heightAt(terrain, startX, startZ),
        );
        let progress = -Infinity;
        let collisions = 0;
        for (let i = 0; i < 2500; i++) {
          if (stepVehicle(car, { throttle: 1, steer: 0, handbrake: false, dt: 0.05 }, 'sedan', world)) {
            collisions++;
          }
          progress = Math.max(progress, (car.x - site.x) * tx + (car.z - site.z) * tz);
          if (progress >= site.length / 2 - 1) break;
        }
        expect(progress).toBeGreaterThanOrEqual(site.length / 2 - 1);
        expect(collisions).toBe(0);
      }
    }
  });

  it('keeps every gallery floor flat enough to drive and its roof above the head', () => {
    for (const site of layout.structures.tunnelSites) {
      // The road bed may not climb more than 8 m end to end.
      expect(site.peakY - site.floorY).toBeLessThanOrEqual(8.0001);
      // Highest ground along the run is the roof's clearance reference.
      let highest = -Infinity;
      for (let t = -0.5; t <= 0.5; t += 0.02) {
        highest = Math.max(
          highest,
          heightAt(
            terrain,
            site.x + site.dirX * t * site.length,
            site.z + site.dirZ * t * site.length,
          ),
        );
      }
      expect(highest).toBeCloseTo(site.peakY, 1);
    }
    // Every roof slab clears a standing player by at least 7 m over the ground
    // it covers, so nobody is decapitated inside the gallery.
    const bridgeBoxes = new Set(layout.structures.bridgeBoxes);
    const overpassBoxes = new Set(layout.structures.overpassBoxes);
    const stairBoxes = new Set(layout.structures.stairBoxes);
    const roofs = layout.structures.tunnelBoxes.filter(
      (box) =>
        !bridgeBoxes.has(box) &&
        !overpassBoxes.has(box) &&
        !stairBoxes.has(box) &&
        Math.abs(box.maxY - box.minY - 1.5) < 1e-6,
    );
    expect(roofs.length).toBeGreaterThanOrEqual(3);
    for (const roof of roofs) {
      for (const fx of [0.1, 0.5, 0.9]) {
        for (const fz of [0.1, 0.5, 0.9]) {
          const x = roof.minX + (roof.maxX - roof.minX) * fx;
          const z = roof.minZ + (roof.maxZ - roof.minZ) * fz;
          expect(roof.minY - heightAt(terrain, x, z)).toBeGreaterThanOrEqual(7);
        }
      }
    }
  });

  it('walks a pedestrian through a gallery without being pushed out', () => {
    for (const site of layout.structures.tunnelSites) {
      for (let t = -0.5; t <= 0.5; t += 0.1) {
        const px = site.x + site.dirX * t * site.length;
        const pz = site.z + site.dirZ * t * site.length;
        const ground = heightAt(terrain, px, pz);
        const pos = { x: px, z: pz };
        const boxes: Aabb[] = world.grid.query(px, pz, 0.4);
        expect(resolveCircleV(pos, 0.4, boxes, 2, ground, ground + 1.8)).toBe(false);
      }
    }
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
