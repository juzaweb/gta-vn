import { PROGRESSION, RP_DISTANCE, RP_HOURLY_CAPS, RP_REWARDS, UNLOCKS } from '../shared/config';
import {
  ACHIEVEMENTS,
  levelCashReward,
  levelForRp,
  rpProgress,
  unlockedAchievements,
} from '../shared/achievements';
import type { AchievementMetric, AchievementSpec } from '../shared/achievements';
import { allDailyComplete, dailyObjectivesFor, dailyRows, utcDay } from '../shared/objectives';
import type { DailyMetric, DailyObjectiveSpec, DailyProgress } from '../shared/objectives';
import type {
  AchievementUnlockedEntry,
  ProgressionMessage,
  ServerMessage,
} from '../shared/protocol';
import type { ProfileStore } from './persistence';
import type { ServerPlayer } from './room';

/**
 * Reasons RP is granted. Each maps to a base reward in `RP_REWARDS`; `amount` on
 * `award` overrides the flat value (bag count, star count, race rank...).
 */
export type RpReason =
  | 'playerKill'
  | 'copKill'
  | 'civilianKill'
  | 'robbery'
  | 'delivery'
  | 'freemodeEvent'
  | 'bankHeist'
  | 'evadeWanted'
  | 'tunePurchase'
  | 'safehousePurchase'
  | 'gangCreate'
  | 'driveDistance'
  | 'heliDistance';

export type AntiFarmKey = 'copKill' | 'civilianKill' | 'playerKill';

export interface ProgressionRoomBridge {
  notify(playerId: number, text: string, tone?: 'ok' | 'warn' | 'bad'): void;
  awardMoney(player: ServerPlayer, amount: number): void;
  send(player: ServerPlayer, message: ServerMessage): void;
}

interface HourBucket {
  windowStart: number;
  count: number;
}

interface PlayerProgression {
  token: string;
  rp: number;
  level: number;
  counters: Record<string, number>;
  /** Achievement ids already unlocked, loaded once on attach. */
  unlocked: Set<string>;
  /** UTC day the daily block belongs to. */
  day: string;
  dailySpecs: DailyObjectiveSpec[];
  dailyProgress: DailyProgress;
  dailyClaimed: boolean;
  /** Rolling hourly buckets: kill counts and distance metres. */
  hourly: Map<string, HourBucket>;
  /** Unlocks queued for the next progression message. */
  pendingUnlocks: AchievementUnlockedEntry[];
  dirty: boolean;
}

const BASE_REWARDS: Record<RpReason, number> = {
  playerKill: RP_REWARDS.playerKill,
  copKill: RP_REWARDS.copKill,
  civilianKill: RP_REWARDS.civilianKill,
  robbery: RP_REWARDS.robbery,
  delivery: RP_REWARDS.delivery,
  freemodeEvent: RP_REWARDS.freemodeArmoredTruck,
  bankHeist: RP_REWARDS.bankHeistComplete,
  evadeWanted: RP_REWARDS.evadeWanted,
  tunePurchase: RP_REWARDS.tunePurchase,
  safehousePurchase: RP_REWARDS.safehousePurchase,
  gangCreate: RP_REWARDS.gangCreate,
  driveDistance: RP_REWARDS.driveDistancePerKm,
  heliDistance: RP_REWARDS.heliDistancePerKm,
};

const DAILY_METRIC: Partial<Record<AchievementMetric, DailyMetric>> = {
  playerKills: 'dayPlayerKills',
  copKills: 'dayCopKills',
  civilianKills: 'dayCivilianKills',
  robberies: 'dayRobberies',
  deliveries: 'dayDeliveries',
  heists: 'dayHeists',
  eventsWon: 'dayEventsWon',
  driveKm: 'dayDriveKm',
};

function nowSeconds(): number {
  return Date.now() / 1000;
}

export class ProgressionManager {
  private readonly states = new Map<number, PlayerProgression>();

  constructor(private readonly store: ProfileStore) {}

  /** Loads saved progression, aliases it to the player id and pushes it. */
  attach(player: ServerPlayer, bridge: ProgressionRoomBridge): void {
    const stored = this.store.loadProgression(player.token);
    const day = utcDay(Date.now());
    const daily = this.store.loadDaily(player.token, day);
    const state: PlayerProgression = {
      token: player.token,
      rp: Math.max(0, Math.round(stored.rp)),
      level: levelForRp(stored.rp),
      counters: { ...stored.counters },
      unlocked: new Set(this.store.listAchievements(player.token)),
      day,
      dailySpecs: dailyObjectivesFor(player.token, day),
      dailyProgress: daily.progress as DailyProgress,
      dailyClaimed: daily.claimed,
      hourly: new Map(),
      pendingUnlocks: [],
      dirty: false,
    };
    this.states.set(player.id, state);
    player.rp = state.rp;
    player.level = state.level;
    this.push(player, bridge);
  }

