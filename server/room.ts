import {
  CHAT_MIN_INTERVAL_MS,
  INPUT_STEP,
  INTEREST_RADIUS,
  INTEREST_RADIUS_SQ,
  MAX_PLAYERS,
  PLAYER,
  PLAYER_FLAG,
  POLICE,
  PROTOCOL_VERSION,
  RATE_LIMITS,
  TICK_RATE,
  VEHICLE_DAMAGE,
  VEHICLES,
  WEAPON_BY_INDEX,
} from '../shared/config';
import type { VehicleType } from '../shared/config';
import { getCity, isPositionFree } from '../shared/city';
import type { CityLayout } from '../shared/city';
import { dist2XZ, rightX, rightZ } from '../shared/math';
import type {
  ChatMessage,
  CivilianRow,
  GameEvent,
  PlayerRow,
  PoliceRow,
  RosterEntry,
  SelfSnapshot,
  ServerMessage,
  SnapshotMessage,
  VehicleRow,
  WelcomeMessage,
} from '../shared/protocol';
import {
  applySpread,
  castShot,
  consumeShot,
  createLoadout,
  currentAmmo,
  currentSpec,
  isReloading,
  reloadRemaining,
  shotDirection,
  startReload,
  switchWeapon,
  tickWeapon,
} from '../shared/sim/combat';
import type { Loadout, VehicleTarget } from '../shared/sim/combat';
import { createPlayerState, stepPlayer } from '../shared/sim/player';
import type { PlayerMoveState } from '../shared/sim/player';
import { SpatialHash } from '../shared/sim/spatial';
import { createCarState, stepVehicle } from '../shared/sim/vehicle';
import type { CarState } from '../shared/sim/vehicle';
import { CIVILIAN_ID_OFFSET, CivilianManager } from './civilians';
import type { ProfileStore } from './persistence';
import { PoliceManager } from './police';
import { TrafficManager } from './traffic';

export interface PlayerConnection {
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export interface ServerPlayer {
  id: number;
  token: string;
  name: string;
  skin: number;
  money: number;
  conn: PlayerConnection;
  move: PlayerMoveState;
  hp: number;
  dead: boolean;
  respawnAt: number;
  loadout: Loadout;
  kills: number;
  deaths: number;
  vehicleId: number | null;
  lastSeq: number;
  sprinting: boolean;
  budget: number;
  budgetAt: number;
  lastChatAt: number;
  joinedAt: number;
  wanted: number;
  evadeTimer: number;
  evading: boolean;
}

export interface ServerVehicle {
  id: number;
  type: VehicleType;
  car: CarState;
  driverId: number | null;
  hp: number;
  maxHp: number;
  wrecked: boolean;
  wreckedAt: number;
  explodeAt: number;
  npcTraffic?: boolean;
  spawnSpot?: { x: number; z: number; yaw: number; type: VehicleType };
}

function r2(value: number): number {
  return Math.round(value * 100) / 100;
}

export class GameRoom {
  readonly city: CityLayout;
  readonly players = new Map<number, ServerPlayer>();
  readonly vehicles = new Map<number, ServerVehicle>();
  readonly police = new PoliceManager();
  readonly civilians = new CivilianManager();
  readonly traffic = new TrafficManager();
  events: GameEvent[] = [];
  tickCount = 0;

  private nextPlayerId = 1;
  private nextVehicleId = 1;
  private spawnCursor = 0;
  private hashTick = -1;
  private lastTickAt: number;
  private readonly playerHash = new SpatialHash<ServerPlayer>(32);
  private readonly vehicleHash = new SpatialHash<ServerVehicle>(32);
  private readonly nearbyPlayers: ServerPlayer[] = [];
  private readonly nearbyVehicles: ServerVehicle[] = [];
  private readonly ramCooldowns = new Map<number, number>();
  private readonly now: () => number;

  constructor(
    private readonly profiles: ProfileStore,
    now: () => number = () => Date.now() / 1000,
  ) {
    this.now = now;
    this.lastTickAt = now();
    this.city = getCity();
    for (const spot of this.city.parking) {
      const id = this.nextVehicleId++;
      const maxHp = VEHICLES[spot.type].maxHp;
      this.vehicles.set(id, {
        id,
        type: spot.type,
        car: createCarState(spot.x, spot.z, spot.yaw),
        driverId: null,
        hp: maxHp,
        maxHp,
        wrecked: false,
        wreckedAt: 0,
        explodeAt: 0,
        spawnSpot: { x: spot.x, z: spot.z, yaw: spot.yaw, type: spot.type },
      });
    }
  }

