import type { CityLayout } from '../shared/city';
import { FREEMODE_EVENTS, RP_REWARDS, VEHICLES, VEHICLE_SLOPE } from '../shared/config';
import { clamp, dist2XZ, pointInsideAabb, wrapAngle } from '../shared/math';
import type { FreemodeEventKind, FreemodeEventState } from '../shared/protocol';
import type { TerrainData } from '../shared/terrain';
import { createCarState, createVehicleTuning, stepVehicle } from '../shared/sim/vehicle';
import type { StepWorld } from '../shared/sim/world';
import type { ServerPlayer, ServerVehicle } from './room';

export interface EventRoomBridge {
  city: CityLayout;
  terrain: TerrainData;
  world: StepWorld;
  players: Map<number, ServerPlayer>;
  vehicles: Map<number, ServerVehicle>;
  allocateVehicleId(): number;
  addWanted(player: ServerPlayer, minStars: number, increment: boolean): void;
  awardMoney(player: ServerPlayer, amount: number): void;
  broadcastEventMsg(text: string, tone?: 'ok' | 'warn' | 'bad'): void;
  notify(playerId: number, text: string, tone?: 'ok' | 'warn' | 'bad'): void;
  /** Optional progression hook, absent until the reputation system is wired. */
  awardRp?(
    playerId: number,
    reason: 'freemodeEvent',
    metric?: 'eventsWon',
    amount?: number,
  ): void;
}

const DIR_YAWS = [0, -Math.PI / 2, Math.PI, Math.PI / 2] as const;
const ARMORED_TRUCK_COLOR_SEED = 0x3b4856;

function intersectionCoord(index: number, half: number, pitch: number): number {
  return index * pitch - half;
}

/**
 * Generates a connected sequence of road-intersection checkpoints guaranteed
 * to stay clear of building colliders.
 *
 * Every checkpoint must also sit on solid ground a wheel can actually reach, so
 * the race never drops a gate at the bottom of the canyon or off the coast. The
 * field is optional: tests and callers without a terrain fall back to the old
 * flat-grid behaviour.
 */
