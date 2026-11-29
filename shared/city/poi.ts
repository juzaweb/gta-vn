import { SAFEHOUSE_CONFIG } from '../config';
import { pointInsideAabb } from '../math';
import { mulberry32 } from '../rng';
import type { TerrainData } from '../terrain';
import { heightAt, isLand } from '../terrain';
import type { ColliderGrid } from '../sim/colliderGrid';
import { spaceIsFree } from './blocks';
import { districtAt } from './districts';
import {
  CLUSTER_HUBS,
  HELIPAD_NAMES,
  HELIPAD_RADIUS,
  POI_CROSS_CLUSTER_SPACING,
  POI_CLUSTER_RADIUS,
  POI_CLUSTER_SPACING,
  POI_KIND_LABEL,
  POI_RADII,
} from './types';
import type {
  CityBlock,
  ClusterHub,
  DistrictId,
  Helipad,
  Landmark,
  LandmarkKind,
  PoiKind,
  PoiPoint,
  PoiPos,
} from './types';

interface PoiCandidate {
  x: number;
  z: number;
  yaw: number;
  dist: number;
  kind?: CityBlock['kind'];
  district: DistrictId;
}

/** Grid of land points inside one cluster that are clear of every collider. */
function clusterCandidates(
  terrain: TerrainData,
  grid: ColliderGrid,
  hub: ClusterHub,
  rng: () => number,
): PoiCandidate[] {
  const out: PoiCandidate[] = [];
  const step = 6;
  // Clearance from building footprints. Big enough that even the casino pad
  // and bank facade keep their full painted ring free.
  const margin = 4.4;
  for (let dz = -POI_CLUSTER_RADIUS; dz <= POI_CLUSTER_RADIUS; dz += step) {
    for (let dx = -POI_CLUSTER_RADIUS; dx <= POI_CLUSTER_RADIUS; dx += step) {
      if (dx * dx + dz * dz > POI_CLUSTER_RADIUS * POI_CLUSTER_RADIUS) continue;
      const x = hub.x + dx;
      const z = hub.z + dz;
      if (!isLand(terrain, x, z)) continue;
      if (!spaceIsFree(grid, x, z, margin)) continue;
      out.push({
        x: Math.round(x * 10) / 10,
        z: Math.round(z * 10) / 10,
        yaw: Math.round(Math.atan2(-(hub.x - x), -(hub.z - z)) * 100) / 100,
        dist: Math.hypot(x, z),
        district: districtAt(x, z, terrain),
      });
    }
  }
  // Deterministic shuffle, so the clusters are not grid-aligned.
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const swap = out[i];
    out[i] = out[j];
    out[j] = swap;
  }
  return out;
}

function pickSpot(
  pool: PoiCandidate[],
  taken: readonly PoiPos[],
  separation: number,
): PoiCandidate | null {
  for (let i = 0; i < pool.length; i++) {
    const candidate = pool[i];
    if (taken.some((other) => Math.hypot(other.x - candidate.x, other.z - candidate.z) < separation)) {
      continue;
    }
    pool.splice(i, 1);
    return candidate;
  }
  return null;
}

/** Picks a walkable door spot and a garage spot clear of buildings for a safehouse. */
function safehouseSpots(
  terrain: TerrainData,
  grid: ColliderGrid,
  x: number,
  z: number,
  yaw: number,
  radius: number,
): { spawnPos: PoiPos; garagePos: PoiPos } {
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  const rx = Math.cos(yaw);
  const rz = -Math.sin(yaw);
  const find = (offsets: Array<[number, number]>, margin: number): PoiPos => {
    for (const [dx, dz] of offsets) {
      const px = x + dx;
      const pz = z + dz;
      if (isLand(terrain, px, pz) && spaceIsFree(grid, px, pz, margin)) {
        return { x: Math.round(px * 10) / 10, z: Math.round(pz * 10) / 10 };
      }
    }
    return { x, z };
  };
  return {
    spawnPos: find(
      [
        [fx * (radius + 2.2), fz * (radius + 2.2)],
        [-fx * (radius + 2.2), -fz * (radius + 2.2)],
        [rx * (radius + 2.2), rz * (radius + 2.2)],
        [0, 0],
      ],
      0.9,
    ),
    garagePos: find(
      [
        [rx * (radius + 3.4), rz * (radius + 3.4)],
        [-rx * (radius + 3.4), -rz * (radius + 3.4)],
        [fx * (radius + 4.2), fz * (radius + 4.2)],
        [0, 0],
      ],
      1.6,
    ),
  };
}

