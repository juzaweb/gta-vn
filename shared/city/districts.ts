import { DISTRICTS } from '../config';
import type { TerrainData } from '../terrain';
import type { DistrictId } from './types';

/**
 * District of a world position. Pure and deterministic: the same point always
 * maps to the same district, so nothing extra has to be stored.
 */
export function districtAt(x: number, z: number, terrain: TerrainData): DistrictId {
  const rr = Math.hypot(x, z);
  const d = DISTRICTS;
  if (rr <= d.downtownRadius) return 'downtown';
  if (Math.hypot(x - d.mine.x, z - d.mine.z) <= d.mine.radius) return 'mine';
  if (Math.hypot(x - d.industrial.x, z - d.industrial.z) <= d.industrial.radius) {
    return 'industrial';
  }
  const theta = Math.atan2(z, x);
  const far = rr > d.commercialRadius;
  if (far && Math.abs(x * Math.sin(d.canyon.angle) - z * Math.cos(d.canyon.angle)) < d.canyon.halfWidth) {
    return 'canyon';
  }
  if (far && theta >= d.mountain.from && theta <= d.mountain.to) return 'mountain';
  if (rr <= d.commercialRadius) return 'commercial';
  if (rr <= d.residentialRadius) {
    // The east and south rings carry the housing; the rest is coastline.
    return x >= 0 || z >= 0 ? 'residential' : 'coast';
  }
  return 'coast';
}