export function generateRaceCheckpoints(
  city: CityLayout,
  count: number = FREEMODE_EVENTS.race.checkpointCount,
  rng: () => number = Math.random,
  world?: StepWorld,
): Array<{ x: number; z: number; y: number }> {
  const half = city.size / 2;
  const pitch = city.pitch;
  const minIdx = 1;
  const maxGx = Math.max(minIdx, city.blocksX - 1);
  const maxGz = Math.max(minIdx, city.blocksZ - 1);

  // Reject a grid intersection that is inside a structure (bridge deck, tunnel
  // roof) or on a grade a wheel cannot climb. With a `StepWorld` the collider
  // grid answers in ~2 µs; without one the linear scan is the fallback.
  const cache = new Map<string, boolean>();
  const usable = (gx: number, gz: number): boolean => {
    const key = `${gx},${gz}`;
    const known = cache.get(key);
    if (known !== undefined) return known;
    const x = intersectionCoord(gx, half, pitch);
    const z = intersectionCoord(gz, half, pitch);
    let ok = true;
    if (world) {
      if (!world.land(x, z)) ok = false;
      else if (world.slope && world.slope(x, z).deg > VEHICLE_SLOPE.limitDeg) ok = false;
      else {
        const boxes = world.grid.query(x, z, 2);
        ok = !boxes.some((box) => pointInsideAabb(x, z, box, 2));
      }
    } else {
      ok = !city.colliders.some((box) => pointInsideAabb(x, z, box, 2));
    }
    cache.set(key, ok);
    return ok;
  };

  const inGrid = (gx: number, gz: number): boolean =>
    gx >= minIdx && gx <= maxGx && gz >= minIdx && gz <= maxGz;

  /** Any usable cell, used to start and to bridge across an empty pocket. */
  const pickAny = (): { gx: number; gz: number } | null => {
    for (let attempt = 0; attempt < 80; attempt++) {
      const gx = minIdx + Math.floor(rng() * (maxGx - minIdx + 1));
      const gz = minIdx + Math.floor(rng() * (maxGz - minIdx + 1));
      if (usable(gx, gz)) return { gx, gz };
    }
    return null;
  };

  const start = pickAny();
  if (!start) return [];

  const points: Array<{ gx: number; gz: number }> = [start];
  const visited = new Set<string>([`${start.gx},${start.gz}`]);
  let gx = start.gx;
  let gz = start.gz;

  const dirs: ReadonlyArray<[number, number]> = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];

  for (let i = 1; i < count; i++) {
    const candidates: Array<{ gx: number; gz: number }> = [];
    for (const [dx, dz] of dirs) {
      for (const step of [1, 2]) {
        const nx = gx + dx * step;
        const nz = gz + dz * step;
        if (!inGrid(nx, nz)) continue;
        if (visited.has(`${nx},${nz}`)) continue;
        if (usable(nx, nz)) candidates.push({ gx: nx, gz: nz });
      }
    }

    if (candidates.length === 0) {
      // No adjacent usable cell: hop to any unvisited usable cell so the race
      // still has the planned number of gates rather than silently shrinking.
      const hop = pickAny();
      if (!hop || visited.has(`${hop.gx},${hop.gz}`)) break;
      gx = hop.gx;
      gz = hop.gz;
    } else {
      const pick = candidates[Math.floor(rng() * candidates.length)];
      gx = pick.gx;
      gz = pick.gz;
    }
    visited.add(`${gx},${gz}`);
    points.push({ gx, gz });
  }

  return points.map((pt) => {
    const x = Math.round(intersectionCoord(pt.gx, half, pitch) * 100) / 100;
    const z = Math.round(intersectionCoord(pt.gz, half, pitch) * 100) / 100;
    return { x, z, y: world ? world.ground(x, z) : 0 };
  });
}

/**
 * Picks an open plaza, park or container yard for a Turf War zone. A zone has to
 * be a place a crowd can actually stand, so blocks are chosen by kind first and
 * then filtered to solid ground.
 */
export function pickTurfZone(
  city: CityLayout,
  rng: () => number = Math.random,
  world?: StepWorld,
): { x: number; z: number; y: number; radius: number } {
  const openBlocks = city.blocks.filter(
    (b) =>
      b.kind === 'park' ||
      b.kind === 'lot' ||
      (b.kind === 'build' && (b.archetype === 'plaza' || b.archetype === 'container_yard')),
  );
  const usable = world
    ? openBlocks.filter((block) => world.land(block.x, block.z))
    : openBlocks;
  const pool = usable.length > 0 ? usable : openBlocks;
  if (pool.length > 0) {
    const block = pool[Math.floor(rng() * pool.length)];
    const x = Math.round(block.x * 100) / 100;
    const z = Math.round(block.z * 100) / 100;
    return {
      x,
      z,
      y: world ? world.ground(x, z) : 0,
      radius: FREEMODE_EVENTS.turf.radius,
    };
  }
  return { x: 0, z: 0, y: 0, radius: FREEMODE_EVENTS.turf.radius };
}

function randomIdleDelay(): number {
  const { idleMinSec, idleMaxSec } = FREEMODE_EVENTS;
  return idleMinSec + Math.random() * (idleMaxSec - idleMinSec);
}

function r2(value: number): number {
  return Math.round(value * 100) / 100;
}

export class FreemodeEventManager {
  phase: 'idle' | 'announce' | 'active' = 'idle';
  kind: FreemodeEventKind = 'armored_truck';
  timer = randomIdleDelay();

  // Armored truck state
  private truckVehicleId: number | null = null;
  private truckSpawn = { x: 0, z: 0, dir: 0 as 0 | 1 | 2 | 3, roadCoord: 0 };
  private truckLastIntersectKey = '';
  private readonly truckDamage = new Map<number, number>();