  allocateVehicleId(): number {
    return this.nextVehicleId++;
  }

  playerCount(): number {
    return this.players.size;
  }

  findByToken(token: string): ServerPlayer | undefined {
    for (const player of this.players.values()) {
      if (player.token === token) return player;
    }
    return undefined;
  }

  addPlayer(conn: PlayerConnection, token: string, name: string): ServerPlayer {
    const existing = this.findByToken(token);
    if (existing) this.removePlayer(existing.id, true);

    const profile = this.profiles.load(token, name);
    let x = profile.x;
    let z = profile.z;
    let yaw = profile.yaw;
    const crowded = [...this.players.values()].some(
      (other) => dist2XZ(other.move.x, other.move.z, x, z) < 16,
    );
    if (crowded || !isPositionFree(this.city, x, z, 0.9)) {
      const spawn = this.nextSpawn();
      x = spawn.x;
      z = spawn.z;
      yaw = 0;
    }

    const now = this.now();
    const player: ServerPlayer = {
      id: this.nextPlayerId++,
      token,
      name,
      skin: profile.skin,
      money: profile.money,
      conn,
      move: createPlayerState(x, z, yaw),
      hp: PLAYER.maxHealth,
      dead: false,
      respawnAt: 0,
      loadout: createLoadout(),
      kills: 0,
      deaths: 0,
      vehicleId: null,
      lastSeq: 0,
      sprinting: false,
      budget: 1,
      budgetAt: now,
      lastChatAt: 0,
      joinedAt: now,
      wanted: 0,
      evadeTimer: 0,
      evading: false,
    };

    this.players.set(player.id, player);
    this.events.push({ k: 'join', id: player.id, name: player.name, skin: player.skin });
    this.send(player, this.welcomeFor(player));
    return player;
  }

  removePlayer(id: number, kicked = false): void {
    const player = this.players.get(id);
    if (!player) return;
    this.releaseVehicle(player);
    this.profiles.save(this.profileOf(player));
    this.players.delete(id);
    this.events.push({ k: 'leave', id });
    if (kicked) {
      try {
        player.conn.close(4001, 'session-replaced');
      } catch {
        /* ignore */
      }
    }
  }

  saveAll(): void {
    for (const player of this.players.values()) {
      this.profiles.save(this.profileOf(player));
    }
  }

  handleInput(
    player: ServerPlayer,
    msg: {
      seq: number;
      dt: number;
      forward: number;
      strafe: number;
      yaw: number;
      pitch: number;
      jump: boolean;
      sprint: boolean;
      throttle: number;
      steer: number;
      handbrake: boolean;
      weapon: number;
    },
  ): void {
    if (player.dead) return;
    if (msg.seq <= player.lastSeq) return;

    const now = this.now();
    const elapsed = Math.max(0, now - player.budgetAt);
    player.budgetAt = now;
    player.budget = Math.min(
      RATE_LIMITS.simBudgetMax,
      player.budget + elapsed * RATE_LIMITS.simSecondsPerSecond,
    );
    if (player.budget < msg.dt) return;
    player.budget -= msg.dt;

    player.lastSeq = msg.seq;
    player.sprinting = msg.sprint;

    const wanted = WEAPON_BY_INDEX[msg.weapon];
    if (wanted && wanted !== player.loadout.current) switchWeapon(player.loadout, wanted);

    const car = player.vehicleId !== null ? this.vehicles.get(player.vehicleId) : undefined;
    if (car && car.driverId === player.id) {
      if (car.wrecked) return;
      const preSpeed = Math.abs(car.car.speed);
      const collided = stepVehicle(
        car.car,
        { throttle: msg.throttle, steer: msg.steer, handbrake: msg.handbrake, dt: msg.dt },
        car.type,
        this.city.colliders,
      );
      if (collided && preSpeed > VEHICLE_DAMAGE.crashMinSpeed) {
        const dmg = (preSpeed - VEHICLE_DAMAGE.crashMinSpeed) * VEHICLE_DAMAGE.crashDamageFactor;
        this.damageVehicle(car, dmg, player, now);
      }
      player.move.x = car.car.x;
      player.move.z = car.car.z;
      player.move.y = 0;
      player.move.yaw = car.car.yaw;
      player.move.pitch = msg.pitch;
      player.move.vx = 0;
      player.move.vz = 0;
      player.move.onGround = true;
      return;
    }

    stepPlayer(
      player.move,
      {
        forward: msg.forward,
        strafe: msg.strafe,
        jump: msg.jump,
        sprint: msg.sprint,
        dt: msg.dt,
        yaw: msg.yaw,
        pitch: msg.pitch,
      },
      this.city.colliders,
    );
  }

