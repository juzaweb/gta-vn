import { DISTRICTS, VEHICLE_RAMP, WORLD } from '../config';
import type { VehicleType } from '../config';
import { makeAabb, pointInsideAabb } from '../math';
import type { Aabb } from '../math';
import type { TerrainData } from '../terrain';
import { heightAt, isLand } from '../terrain';
import type { ColliderGrid } from '../sim/colliderGrid';
import { addStaircase } from '../sim/world';
import { districtAt } from './districts';
import { ARCHETYPE_MIX, BLOCK_MIX, BUILDING_COLORS, CONTAINER_COLORS } from './types';
import type { Archetype, Building, CityBlock, ParkingSpot, Tree } from './types';

/** Riser height shared with the walk-up and wheel-ramp thresholds. */
export const STAIR_RISE = VEHICLE_RAMP.stepHeight;

export interface Lot {
  x: number;
  z: number;
  w: number;
  d: number;
}

/** Everything a block kit writes into while it builds. */
export interface BuildSink {
  terrain: TerrainData;
  buildings: Building[];
  colliders: Aabb[];
}

/** Lowest terrain height under an axis-aligned footprint. */
export function minCorner(
  terrain: TerrainData,
  x: number,
  z: number,
  w: number,
  d: number,
): number {
  const hx = w / 2;
  const hz = d / 2;
  return Math.min(
    heightAt(terrain, x - hx, z - hz),
    heightAt(terrain, x + hx, z - hz),
    heightAt(terrain, x - hx, z + hz),
    heightAt(terrain, x + hx, z + hz),
  );
}

/** True when no collider overlaps the point within `radius`. */
export function spaceIsFree(
  grid: ColliderGrid,
  x: number,
  z: number,
  radius: number,
): boolean {
  const boxes = grid.query(x, z, radius);
  return !boxes.some((box) => pointInsideAabb(x, z, box, radius));
}

export function pickWeighted<T>(  rng: () => number,
  entries: ReadonlyArray<readonly [T, number]>,
): T {
  let roll = rng();
  for (const [value, weight] of entries) {
    roll -= weight;
    if (roll <= 0) return value;
  }
  return entries[entries.length - 1][0];
}

function pickVehicleType(rng: () => number): VehicleType {
  const roll = rng();
  if (roll < 0.55) return 'sedan';
  if (roll < 0.82) return 'sport';
  return 'truck';
}

export function subdivide(
  rng: () => number,
  rect: Lot,
  depth: number,
  maxDepth: number,
  minSize: number,
  out: Lot[],
): void {
  const canX = rect.w >= minSize * 2 + 3;
  const canZ = rect.d >= minSize * 2 + 3;
  if (depth >= maxDepth || (!canX && !canZ)) {
    out.push(rect);
    return;
  }
  const gap = 2.5;
  const alongX = canX && (!canZ || rect.w >= rect.d);
  const t = 0.4 + rng() * 0.2;
  if (alongX) {
    const total = rect.w - gap;
    const w1 = total * t;
    const w2 = total - w1;
    if (w1 < minSize || w2 < minSize) {
      out.push(rect);
      return;
    }
    subdivide(rng, { x: rect.x - rect.w / 2 + w1 / 2, z: rect.z, w: w1, d: rect.d }, depth + 1, maxDepth, minSize, out);
    subdivide(rng, { x: rect.x + rect.w / 2 - w2 / 2, z: rect.z, w: w2, d: rect.d }, depth + 1, maxDepth, minSize, out);
    return;
  }
  const total = rect.d - gap;
  const d1 = total * t;
  const d2 = total - d1;
  if (d1 < minSize || d2 < minSize) {
    out.push(rect);
    return;
  }
  subdivide(rng, { x: rect.x, z: rect.z - rect.d / 2 + d1 / 2, w: rect.w, d: d1 }, depth + 1, maxDepth, minSize, out);
  subdivide(rng, { x: rect.x, z: rect.z + rect.d / 2 - d2 / 2, w: rect.w, d: d2 }, depth + 1, maxDepth, minSize, out);
}

function addBuilding(
  sink: BuildSink,
  x: number,
  z: number,
  w: number,
  d: number,
  h: number,
  color: number,
): void {
  if (w < 3 || d < 3 || h < 1) return;
  const y = minCorner(sink.terrain, x, z, w, d);
  sink.buildings.push({ x, z, w, d, h, color, y });
  sink.colliders.push(makeAabb(x, z, w, d, h, y));
}

/** Taller towards the downtown core, so the skyline reads from anywhere. */
function coreBoost(x: number, z: number): number {
  const distance = Math.hypot(x, z);
  return Math.max(0, 1 - distance / (DISTRICTS.downtownRadius + 120)) * 34;
}

