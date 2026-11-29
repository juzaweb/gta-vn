import {
  CASINO,
  CHAT_MAX_LENGTH,
  GANG_TAG_MAX,
  GANG_TAG_MIN,
  NEON_COLORS,
  TUNING_COSTS,
  WEAPON_ORDER,
} from './config';
import type { TuningItem, WeatherKind } from './config';
import { CLUSTER_HUBS } from './city/types';

export interface InputMessage {
  t: 'input';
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
  /** Headlights requested by the driver (the client also auto-enables them at night). */
  lights: boolean;
  /** Nitro requested by the driver while sitting in a car with a kit installed. */
  boost?: boolean;
  /** `-1..1` collective for a helicopter: positive climbs, negative sinks. */
  lift?: number;
}

export interface JoinMessage {
  t: 'join';
  token: string;
  name: string;
}

export interface ShootMessage {
  t: 'shoot';
  seq: number;
  yaw: number;
  pitch: number;
}

export interface VehicleMessage {
  t: 'vehicle';
  action: 'enter' | 'exit';
}

export interface ChatInputMessage {
  t: 'chat';
  text: string;
}

export interface ReloadMessage {
  t: 'reload';
}

export interface PingMessage {
  t: 'ping';
  ts: number;
}

export interface InteractMessage {
  t: 'interact';
}

export type ShopItem =
  | 'smg'
  | 'shotgun'
  | 'carbine'
  | 'grenade'
  | 'armor'
  | 'ammo'
  | 'heal';

export interface ShopMessage {
  t: 'shop';
  item: ShopItem;
}

export interface TuneMessage {
  t: 'tune';
  upgrade: TuningItem;
  /** Neon palette index `1..6`, only meaningful for the `neon` upgrade. */
  neon?: number;
}

export type GangAction = 'create' | 'join' | 'leave' | 'kick';

export interface GangMessage {
  t: 'gang';
  action: GangAction;
  /** `[A-Z0-9]{2,4}`, required by `create` / `join` / `kick`. */
  tag?: string;
  /** Optional display name for `create`; defaults to the tag. */
  name?: string;
  /** Emblem color picked from `GANG_COLORS` on `create`. */
  color?: number;
  /** Target player id for `kick`. */
  target?: number;
}

export type SafehouseAction = 'buy' | 'rest' | 'spawn_toggle';

export interface SafehouseMessage {
  t: 'safehouse';
  action: SafehouseAction;
  /** `PoiPoint.id` of the targeted safehouse. */
  poi: number;
}

export type CasinoAction = 'buy' | 'cashout' | 'slots' | 'redblack';

export interface CasinoMessage {
  t: 'casino';
  action: CasinoAction;
  /** Chips to exchange, one of `CASINO.exchangeAmounts`; only for `buy` / `cashout`. */
  amount?: number;
  /** Bet, one of `CASINO.stakes`; only for `slots` / `redblack`. */
  stake?: number;
  /** Roulette colour, required by `redblack`. */
  color?: 'red' | 'black';
}

export type ObjectiveAction = 'claim';

/** Client request to claim the completed daily objective bonus. */
export interface ObjectivesMessage {
  t: 'objectives';
  action: ObjectiveAction;
}

/**
 * Paid fast travel. The client only names a destination hub index; the server
 * owns the fare, the cooldown and the exact teleport spot.
 */
export interface TaxiMessage {
  t: 'taxi';
  hub: number;
}

/** One reachable hub, as the taxi dialog lists it. */
export interface TaxiDestination {
  hub: number;
  name: string;
  x: number;
  z: number;
  y: number;
  fare: number;
  /** True when this is the hub the passenger is already standing in. */
  here: boolean;
}

/** Sent when a player interacts with a taxi stand. */
export interface TaxiStateMessage {
  t: 'taxi_state';
  destinations: TaxiDestination[];
  money: number;
  /** Seconds before another ride is allowed (0 = ready). */
  cooldown: number;
}

export type ClientMessage =
  | InputMessage
  | JoinMessage
  | ShootMessage
  | VehicleMessage
  | ChatInputMessage
  | ReloadMessage
  | PingMessage
  | InteractMessage
  | ShopMessage
  | TuneMessage
  | GangMessage
  | SafehouseMessage
  | CasinoMessage
  | ObjectivesMessage
  | TaxiMessage;