  handleShoot(player: ServerPlayer, yaw: number, pitch: number): void {
    if (player.dead || player.vehicleId !== null) return;
    const now = this.now();
    const loadout = player.loadout;
    if (isReloading(loadout, now)) return;
    if (!consumeShot(loadout, now)) {
      if (currentAmmo(loadout).mag <= 0) startReload(loadout, now);
      return;
    }
    const spec = currentSpec(loadout);
    const origin = {
      x: player.move.x,
      y: player.move.y + PLAYER.eyeHeight,
      z: player.move.z,
    };
    const dir = applySpread(shotDirection(yaw, pitch), spec.spread);
    const targets = [];
    let nearOtherPlayer = false;
    const nearSq = POLICE.nearShotRadius * POLICE.nearShotRadius;
    for (const other of this.players.values()) {
      if (other.id === player.id) continue;
      if (!other.dead && dist2XZ(player.move.x, player.move.z, other.move.x, other.move.z) <= nearSq) {
        nearOtherPlayer = true;
      }
      targets.push({
        id: other.id,
        x: other.move.x,
        y: other.move.y,
        z: other.move.z,
        alive: !other.dead,
      });
    }
    this.police.appendShotTargets(targets);
    this.civilians.appendShotTargets(targets);
    this.civilians.alertGunshot(origin.x, origin.z, now);

    const vehicleTargets: VehicleTarget[] = [];
    for (const v of this.vehicles.values()) {
      if (v.wrecked) continue;
      const vSpec = VEHICLES[v.type];
      vehicleTargets.push({
        id: v.id,
        x: v.car.x,
        z: v.car.z,
        yaw: v.car.yaw,
        width: vSpec.width,
        height: vSpec.height,
        length: vSpec.length,
        alive: true,
      });
    }

    const hit = castShot(
      origin,
      dir,
      spec.range,
      targets,
      this.city.colliders,
      player.id,
      vehicleTargets,
      player.vehicleId ?? 0,
    );
    this.events.push({
      k: 'shot',
      id: player.id,
      w: spec.index,
      ox: r2(origin.x),
      oy: r2(origin.y),
      oz: r2(origin.z),
      ex: r2(hit.x),
      ey: r2(hit.y),
      ez: r2(hit.z),
    });
    if (hit.kind === 'vehicle') {
      const targetVehicle = this.vehicles.get(hit.targetId);
      if (targetVehicle) {
        this.damageVehicle(targetVehicle, spec.damage, player, now);
      }
    } else if (hit.kind === 'player') {
      if (hit.targetId <= -CIVILIAN_ID_OFFSET) {
        this.civilians.damageCivilian(
          -hit.targetId - CIVILIAN_ID_OFFSET,
          spec.damage,
          player,
          spec.index,
          now,
          this,
        );
      } else if (hit.targetId < 0) {
        this.addWanted(player, 1, false);
        this.police.damageCop(-hit.targetId, spec.damage, player, spec.index, now, this);
      } else {
        const victim = this.players.get(hit.targetId);
        if (victim) {
          this.addWanted(player, 1, false);
          this.damage(player, victim, spec.damage, spec.index);
        }
      }
    } else if (nearOtherPlayer) {
      this.addWanted(player, 1, false);
    }
  }

  addWanted(player: ServerPlayer, minStars: number, increment: boolean): void {
    const next = increment
      ? Math.min(5, player.wanted + 1)
      : Math.max(player.wanted, minStars);
    if (next <= 0) return;
    player.wanted = next;
    player.evading = false;
    player.evadeTimer = POLICE.evadeBaseSec + player.wanted * POLICE.evadePerStarSec;
  }

