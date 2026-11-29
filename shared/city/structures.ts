import { DISTRICTS } from '../config';
import { makeAabb } from '../math';
import type { Aabb } from '../math';
import type { TerrainData } from '../terrain';
import { heightAt, isLand } from '../terrain';
import { STAIR_RISE } from './blocks';

/**
 * Append a run of step colliders from `fromY` to `toY`, starting at `(x, z)`
 * and walking along the unit direction `(dirX, dirZ)`. Each riser stays within
 * `VEHICLE_RAMP.stepHeight`, so a car rolls up it as continuous ground.
 */
export function addRamp(
  colliders: Aabb[],
  x: number,
  z: number,
  dirX: number,
  dirZ: number,
  fromY: number,
  toY: number,
  length: number,
  width: number,
): void {
  const rise = toY - fromY;
  if (Math.abs(rise) < 1e-3) return;
  const steps = Math.max(1, Math.ceil(Math.abs(rise) / STAIR_RISE));
  const riser = rise / steps;
  const tread = length / steps;
  const base = Math.min(fromY, toY);
  // A step's long side runs along the slope; its short side carries the width.
  const stepAlong = Math.abs(dirX) * tread + Math.abs(dirZ) * width;
  const stepAcross = Math.abs(dirZ) * tread + Math.abs(dirX) * width;
  for (let i = 0; i < steps; i++) {
    const top = fromY + riser * (i + 1);
    const height = top - base;
    if (height <= 1e-3) continue;
    colliders.push(
      makeAabb(
        x + dirX * tread * (i + 0.5),
        z + dirZ * tread * (i + 0.5),
        stepAlong + 0.4,
        stepAcross + 0.4,
        height,
        base,
      ),
    );
  }
}

export interface BridgeSite {
  x: number;
  z: number;
  /** Unit direction of the crossing, perpendicular to the canyon axis. */
  dirX: number;
  dirZ: number;
  span: number;
  deckY: number;
}

/**
 * Three canyon crossings along the trench. The canyon runs on the `angle`
 * axis, so a crossing travels perpendicular to it at radius `r`: both rims
 * must be on land and the trench below must be deep.
 */
export function findCanyonCrossings(terrain: TerrainData): BridgeSite[] {
  const sites: BridgeSite[] = [];
  const { angle, halfWidth } = DISTRICTS.canyon;
  const ax = Math.cos(angle);
  const az = Math.sin(angle);
  const dirX = -Math.sin(angle);
  const dirZ = Math.cos(angle);
  const halfSpan = halfWidth * 0.62;
  for (let r = 780; r <= 1270; r += 5) {
    const cx = ax * r;
    const cz = az * r;
    const x0 = cx - dirX * halfSpan;
    const z0 = cz - dirZ * halfSpan;
    const x1 = cx + dirX * halfSpan;
    const z1 = cz + dirZ * halfSpan;
    if (!isLand(terrain, x0, z0) || !isLand(terrain, x1, z1)) continue;
    const mid = heightAt(terrain, cx, cz);
    // The deck sits at the higher rim; the low side gets a longer ramp.
    const deckY = Math.max(heightAt(terrain, x0, z0), heightAt(terrain, x1, z1));
    if (deckY - mid < 12) continue;
    sites.push({ x: cx, z: cz, dirX, dirZ, span: halfSpan * 2, deckY });
  }
  return pickSpread(sites);
}

/** Keep three sites, loosening the minimum spacing until three are found. */
function pickSpread<T extends { x: number; z: number }>(sites: T[]): T[] {
  const picked: T[] = [];
  for (const minDistance of [140, 80, 40]) {
    for (const site of sites) {
      if (picked.length >= 3) return picked;
      if (picked.some((other) => Math.hypot(other.x - site.x, other.z - site.z) < minDistance)) {
        continue;
      }
      picked.push(site);
    }
    if (picked.length >= 3) break;
  }
  return picked;
}

/**
 * One elevated carriageway. Collision is AABB-only, so a diagonal deck is laid
 * as a chain of overlapping slabs at one flat height; the union reads as a
 * continuous 14 m wide road bed, and every segment is a plain AABB.
 */