export type PlayerRow = [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];
/** `[id, type, x, y, z, yaw, speed, driverId, hpPct, colorSeed, lights, tuningFlags, neon, pitch, roll]` */
export type VehicleRow = [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];
export type PoliceRow = [number, number, number, number, number, number, number, number];
export type CivilianRow = [number, number, number, number, number, number];
/** `[id, x, y, z, fuseRemaining]` */
export type GrenadeRow = [number, number, number, number, number];

export interface MissionSnapshot {
  kind: 'robbery' | 'delivery';
  x: number;
  z: number;
  /** Ground height at the objective; absent on old servers, clients read `?? 0`. */
  y?: number;
  timeLeft: number;
  progress: number;
}

export type HeistStage = 'drill' | 'loot' | 'escape';
export type HeistObjective = 'drill' | 'grab' | 'deliver';

export interface HeistSnapshot {
  stage: HeistStage;
  timeLeft: number;
  objective: HeistObjective;
  x: number;
  z: number;
  /** Ground height at the current objective; absent on old servers. */
  y?: number;
  bankX: number;
  bankZ: number;
  progress: number;
  heat: number;
  overheat: number;
  alarm: boolean;
  bags: number;
  bagValue: number;
  participants: number;
  drop?: { x: number; z: number };
}

/** One active player bounty, sent to every client so the marker tracks the target. */
export interface BountySnapshot {
  targetId: number;
  targetName: string;
  x: number;
  z: number;
  amount: number;
  timeLeft: number;
  /** True on the snapshot of the player who funded this contract. */
  mine?: boolean;
}

export type FreemodeEventKind = 'armored_truck' | 'race' | 'turf';
export type FreemodeEventPhase = 'announce' | 'active';

export interface FreemodeEventState {
  kind: FreemodeEventKind;
  phase: FreemodeEventPhase;
  timeLeft: number;
  x: number;
  z: number;
  /** Ground height at `(x, z)`; absent on old servers, clients read `?? 0`. */
  y?: number;
  radius?: number;
  checkpoint?: number;
  totalCheckpoints?: number;
  nextX?: number;
  nextZ?: number;
  /** Ground height at the next checkpoint, matching `nextX`/`nextZ`. */
  nextY?: number;
  myScore?: number;
  top: Array<[number, string, number]>;
}

export interface SelfSnapshot {
  id: number;
  seq: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  hp: number;
  armor: number;
  money: number;
  /** Casino chip balance; absent on older servers, clients read `?? 0`. */
  chips?: number;
  weapon: number;
  weaponsMask: number;
  mag: number;
  reserve: number;
  reloadIn: number;
  dead: boolean;
  respawnIn: number;
  inVehicle: number;
  /** -1 on foot, 0 = driver, >= 1 = passenger seat. */
  seat: number;
  kills: number;
  deaths: number;
  wanted: number;
  evading: boolean;
  /** Nitro gauge of the driven car (`0..100`), `0` while on foot. */
  nitro: number;
  /** `flags` of the driven car (see `tuningFlags`), `0` while on foot. */
  tuning: number;
  /** Altitude of the driven airframe in metres, `0` for cars and on foot. */
  altitude: number;
  /**
   * Authoritative ground contact. The terrain is not flat, so a client cannot
   * infer this from `y`; absent on older servers, where the client falls back to
   * comparing against its own terrain sample.
   */
  onGround?: boolean;
  /**
   * Terrain height under the player. The UI derives "how high above the ground"
   * from `y - groundY`; without it, a player standing on a 25 m hill would read
   * as airborne. Absent on older servers, clients read `?? 0`.
   */
  groundY?: number;
  /** True while the canopy is open and the fall speed is clamped. */
  parachuting: boolean;
  /** Seconds left before another taxi ride is allowed (`0` = ready). */
  taxiCooldown?: number;
  /** Lifetime reputation points, the source of truth for the level. */
  rp: number;
  /** Level derived from `rp`, `1..PROGRESSION.maxLevel`. */
  level: number;
  mission?: MissionSnapshot;
  gang?: GangBadge;
  /** Active bank heist state, only sent to participants. */
  heist?: HeistSnapshot;
}

