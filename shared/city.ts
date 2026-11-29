import { BOUNTY, CASINO, HEISTS, MAX_VEHICLES, SAFEHOUSE_CONFIG, WORLD } from './config';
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
  /** Ground height at the spawn; the downtown plateau is flat at 0. */
  y: number;
}

/** A concrete pad with a yellow `H`, where a helicopter waits for a pilot. */
export interface Helipad {
  x: number;
  z: number;
  yaw: number;
  /** Pad radius in metres, matching the painted circle. */
  radius: number;
  type: VehicleType;
}

export type PoiKind =
  | 'ammu'
  | 'spray'
  | 'customs'
  | 'robbery'
  | 'delivery'
  | 'safehouse'
  | 'bank'
  | 'fence'
  | 'bounty'
  | 'casino'
  | 'helipad';

export interface PoiPos {
  x: number;
  z: number;
}

export interface PoiPoint {
  id: number;
  kind: PoiKind;
  name: string;
  x: number;
  z: number;
  /** Ground height at the marker; the downtown plateau is flat at 0. */
  y: number;
  yaw: number;
  radius: number;
  /** Safehouse-only purchase price. */
  price?: number;
  /** Safehouse-only respawn point right outside the door. */
  spawnPos?: PoiPos;
  /** Safehouse-only garage spot that stores one personal vehicle. */
  garagePos?: PoiPos;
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
  helipads: Helipad[];
  pois: PoiPoint[];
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

  // The asteroid coast is the boundary now: no artificial wall colliders.
  // Blocks outside the land mask are pruned by the district pass (P4); the
  // downtown core stays a flat plateau at y = 0.

  const spawnCandidates: SpawnPoint[] = [
    { x: 4, z: 20, y: 0 },
    { x: -4, z: -20, y: 0 },
    { x: 20, z: -4, y: 0 },
    { x: -20, z: 4, y: 0 },
    { x: 4, z: -44, y: 0 },
    { x: 44, z: -4, y: 0 },
    { x: -4, z: 44, y: 0 },
    { x: -44, z: 4, y: 0 },
  ];
  const spawns = spawnCandidates.filter(
    (spawn) => !colliders.some((box) => pointInsideAabb(spawn.x, spawn.z, box, 1.2)),
  );
  if (spawns.length === 0) spawns.push({ x: 0, z: 20, y: 0 });

  const cappedParking = parking.slice(0, MAX_VEHICLES);

  const pois = generatePois(blocks, colliders, size, mulberry32(seed ^ 0x5afe));
  const helipads = pickHelipads(blocks, colliders, pois, size, mulberry32(seed ^ 0x4e11));
  for (let i = 0; i < helipads.length; i++) {
    const pad = helipads[i];
    pois.push({
      id: pois.length + 1,
      kind: 'helipad',
      name: HELIPAD_NAMES[i] ?? `Bãi Đáp ${i + 1}`,
      x: pad.x,
      z: pad.z,
      y: 0,
      yaw: pad.yaw,
      radius: pad.radius,
    });
  }

  const signature = [
    seed,
    buildings.length,
    cappedParking.length,
    pois.length,
    ...pois.map((p) => `${p.kind}:${Math.round(p.x)}:${Math.round(p.z)}`),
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
    helipads,
    pois,
  };
}

const HELIPAD_NAMES = [
  'Bãi Đáp Trung Tâm',
  'Bãi Đáp Cảng',
  'Bãi Đáp Ngoại Ô',
];

const HELIPAD_RADIUS = 7;
const HELIPAD_COUNT = 3;

/** Three open lots, spread across the map, that fit a painted landing pad. */
function pickHelipads(
  blocks: CityBlock[],
  colliders: Aabb[],
  pois: readonly PoiPoint[],
  size: number,
  rng: () => number,
): Helipad[] {
  const lots = blocks.filter((block) => block.kind === 'lot');
  if (lots.length === 0) return [];

  const pool = [...lots].sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z));
  const picked: Helipad[] = [];
  const limit = size / 2 - HELIPAD_RADIUS - 2;
  for (const lot of pool) {
    if (picked.length >= HELIPAD_COUNT) break;
    if (Math.abs(lot.x) > limit || Math.abs(lot.z) > limit) continue;
    const blocked = colliders.some((box) => pointInsideAabb(lot.x, lot.z, box, HELIPAD_RADIUS + 1));
    if (blocked) continue;
    // A shop kiosk or safehouse already standing on this lot wins the spot; the
    // casino keeps its full 24 m clearance so the two beacons never overlap.
    const taken = pois.some((poi) => {
      const gap = poi.kind === 'casino' ? 24 : HELIPAD_RADIUS + poi.radius + 2;
      return Math.hypot(poi.x - lot.x, poi.z - lot.z) < gap;
    });
    if (taken) continue;
    const tooClose = picked.some(
      (pad) => Math.hypot(pad.x - lot.x, pad.z - lot.z) < HELIPAD_RADIUS * 8,
    );
    if (tooClose) continue;
    picked.push({
      x: Math.round(lot.x * 10) / 10,
      z: Math.round(lot.z * 10) / 10,
      yaw: Math.round(rng() * 4) * (Math.PI / 2),
      radius: HELIPAD_RADIUS,
      type: 'heli',
    });
  }
  return picked;
}