  /** Flushes to SQLite and drops the in-memory copy. */
  detach(player: ServerPlayer): void {
    const state = this.states.get(player.id);
    if (!state) return;
    player.rp = state.rp;
    player.level = state.level;
    this.save(state);
    this.saveDailyState(state);
    this.states.delete(player.id);
  }

  levelOf(playerId: number): number {
    return this.states.get(playerId)?.level ?? 1;
  }

  rpOf(playerId: number): number {
    return this.states.get(playerId)?.rp ?? 0;
  }

  /** Achievement ids unlocked by one player, for the panel and tests. */
  unlockedIdsOf(playerId: number): string[] {
    const state = this.states.get(playerId);
    return state ? [...state.unlocked] : [];
  }

  /** Lifetime counter of one metric, for tests and diagnostics. */
  counterOf(playerId: number, metric: AchievementMetric): number {
    return this.states.get(playerId)?.counters[metric] ?? 0;
  }

  /** True when the player's level reached the unlock floor of `feature`. */
  hasUnlock(playerId: number, feature: keyof typeof UNLOCKS): boolean {
    return this.levelOf(playerId) >= UNLOCKS[feature];
  }

  /**
   * Single RP entry point: adds RP, resolves every level-up in one pass (with
   * cash), then re-checks achievements which may unlock more RP.
   */
  award(
    player: ServerPlayer,
    reason: RpReason,
    amount?: number,
    bridge?: ProgressionRoomBridge,
  ): void {
    const state = this.states.get(player.id);
    if (!state) return;
    const rp = amount ?? BASE_REWARDS[reason];
    if (!Number.isFinite(rp) || rp <= 0) return;
    state.rp += Math.round(rp);
    this.resolveLevels(player, state, bridge);
    this.checkAchievements(player, state, bridge);
    state.dirty = true;
    this.save(state);
  }

  /** Increments a lifetime counter (and the daily twin) then checks thresholds. */
  bump(
    player: ServerPlayer,
    metric: AchievementMetric,
    by = 1,
    bridge?: ProgressionRoomBridge,
  ): void {
    const state = this.states.get(player.id);
    if (!state) return;
    const step = Number.isFinite(by) ? by : 1;
    if (step === 0) return;
    this.addCounter(state, metric, step);
    state.dirty = true;
    this.checkAchievements(player, state, bridge);
    this.save(state);
    this.saveDailyState(state);
  }

  /**
   * Hourly anti-farm gate for kills. Returns false once the rolling window cap is
   * reached, so the caller skips both the RP and the metric.
   */
  consumeHourly(
    playerId: number,
    key: AntiFarmKey,
    now = nowSeconds(),
  ): boolean {
    const state = this.states.get(playerId);
    if (!state) return false;
    const bucket = this.hourBucket(state, key, now);
    if (bucket.count >= RP_HOURLY_CAPS[key]) return false;
    bucket.count += 1;
    return true;
  }

  /**
   * Accrues distance counters only while moving above `RP_DISTANCE.minSpeed`.
   * RP is paid per whole kilometre, capped per rolling hour.
   */
  addDistance(
    player: ServerPlayer,
    kind: 'drive' | 'heli',
    meters: number,
    bridge?: ProgressionRoomBridge,
    now = nowSeconds(),
  ): void {
    const state = this.states.get(player.id);
    if (!state || !Number.isFinite(meters) || meters <= 0) return;
    const metric: AchievementMetric = kind === 'heli' ? 'heliKm' : 'driveKm';
    const bucket = this.hourBucket(state, `${kind}Meters`, now);
    const capMetres =
      (kind === 'heli' ? RP_DISTANCE.heliKmPerHourCap : RP_DISTANCE.driveKmPerHourCap) * 1000;
    const allowed = Math.min(meters, Math.max(0, capMetres - bucket.count));
    if (allowed <= 0) return;
    bucket.count += allowed;

    const before = state.counters[metric] ?? 0;
    this.addCounter(state, metric, allowed / 1000);
    const wholeBefore = Math.floor(before);
    const wholeAfter = Math.floor(before + allowed / 1000);
    const levelBefore = state.level;
    const unlockedBefore = state.unlocked.size;
    if (wholeAfter > wholeBefore) {
      const perKm =
        kind === 'heli' ? RP_REWARDS.heliDistancePerKm : RP_REWARDS.driveDistancePerKm;
      const gained = perKm * (wholeAfter - wholeBefore);
      state.rp += gained;
      state.dirty = true;
      this.resolveLevels(player, state, bridge);
    }
    this.checkAchievements(player, state, bridge);
    // Update the panel when RP or an achievement lands, and otherwise at most
    // every 100 m so daily progress still moves without a 20 Hz message.
    if (Math.floor((before + allowed / 1000) * 10) > Math.floor(before * 10)) state.dirty = true;
    if (state.level > levelBefore || state.unlocked.size > unlockedBefore) {
      this.save(state);
      this.saveDailyState(state);
    }
    // No per-tick SQLite write here: distance accrues every tick while moving.
    // The 30 s autosave (`saveAll`) and `detach` flush these counters.
  }