export interface GangBadge {
  tag: string;
  color: number;
}

export interface GangMemberEntry {
  id: number;
  name: string;
  leader: boolean;
}

export interface GangSnapshot {
  tag: string;
  color: number;
  leaderId: number | null;
  members: GangMemberEntry[];
}

export interface GangStateMessage {
  t: 'gang_state';
  gang: GangSnapshot | null;
}

export interface SafehouseState {
  poi: number;
  name: string;
  price: number;
  /** Display name of the current owner, or null when the safehouse is for sale. */
  owner: string | null;
  /** Owned by the receiving player. */
  owned: boolean;
  /** Owned by a gang mate, so the player may rest there. */
  shared: boolean;
  /** Selected by the receiving player as respawn point. */
  spawn: boolean;
  /** Seconds left before wanted stars can be cleared again (0 = ready). */
  cooldown: number;
  /** Saved personal vehicle type index, -1 when the garage is empty. */
  savedVehicle: number;
}

export interface SafehouseStateMessage {
  t: 'safehouse_state';
  states: SafehouseState[];
}

/** One daily objective as shown in the progression panel and HUD toast. */
export interface DailyObjectiveEntry {
  id: string;
  label: string;
  target: number;
  progress: number;
}

export interface AchievementUnlockedEntry {
  id: string;
  label: string;
  rp: number;
  cash: number;
  /** Lifetime counter value that satisfied the achievement. */
  progress?: number;
  /** Target the counter had to reach. */
  target?: number;
}

/**
 * Pushed only when RP, an achievement or a daily objective changes, so the
 * client can toast without polling. Never part of the snapshot.
 */
export interface ProgressionMessage {
  t: 'progression';
  rp: number;
  level: number;
  /** Achievements unlocked in this update, so the client can toast them. */
  unlocked: AchievementUnlockedEntry[];
  daily: DailyObjectiveEntry[];
  dailyClaimed: boolean;
  /** Lifetime counters for the achievement tab. */
  counters: Record<string, number>;
  /** Every achievement id already unlocked, for the panel list. */
  unlockedIds: string[];
}

export type GameEvent =
  | { k: 'shot'; id: number; w: number; ox: number; oy: number; oz: number; ex: number; ey: number; ez: number }
  | { k: 'hit'; id: number; target: number; dmg: number }
  | { k: 'kill'; id: number; target: number; weapon: number }
  | { k: 'join'; id: number; name: string; skin: number; tag?: string; color?: number }
  | { k: 'leave'; id: number }
  | { k: 'gang_tag'; id: number; tag: string; color: number }
  | { k: 'enter'; id: number; v: number }
  | { k: 'exit'; id: number; v: number }
  | { k: 'respawn'; id: number; x: number; y: number; z: number }
  | { k: 'explode'; id: number; x: number; y: number; z: number }
  | { k: 'notice'; id: number; text: string; tone?: 'ok' | 'warn' | 'bad' }
  | { k: 'event_msg'; text: string; tone?: 'ok' | 'warn' | 'bad' }
  | {
      k: 'casino_result';
      id: number;
      game: 'slots' | 'redblack';
      stake: number;
      payout: number;
      reels?: [number, number, number];
      color?: 'red' | 'black';
      number?: number;
    };

export interface SnapshotMessage {
  t: 'snap';
  tick: number;
  self: SelfSnapshot;
  p: PlayerRow[];
  v: VehicleRow[];
  police?: PoliceRow[];
  civilians?: CivilianRow[];
  /** In-flight grenades visible around the player. */
  g?: GrenadeRow[];
  event?: FreemodeEventState;
  /** Gang mate positions, `[id, x, z, deadFlag]`, sent regardless of interest radius. */
  gm?: GangMateRow[];
  /** Active player bounties; omitted when nobody is hunted. */
  bounties?: BountySnapshot[];
  ev: GameEvent[];
  /** World clock (0..1) so every client renders the same sky. */
  wt?: number;
  /** Current synced weather. */
  wx?: WeatherKind;
}

/** `[id, x, z, deadFlag]` */
export type GangMateRow = [number, number, number, number];

