import { PROGRESSION } from './config';
import { hashString, mulberry32 } from './rng';

/** In-day counters that feed the daily objectives; reset every UTC midnight. */
export type DailyMetric =
  | 'dayPlayerKills'
  | 'dayCopKills'
  | 'dayCivilianKills'
  | 'dayRobberies'
  | 'dayDeliveries'
  | 'dayHeists'
  | 'dayEventsWon'
  | 'dayDriveKm';

export type DailyProgress = Partial<Record<DailyMetric, number>>;

export interface DailyObjectiveSpec {
  id: string;
  label: string;
  metric: DailyMetric;
  target: number;
}

interface ObjectiveTemplate {
  metric: DailyMetric;
  min: number;
  max: number;
  label: (target: number) => string;
}

/** Every objective template available to the daily roller. */
const TEMPLATES: readonly ObjectiveTemplate[] = [
  { metric: 'dayPlayerKills', min: 3, max: 6, label: (n) => `Hạ ${n} người chơi` },
  { metric: 'dayCopKills', min: 4, max: 8, label: (n) => `Hạ ${n} cảnh sát` },
  { metric: 'dayCivilianKills', min: 5, max: 8, label: (n) => `Hạ ${n} dân thường` },
  { metric: 'dayRobberies', min: 1, max: 2, label: (n) => `Cướp ${n} tiệm` },
  { metric: 'dayDeliveries', min: 1, max: 2, label: (n) => `Hoàn thành ${n} phi vụ giao hàng` },
  { metric: 'dayHeists', min: 1, max: 1, label: (n) => `Cướp ${n} ngân hàng` },
  { metric: 'dayEventsWon', min: 1, max: 2, label: (n) => `Thắng ${n} sự kiện thế giới mở` },
  { metric: 'dayDriveKm', min: 2, max: 5, label: (n) => `Lái xe ${n} km` },
];

/** `YYYY-MM-DD` of the UTC day that contains `nowMs`. */
export function utcDay(nowMs: number): string {
  const date = new Date(nowMs);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Three objectives for one player on one UTC day. The seed combines the day and
 * the player token, so the same player gets the same set all day while every
 * player gets a different one.
 */
export function dailyObjectivesFor(
  token: string,
  day: string,
  count: number = PROGRESSION.dailyCount,
): DailyObjectiveSpec[] {
  const rng = mulberry32(hashString(`${day}|${token}`));
  const pool = TEMPLATES.slice();
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }

  const wanted = Math.max(1, Math.min(pool.length, Math.floor(count)));
  const specs: DailyObjectiveSpec[] = [];
  for (let i = 0; i < wanted; i++) {
    const template = pool[i];
    const target = template.min + Math.floor(rng() * (template.max - template.min + 1));
    specs.push({
      id: `${day}:${template.metric}`,
      label: template.label(target),
      metric: template.metric,
      target,
    });
  }
  return specs;
}

export interface DailyObjectiveRow {
  id: string;
  label: string;
  target: number;
  progress: number;
}

/** Joins the day's specs with the stored progress, clamped to the target. */
export function dailyRows(
  specs: readonly DailyObjectiveSpec[],
  progress: DailyProgress,
): DailyObjectiveRow[] {
  return specs.map((spec) => {
    const raw = progress[spec.metric];
    const value = typeof raw === 'number' && Number.isFinite(raw) ? raw : 0;
    return {
      id: spec.id,
      label: spec.label,
      target: spec.target,
      progress: Math.max(0, Math.min(spec.target, value)),
    };
  });
}

/** True once every objective for the day has reached its target. */
export function allDailyComplete(
  specs: readonly DailyObjectiveSpec[],
  progress: DailyProgress,
): boolean {
  if (specs.length === 0) return false;
  return specs.every((spec) => {
    const raw = progress[spec.metric];
    const value = typeof raw === 'number' && Number.isFinite(raw) ? raw : 0;
    return value >= spec.target;
  });
}