interface PoiCandidate {
  x: number;
  z: number;
  yaw: number;
  dist: number;
  kind?: CityBlock['kind'];
}

/** Open spots on parking lots, parks and building fronts. */
function poiCandidates(blocks: CityBlock[], colliders: Aabb[]): PoiCandidate[] {
  const candidates: PoiCandidate[] = [];
  const pushCandidate = (x: number, z: number, yaw: number, kind: CityBlock['kind']) => {
    if (colliders.some((box) => pointInsideAabb(x, z, box, 3.2))) return;
    candidates.push({ x, z, yaw, dist: Math.hypot(x, z), kind });
  };

  for (const b of blocks) {
    if (b.kind === 'lot') {
      pushCandidate(b.x, b.z, 0, b.kind);
      pushCandidate(b.x - 14, b.z + 14, Math.PI / 2, b.kind);
    }
  }
  for (const b of blocks) {
    if (b.kind === 'park') {
      pushCandidate(b.x - b.w * 0.3, b.z - b.d * 0.3, 0, b.kind);
    }
  }
  for (const b of blocks) {
    if (b.kind === 'build') {
      pushCandidate(b.x + b.w * 0.42, b.z, Math.PI / 2, b.kind);
    }
  }
  return candidates;
}

/** Road corners, always clear of buildings — extra supply for safehouse doors. */
function intersectionCandidates(size: number, colliders: Aabb[]): PoiCandidate[] {
  const half = size / 2;
  const pitch = WORLD.blockSize + WORLD.roadWidth;
  const out: PoiCandidate[] = [];
  for (let i = 1; i < WORLD.blocksX; i++) {
    for (let j = 1; j < WORLD.blocksZ; j++) {
      const x = Math.round((-half + i * pitch + WORLD.roadWidth * 0.5) * 10) / 10;
      const z = Math.round((-half + j * pitch + WORLD.roadWidth * 0.5) * 10) / 10;
      if (colliders.some((box) => pointInsideAabb(x, z, box, 3.2))) continue;
      out.push({ x, z, yaw: 0, dist: Math.hypot(x, z) });
    }
  }
  return out;
}

function freeSpot(
  colliders: Aabb[],
  size: number,
  x: number,
  z: number,
  margin: number,
): boolean {
  const limit = size / 2 - 3;
  if (Math.abs(x) > limit || Math.abs(z) > limit) return false;
  return !colliders.some((box) => pointInsideAabb(x, z, box, margin));
}