  /** Persists every attached player's progression, used by the room autosave. */
  saveAll(): void {
    for (const state of this.states.values()) {
      this.save(state);
      this.saveDailyState(state);
    }
  }

  /** Copies the live RP/level onto the player so `profileOf` persists them. */
  syncPlayer(player: ServerPlayer): void {
    const state = this.states.get(player.id);
    if (!state) return;
    player.rp = state.rp;
    player.level = state.level;
  }

  /** Pays the daily bonus once all three objectives are complete. */
  claimDaily(player: ServerPlayer, bridge: ProgressionRoomBridge): boolean {
    const state = this.states.get(player.id);
    if (!state || state.dailyClaimed) return false;
    if (!allDailyComplete(state.dailySpecs, state.dailyProgress)) return false;
    state.dailyClaimed = true;
    state.rp += PROGRESSION.dailyBonusRp;
    bridge.awardMoney(player, PROGRESSION.dailyBonusCash);
    this.resolveLevels(player, state, bridge);
    bridge.notify(
      player.id,
      `Hoàn thành mục tiêu ngày! +${PROGRESSION.dailyBonusRp} RP, +$${PROGRESSION.dailyBonusCash.toLocaleString('vi-VN')}`,
      'ok',
    );
    state.dirty = true;
    this.checkAchievements(player, state, bridge);
    this.save(state);
    this.saveDailyState(state);
    return true;
  }

  /** Rolls the daily block over at UTC midnight and prunes stale hourly buckets. */
  tick(now: number, bridge: ProgressionRoomBridge): void {
    const day = utcDay(now * 1000);
    for (const [playerId, state] of this.states) {
      if (state.day !== day) {
        this.saveDailyState(state);
        state.day = day;
        state.dailySpecs = dailyObjectivesFor(state.token, day);
        const loaded = this.store.loadDaily(state.token, day);
        state.dailyProgress = loaded.progress as DailyProgress;
        state.dailyClaimed = loaded.claimed;
        state.dirty = true;
        bridge.notify(playerId, 'Mục tiêu ngày mới đã cập nhật — bấm P để xem.', 'ok');
      }
      for (const [key, bucket] of state.hourly) {
        if (now - bucket.windowStart >= PROGRESSION.sessionWindowSec) state.hourly.delete(key);
      }
    }
  }

  /** Sends a message for one player when their state changed. */
  flushPlayer(player: ServerPlayer, bridge: ProgressionRoomBridge): void {
    const state = this.states.get(player.id);
    if (!state || !state.dirty) return;
    state.dirty = false;
    this.push(player, bridge);
  }

  /** Builds and sends the progression snapshot for one player. */
  push(player: ServerPlayer, bridge: ProgressionRoomBridge): void {
    const state = this.states.get(player.id);
    if (!state) return;
    player.rp = state.rp;
    player.level = state.level;
    const unlocked = state.pendingUnlocks.splice(0, state.pendingUnlocks.length);
    bridge.send(player, this.messageFor(state, unlocked));
  }

  dailyFor(playerId: number): ProgressionMessage['daily'] {
    const state = this.states.get(playerId);
    if (!state) return [];
    return dailyRows(state.dailySpecs, state.dailyProgress);
  }

  progressFor(playerId: number): { level: number; into: number; span: number } {
    const state = this.states.get(playerId);
    return rpProgress(state?.rp ?? 0);
  }

  static allAchievementIds(): string[] {
    return ACHIEVEMENTS.map((spec) => spec.id);
  }

  private messageFor(
    state: PlayerProgression,
    unlocked: AchievementUnlockedEntry[],
  ): ProgressionMessage {
    return {
      t: 'progression',
      rp: state.rp,
      level: state.level,
      unlocked,
      daily: dailyRows(state.dailySpecs, state.dailyProgress),
      dailyClaimed: state.dailyClaimed,
      counters: { ...state.counters },
      unlockedIds: [...state.unlocked],
    };
  }

