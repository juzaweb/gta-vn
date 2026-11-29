import {
  BOUNTY,
  BOUNTY_CHAT_COMMAND,
  CASINO,
  CHAT_MIN_INTERVAL_MS,
  DRIVEBY_WEAPONS,
  GANG,
  GANG_COLORS,
  GANG_CREATE_COST,
  GRENADE,
  HELI_PHYSICS,
  INPUT_STEP,
  INTEREST_RADIUS,
  INTEREST_RADIUS_SQ,
  isHeliType,
  MAX_PLAYERS,
  MAX_VEHICLE_ROWS,
  NEON_COLORS,
  NITRO,
  PARACHUTE,
  PAY_N_SPRAY,
  PLAYER,
  PLAYER_FLAG,
  POLICE,
  PROTOCOL_VERSION,
  RATE_LIMITS,
  RP_DISTANCE,
  RP_REWARDS,
  SAFEHOUSE_CONFIG,
  SHOP_PRICES,
  TAXI,
  TICK_RATE,
  TIME_CYCLE,
  TUNING_ARMOR_HP_MULTIPLIER,
  TUNING_COSTS,
  tuningFlags,
  UNLOCKS,
  VEHICLE_DAMAGE,
  VEHICLES,
  WEAPON_BY_INDEX,
  WEAPONS,
} from '../shared/config';
import type { TuningItem, VehicleType, WeatherKind } from '../shared/config';
import { findNearestPoi, getCity, isPositionFree } from '../shared/city';
import type { CityLayout, PoiKind, PoiPoint, SpawnPoint } from '../shared/city';
import { dist2XZ, rightX, rightZ } from '../shared/math';
import { TERRAIN_M, getTerrain } from '../shared/terrain';
import type { TerrainData } from '../shared/terrain';
import type {
  CasinoMessage,
  ChatMessage,
  CivilianRow,
  GameEvent,
  GrenadeRow,
  GangMemberEntry,
  GangMessage,
  GangMateRow,
  GangSnapshot,
  PlayerRow,
  PoliceRow,
  RosterEntry,
  SafehouseAction,
  SafehouseState,
  SelfSnapshot,
  ServerMessage,
  ShopItem,
  SnapshotMessage,
  VehicleRow,
  WelcomeMessage,
} from '../shared/protocol';
import { sanitizeGangTag, sanitizeChat } from '../shared/protocol';
import type { ObjectiveAction } from '../shared/protocol';
import {
  castPellets,
  castShot,
  consumeShot,
  createLoadout,
  currentAmmo,
  currentSpec,
  hasWeapon,
  isReloading,
  refillAllAmmo,
  reloadRemaining,
  shotDirection,
  startReload,
  switchWeapon,
  tickWeapon,
  unlockWeapon,
} from '../shared/sim/combat';
import type { Loadout, VehicleTarget } from '../shared/sim/combat';
import { createGrenade, grenadeExplosionDamage, stepGrenade } from '../shared/sim/grenade';
import type { GrenadeState } from '../shared/sim/grenade';
import { createHeliState, stepHelicopter } from '../shared/sim/helicopter';
import type { HeliState } from '../shared/sim/helicopter';
import { createPlayerState, stepPlayer } from '../shared/sim/player';
import type { PlayerMoveState } from '../shared/sim/player';
import { SpatialHash } from '../shared/sim/spatial';
import { createCarState, createVehicleTuning, stepVehicle, tickNitro } from '../shared/sim/vehicle';
import type { CarState, VehicleTuningState } from '../shared/sim/vehicle';
import { createStepWorld } from '../shared/sim/world';
import type { StepWorld } from '../shared/sim/world';
import { advanceWorldTime, nightFactor, pickWeather, weatherDuration } from '../shared/worldTime';
import { CIVILIAN_ID_OFFSET, CivilianManager } from './civilians';
import { BountyManager } from './bounties';
import type { BountyError } from './bounties';
import { CasinoManager } from './casino';
import { FreemodeEventManager } from './events';
import { HeistManager } from './heists';
import { MissionManager } from './missions';
import type { ProfileStore, StoredGang, StoredSafehouse } from './persistence';
import { PoliceManager } from './police';
import { ProgressionManager } from './progression';
import type { RpReason } from './progression';
import { TrafficManager } from './traffic';
import { TaxiManager } from './taxi';
import type { TaxiError } from './taxi';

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
  chips: number;
  conn: PlayerConnection;
  move: PlayerMoveState;
  hp: number;
  armor: number;
  dead: boolean;
  respawnAt: number;
  loadout: Loadout;
  kills: number;
  deaths: number;
  vehicleId: number | null;
  /** -1 on foot, 0 = driver, >= 1 = passenger seat index. */
  seat: number;
  lastSeq: number;
  sprinting: boolean;
  budget: number;
  budgetAt: number;
  lastChatAt: number;
  joinedAt: number;
  wanted: number;
  evadeTimer: number;
  evading: boolean;
  sprayCooldownUntil: number;
  sprayStopTime: number;
  lights: boolean;
  /** Last nitro request from the driver; drained once per tick, not per input. */
  boosting: boolean;
  /** Last handbrake request, used for the fast drifting nitro refill. */
  handbrake: boolean;
  /** Server-owned grenade throw cooldown, survives weapon switches. */
  nextGrenadeAt: number;
  gangId: number | null;
  gangTag: string | null;
  gangColor: number | null;
  gangLeader: boolean;
  /** Safehouse poi id chosen as respawn point, null when nothing is owned. */
  spawnSafehouse: number | null;
  safehouseCooldownUntil: number;
  /** The falling-into-the-void warning was already shown for this life. */
  voidWarned: boolean;
  /** Lifetime reputation points, mirrored from the progression manager. */
  rp: number;
  /** Level derived from `rp`, `1..PROGRESSION.maxLevel`. */
  level: number;
}

export interface ServerVehicle {
  id: number;
  type: VehicleType;
  car: CarState;
  /** Flight state for aircraft, `null` for everything that drives. */
  heli: HeliState | null;
  driverId: number | null;
  /** Occupant ids for passenger seats 1..seats-1, index 0 maps to seat 1. */
  passengers: number[];
  hp: number;
  maxHp: number;
  colorSeed?: number;
  wrecked: boolean;
  wreckedAt: number;
  explodeAt: number;
  npcTraffic?: boolean;
  armoredTruck?: boolean;
  /** LS Customs state, kept with the world so a tuned car stays tuned. */
  tuning: VehicleTuningState;
  spawnSpot?: { x: number; z: number; yaw: number; type: VehicleType };
  /** Helipad this aircraft belongs to, used to respawn it after a crash. */
  helipadSpot?: { x: number; z: number; yaw: number; type: VehicleType };
}

function r2(value: number): number {
  return Math.round(value * 100) / 100;
}

function r4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

export class GameRoom {
  readonly city: CityLayout;
  readonly terrain: TerrainData;
  /** Terrain + bucketed static colliders, shared by every deterministic step. */
  readonly world: StepWorld;
  readonly players = new Map<number, ServerPlayer>();
  readonly vehicles = new Map<number, ServerVehicle>();
  readonly police = new PoliceManager();
  readonly civilians = new CivilianManager();
  readonly traffic = new TrafficManager();
  readonly missions = new MissionManager();
  readonly freemodeEvents = new FreemodeEventManager();
  readonly heists = new HeistManager();
  readonly bounties = new BountyManager();
  readonly taxi = new TaxiManager();
  readonly casino: CasinoManager;
  readonly progression: ProgressionManager;
  readonly grenades = new Map<number, GrenadeState>();
  events: GameEvent[] = [];
  tickCount = 0;
  worldTime = TIME_CYCLE.startTime;
  weather: WeatherKind = TIME_CYCLE.startWeather;

  private readonly gangs = new Map<number, StoredGang>();
  private readonly gangMembers = new Map<number, Set<string>>();
  private readonly safehouses = new Map<number, StoredSafehouse>();
  private nextPlayerId = 1;
  private nextVehicleId = 1;
  private nextGrenadeId = 1;
  private spawnCursor = 0;
  private hashTick = -1;
  private lastTickAt: number;
  private weatherUntil: number;
  private readonly random: () => number;
  private readonly playerHash = new SpatialHash<ServerPlayer>(32);
  private readonly vehicleHash = new SpatialHash<ServerVehicle>(32);
  private readonly nearbyPlayers: ServerPlayer[] = [];
  private readonly nearbyVehicles: ServerVehicle[] = [];
  private readonly vehicleRowCandidates: Array<{ vehicle: ServerVehicle; d: number }> = [];
  private readonly ramCooldowns = new Map<number, number>();
  private readonly now: () => number;

