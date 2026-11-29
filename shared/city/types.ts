import { BOUNTY, CASINO, HEISTS, TAXI } from '../config';
import type { VehicleType } from '../config';
import type { Aabb } from '../math';
import type { BridgeSite, OverpassSite, TunnelSite } from './structures';

/** The eight regions of the asteroid city. Pure geography, no randomness. */
export const DISTRICT_IDS = [
  'downtown',
  'commercial',
  'residential',
  'industrial',
  'mine',
  'canyon',
  'mountain',
  'coast',
] as const;

export type DistrictId = (typeof DISTRICT_IDS)[number];

/** Shape of one city block; every archetype builds differently. */
export type Archetype =
  | 'tower'
  | 'plaza'
  | 'rowhouse'
  | 'market'
  | 'courtyard'
  | 'housing'
  | 'warehouse'
  | 'container_yard';

export interface CityBlock {
  x: number;
  z: number;
  w: number;
  d: number;
  kind: 'build' | 'park' | 'lot';
  district: DistrictId;
  /** Only set on `build` blocks. */
  archetype?: Archetype;
}

export interface Building {
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  color: number;
  /** Base height: the lowest terrain corner under the footprint. */
  y: number;
}

export interface Tree {
  x: number;
  z: number;
  scale: number;
  /** Ground height the trunk stands on. */
  y: number;
}

export interface ParkingSpot {
  x: number;
  z: number;
  yaw: number;
  type: VehicleType;
  /** Lowest terrain corner under the car footprint. */
  y: number;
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
  /** Ground height under the pad. */
  y: number;
}

export type LandmarkKind =
  | 'plaza'
  | 'bank'
  | 'casino'
  | 'night_market'
  | 'parking_garage'
  | 'container_yard'
  | 'harbour_crane'
  | 'mine'
  | 'observatory'
  | 'radar'
  | 'pier'
  | 'fountain'
  | 'airstrip'
  | 'crater_arena';

/** A named point of interest in the world map. No collision is attached. */
export interface Landmark {
  id: number;
  kind: LandmarkKind;
  name: string;
  x: number;
  z: number;
  y: number;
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
  | 'helipad'
  | 'taxi';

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
  /** Taxi-only: index into `CLUSTER_HUBS`, stamped at generation time. */
  hub?: number;
}

/** Counts of the drivable/passable structures added on top of the blocks. */
export interface CityStructures {
  bridges: number;
  overpasses: number;
  tunnels: number;
  staircases: number;
  /** The exact colliders of each structure, for the sim and for the tests. */
  bridgeBoxes: Aabb[];
  overpassBoxes: Aabb[];
  tunnelBoxes: Aabb[];
  stairBoxes: Aabb[];
  /** Sites the generator actually chose, so a test drives the real deck. */
  bridgeSites: BridgeSite[];
  overpassSites: OverpassSite[];
  tunnelSites: TunnelSite[];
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
  landmarks: Landmark[];
  structures: CityStructures;
}

export const BUILDING_COLORS = [
  0x8d99a6, 0xa3a8a0, 0x7d8894, 0x9a8f82, 0x6f7b87, 0xb0a89a, 0x8a7f76, 0x5f6b75,
  0xa39b8f, 0x77808c, 0x94897c, 0x6a737d,
];

export const CONTAINER_COLORS = [0xb5502f, 0x2f6b7a, 0x8a8f3a, 0x5b4a7a, 0x9c7a2f, 0x3d5f4a];

/** Block kind mix per district, in the order the generator tests them. */
export const BLOCK_MIX: Record<DistrictId, { build: number; park: number; lot: number }> = {
  downtown: { build: 1, park: 0, lot: 0 },
  commercial: { build: 0.7, park: 0.15, lot: 0.15 },
  residential: { build: 0.5, park: 0.35, lot: 0.15 },
  industrial: { build: 0.6, park: 0, lot: 0.4 },
  mine: { build: 0.5, park: 0, lot: 0.5 },
  canyon: { build: 0.3, park: 0, lot: 0.7 },
  mountain: { build: 0, park: 1, lot: 0 },
  coast: { build: 0, park: 0.6, lot: 0.4 },
};

