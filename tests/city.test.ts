import { describe, expect, it } from 'vitest';
import { generateCity, getCity, isPositionFree } from '../shared/city';
import { BOUNTY, CASINO, HEISTS, MAX_VEHICLES, SAFEHOUSE_CONFIG } from '../shared/config';
import { pointInsideAabb } from '../shared/math';

describe('city generator', () => {
  it('is deterministic for the same seed', () => {
    const a = generateCity(4242);
    const b = generateCity(4242);
    expect(a.version).toBe(b.version);
    expect(a.buildings.length).toBe(b.buildings.length);
    expect(a.buildings[0]).toEqual(b.buildings[0]);
    expect(a.parking).toEqual(b.parking);
  });

  it('produces a different layout for a different seed', () => {
    const a = generateCity(1);
    const b = generateCity(2);
    expect(a.version).not.toBe(b.version);
  });

  it('caches layouts by seed', () => {
    expect(getCity(777)).toBe(getCity(777));
  });

  it('spawns are clear of colliders', () => {
    const layout = generateCity();
    expect(layout.spawns.length).toBeGreaterThan(0);
    for (const spawn of layout.spawns) {
      expect(isPositionFree(layout, spawn.x, spawn.z, 0.8)).toBe(true);
    }
  });

  it('every building has a matching collider covering its footprint', () => {
    const layout = generateCity();
    for (const building of layout.buildings) {
      const box = layout.colliders.find(
        (candidate) =>
          Math.abs((candidate.minX + candidate.maxX) / 2 - building.x) < 0.01 &&
          Math.abs((candidate.minZ + candidate.maxZ) / 2 - building.z) < 0.01,
      );
      expect(box).toBeDefined();
      expect(box!.maxY).toBeCloseTo(building.h, 5);
    }
  });

  it('no longer fences the map with four boundary walls', () => {
    for (const seed of [1337, 4242, 99]) {
      const layout = generateCity(seed);
      // The asteroid coast replaced the AABB walls, so every collider is a
      // building footprint now.
      expect(layout.colliders).toHaveLength(layout.buildings.length);
      const outer = layout.size / 2 + 12;
      for (const box of layout.colliders) {
        expect(Math.abs(box.minX)).toBeLessThan(outer);
        expect(Math.abs(box.maxX)).toBeLessThan(outer);
        expect(Math.abs(box.minZ)).toBeLessThan(outer);
        expect(Math.abs(box.maxZ)).toBeLessThan(outer);
      }
    }
  });

  it('exposes spawn and POI ground height for the vertical sim', () => {
    const layout = generateCity();
    expect(layout.spawns.every((spawn) => spawn.y === 0)).toBe(true);
    expect(layout.pois.every((poi) => poi.y === 0)).toBe(true);
  });

  it('keeps parked cars on the road and out of buildings', () => {
    const layout = generateCity();
    expect(layout.parking.length).toBeGreaterThan(0);
    expect(layout.parking.length).toBeLessThanOrEqual(MAX_VEHICLES);
    for (const spot of layout.parking) {
      const insideBuilding = layout.buildings.some((building) =>
        pointInsideAabb(spot.x, spot.z, {
          minX: building.x - building.w / 2,
          maxX: building.x + building.w / 2,
          minZ: building.z - building.d / 2,
          maxZ: building.z + building.d / 2,
          minY: 0,
          maxY: building.h,
        }),
      );
      expect(insideBuilding).toBe(false);
    }
  });

  it('generates deterministic POIs for ammu-nation, pay-n-spray, robbery, and delivery', () => {
    const a = generateCity(1337);
    const b = generateCity(1337);
    expect(a.pois).toEqual(b.pois);
    expect(a.pois.filter((p) => p.kind === 'ammu').length).toBe(2);
    expect(a.pois.filter((p) => p.kind === 'spray').length).toBe(2);
    expect(a.pois.filter((p) => p.kind === 'robbery').length).toBe(3);
    expect(a.pois.filter((p) => p.kind === 'delivery').length).toBe(2);
  });

  it('places two LS Customs garages clear of colliders', () => {
    const layout = generateCity(1337);
    const customs = layout.pois.filter((p) => p.kind === 'customs');
    expect(customs.length).toBe(2);
    for (const poi of customs) {
      expect(isPositionFree(layout, poi.x, poi.z, 0.8)).toBe(true);
      expect(poi.radius).toBeGreaterThan(3);
    }
  });

  it('places five uniquely priced safehouses clear of buildings', () => {
    for (const seed of [1337, 4242, 99, 555]) {
      const layout = generateCity(seed);
      const safehouses = layout.pois.filter((p) => p.kind === 'safehouse');
      expect(safehouses).toHaveLength(SAFEHOUSE_CONFIG.count);

      const prices = safehouses.map((p) => p.price);
      expect(new Set(prices).size).toBe(safehouses.length);
      for (const price of prices) {
        expect(price).toBeGreaterThanOrEqual(SAFEHOUSE_CONFIG.prices[0]);
        expect(price).toBeLessThanOrEqual(SAFEHOUSE_CONFIG.prices[SAFEHOUSE_CONFIG.prices.length - 1]);
      }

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

  it('keeps POI ids unique after adding safehouses', () => {
    const layout = generateCity(1337);
    const ids = layout.pois.map((poi) => poi.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('places two banks and two fences clear of colliders', () => {
    for (const seed of [1337, 4242, 99]) {
      const layout = generateCity(seed);
      const banks = layout.pois.filter((poi) => poi.kind === 'bank');
      const fences = layout.pois.filter((poi) => poi.kind === 'fence');
      expect(banks).toHaveLength(2);
      expect(fences).toHaveLength(2);

      for (const poi of [...banks, ...fences]) {
        expect(poi.radius).toBe(poi.kind === 'bank' ? HEISTS.bankRadius : HEISTS.fenceRadius);
        expect(isPositionFree(layout, poi.x, poi.z, 0.5)).toBe(true);
        expect(Math.abs(poi.x)).toBeLessThan(layout.size / 2);
        expect(Math.abs(poi.z)).toBeLessThan(layout.size / 2);
      }

      const ids = layout.pois.map((poi) => poi.id);
      expect(new Set(ids).size).toBe(ids.length);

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
      expect(Math.abs(board.x)).toBeLessThan(layout.size / 2);
      expect(Math.abs(board.z)).toBeLessThan(layout.size / 2);
      // The board must stay reachable: no other POI overlaps its ring.
      for (const poi of layout.pois) {
        if (poi.id === board.id) continue;
        expect(Math.hypot(poi.x - board.x, poi.z - board.z)).toBeGreaterThanOrEqual(24);
      }
      expect(new Set(layout.pois.map((poi) => poi.id)).size).toBe(layout.pois.length);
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
      expect(Math.abs(casino.x)).toBeLessThan(layout.size / 2);
      expect(Math.abs(casino.z)).toBeLessThan(layout.size / 2);
      for (const poi of layout.pois) {
        if (poi.id === casino.id) continue;
        expect(Math.hypot(poi.x - casino.x, poi.z - casino.z)).toBeGreaterThanOrEqual(24);
      }
      expect(new Set(layout.pois.map((poi) => poi.id)).size).toBe(layout.pois.length);
    }
  });

  it('paints helipads on open ground clear of buildings', () => {    for (const seed of [1337, 4242, 99]) {
      const layout = generateCity(seed);
      expect(layout.helipads.length).toBeGreaterThanOrEqual(2);
      expect(layout.helipads.length).toBeLessThanOrEqual(3);
      const pads = layout.pois.filter((poi) => poi.kind === 'helipad');
      expect(pads).toHaveLength(layout.helipads.length);
      for (const pad of layout.helipads) {
        expect(isPositionFree(layout, pad.x, pad.z, pad.radius + 1)).toBe(true);
        expect(pad.radius).toBeGreaterThan(4);
        expect(pad.type).toBe('heli');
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
});