export function addBridge(
  colliders: Aabb[],
  site: BridgeSite,
  terrain: TerrainData,
  out: Aabb[],
): void {
  const width = 14;
  const dx = site.dirX;
  const dz = site.dirZ;
  const half = site.span / 2;
  const x0 = site.x - dx * half;
  const z0 = site.z - dz * half;
  const x1 = site.x + dx * half;
  const z1 = site.z + dz * half;

  const segments = Math.max(1, Math.ceil(site.span / 5));
  for (let i = 0; i < segments; i++) {
    const t = (i + 0.5) / segments;
    const sx = x0 + dx * site.span * t;
    const sz = z0 + dz * site.span * t;
    // Half extents: the swept footprint of one slab plus the road half width.
    const hx = (Math.abs(dx) * site.span) / segments / 2 + width / 2;
    const hz = (Math.abs(dz) * site.span) / segments / 2 + width / 2;
    const box: Aabb = {
      minX: sx - hx,
      maxX: sx + hx,
      minY: site.deckY - 0.6,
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
  const ramp = (endX: number, endZ: number, sign: number): void => {
    const rise = site.deckY - heightAt(terrain, endX, endZ);
    if (rise < 0.05) return;
    const run = Math.max(24, rise * 3);
    const startX = endX + dx * sign * run;
    const startZ = endZ + dz * sign * run;
    addRamp(colliders, startX, startZ, -dx * sign, -dz * sign, heightAt(terrain, startX, startZ), site.deckY, run, width);
  };
  ramp(x0, z0, -1);
  ramp(x1, z1, 1);

  // Two piers standing on the canyon floor, never above the deck.
  for (const t of [0.32, 0.68]) {
    const px = x0 + dx * site.span * t;
    const pz = z0 + dz * site.span * t;
    const floor = heightAt(terrain, px, pz);
    const height = site.deckY - 0.6 - floor;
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
 */
export function findOverpasses(terrain: TerrainData): OverpassSite[] {
  const lanes = [
    { x: -360, z: -180, length: 150 },
    { x: 0, z: 150, length: 150 },
  ];
  const sites: OverpassSite[] = [];
  for (const lane of lanes) {
    if (!isLand(terrain, lane.x, lane.z)) continue;
    const groundY = heightAt(terrain, lane.x, lane.z);
    sites.push({ ...lane, groundY, deckY: groundY + 7.5 });
  }
  return sites;
}

export function addOverpass(colliders: Aabb[], site: OverpassSite, out: Aabb[]): void {
  const width = 14;
  const z0 = site.z - site.length / 2;
  const z1 = site.z + site.length / 2;
  const box = makeAabb(site.x, site.z, width, site.length, 0.6, site.deckY - 0.6);
  colliders.push(box);
  out.push(box);
  // Each ramp starts on the road beyond the deck end and climbs back to the
  // lip, so the treads meet the ground at the bottom and the deck at the top.
  const rise = site.deckY - site.groundY;
  const run = Math.max(24, rise * 3);
  addRamp(colliders, site.x, z0 - run, 0, 1, site.groundY, site.deckY, run, width);
  addRamp(colliders, site.x, z1 + run, 0, -1, site.groundY, site.deckY, run, width);
  for (const t of [0.32, 0.68]) {
    const pz = z0 + site.length * t;
    const pier = makeAabb(site.x, pz, 2.2, 2.2, site.deckY - 0.6 - site.groundY, site.groundY);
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
  floorY: number;
}

/**
 * Three galleries bored through the ridges that ring the outer island. Each
 * site is a flat drivable run with rock standing on both flanks, so the roof
 * reads as a real cut through the hill.
 */
export function findTunnels(terrain: TerrainData): TunnelSite[] {
  const probes: Array<{ x: number; z: number; dirX: number; dirZ: number; length: number }> = [
    { x: -648, z: -864, dirX: 1, dirZ: 0, length: 130 },
    { x: -576, z: -792, dirX: 1, dirZ: 0, length: 130 },
    { x: -504, z: -936, dirX: 0, dirZ: 1, length: 130 },
  ];
  return probes.map((probe) => {
    // Highest ground along the run, so the roof always clears the road bed.
    let floorY = heightAt(terrain, probe.x, probe.z);
    for (let t = -0.5; t <= 0.5; t += 0.1) {
      floorY = Math.max(
        floorY,
        heightAt(terrain, probe.x + probe.dirX * t * probe.length, probe.z + probe.dirZ * t * probe.length),
      );
    }
    return { ...probe, floorY };
  });
}

/**
 * A gallery cut through a ridge. The heightfield provides the road bed, so the
 * tunnel is only a roof plus two walls: `resolveCircleV` skips any box whose
 * base is above the head, and `surfaceHeight` ignores a roof far above the
 * wheels, so a car drives through and a player walks through.
 */
export function addTunnel(
  colliders: Aabb[],
  site: TunnelSite,
  terrain: TerrainData,
  out: Aabb[],
): void {
  const width = 11;
  const wall = 1;
  const clear = 7.5;
  const dx = site.dirX;
  const dz = site.dirZ;
  const nx = -dz;
  const nz = dx;
  const segs = Math.max(1, Math.ceil(site.length / 5));
  let lowest = site.floorY;
  for (let i = 0; i <= segs; i++) {
    const t = -0.5 + i / segs;
    lowest = Math.min(lowest, heightAt(terrain, site.x + dx * t * site.length, site.z + dz * t * site.length));
  }
  const wallHeight = site.floorY + clear - lowest;
  for (let i = 0; i < segs; i++) {
    const t = (-0.5 + (i + 0.5) / segs) * site.length;
    const cx = site.x + dx * t;
    const cz = site.z + dz * t;
    const hx = (Math.abs(dx) * site.length) / segs / 2 + width / 2;
    const hz = (Math.abs(dz) * site.length) / segs / 2 + width / 2;
    const roof: Aabb = {
      minX: cx - hx,
      maxX: cx + hx,
      minY: site.floorY + clear,
      maxY: site.floorY + clear + 1.5,
      minZ: cz - hz,
      maxZ: cz + hz,
    };
    colliders.push(roof);
    out.push(roof);
    // One wall slab per side, per segment: a long diagonal wall would
    // otherwise need a giant AABB that closes the road it is meant to flank.
    const wx = (Math.abs(dx) * site.length) / segs / 2 + wall / 2;
    const wz = (Math.abs(dz) * site.length) / segs / 2 + wall / 2;
    for (const side of [-1, 1]) {
      const ox = cx + nx * side * (width / 2 + wall / 2);
      const oz = cz + nz * side * (width / 2 + wall / 2);
      const slab: Aabb = {
        minX: ox - wx,
        maxX: ox + wx,
        minY: lowest,
        maxY: lowest + wallHeight,
        minZ: oz - wz,
        maxZ: oz + wz,
      };
      colliders.push(slab);
      out.push(slab);
    }
  }
}