  constructor(
    private readonly profiles: ProfileStore,
    now: () => number = () => Date.now() / 1000,
    random: () => number = Math.random,
  ) {
    this.now = now;
    this.random = random;
    this.casino = new CasinoManager(random);
    this.lastTickAt = now();
    this.weatherUntil = this.lastTickAt + weatherDuration(random);
    this.city = getCity();
    this.terrain = getTerrain();
    this.world = createStepWorld(this.terrain, this.city.colliders);
    this.progression = new ProgressionManager(profiles);
    this.loadGangs();
    this.loadSafehouses();
    for (const spot of this.city.parking) {
      const id = this.nextVehicleId++;
      const maxHp = VEHICLES[spot.type].maxHp;
      this.vehicles.set(id, {
        id,
        type: spot.type,
        car: createCarState(spot.x, spot.z, spot.yaw, this.world.ground(spot.x, spot.z)),
        heli: null,
        driverId: null,
        passengers: [],
        hp: maxHp,
        maxHp,
        wrecked: false,
        wreckedAt: 0,
        explodeAt: 0,
        tuning: createVehicleTuning(spot.type),
        spawnSpot: { x: spot.x, z: spot.z, yaw: spot.yaw, type: spot.type },
      });
    }

    for (const pad of this.city.helipads) {
      const id = this.nextVehicleId++;
      const maxHp = VEHICLES[pad.type].maxHp;
      const spot = { x: pad.x, z: pad.z, yaw: pad.yaw, type: pad.type };
      this.vehicles.set(id, {
        id,
        type: pad.type,
        car: createCarState(pad.x, pad.z, pad.yaw, this.world.ground(pad.x, pad.z)),
        heli: createHeliState(pad.x, pad.z, pad.yaw),
        driverId: null,
        passengers: [],
        hp: maxHp,
        maxHp,
        wrecked: false,
        wreckedAt: 0,
        explodeAt: 0,
        tuning: createVehicleTuning(pad.type),
        helipadSpot: spot,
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
      chips: profile.chips,
      conn,
      move: createPlayerState(x, z, yaw, this.world.ground(x, z)),
      hp: PLAYER.maxHealth,
      armor: profile.armor,
      dead: false,
      respawnAt: 0,
      loadout: createLoadout(profile.unlockedWeapons),
      kills: 0,
      deaths: 0,
      vehicleId: null,
      seat: -1,
      lastSeq: 0,
      sprinting: false,
      budget: 1,
      budgetAt: now,
      lastChatAt: 0,
      joinedAt: now,
      wanted: 0,
      evadeTimer: 0,
      evading: false,
      sprayCooldownUntil: 0,
      sprayStopTime: 0,
      lights: false,
      boosting: false,
      handbrake: false,
      nextGrenadeAt: 0,
      gangId: null,
      gangTag: null,
      gangColor: null,
      gangLeader: false,
      spawnSafehouse: null,
      safehouseCooldownUntil: 0,
      voidWarned: false,
      rp: 0,
      level: 1,
    };

    this.players.set(player.id, player);
    this.restoreGangMembership(player);
    this.restoreSafehouseSpawn(player);
    this.events.push({
      k: 'join',
      id: player.id,
      name: player.name,
      skin: player.skin,
      ...(player.gangTag ? { tag: player.gangTag, color: player.gangColor ?? 0 } : {}),
    });
    this.send(player, this.welcomeFor(player));
    this.progression.attach(player, this);
    this.sendGangState(player);
    this.sendSafehouseStates(player);
    return player;
  }

  removePlayer(id: number, kicked = false): void {
    const player = this.players.get(id);
    if (!player) return;
    this.missions.removePlayer(id);
    this.heists.removePlayer(id, this.now(), this);
    this.bounties.removePlayer(id, this);
    this.progression.detach(player);
    this.releaseVehicle(player);
    this.profiles.save(this.profileOf(player));
    const gangId = player.gangId;
    this.players.delete(id);
    if (gangId !== null) this.broadcastGangState(gangId);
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
    this.progression.saveAll();
    for (const player of this.players.values()) {
      this.progression.syncPlayer(player);
      this.savePlayer(player);
    }
  }

  savePlayer(player: ServerPlayer): void {
    this.profiles.save(this.profileOf(player));
  }

  private seatPosition(vehicle: ServerVehicle, seat: number): { x: number; y: number; z: number } {
    const offsets = VEHICLES[vehicle.type].seatOffsets;
    const offset = offsets[seat] ?? offsets[0];
    const cos = Math.cos(vehicle.car.yaw);
    const sin = Math.sin(vehicle.car.yaw);
    return {
      x: vehicle.car.x + offset.x * cos + offset.z * sin,
      y: vehicle.heli ? vehicle.heli.y : vehicle.car.y,
      z: vehicle.car.z - offset.x * sin + offset.z * cos,
    };
  }

  private freeSeat(vehicle: ServerVehicle): number {
    const spec = VEHICLES[vehicle.type];
    for (let seat = 0; seat < spec.seats; seat++) {
      const occupant = seat === 0 ? vehicle.driverId : (vehicle.passengers[seat - 1] ?? 0);
      if (!occupant) return seat;
    }
    return -1;
  }

  private placeInSeat(player: ServerPlayer, vehicle: ServerVehicle, seat: number): void {
    player.vehicleId = vehicle.id;
    player.seat = seat;
    const position = this.seatPosition(vehicle, seat);
    player.move.x = position.x;
    player.move.z = position.z;
    player.move.y = position.y;
    player.move.yaw = vehicle.car.yaw;
    player.move.vx = 0;
    player.move.vz = 0;
    player.move.vy = 0;
    player.move.parachuting = false;
    player.move.onGround = vehicle.heli ? vehicle.heli.y <= this.world.ground(position.x, position.z) + 0.01 : !vehicle.car.airborne;
  }

  private clearSeat(player: ServerPlayer, vehicle: ServerVehicle): void {
    if (player.seat === 0) {
      if (vehicle.driverId === player.id) {
        vehicle.driverId = null;
        vehicle.car.speed = 0;
        if (vehicle.heli) {
          vehicle.heli.vx = 0;
          vehicle.heli.vz = 0;
        }
      }
    } else if (player.seat > 0) {
      const index = player.seat - 1;
      if (vehicle.passengers[index] === player.id) vehicle.passengers[index] = 0;
    }
    player.seat = -1;
  }

  private loadGangs(): void {
    for (const gang of this.profiles.listGangs()) this.trackGang(gang);
  }

  private loadSafehouses(): void {
    // POI ids are derived from the generated map, so a new world version makes
    // every stored ownership row point at a different building. Drop them once
    // per version instead of handing a player the wrong safehouse.
    const version = this.city.version;
    const stored = this.profiles.getMeta('safehouse_version');
    if (stored !== version) {
      if (stored !== null) this.profiles.clearSafehouses();
      this.profiles.setMeta('safehouse_version', version);
    }
    for (const house of this.profiles.listSafehouses()) this.safehouses.set(house.poiId, house);
  }

  private trackGang(gang: StoredGang): void {
    this.gangs.set(gang.id, gang);
    const tokens = this.gangMembers.get(gang.id) ?? new Set<string>();
    for (const member of this.profiles.listGangMembers(gang.id)) tokens.add(member.token);
    this.gangMembers.set(gang.id, tokens);
  }

  private restoreGangMembership(player: ServerPlayer): void {
    const gang = this.profiles.findGangByMember(player.token);
    if (!gang) return;
    if (!this.gangs.has(gang.id)) this.trackGang(gang);
    player.gangId = gang.id;
    player.gangTag = gang.tag;
    player.gangColor = gang.color;
    player.gangLeader = gang.leaderToken === player.token;
    this.gangMembers.get(gang.id)?.add(player.token);
  }

  private restoreSafehouseSpawn(player: ServerPlayer): void {
    for (const house of this.safehouses.values()) {
      if (house.ownerToken !== player.token) continue;
      player.spawnSafehouse = house.poiId;
      break;
    }
  }

  private gangOf(player: ServerPlayer): StoredGang | null {
    return player.gangId === null ? null : this.gangs.get(player.gangId) ?? null;
  }

  private findGangByTag(tag: string): StoredGang | null {
    for (const gang of this.gangs.values()) {
      if (gang.tag === tag) return gang;
    }
    return null;
  }

  private gangMemberCount(gangId: number): number {
    return this.gangMembers.get(gangId)?.size ?? 0;
  }

  private isSameGang(a: ServerPlayer, b: ServerPlayer): boolean {
    return a.gangId !== null && a.gangId === b.gangId;
  }

  private sendGangState(player: ServerPlayer): void {
    this.send(player, { t: 'gang_state', gang: this.gangSnapshotFor(player) });
  }

  private broadcastGangState(gangId: number): void {
    for (const player of this.players.values()) {
      if (player.gangId === gangId) this.sendGangState(player);
    }
  }

  gangSnapshotFor(player: ServerPlayer): GangSnapshot | null {
    const gang = this.gangOf(player);
    if (!gang) return null;
    const members: GangMemberEntry[] = [];
    let leaderId: number | null = null;
    for (const other of this.players.values()) {
      if (other.gangId !== gang.id) continue;
      members.push({ id: other.id, name: other.name, leader: other.gangLeader });
      if (other.gangLeader) leaderId = other.id;
    }
    return { tag: gang.tag, color: gang.color, leaderId, members };
  }

  private clearGang(player: ServerPlayer): void {
    player.gangId = null;
    player.gangTag = null;
    player.gangColor = null;
    player.gangLeader = false;
  }

  handleGang(player: ServerPlayer, message: GangMessage): void {
    if (player.dead) return;
    switch (message.action) {
      case 'create':
        this.handleGangCreate(player, message);
        break;
      case 'join':
        this.handleGangJoin(player, message);
        break;
      case 'leave':
        this.handleGangLeave(player);
        break;
      case 'kick':
        this.handleGangKick(player, message.target ?? 0);
        break;
    }
  }

  private handleGangCreate(player: ServerPlayer, message: GangMessage): void {
    const tag = sanitizeGangTag(message.tag);
    if (!tag) {
      this.notify(player.id, 'Tên viết tắt phải gồm 2–4 ký tự A–Z hoặc 0–9.', 'bad');
      return;
    }
    if (player.gangId !== null) {
      this.notify(player.id, 'Bạn đã ở trong một băng đảng — hãy rời trước.', 'warn');
      return;
    }
    if (this.findGangByTag(tag)) {
      this.notify(player.id, `[${tag}] đã được sử dụng, chọn tên khác.`, 'bad');
      return;
    }
    if (player.money < GANG_CREATE_COST) {
      this.notify(player.id, `Không đủ tiền để lập băng đảng (cần $${GANG_CREATE_COST})!`, 'bad');
      return;
    }

    const color =
      message.color !== undefined && GANG_COLORS.includes(message.color)
        ? message.color
        : GANG_COLORS[0];
    const gang = this.profiles.createGang(
      tag,
      message.name && message.name.length > 0 ? message.name : tag,
      color,
      player.token,
      player.name,
    );
    if (!gang) {
      this.notify(player.id, 'Không thể lập băng đảng, thử lại sau.', 'bad');
      return;
    }

    this.trackGang(gang);
    this.gangMembers.get(gang.id)?.add(player.token);
    player.money -= GANG_CREATE_COST;
    this.profiles.save(this.profileOf(player));
    player.gangId = gang.id;
    player.gangTag = gang.tag;
    player.gangColor = gang.color;
    player.gangLeader = true;
    this.events.push({ k: 'gang_tag', id: player.id, tag: gang.tag, color: gang.color });
    this.notify(
      player.id,
      `Đã lập băng đảng [${gang.tag}] (-$${GANG_CREATE_COST})`,
      'ok',
    );
    this.broadcastEventMsg(`${player.name} đã lập băng đảng [${gang.tag}]!`, 'ok');
    this.progression.award(player, 'gangCreate', RP_REWARDS.gangCreate, this);
    this.progression.flushPlayer(player, this);
    this.sendGangState(player);
  }

  private handleGangJoin(player: ServerPlayer, message: GangMessage): void {
    const tag = sanitizeGangTag(message.tag);
    if (!tag) {
      this.notify(player.id, 'Tên viết tắt phải gồm 2–4 ký tự A–Z hoặc 0–9.', 'bad');
      return;
    }
    if (player.gangId !== null) {
      this.notify(player.id, 'Bạn đã ở trong một băng đảng — hãy rời trước.', 'warn');
      return;
    }
    const gang = this.findGangByTag(tag);
    if (!gang) {
      this.notify(player.id, `Không tìm thấy băng đảng [${tag}].`, 'bad');
      return;
    }
    if (this.gangMemberCount(gang.id) >= GANG.maxMembers) {
      this.notify(player.id, `[${gang.tag}] đã đủ ${GANG.maxMembers} thành viên.`, 'warn');
      return;
    }
    this.profiles.joinGang(gang.id, player.token, player.name);
    this.gangMembers.get(gang.id)?.add(player.token);
    player.gangId = gang.id;
    player.gangTag = gang.tag;
    player.gangColor = gang.color;
    player.gangLeader = gang.leaderToken === player.token;
    this.events.push({ k: 'gang_tag', id: player.id, tag: gang.tag, color: gang.color });
    this.broadcastEventMsg(`${player.name} đã gia nhập băng đảng [${gang.tag}]!`, 'ok');
    this.broadcastGangState(gang.id);
  }

  private handleGangLeave(player: ServerPlayer): void {
    const gang = this.gangOf(player);
    if (!gang || player.gangId === null) {
      this.notify(player.id, 'Bạn không ở trong băng đảng nào.', 'warn');
      return;
    }
    const gangId = gang.id;
    if (gang.leaderToken === player.token) {
      // Disbanding clears every membership; safehouse ownership stays with each player.
      for (const token of this.gangMembers.get(gangId) ?? []) {
        this.profiles.leaveGang(token);
      }
      this.gangMembers.delete(gangId);
      this.gangs.delete(gangId);
      for (const other of this.players.values()) {
        if (other.gangId !== gangId) continue;
        this.clearGang(other);
        this.events.push({ k: 'gang_tag', id: other.id, tag: '', color: 0 });
        this.sendGangState(other);
      }
      this.profiles.deleteGang(gangId);
      this.broadcastEventMsg(`Băng đảng [${gang.tag}] đã giải tán.`, 'warn');
      return;
    }

    this.profiles.removeGangMember(gangId, player.token);
    this.gangMembers.get(gangId)?.delete(player.token);
    this.clearGang(player);
    this.events.push({ k: 'gang_tag', id: player.id, tag: '', color: 0 });
    this.broadcastEventMsg(`${player.name} đã rời băng đảng [${gang.tag}].`, 'warn');
    this.broadcastGangState(gangId);
  }

  private handleGangKick(player: ServerPlayer, targetId: number): void {
    const gang = this.gangOf(player);
    if (!gang || !player.gangLeader) {
      this.notify(player.id, 'Chỉ thủ lĩnh băng đảng mới có thể mời thành viên ra.', 'warn');
      return;
    }
    const target = this.players.get(targetId);
    if (!target || target.gangId !== gang.id) {
      this.notify(player.id, 'Người chơi đó không ở trong băng đảng của bạn.', 'warn');
      return;
    }
    if (target.id === player.id) {
      this.notify(player.id, 'Bạn không thể tự mời chính mình ra khỏi băng đảng.', 'warn');
      return;
    }
    this.profiles.removeGangMember(gang.id, target.token);
    this.gangMembers.get(gang.id)?.delete(target.token);
    this.clearGang(target);
    this.events.push({ k: 'gang_tag', id: target.id, tag: '', color: 0 });
    this.notify(target.id, `Bạn đã bị mời ra khỏi băng đảng [${gang.tag}].`, 'bad');
    this.notify(player.id, `Đã mời ${target.name} ra khỏi băng đảng.`, 'ok');
    this.broadcastGangState(gang.id);
  }

  private gangChat(player: ServerPlayer, text: string): boolean {
    if (player.gangId === null) {
      this.notify(player.id, 'Bạn cần ở trong băng đảng để dùng chat /g.', 'warn');
      return true;
    }
    const body = text.slice(GANG.chatCommand.length).trim();
    if (!body) {
      this.notify(player.id, 'Cú pháp: /g <nội dung>', 'warn');
      return true;
    }
    const message: ChatMessage = {
      t: 'chat',
      id: player.id,
      name: `[${player.gangTag ?? 'GANG'}] ${player.name}`,
      text: body,
      ts: Date.now(),
    };
    for (const recipient of this.players.values()) {
      if (recipient.gangId === player.gangId) this.send(recipient, message);
    }
    return true;
  }

  private safehousePoi(poiId: number): PoiPoint | null {
    for (const poi of this.city.pois) {
      if (poi.id === poiId && poi.kind === 'safehouse') return poi;
    }
    return null;
  }

  private safehouseOwnerName(house: StoredSafehouse | undefined): string | null {
    if (!house) return null;
    const owner = this.findByToken(house.ownerToken);
    return owner?.name ?? 'Chủ sở hữu';
  }

  private canUseSafehouse(player: ServerPlayer, house: StoredSafehouse): boolean {
    if (house.ownerToken === player.token) return true;
    if (player.gangId === null) return false;
    const owner = this.findByToken(house.ownerToken);
    return !!owner && owner.gangId === player.gangId;
  }

  /** Claims the daily objective bonus once all three objectives are complete. */
  handleObjectives(player: ServerPlayer, action: ObjectiveAction): void {
    if (action !== 'claim') return;
    const claimed = this.progression.claimDaily(player, this);
    if (!claimed) {
      this.notify(player.id, 'Chưa hoàn thành đủ 3 mục tiêu ngày hoặc đã nhận thưởng.', 'warn');
    }
    this.progression.flushPlayer(player, this);
  }

  handleSafehouse(player: ServerPlayer, action: SafehouseAction, poiId: number): void {
    if (player.dead) return;
    const poi = this.safehousePoi(poiId);
    if (!poi) {
      this.notify(player.id, 'Không tìm thấy nhà an toàn đó.', 'warn');
      return;
    }
    const withinRadius =
      dist2XZ(player.move.x, player.move.z, poi.x, poi.z) <=
      (poi.radius + SAFEHOUSE_CONFIG.interactExtraRadius) ** 2;
    if (!withinRadius) {
      // The respawn toggle is the only action allowed from a distance.
      if (action !== 'spawn_toggle') {
        this.notify(player.id, 'Bạn cần tới trước cửa nhà an toàn để làm việc này.', 'warn');
        return;
      }
    }

    switch (action) {
      case 'buy':
        this.tryBuySafehouse(player, poi);
        break;
      case 'rest':
        this.tryRestAtSafehouse(player, poi);
        break;
      case 'spawn_toggle':
        this.toggleSafehouseSpawn(player, poi);
        break;
    }
  }

  private tryBuySafehouse(player: ServerPlayer, poi: PoiPoint): void {
    const price = poi.price ?? 0;
    const existing = this.safehouses.get(poi.id);
    if (existing) {
      if (existing.ownerToken === player.token) {
        this.notify(player.id, 'Bạn đã sở hữu nhà an toàn này.', 'warn');
      } else {
        this.notify(player.id, `${poi.name} đã có chủ sở hữu.`, 'warn');
      }
      return;
    }
    if (player.money < price) {
      this.notify(player.id, `Không đủ tiền mua ${poi.name} (cần $${price})!`, 'bad');
      return;
    }
    // Atomic claim: the store refuses when another token already owns the row.
    if (!this.profiles.buySafehouse(poi.id, player.token)) {
      const current = this.profiles.findSafehouse(poi.id);
      if (current) this.safehouses.set(poi.id, current);
      this.notify(player.id, `${poi.name} vừa có người mua trước!`, 'bad');
      return;
    }
    player.money -= price;
    this.profiles.save(this.profileOf(player));
    this.safehouses.set(poi.id, {
      poiId: poi.id,
      ownerToken: player.token,
      savedVehicleType: null,
      savedVehicleColor: null,
    });
    if (player.spawnSafehouse === null) player.spawnSafehouse = poi.id;
    this.notify(player.id, `Đã mua ${poi.name} (-$${price}) — hồi sinh & ẩn náu từ đây.`, 'ok');
    this.progression.award(player, 'safehousePurchase', RP_REWARDS.safehousePurchase, this);
    this.progression.bump(player, 'safehousesOwned', 1, this);
    this.progression.flushPlayer(player, this);
    this.broadcastSafehouseStates();
  }

  private tryRestAtSafehouse(player: ServerPlayer, poi: PoiPoint): void {
    const house = this.safehouses.get(poi.id);
    if (!house || !this.canUseSafehouse(player, house)) {
      this.notify(player.id, `${poi.name} chưa thuộc về bạn hoặc băng đảng của bạn.`, 'warn');
      return;
    }

    if (player.vehicleId !== null) this.releaseVehicle(player);
    player.hp = PLAYER.maxHealth;
    player.loadout.reloadEnd = 0;
    refillAllAmmo(player.loadout);
    let cleared = 0;
    if (player.wanted > 0 && player.evading && this.safehouseCooldownSeconds(player) === 0) {
      cleared = Math.min(SAFEHOUSE_CONFIG.wantedStarsCleared, player.wanted);
      player.wanted -= cleared;
      player.evadeTimer = player.wanted > 0 ? POLICE.evadeBaseSec : 0;
      player.safehouseCooldownUntil = this.now() + SAFEHOUSE_CONFIG.wantedCooldownSec;
      if (player.wanted === 0) player.evading = false;
    }

    const savedVehicle = this.saveSafehouseVehicle(player, poi, house);

    const cooldown = this.safehouseCooldownSeconds(player);
    const wantedText =
      cleared > 0
        ? ` · giảm ${cleared} sao truy nã`
        : player.wanted > 0 && cooldown > 0
          ? ` · chưa thể giảm sao (${cooldown}s)`
          : '';
    this.notify(
      player.id,
      `Nghỉ tại ${poi.name}: hồi đầy HP${savedVehicle ? ' · đã lưu xe' : ''}${wantedText}`,
      'ok',
    );
    this.sendSafehouseStates(player);
  }

  /** Stores the state of a personal vehicle parked by the safehouse garage. */
  private saveSafehouseVehicle(
    player: ServerPlayer,
    poi: PoiPoint,
    house: StoredSafehouse,
  ): boolean {
    const garage = poi.garagePos ?? poi;
    let best: ServerVehicle | null = null;
    let bestDist = SAFEHOUSE_CONFIG.garageRadius ** 2;
    for (const vehicle of this.vehicles.values()) {
      if (vehicle.wrecked || vehicle.npcTraffic || vehicle.armoredTruck) continue;
      if (vehicle.driverId !== null) continue;
      const d = dist2XZ(vehicle.car.x, vehicle.car.z, garage.x, garage.z);
      if (d > bestDist) continue;
      bestDist = d;
      best = vehicle;
    }
    if (!best) return false;

    const paletteLen = VEHICLES[best.type].colors.length;
    const color = (best.colorSeed ?? best.id) % paletteLen;
    this.profiles.saveSafehouseVehicle(poi.id, house.ownerToken, best.type, color);
    house.savedVehicleType = best.type;
    house.savedVehicleColor = color;
    return true;
  }

  /** Brings the garage car back to the door when the owner respawns at home. */
  private restoreGarageVehicle(player: ServerPlayer, poi: PoiPoint, house: StoredSafehouse): void {
    if (!house.savedVehicleType) return;
    const type = house.savedVehicleType as VehicleType;
    if (!VEHICLES[type]) return;
    const garage = poi.garagePos ?? poi;
    for (const vehicle of this.vehicles.values()) {
      if (vehicle.wrecked) continue;
      if (dist2XZ(vehicle.car.x, vehicle.car.z, garage.x, garage.z) <= SAFEHOUSE_CONFIG.garageRadius ** 2) {
        return;
      }
    }

    const id = this.allocateVehicleId();
    const maxHp = VEHICLES[type].maxHp;
    this.vehicles.set(id, {
      id,
      type,
      car: createCarState(garage.x, garage.z, poi.yaw, this.world.ground(garage.x, garage.z)),
      heli: null,
      driverId: null,
      passengers: [],
      hp: maxHp,
      maxHp,
      colorSeed: house.savedVehicleColor ?? 0,
      wrecked: false,
      wreckedAt: 0,
      explodeAt: 0,
      tuning: createVehicleTuning(type),
    });
  }

  private toggleSafehouseSpawn(player: ServerPlayer, poi: PoiPoint): void {
    const house = this.safehouses.get(poi.id);
    if (!house || !this.canUseSafehouse(player, house)) {
      this.notify(player.id, `${poi.name} chưa thuộc về bạn hoặc băng đảng của bạn.`, 'warn');
      return;
    }
    if (player.spawnSafehouse === poi.id) {
      player.spawnSafehouse = null;
      this.notify(player.id, 'Đã tắt hồi sinh tại nhà an toàn.', 'ok');
    } else {
      player.spawnSafehouse = poi.id;
      this.notify(player.id, `Điểm hồi sinh: ${poi.name}`, 'ok');
    }
    this.sendSafehouseStates(player);
  }

  private safehouseCooldownSeconds(player: ServerPlayer): number {
    const left = player.safehouseCooldownUntil - this.now();
    return left > 0 ? Math.ceil(left) : 0;
  }

  safehouseStatesFor(player: ServerPlayer): SafehouseState[] {
    const cooldown = this.safehouseCooldownSeconds(player);
    const states: SafehouseState[] = [];
    for (const poi of this.city.pois) {
      if (poi.kind !== 'safehouse') continue;
      const house = this.safehouses.get(poi.id);
      const owned = house?.ownerToken === player.token;
      const shared = !!house && !owned && this.canUseSafehouse(player, house);
      const savedVehicleType = house?.savedVehicleType;
      states.push({
        poi: poi.id,
        name: poi.name,
        price: poi.price ?? 0,
        owner: this.safehouseOwnerName(house),
        owned,
        shared,
        spawn: player.spawnSafehouse === poi.id,
        cooldown: owned || shared ? cooldown : 0,
        savedVehicle: savedVehicleType
          ? VEHICLES[savedVehicleType as VehicleType].index
          : -1,
      });
    }
    return states;
  }

  sendSafehouseStates(player: ServerPlayer): void {
    this.send(player, { t: 'safehouse_state', states: this.safehouseStatesFor(player) });
  }

  /** Broadcasts updated safehouse ownership to everyone who can see it. */
  private broadcastSafehouseStates(): void {
    for (const player of this.players.values()) this.sendSafehouseStates(player);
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
      lights: boolean;
      boost?: boolean;
      lift?: number;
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
    player.lights = msg.lights;
    player.handbrake = msg.handbrake;

    const wanted = WEAPON_BY_INDEX[msg.weapon];
    if (wanted && wanted !== player.loadout.current) switchWeapon(player.loadout, wanted);

    const car = player.vehicleId !== null ? this.vehicles.get(player.vehicleId) : undefined;
    if (car && car.driverId === player.id) {
      if (car.wrecked) return;
      if (car.heli) {
        this.flyHelicopter(car, msg, now);
        return;
      }
      // Boost needs a kit, a charged bottle, forward throttle and no handbrake.
      const canBoost =
        car.tuning.hasNitro && car.tuning.nitro > 0 && msg.throttle > 0 && !msg.handbrake;
      player.boosting = canBoost && msg.boost === true;
      const preSpeed = Math.abs(car.car.speed);
      const collided = stepVehicle(
        car.car,
        { throttle: msg.throttle, steer: msg.steer, handbrake: msg.handbrake, dt: msg.dt },
        car.type,
        this.world,
        { engineLevel: car.tuning.engineLevel, nitroActive: player.boosting },
      );
      if (collided && preSpeed > VEHICLE_DAMAGE.crashMinSpeed) {
        const dmg = (preSpeed - VEHICLE_DAMAGE.crashMinSpeed) * VEHICLE_DAMAGE.crashDamageFactor;
        this.damageVehicle(car, dmg, player, now);
      }
      player.move.x = car.car.x;
      player.move.z = car.car.z;
      player.move.y = car.car.y;
      player.move.yaw = car.car.yaw;
      player.move.pitch = msg.pitch;
      player.move.vx = 0;
      player.move.vz = 0;
      player.move.onGround = !car.car.airborne;
      return;
    }

    if (car) {
      // Passengers never drive: only camera aim and seat position are synced.
      player.move.pitch = msg.pitch;
      this.placeInSeat(player, car, player.seat);
      return;
    }

    const bagSlow = this.heists.speedMultiplier(player.id);
    const wasParachuting = player.move.parachuting;
    const result = stepPlayer(
      player.move,
      {
        forward: msg.forward * bagSlow,
        strafe: msg.strafe * bagSlow,
        jump: msg.jump,
        sprint: msg.sprint,
        dt: msg.dt,
        yaw: msg.yaw,
        pitch: msg.pitch,
      },
      this.world,
    );
    if (result.parachuteDeployed) {
      this.notify(player.id, 'Đã bung dù — dùng WASD để lượn.', 'ok');
    }
    if (wasParachuting && result.landed) {
      this.progression.bump(player, 'parachuteLandings', 1, this);
      this.progression.flushPlayer(player, this);
    }
    if (result.fallDamage > 0) {
      this.applyArmorAndHealth(player, result.fallDamage);
      this.events.push({ k: 'hit', id: -player.id, target: player.id, dmg: result.fallDamage });
      if (player.hp <= 0) this.killPlayer(-player.id, player, 0);
      else this.notify(player.id, `Rơi từ trên cao: -${result.fallDamage} máu`, 'bad');
    }
  }

  /** Steps one piloted airframe and keeps its occupants glued to their seats. */
  private flyHelicopter(
    heli: ServerVehicle,
    msg: {
      seq: number;
      dt: number;
      throttle: number;
      steer: number;
      lift?: number;
      pitch: number;
    },
    now: number,
  ): void {
    const state = heli.heli;
    if (!state) return;
    const preSpeed = Math.hypot(state.vx, state.vz);
    const result = stepHelicopter(
      state,
      {
        throttle: msg.throttle,
        steer: msg.steer,
        lift: msg.lift ?? 0,
        dt: msg.dt,
      },
      heli.type,
      this.world,
    );
    heli.car.x = state.x;
    heli.car.z = state.z;
    heli.car.yaw = state.yaw;
    heli.car.speed = Math.hypot(state.vx, state.vz);

    // Only a lateral impact wrecks a piloted airframe; touching down is always
    // survivable, so a full-rate descent is a firm landing rather than a crash.
    const lateralSpeed = Math.max(preSpeed, result.impactSpeed);
    if (result.collided && lateralSpeed > HELI_PHYSICS.crashSpeed) {
      const pilot = heli.driverId !== null ? this.players.get(heli.driverId) : undefined;
      this.explodeVehicle(heli, pilot ?? null, now);
      return;
    }

    for (const occupant of this.vehicleOccupants(heli)) {
      if (occupant.id === heli.driverId) {
        occupant.move.x = state.x;
        occupant.move.z = state.z;
        occupant.move.y = state.y;
        occupant.move.yaw = state.yaw;
        occupant.move.pitch = msg.pitch;
        occupant.move.onGround = result.grounded;
      } else {
        this.placeInSeat(occupant, heli, occupant.seat);
        occupant.move.pitch = msg.pitch;
      }
    }
  }

  /** Players riding a vehicle, driver first. */
  private vehicleOccupants(vehicle: ServerVehicle): ServerPlayer[] {
    const out: ServerPlayer[] = [];
    if (vehicle.driverId !== null && vehicle.driverId > 0) {
      const driver = this.players.get(vehicle.driverId);
      if (driver) out.push(driver);
    }
    for (const id of vehicle.passengers) {
      if (!id) continue;
      const rider = this.players.get(id);
      if (rider) out.push(rider);
    }
    return out;
  }

  handleShoot(player: ServerPlayer, yaw: number, pitch: number): void {
    if (player.dead) return;
    const inVehicle = player.vehicleId !== null;
    if (inVehicle && !DRIVEBY_WEAPONS.includes(player.loadout.current)) return;
    const now = this.now();
    const loadout = player.loadout;
    if (isReloading(loadout, now)) return;
    if (loadout.current === 'bat') {
      this.meleeAttack(player, yaw, now);
      return;
    }
    if (loadout.current === 'grenade') {
      this.throwGrenade(player, yaw, pitch, now);
      return;
    }
    if (!consumeShot(loadout, now)) {
      if (currentAmmo(loadout).mag <= 0) startReload(loadout, now);
      return;
    }
    const spec = currentSpec(loadout);
    let origin: { x: number; y: number; z: number };
    if (inVehicle) {
      // Shoot out of the window: driver leans left, passengers lean right.
      const side = player.seat === 0 ? -1 : 1;
      origin = {
        x: player.move.x + rightX(player.move.yaw) * 0.55 * side,
        y: player.move.y + 1.25,
        z: player.move.z + rightZ(player.move.yaw) * 0.55 * side,
      };
    } else {
      origin = {
        x: player.move.x,
        y: player.move.y + PLAYER.eyeHeight,
        z: player.move.z,
      };
    }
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
        y: v.heli ? v.heli.y : v.car.y,
        z: v.car.z,
        yaw: v.car.yaw,
        width: vSpec.width,
        height: vSpec.height,
        length: vSpec.length,
        alive: true,
      });
    }

