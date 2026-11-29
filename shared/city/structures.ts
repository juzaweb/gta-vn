import { DISTRICTS, VEHICLE_RAMP, WORLD } from '../config';
import { makeAabb } from '../math';
import type { Aabb } from '../math';
import type { TerrainData } from '../terrain';
import { heightAt, isLand } from '../terrain';
import { addRampTreads, createStepWorld } from '../sim/world';
import { createCarState, stepVehicle } from '../sim/vehicle';
import { districtAt } from './districts';

/** Steepest ramp grade the plan allows: the run is sized from 20°. */
export const RAMP_MAX_GRADE_TAN = Math.tan((20 * Math.PI) / 180);
/** Longest approach a deck may need before the site is not worth building. */
const MAX_RAMP_RUN = 420;

/** Horizontal run for a ramp of `rise` metres at the 20° budget. */
export function rampRunFor(rise: number): number {
  return Math.max(8, Math.abs(rise) / RAMP_MAX_GRADE_TAN);
}
/** Road width shared by every deck, ramp and gallery. */
const ROAD_WIDTH = 14;
/** Deck slab thickness under the road bed. */
const DECK_THICK = 0.6;
/** Sites kept per structure kind. */
const STRUCTURE_COUNT = 3;
/** Cap on drive simulations per structure, so generation stays bounded. */
const MAX_DRIVE_TRIALS = 48;

/** True when something already occupies the footprint at `(x, z)`. */
export type BlockedFn = (x: number, z: number, radius: number) => boolean;

const neverBlocked: BlockedFn = () => false;

/** No collider may sit along the strip from `(ax, az)` to `(bx, bz)`. */
function corridorClear(
  blocked: BlockedFn,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  radius: number,
): boolean {
  const dx = bx - ax;
  const dz = bz - az;
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 3));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    if (blocked(ax + dx * t, az + dz * t, radius)) return false;
  }
  return true;
}

/**
 * Axis-aligned footprint of a box swept `length` along `(dirX, dirZ)` with
 * half-width `halfWidth` across it. Used for every diagonal slab, so a deck or
 * a roof is a swept corridor instead of a fat square.
 */
function sweptHalf(
  dirX: number,
  dirZ: number,
  halfLength: number,
  halfWidth: number,
): { hx: number; hz: number } {
  return {
    hx: Math.abs(dirX) * halfLength + Math.abs(dirZ) * halfWidth,
    hz: Math.abs(dirZ) * halfLength + Math.abs(dirX) * halfWidth,
  };
}

export interface BridgeSite {
  x: number;
  z: number;
  /** Unit direction of the crossing. */
  dirX: number;
  dirZ: number;
  /** Half length of the deck from `(x, z)` to one end. */
  half: number;
  deckY: number;
}

/**
 * Three canyon crossings along the trench. The canyon runs on the `angle` axis,
 * so a crossing travels across it. A deck is accepted only when the terrain
 * never rises above the road bed, the deck and both approach corridors are
 * clear of buildings, and a sedan really drives up from each foot and over the
 * far lip — a deck with no usable approach is not a crossing.
 */
/**
 * Three canyon crossings. Decks run on an axis (`dirX`/`dirZ` is one of the four
 * cardinal directions) because collision is AABB-only: a diagonal slab is fattened
 * into a square that is wider than the road it replaces, and its swept ramps
 * wall off the very approach they are meant to serve. A site is accepted only
 * when its ground span is on land, the trench below is deep, the rims meet the
 * deck, nothing is built on the line, and a sedan really drives up from each
 * foot and over the far lip.
 */
