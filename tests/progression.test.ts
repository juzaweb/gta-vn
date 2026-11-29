import { describe, expect, it } from 'vitest';
import {
  ACHIEVEMENTS,
  levelCashReward,
  levelForRp,
  rpForLevel,
  rpProgress,
  unlockedAchievements,
} from '../shared/achievements';
import { PROGRESSION } from '../shared/config';

describe('reputation level math', () => {
  it('starts at level 1 with zero RP', () => {
    expect(levelForRp(0)).toBe(1);
    expect(levelForRp(-50)).toBe(1);
    expect(rpForLevel(1)).toBe(0);
    expect(rpProgress(0)).toEqual({ level: 1, into: 0, span: PROGRESSION.rpBase });
  });

  it('levels up exactly at the RP threshold', () => {
    const firstThreshold = rpForLevel(2);
    expect(firstThreshold).toBe(PROGRESSION.rpBase);
    expect(levelForRp(firstThreshold - 1)).toBe(1);
    expect(levelForRp(firstThreshold)).toBe(2);
    expect(rpProgress(firstThreshold)).toEqual({
      level: 2,
      into: 0,
      span: PROGRESSION.rpBase + PROGRESSION.rpPerLevel,
    });
  });

  it('clamps at the maximum level and never loses RP', () => {
    const maxXp = rpForLevel(PROGRESSION.maxLevel);
    expect(levelForRp(maxXp)).toBe(PROGRESSION.maxLevel);
    expect(levelForRp(maxXp + 500_000)).toBe(PROGRESSION.maxLevel);
    expect(rpProgress(maxXp + 1)).toEqual({
      level: PROGRESSION.maxLevel,
      into: 0,
      span: 0,
    });
  });

  it('rpForLevel is monotonic and matches levelForRp at every boundary', () => {
    let previous = -1;
    for (let level = 1; level <= PROGRESSION.maxLevel; level++) {
      const rp = rpForLevel(level);
      expect(rp).toBeGreaterThanOrEqual(previous);
      expect(levelForRp(rp)).toBe(level);
      // One RP below the boundary still belongs to the previous level.
      if (level > 1) expect(levelForRp(rp - 1)).toBe(level - 1);
      previous = rp;
    }
  });

  it('pays a higher cash reward for higher levels', () => {
    expect(levelCashReward(1)).toBe(0);
    expect(levelCashReward(10)).toBeGreaterThan(levelCashReward(5));
    expect(levelCashReward(100)).toBeGreaterThan(levelCashReward(50));
  });
});

describe('achievement unlocking', () => {
  it('defines exactly 24 achievements with unique ids', () => {
    expect(ACHIEVEMENTS).toHaveLength(24);
    expect(new Set(ACHIEVEMENTS.map((a) => a.id)).size).toBe(24);
  });

  it('returns only newly crossed thresholds', () => {
    const fresh = unlockedAchievements({ playerKills: 10 }, 1);
    expect(fresh.map((a) => a.id)).toEqual(['kill_10']);

    const withKills = unlockedAchievements({ playerKills: 60 }, 1);
    expect(withKills.map((a) => a.id)).toEqual(['kill_10', 'kill_50']);

    // Marking kill_10 as already unlocked leaves only kill_50.
    const remaining = unlockedAchievements({ playerKills: 60 }, 1, new Set(['kill_10']));
    expect(remaining.map((a) => a.id)).toEqual(['kill_50']);
  });

  it('treats missing metrics as zero and level as the derived level', () => {
    expect(unlockedAchievements({}, 1)).toEqual([]);
    const levelUnlocks = unlockedAchievements({}, 10);
    expect(levelUnlocks.map((a) => a.id)).toContain('lvl_10');
    expect(levelUnlocks.map((a) => a.id)).not.toContain('lvl_25');
  });
});