export interface RosterEntry {
  id: number;
  name: string;
  skin: number;
  hp: number;
  /** Level derived from RP, shown on the scoreboard. */
  level?: number;
  tag?: string;
  color?: number;
}

export interface WelcomeMessage {
  t: 'welcome';
  id: number;
  version: number;
  tick: number;
  cfg: {
    tickRate: number;
    inputStep: number;
    interest: number;
    maxPlayers: number;
    worldSeed: number;
    worldSize: number;
    worldVersion: string;
    /** Terrain signature, so the client regenerates the same asteroid. */
    terrainVersion: string;
    /** Heightfield resolution in metres, the client must match. */
    terrainRes: number;
  };
  profile: { name: string; money: number; skin: number; chips?: number };
  spawn: { x: number; y: number; z: number; yaw: number };
  worldTime: number;
  weather: WeatherKind;
  roster: RosterEntry[];
}

export interface ChatMessage {
  t: 'chat';
  id: number;
  name: string;
  text: string;
  ts: number;
}

export interface PongMessage {
  t: 'pong';
  ts: number;
  tick: number;
}

export interface ErrorMessage {
  t: 'error';
  code: string;
  msg: string;
}

export type ServerMessage =
  | SnapshotMessage
  | WelcomeMessage
  | ChatMessage
  | PongMessage
  | ErrorMessage
  | GangStateMessage
  | SafehouseStateMessage
  | ProgressionMessage
  | TaxiStateMessage;

export type ParseResult = { ok: true; msg: ClientMessage } | { ok: false; error: string };

const TOKEN_RE = /^[A-Za-z0-9_-]{8,64}$/;
const NAME_RE = /^[\p{L}\p{N} _.-]{2,16}$/u;
const GANG_TAG_RE = new RegExp(`^[A-Z0-9]{${GANG_TAG_MIN},${GANG_TAG_MAX}}$`);

/** Uppercases and validates a gang tag; returns null when it is not acceptable. */
export function sanitizeGangTag(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const tag = raw.trim().toUpperCase();
  return GANG_TAG_RE.test(tag) ? tag : null;
}

export function sanitizeName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  const sliced = Array.from(cleaned).slice(0, 16).join('');
  if (!NAME_RE.test(sliced)) return null;
  return sliced;
}

export function sanitizeChat(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (cleaned.length === 0) return null;
  return Array.from(cleaned).slice(0, CHAT_MAX_LENGTH).join('');
}