function buildLot(rng: () => number, sink: BuildSink, archetype: Archetype, lot: Lot): void {
  const color = (): number => BUILDING_COLORS[Math.floor(rng() * BUILDING_COLORS.length)];
  switch (archetype) {
    case 'tower':
      addBuilding(sink, lot.x, lot.z, lot.w - 1.8, lot.d - 1.8, Math.round(12 + rng() * 14 + coreBoost(lot.x, lot.z)), color());
      return;
    case 'plaza':
      if (rng() < 0.62) return;
      addBuilding(sink, lot.x, lot.z, Math.min(lot.w - 2, 12), Math.min(lot.d - 2, 10), Math.round(5 + rng() * 6), color());
      return;
    case 'rowhouse': {
      const along = lot.w >= lot.d;
      const span = along ? lot.w : lot.d;
      const parts = 3 + Math.floor(rng() * 3);
      const each = (span - (parts - 1) * 0.5) / parts;
      if (each < 5) {
        addBuilding(sink, lot.x, lot.z, lot.w - 1.6, lot.d - 1.6, 7 + Math.round(rng() * 6), color());
        return;
      }
      for (let i = 0; i < parts; i++) {
        const offset = -span / 2 + each / 2 + i * (each + 0.5);
        addBuilding(
          sink,
          along ? lot.x + offset : lot.x,
          along ? lot.z : lot.z + offset,
          along ? each : lot.w - 1.6,
          along ? lot.d - 1.6 : each,
          6 + Math.round(rng() * 7),
          color(),
        );
      }
      return;
    }
    case 'market': {
      const stalls = 2 + Math.floor(rng() * 3);
      for (let i = 0; i < stalls; i++) {
        addBuilding(
          sink,
          lot.x + (rng() - 0.5) * Math.max(0, lot.w - 8),
          lot.z + (rng() - 0.5) * Math.max(0, lot.d - 8),
          Math.min(5.5, lot.w - 2),
          Math.min(4.5, lot.d - 2),
          3 + Math.round(rng() * 2.5),
          color(),
        );
      }
      return;
    }
    case 'courtyard': {
      const t = Math.max(4, Math.min(lot.w, lot.d) * 0.26);
      const h = (): number => 8 + Math.round(rng() * 10);
      addBuilding(sink, lot.x, lot.z - lot.d / 2 + t / 2, lot.w - 1.6, t, h(), color());
      addBuilding(sink, lot.x, lot.z + lot.d / 2 - t / 2, lot.w - 1.6, t, h(), color());
      const sideD = lot.d - t * 2 - 1;
      if (sideD >= 4) {
        addBuilding(sink, lot.x - lot.w / 2 + t / 2, lot.z, t, sideD, h(), color());
        addBuilding(sink, lot.x + lot.w / 2 - t / 2, lot.z, t, sideD, h(), color());
      }
      return;
    }
    case 'housing': {
      const count = 2 + Math.floor(rng() * 2);
      for (let i = 0; i < count; i++) {
        addBuilding(
          sink,
          lot.x + (rng() - 0.5) * Math.max(0, lot.w - 12),
          lot.z + (rng() - 0.5) * Math.max(0, lot.d - 12),
          Math.min(13, lot.w - 1.8),
          Math.min(12, lot.d - 1.8),
          6 + Math.round(rng() * 8),
          color(),
        );
      }
      return;
    }
    case 'warehouse':
      addBuilding(sink, lot.x, lot.z, lot.w - 1.4, lot.d - 1.4, 5 + Math.round(rng() * 5), color());
      return;
    case 'container_yard': {
      const cols = Math.max(1, Math.floor((lot.w - 2) / 3.4));
      const rows = Math.max(1, Math.floor((lot.d - 2) / 7));
      const count = Math.min(18, cols * rows);
      for (let i = 0; i < count; i++) {
        addBuilding(
          sink,
          lot.x - ((cols - 1) * 3.4) / 2 + (i % cols) * 3.4,
          lot.z - ((rows - 1) * 7) / 2 + Math.floor(i / cols) * 7,
          2.6,
          6,
          2.6 + rng() * 0.6,
          CONTAINER_COLORS[Math.floor(rng() * CONTAINER_COLORS.length)],
        );
      }
    }
  }
}

