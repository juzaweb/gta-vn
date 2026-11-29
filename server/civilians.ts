import {
  CIVILIANS,
  INTEREST_RADIUS_SQ,
  PLAYER,
  PLAYER_FLAG,
  SKIN_COLORS,
} from '../shared/config';
import { districtAt, spaceIsFree } from '../shared/city';
import type { CityBlock, CityLayout } from '../shared/city';
import { dist2XZ, forwardX, forwardZ, wrapAngle } from '../shared/math';
import type { CivilianRow, GameEvent } from '../shared/protocol';
import type { ShotTarget } from '../shared/sim/combat';
import { createPlayerState, stepPlayer } from '../shared/sim/player';
import type { PlayerMoveState } from '../shared/sim/player';
import type { StepWorld } from '../shared/sim/world';
import type { TerrainData } from '../shared/terrain';
import type { ServerPlayer } from './room';

export const CIVILIAN_ID_OFFSET = 10000;

export interface ServerCivilian {
  id: number;
  move: PlayerMoveState;
  hp: number;
  dead: boolean;
  deadAt: number;
  skin: number;
  state: 'walk' | 'flee';
  fleeUntil: number;
  threatX: number;
  threatZ: number;
  walkYaw: number;
  turnAt: number;
  lastRamAt: number;
}

export interface CivilianRoomBridge {
  city: CityLayout;
  terrain: TerrainData;
  world: StepWorld;
  players: Map<number, ServerPlayer>;
  events: GameEvent[];
  addWanted(player: ServerPlayer, minStars: number, increment: boolean): void;
  /** Optional progression hook, absent until the reputation system is wired. */
  awardRp?(
    playerId: number,
    reason: 'civilianKill',
    metric?: 'civilianKills',
    amount?: number,
  ): void;
}

function r2(value: number): number {
  return Math.round(value * 100) / 100;
}

const CARDINAL_YAWS = [0, Math.PI / 2, Math.PI, -Math.PI / 2];

export class CivilianManager {
  readonly civilians = new Map<number, ServerCivilian>();
  private nextId = 1;
  private spawnAccum = 0;
  private blockCacheVersion = '';
  private blockCache: CityBlock[] = [];
  private blockCacheByDistrict = new Map<string, CityBlock[]>();
  private readonly rowCandidates: Array<{ civ: ServerCivilian; d: number }> = [];
  private readonly rowBuffer: ServerCivilian[] = [];

  tick(dt: number, now: number, room: CivilianRoomBridge): void {
    for (const [id, civ] of this.civilians) {
      if (civ.dead && now >= civ.deadAt + CIVILIANS.despawnDeadSec) {
        this.civilians.delete(id);
      }
    }

    if (room.players.size === 0) {
      this.civilians.clear();
      return;
    }

    const despawnSq = CIVILIANS.despawnDist * CIVILIANS.despawnDist;
    for (const [id, civ] of this.civilians) {
      if (!this.isNearAnyPlayer(civ.move.x, civ.move.z, room.players, despawnSq)) {
        this.civilians.delete(id);
      }
    }

    this.spawnAccum += dt;
    if (this.spawnAccum >= 0.6) {
      this.spawnAccum = 0;
      this.ensurePool(now, room);
    }

    for (const civ of this.civilians.values()) {
      if (civ.dead) continue;
      if (civ.state === 'flee') {
        if (now >= civ.fleeUntil) {
          civ.state = 'walk';
          civ.walkYaw = CARDINAL_YAWS[Math.floor(Math.random() * CARDINAL_YAWS.length)];
          civ.turnAt = now + 4 + Math.random() * 6;
        } else {
          const dx = civ.move.x - civ.threatX;
          const dz = civ.move.z - civ.threatZ;
          const fleeYaw = Math.atan2(-dx, -dz);
          stepPlayer(
            civ.move,
            {
              forward: 0.85,
              strafe: 0,
              jump: false,
              sprint: true,
              dt,
              yaw: fleeYaw,
              pitch: 0,
            },
            room.world,
          );
          continue;
        }
      }

      if (now >= civ.turnAt) {
        const turn = Math.random() < 0.5 ? Math.PI / 2 : -Math.PI / 2;
        civ.walkYaw = wrapAngle(civ.walkYaw + turn);
        civ.turnAt = now + 5 + Math.random() * 8;
      } else {
        const probeX = civ.move.x + forwardX(civ.walkYaw) * 1.4;
        const probeZ = civ.move.z + forwardZ(civ.walkYaw) * 1.4;
        if (!spaceIsFree(room.world.grid, probeX, probeZ, PLAYER.radius + 0.15)) {
          civ.walkYaw = wrapAngle(civ.walkYaw + (Math.random() < 0.5 ? Math.PI / 2 : -Math.PI / 2));
          civ.turnAt = now + 4 + Math.random() * 6;
        }
      }

      stepPlayer(
        civ.move,
        {
          forward: 0.52,
          strafe: 0,
          jump: false,
          sprint: false,
          dt,
          yaw: civ.walkYaw,
          pitch: 0,
        },
        room.world,
      );
    }
  }