  // Race state
  private checkpoints: Array<{ x: number; z: number; y: number }> = [];
  private readonly raceProgress = new Map<number, number>();
  private readonly raceFinishOrder: number[] = [];

  // Turf state
  private turfZone = {
    x: 0,
    z: 0,
    y: 0,
    radius: FREEMODE_EVENTS.turf.radius as number,
  };
  private readonly turfScores = new Map<number, number>();

  get activeTruckId(): number | null {
    return this.truckVehicleId;
  }

  private clearEventData(room?: EventRoomBridge): void {
    if (this.truckVehicleId !== null && room) {
      const v = room.vehicles.get(this.truckVehicleId);
      if (v && !v.wrecked) {
        room.vehicles.delete(this.truckVehicleId);
      }
    }
    this.truckVehicleId = null;
    this.truckLastIntersectKey = '';
    this.truckDamage.clear();
    this.checkpoints = [];
    this.raceProgress.clear();
    this.raceFinishOrder.length = 0;
    this.turfScores.clear();
  }

  private cancel(room: EventRoomBridge): void {
    this.clearEventData(room);
    this.phase = 'idle';
    this.timer = randomIdleDelay();
  }

  startEvent(kind: FreemodeEventKind, room: EventRoomBridge, skipAnnounce = false): void {
    this.clearEventData(room);
    this.kind = kind;

    if (kind === 'armored_truck') {
      this.truckSpawn = this.pickTruckSpawn(room);
    } else if (kind === 'race') {
      this.checkpoints = generateRaceCheckpoints(
        room.city,
        FREEMODE_EVENTS.race.checkpointCount,
        Math.random,
        room.world,
      );
    } else {
      this.turfZone = pickTurfZone(room.city, Math.random, room.world);
    }

    if (skipAnnounce) {
      this.beginActive(room);
      return;
    }

    this.phase = 'announce';
    this.timer = FREEMODE_EVENTS.announceSec;
    const label =
      kind === 'armored_truck'
        ? 'Xe Bọc Thép Chở Tiền sắp xuất hiện!'
        : kind === 'race'
          ? 'Đua Checkpoint Thành Phố sắp bắt đầu — tới vạch xuất phát!'
          : 'Chiếm Vùng Lãnh Thổ sắp mở — tiến vào khu vực đánh dấu!';
    room.broadcastEventMsg(`[Sự kiện] ${label} (${FREEMODE_EVENTS.announceSec}s)`, 'warn');
  }

  private beginActive(room: EventRoomBridge): void {    this.phase = 'active';
    if (this.kind === 'armored_truck') {
      this.timer = FREEMODE_EVENTS.armoredTruck.durationSec;
      this.spawnArmoredTruck(room);
      room.broadcastEventMsg(
        '[Sự kiện] Xe Bọc Thép đã xuất hiện! Phá hủy xe để cướp tiền mặt!',
        'warn',
      );
    } else if (this.kind === 'race') {
      this.timer = FREEMODE_EVENTS.race.durationSec;
      room.broadcastEventMsg(
        `[Sự kiện] Đua Checkpoint bắt đầu! Chinh phục ${this.checkpoints.length} chốt nhanh nhất!`,
        'ok',
      );
    } else {
      this.timer = FREEMODE_EVENTS.turf.durationSec;
      room.broadcastEventMsg(
        `[Sự kiện] Chiếm Vùng bắt đầu! Giữ khu vực trong ${FREEMODE_EVENTS.turf.durationSec}s!`,
        'ok',
      );
    }
  }

