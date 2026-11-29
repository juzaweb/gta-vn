import { TRAFFIC, VEHICLES } from '../shared/config';
import type { VehicleType } from '../shared/config';
import { isPositionFree } from '../shared/city';
import type { CityLayout } from '../shared/city';
import { clamp, dist2XZ, forwardX, forwardZ, rightX, rightZ, wrapAngle } from '../shared/math';
import { createCarState, createVehicleTuning, stepVehicle } from '../shared/sim/vehicle';
import type { CivilianRoomBridge, ServerCivilian } from './civilians';
import type { ServerPlayer, ServerVehicle } from './room';

export interface TrafficUnit {
  vehicleId: number;
  dir: 0 | 1 | 2 | 3; // 0: North (-Z), 1: East (+X), 2: South (+Z), 3: West (-X)
  roadCoord: number; // centerline X (for N/S) or Z (for E/W)
  lastIntersectKey: string;
  stuckTime: number;
  reverseUntil: number;
}

export interface TrafficRoomBridge extends CivilianRoomBridge {
  city: CityLayout;
  players: Map<number, ServerPlayer>;
  vehicles: Map<number, ServerVehicle>;
  civilians: {
    civilians: Map<number, ServerCivilian>;
    spawnFleeing(
      x: number,
      z: number,
      threatX: number,
      threatZ: number,
      now: number,
      room: CivilianRoomBridge,
    ): void;
  };
  allocateVehicleId(): number;
}

const DIR_YAWS = [0, -Math.PI / 2, Math.PI, Math.PI / 2] as const;
const TRAFFIC_TYPES: VehicleType[] = ['sedan', 'sedan', 'sport', 'truck'];

export class TrafficManager {
  readonly units = new Map<number, TrafficUnit>();
  private spawnAccum = 0;

  tick(dt: number, now: number, room: TrafficRoomBridge): void {
    for (const [vehicleId] of this.units) {
      const v = room.vehicles.get(vehicleId);
      if (!v || v.wrecked || !v.npcTraffic) {
        this.units.delete(vehicleId);
      }
    }

    if (room.players.size === 0) {
      for (const vehicleId of this.units.keys()) {
        room.vehicles.delete(vehicleId);
      }
      this.units.clear();
      return;
    }

    const activeSq = TRAFFIC.activeRadius * TRAFFIC.activeRadius;
    for (const [vehicleId] of this.units) {
      const v = room.vehicles.get(vehicleId);
      if (!v) continue;
      if (!this.isNearAnyPlayer(v.car.x, v.car.z, room.players, activeSq)) {
        room.vehicles.delete(vehicleId);
        this.units.delete(vehicleId);
      }
    }

    this.spawnAccum += dt;
    if (this.spawnAccum >= 0.8) {
      this.spawnAccum = 0;
      this.ensurePool(room);
    }

    const laneOffset = room.city.roadWidth * 0.25;
    const half = room.city.size / 2;
    const pitch = room.city.pitch;

    for (const unit of this.units.values()) {
      const v = room.vehicles.get(unit.vehicleId);
      if (!v || v.wrecked) continue;

      this.maybeTurnAtIntersection(unit, v, room.city);

      const targetYaw = DIR_YAWS[unit.dir];
      let laneError = 0;
      if (unit.dir === 0) laneError = unit.roadCoord + laneOffset - v.car.x;
      else if (unit.dir === 2) laneError = -(unit.roadCoord - laneOffset - v.car.x);
      else if (unit.dir === 1) laneError = unit.roadCoord + laneOffset - v.car.z;
      else laneError = -(unit.roadCoord - laneOffset - v.car.z);

      const desiredYaw = wrapAngle(targetYaw - clamp(laneError * 0.12, -0.45, 0.45));
      const yawDiff = wrapAngle(desiredYaw - v.car.yaw);

      const blocked = this.isPathBlocked(v, room);
      let throttle = 0;
      let steer = clamp(yawDiff * 1.4, -1, 1);
      let handbrake = false;

      if (now < unit.reverseUntil) {
        throttle = -0.6;
        steer = -steer;
      } else if (blocked) {
        throttle = 0;
        handbrake = true;
      } else {
        throttle = v.car.speed < TRAFFIC.cruiseSpeed ? 0.68 : 0;
      }

      stepVehicle(v.car, { throttle, steer, handbrake, dt }, v.type, room.world);

      // Wrap/turn around if reaching outer boundary roads
      if (Math.abs(v.car.x) > half - pitch * 0.35 || Math.abs(v.car.z) > half - pitch * 0.35) {
        unit.dir = ((unit.dir + 2) % 4) as 0 | 1 | 2 | 3;
        v.car.yaw = DIR_YAWS[unit.dir];
        v.car.speed = 0;
      }

      if (Math.abs(v.car.speed) < 0.8 && !blocked) {
        unit.stuckTime += dt;
        if (unit.stuckTime >= TRAFFIC.stuckSec) {
          unit.stuckTime = 0;
          if (!this.isNearAnyPlayer(v.car.x, v.car.z, room.players, 60 * 60)) {
            room.vehicles.delete(v.id);
            this.units.delete(v.id);
          } else {
            unit.reverseUntil = now + 1.0;
          }
        }
      } else {
        unit.stuckTime = 0;
      }
    }
  }

  onCarjacked(
    vehicleId: number,
    x: number,
    z: number,
    yaw: number,
    playerX: number,
    playerZ: number,
    now: number,
    room: TrafficRoomBridge,
  ): void {
    this.units.delete(vehicleId);
    const exitX = x - rightX(yaw) * 2.5;
    const exitZ = z - rightZ(yaw) * 2.5;
    room.civilians.spawnFleeing(exitX, exitZ, playerX, playerZ, now, room);
  }