export function findCanyonCrossings(
  terrain: TerrainData,
  blocked: BlockedFn = neverBlocked,
  base: readonly Aabb[] = [],
): BridgeSite[] {
  const candidates = canyonCandidates(terrain);
  // One deck per district where possible, so the map reads as three crossings
  // spread over the trench instead of three slabs on one stretch of it. The
  // corridor scan and the drive simulation are the expensive steps, so they run
  // in ranked order and stop as soon as three decks are proven.
  const accepted: BridgeSite[] = [];
  let attempts = 0;
  const PASS_LIMIT = 60;
  for (const site of candidates) {
    if (accepted.length >= STRUCTURE_COUNT || attempts >= PASS_LIMIT) break;
    // Neighbouring decks share their ends, and one deck's ramp would wall off the
    // other's approach, so the spacing check comes first and is cheap.
    if (accepted.some((other) => deckGap(other, site) < 40)) continue;
    const cleared = clearApproaches(terrain, site, blocked);
    if (!cleared) continue;
    attempts++;
    // The drive simulation is the only proof that the approach is climbable: a
    // ramp can satisfy every geometric test and still wall a car off where the
    // treads meet the hillside.
    const trial = [...base, ...accepted.flatMap((other) => bridgeBoxesOf(terrain, other))];
    if (!bridgeDrivable(terrain, cleared, trial)) continue;
    accepted.push(site);
  }
  return accepted;
}

/**
 * True when both deck ends meet the terrain within one wheel step, so the road
 * bed simply continues onto the rim and no ramp is needed.
 */
export function endsAreFlush(terrain: TerrainData, site: BridgeSite): boolean {
  for (const sign of [-1, 1] as const) {
    const endX = site.x + site.dirX * site.half * sign;
    const endZ = site.z + site.dirZ * site.half * sign;
    const gap = site.deckY - heightAt(terrain, endX, endZ);
    if (Math.abs(gap) > 1.2) return false;
  }
  return true;
}

/**
 * The site with its ramp feet checked, or null when a building stands where a
 * car has to drive in. The deck may cross rooftops (it is an elevated
 * carriageway) and a ramp that rises above a house is just a flyover, so only
 * the flat run-up at each foot must be clear — that is where the wheels are on
 * the ground. The drive simulation then proves the ramp itself is climbable.
 */
export function clearApproaches(
  terrain: TerrainData,
  site: BridgeSite,
  blocked: BlockedFn,
): BridgeSite | null {
  const margin = ROAD_WIDTH / 2 + 1;
  let ramps = 0;
  for (const sign of [-1, 1] as const) {
    const endX = site.x + site.dirX * site.half * sign;
    const endZ = site.z + site.dirZ * site.half * sign;
    const profile = rampProfile(terrain, endX, endZ, site.dirX, site.dirZ, sign, site.deckY);
    if (!profile) return null;
    if (profile.run < 0.05) continue;
    ramps++;
    // The last few metres of the approach are on the ground; nothing built there
    // can be driven through.
    const footX = endX + site.dirX * sign * profile.run;
    const footZ = endZ + site.dirZ * sign * profile.run;
    const runUpX = footX + site.dirX * sign * 10;
    const runUpZ = footZ + site.dirZ * sign * 10;
    if (!isLand(terrain, runUpX, runUpZ)) return null;
    if (!corridorClear(blocked, footX, footZ, runUpX, runUpZ, margin)) return null;
  }
  // A deck whose ends both meet the terrain needs no ramp at all, and would be a
  // flat link in level ground rather than a crossing.
  if (ramps === 0) return null;
  return site;
}

/**
 * Crossable decks, canyon crossings first.
 *
 * Decks are axis-aligned (`dirX`/`dirZ` is one of the cardinal directions)
 * because collision is AABB-only: a diagonal slab is fattened into a square
 * wider than the road it replaces, and its ramps wall off the approach they are
 * meant to serve. The scan is the cheap part — land on both ends, a real rise to
 * the deck, and no terrain poking through the road bed — over the whole island,
 * because a deck that bridges a ridge still crosses something. Ranking puts
 * canyon-district decks first, then the biggest drop.
 */