  /**
   * Road intersection for the armoured truck, restricted to intersections that
   * are on solid ground, clear of structures and on a grade a truck can drive.
   * Falls back to the whole grid rather than cancelling the event.
   */
  private pickTruckSpawn(room: EventRoomBridge): {
    x: number;
    z: number;
    dir: 0 | 1 | 2 | 3;
    roadCoord: number;
  } {
    const half = room.city.size / 2;
    const pitch = room.city.pitch;
    const maxGx = Math.max(1, room.city.blocksX - 1);
    const maxGz = Math.max(1, room.city.blocksZ - 1);
    let fallback: { x: number; z: number } | null = null;

    for (let attempt = 0; attempt < 24; attempt++) {
      const gx = 1 + Math.floor(Math.random() * maxGx);
      const gz = 1 + Math.floor(Math.random() * maxGz);
      const sx = intersectionCoord(gx, half, pitch);
      const sz = intersectionCoord(gz, half, pitch);
      if (!fallback) fallback = { x: sx, z: sz };
      if (!room.world.land(sx, sz)) continue;
      if (room.world.slope && room.world.slope(sx, sz).deg > VEHICLE_SLOPE.limitDeg) continue;
      const dir = Math.floor(Math.random() * 4) as 0 | 1 | 2 | 3;
      const roadCoord = dir === 0 || dir === 2 ? sx : sz;
      return { x: sx, z: sz, dir, roadCoord };
    }

    const anchor = fallback ?? { x: 0, z: 0 };
    const dir = Math.floor(Math.random() * 4) as 0 | 1 | 2 | 3;
    return {
      x: anchor.x,
      z: anchor.z,
      dir,
      roadCoord: dir === 0 || dir === 2 ? anchor.x : anchor.z,
    };
  }

  private spawnArmoredTruck(room: EventRoomBridge): void {
    const id = room.allocateVehicleId();
    const laneOffset = room.city.roadWidth * 0.25;
    const { x, z, dir, roadCoord } = this.truckSpawn;
    const spawnX = dir === 0 ? roadCoord + laneOffset : dir === 2 ? roadCoord - laneOffset : x;
    const spawnZ = dir === 1 ? roadCoord + laneOffset : dir === 3 ? roadCoord - laneOffset : z;
    const car = createCarState(spawnX, spawnZ, DIR_YAWS[dir], room.world.ground(spawnX, spawnZ));
    const vehicle: ServerVehicle = {
      id,
      type: 'truck',
      car,
      heli: null,
      driverId: null,
      passengers: [],
      hp: FREEMODE_EVENTS.armoredTruck.maxHp,
      maxHp: FREEMODE_EVENTS.armoredTruck.maxHp,
      colorSeed: ARMORED_TRUCK_COLOR_SEED,
      wrecked: false,
      wreckedAt: 0,
      explodeAt: 0,
      armoredTruck: true,
      tuning: createVehicleTuning('truck'),
    };
    room.vehicles.set(id, vehicle);
    this.truckVehicleId = id;
  }

  tick(dt: number, _now: number, room: EventRoomBridge): void {
    if (room.players.size === 0) {
      if (this.phase !== 'idle') this.cancel(room);
      return;
    }

    this.timer -= dt;

    if (this.phase === 'idle') {
      if (this.timer <= 0) {
        const pool: FreemodeEventKind[] =
          room.players.size >= 2 ? ['armored_truck', 'race', 'turf'] : ['armored_truck', 'race'];
        const nextKind = pool[Math.floor(Math.random() * pool.length)];
        this.startEvent(nextKind, room);
      }
      return;
    }

    if (this.phase === 'announce') {
      if (this.timer <= 0) {
        this.beginActive(room);
      }
      return;
    }

    // Active phase
    if (this.kind === 'armored_truck') {
      this.tickArmoredTruck(dt, room);
    } else if (this.kind === 'race') {
      this.tickRace(room);
    } else {
      this.tickTurf(dt, room);
    }

    if (this.phase === 'active' && this.timer <= 0) {
      this.finishEvent(room);
    }
  }