function isNum(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isBool(value: unknown): value is boolean {
  return typeof value === 'boolean';
}

function isInt(value: unknown): value is number {
  return isNum(value) && Number.isInteger(value);
}

function inRange(value: unknown, min: number, max: number): value is number {
  return isNum(value) && value >= min && value <= max;
}

function clampInt(value: unknown, min: number, max: number): number {
  if (!isInt(value)) return min;
  return value < min ? min : value > max ? max : value;
}

function obj(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

export function parseClientMessage(raw: string): ParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'invalid-json' };
  }
  const msg = obj(parsed);
  if (!msg) return { ok: false, error: 'invalid-message' };

  switch (msg.t) {
    case 'join': {
      if (typeof msg.token !== 'string' || !TOKEN_RE.test(msg.token)) {
        return { ok: false, error: 'invalid-token' };
      }
      const name = sanitizeName(msg.name);
      if (!name) return { ok: false, error: 'invalid-name' };
      return { ok: true, msg: { t: 'join', token: msg.token, name } };
    }
    case 'input': {
      if (
        !isInt(msg.seq) ||
        msg.seq < 1 ||
        !inRange(msg.dt, 0.001, 0.1) ||
        !inRange(msg.forward, -1, 1) ||
        !inRange(msg.strafe, -1, 1) ||
        !isNum(msg.yaw) ||
        !inRange(msg.pitch, -1.5, 1.5) ||
        !isBool(msg.jump) ||
        !isBool(msg.sprint) ||
        !inRange(msg.throttle, -1, 1) ||
        !inRange(msg.steer, -1, 1) ||
        !isBool(msg.handbrake) ||
        !isInt(msg.weapon) ||
        !isBool(msg.lights) ||
        (msg.boost !== undefined && !isBool(msg.boost)) ||
        (msg.lift !== undefined && !inRange(msg.lift, -1, 1))
      ) {
        return { ok: false, error: 'invalid-input' };
      }
      return {
        ok: true,
        msg: {
          t: 'input',
          seq: msg.seq,
          dt: msg.dt,
          forward: msg.forward,
          strafe: msg.strafe,
          yaw: msg.yaw,
          pitch: msg.pitch,
          jump: msg.jump,
          sprint: msg.sprint,
          throttle: msg.throttle,
          steer: msg.steer,
          handbrake: msg.handbrake,
          weapon: msg.weapon >= 0 && msg.weapon < WEAPON_ORDER.length ? msg.weapon : 0,
          lights: msg.lights,
          boost: msg.boost === true,
          lift: msg.lift === undefined ? 0 : msg.lift,
        },
      };
    }
    case 'shoot': {
      if (!isInt(msg.seq) || msg.seq < 1 || !isNum(msg.yaw) || !inRange(msg.pitch, -1.5, 1.5)) {
        return { ok: false, error: 'invalid-shoot' };
      }
      return { ok: true, msg: { t: 'shoot', seq: msg.seq, yaw: msg.yaw, pitch: msg.pitch } };
    }
    case 'vehicle': {
      if (msg.action !== 'enter' && msg.action !== 'exit') {
        return { ok: false, error: 'invalid-vehicle' };
      }
      return { ok: true, msg: { t: 'vehicle', action: msg.action } };
    }
    case 'chat': {
      const text = sanitizeChat(msg.text);
      if (!text) return { ok: false, error: 'invalid-chat' };
      return { ok: true, msg: { t: 'chat', text } };
    }
    case 'reload':
      return { ok: true, msg: { t: 'reload' } };
    case 'interact':
      return { ok: true, msg: { t: 'interact' } };
    case 'shop': {
      if (
        msg.item !== 'smg' &&
        msg.item !== 'shotgun' &&
        msg.item !== 'carbine' &&
        msg.item !== 'grenade' &&
        msg.item !== 'armor' &&
        msg.item !== 'ammo' &&
        msg.item !== 'heal'
      ) {
        return { ok: false, error: 'invalid-shop-item' };
      }
      return { ok: true, msg: { t: 'shop', item: msg.item } };
    }
    case 'tune': {
      if (typeof msg.upgrade !== 'string' || !(msg.upgrade in TUNING_COSTS)) {
        return { ok: false, error: 'invalid-tune-item' };
      }
      const upgrade = msg.upgrade as TuningItem;
      const neon =
        upgrade === 'neon'
          ? clampInt(msg.neon ?? 1, 1, NEON_COLORS.length)
          : undefined;
      return { ok: true, msg: neon === undefined ? { t: 'tune', upgrade } : { t: 'tune', upgrade, neon } };
    }
    case 'gang': {
      if (
        msg.action !== 'create' &&
        msg.action !== 'join' &&
        msg.action !== 'leave' &&
        msg.action !== 'kick'
      ) {
        return { ok: false, error: 'invalid-gang-action' };
      }
      if (msg.action === 'leave') return { ok: true, msg: { t: 'gang', action: 'leave' } };

      const tag = sanitizeGangTag(msg.tag);
      if (!tag) return { ok: false, error: 'invalid-gang-tag' };

      if (msg.action === 'kick') {
        if (!isInt(msg.target) || msg.target < 1) {
          return { ok: false, error: 'invalid-gang-target' };
        }
        return { ok: true, msg: { t: 'gang', action: 'kick', tag, target: msg.target } };
      }
      if (msg.action === 'join') return { ok: true, msg: { t: 'gang', action: 'join', tag } };

      // A blank display name means "use the tag", so treat it as absent.
      const rawName = typeof msg.name === 'string' ? msg.name.trim() : null;
      const name = !rawName ? undefined : sanitizeChat(rawName);
      if (rawName && !name) return { ok: false, error: 'invalid-gang-name' };
      if (msg.color !== undefined && (!isInt(msg.color) || msg.color < 0 || msg.color > 0xffffff)) {
        return { ok: false, error: 'invalid-gang-color' };
      }
      const created: GangMessage = { t: 'gang', action: 'create', tag };
      if (name) created.name = name;
      if (msg.color !== undefined) created.color = msg.color;
      return { ok: true, msg: created };
    }
    case 'safehouse': {
      if (msg.action !== 'buy' && msg.action !== 'rest' && msg.action !== 'spawn_toggle') {
        return { ok: false, error: 'invalid-safehouse-action' };
      }
      if (!isInt(msg.poi) || msg.poi < 1) {
        return { ok: false, error: 'invalid-safehouse-poi' };
      }
      return { ok: true, msg: { t: 'safehouse', action: msg.action, poi: msg.poi } };
    }
    case 'casino': {
      const action = msg.action;
      if (action === 'buy' || action === 'cashout') {
        if (!isInt(msg.amount) || !CASINO.exchangeAmounts.includes(msg.amount)) {
          return { ok: false, error: 'invalid-casino' };
        }
        return { ok: true, msg: { t: 'casino', action, amount: msg.amount } };
      }
      if (action !== 'slots' && action !== 'redblack') {
        return { ok: false, error: 'invalid-casino' };
      }
      if (!isInt(msg.stake) || !CASINO.stakes.includes(msg.stake)) {
        return { ok: false, error: 'invalid-casino' };
      }
      if (action === 'slots') {
        if (msg.color !== undefined) return { ok: false, error: 'invalid-casino' };
        return { ok: true, msg: { t: 'casino', action: 'slots', stake: msg.stake } };
      }
      if (msg.color !== 'red' && msg.color !== 'black') {
        return { ok: false, error: 'invalid-casino' };
      }
      return {
        ok: true,
        msg: { t: 'casino', action: 'redblack', stake: msg.stake, color: msg.color },
      };
    }
    case 'objectives': {
      if (msg.action !== 'claim') return { ok: false, error: 'invalid-objectives-action' };
      return { ok: true, msg: { t: 'objectives', action: 'claim' } };
    }
    case 'taxi': {
      if (!isInt(msg.hub) || msg.hub < 0 || msg.hub >= CLUSTER_HUBS.length) {
        return { ok: false, error: 'invalid-taxi-hub' };
      }
      return { ok: true, msg: { t: 'taxi', hub: msg.hub } };
    }
    case 'ping': {
      if (!isNum(msg.ts)) return { ok: false, error: 'invalid-ping' };
      return { ok: true, msg: { t: 'ping', ts: msg.ts } };
    }
    default:
      return { ok: false, error: 'unknown-type' };
  }
}