/** Closest candidate to a target distance from downtown, skipping taken spots. */
function pickNearestTo(
  pool: PoiCandidate[],
  target: number,
  minSeparation: number,
  used: PoiPos[],
  taken: PoiPos[],
): PoiCandidate | null {
  let best: PoiCandidate | null = null;
  let bestScore = Infinity;
  for (const c of pool) {
    if (used.some((u) => Math.hypot(u.x - c.x, u.z - c.z) < minSeparation)) continue;
    if (taken.some((u) => Math.hypot(u.x - c.x, u.z - c.z) < minSeparation)) continue;
    const score = Math.abs(c.dist - target);
    if (score < bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

/** Picks a walkable door spot and a garage spot clear of buildings for a safehouse. */
function safehouseSpots(
  colliders: Aabb[],
  size: number,
  x: number,
  z: number,
  yaw: number,
  radius: number,
): { spawnPos: PoiPos; garagePos: PoiPos } {
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  const rx = Math.cos(yaw);
  const rz = -Math.sin(yaw);
  const spawnOffsets = [
    [fx * (radius + 2.2), fz * (radius + 2.2)],
    [-fx * (radius + 2.2), -fz * (radius + 2.2)],
    [rx * (radius + 2.2), rz * (radius + 2.2)],
    [0, 0],
  ];
  let spawnPos: PoiPos = { x, z };
  for (const [dx, dz] of spawnOffsets) {
    if (freeSpot(colliders, size, x + dx, z + dz, 0.9)) {
      spawnPos = { x: x + dx, z: z + dz };
      break;
    }
  }

  const garageOffsets = [
    [rx * (radius + 3.4), rz * (radius + 3.4)],
    [-rx * (radius + 3.4), -rz * (radius + 3.4)],
    [fx * (radius + 4.2), fz * (radius + 4.2)],
    [0, 0],
  ];
  let garagePos: PoiPos = { x, z };
  for (const [dx, dz] of garageOffsets) {
    if (freeSpot(colliders, size, x + dx, z + dz, 1.6)) {
      garagePos = { x: x + dx, z: z + dz };
      break;
    }
  }

  return {
    spawnPos: { x: Math.round(spawnPos.x * 10) / 10, z: Math.round(spawnPos.z * 10) / 10 },
    garagePos: { x: Math.round(garagePos.x * 10) / 10, z: Math.round(garagePos.z * 10) / 10 },
  };
}

const SAFEHOUSE_NAMES = [
  'Căn Hộ Ngoại Ô Tây',
  'Nhà Kho Ven Sông',
  'Căn Hộ Khu Cảng',
  'Nhà Phố Trung Tâm',
  'Penthouse Quảng Trường',
];

export function generatePois(
  blocks: CityBlock[],
  colliders: Aabb[],
  size: number,
  rng: () => number = mulberry32(0),
): PoiPoint[] {
  const specs: Array<{ kind: PoiKind; name: string; radius: number }> = [
    { kind: 'ammu', name: 'Ammu-Nation Trung Tâm', radius: 3.5 },
    { kind: 'spray', name: "Pay 'n' Spray Trung Tâm", radius: 4.5 },
    { kind: 'robbery', name: 'Tiệm Tạp Hóa 24/7', radius: 3.5 },
    { kind: 'delivery', name: 'Kho Hàng Lậu Bắc', radius: 3.5 },
    { kind: 'ammu', name: 'Ammu-Nation Ngoại Ô', radius: 3.5 },
    { kind: 'spray', name: "Pay 'n' Spray Cảng", radius: 4.5 },
    { kind: 'robbery', name: 'Cửa Hàng Trang Sức', radius: 3.5 },
    { kind: 'robbery', name: 'Trạm Xăng Đêm', radius: 3.5 },
    { kind: 'delivery', name: 'Kho Hàng Lậu Nam', radius: 3.5 },
    { kind: 'customs', name: 'LS Customs Trung Tâm', radius: 5 },
    { kind: 'customs', name: 'LS Customs Ngoại Ô', radius: 5 },
  ];

  const candidates = poiCandidates(blocks, colliders);
  candidates.sort((a, b) => a.dist - b.dist);

  const pois: PoiPoint[] = [];
  const used: PoiPos[] = [];
  let nextId = 1;

  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i];
    // Spread central and outer POIs across sorted candidates
    const preferredStart = i < 4 ? 0 : Math.floor(candidates.length * 0.35);
    let chosen: PoiCandidate | null = null;
    for (let offset = 0; offset < candidates.length; offset++) {
      const c = candidates[(preferredStart + offset) % candidates.length];
      if (used.every((u) => Math.hypot(u.x - c.x, u.z - c.z) >= 24)) {
        chosen = c;
        break;
      }
    }
    if (!chosen && candidates.length > 0) {
      chosen = candidates[i % candidates.length];
    }
    if (!chosen) continue;
    used.push(chosen);
    pois.push({
      id: nextId++,
      kind: spec.kind,
      name: spec.name,
      x: Math.round(chosen.x * 10) / 10,
      z: Math.round(chosen.z * 10) / 10,
      y: 0,
      yaw: chosen.yaw,
      radius: spec.radius,
    });
  }

  const safehouses: Array<{ candidate: PoiCandidate; price: number }> = [];
  const safehouseCount = Math.min(SAFEHOUSE_CONFIG.count, SAFEHOUSE_CONFIG.prices.length);
  const safehousePool = [...candidates, ...intersectionCandidates(size, colliders)];
  // Cheapest safehouse sits in an outer district, the priciest one downtown.
  const maxRadius = size / 2 - WORLD.roadWidth;
  for (let slot = 0; slot < safehouseCount; slot++) {
    const spread = 0.92 - (slot / Math.max(1, safehouseCount - 1)) * 0.82;
    const target = maxRadius * spread * (0.9 + rng() * 0.2);
    const chosen = pickNearestTo(
      safehousePool,
      target,
      24,
      used,
      safehouses.map((s) => s.candidate),
    );
    if (!chosen) continue;
    used.push(chosen);
    safehouses.push({
      candidate: chosen,
      price: SAFEHOUSE_CONFIG.prices[slot] ?? SAFEHOUSE_CONFIG.prices[0],
    });
  }
  safehouses.sort((a, b) => a.price - b.price);

  for (let i = 0; i < safehouses.length; i++) {
    const { candidate, price } = safehouses[i];
    const radius = 4;
    const spots = safehouseSpots(colliders, size, candidate.x, candidate.z, candidate.yaw, radius);
    pois.push({
      id: nextId++,
      kind: 'safehouse',
      name: SAFEHOUSE_NAMES[i] ?? `Nhà An Toàn ${i + 1}`,
      x: Math.round(candidate.x * 10) / 10,
      z: Math.round(candidate.z * 10) / 10,
      y: 0,
      yaw: candidate.yaw,
      radius,
      price,
      spawnPos: spots.spawnPos,
      garagePos: spots.garagePos,
    });
  }

  const openPool = candidates.filter((c) => c.kind === 'lot' || c.kind === 'park');
  const heistPool = openPool.length > 0 ? openPool : candidates;
  const heistFallback = [...candidates, ...intersectionCandidates(size, colliders)];
  const heistSpecs: Array<{ kind: PoiKind; name: string; radius: number; target: number }> = [
    { kind: 'bank', name: 'Ngân Hàng Trung Tâm', radius: HEISTS.bankRadius, target: size * 0.1 },
    { kind: 'bank', name: 'Chi Nhánh Ngân Hàng Ngoại Ô', radius: HEISTS.bankRadius, target: size * 0.36 },
    { kind: 'fence', name: 'Bến Cảng Rửa Tiền', radius: HEISTS.fenceRadius, target: size * 0.4 },
    { kind: 'fence', name: 'Kho Rửa Tiền Nam', radius: HEISTS.fenceRadius, target: size * 0.28 },
  ];
  for (const spec of heistSpecs) {
    const chosen =
      pickNearestTo(heistPool, spec.target, 24, used, []) ??
      pickNearestTo(heistFallback, spec.target, 24, used, []);
    if (!chosen) continue;
    used.push(chosen);
    pois.push({
      id: nextId++,
      kind: spec.kind,
      name: spec.name,
      x: Math.round(chosen.x * 10) / 10,
      z: Math.round(chosen.z * 10) / 10,
      y: 0,
      yaw: chosen.yaw,
      radius: spec.radius,
    });
  }

  // One bounty board downtown, so hunters and placers meet where the city is busiest.
  const bountyPool = openPool.length > 0 ? openPool : candidates;
  const bountyChosen =
    pickNearestTo(bountyPool, size * 0.06, 24, used, []) ??
    pickNearestTo(heistFallback, size * 0.06, 24, used, []);
  if (bountyChosen) {
    used.push(bountyChosen);
    pois.push({
      id: nextId++,
      kind: 'bounty',
      name: 'Bảng Tin Săn Lùng',
      x: Math.round(bountyChosen.x * 10) / 10,
      z: Math.round(bountyChosen.z * 10) / 10,
      y: 0,
      yaw: bountyChosen.yaw,
      radius: BOUNTY.poiRadius,
    });
  }

  const casinoSpot = findCasinoSpot(blocks, colliders, used, size);
  if (casinoSpot) {
    pois.push({
      id: nextId++,
      kind: 'casino',
      name: 'Casino Lucky Seven',
      x: casinoSpot.x,
      z: casinoSpot.z,
      y: 0,
      yaw: 0,
      radius: CASINO.poiRadius,
    });
  }

  return pois;
}

/** Scans open lot/park ground for a casino pad clear of buildings and other POIs. */
function findCasinoSpot(
  blocks: CityBlock[],
  colliders: Aabb[],
  used: readonly PoiPos[],
  size: number,
): PoiPos | null {
  const limit = size / 2 - 3;
  const step = 4;
  for (const block of blocks) {
    if (block.kind !== 'lot' && block.kind !== 'park') continue;
    const half = block.w / 2 - 2;
    for (let dx = -half; dx <= half; dx += step) {
      for (let dz = -half; dz <= half; dz += step) {
        const x = Math.round((block.x + dx) * 10) / 10;
        const z = Math.round((block.z + dz) * 10) / 10;
        if (Math.abs(x) > limit || Math.abs(z) > limit) continue;
        if (!freeSpot(colliders, size, x, z, 4)) continue;
        if (used.some((poi) => Math.hypot(poi.x - x, poi.z - z) < 24)) continue;
        return { x, z };
      }
    }
  }
  return null;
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