  spawnFleeing(x: number, z: number, threatX: number, threatZ: number, now: number, room: CivilianRoomBridge): void {
    if (this.civilians.size >= CIVILIANS.maxGlobal) return;
    if (!spaceIsFree(room.world.grid, x, z, PLAYER.radius + 0.1)) return;
    const id = this.nextId++;
    const yaw = Math.atan2(-(x - threatX), -(z - threatZ));
    this.civilians.set(id, {
      id,
      move: createPlayerState(x, z, yaw, room.world.ground(x, z)),
      hp: CIVILIANS.maxHealth,
      dead: false,
      deadAt: 0,
      skin: Math.floor(Math.random() * SKIN_COLORS.length),
      state: 'flee',
      fleeUntil: now + CIVILIANS.fleeDurationMin + Math.random() * (CIVILIANS.fleeDurationMax - CIVILIANS.fleeDurationMin),
      threatX,
      threatZ,
      walkYaw: yaw,
      turnAt: now + 6,
      lastRamAt: 0,
    });
  }

  alertGunshot(x: number, z: number, now: number): void {
    this.alertRadius(x, z, CIVILIANS.gunshotHearRadius, now);
  }

  alertExplosion(x: number, z: number, now: number): void {
    this.alertRadius(x, z, CIVILIANS.explosionHearRadius, now);
  }

  anyNear(x: number, z: number, radius: number): boolean {
    const rSq = radius * radius;
    for (const civ of this.civilians.values()) {
      if (!civ.dead && dist2XZ(x, z, civ.move.x, civ.move.z) <= rSq) return true;
    }
    return false;
  }

  appendShotTargets(out: ShotTarget[]): void {
    for (const civ of this.civilians.values()) {
      if (civ.dead) continue;
      out.push({
        id: -(CIVILIAN_ID_OFFSET + civ.id),
        x: civ.move.x,
        y: civ.move.y,
        z: civ.move.z,
        alive: true,
      });
    }
  }

  damageCivilian(
    civId: number,
    amount: number,
    attacker: ServerPlayer | null,
    weapon: number,
    now: number,
    room: CivilianRoomBridge,
  ): void {
    const civ = this.civilians.get(civId);
    if (!civ || civ.dead) return;
    civ.hp = Math.max(0, civ.hp - amount);
    if (attacker) {
      room.events.push({
        k: 'hit',
        id: attacker.id,
        target: -(CIVILIAN_ID_OFFSET + civ.id),
        dmg: Math.round(amount),
      });
      civ.state = 'flee';
      civ.threatX = attacker.move.x;
      civ.threatZ = attacker.move.z;
      civ.fleeUntil = now + CIVILIANS.fleeDurationMax;
    }

    if (civ.hp > 0) return;

    civ.dead = true;
    civ.deadAt = now;
    if (attacker) {
      const reward =
        CIVILIANS.moneyMin + Math.floor(Math.random() * (CIVILIANS.moneyMax - CIVILIANS.moneyMin + 1));
      attacker.money += reward;
      room.addWanted(attacker, 1, true);
      room.events.push({
        k: 'kill',
        id: attacker.id,
        target: -(CIVILIAN_ID_OFFSET + civ.id),
        weapon,
      });
      room.awardRp?.(attacker.id, 'civilianKill', 'civilianKills');
    }
  }

  /**
   * Rows for one client: only the nearest `CIVILIANS.maxRows` pedestrians within
   * the interest radius. Culling by distance keeps the snapshot bounded even
   * when 240 people are alive across the map.
   */
  rowsFor(px: number, pz: number): CivilianRow[] {
    const nearest = this.nearestCivilians(px, pz, CIVILIANS.maxRows);
    const rows: CivilianRow[] = [];
    for (const civ of nearest) {
      let flags = 0;
      if (civ.dead) flags |= PLAYER_FLAG.dead;
      else {
        const speed = Math.hypot(civ.move.vx, civ.move.vz);
        if (speed > 0.6) flags |= PLAYER_FLAG.moving;
        if (civ.state === 'flee' && speed > 3.8) flags |= PLAYER_FLAG.sprinting;
      }
      rows.push([
        civ.id,
        r2(civ.move.x),
        r2(civ.move.z),
        r2(civ.move.yaw),
        civ.skin,
        flags,
      ]);
    }
    // Nearest-first is the right send order; the client does not care.
    return rows.sort((a, b) => a[0] - b[0]);
  }

  /** In-place partial selection of the closest `limit` pedestrians. */
  private nearestCivilians(px: number, pz: number, limit: number): ServerCivilian[] {
    const within = this.rowCandidates;
    within.length = 0;
    for (const civ of this.civilians.values()) {
      const d = dist2XZ(px, pz, civ.move.x, civ.move.z);
      if (d > INTEREST_RADIUS_SQ) continue;
      within.push({ civ, d });
    }
    if (within.length > limit) {
      within.sort((a, b) => a.d - b.d);
      within.length = limit;
    }
    const out = this.rowBuffer;
    out.length = 0;
    for (const entry of within) out.push(entry.civ);
    return out;
  }

