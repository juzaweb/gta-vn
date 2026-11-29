import { afterEach, describe, expect, it } from 'vitest';
import { HEISTS } from '../shared/config';
import type { HeistSnapshot } from '../shared/protocol';
import { ProfileStore } from '../server/persistence';
import { GameRoom } from '../server/room';
import type { PlayerConnection, ServerPlayer } from '../server/room';
import { seedMaxProgression } from './support/progression';

const TOKEN_A = 'aaaaaaaaaaaaaaaaaaaa';
const TOKEN_B = 'bbbbbbbbbbbbbbbbbbbb';

function fakeConn(): PlayerConnection {
  return { send: (_data: string) => {}, close: () => {} };
}

interface Harness {
  room: GameRoom;
  store: ProfileStore;
  advance(seconds: number): void;
  skip(seconds: number): void;
}

function harness(): Harness {
  const store = new ProfileStore(':memory:');
  let clock = 1000;
  const room = new GameRoom(store, () => clock);
  // The vault needs a high enough level; seed the cap so legacy assertions that
  // check exact payouts are not disturbed by level-up cash.
  seedMaxProgression(store, TOKEN_A);
  seedMaxProgression(store, TOKEN_B);
  const advance = (seconds: number): void => {
    let left = seconds;
    let guard = 0;
    while (left > 1e-9 && guard++ < 100_000) {
      const step = Math.min(0.25, left);
      clock += step;
      room.tick();
      left -= step;
    }
  };
  return { room, store, advance, skip: (seconds: number) => (clock += seconds) };
}

function heistOf(room: GameRoom, player: ServerPlayer): HeistSnapshot | undefined {
  return room.snapshotFor(player).self.heist;
}

function bankOf(room: GameRoom) {
  return room.city.pois.find((poi) => poi.kind === 'bank')!;
}

function startSolo(h: Harness, token = TOKEN_A, name = 'Driller') {
  const player = h.room.addPlayer(fakeConn(), token, name);
  const bank = bankOf(h.room);
  player.move.x = bank.x;
  player.move.z = bank.z;
  h.room.handleInteract(player);
  return player;
}

/** Drills through every overheat lock until the vault opens. */
function reachLoot(h: Harness, player: ServerPlayer): HeistSnapshot {
  const start = heistOf(h.room, player);
  expect(start?.stage).toBe('drill');
  player.move.x = start!.x;
  player.move.z = start!.z;
  h.room.handleInteract(player);

  let snapshot = heistOf(h.room, player)!;
  let lastOverheat = 0;
  let guard = 0;
  while (snapshot && snapshot.stage === 'drill' && guard++ < 5000) {
    h.advance(0.25);
    snapshot = heistOf(h.room, player)!;
    if (!snapshot) break;
    if (lastOverheat > 0 && snapshot.overheat === 0) h.room.handleInteract(player);
    lastOverheat = snapshot.overheat;
  }
  return snapshot;
}

function fillBags(h: Harness, player: ServerPlayer, count: number): void {
  for (let i = 0; i < count; i++) {
    h.advance(0.6);
    h.room.handleInteract(player);
  }
}

/** Tanks police damage in tests so the heist itself is the only failure source. */
function makeTank(player: ServerPlayer): void {
  player.armor = 1_000_000;
}

let openStore: ProfileStore | null = null;

afterEach(() => {
  openStore?.close();
  openStore = null;
});

