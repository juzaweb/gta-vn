import { MAX_VEHICLES, WORLD } from './config';
import type { VehicleType } from './config';
import { makeAabb, pointInsideAabb } from './math';
import type { Aabb } from './math';
import { hashString, mulberry32 } from './rng';

export interface CityBlock {
  x: number;
  z: number;
  w: number;
  d: number;
  kind: 'build' | 'park' | 'lot';
}

export interface Building {
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  color: number;
}

export interface Tree {
  x: number;
  z: number;
  scale: number;
}

export interface ParkingSpot {
  x: number;
  z: number;
  yaw: number;
  type: VehicleType;
}

export interface SpawnPoint {
  x: number;
  z: number;
}

export interface CityLayout {
  seed: number;
  version: string;
  size: number;
  pitch: number;
  roadWidth: number;
  blockSize: number;
  sidewalk: number;
  blocksX: number;
  blocksZ: number;
  blocks: CityBlock[];
  buildings: Building[];
  trees: Tree[];
  colliders: Aabb[];
  spawns: SpawnPoint[];
  parking: ParkingSpot[];
}

const BUILDING_COLORS = [
  0x8d99a6, 0xa3a8a0, 0x7d8894, 0x9a8f82, 0x6f7b87, 0xb0a89a, 0x8a7f76, 0x5f6b75,
  0xa39b8f, 0x77808c, 0x94897c, 0x6a737d,
];

interface Lot {
  x: number;
  z: number;
  w: number;
  d: number;
}

function subdivide(rng: () => number, rect: Lot, depth: number, out: Lot[]): void {
  const minSize = 13;
  const canX = rect.w >= minSize * 2 + 3;
  const canZ = rect.d >= minSize * 2 + 3;
  if (depth >= 2 || (!canX && !canZ)) {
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
    subdivide(rng, { x: rect.x - rect.w / 2 + w1 / 2, z: rect.z, w: w1, d: rect.d }, depth + 1, out);
    subdivide(rng, { x: rect.x + rect.w / 2 - w2 / 2, z: rect.z, w: w2, d: rect.d }, depth + 1, out);
  } else {
    const total = rect.d - gap;
    const d1 = total * t;
    const d2 = total - d1;
    if (d1 < minSize || d2 < minSize) {
      out.push(rect);
      return;
    }
    subdivide(rng, { x: rect.x, z: rect.z - rect.d / 2 + d1 / 2, w: rect.w, d: d1 }, depth + 1, out);
    subdivide(rng, { x: rect.x, z: rect.z + rect.d / 2 - d2 / 2, w: rect.w, d: d2 }, depth + 1, out);
  }
}

function pickVehicleType(rng: () => number): VehicleType {
  const roll = rng();
  if (roll < 0.55) return 'sedan';
  if (roll < 0.82) return 'sport';
  return 'truck';
}

function addParking(
  rng: () => number,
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
    { side: 'north', axis: 'x' as const, chance: 0.55 },
    { side: 'south', axis: 'x' as const, chance: 0.55 },
    { side: 'west', axis: 'z' as const, chance: 0.45 },
    { side: 'east', axis: 'z' as const, chance: 0.45 },
  ];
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
      const crowded = parking.some(
        (other) => Math.hypot(other.x - spot.x, other.z - spot.z) < 7,
      );
      if (!crowded) parking.push(spot);
    }
  }
}

