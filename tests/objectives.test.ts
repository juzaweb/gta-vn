import { describe, expect, it } from 'vitest';
import { PROGRESSION } from '../shared/config';
import {
  allDailyComplete,
  dailyObjectivesFor,
  dailyRows,
  utcDay,
} from '../shared/objectives';

describe('daily objectives determinism', () => {
  it('gives the same objectives for the same token and day', () => {
    const day = '2026-11-28';
    const first = dailyObjectivesFor('player-token-aaaa', day);
    const second = dailyObjectivesFor('player-token-aaaa', day);
    expect(second).toEqual(first);
    expect(first).toHaveLength(PROGRESSION.dailyCount);
  });

  it('gives a different set on a different day', () => {
    const token = 'player-token-aaaa';
    const today = dailyObjectivesFor(token, '2026-11-28');
    const tomorrow = dailyObjectivesFor(token, '2026-11-29');
    const shaped = (specs: typeof today) => specs.map((s) => `${s.metric}:${s.target}`).join('|');
    expect(shaped(tomorrow)).not.toBe(shaped(today));
  });

  it('gives different players different sets on the same day', () => {
    const day = '2026-11-28';
    const a = dailyObjectivesFor('player-token-aaaa', day);
    const b = dailyObjectivesFor('player-token-bbbb', day);
    const shaped = (specs: typeof a) => specs.map((s) => `${s.metric}:${s.target}`).join('|');
    expect(shaped(a)).not.toBe(shaped(b));
  });

  it('produces unique metrics and positive targets within the day', () => {
    const specs = dailyObjectivesFor('player-token-cccc', utcDay(Date.now()));
    const metrics = specs.map((s) => s.metric);
    expect(new Set(metrics).size).toBe(metrics.length);
    for (const spec of specs) {
      expect(spec.target).toBeGreaterThan(0);
      expect(spec.label.length).toBeGreaterThan(0);
    }
  });
});

describe('daily objective completion', () => {
  const specs = dailyObjectivesFor('player-token-dddd', '2026-11-28');

  it('never reports a completed bar above its target', () => {
    const progress = Object.fromEntries(specs.map((s) => [s.metric, s.target + 5]));
    const rows = dailyRows(specs, progress as never);
    for (const row of rows) expect(row.progress).toBe(row.target);
  });

  it('is complete only once every objective reaches its target', () => {
    const partial = Object.fromEntries(specs.map((s) => [s.metric, s.target]));
    expect(allDailyComplete(specs, partial as never)).toBe(true);

    const missing = { ...partial } as Record<string, number>;
    delete missing[specs[0].metric];
    expect(allDailyComplete(specs, missing as never)).toBe(false);
  });

  it('reports an empty day as incomplete', () => {
    expect(allDailyComplete([], {})).toBe(false);
  });
});