/** Archetype weights for a `build` block, per district (§4 block kind mix). */
export const ARCHETYPE_MIX: Record<
  DistrictId,
  ReadonlyArray<readonly [Archetype, number]>
> = {
  downtown: [
    ['tower', 0.56],
    ['courtyard', 0.12],
    ['market', 0.12],
    ['plaza', 0.12],
    ['housing', 0.08],
  ],
  commercial: [
    ['market', 0.3],
    ['tower', 0.22],
    ['courtyard', 0.2],
    ['rowhouse', 0.16],
    ['plaza', 0.12],
  ],
  residential: [
    ['rowhouse', 0.45],
    ['housing', 0.33],
    ['courtyard', 0.17],
    ['market', 0.05],
  ],
  industrial: [
    ['warehouse', 0.68],
    ['container_yard', 0.32],
  ],
  mine: [
    ['warehouse', 0.48],
    ['housing', 0.32],
    ['container_yard', 0.2],
  ],
  canyon: [
    ['warehouse', 0.5],
    ['rowhouse', 0.3],
    ['housing', 0.2],
  ],
  mountain: [['plaza', 1]],
  coast: [['rowhouse', 0.6], ['housing', 0.4]],
};

/** Minimum POI separation inside one cluster, metres. */
export const POI_CLUSTER_SPACING = 24;
/** Minimum car trip between clusters outside downtown, metres. */
export const POI_CROSS_CLUSTER_SPACING = 900;
/** Every POI must sit within this distance of its cluster hub. */
export const POI_CLUSTER_RADIUS = 160;

export interface ClusterHub {
  id: 'downtown' | 'port' | 'mine' | 'west';
  x: number;
  z: number;
}

/**
 * Four content hubs. The distance between the three outer hubs exceeds
 * `POI_CROSS_CLUSTER_SPACING` minus two cluster radii, so every trip between
 * clusters is a deliberate drive.
 */
export const CLUSTER_HUBS: readonly ClusterHub[] = [
  { id: 'downtown', x: 0, z: 0 },
  { id: 'port', x: -700, z: -420 },
  { id: 'mine', x: 600, z: 520 },
  { id: 'west', x: -950, z: 900 },
];

export const HELIPAD_RADIUS = 7;

export const HELIPAD_NAMES = [
  'Bãi Đáp Trung Tâm',
  'Bãi Đáp Quảng Trường',
  'Bãi Đáp Cảng',
  'Bãi Đáp Mỏ',
  'Bãi Đáp Thị Trấn Tây',
  'Bãi Đáp Đông',
  'Bãi Đáp Nam',
  'Bãi Đáp Hẻm Núi',
  'Bãi Đáp Núi Bắc',
  'Bãi Đáp Vịnh',
  'Bãi Đáp Bến Tàu',
  'Bãi Đáp Ngoại Ô',
];

/** Painted radius per POI kind. */
export const POI_RADII: Record<PoiKind, number> = {
  ammu: 3.5,
  spray: 4.5,
  customs: 5,
  robbery: 3.5,
  delivery: 3.5,
  safehouse: 4,
  bank: HEISTS.bankRadius,
  fence: HEISTS.fenceRadius,
  bounty: BOUNTY.poiRadius,
  casino: CASINO.poiRadius,
  helipad: HELIPAD_RADIUS,
  taxi: TAXI.poiRadius,
};

/** Display stem for a generated POI name, e.g. `Ammu-Nation Cảng 2`. */
export const POI_KIND_LABEL: Record<PoiKind, string> = {
  ammu: 'Ammu-Nation',
  spray: "Pay 'n' Spray",
  customs: 'LS Customs',
  robbery: 'Tiệm Tạp Hóa',
  delivery: 'Kho Hàng Lậu',
  safehouse: 'Nhà An Toàn',
  bank: 'Ngân Hàng',
  fence: 'Điểm Rửa Tiền',
  bounty: 'Bảng Tin Săn Lùng',
  casino: 'Casino Lucky Seven',
  helipad: 'Bãi Đáp',
  taxi: 'Bến Taxi',
};