const SAFEHOUSE_NAMES = [
  'Nhà Kho Ven Vịnh',
  'Nhà Máy Cũ Cảng',
  'Căn Hộ Bến Tàu',
  'Nhà Ống Mỏ Đông',
  'Căn Hộ Mỏ Bắc',
  'Lán Công Nhân Hố Va Chạm',
  'Nhà Phố Thị Trấn Tây',
  'Căn Hộ Đồi Tây',
  'Nhà Vườn Ven Biển',
  'Căn Hộ Ngoại Ô Nam',
  'Nhà Ống Khu Chợ',
  'Căn Hộ Đông Thành',
  'Nhà Phố Thương Mại',
  'Căn Hộ Hẻm Núi',
  'Căn Hộ Bờ Đông',
  'Nhà Phố Trung Tâm',
  'Căn Hộ Đường Lớn',
  'Penthouse Quảng Trường',
  'Penthouse Ngân Hàng',
  'Căn Hộ Hạng Sang',
  'Penthouse Ven Sông',
  'Căn Hộ Toà Tháp',
];

const SAFEHOUSE_DISTRICT_TIER: Record<DistrictId, number> = {
  mountain: 0,
  coast: 1,
  industrial: 1,
  mine: 2,
  canyon: 2,
  residential: 3,
  commercial: 4,
  downtown: 5,
};

interface PoiSpec {
  kind: PoiKind;
  name: string;
  radius: number;
}

/** Per-cluster POI allocation. Sums to the content budget in §4.1. */
const CLUSTER_POI_SPECS: Record<
  ClusterHub['id'],
  {
    ammu: number;
    spray: number;
    customs: number;
    robbery: number;
    delivery: number;
    safehouse: number;
    bank: number;
    fence: number;
  }
> = {
  downtown: { ammu: 5, spray: 5, customs: 5, robbery: 14, delivery: 8, safehouse: 8, bank: 3, fence: 3 },
  port: { ammu: 2, spray: 2, customs: 1, robbery: 6, delivery: 4, safehouse: 5, bank: 1, fence: 1 },
  mine: { ammu: 1, spray: 2, customs: 1, robbery: 6, delivery: 6, safehouse: 4, bank: 1, fence: 1 },
  west: { ammu: 2, spray: 1, customs: 1, robbery: 6, delivery: 6, safehouse: 5, bank: 1, fence: 1 },
};

const CLUSTER_LABEL: Record<ClusterHub['id'], string> = {
  downtown: 'Trung Tâm',
  port: 'Cảng',
  mine: 'Mỏ',
  west: 'Thị Trấn Tây',
};

/** Content budget the clustered pass has to reach before it is accepted. */
const POI_BUDGET_FLOOR = 120;