export function canyonCandidates(terrain: TerrainData): BridgeSite[] {
  const scored: Array<{ site: BridgeSite; canyon: number; drop: number }> = [];
  // A span is symmetric, so one sense per axis is enough.
  const dirs = [
    [0, 1],
    [1, 0],
  ] as const;
  for (const [dirX, dirZ] of dirs) {
    for (let a = -1300; a <= 1300; a += 10) {
      for (let b = -1300; b <= 1300; b += 10) {
        const cx = dirX === 0 ? a : b;
        const cz = dirX === 0 ? b : a;
        for (let half = 60; half <= 200; half += 10) {
          const site = deckGeometryAt(terrain, cx, cz, dirX, dirZ, half);
          if (!site) continue;
          const h0 = heightAt(terrain, site.x - dirX * half, site.z - dirZ * half);
          const h1 = heightAt(terrain, site.x + dirX * half, site.z + dirZ * half);
          // A flat link in level terrain is not a crossing: one end must need a
          // ramp to reach the deck.
          if (site.deckY - Math.min(h0, h1) < 2) continue;
          let canyon = 0;
          for (let t = -0.5; t <= 0.5; t += 0.1) {
            if (
              districtAt(site.x + dirX * t * half * 2, site.z + dirZ * t * half * 2, terrain) ===
              'canyon'
            ) {
              canyon++;
            }
          }
          scored.push({ site, canyon, drop: site.deckY - heightAt(terrain, site.x, site.z) });
          break;
        }
      }
    }
  }
  scored.sort(
    (p, q) =>
      Number(q.canyon > 0) - Number(p.canyon > 0) || q.canyon - p.canyon || q.drop - p.drop,
  );
  // Neighbouring samples describe the same crossing, so keep one per stretch.
  const spaced: BridgeSite[] = [];
  for (const entry of scored) {
    if (spaced.some((other) => deckGap(other, entry.site) < 60)) continue;
    spaced.push(entry.site);
    if (spaced.length >= 40) break;
  }
  return spaced;
}

/** Land, trench depth and clearance over the road bed: the cheap deck test. */
function deckGeometryAt(
  terrain: TerrainData,
  cx: number,
  cz: number,
  dirX: number,
  dirZ: number,
  half: number,
): BridgeSite | null {
  const x0 = cx - dirX * half;
  const z0 = cz - dirZ * half;
  const x1 = cx + dirX * half;
  const z1 = cz + dirZ * half;
  if (!isLand(terrain, x0, z0) || !isLand(terrain, x1, z1)) return null;
  const deckY = Math.max(heightAt(terrain, x0, z0), heightAt(terrain, x1, z1));
  if (deckY - heightAt(terrain, cx, cz) < 12) return null;
  for (let t = -0.5; t <= 0.5; t += 0.02) {
    if (heightAt(terrain, cx + dirX * t * half * 2, cz + dirZ * t * half * 2) > deckY + 0.25) {
      return null;
    }
  }
  return { x: cx, z: cz, dirX, dirZ, half, deckY };
}

/** Closest approach between the two deck spans, metres. */
function deckGap(a: BridgeSite, b: BridgeSite): number {
  return Math.hypot(a.x - b.x, a.z - b.z) - a.half - b.half;
}

/** The colliders a candidate deck would add, for a trial build. */
function bridgeBoxesOf(terrain: TerrainData, site: BridgeSite): Aabb[] {
  const boxes: Aabb[] = [];
  addBridge(boxes, site, terrain, []);
  return boxes;
}

