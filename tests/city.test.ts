import { describe, expect, it } from 'vitest';
import { generateCity, getCity, isPositionFree } from '../shared/city';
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

  it('keeps parked cars on the road and out of buildings', () => {
    const layout = generateCity();
    expect(layout.parking.length).toBeGreaterThan(0);
    expect(layout.parking.length).toBeLessThanOrEqual(48);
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
});