export function generatePois(
  terrain: TerrainData,
  grid: ColliderGrid,
  blocks: CityBlock[],
  seed: number,
): PoiPoint[] {
  const pois: PoiPoint[] = [];
  const taken: PoiPos[] = [];
  let nextId = 1;

  const pushPoi = (spec: PoiSpec, spot: PoiCandidate, extra?: Partial<PoiPoint>): void => {
    // Round first, then sample: the stored `y` must match the stored `x`/`z`.
    const x = Math.round(spot.x * 10) / 10;
    const z = Math.round(spot.z * 10) / 10;
    pois.push({
      id: nextId++,
      kind: spec.kind,
      name: spec.name,
      x,
      z,
      y: heightAt(terrain, x, z),
      yaw: spot.yaw,
      radius: spec.radius,
      ...extra,
    });
    taken.push({ x, z });
  };

  const rng = mulberry32(seed ^ 0x5afe);
  const pools = new Map<ClusterHub['id'], PoiCandidate[]>();
  for (const hub of CLUSTER_HUBS) {
    pools.set(hub.id, clusterCandidates(terrain, grid, hub, rng));
  }

  const safehouses: Array<{ poi: PoiPoint; district: DistrictId }> = [];

  for (const hub of CLUSTER_HUBS) {
    const pool = pools.get(hub.id)!;
    const counts = CLUSTER_POI_SPECS[hub.id];
    const labels = CLUSTER_LABEL[hub.id];
    const order: Array<[PoiKind, number]> = [
      ['bank', counts.bank],
      ['fence', counts.fence],
      ['taxi', 1],
      ['ammu', counts.ammu],
      ['customs', counts.customs],
      ['spray', counts.spray],
      ['robbery', counts.robbery],
      ['delivery', counts.delivery],
    ];
    for (const [kind, count] of order) {
      for (let i = 0; i < count; i++) {
        const spot = pickSpot(pool, taken, POI_CLUSTER_SPACING);
        if (!spot) break;
        pushPoi(
          {
            kind,
            // A taxi stand is one per hub, so its hub name is enough.
            name:
              kind === 'taxi'
                ? `${POI_KIND_LABEL.taxi} ${labels}`
                : `${POI_KIND_LABEL[kind]} ${labels} ${i + 1}`,
            radius: POI_RADII[kind],
          },
          spot,
          // Stamp the owning hub so the taxi service never has to infer it from
          // the order the POIs happen to appear in.
          kind === 'taxi' ? { hub: CLUSTER_HUBS.findIndex((h) => h.id === hub.id) } : undefined,
        );
      }
    }
    for (let i = 0; i < counts.safehouse; i++) {
      const spot = pickSpot(pool, taken, POI_CLUSTER_SPACING);
      if (!spot) break;
      const radius = POI_RADII.safehouse;
      const spots = safehouseSpots(terrain, grid, spot.x, spot.z, spot.yaw, radius);
      pushPoi({ kind: 'safehouse', name: 'Nhà An Toàn', radius }, spot, {
        spawnPos: spots.spawnPos,
        garagePos: spots.garagePos,
      });
      safehouses.push({ poi: pois[pois.length - 1], district: spot.district });
    }
  }

  // Prices are unique and ordered by district tier: harbour and mine are cheap,
  // the downtown penthouses cost the most.
  const priced = [...safehouses].sort((a, b) => {
    const tier = SAFEHOUSE_DISTRICT_TIER[a.district] - SAFEHOUSE_DISTRICT_TIER[b.district];
    if (tier !== 0) return tier;
    return Math.hypot(a.poi.x, a.poi.z) - Math.hypot(b.poi.x, b.poi.z);
  });
  const lastPrice = SAFEHOUSE_CONFIG.prices[SAFEHOUSE_CONFIG.prices.length - 1];
  priced.forEach((entry, i) => {
    entry.poi.price = SAFEHOUSE_CONFIG.prices[i] ?? lastPrice;
    entry.poi.name = SAFEHOUSE_NAMES[i] ?? `Nhà An Toàn ${i + 1}`;
  });

  // One bounty board downtown, so hunters and placers meet where the city is busiest.
  const downtownPool = pools.get('downtown')!;
  const board = pickSpot(downtownPool, taken, POI_CLUSTER_SPACING);
  if (board) {
    pushPoi({ kind: 'bounty', name: 'Bảng Tin Săn Lùng', radius: POI_RADII.bounty }, board);
  }

  // Casino: the single most expensive downtown frontage.
  const casino = pickSpot(downtownPool, taken, POI_CLUSTER_SPACING);
  if (casino) {
    pushPoi({ kind: 'casino', name: 'Casino Lucky Seven', radius: POI_RADII.casino }, casino);
  }

  // A cluster that ran dry gets a second pass over the whole open ground.
  if (pois.length < POI_BUDGET_FLOOR) {
    fillBudget(terrain, grid, blocks, pois, taken, seed, POI_BUDGET_FLOOR, () => nextId++);
  }

  return pois;
}