  private alertRadius(x: number, z: number, radius: number, now: number): void {
    const rSq = radius * radius;
    for (const civ of this.civilians.values()) {
      if (civ.dead) continue;
      if (dist2XZ(x, z, civ.move.x, civ.move.z) > rSq) continue;
      civ.state = 'flee';
      civ.threatX = x;
      civ.threatZ = z;
      civ.fleeUntil =
        now +
        CIVILIANS.fleeDurationMin +
        Math.random() * (CIVILIANS.fleeDurationMax - CIVILIANS.fleeDurationMin);
    }
  }

  private isNearAnyPlayer(
    x: number,
    z: number,
    players: Map<number, ServerPlayer>,
    radiusSq: number,
  ): boolean {
    for (const p of players.values()) {
      if (dist2XZ(x, z, p.move.x, p.move.z) <= radiusSq) return true;
    }
    return false;
  }

  private ensurePool(now: number, room: CivilianRoomBridge): void {
    const playerList = [...room.players.values()];
    if (playerList.length === 0) return;

    this.groupBlocks(room);

    let attempts = 0;
    while (this.civilians.size < CIVILIANS.maxGlobal && attempts < 12) {
      attempts += 1;
      const anchor = playerList[Math.floor(Math.random() * playerList.length)];
      const pos = this.findSidewalkSpawn(anchor, room);
      if (!pos) continue;
      const id = this.nextId++;
      const yaw = CARDINAL_YAWS[Math.floor(Math.random() * CARDINAL_YAWS.length)];
      this.civilians.set(id, {
        id,
        move: createPlayerState(pos.x, pos.z, yaw, room.world.ground(pos.x, pos.z)),
        hp: CIVILIANS.maxHealth,
        dead: false,
        deadAt: 0,
        skin: Math.floor(Math.random() * SKIN_COLORS.length),
        state: 'walk',
        fleeUntil: 0,
        threatX: 0,
        threatZ: 0,
        walkYaw: yaw,
        turnAt: now + 4 + Math.random() * 8,
        lastRamAt: 0,
      });
    }
  }

  /**
   * Blocks grouped by district, cached per city version. Pedestrians prefer the
   * district the anchor is standing in, which keeps a crowd on one plaza instead
   * of sprinkling one walker per block across the whole asteroid.
   */
  private groupBlocks(room: CivilianRoomBridge): readonly CityBlock[] {
    if (this.blockCacheVersion === room.city.version && this.blockCache.length > 0) {
      return this.blockCache;
    }
    const byDistrict = new Map<string, CityBlock[]>();
    const all: CityBlock[] = [];
    for (const block of room.city.blocks) {
      // Downtown is all towers, so keep its kerbs too.
      if (block.kind === 'build' && block.district !== 'downtown') continue;
      all.push(block);
      const bucket = byDistrict.get(block.district);
      if (bucket) bucket.push(block);
      else byDistrict.set(block.district, [block]);
    }
    this.blockCacheVersion = room.city.version;
    this.blockCache = all;
    this.blockCacheByDistrict = byDistrict;
    return all;
  }

  private findSidewalkSpawn(
    anchor: ServerPlayer,
    room: CivilianRoomBridge,
  ): { x: number; z: number } | null {
    const district = districtAt(anchor.move.x, anchor.move.z, room.terrain);
    const local = this.blockCacheByDistrict.get(district);
    const blocks = local && local.length > 0 ? local : this.blockCache;
    if (blocks.length === 0) return null;
    const minDistSq = 25 * 25;
    const maxDistSq = CIVILIANS.despawnDist * CIVILIANS.despawnDist * 0.5;

    for (let i = 0; i < 10; i++) {
      const block = blocks[Math.floor(Math.random() * blocks.length)];
      if (dist2XZ(anchor.move.x, anchor.move.z, block.x, block.z) > maxDistSq) continue;

      const edgeOffset = block.w / 2 - 1.5;
      const along = (Math.random() - 0.5) * (block.w - 6);
      const side = Math.floor(Math.random() * 4);
      const x =
        side === 0 ? block.x + along : side === 1 ? block.x + along : side === 2 ? block.x - edgeOffset : block.x + edgeOffset;
      const z =
        side === 0 ? block.z - edgeOffset : side === 1 ? block.z + edgeOffset : block.z + along;

      if (dist2XZ(anchor.move.x, anchor.move.z, x, z) < minDistSq) continue;
      if (!this.isFree(room, x, z, PLAYER.radius + 0.15)) continue;
      return { x, z };
    }
    return null;
  }

  /** Grid-backed footprint test: the linear scan is far too slow per tick. */
  private isFree(room: CivilianRoomBridge, x: number, z: number, radius: number): boolean {
    return spaceIsFree(room.world.grid, x, z, radius);
  }
}
