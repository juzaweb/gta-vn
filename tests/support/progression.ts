import { ACHIEVEMENTS, rpForLevel } from '../../shared/achievements';
import { PROGRESSION } from '../../shared/config';
import type { ProfileStore } from '../../server/persistence';

/**
 * Seeds a player at the level cap with every achievement already unlocked, so
 * gameplay tests that assert exact money see no level-up or achievement payouts.
 * Call this before `GameRoom.addPlayer`, which loads progression by token.
 */
export function seedMaxProgression(store: ProfileStore, token: string): void {
  const level = PROGRESSION.maxLevel;
  store.saveProgression({ token, rp: rpForLevel(level), level, counters: {} });
  for (const spec of ACHIEVEMENTS) store.unlockAchievement(token, spec.id);
}

/** Seeds a specific level with no achievements unlocked (for unlock/gate tests). */
export function seedProgressionLevel(
  store: ProfileStore,
  token: string,
  level: number,
): void {
  store.saveProgression({ token, rp: rpForLevel(level), level, counters: {} });
}