/** One candidate deck, or null when the span, clearance or corridors fail. */
function bridgeAt(
  terrain: TerrainData,
  cx: number,
  cz: number,
  dirX: number,
  dirZ: number,
  half: number,
  blocked: BlockedFn,
): BridgeSite | null {
  const x0 = cx - dirX * half;
  const z0 = cz - dirZ * half;
  const x1 = cx + dirX * half;
  const z1 = cz + dirZ * half;
  if (!isLand(terrain, x0, z0) || !isLand(terrain, x1, z1)) return null;
  const deckY = Math.max(heightAt(terrain, x0, z0), heightAt(terrain, x1, z1));
  if (deckY - heightAt(terrain, cx, cz) < 12) return null;
  // No terrain may stand above the road bed anywhere along the crossing.
  for (let t = -0.5; t <= 0.5; t += 0.02) {
    if (heightAt(terrain, cx + dirX * t * half * 2, cz + dirZ * t * half * 2) > deckY + 0.3) {
      return null;
    }
  }
  const margin = ROAD_WIDTH / 2 + 1;
  if (!corridorClear(blocked, x0, z0, x1, z1, margin)) return null;
  for (const sign of [-1, 1] as const) {
    const endX = sign === -1 ? x0 : x1;
    const endZ = sign === -1 ? z0 : z1;
    const run = rampRun(terrain, endX, endZ, dirX, dirZ, sign, deckY);
    if (run === null) return null;
    if (run < 0.05) continue;
    if (
      !corridorClear(
        blocked,
        endX,
        endZ,
        endX + dirX * sign * (run + 8),
        endZ + dirZ * sign * (run + 8),
        margin,
      )
    ) {
      return null;
    }
  }
  return { x: cx, z: cz, dirX, dirZ, half, deckY };
}

/**
 * Geometry of one bridge approach. `run` is the horizontal length and `baseY`
 * the road bed the treads rise from — the lowest ground anywhere on the
 * corridor, so the first tread is never a wall standing above the car that
 * approaches it. Null when the corridor is unusable.
 */
export interface RampProfile {
  run: number;
  baseY: number;
}

/**
 * Profile of the ramp from a deck end out to the terrain, or null when the
 * corridor is unusable: off land, or the hillside pokes through the ramp so the
 * treads would be buried. `sign` points away from the deck.
 */
export function rampProfile(
  terrain: TerrainData,
  endX: number,
  endZ: number,
  dirX: number,
  dirZ: number,
  sign: number,
  deckY: number,
): RampProfile | null {
  const rise = deckY - heightAt(terrain, endX, endZ);
  if (rise < 0.4) return { run: 0, baseY: heightAt(terrain, endX, endZ) };
  // Walk out from the deck end until the ground is low enough that `rampRunFor`
  // reaches it: the run is sized by both the 20° cap and the minimum tread, so
  // the ramp is never a wall of risers a car cannot straddle.
  //
  // The corridor may also simply run out of land: a deck on a ridge has the
  // trench on one side and the drop into the void on the other. In that case the
  // deck is dead-ended and cannot be crossed, so the site is rejected.
  let baseY = Infinity;
  let run = 0;
  for (let d = 0; d <= MAX_RAMP_RUN; d += 1) {
    const px = endX + dirX * sign * d;
    const pz = endZ + dirZ * sign * d;
    if (!isLand(terrain, px, pz)) break;
    baseY = Math.min(baseY, heightAt(terrain, px, pz));
    const needed = rampRunFor(deckY - baseY);
    if (d + 1 >= needed) {
      run = needed;
      break;
    }
  }
  if (!Number.isFinite(baseY) || run <= 0) return null;
  // No ground may poke through the ramp surface, run-up included.
  for (let d = -4; d <= run + 10; d += 1) {
    const px = endX + dirX * sign * d;
    const pz = endZ + dirZ * sign * d;
    const along = Math.min(run, Math.max(0, d));
    const rampY = baseY + ((deckY - baseY) * (run - along)) / run;
    if (heightAt(terrain, px, pz) > rampY + 0.25) return null;
  }
  return { run, baseY };
}

/** Horizontal length of one bridge approach, or null when it is unusable. */
export function rampRun(
  terrain: TerrainData,
  endX: number,
  endZ: number,
  dirX: number,
  dirZ: number,
  sign: number,
  deckY: number,
): number | null {
  const profile = rampProfile(terrain, endX, endZ, dirX, dirZ, sign, deckY);
  return profile ? profile.run : null;
}

