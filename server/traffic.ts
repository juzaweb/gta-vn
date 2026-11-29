import { TRAFFIC, VEHICLES, VEHICLE_SLOPE } from '../shared/config';
import type { VehicleType } from '../shared/config';
import { CLUSTER_HUBS, isPositionFree } from '../shared/city';
import type { CityLayout } from '../shared/city';
import { clamp, dist2XZ, forwardX, forwardZ, rightX, rightZ, wrapAngle } from '../shared/math';
import { SpatialHash } from '../shared/sim/spatial';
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
/** Cells of the per-tick lookup used to probe the car in front. */
const PROBE_CELL = 16;

export class TrafficManager {
  readonly units = new Map<number, TrafficUnit>();
  private spawnAccum = 0;
  /**
   * Traffic vehicles bucketed every tick. `isPathBlocked` queries this instead
   * of scanning `room.vehicles`, so 128 ambient cars stay O(n) per tick.
   */
  private readonly unitHash = new SpatialHash<ServerVehicle>(PROBE_CELL);
  private readonly probeCandidates: ServerVehicle[] = [];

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

    const despawnSq = TRAFFIC.despawnDist * TRAFFIC.despawnDist;
    for (const [vehicleId] of this.units) {
      const v = room.vehicles.get(vehicleId);
      if (!v) continue;
      if (!this.isNearAnyPlayer(v.car.x, v.car.z, room.players, despawnSq)) {
        room.vehicles.delete(vehicleId);
        this.units.delete(vehicleId);
      }
    }

    // Rebuilt once per tick after the spawn pass, so every probe sees the same
    // convoy, freshly spawned cars included, without rescanning all vehicles.
    this.spawnAccum += dt;
    if (this.spawnAccum >= 0.8) {
      this.spawnAccum = 0;
      this.ensurePool(room);
    }
    this.rebuildUnitHash(room);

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

  private rebuildUnitHash(room: TrafficRoomBridge): void {
    this.unitHash.clear();
    for (const unit of this.units.values()) {
      const v = room.vehicles.get(unit.vehicleId);
      if (!v || v.wrecked) continue;
      this.unitHash.insert(v, v.car.x, v.car.z);
    }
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

    const candidates = this.unitHash.query(
      self.car.x + fx * probeDist * 0.5,
      self.car.z + fz * probeDist * 0.5,
      probeDist,
      this.probeCandidates,
    );
    for (const other of candidates) {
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
    while (this.units.size < TRAFFIC.maxGlobal && attempts < 12) {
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

  /**
   * A lane spawn between the player's nearest content hub and the player, so
   * ambient cars arrive from where the city is busy rather than only around the
   * camera. Slopes steeper than a wheel can climb are rejected: a car spawned
   * there would stall forever.
   */
  private findLaneSpawn(
    anchor: ServerPlayer,
    room: TrafficRoomBridge,
  ): { x: number; z: number; dir: 0 | 1 | 2 | 3; roadCoord: number } | null {
    const { city } = room;
    const half = city.size / 2;
    const pitch = city.pitch;
    const laneOffset = city.roadWidth * 0.25;
    const hub = this.nearestHub(anchor.move.x, anchor.move.z);
    // Bias the anchor toward the hub, mixing in the player so cars stay close
    // enough to keep driving instead of despawning at the 400 m line.
    const mix = 0.25 + Math.random() * 0.5;
    const centerX = anchor.move.x + (hub.x - anchor.move.x) * mix;
    const centerZ = anchor.move.z + (hub.z - anchor.move.z) * mix;

    for (let i = 0; i < 10; i++) {
      const dir = Math.floor(Math.random() * 4) as 0 | 1 | 2 | 3;
      const dist = 40 + Math.random() * 200;
      const angle = Math.random() * Math.PI * 2;
      const rawX = centerX + Math.sin(angle) * dist;
      const rawZ = centerZ + Math.cos(angle) * dist;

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

      if (!room.world.land(x, z)) continue;
      if (!isPositionFree(city, x, z, 2.2)) continue;
      if (!this.drivableSlope(room, x, z)) continue;
      if (!this.isNearAnyPlayer(x, z, room.players, TRAFFIC.despawnDist * TRAFFIC.despawnDist)) {
        continue;
      }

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

  /** Rejects crests and cliffs a wheel would slide down from forever. */
  private drivableSlope(room: TrafficRoomBridge, x: number, z: number): boolean {
    if (!room.world.slope) return true;
    return room.world.slope(x, z).deg <= VEHICLE_SLOPE.limitDeg;
  }

  private nearestHub(x: number, z: number): { x: number; z: number } {
    let best = CLUSTER_HUBS[0];
    let bestDist = Infinity;
    for (const hub of CLUSTER_HUBS) {
      const d = dist2XZ(x, z, hub.x, hub.z);
      if (d < bestDist) {
        bestDist = d;
        best = hub;
      }
    }
    return best;
  }
}