describe('bank heist state machine', () => {
  it('drills with heat, overheats, and raises the alarm at 35% before opening the vault', () => {
    const h = harness();
    openStore = h.store;
    const player = startSolo(h);
    makeTank(player);

    const start = heistOf(h.room, player)!;
    expect(start.objective).toBe('drill');
    expect(start.participants).toBe(1);

    player.move.x = start.x;
    player.move.z = start.z;
    h.room.handleInteract(player);

    let snapshot = heistOf(h.room, player)!;
    let lastOverheat = 0;
    let sawOverheat = false;
    let alarmProgress = -1;
    let guard = 0;
    while (snapshot && snapshot.stage === 'drill' && guard++ < 5000) {
      h.advance(0.25);
      snapshot = heistOf(h.room, player)!;
      if (!snapshot) break;
      if (snapshot.overheat > 0) sawOverheat = true;
      if (alarmProgress < 0 && snapshot.alarm) alarmProgress = snapshot.progress;
      if (lastOverheat > 0 && snapshot.overheat === 0) h.room.handleInteract(player);
      lastOverheat = snapshot.overheat;
    }

    expect(sawOverheat).toBe(true);
    expect(alarmProgress).toBeGreaterThanOrEqual(HEISTS.alarmAtProgress);
    expect(alarmProgress).toBeLessThan(HEISTS.alarmAtProgress + 0.05);
    expect(snapshot?.stage).toBe('loot');
    expect(snapshot?.progress).toBe(1);
    expect(player.wanted).toBeGreaterThanOrEqual(HEISTS.vaultStars);
  });

  it('lets teammates join during the drill and caps the crew size', () => {
    const h = harness();
    openStore = h.store;
    const leader = startSolo(h);
    makeTank(leader);

    const mate = h.room.addPlayer(fakeConn(), TOKEN_B, 'Wheelman');
    makeTank(mate);
    const bank = bankOf(h.room);
    mate.move.x = bank.x;
    mate.move.z = bank.z;
    h.room.handleInteract(mate);

    expect(heistOf(h.room, leader)?.participants).toBe(2);
    expect(heistOf(h.room, mate)?.participants).toBe(2);
    expect(h.room.heists.isParticipant(mate.id)).toBe(true);
  });

  it('loots bags, slows the carrier, and only ends looting at the bank gate', () => {
    const h = harness();
    openStore = h.store;
    const player = startSolo(h);
    makeTank(player);

    let snapshot = reachLoot(h, player);
    expect(snapshot.stage).toBe('loot');

    fillBags(h, player, HEISTS.maxBagsPerPlayer);
    snapshot = heistOf(h.room, player)!;
    expect(snapshot.bags).toBe(HEISTS.maxBagsPerPlayer);
    expect(snapshot.bagValue).toBeGreaterThanOrEqual(HEISTS.lootBagMin * HEISTS.maxBagsPerPlayer);
    expect(snapshot.bagValue).toBeLessThanOrEqual(HEISTS.lootBagMax * HEISTS.maxBagsPerPlayer);
    expect(h.room.heists.speedMultiplier(player.id)).toBeCloseTo(
      HEISTS.bagSlowFactor ** HEISTS.maxBagsPerPlayer,
      6,
    );

    // Pressing E inside the vault while full never opens the escape early.
    h.advance(0.6);
    h.room.handleInteract(player);
    expect(heistOf(h.room, player)?.stage).toBe('loot');

    player.move.x = snapshot.bankX + 4.5;
    player.move.z = snapshot.bankZ;
    h.room.handleInteract(player);
    snapshot = heistOf(h.room, player)!;
    expect(snapshot.stage).toBe('escape');
    expect(snapshot.objective).toBe('deliver');
    expect(h.room.heists.speedMultiplier(player.id)).toBeCloseTo(
      HEISTS.bagSlowFactor ** HEISTS.maxBagsPerPlayer,
      6,
    );
  });

  it('pays every participant exactly once at the fence', () => {
    const h = harness();
    openStore = h.store;
    const player = startSolo(h);
    makeTank(player);

    let snapshot = reachLoot(h, player);
    fillBags(h, player, 2);
    snapshot = heistOf(h.room, player)!;
    player.move.x = snapshot.bankX + 4.5;
    player.move.z = snapshot.bankZ;
    h.room.handleInteract(player);
    snapshot = heistOf(h.room, player)!;
    expect(snapshot.stage).toBe('escape');

    const payout = snapshot.bagValue + HEISTS.completionBonus;
    player.wanted = 0;
    player.evading = false;
    player.evadeTimer = 0;
    const before = player.money;
    player.move.x = snapshot.x;
    player.move.z = snapshot.z;

    h.advance(0.25);
    expect(player.money).toBe(before + payout);
    expect(heistOf(h.room, player)).toBeUndefined();

    h.advance(1);
    expect(player.money).toBe(before + payout);
    expect(
      h.room.events.some(
        (event) => event.k === 'event_msg' && event.text.includes('Phi vụ thành công'),
      ),
    ).toBe(true);
  });

  it('drops a dead participant loot for a teammate to pick up', () => {
    const h = harness();
    openStore = h.store;
    const leader = startSolo(h);
    makeTank(leader);

    const mate = h.room.addPlayer(fakeConn(), TOKEN_B, 'Bagman');
    makeTank(mate);
    const bank = bankOf(h.room);
    mate.move.x = bank.x;
    mate.move.z = bank.z;
    h.room.handleInteract(mate);

    const loot = reachLoot(h, leader);
    expect(loot.stage).toBe('loot');
    expect(heistOf(h.room, mate)?.stage).toBe('loot');

    fillBags(h, leader, 2);
    const carried = heistOf(h.room, leader)!;
    expect(carried.bags).toBe(2);

    leader.armor = 0;
    h.room.damageFromCop(-1, leader, 500, 0);
    expect(leader.dead).toBe(true);
    expect(heistOf(h.room, leader)?.bags).toBe(0);

    const mateSnapshot = heistOf(h.room, mate)!;
    expect(mateSnapshot.drop).toBeDefined();

    mate.move.x = leader.move.x;
    mate.move.z = leader.move.z;
    h.room.handleInteract(mate);
    expect(heistOf(h.room, mate)?.bags).toBe(2);
    expect(h.room.heists.isParticipant(mate.id)).toBe(true);
  });

  it('fails the heist when the escape timer runs out and enforces the cooldown', () => {
    const h = harness();
    openStore = h.store;
    const player = startSolo(h);
    makeTank(player);

    let snapshot = reachLoot(h, player);
    player.move.x = snapshot.bankX + 4.5;
    player.move.z = snapshot.bankZ;
    h.room.handleInteract(player);
    snapshot = heistOf(h.room, player)!;
    expect(snapshot.stage).toBe('escape');

    h.advance(HEISTS.escapeDurationSec + 1);
    expect(heistOf(h.room, player)).toBeUndefined();
    expect(
      h.room.events.some((event) => event.k === 'event_msg' && event.text.includes('thất bại')),
    ).toBe(true);

    player.wanted = 0;
    player.evading = false;
    player.evadeTimer = 0;
    player.move.x = snapshot.bankX;
    player.move.z = snapshot.bankZ;
    h.room.handleInteract(player);
    expect(heistOf(h.room, player)).toBeUndefined();

    h.skip(HEISTS.cooldownSec + 1);
    h.room.handleInteract(player);
    expect(heistOf(h.room, player)?.stage).toBe('drill');
  });

  it('rejects starting a heist while wanted or while another mission is active', () => {
    const h = harness();
    openStore = h.store;
    const player = h.room.addPlayer(fakeConn(), TOKEN_A, 'Wanted');
    const bank = bankOf(h.room);
    player.move.x = bank.x;
    player.move.z = bank.z;
    player.wanted = 2;
    h.room.handleInteract(player);
    expect(heistOf(h.room, player)).toBeUndefined();

    player.wanted = 0;
    const robbery = h.room.city.pois.find((poi) => poi.kind === 'robbery')!;
    player.move.x = robbery.x;
    player.move.z = robbery.z;
    h.room.handleInteract(player);
    expect(h.room.missions.hasActive(player.id)).toBe(true);

    player.move.x = bank.x;
    player.move.z = bank.z;
    h.room.handleInteract(player);
    expect(heistOf(h.room, player)).toBeUndefined();
  });

  it('cancels a participant from the heist and reports failure to the city', () => {
    const h = harness();
    openStore = h.store;
    const player = startSolo(h);
    makeTank(player);
    expect(h.room.heists.isParticipant(player.id)).toBe(true);

    h.room.cancelHeist(player);
    expect(h.room.heists.isParticipant(player.id)).toBe(false);
    expect(heistOf(h.room, player)).toBeUndefined();
    expect(h.room.events.some((event) => event.k === 'event_msg')).toBe(true);
  });
});