  private damage(killer: ServerPlayer, victim: ServerPlayer, amount: number, weapon: number): void {
    if (victim.dead) return;
    victim.hp = Math.max(0, victim.hp - amount);
    this.events.push({ k: 'hit', id: killer.id, target: victim.id, dmg: Math.round(amount) });
    if (victim.hp > 0) return;

    this.killPlayer(killer.id, victim, weapon);
    killer.kills += 1;
    killer.money += PLAYER.killReward;
    this.addWanted(killer, 1, true);
  }

  damageFromCop(copId: number, victim: ServerPlayer, amount: number, weapon: number): void {
    if (victim.dead) return;
    victim.hp = Math.max(0, victim.hp - amount);
    this.events.push({ k: 'hit', id: copId, target: victim.id, dmg: Math.round(amount) });
    if (victim.hp > 0) return;

    this.killPlayer(copId, victim, weapon);
  }

  private killPlayer(killerId: number, victim: ServerPlayer, weapon: number): void {
    victim.dead = true;
    victim.respawnAt = this.now() + PLAYER.respawnDelay;
    victim.deaths += 1;
    victim.loadout.reloadEnd = 0;
    if (victim.wanted > 0) {
      victim.money = Math.max(0, victim.money - POLICE.hospitalFee);
      victim.wanted = 0;
      victim.evading = false;
      victim.evadeTimer = 0;
    }
    this.releaseVehicle(victim);
    this.events.push({ k: 'kill', id: killerId, target: victim.id, weapon });
  }

  handleVehicle(player: ServerPlayer, action: 'enter' | 'exit'): void {
    if (action === 'enter') this.enterVehicle(player);
    else this.exitVehicle(player);
  }

  private enterVehicle(player: ServerPlayer): void {
    if (player.dead || player.vehicleId !== null) return;
    let best: ServerVehicle | null = null;
    let bestDist = Infinity;
    for (const vehicle of this.vehicles.values()) {
      if (vehicle.wrecked) continue;
      if (vehicle.driverId !== null && !vehicle.npcTraffic) continue;
      const d = dist2XZ(player.move.x, player.move.z, vehicle.car.x, vehicle.car.z);
      if (d < bestDist) {
        bestDist = d;
        best = vehicle;
      }
    }
    if (!best) return;
    const maxDist = PLAYER.enterVehicleDistance + 1.5;
    if (bestDist > maxDist * maxDist) return;

    const now = this.now();
    if (best.npcTraffic) {
      best.npcTraffic = false;
      this.traffic.onCarjacked(
        best.id,
        best.car.x,
        best.car.z,
        best.car.yaw,
        player.move.x,
        player.move.z,
        now,
        this,
      );
      if (this.civilians.anyNear(best.car.x, best.car.z, 25) || this.police.anyCopSees(player, this.city)) {
        this.addWanted(player, 1, false);
      }
    }

    best.driverId = player.id;
    best.car.speed = 0;
    player.vehicleId = best.id;
    player.move.x = best.car.x;
    player.move.z = best.car.z;
    player.move.y = 0;
    player.move.vx = 0;
    player.move.vz = 0;
    this.events.push({ k: 'enter', id: player.id, v: best.id });
  }

  private exitVehicle(player: ServerPlayer): void {
    if (player.vehicleId === null) return;
    const vehicle = this.vehicles.get(player.vehicleId);
    player.vehicleId = null;
    if (!vehicle) return;
    vehicle.driverId = null;
    vehicle.car.speed = 0;

    const offsets = [
      { dx: rightX(vehicle.car.yaw) * 2.9, dz: rightZ(vehicle.car.yaw) * 2.9 },
      { dx: -rightX(vehicle.car.yaw) * 2.9, dz: -rightZ(vehicle.car.yaw) * 2.9 },
      { dx: 0, dz: 0 },
    ];
    for (const offset of offsets) {
      const x = vehicle.car.x + offset.dx;
      const z = vehicle.car.z + offset.dz;
      if (isPositionFree(this.city, x, z, PLAYER.radius + 0.1)) {
        player.move.x = x;
        player.move.z = z;
        break;
      }
    }
    player.move.y = 0;
    player.move.vx = 0;
    player.move.vz = 0;
    this.events.push({ k: 'exit', id: player.id, v: vehicle.id });
  }