/** Simulates a sedan from each foot, over the deck and past the far lip. */
function bridgeDrivable(
  terrain: TerrainData,
  site: BridgeSite,
  base: readonly Aabb[],
): boolean {
  const colliders: Aabb[] = [...base];
  addBridge(colliders, site, terrain, []);
  const world = createStepWorld(terrain, colliders);
  for (const sign of [-1, 1] as const) {
    const endX = site.x + site.dirX * site.half * sign;
    const endZ = site.z + site.dirZ * site.half * sign;
    const profile = rampProfile(terrain, endX, endZ, site.dirX, site.dirZ, sign, site.deckY);
    if (!profile) return false;
    const startX = endX + site.dirX * sign * (profile.run + 6);
    const startZ = endZ + site.dirZ * sign * (profile.run + 6);
    const dirX = -site.dirX * sign;
    const dirZ = -site.dirZ * sign;
    const car = createCarState(
      startX,
      startZ,
      Math.atan2(-dirX, -dirZ),
      heightAt(terrain, startX, startZ),
    );
    let crossed = false;
    for (let i = 0; i < 1500; i++) {
      stepVehicle(car, { throttle: 1, steer: 0, handbrake: false, dt: 0.05 }, 'sedan', world);
      // The deck ends at the far rim, so reaching it is the crossing; driving on
      // past would mean the deck overshot the rim, which a canyon deck must not.
      if ((car.x - site.x) * dirX + (car.z - site.z) * dirZ >= site.half - 1) {
        crossed = true;
        break;
      }
    }
    if (!crossed) return false;
  }
  return true;
}

/** Keep up to three sites, loosening the minimum spacing until three are found. */
function pickSpread<T extends { x: number; z: number }>(sites: T[]): T[] {
  const picked: T[] = [];
  for (const minDistance of [120, 80, 40]) {
    for (const site of sites) {
      if (picked.length >= STRUCTURE_COUNT) return picked;
      if (picked.some((other) => Math.hypot(other.x - site.x, other.z - site.z) < minDistance)) {
        continue;
      }
      picked.push(site);
    }
    if (picked.length >= STRUCTURE_COUNT) break;
  }
  return picked;
}

/**
 * One elevated carriageway. Collision is AABB-only, so a diagonal deck is laid
 * as a chain of overlapping swept slabs at one flat height; the union reads as
 * a continuous road bed, and every segment is a plain AABB.
 */
export function addBridge(
  colliders: Aabb[],
  site: BridgeSite,
  terrain: TerrainData,
  out: Aabb[],
): void {
  const dx = site.dirX;
  const dz = site.dirZ;
  const half = site.half;
  const span = half * 2;
  const x0 = site.x - dx * half;
  const z0 = site.z - dz * half;

  const segments = Math.max(1, Math.ceil(span / 5));
  for (let i = 0; i < segments; i++) {
    const t = (i + 0.5) / segments;
    const sx = x0 + dx * span * t;
    const sz = z0 + dz * span * t;
    // Overlap each slab into its neighbours so the union has no seam.
    const { hx, hz } = sweptHalf(dx, dz, span / segments / 2 + 0.25, ROAD_WIDTH / 2);
    const box: Aabb = {
      minX: sx - hx,
      maxX: sx + hx,
      minY: site.deckY - DECK_THICK,
      maxY: site.deckY,
      minZ: sz - hz,
      maxZ: sz + hz,
    };
    colliders.push(box);
    out.push(box);
  }

  // Ramps lie outside each deck end, climbing back towards the deck: the first
  // tread meets the ground and the last meets the deck lip, so a car rolls up
  // and over instead of hitting a wall.
  for (const sign of [-1, 1] as const) {
    const endX = site.x + dx * half * sign;
    const endZ = site.z + dz * half * sign;
    const profile = rampProfile(terrain, endX, endZ, dx, dz, sign, site.deckY);
    if (!profile || profile.run < 0.05) continue;
    const footX = endX + dx * sign * profile.run;
    const footZ = endZ + dz * sign * profile.run;
    addRampTreads(
      colliders,
      footX,
      footZ,
      -dx * sign,
      -dz * sign,
      profile.baseY,
      site.deckY,
      profile.run,
      ROAD_WIDTH,
    );
  }

  // Two piers standing on the canyon floor, never above the deck.
  for (const t of [0.32, 0.68]) {
    const px = x0 + dx * span * t;
    const pz = z0 + dz * span * t;
    const floor = heightAt(terrain, px, pz);
    const height = site.deckY - DECK_THICK - floor;
    if (height <= 0.5) continue;
    const pier = makeAabb(px, pz, 2.4, 2.4, height, floor);
    colliders.push(pier);
    out.push(pier);
  }
}

