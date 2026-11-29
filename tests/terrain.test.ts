import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TERRAIN_SEED,
  TERRAIN_M,
  TERRAIN_VERSION,
  generateTerrain,
  heightAt,
  isLand,
  slopeAt,
} from '../shared/terrain';

const terrain = generateTerrain(DEFAULT_TERRAIN_SEED);

describe('generateTerrain', () => {
  it('builds a heightfield with the planned dimensions and metadata', () => {
    expect(terrain.seed).toBe(DEFAULT_TERRAIN_SEED);
    expect(terrain.version).toBe(TERRAIN_VERSION);
    expect(terrain.half).toBe(TERRAIN_M.half);
    expect(terrain.res).toBe(TERRAIN_M.res);
    expect(terrain.n).toBe(Math.floor((TERRAIN_M.half * 2) / TERRAIN_M.res) + 1);
    expect(terrain.heights).toHaveLength(terrain.n * terrain.n);
    expect(terrain.land).toHaveLength(terrain.n * terrain.n);
    expect(terrain.coast.length).toBeGreaterThan(360);
  });

  it('is deterministic per seed', () => {
    const again = generateTerrain(DEFAULT_TERRAIN_SEED);
    expect(again.n).toBe(terrain.n);
    expect(again.coast[0]).toEqual(terrain.coast[0]);
    let mismatches = 0;
    for (let i = 0; i < terrain.heights.length; i++) {
      if (again.heights[i] !== terrain.heights[i] || again.land[i] !== terrain.land[i]) {
        mismatches++;
      }
    }
    expect(mismatches).toBe(0);
  });

  it('produces different terrain for a different seed', () => {
    const other = generateTerrain(DEFAULT_TERRAIN_SEED + 1);
    let differing = 0;
    for (let i = 0; i < terrain.heights.length; i++) {
      if (Math.abs(terrain.heights[i] - other.heights[i]) > 0.01) differing++;
    }
    expect(differing).toBeGreaterThan(terrain.heights.length * 0.05);
  });

  it('keeps the land fraction inside the planned 45–55% band', () => {
    let landCells = 0;
    for (let i = 0; i < terrain.land.length; i++) if (terrain.land[i] === 255) landCells++;
    const fraction = landCells / terrain.land.length;
    expect(fraction).toBeGreaterThanOrEqual(0.45);
    expect(fraction).toBeLessThanOrEqual(0.55);
  });

  it('keeps the height range within the plausible asteroid band', () => {
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < terrain.heights.length; i++) {
      const h = terrain.heights[i];
      if (h < min) min = h;
      if (h > max) max = h;
    }
    expect(min).toBeLessThan(-30);
    expect(min).toBeGreaterThan(TERRAIN_M.voidFloor);
    expect(max).toBeGreaterThan(100);
    expect(max).toBeLessThan(220);
  });
});

describe('heightAt', () => {
  it('is exactly zero across the whole downtown plateau', () => {
    for (let z = -700; z <= 700; z += 23) {
      for (let x = -700; x <= 700; x += 23) {
        if (Math.hypot(x, z) > TERRAIN_M.cityDisc) continue;
        expect(heightAt(terrain, x, z)).toBe(0);
      }
    }
  });

  it('matches the stored value at all four corners of every grid cell', () => {
    const n = terrain.n;
    const res = terrain.res;
    const half = terrain.half;
    const probes: Array<[number, number]> = [
      [12, 34],
      [90, 181],
      [200, 250],
    ];
    for (const [ix, iz] of probes) {
      const x = ix * res - half;
      const z = iz * res - half;
      const row = iz * n + ix;
      expect(heightAt(terrain, x, z)).toBeCloseTo(terrain.heights[row], 4);
      expect(heightAt(terrain, x + res, z)).toBeCloseTo(terrain.heights[row + 1], 4);
      expect(heightAt(terrain, x, z + res)).toBeCloseTo(terrain.heights[row + n], 4);
      expect(heightAt(terrain, x + res, z + res)).toBeCloseTo(
        terrain.heights[row + n + 1],
        4,
      );
    }
  });

  it('interpolates bilinearly to the area-weighted corners', () => {
    const n = terrain.n;
    const res = terrain.res;
    const half = terrain.half;
    // Pick a cell whose four corners differ, so a wrong weight is visible.
    let ix = -1;
    let iz = -1;
    for (let j = 40; j < n - 40 && ix < 0; j++) {
      for (let i = 40; i < n - 40; i++) {
        const row = j * n + i;
        const hs = [
          terrain.heights[row],
          terrain.heights[row + 1],
          terrain.heights[row + n],
          terrain.heights[row + n + 1],
        ];
        if (Math.max(...hs) - Math.min(...hs) > 4) {
          ix = i;
          iz = j;
          break;
        }
      }
    }
    expect(ix).toBeGreaterThanOrEqual(0);

    const row = iz * n + ix;
    const h00 = terrain.heights[row];
    const h10 = terrain.heights[row + 1];
    const h01 = terrain.heights[row + n];
    const h11 = terrain.heights[row + n + 1];
    const tx = 0.25;
    const tz = 0.75;
    const expected = (h00 * (1 - tx) + h10 * tx) * (1 - tz) + (h01 * (1 - tx) + h11 * tx) * tz;
    const x = ix * res - half + res * tx;
    const z = iz * res - half + res * tz;
    expect(heightAt(terrain, x, z)).toBeCloseTo(expected, 4);
  });

  it('clamps out-of-frame samples to the nearest edge row', () => {
    const far = terrain.half * 3;
    expect(heightAt(terrain, far, far)).toBeCloseTo(
      terrain.heights[terrain.n * terrain.n - 1],
      4,
    );
  });
});