export function isValidFreemodeEventState(value: unknown): value is FreemodeEventState {
  const s = obj(value);
  if (!s) return false;
  if (s.kind !== 'armored_truck' && s.kind !== 'race' && s.kind !== 'turf') return false;
  if (s.phase !== 'announce' && s.phase !== 'active') return false;
  if (!isNum(s.timeLeft) || s.timeLeft < 0 || !isNum(s.x) || !isNum(s.z)) return false;
  if (s.radius !== undefined && (!isNum(s.radius) || s.radius <= 0)) return false;
  if (s.checkpoint !== undefined && (!isInt(s.checkpoint) || s.checkpoint < 0)) return false;
  if (s.totalCheckpoints !== undefined && (!isInt(s.totalCheckpoints) || s.totalCheckpoints < 1)) {
    return false;
  }
  if (s.nextX !== undefined && !isNum(s.nextX)) return false;
  if (s.nextZ !== undefined && !isNum(s.nextZ)) return false;
  if (s.y !== undefined && !isNum(s.y)) return false;
  if (s.nextY !== undefined && !isNum(s.nextY)) return false;
  if (s.myScore !== undefined && !isNum(s.myScore)) return false;
  if (!Array.isArray(s.top)) return false;
  for (const row of s.top) {
    if (!Array.isArray(row) || row.length !== 3) return false;
    if (!isInt(row[0]) || typeof row[1] !== 'string' || !isNum(row[2])) return false;
  }
  return true;
}

