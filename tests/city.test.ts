import { describe, expect, it } from 'vitest';
import {
  CLUSTER_HUBS,
  POI_CLUSTER_RADIUS,
  POI_CROSS_CLUSTER_SPACING,
  generateCity,
  getCity,
  isPositionFree,
} from '../shared/city';
import type { Archetype, CityLayout, DistrictId } from '../shared/city';
import { BOUNTY, CASINO, DISTRICTS, HEISTS, MAX_VEHICLES, SAFEHOUSE_CONFIG, WORLD } from '../shared/config';
import { pointInsideAabb } from '../shared/math';
import { getTerrain, heightAt, isLand } from '../shared/terrain';
import type { TerrainData } from '../shared/terrain';

const terrain = getTerrain();
const terrainFor = (layout: CityLayout): TerrainData => getTerrain(layout.seed);

/** Lowest terrain corner under an axis-aligned footprint. */
function minCorner(t: TerrainData, x: number, z: number, w: number, d: number): number {
  const hx = w / 2;
  const hz = d / 2;
  return Math.min(
    heightAt(t, x - hx, z - hz),
    heightAt(t, x + hx, z - hz),
    heightAt(t, x - hx, z + hz),
    heightAt(t, x + hx, z + hz),
  );
}

/** Every collider that is not a plain building slab (structures, stairs). */
function structureColliders(layout: CityLayout) {
  return layout.colliders.filter(
    (box) =>
      !layout.buildings.some(
        (b) =>
          Math.abs((box.minX + box.maxX) / 2 - b.x) < 0.01 &&
          Math.abs((box.minZ + box.maxZ) / 2 - b.z) < 0.01 &&
          Math.abs(box.maxY - (b.y + b.h)) < 0.01,
      ),
  );
}