describe('isLand', () => {
  it('treats the downtown core as solid ground', () => {
    expect(isLand(terrain, 0, 0)).toBe(true);
    expect(isLand(terrain, 600, -400)).toBe(true);
  });

  it('rejects points outside the asteroid frame', () => {
    const out = terrain.half * 2;
    expect(isLand(terrain, out, out)).toBe(false);
    expect(isLand(terrain, -out, 0)).toBe(false);
  });

  it('rejects the open void beyond the coastline', () => {
    let voidSamples = 0;
    for (let i = 0; i < 64; i++) {
      const angle = (i / 64) * Math.PI * 2;
      if (!isLand(terrain, Math.cos(angle) * 1435, Math.sin(angle) * 1435)) voidSamples++;
    }
    expect(voidSamples).toBeGreaterThan(8);
  });

  it('agrees with the stored mask under neighbour sampling', () => {
    const n = terrain.n;
    const res = terrain.res;
    const half = terrain.half;
    let disagreements = 0;
    for (let iz = 1; iz < n - 1; iz += 11) {
      for (let ix = 1; ix < n - 1; ix += 11) {
        const x = ix * res - half;
        const z = iz * res - half;
        const stored = terrain.land[iz * n + ix] === 255;
        if (stored && !isLand(terrain, x, z)) disagreements++;
      }
    }
    expect(disagreements).toBe(0);
  });
});

describe('slopeAt', () => {
  it('reports a flat surface inside the plateau', () => {
    const slope = slopeAt(terrain, 0, 0);
    expect(slope.dx).toBeCloseTo(0);
    expect(slope.dz).toBeCloseTo(0);
    expect(slope.deg).toBeCloseTo(0);
  });

  it('finds at least 60% of the central 1600 m walkable at under 6°', () => {
    let total = 0;
    let flat = 0;
    for (let z = -800; z <= 800; z += 16) {
      for (let x = -800; x <= 800; x += 16) {
        total++;
        if (slopeAt(terrain, x, z).deg < 6) flat++;
      }
    }
    expect(flat / total).toBeGreaterThanOrEqual(0.6);
  });

  it('detects a steep wall around the impact crater', () => {
    let steepest = 0;
    for (let d = 250; d <= 420; d += 8) {
      for (let a = 0; a < Math.PI * 2; a += 0.05) {
        const deg = slopeAt(terrain, 520 + Math.cos(a) * d, 640 + Math.sin(a) * d).deg;
        if (deg > steepest) steepest = deg;
      }
    }
    expect(steepest).toBeGreaterThan(30);
  });
});

describe('asteroid silhouette', () => {
  it('has a wavy coastline rather than a circle', () => {
    const radii = terrain.coast.map((p) => Math.hypot(p.x, p.z));
    const min = Math.min(...radii);
    const max = Math.max(...radii);
    expect(max - min).toBeGreaterThan(120);
  });

  it('carves at least two distinct bays into the coast', () => {
    const radii = terrain.coast.map((p) => Math.hypot(p.x, p.z));
    const max = Math.max(...radii);
    let bays = 0;
    for (let i = 0; i < radii.length; i++) {
      const prev = radii[(i + radii.length - 1) % radii.length];
      const next = radii[(i + 1) % radii.length];
      if (radii[i] < prev && radii[i] < next && radii[i] < max - 80) bays++;
    }
    expect(bays).toBeGreaterThanOrEqual(2);
  });

  it('keeps the crater floor below the surrounding plain', () => {
    const floor = heightAt(terrain, 520 + 120, 640);
    const rim = heightAt(terrain, 520 + 300 * 1.2, 640);
    expect(rim).toBeGreaterThan(floor);
  });
});