  /** Adds to a lifetime counter and mirrors it into the matching daily metric. */
  private addCounter(state: PlayerProgression, metric: AchievementMetric, by: number): void {
    state.counters[metric] = (state.counters[metric] ?? 0) + by;
    const daily = DAILY_METRIC[metric];
    if (daily) state.dailyProgress[daily] = (state.dailyProgress[daily] ?? 0) + by;
  }

  /** Applies every pending level-up at once and pays one combined cash reward. */
  private resolveLevels(
    player: ServerPlayer,
    state: PlayerProgression,
    bridge?: ProgressionRoomBridge,
  ): void {
    const target = levelForRp(state.rp);
    if (target <= state.level) return;
    const from = state.level;
    state.level = target;
    let cash = 0;
    const milestones: string[] = [];
    for (let level = from + 1; level <= target; level++) {
      cash += levelCashReward(level);
      const unlock = milestoneUnlock(level);
      if (unlock) milestones.push(unlock);
    }
    if (bridge) {
      if (cash > 0) bridge.awardMoney(player, cash);
      const head =
        target - from === 1 ? `LÊN CẤP ${target}!` : `LÊN ${target - from} CẤP: ${from} → ${target}!`;
      const suffix = milestones.length > 0 ? ` · Mở khoá ${milestones.join(', ')}` : '';
      bridge.notify(
        player.id,
        `${head}${suffix}${cash > 0 ? ` · +$${cash.toLocaleString('vi-VN')}` : ''}`,
        'ok',
      );
    }
    state.dirty = true;
  }

  /**
   * Unlocks every achievement whose threshold is met. Newly unlocked RP can push
   * the level over another threshold, so this loops until it settles.
   */
  private checkAchievements(
    player: ServerPlayer,
    state: PlayerProgression,
    bridge?: ProgressionRoomBridge,
  ): void {
    for (let pass = 0; pass < ACHIEVEMENTS.length; pass++) {
      const fresh = unlockedAchievements(state.counters, levelForRp(state.rp), state.unlocked);
      if (fresh.length === 0) return;
      for (const spec of fresh) {
        state.unlocked.add(spec.id);
        this.store.unlockAchievement(state.token, spec.id);
        if (spec.rp > 0) state.rp += spec.rp;
        if (spec.cash > 0 && bridge) bridge.awardMoney(player, spec.cash);
        state.pendingUnlocks.push(this.unlockedEntry(spec, state));
        if (bridge) {
          bridge.notify(
            player.id,
            `Thành tựu: ${spec.label}${spec.cash > 0 ? ` · +$${spec.cash.toLocaleString('vi-VN')}` : ''}`,
            'ok',
          );
        }
      }
      state.dirty = true;
      this.resolveLevels(player, state, bridge);
    }
  }

  private unlockedEntry(
    spec: AchievementSpec,
    state: PlayerProgression,
  ): AchievementUnlockedEntry {
    const progress =
      spec.metric === 'level' ? levelForRp(state.rp) : state.counters[spec.metric] ?? 0;
    return {
      id: spec.id,
      label: spec.label,
      rp: spec.rp,
      cash: spec.cash,
      progress,
      target: spec.target,
    };
  }

  private hourBucket(state: PlayerProgression, key: string, now: number): HourBucket {
    let bucket = state.hourly.get(key);
    if (!bucket || now - bucket.windowStart >= PROGRESSION.sessionWindowSec) {
      bucket = { windowStart: now, count: 0 };
      state.hourly.set(key, bucket);
    }
    return bucket;
  }

  private saveDailyState(state: PlayerProgression): void {
    this.store.saveDaily({
      token: state.token,
      day: state.day,
      progress: state.dailyProgress as Record<string, number>,
      claimed: state.dailyClaimed,
    });
  }

  private save(state: PlayerProgression): void {
    this.store.saveProgression({
      token: state.token,
      rp: state.rp,
      level: state.level,
      counters: state.counters,
    });
  }
}

/** Feature unlocked exactly at a level milestone, for the level-up toast. */
function milestoneUnlock(level: number): string | null {
  if (level === UNLOCKS.helicopter) return 'trực thăng';
  if (level === UNLOCKS.grenade) return 'lựu đạn';
  if (level === UNLOCKS.customs) return 'LS Customs';
  if (level === UNLOCKS.bankHeist) return 'cướp ngân hàng';
  return null;
}