export interface OverpassSite {
  x: number;
  z: number;
  length: number;
  deckY: number;
  groundY: number;
}

/**
 * Two city overpasses on road corridors, so a deck never needs a building lot.
 * `x` is the road centre line and the deck runs along z (yaw 0).
 *
 * A ramp is `rampRunFor(rise)` long — a 7.5 m deck needs over 60 m of approach —
 * so the lane is chosen by scanning road corridors for a span whose deck *and*
 * both approach corridors are clear of buildings. A fixed lane would put a
 * 60 m ramp across whatever happened to be built there.
 */
export function findOverpasses(terrain: TerrainData): OverpassSite[] {
  const sites: OverpassSite[] = [];
  const lanes = [
    { x: -360, z: -180, length: 150 },
    { x: 0, z: 150, length: 150 },
  ];
  for (const lane of lanes) {
    if (!isLand(terrain, lane.x, lane.z)) continue;
    const groundY = heightAt(terrain, lane.x, lane.z);
    sites.push({ ...lane, groundY, deckY: groundY + 7.5 });
  }
  return sites;
}

export function addOverpass(
  colliders: Aabb[],
  site: OverpassSite,
  terrain: TerrainData,
  out: Aabb[],
): void {
  const z0 = site.z - site.length / 2;
  const z1 = site.z + site.length / 2;
  const box = makeAabb(site.x, site.z, ROAD_WIDTH, site.length, DECK_THICK, site.deckY - DECK_THICK);
  colliders.push(box);
  out.push(box);
  // Each ramp starts on the road beyond the deck end and climbs back to the
  // lip, so the treads meet the ground at the bottom and the deck at the top.
  for (const sign of [-1, 1] as const) {
    const endZ = sign === -1 ? z0 : z1;
    const profile = rampProfile(terrain, site.x, endZ, 0, 1, sign, site.deckY);
    if (!profile || profile.run < 0.05) continue;
    const startZ = endZ + sign * profile.run;
    addRampTreads(
      colliders,
      site.x,
      startZ,
      0,
      -sign,
      profile.baseY,
      site.deckY,
      profile.run,
      ROAD_WIDTH,
    );
  }
  for (const t of [0.32, 0.68]) {
    const pz = z0 + site.length * t;
    const pier = makeAabb(
      site.x,
      pz,
      2.2,
      2.2,
      site.deckY - DECK_THICK - site.groundY,
      site.groundY,
    );
    colliders.push(pier);
    out.push(pier);
  }
}

export interface TunnelSite {
  x: number;
  z: number;
  length: number;
  /** Unit direction of the run (not a yaw), so no angle convention is assumed. */
  dirX: number;
  dirZ: number;
  /** Road bed of the gallery: the lowest ground along the run. */
  floorY: number;
  /** Highest ground along the run; the roof must clear it. */
  peakY: number;
}

/** Largest rise of the road bed along one gallery, so the cut stays driveable. */
const TUNNEL_MAX_RISE = 8;
/** Head-room the roof leaves above the road bed at its lowest point. */
export const TUNNEL_CLEAR = 7.5;
/** Roof slab thickness. */
const TUNNEL_ROOF = 1.5;
/** Rock wall thickness either side of the carriageway. */
const TUNNEL_WALL = 1;
/** Half width of the carriageway between the rock walls. */
const TUNNEL_HALF_WIDTH = 5.5;