  handleChat(player: ServerPlayer, text: string): void {
    const now = this.now();
    if ((now - player.lastChatAt) * 1000 < CHAT_MIN_INTERVAL_MS) return;
    player.lastChatAt = now;
    const message: ChatMessage = {
      t: 'chat',
      id: player.id,
      name: player.name,
      text,
      ts: Date.now(),
    };
    for (const recipient of this.players.values()) {
      this.send(recipient, message);
    }
  }

  handleReload(player: ServerPlayer): void {
    if (player.dead) return;
    startReload(player.loadout, this.now());
  }

  tick(): void {
    this.tickCount += 1;
    const now = this.now();
    const dt = Math.min(0.25, Math.max(1 / TICK_RATE, now - this.lastTickAt));
    this.lastTickAt = now;

    for (const player of this.players.values()) {
      if (player.dead) {
        if (now >= player.respawnAt) this.respawn(player);
        continue;
      }
      tickWeapon(player.loadout, now);
      if (player.vehicleId !== null && !this.vehicles.has(player.vehicleId)) {
        player.vehicleId = null;
      }
      if (player.wanted > 0) {
        if (this.police.anyCopSees(player, this.city)) {
          player.evading = false;
          player.evadeTimer = POLICE.evadeBaseSec + player.wanted * POLICE.evadePerStarSec;
        } else {
          player.evading = true;
          player.evadeTimer -= dt;
          if (player.evadeTimer <= 0) {
            player.money += POLICE.evadeRewardPerStar * player.wanted;
            player.wanted = 0;
            player.evading = false;
            player.evadeTimer = 0;
          }
        }
      }
    }

    this.police.tick(dt, now, this);
    this.civilians.tick(dt, now, this);
    this.traffic.tick(dt, now, this);
    this.tickVehicles(dt, now);
    if (this.ramCooldowns.size > 64) {
      for (const [key, until] of this.ramCooldowns) {
        if (until <= now) this.ramCooldowns.delete(key);
      }
    }
  }

  private tickVehicles(dt: number, now: number): void {
    const toRespawn: NonNullable<ServerVehicle['spawnSpot']>[] = [];
    for (const [id, vehicle] of this.vehicles) {
      if (vehicle.wrecked) {
        if (now >= vehicle.wreckedAt + VEHICLE_DAMAGE.wreckDespawnSec) {
          this.vehicles.delete(id);
          if (vehicle.spawnSpot) toRespawn.push(vehicle.spawnSpot);
        }
        continue;
      }

      if (vehicle.explodeAt > 0 && now >= vehicle.explodeAt) {
        this.explodeVehicle(vehicle, null, now);
        continue;
      }

      if (vehicle.hp <= vehicle.maxHp * VEHICLE_DAMAGE.burnRatio) {
        vehicle.hp = Math.max(0, vehicle.hp - VEHICLE_DAMAGE.burnDps * dt);
        if (vehicle.hp <= 0) {
          this.explodeVehicle(vehicle, null, now);
          continue;
        }
      }

      const absSpeed = Math.abs(vehicle.car.speed);
      if (absSpeed > VEHICLE_DAMAGE.ramMinSpeed) {
        this.checkVehicleRamming(vehicle, absSpeed, now);
      }
    }

    for (const spot of toRespawn) {
      let blocked = false;
      for (const p of this.players.values()) {
        if (dist2XZ(p.move.x, p.move.z, spot.x, spot.z) < 25) {
          blocked = true;
          break;
        }
      }
      if (!blocked) {
        for (const v of this.vehicles.values()) {
          if (dist2XZ(v.car.x, v.car.z, spot.x, spot.z) < 25) {
            blocked = true;
            break;
          }
        }
      }
      if (!blocked) {
        const id = this.allocateVehicleId();
        const maxHp = VEHICLES[spot.type].maxHp;
        this.vehicles.set(id, {
          id,
          type: spot.type,
          car: createCarState(spot.x, spot.z, spot.yaw),
          driverId: null,
          hp: maxHp,
          maxHp,
          wrecked: false,
          wreckedAt: 0,
          explodeAt: 0,
          spawnSpot: spot,
        });
      }
    }
  }