function fillBudget(
  terrain: TerrainData,
  grid: ColliderGrid,
  blocks: CityBlock[],
  pois: PoiPoint[],
  taken: PoiPos[],
  seed: number,
  floor: number,
  allocId: () => number,
): void {
  const fallback = clusterCandidates(
    terrain,
    grid,
    { id: 'downtown', x: 0, z: 0 },
    mulberry32(seed ^ 0x77aa),
  );
  for (const block of blocks) {
    if (block.kind === 'build' && block.district !== 'downtown') continue;
    fallback.push({
      x: block.x,
      z: block.z,
      yaw: 0,
      dist: Math.hypot(block.x, block.z),
      kind: block.kind,
      district: block.district,
    });
  }
  while (pois.length < floor) {
    const spot = pickSpot(fallback, taken, POI_CLUSTER_SPACING);
    if (!spot) break;
    const x = Math.round(spot.x * 10) / 10;
    const z = Math.round(spot.z * 10) / 10;
    pois.push({
      id: allocId(),
      kind: 'robbery',
      name: 'Tiệm Tạp Hóa Dự Phòng',
      x,
      z,
      y: heightAt(terrain, x, z),
      yaw: spot.yaw,
      radius: POI_RADII.robbery,
    });
    taken.push({ x, z });
  }
}

/**
 * Twelve pads, round-robin over the four hubs so each cluster gets landing
 * space. A dense hub falls back to a lattice scan of its own radius.
 */
export function pickHelipads(
  terrain: TerrainData,
  blocks: CityBlock[],
  grid: ColliderGrid,
  pois: readonly PoiPoint[],
  rng: () => number,
): Helipad[] {
  const pads: Helipad[] = [];
  const padFree = (x: number, z: number): boolean => {
    if (!isLand(terrain, x, z)) return false;
    if (grid.query(x, z, HELIPAD_RADIUS + 1).some((box) => pointInsideAabb(x, z, box, HELIPAD_RADIUS + 1))) {
      return false;
    }
    return !pois.some((poi) => {
      const gap = Math.max(POI_CLUSTER_SPACING, HELIPAD_RADIUS + poi.radius + 2);
      return Math.hypot(poi.x - x, poi.z - z) < gap;
    });
  };
  const push = (x: number, z: number): boolean => {
    // Round before every test, so the stored point is the tested point.
    const px = Math.round(x * 10) / 10;
    const pz = Math.round(z * 10) / 10;
    if (!padFree(px, pz)) return false;
    if (pads.some((pad) => Math.hypot(pad.x - px, pad.z - pz) < HELIPAD_RADIUS * 6)) return false;
    pads.push({
      x: px,
      z: pz,
      yaw: Math.round(rng() * 4) * (Math.PI / 2),
      radius: HELIPAD_RADIUS,
      type: 'heli',
      y: heightAt(terrain, px, pz),
    });
    return true;
  };

  const openBlocks = blocks.filter((block) => block.kind === 'lot' || block.kind === 'park');
  for (let round = 0; round < 4 && pads.length < HELIPAD_NAMES.length; round++) {
    for (const hub of CLUSTER_HUBS) {
      if (pads.length >= HELIPAD_NAMES.length) break;
      for (const block of openBlocks) {
        if (Math.hypot(block.x - hub.x, block.z - hub.z) > POI_CLUSTER_RADIUS) continue;
        if (push(block.x, block.z)) break;
      }
    }
  }
  for (let round = 0; round < 3 && pads.length < HELIPAD_NAMES.length; round++) {
    for (const hub of CLUSTER_HUBS) {
      if (pads.length >= HELIPAD_NAMES.length) break;
      for (let dz = -POI_CLUSTER_RADIUS; dz <= POI_CLUSTER_RADIUS; dz += 12) {
        if (pads.length >= HELIPAD_NAMES.length) break;
        for (let dx = -POI_CLUSTER_RADIUS; dx <= POI_CLUSTER_RADIUS; dx += 12) {
          if (dx * dx + dz * dz > (POI_CLUSTER_RADIUS - 8) * (POI_CLUSTER_RADIUS - 8)) continue;
          if (push(hub.x + dx, hub.z + dz)) break;
        }
      }
    }
  }
  return pads;
}