  private maybeTurnAtIntersection(unit: TrafficUnit, v: ServerVehicle, city: CityLayout): void {
    const half = city.size / 2;
    const pitch = city.pitch;
    const gx = Math.round((v.car.x + half) / pitch);
    const gz = Math.round((v.car.z + half) / pitch);
    const roadX = gx * pitch - half;
    const roadZ = gz * pitch - half;

    if (Math.abs(v.car.x - roadX) > 4.8 || Math.abs(v.car.z - roadZ) > 4.8) return;
    if (gx <= 0 || gx >= city.blocksX || gz <= 0 || gz >= city.blocksZ) return;

    const key = `${gx}:${gz}`;
    if (unit.lastIntersectKey === key) return;
    unit.lastIntersectKey = key;

    const roll = Math.random();
    if (roll < 0.58) return;
    if (roll < 0.79) {
      unit.dir = ((unit.dir + 1) % 4) as 0 | 1 | 2 | 3;
    } else {
      unit.dir = ((unit.dir + 3) % 4) as 0 | 1 | 2 | 3;
    }
    unit.roadCoord = unit.dir === 0 || unit.dir === 2 ? roadX : roadZ;
  }

  private isPathBlocked(self: ServerVehicle, room: TrafficRoomBridge): boolean {
    const fx = forwardX(self.car.yaw);
    const fz = forwardZ(self.car.yaw);
    const probeDist = TRAFFIC.probeDist;

    for (const other of room.vehicles.values()) {
      if (other.id === self.id) continue;
      const dx = other.car.x - self.car.x;
      const dz = other.car.z - self.car.z;
      const fwd = dx * fx + dz * fz;
      if (fwd <= 0 || fwd > probeDist) continue;
      const lat = Math.abs(dx * -fz + dz * fx);
      if (lat < 2.6) return true;
    }

    for (const player of room.players.values()) {
      if (player.dead || player.vehicleId !== null) continue;
      const dx = player.move.x - self.car.x;
      const dz = player.move.z - self.car.z;
      const fwd = dx * fx + dz * fz;
      if (fwd <= 0 || fwd > 7) continue;
      const lat = Math.abs(dx * -fz + dz * fx);
      if (lat < 2.0) return true;
    }

    return false;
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

  private ensurePool(room: TrafficRoomBridge): void {
    const playerList = [...room.players.values()];
    if (playerList.length === 0) return;

    let attempts = 0;
    while (this.units.size < TRAFFIC.maxGlobal && attempts < 10) {
      attempts += 1;
      const anchor = playerList[Math.floor(Math.random() * playerList.length)];
      const spawn = this.findLaneSpawn(anchor, room);
      if (!spawn) continue;

      const type = TRAFFIC_TYPES[Math.floor(Math.random() * TRAFFIC_TYPES.length)];
      const id = room.allocateVehicleId();
      const maxHp = VEHICLES[type].maxHp;
      const vehicle: ServerVehicle = {
        id,
        type,
        car: createCarState(spawn.x, spawn.z, DIR_YAWS[spawn.dir], room.world.ground(spawn.x, spawn.z)),
        heli: null,
        driverId: -(20000 + id),
        passengers: [],
        hp: maxHp,
        maxHp,
        wrecked: false,
        wreckedAt: 0,
        explodeAt: 0,
        npcTraffic: true,
        tuning: createVehicleTuning(type),
      };
      room.vehicles.set(id, vehicle);
      this.units.set(id, {
        vehicleId: id,
        dir: spawn.dir,
        roadCoord: spawn.roadCoord,
        lastIntersectKey: '',
        stuckTime: 0,
        reverseUntil: 0,
      });
    }
  }

  private findLaneSpawn(
    anchor: ServerPlayer,
    room: TrafficRoomBridge,
  ): { x: number; z: number; dir: 0 | 1 | 2 | 3; roadCoord: number } | null {
    const { city } = room;
    const half = city.size / 2;
    const pitch = city.pitch;
    const laneOffset = city.roadWidth * 0.25;

    for (let i = 0; i < 8; i++) {
      const dir = Math.floor(Math.random() * 4) as 0 | 1 | 2 | 3;
      const dist = 48 + Math.random() * 65;
      const angle = Math.random() * Math.PI * 2;
      const rawX = anchor.move.x + Math.sin(angle) * dist;
      const rawZ = anchor.move.z + Math.cos(angle) * dist;

      let x: number;
      let z: number;
      let roadCoord: number;

      if (dir === 0 || dir === 2) {
        const gx = clamp(Math.round((rawX + half) / pitch), 1, city.blocksX - 1);
        roadCoord = gx * pitch - half;
        x = roadCoord + (dir === 0 ? laneOffset : -laneOffset);
        z = clamp(rawZ, -half + pitch * 0.6, half - pitch * 0.6);
      } else {
        const gz = clamp(Math.round((rawZ + half) / pitch), 1, city.blocksZ - 1);
        roadCoord = gz * pitch - half;
        z = roadCoord + (dir === 1 ? laneOffset : -laneOffset);
        x = clamp(rawX, -half + pitch * 0.6, half - pitch * 0.6);
      }

      if (!isPositionFree(city, x, z, 2.2)) continue;
      let crowded = false;
      for (const other of room.vehicles.values()) {
        if (dist2XZ(x, z, other.car.x, other.car.z) < 100) {
          crowded = true;
          break;
        }
      }
      if (!crowded) return { x, z, dir, roadCoord };
    }
    return null;
  }
}