/** Turns one grid cell into a block: kind, archetype, lots and park trees. */
export function buildBlock(
  rng: () => number,
  sink: BuildSink,
  trees: Tree[],
  x: number,
  z: number,
): CityBlock {
  const { blockSize, sidewalk } = WORLD;
  const district = districtAt(x, z, sink.terrain);
  const mix = BLOCK_MIX[district];
  const roll = rng();
  const kind: CityBlock['kind'] =
    roll < mix.build ? 'build' : roll < mix.build + mix.park ? 'park' : 'lot';
  const block: CityBlock = { x, z, w: blockSize, d: blockSize, kind, district };
  if (kind === 'build') {
    const archetype = pickWeighted(rng, ARCHETYPE_MIX[district]);
    block.archetype = archetype;
    const inner = blockSize - sidewalk * 2;
    const lots: Lot[] = [];
    const depth = district === 'downtown' ? 4 : district === 'commercial' ? 3 : 2;
    const minSize = district === 'downtown' ? 9 : 13;
    subdivide(rng, { x: 0, z: 0, w: inner, d: inner }, 0, depth, minSize, lots);
    for (const lot of lots) {
      if (rng() < 0.06) continue;
      buildLot(rng, sink, archetype, { x: x + lot.x, z: z + lot.z, w: lot.w, d: lot.d });
    }
    return block;
  }
  if (kind === 'park') {
    const count = 7 + Math.floor(rng() * 8);
    for (let t = 0; t < count; t++) {
      const tx = x + (rng() - 0.5) * (blockSize - sidewalk * 4);
      const tz = z + (rng() - 0.5) * (blockSize - sidewalk * 4);
      if (!isLand(sink.terrain, tx, tz)) continue;
      trees.push({ x: tx, z: tz, scale: 0.8 + rng() * 0.7, y: heightAt(sink.terrain, tx, tz) });
    }
  }
  return block;
}

export function addParking(
  rng: () => number,
  terrain: TerrainData,
  grid: ColliderGrid,
  blockX: number,
  blockZ: number,
  blockSize: number,
  parking: ParkingSpot[],
): void {
  const half = blockSize / 2;
  const curb = 2.6;
  const margin = 8;
  const offset = half + curb;
  const sides = [
    { side: 'north', chance: 0.55 },
    { side: 'south', chance: 0.55 },
    { side: 'west', chance: 0.45 },
    { side: 'east', chance: 0.45 },
  ] as const;
  for (const entry of sides) {
    if (rng() > entry.chance) continue;
    const count = 1 + (rng() < 0.25 ? 1 : 0);
    for (let k = 0; k < count; k++) {
      const along = (rng() - 0.5) * (blockSize - margin * 2);
      const type = pickVehicleType(rng);
      const spot =
        entry.side === 'north'
          ? { x: blockX + along, z: blockZ - offset, yaw: Math.PI / 2, type }
          : entry.side === 'south'
            ? { x: blockX + along, z: blockZ + offset, yaw: Math.PI / 2, type }
            : entry.side === 'west'
              ? { x: blockX - offset, z: blockZ + along, yaw: 0, type }
              : { x: blockX + offset, z: blockZ + along, yaw: 0, type };
      if (!isLand(terrain, spot.x, spot.z)) continue;
      if (!spaceIsFree(grid, spot.x, spot.z, 0.2)) continue;
      if (parking.some((other) => Math.hypot(other.x - spot.x, other.z - spot.z) < 7)) continue;
      const w = spot.yaw === 0 ? 2.4 : 5.2;
      const d = spot.yaw === 0 ? 5.2 : 2.4;
      parking.push({ ...spot, y: minCorner(terrain, spot.x, spot.z, w, d) });
    }
  }
}

/**
 * Fire escape from the street to a roof. Uses the shared `addStaircase` helper,
 * so every riser is walkable and rollable exactly like the rest of the sim.
 */
export function addRoofStairs(
  grid: ColliderGrid,
  colliders: Aabb[],
  building: Building,
): Aabb[] {
  const rise = building.h;
  if (rise < 4 || rise > 26) return [];
  const candidates: Array<{ x: number; z: number; yaw: number }> = [
    { x: building.x + building.w / 2 + 1.4, z: building.z + building.d / 2 - 3, yaw: Math.PI },
    { x: building.x - building.w / 2 - 1.4, z: building.z - building.d / 2 + 3, yaw: 0 },
    { x: building.x + building.w / 2 - 3, z: building.z + building.d / 2 + 1.4, yaw: -Math.PI / 2 },
    { x: building.x - building.w / 2 + 3, z: building.z - building.d / 2 - 1.4, yaw: Math.PI / 2 },
  ];
  for (const spot of candidates) {
    const run = (rise / STAIR_RISE) * 0.8;
    const mx = spot.x - Math.sin(spot.yaw) * run * 0.5;
    const mz = spot.z - Math.cos(spot.yaw) * run * 0.5;
    // Only the base of the run and its midpoint must be clear; a stair rising
    // against a wall is fine once the first tread fits.
    if (!spaceIsFree(grid, spot.x, spot.z, 1.2)) continue;
    if (!spaceIsFree(grid, mx, mz, 1.0)) continue;
    const created = addStaircase(colliders, spot.x, spot.z, spot.yaw, 0, rise, 2.4);
    for (const box of created) grid.insert(box);
    if (created.length > 0) return created;
  }
  return [];
}
