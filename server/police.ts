import {
  INTEREST_RADIUS_SQ,
  PLAYER,
  PLAYER_FLAG,
  POLICE,
  VEHICLES,
  WEAPONS,
} from '../shared/config';
import type { WeaponId } from '../shared/config';
import { isPositionFree } from '../shared/city';
import type { CityLayout } from '../shared/city';
import { clamp, dist2XZ, forwardX, forwardZ, rightX, rightZ, wrapAngle } from '../shared/math';
import type { GameEvent, PoliceRow } from '../shared/protocol';
import { applySpread, castShot, shotDirection } from '../shared/sim/combat';
import type { ShotTarget } from '../shared/sim/combat';
import { createPlayerState, stepPlayer } from '../shared/sim/player';
import type { PlayerMoveState } from '../shared/sim/player';
import { createCarState, createVehicleTuning, stepVehicle } from '../shared/sim/vehicle';
import type { StepWorld } from '../shared/sim/world';
import type { ServerPlayer, ServerVehicle } from './room';

export interface ServerCop {
  id: number;
  move: PlayerMoveState;
  hp: number;
  dead: boolean;
  deadAt: number;
  weapon: WeaponId;
  nextFire: number;
  targetId: number | null;
  vehicleId: number | null;
  stuckTime: number;
  reverseUntil: number;
}

export interface PoliceRoomBridge {
  city: CityLayout;
  world: StepWorld;
  players: Map<number, ServerPlayer>;
  vehicles: Map<number, ServerVehicle>;
  events: GameEvent[];
  allocateVehicleId(): number;
  damageFromCop(copId: number, victim: ServerPlayer, amount: number, weapon: number): void;
  /** Optional progression hook, absent until the reputation system is wired. */
  awardRp?(
    playerId: number,
    reason: 'copKill',
    metric?: 'copKills',
    amount?: number,
  ): void;
}

function r2(value: number): number {
  return Math.round(value * 100) / 100;
}

function desiredForces(wanted: number): { foot: number; cars: number } {
  switch (wanted) {
    case 1:
      return { foot: 2, cars: 0 };
    case 2:
      return { foot: 2, cars: 1 };
    case 3:
      return { foot: 3, cars: 2 };
    case 4:
      return { foot: 4, cars: 3 };
    case 5:
      return { foot: 6, cars: 3 };
    default:
      return { foot: 0, cars: 0 };
  }
}

export class PoliceManager {
  readonly cops = new Map<number, ServerCop>();
  readonly policeVehicles = new Set<number>();
  private nextCopId = 1;
  private spawnAccum = 0;

  tick(dt: number, now: number, room: PoliceRoomBridge): void {
    const wantedPlayers: ServerPlayer[] = [];
    for (const player of room.players.values()) {
      if (player.wanted > 0 && !player.dead) wantedPlayers.push(player);
    }

    for (const [id, cop] of this.cops) {
      if (cop.dead && now >= cop.deadAt + POLICE.despawnDeadSec) {
        this.cops.delete(id);
      }
    }

    for (const vid of this.policeVehicles) {
      const v = room.vehicles.get(vid);
      if (!v || v.wrecked) this.policeVehicles.delete(vid);
    }

    if (wantedPlayers.length === 0) {
      this.cleanupIdleForces(room);
      return;
    }

    this.spawnAccum += dt;
    if (this.spawnAccum >= 1) {
      this.spawnAccum = 0;
      this.ensureForces(wantedPlayers, now, room);
    }

    for (const cop of this.cops.values()) {
      if (cop.dead) continue;
      const target = this.pickTarget(cop, wantedPlayers);
      if (!target) continue;

      const distSq = dist2XZ(cop.move.x, cop.move.z, target.move.x, target.move.z);
      if (distSq > POLICE.despawnDist * POLICE.despawnDist) {
        this.despawnCop(cop, room);
        continue;
      }

      cop.targetId = target.id;
      cop.weapon = target.wanted >= 3 ? 'smg' : 'pistol';

      if (cop.vehicleId !== null) {
        this.updateVehicleCop(cop, target, dt, now, room);
      } else {
        this.updateFootCop(cop, target, dt, now, room);
      }
    }
  }