export function generateCity(seed: number = WORLD.seed): CityLayout {
  const rng = mulberry32(seed);
  const { blocksX, blocksZ, blockSize, roadWidth } = WORLD;
  const pitch = blockSize + roadWidth;
  const size = blocksX * pitch;
  const half = size / 2;
  const inset = WORLD.sidewalk;

  const blocks: CityBlock[] = [];
  const buildings: Building[] = [];
  const trees: Tree[] = [];
  const colliders: Aabb[] = [];
  const parking: ParkingSpot[] = [];

  const centralCars: Array<[number, number, number, VehicleType]> = [
    [6, 32, 0, 'sedan'],
    [-6, 32, 0, 'sport'],
    [6, -32, 0, 'truck'],
    [-6, -32, 0, 'sedan'],
    [32, 6, Math.PI / 2, 'sport'],
    [32, -6, Math.PI / 2, 'sedan'],
    [-32, -6, Math.PI / 2, 'sedan'],
    [-32, 6, Math.PI / 2, 'truck'],
  ];
  for (const [x, z, yaw, type] of centralCars) {
    parking.push({ x, z, yaw, type });
  }

  for (let i = 0; i < blocksX; i++) {
    for (let j = 0; j < blocksZ; j++) {
      const x = -half + i * pitch + roadWidth / 2 + blockSize / 2;
      const z = -half + j * pitch + roadWidth / 2 + blockSize / 2;
      const roll = rng();
      const kind: CityBlock['kind'] = roll < 0.1 ? 'park' : roll < 0.2 ? 'lot' : 'build';
      blocks.push({ x, z, w: blockSize, d: blockSize, kind });

      if (kind === 'build') {
        const inner = blockSize - inset * 2;
        const lots: Lot[] = [];
        subdivide(rng, { x: 0, z: 0, w: inner, d: inner }, 0, lots);
        for (const lot of lots) {
          if (rng() < 0.08) continue;
          const w = lot.w - 1.6;
          const d = lot.d - 1.6;
          if (w < 6 || d < 6) continue;
          const bx = x + lot.x;
          const bz = z + lot.z;
          const distance = Math.hypot(bx, bz);
          const boost = Math.max(0, 1 - distance / 190) * 26;
          const h = Math.round(8 + rng() * 16 + boost);
          const color = BUILDING_COLORS[Math.floor(rng() * BUILDING_COLORS.length)];
          buildings.push({ x: bx, z: bz, w, d, h, color });
          colliders.push(makeAabb(bx, bz, w, d, h));
        }
      } else if (kind === 'park') {
        const count = 7 + Math.floor(rng() * 8);
        for (let t = 0; t < count; t++) {
          const tx = x + (rng() - 0.5) * (blockSize - inset * 4);
          const tz = z + (rng() - 0.5) * (blockSize - inset * 4);
          trees.push({ x: tx, z: tz, scale: 0.8 + rng() * 0.7 });
        }
      }

      addParking(rng, x, z, blockSize, parking);
    }
  }

  const wallHeight = 40;
  const outer = half + 12;
  colliders.push(
    makeAabb(0, -outer, size + 40, 8, wallHeight),
    makeAabb(0, outer, size + 40, 8, wallHeight),
    makeAabb(-outer, 0, 8, size + 40, wallHeight),
    makeAabb(outer, 0, 8, size + 40, wallHeight),
  );

  const spawnCandidates: SpawnPoint[] = [
    { x: 4, z: 20 },
    { x: -4, z: -20 },
    { x: 20, z: -4 },
    { x: -20, z: 4 },
    { x: 4, z: -44 },
    { x: 44, z: -4 },
    { x: -4, z: 44 },
    { x: -44, z: 4 },
  ];
  const spawns = spawnCandidates.filter(
    (spawn) => !colliders.some((box) => pointInsideAabb(spawn.x, spawn.z, box, 1.2)),
  );
  if (spawns.length === 0) spawns.push({ x: 0, z: 20 });

  const cappedParking = parking.slice(0, MAX_VEHICLES);

  const signature = [
    seed,
    buildings.length,
    cappedParking.length,
    ...buildings.slice(0, 60).map((b) => `${Math.round(b.x)}:${Math.round(b.z)}:${Math.round(b.h)}`),
  ].join('|');
  const version = hashString(signature).toString(16).padStart(8, '0');

  return {
    seed,
    version,
    size,
    pitch,
    roadWidth,
    blockSize,
    sidewalk: inset,
    blocksX,
    blocksZ,
    blocks,
    buildings,
    trees,
    colliders,
    spawns,
    parking: cappedParking,
  };
}

const cityCache = new Map<number, CityLayout>();

export function getCity(seed: number = WORLD.seed): CityLayout {
  const cached = cityCache.get(seed);
  if (cached) return cached;
  const layout = generateCity(seed);
  cityCache.set(seed, layout);
  return layout;
}

export function findSpawn(layout: CityLayout, index: number): SpawnPoint {
  const spawns = layout.spawns;
  const spawn = spawns[Math.abs(index) % spawns.length];
  return spawn;
}

export function isPositionFree(layout: CityLayout, x: number, z: number, radius: number): boolean {
  if (Math.abs(x) > layout.size / 2 - 2 || Math.abs(z) > layout.size / 2 - 2) return false;
  return !layout.colliders.some((box) => pointInsideAabb(x, z, box, radius));
}