  private tickArmoredTruck(dt: number, room: EventRoomBridge): void {
    if (this.truckVehicleId === null) return;
    const v = room.vehicles.get(this.truckVehicleId);
    if (!v || v.wrecked) return;
    // If a player hijacked it, let the player drive it normally
    if (v.driverId !== null) return;

    const half = room.city.size / 2;
    const pitch = room.city.pitch;
    const laneOffset = room.city.roadWidth * 0.25;

    const gx = Math.round((v.car.x + half) / pitch);
    const gz = Math.round((v.car.z + half) / pitch);
    const roadX = gx * pitch - half;
    const roadZ = gz * pitch - half;
    if (Math.abs(v.car.x - roadX) < 3.5 && Math.abs(v.car.z - roadZ) < 3.5) {
      const key = `${gx},${gz}`;
      if (key !== this.truckLastIntersectKey) {
        this.truckLastIntersectKey = key;
        const turnRoll = Math.random();
        if (turnRoll < 0.45) {
          this.truckSpawn.dir = ((this.truckSpawn.dir + (turnRoll < 0.225 ? 1 : 3)) % 4) as
            | 0
            | 1
            | 2
            | 3;
          this.truckSpawn.roadCoord =
            this.truckSpawn.dir === 0 || this.truckSpawn.dir === 2 ? roadX : roadZ;
        }
      }
    }

    const dir = this.truckSpawn.dir;
    const targetYaw = DIR_YAWS[dir];
    let laneError = 0;
    if (dir === 0) laneError = this.truckSpawn.roadCoord + laneOffset - v.car.x;
    else if (dir === 2) laneError = -(this.truckSpawn.roadCoord - laneOffset - v.car.x);
    else if (dir === 1) laneError = this.truckSpawn.roadCoord + laneOffset - v.car.z;
    else laneError = -(this.truckSpawn.roadCoord - laneOffset - v.car.z);

    const desiredYaw = wrapAngle(targetYaw - clamp(laneError * 0.12, -0.45, 0.45));
    const yawDiff = wrapAngle(desiredYaw - v.car.yaw);
    const steer = clamp(yawDiff * 1.4, -1, 1);
    const throttle = v.car.speed < FREEMODE_EVENTS.armoredTruck.cruiseSpeed ? 0.72 : 0;

    stepVehicle(v.car, { throttle, steer, handbrake: false, dt }, v.type, room.world);

    if (Math.abs(v.car.x) > half - pitch * 0.35 || Math.abs(v.car.z) > half - pitch * 0.35) {
      this.truckSpawn.dir = ((dir + 2) % 4) as 0 | 1 | 2 | 3;
      v.car.yaw = DIR_YAWS[this.truckSpawn.dir];
      v.car.speed = 0;
    }
  }

  private tickRace(room: EventRoomBridge): void {
    const total = this.checkpoints.length;
    if (total === 0) return;
    const radiusSq = FREEMODE_EVENTS.race.checkpointRadius * FREEMODE_EVENTS.race.checkpointRadius;

    for (const player of room.players.values()) {
      if (player.dead) continue;
      const progress = this.raceProgress.get(player.id) ?? 0;
      if (progress >= total) continue;

      const cp = this.checkpoints[progress];
      if (dist2XZ(player.move.x, player.move.z, cp.x, cp.z) <= radiusSq) {
        const next = progress + 1;
        this.raceProgress.set(player.id, next);
        if (next >= total) {
          this.raceFinishOrder.push(player.id);
          const rank = this.raceFinishOrder.length;
          room.broadcastEventMsg(`[Sự kiện] ${player.name} đã về đích hạng #${rank}!`, 'ok');
          if (this.raceFinishOrder.length >= Math.min(3, room.players.size)) {
            this.finishEvent(room);
            return;
          }
        } else {
          room.notify(player.id, `Qua chốt ${next}/${total}!`, 'ok');
        }
      }
    }
  }