export function isValidHeistSnapshot(value: unknown): value is HeistSnapshot {
  const s = obj(value);
  if (!s) return false;
  if (s.stage !== 'drill' && s.stage !== 'loot' && s.stage !== 'escape') return false;
  if (s.objective !== 'drill' && s.objective !== 'grab' && s.objective !== 'deliver') {
    return false;
  }
  if (!isNum(s.timeLeft) || s.timeLeft < 0) return false;
  if (!isNum(s.x) || !isNum(s.z) || !isNum(s.bankX) || !isNum(s.bankZ)) return false;
  if (s.y !== undefined && !isNum(s.y)) return false;
  if (!inRange(s.progress, 0, 1) || !inRange(s.heat, 0, 1)) return false;
  if (!isNum(s.overheat) || s.overheat < 0) return false;
  if (!isBool(s.alarm)) return false;
  if (!isInt(s.bags) || s.bags < 0) return false;
  if (!isNum(s.bagValue) || s.bagValue < 0) return false;
  if (!isInt(s.participants) || s.participants < 1) return false;
  if (s.drop !== undefined) {
    const drop = obj(s.drop);
    if (!drop || !isNum(drop.x) || !isNum(drop.z)) return false;
  }
  return true;
}

export function isValidBountySnapshot(value: unknown): value is BountySnapshot {
  const s = obj(value);
  if (!s) return false;
  if (!isInt(s.targetId) || s.targetId < 1) return false;
  if (typeof s.targetName !== 'string' || s.targetName.length < 1) return false;
  if (!isNum(s.x) || !isNum(s.z)) return false;
  if (!isInt(s.amount) || s.amount < 1) return false;
  if (!isNum(s.timeLeft) || s.timeLeft < 0) return false;
  if (s.mine !== undefined && !isBool(s.mine)) return false;
  return true;
}

export function isValidTaxiStateMessage(value: unknown): value is TaxiStateMessage {
  const s = obj(value);
  if (!s) return false;
  if (!Array.isArray(s.destinations) || s.destinations.length === 0) return false;
  if (!isNum(s.money) || s.money < 0) return false;
  if (!isNum(s.cooldown) || s.cooldown < 0) return false;
  for (const entry of s.destinations) {
    const item = obj(entry);
    if (!item) return false;
    if (!isInt(item.hub) || item.hub < 0) return false;
    if (typeof item.name !== 'string' || item.name.length === 0) return false;
    if (!isNum(item.x) || !isNum(item.z) || !isNum(item.y)) return false;
    if (!isInt(item.fare) || item.fare < 0) return false;
    if (!isBool(item.here)) return false;
  }
  return true;
}

export function isValidProgressionMessage(value: unknown): value is ProgressionMessage {
  const s = obj(value);
  if (!s) return false;
  if (!isInt(s.rp) || s.rp < 0) return false;
  if (!isInt(s.level) || s.level < 1) return false;
  if (!isBool(s.dailyClaimed)) return false;
  if (!Array.isArray(s.unlocked) || !Array.isArray(s.daily)) return false;
  if (!Array.isArray(s.unlockedIds)) return false;

  for (const entry of s.unlocked) {
    const item = obj(entry);
    if (!item) return false;
    if (typeof item.id !== 'string' || item.id.length === 0) return false;
    if (typeof item.label !== 'string' || item.label.length === 0) return false;
    if (!isInt(item.rp) || item.rp < 0) return false;
    if (!isInt(item.cash) || item.cash < 0) return false;
    if (item.progress !== undefined && (!isNum(item.progress) || item.progress < 0)) return false;
    if (item.target !== undefined && (!isNum(item.target) || item.target < 1)) return false;
  }

  for (const entry of s.daily) {
    const item = obj(entry);
    if (!item) return false;
    if (typeof item.id !== 'string' || item.id.length === 0) return false;
    if (typeof item.label !== 'string' || item.label.length === 0) return false;
    if (!isNum(item.target) || item.target < 1) return false;
    if (!isNum(item.progress) || item.progress < 0) return false;
  }

  for (const id of s.unlockedIds) {
    if (typeof id !== 'string' || id.length === 0) return false;
  }

  const counters = obj(s.counters);
  if (!counters) return false;
  for (const key of Object.keys(counters)) {
    if (!isNum(counters[key]) || (counters[key] as number) < 0) return false;
  }
  return true;
}