  anyCopSees(player: ServerPlayer, city: CityLayout): boolean {
    const sightSq = POLICE.sightRadius * POLICE.sightRadius;
    for (const cop of this.cops.values()) {
      if (cop.dead) continue;
      if (dist2XZ(cop.move.x, cop.move.z, player.move.x, player.move.z) > sightSq) continue;
      if (this.hasLineOfSight(cop.move.x, cop.move.z, player.move.x, player.move.z, city)) {
        return true;
      }
    }
    return false;
  }

  appendShotTargets(out: ShotTarget[]): void {
    for (const cop of this.cops.values()) {
      if (cop.dead || cop.vehicleId !== null) continue;
      out.push({
        id: -cop.id,
        x: cop.move.x,
        y: cop.move.y,
        z: cop.move.z,
        alive: true,
      });
    }
  }

  damageCop(
    copId: number,
    amount: number,
    killer: ServerPlayer,
    weapon: number,
    now: number,
    room: PoliceRoomBridge,
  ): void {
    const cop = this.cops.get(copId);
    if (!cop || cop.dead) return;
    cop.hp = Math.max(0, cop.hp - amount);
    room.events.push({ k: 'hit', id: killer.id, target: -cop.id, dmg: Math.round(amount) });
    if (cop.hp > 0) return;

    cop.dead = true;
    cop.deadAt = now;
    if (cop.vehicleId !== null) {
      const vehicle = room.vehicles.get(cop.vehicleId);
      if (vehicle && vehicle.driverId === -cop.id) {
        vehicle.driverId = null;
        vehicle.car.speed = 0;
      }
      cop.vehicleId = null;
    }

    killer.money += POLICE.killReward;
    killer.wanted = Math.min(5, killer.wanted + 1);
    killer.evading = false;
    killer.evadeTimer = POLICE.evadeBaseSec + killer.wanted * POLICE.evadePerStarSec;
    room.events.push({ k: 'kill', id: killer.id, target: -cop.id, weapon });
    room.awardRp?.(killer.id, 'copKill', 'copKills');
  }

  rowsFor(px: number, pz: number): PoliceRow[] {
    const rows: PoliceRow[] = [];
    for (const cop of this.cops.values()) {
      if (dist2XZ(px, pz, cop.move.x, cop.move.z) > INTEREST_RADIUS_SQ) continue;
      let flags = 0;
      if (cop.dead) flags |= PLAYER_FLAG.dead;
      else {
        if (cop.vehicleId !== null) flags |= PLAYER_FLAG.inVehicle;
        else if (Math.hypot(cop.move.vx, cop.move.vz) > 0.8) flags |= PLAYER_FLAG.moving;
        if (Math.hypot(cop.move.vx, cop.move.vz) > 5.2) flags |= PLAYER_FLAG.sprinting;
      }
      rows.push([
        cop.id,
        r2(cop.move.x),
        r2(cop.move.y),
        r2(cop.move.z),
        r2(cop.move.yaw),
        Math.round(cop.hp),
        WEAPONS[cop.weapon].index,
        flags,
      ]);
    }
    return rows;
  }

  private ensureForces(
    wantedPlayers: ServerPlayer[],
    now: number,
    room: PoliceRoomBridge,
  ): void {
    for (const player of wantedPlayers) {
      const want = desiredForces(player.wanted);
      let activeFoot = 0;
      let activeCars = 0;

      for (const cop of this.cops.values()) {
        if (cop.dead) continue;
        if (dist2XZ(cop.move.x, cop.move.z, player.move.x, player.move.z) > INTEREST_RADIUS_SQ) {
          continue;
        }
        if (cop.vehicleId !== null) activeCars += 1;
        else activeFoot += 1;
      }

      while (activeCars < want.cars && this.canSpawnVehicle() && this.canSpawnCop()) {
        if (!this.spawnPoliceCar(player, now, room)) break;
        activeCars += 1;
      }

      while (activeFoot < want.foot && this.canSpawnCop()) {
        if (!this.spawnFootCop(player, now, room)) break;
        activeFoot += 1;
      }
    }
  }

  private canSpawnCop(): boolean {
    return this.cops.size < POLICE.maxUnitsGlobal;
  }

  private canSpawnVehicle(): boolean {
    return this.policeVehicles.size < POLICE.maxVehiclesGlobal;
  }

