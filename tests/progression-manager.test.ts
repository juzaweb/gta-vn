import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PROGRESSION, RP_HOURLY_CAPS, RP_REWARDS } from '../shared/config';
import { rpForLevel } from '../shared/achievements';
import type { ProgressionMessage } from '../shared/protocol';
import { ProfileStore } from '../server/persistence';
import { GameRoom } from '../server/room';
import type { PlayerConnection } from '../server/room';

const TOKEN = 'progression-token-aaaaaa';

function fakeConn(): PlayerConnection {
  return { send: () => {}, close: () => {} };
}

/** Captures every progression message the room pushes to one player. */
function trackingConnection(sink: ProgressionMessage[]): PlayerConnection {
  return {
    send: (data: string) => {
      const parsed = JSON.parse(data) as { t: string };
      if (parsed.t === 'progression') sink.push(parsed as ProgressionMessage);
    },
    close: () => {},
  };
}

let openStore: ProfileStore | null = null;
afterEach(() => {
  openStore?.close();
  openStore = null;
});

describe('ProgressionManager', () => {
  it('awards RP, bumps counters and pushes a progression message', () => {
    const store = new ProfileStore(':memory:');
    openStore = store;
    const room = new GameRoom(store, () => 1000);
    const sink: ProgressionMessage[] = [];
    const player = room.addPlayer(trackingConnection(sink), TOKEN, 'Rookie');

    room.awardRp(player.id, 'robbery', 'robberies');
    expect(room.progression.rpOf(player.id)).toBe(RP_REWARDS.robbery);

    const last = sink.at(-1)!;
    expect(last.t).toBe('progression');
    expect(last.rp).toBe(RP_REWARDS.robbery);
    expect(last.counters.robberies).toBe(1);
    expect(last.daily.length).toBe(PROGRESSION.dailyCount);
  });

  it('resolves several levels in one award and pays the combined cash', () => {
    const store = new ProfileStore(':memory:');
    openStore = store;
    const room = new GameRoom(store, () => 1000);
    const player = room.addPlayer(fakeConn(), TOKEN, 'Grinder');
    const moneyBefore = player.money;

    // Enough RP to skip straight past several levels in one grant.
    room.awardRp(player.id, 'robbery', undefined, rpForLevel(5));
    expect(room.progression.levelOf(player.id)).toBeGreaterThanOrEqual(5);
    expect(player.money).toBeGreaterThan(moneyBefore);
  });

  it('grants each achievement only once', () => {
    const store = new ProfileStore(':memory:');
    openStore = store;
    const room = new GameRoom(store, () => 1000);
    const player = room.addPlayer(fakeConn(), TOKEN, 'Killer');

    for (let i = 0; i < 12; i++) room.awardRp(player.id, 'playerKill', 'playerKills');
    expect(room.progression.unlockedIdsOf(player.id)).toContain('kill_10');
    // The threshold pays its RP once; bumping past it never re-unlocks.
    const rpAfter = room.progression.rpOf(player.id);
    expect(rpAfter).toBeGreaterThan(RP_REWARDS.playerKill * 12);
    room.awardRp(player.id, 'playerKill', 'playerKills');
    expect(room.progression.rpOf(player.id)).toBe(rpAfter + RP_REWARDS.playerKill);
    expect(room.progression.unlockedIdsOf(player.id).filter((id) => id === 'kill_10')).toHaveLength(1);
  });

  it('caps hourly cop kills so farming them cannot print RP', () => {
    const store = new ProfileStore(':memory:');
    openStore = store;
    const room = new GameRoom(store, () => 1000);
    const player = room.addPlayer(fakeConn(), TOKEN, 'CopHunter');

    let accepted = 0;
    for (let i = 0; i < RP_HOURLY_CAPS.copKill + 25; i++) {
      if (room.progression.consumeHourly(player.id, 'copKill', 1000)) accepted += 1;
    }
    expect(accepted).toBe(RP_HOURLY_CAPS.copKill);
  });

  it('persists RP and achievements across a store restart', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'gta-vn-progression-'));
    const file = path.join(dir, 'progression.db');
    try {
      const store = new ProfileStore(file);
      const room = new GameRoom(store, () => 1000);
      const player = room.addPlayer(fakeConn(), TOKEN, 'Persistent');
      room.awardRp(player.id, 'robbery', 'robberies');
      for (let i = 0; i < 10; i++) room.awardRp(player.id, 'playerKill', 'playerKills');
      const rp = room.progression.rpOf(player.id);
      room.removePlayer(player.id);
      expect(store.loadProgression(TOKEN).rp).toBe(rp);
      expect(store.listAchievements(TOKEN)).toContain('kill_10');
      store.close();

      const reopened = new ProfileStore(file);
      expect(reopened.loadProgression(TOKEN).rp).toBe(rp);
      expect(reopened.listAchievements(TOKEN)).toContain('kill_10');
      reopened.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rolls the daily block over when the UTC day changes', () => {
    const store = new ProfileStore(':memory:');
    openStore = store;
    let clock = 1000;
    const room = new GameRoom(store, () => clock);
    const player = room.addPlayer(fakeConn(), TOKEN, 'Daily');
    const before = room.progression.dailyFor(player.id);
    expect(before).toHaveLength(PROGRESSION.dailyCount);

    // Jump far past midnight UTC; the manager should rebuild the daily block.
    clock += 60 * 60 * 48;
    room.tick();
    const after = room.progression.dailyFor(player.id);
    expect(after).toHaveLength(PROGRESSION.dailyCount);
  });
});