  private tickTurf(dt: number, room: EventRoomBridge): void {
    const radiusSq = this.turfZone.radius * this.turfZone.radius;
    for (const player of room.players.values()) {
      if (player.dead) continue;
      if (dist2XZ(player.move.x, player.move.z, this.turfZone.x, this.turfZone.z) <= radiusSq) {
        this.turfScores.set(player.id, (this.turfScores.get(player.id) ?? 0) + dt);
      }
    }
  }

  onVehicleDamaged(vehicleId: number, attacker: ServerPlayer | null, dmg: number): void {
    if (this.phase !== 'active' || this.kind !== 'armored_truck') return;
    if (vehicleId !== this.truckVehicleId || !attacker || dmg <= 0) return;
    this.truckDamage.set(attacker.id, (this.truckDamage.get(attacker.id) ?? 0) + dmg);
  }

  onVehicleExploded(
    vehicleId: number,
    attacker: ServerPlayer | null,
    room: EventRoomBridge,
  ): void {
    if (this.phase !== 'active' || this.kind !== 'armored_truck') return;
    if (vehicleId !== this.truckVehicleId) return;

    const { minReward, maxReward, wantedStars } = FREEMODE_EVENTS.armoredTruck;
    const totalReward = minReward + Math.floor(Math.random() * (maxReward - minReward + 1));

    const sorted = [...this.truckDamage.entries()].sort((a, b) => b[1] - a[1]);
    const killer = attacker ?? (sorted[0] ? room.players.get(sorted[0][0]) ?? null : null);

    if (killer) {
      const topOtherEntry = sorted.find(([id]) => id !== killer.id);
      const topOther = topOtherEntry ? room.players.get(topOtherEntry[0]) ?? null : null;

      if (topOther) {
        const killerShare = Math.round(totalReward * 0.65);
        const assistShare = totalReward - killerShare;
        room.awardMoney(killer, killerShare);
        room.awardMoney(topOther, assistShare);
        room.awardRp?.(killer.id, 'freemodeEvent', 'eventsWon', RP_REWARDS.freemodeArmoredTruck);
        room.addWanted(killer, wantedStars, false);
        room.broadcastEventMsg(
          `[Sự kiện] ${killer.name} phá hủy Xe Bọc Thép (+$${killerShare}), ${topOther.name} hỗ trợ (+$${assistShare})!`,
          'ok',
        );
      } else {
        room.awardMoney(killer, totalReward);
        room.awardRp?.(killer.id, 'freemodeEvent', 'eventsWon', RP_REWARDS.freemodeArmoredTruck);
        room.addWanted(killer, wantedStars, false);
        room.broadcastEventMsg(
          `[Sự kiện] ${killer.name} cướp trọn Xe Bọc Thép: +$${totalReward}!`,
          'ok',
        );
      }
    } else {
      room.broadcastEventMsg('[Sự kiện] Xe Bọc Thép đã bị phá hủy!', 'warn');
    }

    this.cancel(room);
  }