  private spawnFootCop(player: ServerPlayer, now: number, room: PoliceRoomBridge): boolean {
    const pos = this.findRoadSpawn(player, room, 46, 86, 1.0);
    if (!pos) return false;
    const id = this.nextCopId++;
    const yaw = Math.atan2(-(player.move.x - pos.x), -(player.move.z - pos.z));
    this.cops.set(id, {
      id,
      move: createPlayerState(pos.x, pos.z, yaw),
      hp: POLICE.maxHealth,
      dead: false,
      deadAt: 0,
      weapon: player.wanted >= 3 ? 'smg' : 'pistol',
      nextFire: now + 0.6,
      targetId: player.id,
      vehicleId: null,
      stuckTime: 0,
      reverseUntil: 0,
    });
    return true;
  }

  private spawnPoliceCar(player: ServerPlayer, now: number, room: PoliceRoomBridge): boolean {
    const pos = this.findRoadSpawn(player, room, 58, 105, 2.0);
    if (!pos) return false;
    const copId = this.nextCopId++;
    const vehicleId = room.allocateVehicleId();
    const yaw = Math.atan2(-(player.move.x - pos.x), -(player.move.z - pos.z));

    const maxHp = VEHICLES.police.maxHp;
    const vehicle: ServerVehicle = {
      id: vehicleId,
      type: 'police',
      car: createCarState(pos.x, pos.z, yaw, room.world.ground(pos.x, pos.z)),
      heli: null,
      driverId: -copId,
      passengers: [],
      hp: maxHp,
      maxHp,
      wrecked: false,
      wreckedAt: 0,
      explodeAt: 0,
      tuning: createVehicleTuning('police'),
    };
    room.vehicles.set(vehicleId, vehicle);
    this.policeVehicles.add(vehicleId);

    this.cops.set(copId, {
      id: copId,
      move: createPlayerState(pos.x, pos.z, yaw),
      hp: POLICE.maxHealth,
      dead: false,
      deadAt: 0,
      weapon: player.wanted >= 3 ? 'smg' : 'pistol',
      nextFire: now + 0.8,
      targetId: player.id,
      vehicleId,
      stuckTime: 0,
      reverseUntil: 0,
    });
    return true;
  }

  private findRoadSpawn(
    player: ServerPlayer,
    room: PoliceRoomBridge,
    minDist: number,
    maxDist: number,
    radius: number,
  ): { x: number; z: number } | null {
    const { city } = room;
    const half = city.size / 2;
    const pitch = city.pitch;
    const forwardBias = player.wanted >= 4 ? 0.65 : 0.25;
    const pfx = forwardX(player.move.yaw);
    const pfz = forwardZ(player.move.yaw);

    for (let attempt = 0; attempt < 20; attempt++) {
      const baseAngle =
        attempt < 10 && Math.random() < forwardBias
          ? Math.atan2(pfx, pfz) + (Math.random() - 0.5) * 1.4
          : Math.random() * Math.PI * 2;
      const dist = minDist + Math.random() * (maxDist - minDist);
      const rawX = player.move.x + Math.sin(baseAngle) * dist;
      const rawZ = player.move.z + Math.cos(baseAngle) * dist;

      // Snap to nearest road centerline on the city grid
      const roadX = Math.round((rawX + half) / pitch) * pitch - half;
      const roadZ = Math.round((rawZ + half) / pitch) * pitch - half;
      const onXRoad = Math.abs(rawX - roadX) < Math.abs(rawZ - roadZ);
      const x = clamp(onXRoad ? roadX : rawX, -half + 6, half - 6);
      const z = clamp(onXRoad ? rawZ : roadZ, -half + 6, half - 6);

      if (!isPositionFree(city, x, z, radius)) continue;
      let tooClose = false;
      for (const other of room.players.values()) {
        if (dist2XZ(other.move.x, other.move.z, x, z) < 30 * 30) {
          tooClose = true;
          break;
        }
      }
      if (!tooClose) return { x, z };
    }
    return null;
  }

  private pickTarget(cop: ServerCop, wantedPlayers: ServerPlayer[]): ServerPlayer | null {
    let best: ServerPlayer | null = null;
    let bestDist = Infinity;
    for (const player of wantedPlayers) {
      const d = dist2XZ(cop.move.x, cop.move.z, player.move.x, player.move.z);
      if (d < bestDist) {
        bestDist = d;
        best = player;
      }
    }
    return best;
  }

