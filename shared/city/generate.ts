import { DISTRICTS, MAX_VEHICLES, WORLD } from '../config';
import type { VehicleType } from '../config';
import { pointInsideAabb } from '../math';
import type { Aabb } from '../math';
import { hashString, mulberry32 } from '../rng';
import { ColliderGrid } from '../sim/colliderGrid';
import { getTerrain, heightAt, isLand } from '../terrain';
import { addParking, addRoofStairs, buildBlock, spaceIsFree } from './blocks';
import type { BuildSink } from './blocks';
import { generateLandmarks, generatePois, pickHelipads } from './poi';
import { addBridge, addOverpass, addTunnel, findCanyonCrossings, findOverpasses, findTunnels } from './structures';
import { HELIPAD_NAMES } from './types';
import type { CityLayout, CityStructures, PoiKind, PoiPoint, SpawnPoint } from './types';

/** The landmark spots are fixed, so every spawn ring is the same downtown square. */
const SPAWN_CANDIDATES: ReadonlyArray<{ x: number; z: number }> = [
  { x: 4, z: 20 },
  { x: -4, z: -20 },
  { x: 20, z: -4 },
  { x: -20, z: 4 },
  { x: 4, z: -44 },
  { x: 44, z: -4 },
  { x: -4, z: 44 },
  { x: -44, z: 4 },
];

/** Eight hand-placed cars on the downtown crossroads. */
const CENTRAL_CARS: ReadonlyArray<readonly [number, number, number, VehicleType]> = [
  [6, 32, 0, 'sedan'],
  [-6, 32, 0, 'sport'],
  [6, -32, 0, 'truck'],
  [-6, -32, 0, 'sedan'],
  [32, 6, Math.PI / 2, 'sport'],
  [32, -6, Math.PI / 2, 'sedan'],
  [-32, -6, Math.PI / 2, 'sedan'],
  [-32, 6, Math.PI / 2, 'truck'],
];

