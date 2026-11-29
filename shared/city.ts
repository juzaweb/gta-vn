/**
 * City layout facade.
 *
 * The generator is split by concern so each file stays reviewable:
 * - `city/types.ts` — the data model and tuning tables
 * - `city/districts.ts` — the pure eight-district lookup
 * - `city/blocks.ts` — block kits, buildings, parking, roof stairs
 * - `city/structures.ts` — bridges, overpasses, tunnels and ramps
 * - `city/poi.ts` — clustered POIs, helipads, landmarks
 * - `city/generate.ts` — the single deterministic assembler
 *
 * Everything public is re-exported here, so callers keep importing `shared/city`.
 */
export * from './city/types';
export { districtAt } from './city/districts';
export {
  STAIR_RISE,
  addParking,
  addRoofStairs,
  buildBlock,
  minCorner,
  pickWeighted,
  spaceIsFree,
  subdivide,
} from './city/blocks';
export {
  RAMP_MAX_GRADE_TAN,
  TUNNEL_CLEAR,
  addBridge,
  addOverpass,
  addTunnel,
  findCanyonCrossings,
  findOverpasses,
  findTunnels,
  rampRun,
} from './city/structures';
export { generateLandmarks, generatePois, pickHelipads } from './city/poi';
export { findNearestPoi, findSpawn, generateCity, getCity, isPositionFree } from './city/generate';