  private updateVehicleCop(
    cop: ServerCop,
    target: ServerPlayer,
    dt: number,
    now: number,
    room: PoliceRoomBridge,
  ): void {
    const vehicle = cop.vehicleId !== null ? room.vehicles.get(cop.vehicleId) : undefined;
    if (!vehicle || vehicle.driverId !== -cop.id) {
      cop.vehicleId = null;
      return;
    }

    const dx = target.move.x - vehicle.car.x;
    const dz = target.move.z - vehicle.car.z;
    const dist = Math.hypot(dx, dz);

    if (dist < 22) {
      // Exit vehicle and engage on foot
      vehicle.driverId = null;
      vehicle.car.speed = 0;
      cop.vehicleId = null;
      const exitX = vehicle.car.x + rightX(vehicle.car.yaw) * 2.4;
      const exitZ = vehicle.car.z + rightZ(vehicle.car.yaw) * 2.4;
      if (isPositionFree(room.city, exitX, exitZ, PLAYER.radius + 0.1)) {
        cop.move.x = exitX;
        cop.move.z = exitZ;
      } else {
        cop.move.x = vehicle.car.x;
        cop.move.z = vehicle.car.z;
      }
      cop.move.y = room.world.ground(cop.move.x, cop.move.z);
      cop.move.onGround = true;
      return;
    }

    const desiredYaw = Math.atan2(-dx, -dz);
    let diff = wrapAngle(desiredYaw - vehicle.car.yaw);

    // Obstacle probe ahead of vehicle
    const fx = forwardX(vehicle.car.yaw);
    const fz = forwardZ(vehicle.car.yaw);
    const probeX = vehicle.car.x + fx * 6.5;
    const probeZ = vehicle.car.z + fz * 6.5;
    if (!isPositionFree(room.city, probeX, probeZ, 1.5)) {
      const leftFree = isPositionFree(
        room.city,
        vehicle.car.x + (fx - rightX(vehicle.car.yaw)) * 4.5,
        vehicle.car.z + (fz - rightZ(vehicle.car.yaw)) * 4.5,
        1.4,
      );
      diff = leftFree ? -1.1 : 1.1;
    }

    if (Math.abs(vehicle.car.speed) < 1.2) cop.stuckTime += dt;
    else cop.stuckTime = 0;

    if (cop.stuckTime >= POLICE.stuckSec) {
      cop.stuckTime = 0;
      cop.reverseUntil = now + 0.85;
    }

    const reversing = now < cop.reverseUntil;
    const throttle = reversing ? -0.9 : dist > 35 ? 0.95 : 0.65;
    const steer = reversing ? -Math.sign(diff || 1) : clamp(diff * 1.8, -1, 1);

    stepVehicle(
      vehicle.car,
      { throttle, steer, handbrake: false, dt },
      vehicle.type,
      room.world,
    );

    cop.move.x = vehicle.car.x;
    cop.move.z = vehicle.car.z;
    cop.move.y = vehicle.car.y;
    cop.move.yaw = vehicle.car.yaw;
  }

  private updateFootCop(
    cop: ServerCop,
    target: ServerPlayer,
    dt: number,
    now: number,
    room: PoliceRoomBridge,
  ): void {
    const dx = target.move.x - cop.move.x;
    const dz = target.move.z - cop.move.z;
    const dist = Math.hypot(dx, dz);
    const yaw = Math.atan2(-dx, -dz);
    const los =
      dist <= POLICE.sightRadius &&
      this.hasLineOfSight(cop.move.x, cop.move.z, target.move.x, target.move.z, room.city);

    let forward = 0;
    let strafe = 0;
    let sprint = false;

    if (!los || dist > 16) {
      forward = 1;
      sprint = dist > 18;
      // Simple corner steering if blocked directly ahead
      const aheadX = cop.move.x + forwardX(yaw) * 1.4;
      const aheadZ = cop.move.z + forwardZ(yaw) * 1.4;
      if (!isPositionFree(room.city, aheadX, aheadZ, PLAYER.radius + 0.1)) {
        const rightClear = isPositionFree(
          room.city,
          cop.move.x + rightX(yaw) * 1.5,
          cop.move.z + rightZ(yaw) * 1.5,
          PLAYER.radius + 0.1,
        );
        strafe = rightClear ? 1 : -1;
      }
    } else if (dist < 8) {
      forward = -0.4;
    }

    stepPlayer(
      cop.move,
      { forward, strafe, jump: false, sprint, dt, yaw, pitch: 0 },
      room.world,
    );

    if (los && dist <= 38 && now >= cop.nextFire) {
      this.fireAtTarget(cop, target, now, room);
    }
  }