  private finishEvent(room: EventRoomBridge): void {
    if (this.kind === 'armored_truck') {
      room.broadcastEventMsg('[Sự kiện] Xe Bọc Thép đã tẩu thoát an toàn!', 'warn');
    } else if (this.kind === 'race') {
      const rewards = FREEMODE_EVENTS.race.rewards;
      if (this.raceFinishOrder.length === 0) {
        room.broadcastEventMsg('[Sự kiện] Đua Checkpoint kết thúc — không ai về đích!', 'warn');
      } else {
        const winners: string[] = [];
        for (let i = 0; i < Math.min(rewards.length, this.raceFinishOrder.length); i++) {
          const player = room.players.get(this.raceFinishOrder[i]);
          if (!player) continue;
          const prize = rewards[i];
          room.awardMoney(player, prize);
          room.awardRp?.(player.id, 'freemodeEvent', 'eventsWon', RP_REWARDS.freemodeRaceFinish[i] ?? RP_REWARDS.freemodeRaceFinish.at(-1) ?? 0);
          winners.push(`#${i + 1} ${player.name} (+$${prize})`);
        }
        room.broadcastEventMsg(`[Sự kiện] Kết quả Đua: ${winners.join(' • ')}`, 'ok');
      }
    } else {
      const rewards = FREEMODE_EVENTS.turf.rewards;
      const ranked = [...this.turfScores.entries()]
        .filter(([, score]) => score >= 1)
        .sort((a, b) => b[1] - a[1]);
      if (ranked.length === 0) {
        room.broadcastEventMsg('[Sự kiện] Chiếm Vùng kết thúc — không có người thắng!', 'warn');
      } else {
        const winners: string[] = [];
        for (let i = 0; i < Math.min(rewards.length, ranked.length); i++) {
          const player = room.players.get(ranked[i][0]);
          if (!player) continue;
          const prize = rewards[i];
          room.awardMoney(player, prize);
          room.awardRp?.(player.id, 'freemodeEvent', 'eventsWon', RP_REWARDS.freemodeTurfTop[i] ?? 0);
          winners.push(`#${i + 1} ${player.name} (${Math.floor(ranked[i][1])}đ, +$${prize})`);
        }
        room.broadcastEventMsg(`[Sự kiện] Chiếm Vùng: ${winners.join(' • ')}`, 'ok');
      }
    }

    this.cancel(room);
  }

  snapshotFor(playerId: number, room: EventRoomBridge): FreemodeEventState | undefined {
    if (this.phase === 'idle') return undefined;

    const top = this.buildTop(room);
    const timeLeft = Math.max(0, r2(this.timer));

    if (this.kind === 'armored_truck') {
      let x = this.truckSpawn.x;
      let z = this.truckSpawn.z;
      if (this.truckVehicleId !== null) {
        const v = room.vehicles.get(this.truckVehicleId);
        if (v) {
          x = r2(v.car.x);
          z = r2(v.car.z);
        }
      }
      return {
        kind: 'armored_truck',
        phase: this.phase,
        timeLeft,
        x,
        z,
        y: r2(room.world.ground(x, z)),
        myScore: Math.round(this.truckDamage.get(playerId) ?? 0),
        top,
      };
    }

    if (this.kind === 'race') {
      const total = this.checkpoints.length;
      const progress = this.raceProgress.get(playerId) ?? 0;
      const cpIdx = this.phase === 'announce' ? 0 : Math.min(progress, Math.max(0, total - 1));
      const cp = this.checkpoints[cpIdx] ?? { x: 0, z: 0, y: 0 };
      const nextCp =
        this.phase === 'active' && progress + 1 < total ? this.checkpoints[progress + 1] : undefined;
      return {
        kind: 'race',
        phase: this.phase,
        timeLeft,
        x: cp.x,
        z: cp.z,
        y: cp.y,
        radius: FREEMODE_EVENTS.race.checkpointRadius,
        checkpoint: this.phase === 'announce' ? 0 : progress,
        totalCheckpoints: total,
        nextX: nextCp?.x,
        nextZ: nextCp?.z,
        nextY: nextCp?.y,
        myScore: progress,
        top,
      };
    }

    return {
      kind: 'turf',
      phase: this.phase,
      timeLeft,
      x: this.turfZone.x,
      z: this.turfZone.z,
      y: this.turfZone.y,
      radius: this.turfZone.radius,
      myScore: Math.floor(this.turfScores.get(playerId) ?? 0),
      top,
    };
  }

  private buildTop(room: EventRoomBridge): Array<[number, string, number]> {
    let entries: Array<[number, number]> = [];
    if (this.kind === 'armored_truck') {
      entries = [...this.truckDamage.entries()];
    } else if (this.kind === 'race') {
      entries = [...this.raceProgress.entries()];
    } else {
      entries = [...this.turfScores.entries()];
    }

    return entries
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([id, score]) => {
        const name = room.players.get(id)?.name ?? `#${id}`;
        return [id, name, Math.floor(score)];
      });
  }
}