  private checkVehicleRamming(vehicle: ServerVehicle, absSpeed: number, now: number): void {
    const hitRadius = VEHICLES[vehicle.type].radius + PLAYER.radius;
    const hitRadiusSq = hitRadius * hitRadius;
    const dmg = (absSpeed - VEHICLE_DAMAGE.ramMinSpeed) * VEHICLE_DAMAGE.ramDamageFactor;
    const driver =
      vehicle.driverId !== null && vehicle.driverId > 0
        ? this.players.get(vehicle.driverId) ?? null
        : null;

    for (const p of this.players.values()) {
      if (p.dead || p.vehicleId !== null) continue;
      if (dist2XZ(vehicle.car.x, vehicle.car.z, p.move.x, p.move.z) > hitRadiusSq) continue;
      if ((this.ramCooldowns.get(p.id) ?? 0) > now) continue;
      this.ramCooldowns.set(p.id, now + 0.5);
      if (driver) {
        this.addWanted(driver, 1, false);
        this.damage(driver, p, dmg, 0);
      } else {
        this.damageFromCop(vehicle.driverId ?? -1, p, dmg, 0);
      }
    }

    for (const cop of this.police.cops.values()) {
      if (cop.dead || cop.vehicleId !== null) continue;
      if (dist2XZ(vehicle.car.x, vehicle.car.z, cop.move.x, cop.move.z) > hitRadiusSq) continue;
      const key = -cop.id;
      if ((this.ramCooldowns.get(key) ?? 0) > now) continue;
      this.ramCooldowns.set(key, now + 0.5);
      if (driver) {
        this.addWanted(driver, 1, false);
        this.police.damageCop(cop.id, dmg, driver, 0, now, this);
      }
    }

    for (const civ of this.civilians.civilians.values()) {
      if (civ.dead) continue;
      if (dist2XZ(vehicle.car.x, vehicle.car.z, civ.move.x, civ.move.z) > hitRadiusSq) continue;
      const key = -(CIVILIAN_ID_OFFSET + civ.id);
      if ((this.ramCooldowns.get(key) ?? 0) > now) continue;
      this.ramCooldowns.set(key, now + 0.5);
      this.civilians.damageCivilian(civ.id, dmg, driver, 0, now, this);
    }
  }

  damageVehicle(
    vehicle: ServerVehicle,
    amount: number,
    attacker: ServerPlayer | null,
    now: number,
  ): void {
    if (vehicle.wrecked || amount <= 0) return;
    vehicle.hp = Math.max(0, vehicle.hp - amount);
    if (vehicle.hp <= 0) {
      this.explodeVehicle(vehicle, attacker, now);
    }
  }

  explodeVehicle(vehicle: ServerVehicle, attacker: ServerPlayer | null, now: number): void {
    if (vehicle.wrecked) return;
    vehicle.wrecked = true;
    vehicle.wreckedAt = now;
    vehicle.explodeAt = 0;
    vehicle.hp = 0;
    vehicle.car.speed = 0;
    vehicle.npcTraffic = false;

    const ex = vehicle.car.x;
    const ez = vehicle.car.z;

    if (vehicle.driverId !== null) {
      if (vehicle.driverId > 0) {
        const driver = this.players.get(vehicle.driverId);
        if (driver) {
          if (attacker && attacker.id !== driver.id) {
            this.damage(attacker, driver, VEHICLE_DAMAGE.explosionMaxDmg, 0);
          } else {
            this.damageFromCop(-vehicle.id, driver, VEHICLE_DAMAGE.explosionMaxDmg, 0);
          }
        }
      } else if (vehicle.driverId > -CIVILIAN_ID_OFFSET) {
        const copId = -vehicle.driverId;
        if (attacker) {
          this.police.damageCop(copId, VEHICLE_DAMAGE.explosionMaxDmg, attacker, 0, now, this);
        } else {
          const cop = this.police.cops.get(copId);
          if (cop) {
            cop.dead = true;
            cop.deadAt = now;
            cop.vehicleId = null;
          }
        }
      }
      vehicle.driverId = null;
    }

    this.events.push({ k: 'explode', id: vehicle.id, x: r2(ex), y: 0.5, z: r2(ez) });
    this.civilians.alertExplosion(ex, ez, now);

    const radius = VEHICLE_DAMAGE.explosionRadius;
    const radiusSq = radius * radius;

    for (const p of this.players.values()) {
      if (p.dead) continue;
      const d2 = dist2XZ(ex, ez, p.move.x, p.move.z);
      if (d2 > radiusSq) continue;
      const dmg = VEHICLE_DAMAGE.explosionMaxDmg * (1 - Math.sqrt(d2) / radius);
      if (dmg <= 0) continue;
      if (attacker && attacker.id !== p.id) {
        this.damage(attacker, p, dmg, 0);
      } else {
        this.damageFromCop(-vehicle.id, p, dmg, 0);
      }
    }

    for (const cop of this.police.cops.values()) {
      if (cop.dead) continue;
      const d2 = dist2XZ(ex, ez, cop.move.x, cop.move.z);
      if (d2 > radiusSq) continue;
      const dmg = VEHICLE_DAMAGE.explosionMaxDmg * (1 - Math.sqrt(d2) / radius);
      if (dmg > 0 && attacker) {
        this.police.damageCop(cop.id, dmg, attacker, 0, now, this);
      }
    }

    for (const civ of this.civilians.civilians.values()) {
      if (civ.dead) continue;
      const d2 = dist2XZ(ex, ez, civ.move.x, civ.move.z);
      if (d2 > radiusSq) continue;
      const dmg = VEHICLE_DAMAGE.explosionMaxDmg * (1 - Math.sqrt(d2) / radius);
      if (dmg > 0) {
        this.civilians.damageCivilian(civ.id, dmg, attacker, 0, now, this);
      }
    }

    for (const other of this.vehicles.values()) {
      if (other.id === vehicle.id || other.wrecked) continue;
      const d2 = dist2XZ(ex, ez, other.car.x, other.car.z);
      if (d2 > radiusSq) continue;
      const dmg = VEHICLE_DAMAGE.explosionMaxDmg * (1 - Math.sqrt(d2) / radius);
      other.hp = Math.max(0, other.hp - dmg);
      if (other.hp <= 0 && other.explodeAt === 0) {
        other.explodeAt = now + 0.2;
      }
    }
  }