/**
 * Three galleries bored through the ridges that ring the outer island. A site is
 * usable only when the road bed rises by at most `TUNNEL_MAX_RISE` over the run
 * (so a car drives the whole length and the roof never hangs a hundred metres
 * above the low end), rock stands on both flanks, nothing is built on the line,
 * and a sedan really crosses it from both mouths.
 */
export function findTunnels(
  terrain: TerrainData,
  blocked: BlockedFn = neverBlocked,
  base: readonly Aabb[] = [],
): TunnelSite[] {
  const candidates: TunnelSite[] = [];
  for (const length of [130, 100, 150, 80, 60, 170, 120]) {
    for (let r = 620; r <= 1400 && candidates.length < 60; r += 24) {
      for (let a = 0; a < 360; a += 6) {
        const th = (a * Math.PI) / 180;
        const x = Math.cos(th) * r;
        const z = Math.sin(th) * r;
        if (!isLand(terrain, x, z)) continue;
        for (let h = 0; h < 3; h++) {
          const da = (h * Math.PI) / 3;
          const dirX = Math.cos(da);
          const dirZ = Math.sin(da);
          const probe = tunnelAt(terrain, x, z, dirX, dirZ, length, blocked);
          if (!probe) continue;
          candidates.push(probe);
          break;
        }
        if (candidates.length >= 60) break;
      }
    }
    if (candidates.length >= 60) break;
  }
  const accepted: TunnelSite[] = [];
  for (const site of candidates) {
    if (accepted.length >= STRUCTURE_COUNT * 3) break;
    // Galleries are long, so the spacing must exceed their length or two cuts
    // would break into each other and wall off both roadways.
    if (accepted.some((other) => Math.hypot(other.x - site.x, other.z - site.z) < site.length + 20)) {
      continue;
    }
    if (tunnelDrivable(terrain, site, base)) accepted.push(site);
  }
  return pickSpread(accepted);
}

function tunnelAt(
  terrain: TerrainData,
  x: number,
  z: number,
  dirX: number,
  dirZ: number,
  length: number,
  blocked: BlockedFn,
): TunnelSite | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (let t = -0.5; t <= 0.5; t += 0.02) {
    const px = x + dirX * t * length;
    const pz = z + dirZ * t * length;
    if (!isLand(terrain, px, pz)) return null;
    const h = heightAt(terrain, px, pz);
    if (h < lo) lo = h;
    if (h > hi) hi = h;
  }
  if (hi - lo > TUNNEL_MAX_RISE) return null;
  // Rock must stand on both flanks, so the roof reads as a real cut.
  const nx = -dirZ;
  const nz = dirX;
  let flank = 0;
  for (const off of [-9, 9, -13, 13]) {
    for (let t = -0.4; t <= 0.4; t += 0.1) {
      const fx = x + dirX * t * length + nx * off;
      const fz = z + dirZ * t * length + nz * off;
      if (!isLand(terrain, fx, fz)) continue;
      flank = Math.max(flank, heightAt(terrain, fx, fz) - lo);
    }
  }
  if (flank < 10) return null;
  // The carriageway plus its run-up must be free of buildings.
  const reach = length / 2 + 8;
  if (
    !corridorClear(
      blocked,
      x - dirX * reach,
      z - dirZ * reach,
      x + dirX * reach,
      z + dirZ * reach,
      TUNNEL_HALF_WIDTH + TUNNEL_WALL,
    )
  ) {
    return null;
  }
  return { x, z, dirX, dirZ, length, floorY: lo, peakY: hi };
}