  private fireAtTarget(
    cop: ServerCop,
    target: ServerPlayer,
    now: number,
    room: PoliceRoomBridge,
  ): void {
    const spec = WEAPONS[cop.weapon];
    const interval =
      cop.weapon === 'smg' ? POLICE.fireIntervalSmg : POLICE.fireIntervalPistol;
    cop.nextFire = now + interval;

    const origin = { x: cop.move.x, y: cop.move.y + PLAYER.eyeHeight, z: cop.move.z };
    const aimY = target.move.y + 1.25 - origin.y;
    const dx = target.move.x - origin.x;
    const dz = target.move.z - origin.z;
    const horiz = Math.max(0.01, Math.hypot(dx, dz));
    const yaw = Math.atan2(-dx, -dz);
    const pitch = Math.atan2(aimY, horiz);

    const spread = POLICE.aiSpreadByStar[target.wanted] ?? 0.08;
    const dir = applySpread(shotDirection(yaw, pitch), spread);

    const targets: ShotTarget[] = [];
    for (const player of room.players.values()) {
      if (player.dead) continue;
      targets.push({
        id: player.id,
        x: player.move.x,
        y: player.move.y,
        z: player.move.z,
        alive: true,
      });
    }

    const hit = castShot(origin, dir, spec.range, targets, room.city.colliders, -cop.id);
    room.events.push({
      k: 'shot',
      id: -cop.id,
      w: spec.index,
      ox: r2(origin.x),
      oy: r2(origin.y),
      oz: r2(origin.z),
      ex: r2(hit.x),
      ey: r2(hit.y),
      ez: r2(hit.z),
    });

    if (hit.kind === 'player') {
      const victim = room.players.get(hit.targetId);
      if (victim) {
        room.damageFromCop(-cop.id, victim, spec.damage * 0.75, spec.index);
      }
    }
  }

  private hasLineOfSight(
    x1: number,
    z1: number,
    x2: number,
    z2: number,
    city: CityLayout,
  ): boolean {
    const dx = x2 - x1;
    const dz = z2 - z1;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.5) return true;
    const dir = { x: dx / dist, y: 0, z: dz / dist };
    const hit = castShot({ x: x1, y: 1.4, z: z1 }, dir, dist, [], city.colliders, -1);
    return hit.kind === 'none';
  }

  private despawnCop(cop: ServerCop, room: PoliceRoomBridge): void {
    if (cop.vehicleId !== null) {
      const vehicle = room.vehicles.get(cop.vehicleId);
      if (vehicle && vehicle.driverId === -cop.id) {
        room.vehicles.delete(cop.vehicleId);
        this.policeVehicles.delete(cop.vehicleId);
      }
    }
    this.cops.delete(cop.id);
  }

  private cleanupIdleForces(room: PoliceRoomBridge): void {
    for (const cop of [...this.cops.values()]) {
      if (cop.dead) continue;
      let nearAny = false;
      for (const player of room.players.values()) {
        if (dist2XZ(cop.move.x, cop.move.z, player.move.x, player.move.z) <= POLICE.sightRadius ** 2) {
          nearAny = true;
          break;
        }
      }
      if (!nearAny) {
        this.despawnCop(cop, room);
      }
    }
    for (const vid of [...this.policeVehicles]) {
      const vehicle = room.vehicles.get(vid);
      if (!vehicle) {
        this.policeVehicles.delete(vid);
        continue;
      }
      if (vehicle.driverId === null) {
        let nearAny = false;
        for (const player of room.players.values()) {
          if (
            dist2XZ(vehicle.car.x, vehicle.car.z, player.move.x, player.move.z) <=
            POLICE.despawnDist ** 2
          ) {
            nearAny = true;
            break;
          }
        }
        if (!nearAny) {
          room.vehicles.delete(vid);
          this.policeVehicles.delete(vid);
        }
      }
    }
  }
}
