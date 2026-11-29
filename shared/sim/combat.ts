import { DEFAULT_UNLOCKED_WEAPONS, PLAYER, WEAPON_ORDER, WEAPONS } from '../config';
import type { WeaponId, WeaponSpec } from '../config';
import { clamp, rayAabb } from '../math';
import type { Aabb } from '../math';
import { segmentBlockedByTerrain } from '../terrain';
import type { TerrainData } from '../terrain';

export interface ShotTarget {
  id: number;
  x: number;
  y: number;
  z: number;
  alive: boolean;
}

export interface VehicleTarget {
  id: number;
  x: number;
  /** Altitude of the chassis; only aircraft fly above zero. */
  y: number;
  z: number;
  yaw: number;
  width: number;
  height: number;
  length: number;
  alive: boolean;
}

export interface ShotResult {
  kind: 'none' | 'world' | 'player' | 'vehicle';
  targetId: number;
  t: number;
  x: number;
  y: number;
  z: number;
}

export function shotDirection(yaw: number, pitch: number): { x: number; y: number; z: number } {
  const cosPitch = Math.cos(pitch);
  return {
    x: -Math.sin(yaw) * cosPitch,
    y: Math.sin(pitch),
    z: -Math.cos(yaw) * cosPitch,
  };
}

export function applySpread(
  dir: { x: number; y: number; z: number },
  spread: number,
  random: () => number = Math.random,
): { x: number; y: number; z: number } {
  if (spread <= 0) return dir;
  const yaw = Math.atan2(-dir.x, -dir.z) + (random() - 0.5) * spread * 2;
  const pitch = Math.asin(clamp(dir.y, -1, 1)) + (random() - 0.5) * spread * 2;
  return shotDirection(yaw, pitch);
}

export interface CastOptions {
  /** Heightfield, so a shot cannot pass through a ridge. */
  terrain?: TerrainData;
  /** Terrain sample spacing for the occlusion march, metres. */
  terrainStep?: number;
}

/**
 * First thing a shot hits: a static collider, a player, or a vehicle — whichever
 * is nearest. Passing `terrain` also stops the shot where the ground rises into
 * its path, which AABB colliders alone cannot express.
 */
export function castShot(
  origin: { x: number; y: number; z: number },
  dir: { x: number; y: number; z: number },
  range: number,
  targets: readonly ShotTarget[],
  colliders: readonly Aabb[],
  shooterId = -1,
  vehicles: readonly VehicleTarget[] = [],
  ignoreVehicleId = 0,
  options: CastOptions = {},
): ShotResult {
  let bestT = range;
  let kind: ShotResult['kind'] = 'none';
  let targetId = -1;
  const terrain = options.terrain;

  /** Terrain under the straight line out to `bestT`, if it is hit first. */
  const terrainT = (): number | null => {
    if (!terrain) return null;
    const ex = origin.x + dir.x * bestT;
    const ey = origin.y + dir.y * bestT;
    const ez = origin.z + dir.z * bestT;
    if (!segmentBlockedByTerrain(terrain, origin.x, origin.y, origin.z, ex, ey, ez, options.terrainStep ?? 2)) {
      return null;
    }
    // The march only says "blocked"; bisect for the exact stop distance so the
    // impact effect lands on the slope instead of at the far end of the shot.
    let lo = 0;
    let hi = bestT;
    for (let i = 0; i < 12; i++) {
      const mid = (lo + hi) / 2;
      const mx = origin.x + dir.x * mid;
      const my = origin.y + dir.y * mid;
      const mz = origin.z + dir.z * mid;
      if (segmentBlockedByTerrain(terrain, origin.x, origin.y, origin.z, mx, my, mz, options.terrainStep ?? 2)) {
        hi = mid;
      } else {
        lo = mid;
      }
      if (hi - lo < 0.05) break;
    }
    return hi;
  };

  for (const box of colliders) {
    const t = rayAabb(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, bestT, box);
    if (t !== null && t >= 0 && t < bestT) {
      bestT = t;
      kind = 'world';
      targetId = -1;
    }
  }

  for (const target of targets) {
    if (!target.alive || target.id === shooterId) continue;
    const box: Aabb = {
      minX: target.x - 0.45,
      maxX: target.x + 0.45,
      minY: target.y,
      maxY: target.y + PLAYER.height,
      minZ: target.z - 0.45,
      maxZ: target.z + 0.45,
    };
    const t = rayAabb(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, bestT, box);
    if (t !== null && t >= 0 && t < bestT) {
      bestT = t;
      kind = 'player';
      targetId = target.id;
    }
  }

  for (const vehicle of vehicles) {
    if (!vehicle.alive || vehicle.id === ignoreVehicleId) continue;
    const cos = Math.cos(vehicle.yaw);
    const sin = Math.sin(vehicle.yaw);
    const rx = origin.x - vehicle.x;
    const rz = origin.z - vehicle.z;
    const ox = rx * cos - rz * sin;
    const oz = rx * sin + rz * cos;
    const oy = origin.y - (vehicle.y ?? 0);
    const ldx = dir.x * cos - dir.z * sin;
    const ldz = dir.x * sin + dir.z * cos;
    const localBox: Aabb = {
      minX: -vehicle.width / 2,
      maxX: vehicle.width / 2,
      minY: 0,
      maxY: vehicle.height,
      minZ: -vehicle.length / 2,
      maxZ: vehicle.length / 2,
    };
    const t = rayAabb(ox, oy, oz, ldx, dir.y, ldz, bestT, localBox);
    if (t !== null && t >= 0 && t < bestT) {
      bestT = t;
      kind = 'vehicle';
      targetId = vehicle.id;
    }
  }

  const terrainHit = terrainT();
  if (terrainHit !== null && terrainHit < bestT) {
    bestT = terrainHit;
    kind = 'world';
    targetId = -1;
  }

  return {
    kind,
    targetId,
    t: bestT,
    x: origin.x + dir.x * bestT,
    y: origin.y + dir.y * bestT,
    z: origin.z + dir.z * bestT,
  };
}