export function generateCity(seed: number = WORLD.seed): CityLayout {
  const rng = mulberry32(seed);
  const terrain = getTerrain(seed);
  const { blocksX, blocksZ, blockSize, roadWidth } = WORLD;
  const pitch = blockSize + roadWidth;
  const size = blocksX * pitch;
  const half = size / 2;
  const inset = WORLD.sidewalk;

  // Generation-time index; the room builds its own `StepWorld` grid later.
  const grid = new ColliderGrid(32);
  const sink: BuildSink = { terrain, buildings: [], colliders: [] };
  const trees: CityLayout['trees'] = [];
  const blocks: CityLayout['blocks'] = [];
  const parking: CityLayout['parking'] = [];

  for (const [x, z, yaw, type] of CENTRAL_CARS) {
    parking.push({ x, z, yaw, type, y: heightAt(terrain, x, z) });
  }

  for (let i = 0; i < blocksX; i++) {
    for (let j = 0; j < blocksZ; j++) {
      const x = -half + i * pitch + roadWidth / 2 + blockSize / 2;
      const z = -half + j * pitch + roadWidth / 2 + blockSize / 2;
      // Blocks whose centre lies over the void are never built.
      if (!isLand(terrain, x, z)) continue;
      blocks.push(buildBlock(rng, sink, trees, x, z));
    }
  }

  const { colliders, buildings } = sink;
  for (const box of colliders) grid.insert(box);

  // Bridges, overpasses and tunnels are static AABB structures, so the whole
  // vertical sim (`surfaceHeight`, `resolveCircleV`) works without new code.
  // Structures may not be laid through a building, so the generator hands them
  // the same footprint query it uses for POIs.
  const blocked = (bx: number, bz: number, radius: number): boolean =>
    grid
      .query(bx, bz, radius)
      .some((box) => pointInsideAabb(bx, bz, box, radius));
  const structureStart = colliders.length;
  // Galleries first, then the overpasses, and the decks last: each later finder
  // and its drive simulation see every structure already laid, so a bridge ramp
  // can never be laid across an overpass ramp.
  const tunnelBoxes: Aabb[] = [];
  const tunnels = findTunnels(terrain, blocked, colliders);
  for (const site of tunnels) addTunnel(colliders, site, terrain, tunnelBoxes);
  const overpassBoxes: Aabb[] = [];
  const overpasses = findOverpasses(terrain);
  for (const site of overpasses) addOverpass(colliders, site, terrain, overpassBoxes);
  const bridgeBoxes: Aabb[] = [];
  const crossings = findCanyonCrossings(terrain, blocked, colliders);
  for (const site of crossings) addBridge(colliders, site, terrain, bridgeBoxes);
  for (let i = structureStart; i < colliders.length; i++) grid.insert(colliders[i]);

  // Fire escapes: a handful of downtown towers get a walkable route to the roof.
  const downtownTowers = buildings
    .filter(
      (building) =>
        Math.hypot(building.x, building.z) <= DISTRICTS.downtownRadius &&
        building.h >= 6 &&
        building.h <= 26,
    )
    .sort((a, b) => a.h - b.h);
  const stairBoxes: Aabb[] = [];
  let staircases = 0;
  for (const building of downtownTowers) {
    if (staircases >= 6) break;
    const created = addRoofStairs(grid, colliders, building);
    if (created.length === 0) continue;
    staircases++;
    for (const box of created) stairBoxes.push(box);
  }
  const structures: CityStructures = {
    bridges: crossings.length,
    overpasses: overpasses.length,
    tunnels: tunnels.length,
    staircases,
    bridgeBoxes,
    overpassBoxes,
    tunnelBoxes,
    stairBoxes,
    bridgeSites: crossings,
    overpassSites: overpasses,
    tunnelSites: tunnels,
  };

  for (let i = 0; i < blocksX; i++) {
    for (let j = 0; j < blocksZ; j++) {
      const x = -half + i * pitch + roadWidth / 2 + blockSize / 2;
      const z = -half + j * pitch + roadWidth / 2 + blockSize / 2;
      if (!isLand(terrain, x, z)) continue;
      addParking(rng, terrain, grid, x, z, blockSize, parking);
    }
  }

  const pois = generatePois(terrain, grid, blocks, seed);
  const helipads = pickHelipads(terrain, blocks, grid, pois, mulberry32(seed ^ 0x4e11));
  helipads.forEach((pad, i) => {
    pois.push({
      id: pois.length + 1,
      kind: 'helipad',
      name: HELIPAD_NAMES[i] ?? `Bãi Đáp ${i + 1}`,
      x: pad.x,
      z: pad.z,
      y: pad.y,
      yaw: pad.yaw,
      radius: pad.radius,
    });
  });

  const landmarks = generateLandmarks(terrain);

  const spawns: SpawnPoint[] = SPAWN_CANDIDATES.filter(
    (spawn) => isLand(terrain, spawn.x, spawn.z) && spaceIsFree(grid, spawn.x, spawn.z, 1.2),
  ).map((spawn) => ({ ...spawn, y: heightAt(terrain, spawn.x, spawn.z) }));
  if (spawns.length === 0) spawns.push({ x: 0, z: 20, y: heightAt(terrain, 0, 20) });

  const cappedParking = parking.slice(0, MAX_VEHICLES);

  const signature = [
    seed,
    size,
    blocks.length,
    buildings.length,
    cappedParking.length,
    pois.length,
    landmarks.length,
    structures.bridges,
    structures.overpasses,
    structures.tunnels,
    structures.staircases,
    ...blocks.map((b) => `${Math.round(b.x)}:${Math.round(b.z)}:${b.district}:${b.kind}:${b.archetype ?? '-'}`),
    ...pois.map((p) => `${p.kind}:${Math.round(p.x)}:${Math.round(p.z)}`),
    ...landmarks.map((l) => `${l.kind}:${Math.round(l.x)}:${Math.round(l.z)}`),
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
    helipads,
    pois,
    landmarks,
    structures,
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
  return spawns[Math.abs(index) % spawns.length];
}

export function isPositionFree(layout: CityLayout, x: number, z: number, radius: number): boolean {
  if (Math.abs(x) > layout.size / 2 - 2 || Math.abs(z) > layout.size / 2 - 2) return false;
  return !layout.colliders.some((box) => pointInsideAabb(x, z, box, radius));
}

export function findNearestPoi(
  pois: readonly PoiPoint[],
  x: number,
  z: number,
  kind?: PoiKind,
  extraRadius = 0,
): PoiPoint | null {
  let best: PoiPoint | null = null;
  let bestDistSq = Infinity;
  for (const poi of pois) {
    if (kind && poi.kind !== kind) continue;
    const limit = poi.radius + extraRadius;
    const dx = poi.x - x;
    const dz = poi.z - z;
    const d2 = dx * dx + dz * dz;
    if (d2 <= limit * limit && d2 < bestDistSq) {
      bestDistSq = d2;
      best = poi;
    }
  }
  return best;
}
