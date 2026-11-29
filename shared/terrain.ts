import { clamp, lerp } from './math';
import { hashString, mulberry32 } from './rng';

/** One heightfield vertex of the coastline, sampled every 8 m. */
export interface CoastPoint {
  x: number;
  z: number;
  h: number;
}

/**
 * Deterministic description of the asteroid world. The server and every client
 * rebuild the exact same field from `seed` + `version` + `res`.
 */
export interface TerrainData {
  seed: number;
  version: string;
  /** Half extent of the asteroid frame, metres (1440). */
  half: number;
  /** Heightfield resolution in metres (8). */
  res: number;
  /** Grid dimension = floor(half*2 / res) + 1. */
  n: number;
  /** Row-major heights, n*n, Float32Array. 0 inside the downtown disc. */
  heights: Float32Array;
  /** Land mask, n*n, Uint8 — 255 = solid ground, 0 = void. */
  land: Uint8Array;
  /** Coast polyline sampled every ~8 m, for the cliff mesh. */
  coast: CoastPoint[];
}

export const TERRAIN_M = {
  half: 1440,
  res: 8,
  /** Flat plateau radius; the whole existing city assumes y = 0 here. */
  cityDisc: 780,
  /** Smoothstep from the plateau out to full terrain. */
  cityBlend: 300,
  /** Kill plane for anyone who falls off the asteroid. */
  voidFloor: -160,
  /** Cliff height at the waterline, from the ground down into the void. */
  coastDrop: 90,
} as const;

/** Bumped whenever the generation algorithm changes, never per seed. */
export const TERRAIN_VERSION = 'asteroid-1';

export const DEFAULT_TERRAIN_SEED = 1337;

const TAU = Math.PI * 2;

/** Two harbours carved into the coast, both anchored on the waterline. */
const BAYS: ReadonlyArray<{ x: number; z: number; r: number }> = [
  { x: -950, z: -560, r: 280 },
  { x: -330, z: 1010, r: 250 },
];

/** Three ridge arcs across the northern rim. `center` is an atan2(z, x) angle. */
const MOUNTAIN_ARCS: ReadonlyArray<{ center: number; width: number; peak: number }> = [
  { center: -2.36, width: 0.11, peak: 118 },
  { center: -2.1, width: 0.1, peak: 146 },
  { center: -1.84, width: 0.1, peak: 122 },
];

const CRATER = { x: 520, z: 640, radius: 300, depth: 55, rim: 38 };
const CANYON = { angle: 0.55, width: 55, depth: 62 };

function buildPerm(): Uint8Array {
  const base = new Uint8Array(256);
  for (let i = 0; i < 256; i++) base[i] = i;
  const rand = mulberry32(hashString('gta-vn.terrain.perm'));
  for (let i = 255; i > 0; i--) {
    const j = (rand() * (i + 1)) | 0;
    const swap = base[i];
    base[i] = base[j];
    base[j] = swap;
  }
  const perm = new Uint8Array(512);
  for (let i = 0; i < 512; i++) perm[i] = base[i & 255];
  return perm;
}

const PERM = buildPerm();

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/** Value noise in [0, 1], permutation-table hashed, allocation free. */
function noise2(x: number, z: number): number {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const xf = fade(x - xi);
  const zf = fade(z - zi);
  const x0 = xi & 255;
  const z0 = zi & 255;
  const x1 = (xi + 1) & 255;
  const z1 = (zi + 1) & 255;
  const a = PERM[PERM[x0] + z0] / 255;
  const b = PERM[PERM[x1] + z0] / 255;
  const c = PERM[PERM[x0] + z1] / 255;
  const d = PERM[PERM[x1] + z1] / 255;
  return lerp(lerp(a, b, xf), lerp(c, d, xf), zf);
}

/** Fractal value noise in [0, 1]. */
function fbm(x: number, z: number, octaves: number): number {
  let amplitude = 0.5;
  let frequency = 1;
  let sum = 0;
  let total = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amplitude * noise2(x * frequency, z * frequency);
    total += amplitude;
    amplitude *= 0.5;
    frequency *= 2;
  }
  return total > 0 ? sum / total : 0;
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Angular distance wrapped into [0, PI]. */
function angleDistance(a: number, b: number): number {
  let d = (a - b) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return Math.abs(d);
}

/** Mountain height added at (x, z) with polar (rr, theta). */
function mountainHeight(rr: number, theta: number, x: number, z: number): number {
  const band = smoothstep(1000, 1160, rr) * (1 - smoothstep(1220, 1360, rr));
  if (band <= 0) return 0;
  let height = 0;
  for (let i = 0; i < MOUNTAIN_ARCS.length; i++) {
    const arc = MOUNTAIN_ARCS[i];
    const falloff = 1 - smoothstep(arc.width, arc.width * 2.2, angleDistance(theta, arc.center));
    if (falloff <= 0) continue;
    const ridges = fbm(x / 240 + i * 7.3, z / 240 - i * 4.1, 4);
    height = Math.max(height, arc.peak * falloff * band * (0.72 + 0.42 * ridges));
  }
  return height;
}