/** Nearest land point at or around `(x, z)`, searched in rings of 8 m. */
function snapToLand(terrain: TerrainData, x: number, z: number): { x: number; z: number } {
  if (isLand(terrain, x, z)) return { x, z };
  for (let r = 8; r <= 160; r += 8) {
    for (let a = 0; a < 16; a++) {
      const angle = (a / 16) * Math.PI * 2;
      const px = x + Math.cos(angle) * r;
      const pz = z + Math.sin(angle) * r;
      if (isLand(terrain, px, pz)) return { x: px, z: pz };
    }
  }
  return { x: 0, z: 0 };
}

const LANDMARK_SPECS: ReadonlyArray<{ kind: LandmarkKind; name: string; x: number; z: number }> = [
  { kind: 'plaza', name: 'Quảng Trường Trung Tâm', x: 36, z: 36 },
  { kind: 'fountain', name: 'Đài Phun Nước Hoa Sen', x: -36, z: -36 },
  { kind: 'bank', name: 'Ngân Hàng Trung Tâm', x: 150, z: -60 },
  { kind: 'casino', name: 'Casino Lucky Seven', x: -150, z: 60 },
  { kind: 'night_market', name: 'Chợ Đêm Sài Gòn', x: 320, z: 210 },
  { kind: 'parking_garage', name: 'Bãi Đỗ Xe Ba Tầng', x: -300, z: 260 },
  { kind: 'container_yard', name: 'Bãi Container Cảng', x: -700, z: -420 },
  { kind: 'harbour_crane', name: 'Cần Cẩu Cảng', x: -660, z: -560 },
  { kind: 'pier', name: 'Bến Tàu Nam', x: -330, z: 900 },
  { kind: 'mine', name: 'Mỏ Đá Hố Va Chạm', x: 520, z: 640 },
  { kind: 'crater_arena', name: 'Đấu Trường Miệng Hố', x: 700, z: 640 },
  { kind: 'observatory', name: 'Đài Thiên Văn Bắc', x: -350, z: -1130 },
  { kind: 'radar', name: 'Trạm Ra-đa Núi Bắc', x: -180, z: -1100 },
  { kind: 'airstrip', name: 'Sân Bay Nhỏ Ven Biển', x: 1000, z: -300 },
];

export function generateLandmarks(terrain: TerrainData): Landmark[] {
  return LANDMARK_SPECS.map((spec, index) => {
    const snapped = snapToLand(terrain, spec.x, spec.z);
    return {
      id: index + 1,
      kind: spec.kind,
      name: spec.name,
      x: Math.round(snapped.x * 10) / 10,
      z: Math.round(snapped.z * 10) / 10,
      y: heightAt(terrain, snapped.x, snapped.z),
    };
  });
}

/** Exposed so the cross-cluster spacing claim stays checkable. */
export { POI_CROSS_CLUSTER_SPACING };