    const hits = castPellets(
      origin,
      yaw,
      pitch,
      spec,
      targets,
      this.city.colliders,
      player.id,
      vehicleTargets,
      player.vehicleId ?? 0,
      Math.random,
      { terrain: this.terrain },
    );

    const vehicleDmg = new Map<number, number>();
    const playerDmg = new Map<number, number>();
    const copDmg = new Map<number, number>();
    const civDmg = new Map<number, number>();
    let anyHitEntity = false;

    for (const hit of hits) {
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
        anyHitEntity = true;
        vehicleDmg.set(hit.targetId, (vehicleDmg.get(hit.targetId) ?? 0) + spec.damage);
      } else if (hit.kind === 'player') {
        anyHitEntity = true;
        if (hit.targetId <= -CIVILIAN_ID_OFFSET) {
          const cid = -hit.targetId - CIVILIAN_ID_OFFSET;
          civDmg.set(cid, (civDmg.get(cid) ?? 0) + spec.damage);
        } else if (hit.targetId < 0) {
          const copId = -hit.targetId;
          copDmg.set(copId, (copDmg.get(copId) ?? 0) + spec.damage);
        } else {
          playerDmg.set(hit.targetId, (playerDmg.get(hit.targetId) ?? 0) + spec.damage);
        }
      }
    }

    for (const [vid, dmg] of vehicleDmg) {
      const targetVehicle = this.vehicles.get(vid);
      if (targetVehicle) this.damageVehicle(targetVehicle, dmg, player, now);
    }
    for (const [cid, dmg] of civDmg) {
      this.civilians.damageCivilian(cid, dmg, player, spec.index, now, this);
    }
    for (const [copId, dmg] of copDmg) {
      this.addWanted(player, 1, false);
      this.police.damageCop(copId, dmg, player, spec.index, now, this);
    }
    for (const [pid, dmg] of playerDmg) {
      const victim = this.players.get(pid);
      if (!victim) continue;
      if (this.isSameGang(player, victim)) continue;
      this.addWanted(player, 1, false);
      this.damage(player, victim, dmg, spec.index);
    }
    if (!anyHitEntity && nearOtherPlayer) {
      this.addWanted(player, 1, false);
    }
  }

  private meleeAttack(player: ServerPlayer, yaw: number, now: number): void {
    const loadout = player.loadout;
    const spec = WEAPONS.bat;
    if (now < loadout.nextFire) return;
    loadout.nextFire = now + spec.fireInterval;

    const origin = {
      x: player.move.x,
      y: player.move.y + PLAYER.eyeHeight,
      z: player.move.z,
    };
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const coneCos = Math.cos(0.7);
    const rangeSq = spec.range * spec.range;

    type MeleeKind = 'player' | 'cop' | 'civilian' | 'vehicle';
    interface MeleeHit {
      kind: MeleeKind;
      id: number;
      dist: number;
      x: number;
      y: number;
      z: number;
    }
    const hits: MeleeHit[] = [];

    const consider = (kind: MeleeKind, id: number, x: number, y: number, z: number): void => {
      const dx = x - player.move.x;
      const dz = z - player.move.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > rangeSq || d2 < 1e-6) return;
      const dist = Math.sqrt(d2);
      if ((dx * fx + dz * fz) / dist < coneCos) return;
      const targetY = y + 1.0;
      const dirY = (targetY - origin.y) / dist;
      const blocked =
        castShot(origin, { x: dx / dist, y: dirY, z: dz / dist }, dist, [], this.city.colliders, -1, [], 0, {
          terrain: this.terrain,
        }).kind !== 'none';
      if (blocked) return;
      hits.push({ kind, id, dist, x, y: targetY, z });
    };

    for (const other of this.players.values()) {
      if (other.id === player.id || other.dead) continue;
      consider('player', other.id, other.move.x, other.move.y, other.move.z);
    }
    for (const cop of this.police.cops.values()) {
      if (cop.dead || cop.vehicleId !== null) continue;
      consider('cop', cop.id, cop.move.x, cop.move.y, cop.move.z);
    }
    for (const civ of this.civilians.civilians.values()) {
      if (civ.dead) continue;
      consider('civilian', civ.id, civ.move.x, civ.move.y, civ.move.z);
    }
    for (const vehicle of this.vehicles.values()) {
      if (vehicle.wrecked) continue;
      consider('vehicle', vehicle.id, vehicle.car.x, 0, vehicle.car.z);
    }

    const best = hits.reduce<MeleeHit | null>(
      (closest, hit) => (!closest || hit.dist < closest.dist ? hit : closest),
      null,
    );
    const hitX = best ? best.x : origin.x + fx * spec.range;
    const hitY = best ? best.y : player.move.y + 1.0;
    const hitZ = best ? best.z : origin.z + fz * spec.range;

    this.events.push({
      k: 'shot',
      id: player.id,
      w: spec.index,
      ox: r2(origin.x),
      oy: r2(origin.y),
      oz: r2(origin.z),
      ex: r2(hitX),
      ey: r2(hitY),
      ez: r2(hitZ),
    });

    if (!best) return;
    if (best.kind === 'player') {
      const victim = this.players.get(best.id);
      if (victim) {
        this.addWanted(player, 1, false);
        this.damage(player, victim, spec.damage, spec.index);
      }
    } else if (best.kind === 'cop') {
      this.addWanted(player, 1, false);
      this.police.damageCop(best.id, spec.damage, player, spec.index, now, this);
    } else if (best.kind === 'civilian') {
      this.addWanted(player, 1, false);
      this.civilians.damageCivilian(best.id, spec.damage, player, spec.index, now, this);
    } else {
      const vehicle = this.vehicles.get(best.id);
      if (vehicle) this.damageVehicle(vehicle, spec.damage, player, now);
    }
  }

  private throwGrenade(player: ServerPlayer, yaw: number, pitch: number, now: number): void {
    if (!this.progression.hasUnlock(player.id, 'grenade')) {
      this.notify(player.id, `Cần đạt cấp ${UNLOCKS.grenade} để dùng lựu đạn.`, 'warn');
      return;
    }
    const loadout = player.loadout;
    const ammo = loadout.ammo.grenade;
    const spec = WEAPONS.grenade;
    if (now < player.nextGrenadeAt || ammo.mag <= 0) return;
    if (this.grenades.size >= GRENADE.maxInFlight) {
      this.notify(player.id, 'Quá nhiều lựu đạn đang bay!', 'warn');
      return;
    }

    ammo.mag -= 1;
    player.nextGrenadeAt = now + GRENADE.fireInterval;
    const origin = {
      x: player.move.x,
      y: player.move.y + PLAYER.eyeHeight,
      z: player.move.z,
    };
    const id = this.nextGrenadeId++;
    this.grenades.set(id, createGrenade(id, player.id, origin, yaw, pitch));

    const dir = shotDirection(yaw, pitch);
    this.events.push({
      k: 'shot',
      id: player.id,
      w: spec.index,
      ox: r2(origin.x),
      oy: r2(origin.y),
      oz: r2(origin.z),
      ex: r2(origin.x + dir.x * 2),
      ey: r2(origin.y + dir.y * 2),
      ez: r2(origin.z + dir.z * 2),
    });
  }

  private tickGrenades(dt: number): void {
    for (const [id, grenade] of this.grenades) {
      const result = stepGrenade(grenade, dt, this.world);
      if (!result.exploded) continue;
      this.grenades.delete(id);
      this.explodeGrenade(grenade);
    }
  }

  private explodeGrenade(grenade: GrenadeState): void {
    const now = this.now();
    const attacker = this.players.get(grenade.ownerId) ?? null;
    const weapon = WEAPONS.grenade.index;
    this.events.push({
      k: 'explode',
      id: grenade.id,
      x: r2(grenade.x),
      y: r2(grenade.y),
      z: r2(grenade.z),
    });
    this.civilians.alertExplosion(grenade.x, grenade.z, now);

    for (const victim of this.players.values()) {
      if (victim.dead) continue;
      const dx = victim.move.x - grenade.x;
      const dy = victim.move.y + PLAYER.height * 0.5 - grenade.y;
      const dz = victim.move.z - grenade.z;
      const dmg = grenadeExplosionDamage(Math.hypot(dx, dy, dz));
      if (dmg <= 0) continue;
      if (attacker && attacker.id !== victim.id) {
        const wasAlive = !victim.dead;
        this.damage(attacker, victim, dmg, weapon);
        if (wasAlive && victim.dead) this.progression.bump(attacker, 'grenadeKills', 1, this);
      } else {
        this.damageFromCop(-grenade.id, victim, dmg, weapon);
      }
    }

    if (!attacker) return;
    const radius = GRENADE.radius;
    const radiusSq = radius * radius;

    for (const cop of this.police.cops.values()) {
      if (cop.dead) continue;
      const dmg = grenadeExplosionDamage(
        Math.hypot(cop.move.x - grenade.x, cop.move.y + 1 - grenade.y, cop.move.z - grenade.z),
      );
      if (dmg <= 0) continue;
      this.addWanted(attacker, 1, false);
      this.police.damageCop(cop.id, dmg, attacker, weapon, now, this);
      if (cop.dead) this.progression.bump(attacker, 'grenadeKills', 1, this);
    }

    for (const civ of this.civilians.civilians.values()) {
      if (civ.dead) continue;
      const dmg = grenadeExplosionDamage(
        Math.hypot(civ.move.x - grenade.x, civ.move.y + 1 - grenade.y, civ.move.z - grenade.z),
      );
      if (dmg <= 0) continue;
      this.civilians.damageCivilian(civ.id, dmg, attacker, weapon, now, this);
      if (civ.dead) this.progression.bump(attacker, 'grenadeKills', 1, this);
    }

    for (const vehicle of this.vehicles.values()) {
      if (vehicle.wrecked) continue;
      if (dist2XZ(grenade.x, grenade.z, vehicle.car.x, vehicle.car.z) > radiusSq) continue;
      this.damageVehicle(vehicle, GRENADE.vehicleDamage, attacker, now);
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

  notify(playerId: number, text: string, tone: 'ok' | 'warn' | 'bad' = 'ok'): void {
    this.events.push({ k: 'notice', id: playerId, text, tone });
  }

  broadcastEventMsg(text: string, tone: 'ok' | 'warn' | 'bad' = 'ok'): void {
    this.events.push({ k: 'event_msg', text, tone });
  }

  awardMoney(player: ServerPlayer, amount: number): void {
    if (amount <= 0) return;
    player.money += Math.round(amount);
    this.profiles.save(this.profileOf(player));
  }

  /** Credits a refund to an offline player's stored profile. */
  creditOfflineProfile(token: string, name: string, amount: number): void {
    if (amount <= 0) return;
    const profile = this.profiles.load(token, name);
    this.profiles.save({ ...profile, money: profile.money + Math.round(amount) });
  }

  private applyArmorAndHealth(victim: ServerPlayer, amount: number): void {
    if (amount <= 0) return;
    let remaining = amount;
    if (victim.armor > 0) {
      const absorbed = Math.min(victim.armor, remaining * PLAYER.armorAbsorb);
      victim.armor = Math.max(0, victim.armor - absorbed);
      remaining = Math.max(0, remaining - absorbed);
    }
    if (remaining > 0) {
      victim.hp = Math.max(0, victim.hp - remaining);
    }
  }

  private damage(killer: ServerPlayer, victim: ServerPlayer, amount: number, weapon: number): void {
    if (victim.dead) return;
    if (this.isSameGang(killer, victim)) return;
    this.applyArmorAndHealth(victim, amount);
    this.events.push({ k: 'hit', id: killer.id, target: victim.id, dmg: Math.round(amount) });
    if (victim.hp > 0) return;

    const claimed = this.killPlayer(killer.id, victim, weapon);
    killer.kills += 1;
    killer.money += PLAYER.killReward;
    if (this.progression.consumeHourly(killer.id, 'playerKill')) {
      this.progression.award(killer, 'playerKill', undefined, this);
      this.progression.bump(killer, 'playerKills', 1, this);
      this.progression.flushPlayer(killer, this);
    }
    // A bounty kill is a paid contract, not a crime worth an extra star.
    if (!claimed) this.addWanted(killer, 1, true);
  }

  damageFromCop(copId: number, victim: ServerPlayer, amount: number, weapon: number): void {
    if (victim.dead) return;
    this.applyArmorAndHealth(victim, amount);
    this.events.push({ k: 'hit', id: copId, target: victim.id, dmg: Math.round(amount) });
    if (victim.hp > 0) return;

    this.killPlayer(copId, victim, weapon);
  }

  private killPlayer(killerId: number, victim: ServerPlayer, weapon: number): boolean {
    // Guards against a double kill (bullet + explosion in the same tick) paying twice.
    if (victim.dead) return false;
    victim.dead = true;
    victim.armor = 0;
    victim.respawnAt = this.now() + PLAYER.respawnDelay;
    victim.deaths += 1;
    victim.loadout.reloadEnd = 0;
    this.missions.onPlayerKilled(victim.id, killerId, this);
    this.heists.onPlayerKilled(victim.id, killerId, this.now(), this);
    const bountyClaimed = this.bounties.onPlayerKilled(killerId, victim, this);
    if (victim.wanted > 0) {
      victim.money = Math.max(0, victim.money - POLICE.hospitalFee);
      victim.wanted = 0;
      victim.evading = false;
      victim.evadeTimer = 0;
    }
    this.releaseVehicle(victim);
    this.events.push({ k: 'kill', id: killerId, target: victim.id, weapon });
    return bountyClaimed;
  }

  handleVehicle(player: ServerPlayer, action: 'enter' | 'exit'): void {
    if (action === 'enter') this.enterVehicle(player);
    else this.exitVehicle(player);
  }

  private enterVehicle(player: ServerPlayer): void {
    if (player.dead || player.vehicleId !== null) return;
    let best: ServerVehicle | null = null;
    let bestSeat = -1;
    let bestDist = Infinity;
    for (const vehicle of this.vehicles.values()) {
      if (vehicle.wrecked) continue;
      // An airframe has to be on its skids before anyone can climb in.
      if (vehicle.heli && vehicle.heli.y > 1.5) continue;
      let seat: number;
      if (vehicle.npcTraffic) {
        // NPC traffic may only be carjacked from the driver seat.
        seat = 0;
      } else if (vehicle.driverId !== null && vehicle.driverId < 0) {
        // Cop and scripted vehicles are not rideable by players.
        continue;
      } else {
        seat = this.freeSeat(vehicle);
        if (seat < 0) continue;
      }
      const d = dist2XZ(player.move.x, player.move.z, vehicle.car.x, vehicle.car.z);
      if (d < bestDist) {
        bestDist = d;
        best = vehicle;
        bestSeat = seat;
      }
    }
    if (!best || bestSeat < 0) return;
    const maxDist = PLAYER.enterVehicleDistance + 1.5;
    if (bestDist > maxDist * maxDist) return;
    // Level gate: an airframe needs a licensed pilot, cars never do.
    if (isHeliType(best.type) && bestSeat === 0 && !this.progression.hasUnlock(player.id, 'helicopter')) {
      this.notify(
        player.id,
        `Cần đạt cấp ${UNLOCKS.helicopter} để lái trực thăng.`,
        'warn',
      );
      return;
    }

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
      if (this.civilians.anyNear(best.car.x, best.car.z, 25) || this.police.anyCopSees(player, this)) {
        this.addWanted(player, 1, false);
      }
    }

    if (bestSeat === 0) {
      best.driverId = player.id;
      best.car.speed = 0;
    } else {
      best.passengers[bestSeat - 1] = player.id;
    }
    this.placeInSeat(player, best, bestSeat);
    this.events.push({ k: 'enter', id: player.id, v: best.id });
  }

  private exitVehicle(player: ServerPlayer): void {
    if (player.vehicleId === null) return;
    const vehicle = this.vehicles.get(player.vehicleId);
    player.vehicleId = null;
    if (!vehicle) {
      player.seat = -1;
      return;
    }
    this.clearSeat(player, vehicle);

    if (vehicle.heli && vehicle.heli.y > 1.5) {
      // Bailing out of a flying airframe: the jumper free-falls and may open a canopy.
      player.move.x = vehicle.car.x;
      player.move.z = vehicle.car.z;
      player.move.y = Math.max(vehicle.heli.y, 0);
      player.move.yaw = vehicle.car.yaw;
      player.move.vx = vehicle.heli.vx * 0.5;
      player.move.vz = vehicle.heli.vz * 0.5;
      player.move.vy = 0;
      player.move.onGround = false;
      player.move.parachuting = false;
      player.move.fallPeakY = player.move.y;
      this.events.push({ k: 'exit', id: player.id, v: vehicle.id });
      return;
    }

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
    player.move.y = vehicle.heli ? vehicle.heli.y : vehicle.car.y;
    player.move.vx = 0;
    player.move.vz = 0;
    player.move.vy = 0;
    player.move.parachuting = false;
    player.move.fallPeakY = player.move.y;
    this.events.push({ k: 'exit', id: player.id, v: vehicle.id });
  }

  handleChat(player: ServerPlayer, text: string): void {
    const now = this.now();
    if ((now - player.lastChatAt) * 1000 < CHAT_MIN_INTERVAL_MS) return;
    player.lastChatAt = now;
    const clean = sanitizeChat(text);
    if (!clean) return;
    if (clean === GANG.chatCommand || clean.startsWith(`${GANG.chatCommand} `)) {
      this.gangChat(player, clean);
      return;
    }
    if (clean === BOUNTY_CHAT_COMMAND || clean.startsWith(`${BOUNTY_CHAT_COMMAND} `)) {
      this.placeBounty(player, clean, now);
      return;
    }
    const message: ChatMessage = {
      t: 'chat',
      id: player.id,
      name: player.name,
      text: clean,
      ts: Date.now(),
    };
    for (const recipient of this.players.values()) {
      this.send(recipient, message);
    }
  }

  /** `/santlung <name> <amount>` — never echoed to the normal chat channel. */
  private placeBounty(player: ServerPlayer, text: string, now: number): void {
    const tokens = text.split(/\s+/).filter((token) => token.length > 0);
    if (tokens.length < 3) {
      this.notify(
        player.id,
        `Cú pháp: /santlung <tên> <tiền> ($${BOUNTY.minAmount}–$${BOUNTY.maxAmount}).`,
        'warn',
      );
      return;
    }
    // The amount is always the last token so names with spaces keep working.
    const rawAmount = tokens[tokens.length - 1];
    const targetName = tokens.slice(1, -1).join(' ');
    const amount = Number(rawAmount);
    if (!Number.isInteger(amount)) {
      this.notify(player.id, `Số tiền phải là số nguyên ($${BOUNTY.minAmount}–$${BOUNTY.maxAmount}).`, 'bad');
      return;
    }

    const result = this.bounties.tryPlace(player, targetName, amount, now, this);
    if (result.ok) return;

    const messages: Record<BountyError, string> = {
      'not-near-board': 'Bạn phải đứng tại Bảng Tin Săn Lùng để treo thưởng.',
      dead: 'Bạn đang gục, không thể treo thưởng.',
      'in-vehicle': 'Hãy xuống xe trước khi treo thưởng.',
      'bad-amount': `Số tiền phải trong khoảng $${BOUNTY.minAmount}–$${BOUNTY.maxAmount}.`,
      'unknown-target': 'Không tìm thấy người chơi đang online với tên đó.',
      'ambiguous-target': 'Có nhiều người khớp tên — hãy gõ tên đầy đủ hơn.',
      'self-target': 'Bạn không thể treo thưởng cho chính mình.',
      'not-enough-money': 'Bạn không đủ tiền để treo thưởng.',
      'already-placed': `Bạn đã có 1 hợp đồng đang treo (tối đa ${BOUNTY.maxPerPlacer}).`,
      cooldown: `Vui lòng chờ hết ${BOUNTY.placerCooldownSec}s giữa hai hợp đồng.`,
      'target-hunted': 'Người này đã có người treo thưởng rồi.',
      'too-many': 'Thành phố đã có quá nhiều hợp đồng, thử lại sau.',
    };
    this.notify(player.id, `[Săn lùng] ${messages[result.error]}`, 'bad');
  }

  handleReload(player: ServerPlayer): void {
    if (player.dead) return;
    startReload(player.loadout, this.now());
  }

  nearestPoi(x: number, z: number, kind?: PoiKind, extraRadius = 0): PoiPoint | null {
    return findNearestPoi(this.city.pois, x, z, kind, extraRadius);
  }

  hasActiveMission(playerId: number): boolean {
    return this.missions.hasActive(playerId);
  }

  cancelHeist(player: ServerPlayer): void {
    const now = this.now();
    if ((now - player.lastChatAt) * 1000 < CHAT_MIN_INTERVAL_MS) return;
    player.lastChatAt = now;
    this.heists.cancelPlayer(player, now, this);
  }

  handleInteract(player: ServerPlayer): void {
    if (player.dead) return;
    const now = this.now();

    if (player.vehicleId !== null) {
      const car = this.vehicles.get(player.vehicleId);
      if (car && !car.wrecked) {
        const sprayPoi = this.nearestPoi(car.car.x, car.car.z, 'spray', 0.5);
        if (sprayPoi) {
          this.tryPayNSpray(player, car, now);
        }
      }
      return;
    }

    if (this.heists.handleInteract(player, now, this)) return;
    if (this.bounties.handleInteract(player, now, this)) return;
    // A taxi stand opens the destination dialog on the client; the ride itself
    // is validated in `handleTaxi`, which owns the fare and the cooldown.
    if (this.nearestPoi(player.move.x, player.move.z, 'taxi', 0.5)) {
      this.send(player, this.taxi.stateFor(player, now, this));
      return;
    }

    const poi = this.nearestPoi(player.move.x, player.move.z, undefined, 0.5);
    if (!poi) return;
    if (poi.kind === 'robbery') {
      if (this.heists.isParticipant(player.id)) {
        this.notify(player.id, 'Bạn đang trong phi vụ cướp ngân hàng!', 'warn');
        return;
      }
      this.missions.startRobbery(player, poi, now, this);
    } else if (poi.kind === 'delivery') {
      if (this.heists.isParticipant(player.id)) {
        this.notify(player.id, 'Bạn đang trong phi vụ cướp ngân hàng!', 'warn');
        return;
      }
      this.missions.startDelivery(player, poi, now, this);
    } else if (poi.kind === 'safehouse') {
      const house = this.safehouses.get(poi.id);
      if (!house) this.notify(player.id, `${poi.name} đang rao bán với giá $${poi.price ?? 0}.`, 'warn');
      else this.tryRestAtSafehouse(player, poi);
    }
  }

  handleShop(player: ServerPlayer, item: ShopItem): void {
    if (player.dead || player.vehicleId !== null) return;
    const ammu = this.nearestPoi(player.move.x, player.move.z, 'ammu', 1.2);
    if (!ammu) {
      this.notify(player.id, 'Bạn cần đứng trong Ammu-Nation để mua hàng!', 'warn');
      return;
    }

    const price = SHOP_PRICES[item];
    if (player.money < price) {
      this.notify(player.id, `Không đủ tiền (cần $${price})!`, 'bad');
      return;
    }

    switch (item) {
      case 'armor': {
        if (player.armor >= PLAYER.maxArmor) {
          this.notify(player.id, 'Giáp đã đầy!', 'warn');
          return;
        }
        player.money -= price;
        player.armor = PLAYER.maxArmor;
        this.notify(player.id, `Đã mua Giáp chống đạn (-$${price})`, 'ok');
        break;
      }
      case 'heal': {
        if (player.hp >= PLAYER.maxHealth) {
          this.notify(player.id, 'Máu đã đầy!', 'warn');
          return;
        }
        player.money -= price;
        player.hp = PLAYER.maxHealth;
        this.notify(player.id, `Đã hồi đầy máu (-$${price})`, 'ok');
        break;
      }
      case 'smg':
      case 'shotgun':
      case 'carbine': {
        if (hasWeapon(player.loadout, item)) {
          this.notify(player.id, 'Bạn đã sở hữu khẩu súng này!', 'warn');
          return;
        }
        player.money -= price;
        unlockWeapon(player.loadout, item);
        switchWeapon(player.loadout, item);
        this.notify(player.id, `Đã mua ${WEAPONS[item].label} (-$${price})`, 'ok');
        break;
      }
      case 'grenade': {
        if (!this.progression.hasUnlock(player.id, 'grenade')) {
          this.notify(
            player.id,
            `Ammu-Nation chỉ bán lựu đạn từ cấp ${UNLOCKS.grenade}.`,
            'warn',
          );
          return;
        }
        const ammo = player.loadout.ammo.grenade;
        const owned = hasWeapon(player.loadout, 'grenade');
        if (owned && ammo.mag >= GRENADE.maxCarry) {
          this.notify(player.id, 'Bạn đã mang đủ lựu đạn!', 'warn');
          return;
        }
        player.money -= price;
        unlockWeapon(player.loadout, 'grenade');
        this.notify(player.id, `Đã mua Lựu đạn x${GRENADE.maxCarry} (-$${price})`, 'ok');
        break;
      }
      case 'ammo': {
        player.money -= price;
        refillAllAmmo(player.loadout);
        this.notify(player.id, `Đã nạp đầy đạn tất cả súng (-$${price})`, 'ok');
        break;
      }
    }
  }

  /**
   * `[E] Taxi` or a `{ t:'taxi', hub }` message. The client only names a hub;
   * the fare, the cooldown and the landing spot are all validated here.
   */
  handleTaxi(player: ServerPlayer, hub: number): void {
    const now = this.now();
    const result = this.taxi.ride(player, hub, now, this);
    if (result.ok) return;
    const messages: Record<TaxiError, string> = {
      'not-at-stand': 'Bạn phải đứng tại bến taxi để bắt xe.',
      dead: 'Bạn đang gục, không thể bắt taxi.',
      'bad-hub': 'Điểm đến không hợp lệ.',
      'same-hub': 'Bạn đã ở khu vực này rồi.',
      cooldown: `Tài xế đang nghỉ — thử lại sau ${this.taxi.cooldownLeft(player.id, now)}s.`,
      'not-enough-money': `Không đủ tiền (cần $${TAXI.fare}).`,
    };
    this.notify(player.id, `[Taxi] ${messages[result.error]}`, 'warn');
  }

  handleCasino(player: ServerPlayer, message: CasinoMessage): void {    const atCasino =
      this.nearestPoi(player.move.x, player.move.z, 'casino', CASINO.interactionRadius) !== null;
    this.casino.handle(
      player,
      message,
      { now: this.now(), atCasino },
      {
        notify: (playerId, text, tone) => this.notify(playerId, text, tone),
        broadcastEventMsg: (text, tone) => this.broadcastEventMsg(text, tone),
        savePlayer: () => this.savePlayer(player),
        events: this.events,
      },
    );
  }

  private tickVehicleNitro(vehicle: ServerVehicle, player: ServerPlayer, dt: number): void {
    if (!vehicle.tuning.hasNitro) {
      player.boosting = false;
      return;
    }
    // Each input re-arms the request, so a driver who stops sending input stops draining.
    vehicle.tuning.nitro = tickNitro(vehicle.tuning.nitro, {
      dt,
      boosting: player.boosting,
      handbrake: player.handbrake,
    });
    player.boosting = false;
  }

  handleTune(player: ServerPlayer, upgrade: TuningItem, neon?: number): void {
    if (!this.progression.hasUnlock(player.id, 'customs')) {
      this.notify(player.id, `LS Customs chỉ phục vụ từ cấp ${UNLOCKS.customs}.`, 'warn');
      return;
    }
    if (player.dead || player.vehicleId === null) {
      this.notify(player.id, 'Bạn cần ngồi trong xe tại LS Customs để độ xe!', 'warn');
      return;
    }
    const car = this.vehicles.get(player.vehicleId);
    if (!car || car.wrecked) return;
    if (!this.nearestPoi(car.car.x, car.car.z, 'customs', 0.5)) {
      this.notify(player.id, 'Hãy lái xe vào LS Customs để nâng cấp!', 'warn');
      return;
    }

    const price = TUNING_COSTS[upgrade];
    if (player.money < price) {
      this.notify(player.id, `Không đủ tiền (cần $${price})!`, 'bad');
      return;
    }

    const tuning = car.tuning;
    switch (upgrade) {
      case 'engine1':
      case 'engine2':
      case 'engine3': {
        const level = upgrade === 'engine1' ? 1 : upgrade === 'engine2' ? 2 : 3;
        if (tuning.engineLevel >= level) {
          this.notify(player.id, 'Xe đã có cấp động cơ này hoặc cao hơn!', 'warn');
          return;
        }
        player.money -= price;
        tuning.engineLevel = level;
        this.notify(player.id, `Động cơ Lv${level}: +${level * 10}% tốc độ & gia tốc (-$${price})`, 'ok');
        break;
      }
      case 'nitro': {
        if (tuning.hasNitro) {
          this.notify(player.id, 'Xe đã có bình Nitro!', 'warn');
          return;
        }
        player.money -= price;
        tuning.hasNitro = true;
        tuning.nitro = Math.max(tuning.nitro, NITRO.installCharge);
        this.notify(player.id, `Đã lắp Bình Nitro — giữ Shift khi đạp ga (-$${price})`, 'ok');
        break;
      }
      case 'neon': {
        const color = Math.min(Math.max(Math.round(neon ?? 1), 1), NEON_COLORS.length);
        if (tuning.neonColor === color) {
          this.notify(player.id, 'Đèn gầm đã dùng màu này!', 'warn');
          return;
        }
        player.money -= price;
        tuning.neonColor = color;
        this.notify(player.id, `Đã lắp đèn gầm Neon màu ${color} (-$${price})`, 'ok');
        break;
      }
      case 'armor': {
        if (tuning.hasArmor) {
          this.notify(player.id, 'Xe đã được gia cố khung!', 'warn');
          return;
        }
        player.money -= price;
        tuning.hasArmor = true;
        const ratio = car.maxHp > 0 ? car.hp / car.maxHp : 1;
        car.maxHp = Math.round(VEHICLES[car.type].maxHp * TUNING_ARMOR_HP_MULTIPLIER);
        car.hp = Math.min(car.maxHp, Math.max(1, Math.round(car.maxHp * ratio)));
        this.notify(player.id, `Gia cố khung xe: +50% độ bền (-$${price})`, 'ok');
        break;
      }
    }
    this.progression.award(player, 'tunePurchase', RP_REWARDS.tunePurchase, this);
    this.progression.bump(player, 'carsTuned', 1, this);
    this.progression.flushPlayer(player, this);
  }

  private tryPayNSpray(player: ServerPlayer, vehicle: ServerVehicle, now: number): boolean {
    if (this.heists.isParticipant(player.id)) {
      this.notify(player.id, "Không thể dùng Pay 'n' Spray khi đang cướp ngân hàng!", 'warn');
      return false;
    }
    if (now < player.sprayCooldownUntil) {
      const wait = Math.ceil(player.sprayCooldownUntil - now);
      this.notify(player.id, `Gara đang bận, thử lại sau ${wait}s`, 'warn');
      player.sprayCooldownUntil = Math.max(player.sprayCooldownUntil, now);
      return false;
    }
    if (player.money < PAY_N_SPRAY.cost) {
      this.notify(player.id, `Không đủ $${PAY_N_SPRAY.cost} để sửa xe & xóa truy nã!`, 'bad');
      player.sprayCooldownUntil = now + 3;
      return false;
    }

    player.money -= PAY_N_SPRAY.cost;
    player.wanted = 0;
    player.evading = false;
    player.evadeTimer = 0;
    player.sprayCooldownUntil = now + PAY_N_SPRAY.cooldownSec;

    vehicle.hp = vehicle.maxHp;
    vehicle.explodeAt = 0;
    const paletteLen = VEHICLES[vehicle.type].colors.length;
    const prevColor = (vehicle.colorSeed ?? vehicle.id) % paletteLen;
    if (paletteLen > 1) {
      vehicle.colorSeed = prevColor + 1 + Math.floor(Math.random() * (paletteLen - 1));
    }

    this.notify(player.id, `Pay 'n' Spray: Đã sửa xe, đổi sơn & xóa truy nã (-$${PAY_N_SPRAY.cost})`, 'ok');
    return true;
  }

  tick(): void {
    this.tickCount += 1;
    const now = this.now();
    const dt = Math.min(0.25, Math.max(1 / TICK_RATE, now - this.lastTickAt));
    this.lastTickAt = now;

    this.worldTime = advanceWorldTime(this.worldTime, dt);
    if (now >= this.weatherUntil) {
      this.weather = pickWeather(this.weather, this.random);
      this.weatherUntil = now + weatherDuration(this.random);
    }

    for (const player of this.players.values()) {
      if (player.dead) {
        if (now >= player.respawnAt) this.respawn(player);
        continue;
      }
      if (player.move.y < TERRAIN_M.voidFloor + 5) {
        // No recovery in mid-air: the void claims the body, then the usual death
        // flow respawns the player on solid ground.
        this.killPlayer(-player.id, player, 0);
        continue;
      }
      if (!player.voidWarned && player.move.y < TERRAIN_M.voidFloor + 40) {
        player.voidWarned = true;
        this.notify(player.id, 'Cảnh báo: bạn đang rơi vào vũ trụ!', 'bad');
      }
      tickWeapon(player.loadout, now);
      if (player.vehicleId !== null) {
        const car = this.vehicles.get(player.vehicleId);
        if (!car) {
          player.vehicleId = null;
          player.seat = -1;
          player.sprayStopTime = 0;
          player.boosting = false;
        } else if (player.seat > 0) {
          this.placeInSeat(player, car, player.seat);
        } else if (
          !car.wrecked &&
          Math.abs(car.car.speed) < PAY_N_SPRAY.stopSpeed &&
          now >= player.sprayCooldownUntil &&
          this.nearestPoi(car.car.x, car.car.z, 'spray')
        ) {
          player.sprayStopTime += dt;
          if (player.sprayStopTime >= PAY_N_SPRAY.autoTriggerSec) {
            player.sprayStopTime = 0;
            this.tryPayNSpray(player, car, now);
          }
        } else {
          player.sprayStopTime = 0;
        }
        if (car && !car.wrecked) this.tickVehicleNitro(car, player, dt);
      } else {
        player.sprayStopTime = 0;
        player.boosting = false;
        if (player.move.parachuting && player.move.onGround) {
          player.move.parachuting = false;
        }
      }
      if (player.wanted > 0) {
        if (this.police.anyCopSees(player, this)) {
          player.evading = false;
          player.evadeTimer = POLICE.evadeBaseSec + player.wanted * POLICE.evadePerStarSec;
        } else {
          player.evading = true;
          player.evadeTimer -= dt;
          if (player.evadeTimer <= 0) {
            const stars = player.wanted;
            player.money += POLICE.evadeRewardPerStar * stars;
            player.wanted = 0;
            player.evading = false;
            player.evadeTimer = 0;
            this.progression.award(player, 'evadeWanted', RP_REWARDS.evadeWanted * stars, this);
            this.progression.bump(player, 'wantedEvaded', stars, this);
            this.progression.flushPlayer(player, this);
          }
        }
      }
      this.tickDistance(player, dt);
    }

    this.progression.tick(now, this);
    this.police.tick(dt, now, this);
    this.civilians.tick(dt, now, this);
    this.traffic.tick(dt, now, this);
    this.missions.tick(dt, now, this);
    this.freemodeEvents.tick(dt, now, this);
    this.heists.tick(dt, now, this);
    this.bounties.tick(now, this);
    this.taxi.tick(now, this);
    this.casino.tick(now);
    this.tickGrenades(dt);
    this.tickVehicles(dt, now);
    for (const player of this.players.values()) this.progression.flushPlayer(player, this);
    if (this.ramCooldowns.size > 64) {
      for (const [key, until] of this.ramCooldowns) {
        if (until <= now) this.ramCooldowns.delete(key);
      }
    }
  }

  /** Accrues driving/flying distance RP only above the anti-farm speed floor. */
  private tickDistance(player: ServerPlayer, dt: number): void {
    const car = player.vehicleId !== null ? this.vehicles.get(player.vehicleId) : undefined;
    if (!car || car.wrecked || player.seat !== 0) return;
    if (car.heli) {
      const speed = Math.hypot(car.heli.vx, car.heli.vz);
      if (speed > RP_DISTANCE.minSpeed) {
        this.progression.addDistance(player, 'heli', speed * dt, this);
      }
      return;
    }
    const speed = Math.abs(car.car.speed);
    if (speed > RP_DISTANCE.minSpeed) {
      this.progression.addDistance(player, 'drive', speed * dt, this);
    }
  }

  /** Null when the player may start a bank heist, otherwise the required level. */
  heistLevelBlock(playerId: number): number | null {
    return this.progression.hasUnlock(playerId, 'bankHeist') ? null : UNLOCKS.bankHeist;
  }

  private tickVehicles(dt: number, now: number): void {
    const toRespawn: NonNullable<ServerVehicle['spawnSpot']>[] = [];
    const helisToRespawn: NonNullable<ServerVehicle['helipadSpot']>[] = [];
    for (const [id, vehicle] of this.vehicles) {
      if (vehicle.wrecked) {
        if (now >= vehicle.wreckedAt + VEHICLE_DAMAGE.wreckDespawnSec) {
          this.vehicles.delete(id);
          if (vehicle.spawnSpot) toRespawn.push(vehicle.spawnSpot);
          if (vehicle.helipadSpot) helisToRespawn.push(vehicle.helipadSpot);
        }
        continue;
      }

      if (vehicle.explodeAt > 0 && now >= vehicle.explodeAt) {
        this.explodeVehicle(vehicle, null, now);
        continue;
      }

      if (vehicle.heli) {
        this.tickAbandonedHeli(vehicle, dt, now);
        if (vehicle.wrecked) continue;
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
          car: createCarState(spot.x, spot.z, spot.yaw, this.world.ground(spot.x, spot.z)),
          heli: null,
          driverId: null,
          passengers: [],
          hp: maxHp,
          maxHp,
          wrecked: false,
          wreckedAt: 0,
          explodeAt: 0,
          tuning: createVehicleTuning(spot.type),
          spawnSpot: spot,
        });
      }
    }

    for (const spot of helisToRespawn) {
      let blocked = false;
      for (const p of this.players.values()) {
        if (dist2XZ(p.move.x, p.move.z, spot.x, spot.z) < 36) {
          blocked = true;
          break;
        }
      }
      if (!blocked) {
        for (const v of this.vehicles.values()) {
          if (v.heli && dist2XZ(v.car.x, v.car.z, spot.x, spot.z) < 36) {
            blocked = true;
            break;
          }
        }
      }
      if (blocked) continue;
      const id = this.allocateVehicleId();
      const maxHp = VEHICLES[spot.type].maxHp;
      this.vehicles.set(id, {
        id,
        type: spot.type,
        car: createCarState(spot.x, spot.z, spot.yaw),
        heli: createHeliState(spot.x, spot.z, spot.yaw),
        driverId: null,
        passengers: [],
        hp: maxHp,
        maxHp,
        wrecked: false,
        wreckedAt: 0,
        explodeAt: 0,
        tuning: createVehicleTuning(spot.type),
        helipadSpot: spot,
      });
    }
  }

  /** An empty airframe sinks, hits the ground and detonates on a hard impact. */
  private tickAbandonedHeli(vehicle: ServerVehicle, dt: number, now: number): void {
    const state = vehicle.heli;
    if (!state) return;
    if (vehicle.driverId !== null) return;
    if (state.y <= this.world.ground(state.x, state.z)) return;

    // Sink slowly at first so a near-ground airframe just settles, then fall.
    for (let i = 0; i < 4; i++) {
      const result = stepHelicopter(
        state,
        { throttle: 0, steer: 0, lift: -1, dt: dt / 4 },
        vehicle.type,
        this.world,
      );
      vehicle.car.x = state.x;
      vehicle.car.z = state.z;
      vehicle.car.yaw = state.yaw;
      vehicle.car.speed = Math.hypot(state.vx, state.vz);
      if (
        result.groundImpact > HELI_PHYSICS.crashSpeed ||
        result.impactSpeed > HELI_PHYSICS.crashSpeed
      ) {
        this.explodeVehicle(vehicle, null, now);
        return;
      }
      if (state.y <= this.world.ground(state.x, state.z)) break;
    }
  }

  private checkVehicleRamming(vehicle: ServerVehicle, absSpeed: number, now: number): void {
    // A helicopter flying overhead does not run anyone over.
    if (vehicle.heli && vehicle.heli.y > 1) return;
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
        if (this.isSameGang(driver, p)) continue;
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
    this.freemodeEvents.onVehicleDamaged(vehicle.id, attacker, amount);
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
    const ey = vehicle.heli ? vehicle.heli.y : vehicle.car.y;
    if (vehicle.heli) {
      vehicle.heli.y = 0;
      vehicle.heli.vx = 0;
      vehicle.heli.vz = 0;
      vehicle.heli.vy = 0;
    }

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

    for (const passengerId of vehicle.passengers) {
      if (!passengerId) continue;
      const passenger = this.players.get(passengerId);
      if (passenger) {
        passenger.vehicleId = null;
        passenger.seat = -1;
      }
    }
    vehicle.passengers.length = 0;

    this.events.push({ k: 'explode', id: vehicle.id, x: r2(ex), y: r2(ey + 0.5), z: r2(ez) });
    this.civilians.alertExplosion(ex, ez, now);
    this.freemodeEvents.onVehicleExploded(vehicle.id, attacker, this);

    const radius = VEHICLE_DAMAGE.explosionRadius;
    const radiusSq = radius * radius;

    for (const p of this.players.values()) {
      if (p.dead) continue;
      const d2 = dist2XZ(ex, ez, p.move.x, p.move.z);
      if (d2 > radiusSq) continue;
      const dmg = VEHICLE_DAMAGE.explosionMaxDmg * (1 - Math.sqrt(d2) / radius);
      if (dmg <= 0) continue;
      if (attacker && attacker.id !== p.id) {
        if (this.isSameGang(attacker, p)) continue;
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
    const spawn = this.respawnPointFor(player);
    player.hp = PLAYER.maxHealth;
    player.armor = 0;
    player.dead = false;
    player.respawnAt = 0;
    player.loadout = createLoadout(player.loadout.unlocked);
    player.nextGrenadeAt = 0;
    player.voidWarned = false;
    player.move = createPlayerState(spawn.x, spawn.z, spawn.yaw, spawn.y);
    player.seat = -1;
    player.budget = 1;
    player.budgetAt = this.now();
    this.events.push({ k: 'respawn', id: player.id, x: spawn.x, y: spawn.y, z: spawn.z });
  }

  /** Owned safehouse door when one is selected, otherwise the next public spawn. */
  private respawnPointFor(player: ServerPlayer): { x: number; z: number; y: number; yaw: number } {
    if (player.spawnSafehouse !== null) {
      const poi = this.safehousePoi(player.spawnSafehouse);
      const house = this.safehouses.get(player.spawnSafehouse);
      if (poi && house && this.canUseSafehouse(player, house) && poi.spawnPos) {
        this.restoreGarageVehicle(player, poi, house);
        return {
          x: poi.spawnPos.x,
          z: poi.spawnPos.z,
          y: this.world.ground(poi.spawnPos.x, poi.spawnPos.z),
          yaw: poi.yaw,
        };
      }
      player.spawnSafehouse = null;
    }
    // A hunted player respawns at the hub farthest from their killer's contract
    // instead of dropping straight back into the ambush (§4.3).
    if (this.bounties.hasBounty(player.id)) {
      const far = this.farthestTaxiStand(player.move.x, player.move.z);
      if (far) return { x: far.x, z: far.z, y: far.y, yaw: player.move.yaw };
    }
    const spawn = this.nextSpawn();
    return { x: spawn.x, z: spawn.z, y: spawn.y, yaw: player.move.yaw };
  }

  /** The taxi stand of the hub farthest from `(x, z)`, used as a safe respawn. */
  private farthestTaxiStand(x: number, z: number): PoiPoint | null {
    let best: PoiPoint | null = null;
    let bestDist = -1;
    for (const poi of this.city.pois) {
      if (poi.kind !== 'taxi') continue;
      const d = dist2XZ(x, z, poi.x, poi.z);
      if (d > bestDist) {
        bestDist = d;
        best = poi;
      }
    }
    return best;
  }

  welcomeFor(player: ServerPlayer): WelcomeMessage {
    const roster: RosterEntry[] = [];
    for (const other of this.players.values()) {
      const entry: RosterEntry = {
        id: other.id,
        name: other.name,
        skin: other.skin,
        hp: other.hp,
        level: this.progression.levelOf(other.id),
      };
      if (other.gangTag) {
        entry.tag = other.gangTag;
        entry.color = other.gangColor ?? GANG_COLORS[0];
      }
      roster.push(entry);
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
        terrainVersion: this.terrain.version,
        terrainRes: this.terrain.res,
      },
      profile: { name: player.name, money: player.money, skin: player.skin, chips: player.chips },
      spawn: {
        x: r2(player.move.x),
        y: r2(player.move.y),
        z: r2(player.move.z),
        yaw: player.move.yaw,
      },
      worldTime: r4(this.worldTime),
      weather: this.weather,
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
        this.progression.levelOf(other.id),
      ]);
    }

    const vrows: VehicleRow[] = [];
    const vehicles = this.vehicleHash.query(px, pz, INTEREST_RADIUS, this.nearbyVehicles);
    const vehicleCandidates = this.vehicleRowCandidates;
    vehicleCandidates.length = 0;
    for (const vehicle of vehicles) {
      const d = dist2XZ(px, pz, vehicle.car.x, vehicle.car.z);
      if (d > INTEREST_RADIUS_SQ) continue;
      vehicleCandidates.push({ vehicle, d });
    }
    if (vehicleCandidates.length > MAX_VEHICLE_ROWS) {
      // Occupied metal always reaches the client: every car with a driver or a
      // passenger is kept before the row cap trims the nearest parked ones, so
      // another player's car never goes invisible because a lot of parked cars
      // happened to be closer.
      vehicleCandidates.sort((a, b) => {
        const aOccupied = this.vehicleOccupants(a.vehicle).length > 0 ? 0 : 1;
        const bOccupied = this.vehicleOccupants(b.vehicle).length > 0 ? 0 : 1;
        return aOccupied - bOccupied || a.d - b.d;
      });
      vehicleCandidates.length = MAX_VEHICLE_ROWS;
    }
    // The car the player is sitting in must always be present, even when a wall
    // of parked metal is nearer than it is.
    if (player.vehicleId !== null && !vehicleCandidates.some((c) => c.vehicle.id === player.vehicleId)) {
      const own = this.vehicles.get(player.vehicleId);
      if (own) vehicleCandidates.push({ vehicle: own, d: 0 });
    }
    for (const { vehicle } of vehicleCandidates) {
      const hpPct = vehicle.wrecked ? 0 : Math.max(1, Math.round((vehicle.hp / vehicle.maxHp) * 100));
      vrows.push([
        vehicle.id,
        VEHICLES[vehicle.type].index,
        r2(vehicle.car.x),
        r2(vehicle.heli ? vehicle.heli.y : vehicle.car.y),
        r2(vehicle.car.z),
        r2(vehicle.car.yaw),
        r2(vehicle.car.speed),
        vehicle.driverId ?? 0,
        hpPct,
        vehicle.colorSeed ?? vehicle.id,
        this.vehicleLights(vehicle),
        tuningFlags(vehicle.tuning.engineLevel, vehicle.tuning.hasNitro, vehicle.tuning.hasArmor),
        vehicle.tuning.neonColor,
        r2(vehicle.heli ? vehicle.heli.pitch : vehicle.car.pitch),
        r2(vehicle.heli ? vehicle.heli.roll : vehicle.car.roll),
      ]);
    }

    const ammo = currentAmmo(player.loadout);
    const spec = currentSpec(player.loadout);
    const mission = this.missions.snapshotFor(player.id);
    const drivenCar = player.vehicleId !== null ? this.vehicles.get(player.vehicleId) : undefined;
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
      armor: Math.round(player.armor),
      money: Math.round(player.money),
      chips: player.chips,
      weapon: spec.index,
      weaponsMask: player.loadout.unlocked,
      mag: ammo.mag,
      reserve: ammo.reserve,
      reloadIn: r2(reloadRemaining(player.loadout, now)),
      dead: player.dead,
      respawnIn: player.dead ? Math.max(0, r2(player.respawnAt - now)) : 0,
      inVehicle: player.vehicleId ?? 0,
      seat: player.seat,
      kills: player.kills,
      deaths: player.deaths,
      wanted: player.wanted,
      evading: player.evading,
      nitro: drivenCar ? r2(drivenCar.tuning.nitro) : 0,
      tuning: drivenCar
        ? tuningFlags(
            drivenCar.tuning.engineLevel,
            drivenCar.tuning.hasNitro,
            drivenCar.tuning.hasArmor,
          )
        : 0,
      // Height above the road, for the airframe only. A player walking or driving
      // on a 25 m hill is not "at altitude": the HUD, camera flight mode and the
      // wind layer all key off this, so terrain height must not leak into it. The
      // airframe is measured from the ground under it for the same reason — a
      // helicopter parked on a ridge is not flying.
      altitude: drivenCar?.heli
        ? r2(drivenCar.heli.y - this.world.ground(drivenCar.car.x, drivenCar.car.z))
        : 0,
      onGround: player.move.onGround,
      groundY: r2(this.world.ground(player.move.x, player.move.z)),      parachuting: player.move.parachuting,
      rp: this.progression.rpOf(player.id),
      level: this.progression.levelOf(player.id),
      taxiCooldown: this.taxi.cooldownLeft(player.id, now),
    };
    if (mission) self.mission = mission;
    const heist = this.heists.snapshotFor(player.id, this);
    if (heist) self.heist = heist;
    if (player.gangTag) self.gang = { tag: player.gangTag, color: player.gangColor ?? 0 };

    const police: PoliceRow[] = this.police.rowsFor(px, pz);
    const civilians: CivilianRow[] = this.civilians.rowsFor(px, pz);
    const grenades: GrenadeRow[] = [];
    for (const grenade of this.grenades.values()) {
      if (dist2XZ(px, pz, grenade.x, grenade.z) > INTEREST_RADIUS_SQ) continue;
      grenades.push([
        grenade.id,
        r2(grenade.x),
        r2(grenade.y),
        r2(grenade.z),
        r2(grenade.fuseRemaining),
      ]);
    }
    const event = this.freemodeEvents.snapshotFor(player.id, this);
    const gangMates = this.gangMateRows(player);
    const snap: SnapshotMessage = {
      t: 'snap',
      tick: this.tickCount,
      self,
      p: rows,
      v: vrows,
      ev: this.events,
      wt: r4(this.worldTime),
      wx: this.weather,
    };
    if (police.length > 0) snap.police = police;
    if (civilians.length > 0) snap.civilians = civilians;
    if (grenades.length > 0) snap.g = grenades;
    if (event) snap.event = event;
    if (gangMates.length > 0) snap.gm = gangMates;
    const bounties = this.bounties.snapshot(now, this, player.token);
    if (bounties.length > 0) snap.bounties = bounties;
    return snap;
  }

  /** Gang mates always reach the client, even outside the interest radius. */
  private gangMateRows(player: ServerPlayer): GangMateRow[] {
    if (player.gangId === null) return [];
    const rows: GangMateRow[] = [];
    for (const other of this.players.values()) {
      if (other.id === player.id || other.gangId !== player.gangId) continue;
      rows.push([
        other.id,
        r2(other.move.x),
        r2(other.move.z),
        other.dead ? 1 : 0,
      ]);
    }
    return rows;
  }

  private vehicleLights(vehicle: ServerVehicle): number {
    if (vehicle.driverId === null) return 0;
    if (vehicle.driverId > 0) {
      return this.players.get(vehicle.driverId)?.lights ? 1 : 0;
    }
    return nightFactor(this.worldTime) > 0.5 ? 1 : 0;
  }

  private flagsFor(player: ServerPlayer, now: number): number {
    let flags = 0;
    if (player.dead) flags |= PLAYER_FLAG.dead;
    else {
      if (player.vehicleId !== null) flags |= PLAYER_FLAG.inVehicle;
      else if (Math.hypot(player.move.vx, player.move.vz) > 0.8) flags |= PLAYER_FLAG.moving;
      if (!player.move.onGround) flags |= PLAYER_FLAG.airborne;
      if (player.sprinting) flags |= PLAYER_FLAG.sprinting;
      if (player.move.parachuting) flags |= PLAYER_FLAG.parachuting;
      if (isReloading(player.loadout, now)) flags |= PLAYER_FLAG.reloading;
    }
    return flags;
  }

  private releaseVehicle(player: ServerPlayer): void {
    if (player.vehicleId === null) {
      player.seat = -1;
      return;
    }
    const vehicle = this.vehicles.get(player.vehicleId);
    if (vehicle) this.clearSeat(player, vehicle);
    player.vehicleId = null;
    player.seat = -1;
  }

  /** Bridge for the taxi: the passenger always leaves the car behind. */
  forceExitVehicle(player: ServerPlayer): void {
    if (player.vehicleId === null) return;
    this.releaseVehicle(player);
    player.sprayStopTime = 0;
    player.boosting = false;
    player.handbrake = false;
  }

  /** Reposition a player onto a known-safe landing spot (taxi, mission respawn). */
  teleportPlayer(player: ServerPlayer, x: number, z: number, y: number): void {
    this.forceExitVehicle(player);
    player.move = createPlayerState(x, z, player.move.yaw, y);
    player.budget = 1;
    player.budgetAt = this.now();
    this.events.push({ k: 'respawn', id: player.id, x, y, z });
  }

  private nextSpawn(): SpawnPoint {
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

  send(player: ServerPlayer, message: ServerMessage): void {
    try {
      player.conn.send(JSON.stringify(message));
    } catch {
      /* connection is going away */
    }
  }

  /** Bridge for the mission/event/heist managers: grants RP and its metric. */
  awardRp(
    playerId: number,
    reason: RpReason,
    metric?:
      | 'robberies'
      | 'deliveries'
      | 'heists'
      | 'eventsWon'
      | 'copKills'
      | 'civilianKills'
      | 'playerKills',
    amount?: number,
  ): void {
    const player = this.players.get(playerId);
    if (!player) return;
    if (reason === 'bankHeist' && !this.progression.hasUnlock(player.id, 'bankHeist')) return;
    if (reason === 'copKill' && !this.progression.consumeHourly(player.id, 'copKill')) return;
    if (reason === 'civilianKill' && !this.progression.consumeHourly(player.id, 'civilianKill')) {
      return;
    }
    this.progression.award(player, reason, amount, this);
    if (metric) this.progression.bump(player, metric, 1, this);
    this.progression.flushPlayer(player, this);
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
      armor: player.armor,
      unlockedWeapons: player.loadout.unlocked,
      chips: player.chips,
      rp: player.rp,
      level: player.level,
    };
  }
}
