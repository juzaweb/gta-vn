import { PROGRESSION } from './config';

export type AchievementMetric =
  | 'playerKills'
  | 'copKills'
  | 'civilianKills'
  | 'robberies'
  | 'deliveries'
  | 'heists'
  | 'eventsWon'
  | 'carsTuned'
  | 'safehousesOwned'
  | 'heliKm'
  | 'driveKm'
  | 'wantedEvaded'
  | 'grenadeKills'
  | 'parachuteLandings'
  | 'level';

/** Lifetime counters tracked for achievements; a missing key counts as zero. */
export type Metrics = Partial<Record<AchievementMetric, number>>;

export interface AchievementSpec {
  /** Stable id stored in SQLite. */
  id: string;
  /** Vietnamese display name. */
  label: string;
  metric: AchievementMetric;
  target: number;
  /** RP granted on unlock. */
  rp: number;
  /** Cash granted on unlock. */
  cash: number;
}

export const ACHIEVEMENTS: readonly AchievementSpec[] = [
  { id: 'kill_10', label: 'Tay Súng Mới', metric: 'playerKills', target: 10, rp: 150, cash: 300 },
  { id: 'kill_50', label: 'Sát Thủ Đường Phố', metric: 'playerKills', target: 50, rp: 400, cash: 800 },
  { id: 'kill_250', label: 'Ác Mộng Los Santos', metric: 'playerKills', target: 250, rp: 1200, cash: 2500 },
  { id: 'cop_25', label: 'Kẻ Thù Của Luật', metric: 'copKills', target: 25, rp: 300, cash: 600 },
  { id: 'cop_150', label: 'Cuộc Chiến Cảnh Sát', metric: 'copKills', target: 150, rp: 900, cash: 1800 },
  { id: 'civ_50', label: 'Bạo Loạn', metric: 'civilianKills', target: 50, rp: 200, cash: 400 },
  { id: 'rob_10', label: 'Cướp Vặt', metric: 'robberies', target: 10, rp: 250, cash: 500 },
  { id: 'rob_50', label: 'Chuyên Gia Cướp Tiệm', metric: 'robberies', target: 50, rp: 800, cash: 1600 },
  { id: 'del_10', label: 'Người Giao Hàng', metric: 'deliveries', target: 10, rp: 250, cash: 500 },
  { id: 'del_50', label: 'Ông Trùm Vận Chuyển', metric: 'deliveries', target: 50, rp: 800, cash: 1600 },
  { id: 'heist_1', label: 'Vụ Cướp Đầu Tiên', metric: 'heists', target: 1, rp: 500, cash: 1000 },
  { id: 'heist_10', label: 'Băng Cướp Ngân Hàng', metric: 'heists', target: 10, rp: 1500, cash: 3000 },
  { id: 'event_5', label: 'Người Của Sự Kiện', metric: 'eventsWon', target: 5, rp: 350, cash: 700 },
  { id: 'tune_5', label: 'Thợ Độ Xe', metric: 'carsTuned', target: 5, rp: 200, cash: 450 },
  { id: 'house_1', label: 'Có Nhà Rồi', metric: 'safehousesOwned', target: 1, rp: 300, cash: 0 },
  { id: 'heli_50', label: 'Phi Công', metric: 'heliKm', target: 50, rp: 400, cash: 800 },
  { id: 'drive_100', label: 'Tài Xế Đường Dài', metric: 'driveKm', target: 100, rp: 250, cash: 500 },
  { id: 'evade_10', label: 'Biến Mất Không Dấu', metric: 'wantedEvaded', target: 10, rp: 300, cash: 600 },
  { id: 'nade_10', label: 'Không Cần Ngắm', metric: 'grenadeKills', target: 10, rp: 250, cash: 500 },
  { id: 'chute_15', label: 'Hạ Cánh An Toàn', metric: 'parachuteLandings', target: 15, rp: 250, cash: 500 },
  { id: 'lvl_10', label: 'Cấp 10', metric: 'level', target: 10, rp: 0, cash: 1000 },
  { id: 'lvl_25', label: 'Cấp 25', metric: 'level', target: 25, rp: 0, cash: 3000 },
  { id: 'lvl_50', label: 'Cấp 50', metric: 'level', target: 50, rp: 0, cash: 8000 },
  { id: 'lvl_100', label: 'Huyền Thoại GTA-VN', metric: 'level', target: 100, rp: 0, cash: 25000 },
];

/** Metrics that live in the progression counters table. */
export const TRACKED_METRICS: readonly AchievementMetric[] = [
  'playerKills',
  'copKills',
  'civilianKills',
  'robberies',
  'deliveries',
  'heists',
  'eventsWon',
  'carsTuned',
  'safehousesOwned',
  'heliKm',
  'driveKm',
  'wantedEvaded',
  'grenadeKills',
  'parachuteLandings',
];

function spanForLevel(level: number): number {
  return PROGRESSION.rpBase + (level - 1) * PROGRESSION.rpPerLevel;
}

/** Total RP needed to reach level `level` from level 1 (0 at level 1). */
export function rpForLevel(level: number): number {
  const target = Math.max(1, Math.min(PROGRESSION.maxLevel, Math.floor(level)));
  let total = 0;
  for (let current = 1; current < target; current++) total += spanForLevel(current);
  return total;
}

/** Level reached with `rp`, clamped to `1..maxLevel`. */
export function levelForRp(rp: number): number {
  if (!Number.isFinite(rp) || rp <= 0) return 1;
  let level = 1;
  let total = 0;
  while (level < PROGRESSION.maxLevel) {
    total += spanForLevel(level);
    if (rp < total) return level;
    level += 1;
  }
  return PROGRESSION.maxLevel;
}

/** Level plus the RP earned inside the current level, for the HUD bar. */
export function rpProgress(rp: number): { level: number; into: number; span: number } {
  const level = levelForRp(rp);
  if (level >= PROGRESSION.maxLevel) {
    return { level: PROGRESSION.maxLevel, into: 0, span: 0 };
  }
  const start = rpForLevel(level);
  const span = spanForLevel(level);
  const into = Math.max(0, Math.min(span, rp - start));
  return { level, into, span };
}

/** Cash paid for reaching `level` (0 for level 1). */
export function levelCashReward(level: number): number {
  if (level <= 1) return 0;
  return PROGRESSION.levelCashBase + level * PROGRESSION.levelCashPerLevel;
}

function metricValue(counters: Metrics, metric: AchievementMetric, level: number): number {
  if (metric === 'level') return level;
  const value = counters[metric];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/**
 * Achievements whose threshold is already met. Pass `already` with the ids the
 * store has recorded to get only newly unlocked entries.
 */
export function unlockedAchievements(
  counters: Metrics,
  level: number,
  already?: ReadonlySet<string>,
): AchievementSpec[] {
  return ACHIEVEMENTS.filter((spec) => {
    if (already?.has(spec.id)) return false;
    return metricValue(counters, spec.metric, level) >= spec.target;
  });
}