  clearEvents(): void {
    this.events.length = 0;
  }

  private respawn(player: ServerPlayer): void {
    const spawn = this.nextSpawn();
    player.hp = PLAYER.maxHealth;
    player.dead = false;
    player.respawnAt = 0;
    player.loadout = createLoadout();
    player.move = createPlayerState(spawn.x, spawn.z, player.move.yaw);
    player.budget = 1;
    player.budgetAt = this.now();
    this.events.push({ k: 'respawn', id: player.id, x: spawn.x, y: 0, z: spawn.z });
  }

  welcomeFor(player: ServerPlayer): WelcomeMessage {
    const roster: RosterEntry[] = [];
    for (const other of this.players.values()) {
      roster.push({ id: other.id, name: other.name, skin: other.skin, hp: other.hp });
    }
    return {
      t: 'welcome',
      id: player.id,
      version: PROTOCOL_VERSION,
      tick: this.tickCount,
      cfg: {
        tickRate: TICK_RATE,
        inputStep: INPUT_STEP,
        interest: INTEREST_RADIUS,
        maxPlayers: MAX_PLAYERS,
        worldSeed: this.city.seed,
        worldSize: this.city.size,
        worldVersion: this.city.version,
      },
      profile: { name: player.name, money: player.money, skin: player.skin },
      spawn: { x: r2(player.move.x), z: r2(player.move.z), yaw: player.move.yaw },
      roster,
    };
  }

  private rebuildHashes(): void {
    if (this.hashTick === this.tickCount) return;
    this.playerHash.clear();
    this.vehicleHash.clear();
    for (const player of this.players.values()) {
      this.playerHash.insert(player, player.move.x, player.move.z);
    }
    for (const vehicle of this.vehicles.values()) {
      this.vehicleHash.insert(vehicle, vehicle.car.x, vehicle.car.z);
    }
    this.hashTick = this.tickCount;
  }