/** Bowl plus raised rim at the impact crater. */
function craterHeight(dx: number, dz: number): number {
  const d = Math.hypot(dx, dz) / CRATER.radius;
  if (d <= 1) return -CRATER.depth * (1 - d * d);
  if (d <= 1.45) return CRATER.rim * Math.sin(Math.PI * ((d - 1) / 0.45));
  return 0;
}

/** Perpendicular trench carved along the canyon axis. */
function canyonHeight(x: number, z: number): number {
  const cos = Math.cos(CANYON.angle);
  const sin = Math.sin(CANYON.angle);
  const perpendicular = Math.abs(x * sin - z * cos);
  if (perpendicular >= CANYON.width) return 0;
  return -CANYON.depth * (1 - smoothstep(0, CANYON.width, perpendicular));
}

function landValue(x: number, z: number, shiftX: number, shiftZ: number): number {
  const theta = Math.atan2(z, x);
  const rr = Math.hypot(x, z);
  const wobble =
    1 +
    0.14 * Math.sin(3 * theta + 0.7) +
    0.1 * Math.sin(5 * theta + 2.1) +
    0.06 * Math.sin(7 * theta + 4.3) +
    0.16 * (fbm(Math.cos(theta) * 2 + 9 + shiftX, Math.sin(theta) * 2 + 5 + shiftZ, 3) - 0.5);
  let edge = TERRAIN_M.half * 0.82 * wobble;
  for (let i = 0; i < BAYS.length; i++) {
    const bay = BAYS[i];
    const d = Math.hypot(x - bay.x, z - bay.z) / bay.r;
    if (d < 1) edge = Math.min(edge, rr * (0.4 + 0.6 * d * d));
  }
  // Never let the ocean reach the city rings, even where the wobble dips.
  edge = Math.max(edge, TERRAIN_M.cityDisc + TERRAIN_M.res * 4);
  return 1 - smoothstep(edge - 80, edge + 25, rr);
}

/** Bilinear height at a world position. Deterministic, allocation free. */
export function heightAt(t: TerrainData, x: number, z: number): number {
  const n = t.n;
  const res = t.res;
  const half = t.half;
  const fx = (x + half) / res;
  const fz = (z + half) / res;
  const cx = fx < 0 ? 0 : fx > n - 1 ? n - 1 : fx;
  const cz = fz < 0 ? 0 : fz > n - 1 ? n - 1 : fz;
  const ix = Math.min(n - 2, Math.floor(cx));
  const iz = Math.min(n - 2, Math.floor(cz));
  const tx = cx - ix;
  const tz = cz - iz;
  const heights = t.heights;
  const row = iz * n + ix;
  const h00 = heights[row];
  const h10 = heights[row + 1];
  const h01 = heights[row + n];
  const h11 = heights[row + n + 1];
  return lerp(lerp(h00, h10, tx), lerp(h01, h11, tx), tz);
}

/** True when (x, z) is solid ground (not the void). */
export function isLand(t: TerrainData, x: number, z: number): boolean {
  const n = t.n;
  const res = t.res;
  const half = t.half;
  const fx = (x + half) / res;
  const fz = (z + half) / res;
  if (fx < 0 || fz < 0 || fx > n - 1 || fz > n - 1) return false;
  const ix = Math.min(n - 2, Math.floor(fx));
  const iz = Math.min(n - 2, Math.floor(fz));
  const tx = fx - ix;
  const tz = fz - iz;
  const land = t.land;
  const row = iz * n + ix;
  const a = land[row] / 255;
  const b = land[row + 1] / 255;
  const c = land[row + n] / 255;
  const d = land[row + n + 1] / 255;
  return lerp(lerp(a, b, tx), lerp(c, d, tx), tz) > 0.5;
}

/**
 * Signed surface gradient at a world position: `dx`/`dz` are rise per metre,
 * `deg` is the slope angle of the surface normal.
 */
export function slopeAt(
  t: TerrainData,
  x: number,
  z: number,
): { dx: number; dz: number; deg: number } {
  const half = t.half;
  const stepXNeg = Math.max(-half, x - t.res);
  const stepXPos = Math.min(half, x + t.res);
  const stepZNeg = Math.max(-half, z - t.res);
  const stepZPos = Math.min(half, z + t.res);
  const dx =
    (heightAt(t, stepXPos, z) - heightAt(t, stepXNeg, z)) / (stepXPos - stepXNeg || 1);
  const dz =
    (heightAt(t, x, stepZPos) - heightAt(t, x, stepZNeg)) / (stepZPos - stepZNeg || 1);
  const deg = (Math.atan(Math.hypot(dx, dz)) * 180) / Math.PI;
  return { dx, dz, deg };
}