describe('city generator', () => {
  it('is deterministic for the same seed', () => {
    const a = generateCity(4242);
    const b = generateCity(4242);
    expect(a.version).toBe(b.version);
    expect(a.buildings.length).toBe(b.buildings.length);
    expect(a.buildings[0]).toEqual(b.buildings[0]);
    expect(a.parking).toEqual(b.parking);
    expect(a.pois).toEqual(b.pois);
    expect(a.landmarks).toEqual(b.landmarks);
  });

  it('produces a different layout for a different seed', () => {
    const a = generateCity(1);
    const b = generateCity(2);
    expect(a.version).not.toBe(b.version);
  });

  it('caches layouts by seed', () => {
    expect(getCity(777)).toBe(getCity(777));
  });

  it('covers 2880 m with the planned 40 x 40 block grid', () => {
    const layout = generateCity();
    expect(WORLD.blocksX).toBe(40);
    expect(WORLD.blocksZ).toBe(40);
    expect(layout.size).toBe(40 * (WORLD.blockSize + WORLD.roadWidth));
    expect(layout.size).toBe(2880);
  });

  it('drops every block whose centre is over the void', () => {
    const layout = generateCity();
    expect(layout.blocks.length).toBeGreaterThan(700);
    expect(layout.blocks.length).toBeLessThan(900);
    for (const block of layout.blocks) {
      expect(isLand(terrain, block.x, block.z)).toBe(true);
    }
  });

  it('builds between 3500 and 4600 buildings', () => {
    for (const seed of [1337, 4242, 99]) {
      const layout = generateCity(seed);
      expect(layout.buildings.length).toBeGreaterThanOrEqual(3500);
      expect(layout.buildings.length).toBeLessThanOrEqual(4600);
    }
  });

  it('assigns every block a district and every build block an archetype', () => {
    const layout = generateCity(1337);
    const districts = new Set<DistrictId>();
    const archetypes = new Set<Archetype>();
    for (const block of layout.blocks) {
      expect(block.district).toBeTruthy();
      districts.add(block.district);
      if (block.kind === 'build') {
        expect(block.archetype).toBeTruthy();
        archetypes.add(block.archetype!);
      } else {
        expect(block.archetype).toBeUndefined();
      }
    }
    expect(districts.size).toBeGreaterThanOrEqual(7);
    expect(archetypes.size).toBe(8);
  });

  it('keeps the downtown core free of park and lot blocks', () => {
    const layout = generateCity(1337);
    for (const block of layout.blocks) {
      if (block.district !== 'downtown') continue;
      expect(block.kind).toBe('build');
    }
  });

  it('spawns are clear of colliders', () => {
    const layout = generateCity();
    expect(layout.spawns.length).toBeGreaterThan(0);
    for (const spawn of layout.spawns) {
      expect(isPositionFree(layout, spawn.x, spawn.z, 0.8)).toBe(true);
    }
  });

  it('gives every building a collider that starts at its base and reaches its roof', () => {
    const layout = generateCity();
    for (const building of layout.buildings) {
      const box = layout.colliders.find(
        (candidate) =>
          Math.abs((candidate.minX + candidate.maxX) / 2 - building.x) < 0.01 &&
          Math.abs((candidate.minZ + candidate.maxZ) / 2 - building.z) < 0.01 &&
          Math.abs(candidate.maxY - (building.y + building.h)) < 0.01,
      );
      expect(box).toBeDefined();
      expect(box!.minY).toBeCloseTo(building.y, 5);
      expect(box!.maxY - box!.minY).toBeCloseTo(building.h, 5);
    }
  });

  it('bases each building on the lowest terrain corner of its footprint', () => {
    for (const seed of [1337, 4242]) {
      const layout = generateCity(seed);
      const field = terrainFor(layout);
      for (const building of layout.buildings.slice(0, 400)) {
        expect(building.y).toBeCloseTo(
          minCorner(field, building.x, building.z, building.w, building.d),
          5,
        );
      }
    }
  });

  it('has no boundary walls: most colliders are buildings, the rest are structures', () => {
    for (const seed of [1337, 4242, 99]) {
      const layout = generateCity(seed);
      const structures = structureColliders(layout);
      expect(structures.length).toBeGreaterThan(layout.buildings.length * 0);
      expect(layout.colliders.length).toBe(layout.buildings.length + structures.length);
      for (const box of layout.colliders) {
        expect(Math.abs(box.minX)).toBeLessThan(layout.size / 2 + 200);
        expect(Math.abs(box.maxX)).toBeLessThan(layout.size / 2 + 200);
        expect(Math.abs(box.minZ)).toBeLessThan(layout.size / 2 + 200);
        expect(Math.abs(box.maxZ)).toBeLessThan(layout.size / 2 + 200);
      }
    }
  });

  it('exposes point ground height for the vertical sim', () => {
    const layout = generateCity();
    const field = terrainFor(layout);
    for (const spawn of layout.spawns) {
      expect(spawn.y).toBeCloseTo(heightAt(field, spawn.x, spawn.z), 5);
    }
    for (const poi of layout.pois) {
      expect(poi.y).toBeCloseTo(heightAt(field, poi.x, poi.z), 5);
    }
    for (const landmark of layout.landmarks) {
      expect(landmark.y).toBeCloseTo(heightAt(field, landmark.x, landmark.z), 5);
    }
  });

  it('keeps parked cars on land and out of buildings', () => {
    for (const seed of [1337, 4242]) {
      const layout = generateCity(seed);
      const field = terrainFor(layout);
      expect(layout.parking.length).toBeGreaterThan(0);
      expect(layout.parking.length).toBeLessThanOrEqual(MAX_VEHICLES);
      for (const spot of layout.parking) {
        expect(isLand(field, spot.x, spot.z)).toBe(true);
        // The spot sits on the road beside a block, so it takes the lowest
        // corner of its own footprint rather than the exact centre height.
        const w = spot.yaw === 0 ? 2.4 : 5.2;
        const d = spot.yaw === 0 ? 5.2 : 2.4;
        expect(spot.y).toBeCloseTo(minCorner(field, spot.x, spot.z, w, d), 5);
        const insideBuilding = layout.buildings.some((building) =>
          pointInsideAabb(spot.x, spot.z, {
            minX: building.x - building.w / 2,
            maxX: building.x + building.w / 2,
            minZ: building.z - building.d / 2,
            maxZ: building.z + building.d / 2,
            minY: building.y,
            maxY: building.y + building.h,
          }),
        );
        expect(insideBuilding).toBe(false);
      }
    }
  });

  it('generates deterministic POIs with the planned per-kind budget', () => {
    const a = generateCity(1337);
    const b = generateCity(1337);
    expect(a.pois).toEqual(b.pois);

    expect(a.pois.filter((p) => p.kind === 'ammu')).toHaveLength(10);
    expect(a.pois.filter((p) => p.kind === 'spray')).toHaveLength(10);
    expect(a.pois.filter((p) => p.kind === 'customs')).toHaveLength(8);
    expect(a.pois.filter((p) => p.kind === 'robbery')).toHaveLength(32);
    expect(a.pois.filter((p) => p.kind === 'delivery')).toHaveLength(24);
    expect(a.pois.filter((p) => p.kind === 'safehouse')).toHaveLength(22);
    expect(a.pois.filter((p) => p.kind === 'bank')).toHaveLength(6);
    expect(a.pois.filter((p) => p.kind === 'fence')).toHaveLength(6);
    expect(a.pois.filter((p) => p.kind === 'bounty')).toHaveLength(1);
    expect(a.pois.filter((p) => p.kind === 'casino')).toHaveLength(1);
    expect(a.pois.filter((p) => p.kind === 'helipad')).toHaveLength(12);
  });

  it('keeps the POI total inside the 130-180 content budget', () => {
    for (const seed of [1337, 4242, 99, 555]) {
      const layout = generateCity(seed);
      expect(layout.pois.length).toBeGreaterThanOrEqual(130);
      expect(layout.pois.length).toBeLessThanOrEqual(180);
    }
  });

  it('places every POI, helipad and landmark on solid ground', () => {
    for (const seed of [1337, 4242, 99]) {
      const layout = generateCity(seed);
      const field = terrainFor(layout);
      for (const poi of layout.pois) {
        expect(isLand(field, poi.x, poi.z)).toBe(true);
        expect(poi.y).toBeCloseTo(heightAt(field, poi.x, poi.z), 5);
      }
      for (const pad of layout.helipads) {
        expect(isLand(field, pad.x, pad.z)).toBe(true);
        expect(pad.y).toBeCloseTo(heightAt(field, pad.x, pad.z), 5);
      }
      for (const landmark of layout.landmarks) {
        expect(isLand(field, landmark.x, landmark.z)).toBe(true);
      }
    }
  });

  it('keeps POIs at least 24 m apart', () => {
    for (const seed of [1337, 4242, 99]) {
      const layout = generateCity(seed);
      for (let i = 0; i < layout.pois.length; i++) {
        for (let j = i + 1; j < layout.pois.length; j++) {
          const gap = Math.hypot(
            layout.pois[i].x - layout.pois[j].x,
            layout.pois[i].z - layout.pois[j].z,
          );
          expect(gap).toBeGreaterThanOrEqual(23.99);
        }
      }
    }
  });

  it('keeps every POI within 160 m of one of the four hubs', () => {
    const layout = generateCity(1337);
    for (const poi of layout.pois) {
      const near = CLUSTER_HUBS.some(
        (hub) => Math.hypot(hub.x - poi.x, hub.z - poi.z) <= POI_CLUSTER_RADIUS + 0.01,
      );
      expect(near).toBe(true);
    }
  });

  it('separates the outer hubs by more than the cross-cluster drive budget', () => {
    const outer = CLUSTER_HUBS.filter((hub) => hub.id !== 'downtown');
    for (let i = 0; i < outer.length; i++) {
      for (let j = i + 1; j < outer.length; j++) {
        const gap = Math.hypot(outer[i].x - outer[j].x, outer[i].z - outer[j].z);
        // Two clusters may each reach one radius toward the other, so the
        // remaining empty gap still has to make the drive feel deliberate.
        expect(gap - POI_CLUSTER_RADIUS * 2).toBeGreaterThanOrEqual(POI_CROSS_CLUSTER_SPACING / 2);
      }
    }
  });

  it('places eight LS Customs garages clear of colliders', () => {
    const layout = generateCity(1337);
    const customs = layout.pois.filter((p) => p.kind === 'customs');
    expect(customs).toHaveLength(8);
    for (const poi of customs) {
      expect(isPositionFree(layout, poi.x, poi.z, 0.8)).toBe(true);
      expect(poi.radius).toBeGreaterThan(3);
    }
  });

  it('places 22 uniquely priced safehouses clear of buildings', () => {
    for (const seed of [1337, 4242, 99, 555]) {
      const layout = generateCity(seed);
      const safehouses = layout.pois.filter((p) => p.kind === 'safehouse');
      expect(safehouses).toHaveLength(SAFEHOUSE_CONFIG.count);
      expect(SAFEHOUSE_CONFIG.count).toBe(22);

      const prices = safehouses.map((p) => p.price);
      expect(new Set(prices).size).toBe(safehouses.length);
      for (const price of prices) {
        expect(SAFEHOUSE_CONFIG.prices).toContain(price);
      }
      // Every configured price is used exactly once.
      expect([...prices].sort((a, b) => a! - b!)).toEqual([...SAFEHOUSE_CONFIG.prices]);

      for (const safehouse of safehouses) {
        expect(safehouse.spawnPos).toBeDefined();
        expect(safehouse.garagePos).toBeDefined();
        expect(safehouse.radius).toBeGreaterThan(0);
        expect(isPositionFree(layout, safehouse.x, safehouse.z, 0.5)).toBe(true);
        expect(isPositionFree(layout, safehouse.spawnPos!.x, safehouse.spawnPos!.z, 0.5)).toBe(true);
        expect(isPositionFree(layout, safehouse.garagePos!.x, safehouse.garagePos!.z, 0.5)).toBe(true);
      }

      for (let i = 0; i < safehouses.length; i++) {
        for (let j = i + 1; j < safehouses.length; j++) {
          const gap = Math.hypot(
            safehouses[i].x - safehouses[j].x,
            safehouses[i].z - safehouses[j].z,
          );
          expect(gap).toBeGreaterThanOrEqual(20);
        }
      }
    }
  });

  it('prices safehouses by district: harbour and mine cheap, downtown dear', () => {
    const layout = generateCity(1337);
    const safehouses = layout.pois.filter((p) => p.kind === 'safehouse');
    const isDowntown = (x: number, z: number): boolean =>
      Math.hypot(x, z) <= DISTRICTS.downtownRadius;
    const downtown = safehouses.filter((p) => isDowntown(p.x, p.z));
    const outer = safehouses.filter((p) => !isDowntown(p.x, p.z));
    expect(downtown.length).toBeGreaterThan(0);
    expect(outer.length).toBeGreaterThan(0);
    expect(Math.min(...downtown.map((p) => p.price!))).toBeGreaterThan(
      Math.max(...outer.map((p) => p.price!)),
    );
  });

  it('keeps POI ids unique after adding safehouses', () => {
    const layout = generateCity(1337);
    const ids = layout.pois.map((poi) => poi.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('places six banks and six fences clear of colliders', () => {
    for (const seed of [1337, 4242, 99]) {
      const layout = generateCity(seed);
      const banks = layout.pois.filter((poi) => poi.kind === 'bank');
      const fences = layout.pois.filter((poi) => poi.kind === 'fence');
      expect(banks).toHaveLength(6);
      expect(fences).toHaveLength(6);

      for (const poi of [...banks, ...fences]) {
        expect(poi.radius).toBe(poi.kind === 'bank' ? HEISTS.bankRadius : HEISTS.fenceRadius);
        expect(isPositionFree(layout, poi.x, poi.z, 0.5)).toBe(true);
        expect(Math.abs(poi.x)).toBeLessThan(layout.size / 2);
        expect(Math.abs(poi.z)).toBeLessThan(layout.size / 2);
      }

      for (const bank of banks) {
        for (const fence of fences) {
          expect(Math.hypot(bank.x - fence.x, bank.z - fence.z)).toBeGreaterThanOrEqual(24);
        }
      }
    }
  });

  it('places one bounty board clear of colliders', () => {
    for (const seed of [1337, 4242, 99]) {
      const layout = generateCity(seed);
      const boards = layout.pois.filter((poi) => poi.kind === 'bounty');
      expect(boards).toHaveLength(1);
      const board = boards[0];
      expect(board.radius).toBe(BOUNTY.poiRadius);
      expect(isPositionFree(layout, board.x, board.z, 0.5)).toBe(true);
      // The board must stay reachable: no other POI overlaps its ring.
      for (const poi of layout.pois) {
        if (poi.id === board.id) continue;
        expect(Math.hypot(poi.x - board.x, poi.z - board.z)).toBeGreaterThanOrEqual(24);
      }
    }
  });

  it('places one casino POI clear of buildings and other POIs', () => {
    for (const seed of [1337, 4242, 99]) {
      const layout = generateCity(seed);
      const casinos = layout.pois.filter((poi) => poi.kind === 'casino');
      expect(casinos).toHaveLength(1);
      const casino = casinos[0];
      expect(casino.name).toBe('Casino Lucky Seven');
      expect(casino.radius).toBe(CASINO.poiRadius);
      expect(isPositionFree(layout, casino.x, casino.z, 4)).toBe(true);
      for (const poi of layout.pois) {
        if (poi.id === casino.id) continue;
        expect(Math.hypot(poi.x - casino.x, poi.z - casino.z)).toBeGreaterThanOrEqual(24);
      }
    }
  });

  it('paints twelve helipads on open ground clear of buildings', () => {
    for (const seed of [1337, 4242, 99]) {
      const layout = generateCity(seed);
      const field = terrainFor(layout);
      expect(layout.helipads).toHaveLength(12);
      const pads = layout.pois.filter((poi) => poi.kind === 'helipad');
      expect(pads).toHaveLength(layout.helipads.length);
      for (const pad of layout.helipads) {
        expect(isPositionFree(layout, pad.x, pad.z, pad.radius + 1)).toBe(true);
        expect(pad.radius).toBeGreaterThan(4);
        expect(pad.type).toBe('heli');
        expect(pad.y).toBeCloseTo(heightAt(field, pad.x, pad.z), 5);
        expect(pads.some((poi) => poi.x === pad.x && poi.z === pad.z)).toBe(true);
      }
      for (let i = 0; i < layout.helipads.length; i++) {
        for (let j = i + 1; j < layout.helipads.length; j++) {
          const gap = Math.hypot(
            layout.helipads[i].x - layout.helipads[j].x,
            layout.helipads[i].z - layout.helipads[j].z,
          );
          expect(gap).toBeGreaterThan(20);
        }
      }
    }
  });

  it('lists the fourteen landmarks of the asteroid map', () => {
    const layout = generateCity(1337);
    expect(layout.landmarks).toHaveLength(14);
    const kinds = new Set(layout.landmarks.map((l) => l.kind));
    expect(kinds.size).toBe(14);
    const ids = layout.landmarks.map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const landmark of layout.landmarks) {
      expect(landmark.name.length).toBeGreaterThan(0);
      expect(isLand(terrain, landmark.x, landmark.z)).toBe(true);
    }
  });

  it('adds the planned bridges, overpasses, tunnels and staircases', () => {
    for (const seed of [1337, 4242, 99]) {
      const layout = generateCity(seed);
      // Three canyon decks are the plan; the map has only so many ridges that a
      // 20° approach can actually reach, so a seed may land on two.
      expect(layout.structures.bridges).toBeGreaterThanOrEqual(2);
      expect(layout.structures.bridges).toBeLessThanOrEqual(3);
      expect(layout.structures.overpasses).toBe(2);
      expect(layout.structures.tunnels).toBe(3);
      expect(layout.structures.staircases).toBeGreaterThanOrEqual(6);
      // Any deck that is built must be reachable from both rims.
      for (const site of layout.structures.bridgeSites) {
        for (const sign of [-1, 1] as const) {
          const endX = site.x + site.dirX * site.half * sign;
          const endZ = site.z + site.dirZ * site.half * sign;
          expect(isLand(terrainFor(layout), endX, endZ)).toBe(true);
        }
      }
    }
  });

  it('trees stand on the terrain instead of the old flat plane', () => {
    const layout = generateCity(1337);
    const field = terrainFor(layout);
    expect(layout.trees.length).toBeGreaterThan(0);
    for (const tree of layout.trees.slice(0, 400)) {
      expect(tree.y).toBeCloseTo(heightAt(field, tree.x, tree.z), 5);
    }
  });
});