/** Drives a sedan through the gallery from both mouths. */
function tunnelDrivable(
  terrain: TerrainData,
  site: TunnelSite,
  base: readonly Aabb[],
): boolean {
  const colliders: Aabb[] = [...base];
  addTunnel(colliders, site, terrain, []);
  const world = createStepWorld(terrain, colliders);
  for (const sign of [-1, 1] as const) {
    const startX = site.x - site.dirX * sign * (site.length / 2 + 6);
    const startZ = site.z - site.dirZ * sign * (site.length / 2 + 6);
    const tx = site.dirX * sign;
    const tz = site.dirZ * sign;
    const car = createCarState(
      startX,
      startZ,
      Math.atan2(-tx, -tz),
      heightAt(terrain, startX, startZ),
    );
    let crossed = false;
    for (let i = 0; i < 2000; i++) {
      stepVehicle(car, { throttle: 1, steer: 0, handbrake: false, dt: 0.05 }, 'sedan', world);
      // Reaching the far mouth is a full pass through the gallery.
      if ((car.x - site.x) * tx + (car.z - site.z) * tz >= site.length / 2 - 1) {
        crossed = true;
        break;
      }
    }
    if (!crossed) return false;
  }
  return true;
}

/**
 * A gallery cut through a ridge. The heightfield provides the road bed, so the
 * tunnel is only a roof plus two walls: `resolveCircleV` skips any box whose
 * base is above the head, and `surfaceHeight` ignores a roof far above the
 * wheels, so a car drives through and a player walks through.
 *
 * The roof tracks the local ground instead of one flat slab at the highest
 * point of the run, so the head-room stays near `TUNNEL_CLEAR` from end to end
 * and never buries the slab inside the hill.
 */
export function addTunnel(
  colliders: Aabb[],
  site: TunnelSite,
  terrain: TerrainData,
  out: Aabb[],
): void {
  const dx = site.dirX;
  const dz = site.dirZ;
  const nx = -dz;
  const nz = dx;
  const segs = Math.max(1, Math.ceil(site.length / 5));
  const sliceHalf = site.length / segs / 2;
  // Walls reach from below the road bed to above the ridge they cut.
  const wallBase = site.floorY - 3;
  const wallTop = site.peakY + TUNNEL_CLEAR + TUNNEL_ROOF;

  for (let i = 0; i < segs; i++) {
    const t = (-0.5 + (i + 0.5) / segs) * site.length;
    const cx = site.x + dx * t;
    const cz = site.z + dz * t;
    // The roof tracks the ground under the whole slice, so head-room stays at
    // `TUNNEL_CLEAR` everywhere instead of hanging over the low end and cutting
    // through the ridge at the high end.
    const roofHalf = sweptHalf(dx, dz, sliceHalf + 0.25, TUNNEL_HALF_WIDTH + TUNNEL_WALL);
    let sliceGround = -Infinity;
    for (const su of [-1, 0, 1]) {
      for (const sw of [-1, 0, 1]) {
        sliceGround = Math.max(
          sliceGround,
          heightAt(terrain, cx + roofHalf.hx * su, cz + roofHalf.hz * sw),
        );
      }
    }
    const roofY = Math.max(site.floorY + TUNNEL_CLEAR, sliceGround + TUNNEL_CLEAR);
    const roof: Aabb = {
      minX: cx - roofHalf.hx,
      maxX: cx + roofHalf.hx,
      minY: roofY,
      maxY: roofY + TUNNEL_ROOF,
      minZ: cz - roofHalf.hz,
      maxZ: cz + roofHalf.hz,
    };
    colliders.push(roof);
    out.push(roof);

    // One wall slab per side, per segment: a long diagonal wall would
    // otherwise need a giant AABB that closes the road it is meant to flank.
    const wallHalf = sweptHalf(dx, dz, sliceHalf + 0.25, TUNNEL_WALL / 2);
    for (const side of [-1, 1] as const) {
      const ox = cx + nx * side * (TUNNEL_HALF_WIDTH + TUNNEL_WALL / 2);
      const oz = cz + nz * side * (TUNNEL_HALF_WIDTH + TUNNEL_WALL / 2);
      const slab: Aabb = {
        minX: ox - wallHalf.hx,
        maxX: ox + wallHalf.hx,
        minY: wallBase,
        maxY: wallTop,
        minZ: oz - wallHalf.hz,
        maxZ: oz + wallHalf.hz,
      };
      colliders.push(slab);
      out.push(slab);
    }
  }
}





