  snapshotFor(player: ServerPlayer): SnapshotMessage {
    this.rebuildHashes();
    const now = this.now();
    const px = player.move.x;
    const pz = player.move.z;

    const rows: PlayerRow[] = [];
    const candidates = this.playerHash.query(px, pz, INTEREST_RADIUS, this.nearbyPlayers);
    for (const other of candidates) {
      if (other.id === player.id) continue;
      if (dist2XZ(px, pz, other.move.x, other.move.z) > INTEREST_RADIUS_SQ) continue;
      rows.push([
        other.id,
        r2(other.move.x),
        r2(other.move.y),
        r2(other.move.z),
        r2(other.move.yaw),
        Math.round(other.hp),
        currentSpec(other.loadout).index,
        this.flagsFor(other, now),
        other.kills,
        other.deaths,
      ]);
    }

    const vrows: VehicleRow[] = [];
    const vehicles = this.vehicleHash.query(px, pz, INTEREST_RADIUS, this.nearbyVehicles);
    for (const vehicle of vehicles) {
      if (dist2XZ(px, pz, vehicle.car.x, vehicle.car.z) > INTEREST_RADIUS_SQ) continue;
      const hpPct = vehicle.wrecked ? 0 : Math.max(1, Math.round((vehicle.hp / vehicle.maxHp) * 100));
      vrows.push([
        vehicle.id,
        VEHICLES[vehicle.type].index,
        r2(vehicle.car.x),
        0,
        r2(vehicle.car.z),
        r2(vehicle.car.yaw),
        r2(vehicle.car.speed),
        vehicle.driverId ?? 0,
        hpPct,
      ]);
    }

    const ammo = currentAmmo(player.loadout);
    const spec = currentSpec(player.loadout);
    const self: SelfSnapshot = {
      id: player.id,
      seq: player.lastSeq,
      x: r2(player.move.x),
      y: r2(player.move.y),
      z: r2(player.move.z),
      vx: r2(player.move.vx),
      vy: r2(player.move.vy),
      vz: r2(player.move.vz),
      yaw: r2(player.move.yaw),
      hp: Math.round(player.hp),
      money: Math.round(player.money),
      weapon: spec.index,
      mag: ammo.mag,
      reserve: ammo.reserve,
      reloadIn: r2(reloadRemaining(player.loadout, now)),
      dead: player.dead,
      respawnIn: player.dead ? Math.max(0, r2(player.respawnAt - now)) : 0,
      inVehicle: player.vehicleId ?? 0,
      kills: player.kills,
      deaths: player.deaths,
      wanted: player.wanted,
      evading: player.evading,
    };

    const police: PoliceRow[] = this.police.rowsFor(px, pz);
    const civilians: CivilianRow[] = this.civilians.rowsFor(px, pz);
    const snap: SnapshotMessage = {
      t: 'snap',
      tick: this.tickCount,
      self,
      p: rows,
      v: vrows,
      ev: this.events,
    };
    if (police.length > 0) snap.police = police;
    if (civilians.length > 0) snap.civilians = civilians;
    return snap;
  }

  private flagsFor(player: ServerPlayer, now: number): number {
    let flags = 0;
    if (player.dead) flags |= PLAYER_FLAG.dead;
    else {
      if (player.vehicleId !== null) flags |= PLAYER_FLAG.inVehicle;
      else if (Math.hypot(player.move.vx, player.move.vz) > 0.8) flags |= PLAYER_FLAG.moving;
      if (!player.move.onGround) flags |= PLAYER_FLAG.airborne;
      if (player.sprinting) flags |= PLAYER_FLAG.sprinting;
      if (isReloading(player.loadout, now)) flags |= PLAYER_FLAG.reloading;
    }
    return flags;
  }

  private releaseVehicle(player: ServerPlayer): void {
    if (player.vehicleId === null) return;
    const vehicle = this.vehicles.get(player.vehicleId);
    if (vehicle) {
      vehicle.driverId = null;
      vehicle.car.speed = 0;
    }
    player.vehicleId = null;
  }

  private nextSpawn(): { x: number; z: number } {
    const spawns = this.city.spawns;
    for (let attempt = 0; attempt < spawns.length * 2; attempt++) {
      const spawn = spawns[this.spawnCursor % spawns.length];
      this.spawnCursor += 1;
      const occupied = [...this.players.values()].some(
        (player) => dist2XZ(player.move.x, player.move.z, spawn.x, spawn.z) < 81,
      );
      if (!occupied && isPositionFree(this.city, spawn.x, spawn.z, 0.9)) return spawn;
    }
    const fallback = spawns[this.spawnCursor % spawns.length];
    this.spawnCursor += 1;
    return fallback;
  }

  private send(player: ServerPlayer, message: ServerMessage): void {
    try {
      player.conn.send(JSON.stringify(message));
    } catch {
      /* connection is going away */
    }
  }

  private profileOf(player: ServerPlayer) {
    return {
      token: player.token,
      name: player.name,
      money: player.money,
      skin: player.skin,
      x: player.move.x,
      z: player.move.z,
      yaw: player.move.yaw,
    };
  }
}