/**
 * True when the heightfield blocks the straight line between two points. Walks
 * the segment and compares the ray height with the terrain at each step, so a
 * shot or a sightline over a 27 m ridge is stopped instead of passing through.
 * `step` is the sampling distance in metres; 2 m is below the 8 m grid and
 * catches every ridge a bullet would hit.
 */
export function segmentBlockedByTerrain(
  t: TerrainData,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  step = 2,
): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const length = Math.hypot(dx, dy, dz);
  if (length < 1e-6) return false;
  const steps = Math.max(1, Math.ceil(length / Math.max(0.5, step)));
  for (let i = 1; i < steps; i++) {
    const f = i / steps;
    const x = ax + dx * f;
    const z = az + dz * f;
    if (!isLand(t, x, z)) continue;
    if (ay + dy * f < heightAt(t, x, z)) return true;
  }
  return false;
}
export function generateTerrain(seed: number = DEFAULT_TERRAIN_SEED): TerrainData {
  const half = TERRAIN_M.half;
  const res = TERRAIN_M.res;
  const n = Math.floor((half * 2) / res) + 1;
  const heights = new Float32Array(n * n);
  const land = new Uint8Array(n * n);

  const rnd = mulberry32(hashString(`gta-vn.terrain:${seed}`));
  const shiftX = rnd() * 0.97;
  const shiftZ = rnd() * 0.53;
  const hillX = rnd() * 97;
  const hillZ = rnd() * 53;
  const detailX = rnd() * 211;
  const detailZ = rnd() * 173;
  const relief = 0.9 + rnd() * 0.25;
  const plateauEdge = TERRAIN_M.cityDisc + TERRAIN_M.res * 2;
  const coastBlendEnd = TERRAIN_M.cityDisc + TERRAIN_M.cityBlend;

  for (let iz = 0; iz < n; iz++) {
    const z = iz * res - half;
    for (let ix = 0; ix < n; ix++) {
      const x = ix * res - half;
      const theta = Math.atan2(z, x);
      const rr = Math.hypot(x, z);

      // Rolling hills fade in across the blend ring; the fine detail rides on
      // top so the plateau edge never shows a hard seam.
      const blend = smoothstep(TERRAIN_M.cityDisc, coastBlendEnd, rr);
      let h = 0;
      if (blend > 0) {
        h += blend * (10 + 36 * fbm(x / 520 - hillX, z / 520 + hillZ, 4)) * relief;
        h += blend * (fbm(x / 60 + detailX, z / 60 - detailZ, 3) - 0.5) * 7;
      }

      h += mountainHeight(rr, theta, x, z);
      h += craterHeight(x - CRATER.x, z - CRATER.z);
      // The canyon belongs to the mid ring: keep it out of the flat core.
      h += canyonHeight(x, z) * smoothstep(820, 900, rr);

      // The downtown plateau is absolutely flat: no grid vertex inside the
      // plateau band may carry any height, so bilinear stays exactly 0. The
      // crater at (520, 640) reaches into that band, so every feature fades in
      // across a long ramp instead of ending in one vertical step.
      if (rr <= plateauEdge) h = 0;
      else h *= smoothstep(plateauEdge, plateauEdge + 80, rr);

      heights[iz * n + ix] = h;
      land[iz * n + ix] = landValue(x, z, shiftX, shiftZ) > 0.5 ? 255 : 0;
    }
  }

  const terrain: TerrainData = {
    seed,
    version: TERRAIN_VERSION,
    half,
    res,
    n,
    heights,
    land,
    coast: [],
  };

  const coastCount = 960;
  const coast: CoastPoint[] = new Array(coastCount);
  for (let i = 0; i < coastCount; i++) {
    const theta = (i / coastCount) * TAU;
    const cx = Math.cos(theta);
    const sz = Math.sin(theta);
    let inside = 0;
    let outside = half * 1.15;
    for (let step = 0; step < 26; step++) {
      const mid = (inside + outside) * 0.5;
      const mx = cx * mid;
      const mz = sz * mid;
      const alive =
        Math.abs(mx) <= half && Math.abs(mz) <= half
          ? landValue(mx, mz, shiftX, shiftZ)
          : 0;
      if (alive > 0.5) inside = mid;
      else outside = mid;
    }
    const radius = (inside + outside) * 0.5;
    const px = cx * radius;
    const pz = sz * radius;
    coast[i] = { x: px, z: pz, h: heightAt(terrain, px, pz) };
  }
  terrain.coast = coast;

  return terrain;
}

const terrainCache = new Map<string, TerrainData>();

/**
 * Shared asteroid field for a seed. Generation costs ~130 ms, so the server and
 * the client build it once and reuse the same object for the whole session.
 */
export function getTerrain(seed: number = DEFAULT_TERRAIN_SEED): TerrainData {
  const key = `${seed}`;
  const cached = terrainCache.get(key);
  if (cached) return cached;
  const terrain = generateTerrain(seed);
  terrainCache.set(key, terrain);
  return terrain;
}