export interface AmmoState {
  mag: number;
  reserve: number;
}

export interface Loadout {
  current: WeaponId;
  ammo: Record<WeaponId, AmmoState>;
  unlocked: number;
  reloadEnd: number;
  nextFire: number;
}

export function weaponBit(weapon: WeaponId): number {
  return 1 << WEAPONS[weapon].index;
}

export function hasWeapon(loadout: Loadout, weapon: WeaponId): boolean {
  return (loadout.unlocked & weaponBit(weapon)) !== 0;
}

export function unlockWeapon(loadout: Loadout, weapon: WeaponId): void {
  loadout.unlocked |= weaponBit(weapon);
  const spec = WEAPONS[weapon];
  loadout.ammo[weapon] = { mag: spec.magSize, reserve: spec.reserveMax };
}

export function refillAllAmmo(loadout: Loadout): void {
  for (const id of WEAPON_ORDER) {
    if (!hasWeapon(loadout, id)) continue;
    if (id === 'bat' || id === 'grenade') continue;
    const spec = WEAPONS[id];
    loadout.ammo[id].mag = spec.magSize;
    loadout.ammo[id].reserve = spec.reserveMax;
  }
}

export function createLoadout(unlocked = DEFAULT_UNLOCKED_WEAPONS): Loadout {
  const grenadeCarried = (unlocked & (1 << WEAPONS.grenade.index)) !== 0;
  return {
    current: 'pistol',
    unlocked,
    ammo: {
      bat: { mag: WEAPONS.bat.magSize, reserve: 0 },
      pistol: { mag: WEAPONS.pistol.magSize, reserve: 48 },
      smg: { mag: WEAPONS.smg.magSize, reserve: 90 },
      shotgun: { mag: WEAPONS.shotgun.magSize, reserve: WEAPONS.shotgun.reserveMax },
      carbine: { mag: WEAPONS.carbine.magSize, reserve: WEAPONS.carbine.reserveMax },
      grenade: { mag: grenadeCarried ? WEAPONS.grenade.magSize : 0, reserve: 0 },
    },
    reloadEnd: 0,
    nextFire: 0,
  };
}

export function castPellets(
  origin: { x: number; y: number; z: number },
  yaw: number,
  pitch: number,
  spec: WeaponSpec,
  targets: readonly ShotTarget[],
  colliders: readonly Aabb[],
  shooterId = -1,
  vehicles: readonly VehicleTarget[] = [],
  ignoreVehicleId = 0,
  random: () => number = Math.random,
  options: CastOptions = {},
): ShotResult[] {
  const baseDir = shotDirection(yaw, pitch);
  const count = Math.max(1, spec.pellets);
  const results: ShotResult[] = [];
  for (let i = 0; i < count; i++) {
    const dir = applySpread(baseDir, spec.spread, random);
    results.push(
      castShot(
        origin,
        dir,
        spec.range,
        targets,
        colliders,
        shooterId,
        vehicles,
        ignoreVehicleId,
        options,
      ),
    );
  }
  return results;
}

export function currentSpec(loadout: Loadout): WeaponSpec {
  return WEAPONS[loadout.current];
}

export function currentAmmo(loadout: Loadout): AmmoState {
  return loadout.ammo[loadout.current];
}

export function isReloading(loadout: Loadout, now: number): boolean {
  return loadout.reloadEnd > now;
}

export function canFire(loadout: Loadout, now: number): boolean {
  if (loadout.reloadEnd > now) return false;
  if (now < loadout.nextFire) return false;
  return currentAmmo(loadout).mag > 0;
}

export function consumeShot(loadout: Loadout, now: number): boolean {
  if (!canFire(loadout, now)) return false;
  const spec = currentSpec(loadout);
  const ammo = currentAmmo(loadout);
  ammo.mag -= 1;
  loadout.nextFire = now + spec.fireInterval;
  return true;
}

export function startReload(loadout: Loadout, now: number): boolean {
  const spec = currentSpec(loadout);
  const ammo = currentAmmo(loadout);
  if (loadout.reloadEnd > now || ammo.mag >= spec.magSize || ammo.reserve <= 0) return false;
  loadout.reloadEnd = now + spec.reloadTime;
  return true;
}

export function tickWeapon(loadout: Loadout, now: number): boolean {
  if (loadout.reloadEnd <= 0 || now < loadout.reloadEnd) return false;
  const spec = currentSpec(loadout);
  const ammo = currentAmmo(loadout);
  const needed = spec.magSize - ammo.mag;
  const loaded = Math.min(needed, ammo.reserve);
  ammo.mag += loaded;
  ammo.reserve -= loaded;
  loadout.reloadEnd = 0;
  return true;
}

export function switchWeapon(loadout: Loadout, weapon: WeaponId): boolean {
  if (!hasWeapon(loadout, weapon)) return false;
  if (loadout.current === weapon) return false;
  loadout.current = weapon;
  loadout.reloadEnd = 0;
  loadout.nextFire = 0;
  return true;
}

export function reloadRemaining(loadout: Loadout, now: number): number {
  return Math.max(0, loadout.reloadEnd - now);
}
