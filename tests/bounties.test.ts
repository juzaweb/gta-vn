import { afterEach, describe, expect, it } from 'vitest';
import { BOUNTY, PLAYER } from '../shared/config';
import { ProfileStore } from '../server/persistence';
import { GameRoom } from '../server/room';
import type { PlayerConnection, ServerPlayer } from '../server/room';

const TOKEN_A = 'aaaaaaaaaaaaaaaaaaaa';
const TOKEN_B = 'bbbbbbbbbbbbbbbbbbbb';
const TOKEN_C = 'cccccccccccccccccccc';

function fakeConn(): PlayerConnection {
  return { send: (_data: string) => {}, close: () => {} };
}

/** Records everything the server pushes to one client. */
function recordingConn(): { conn: PlayerConnection; messages: unknown[] } {
  const messages: unknown[] = [];
  return {
    conn: {
      send: (data: string) => {
        messages.push(JSON.parse(data));
      },
      close: () => {},
    },
    messages,
  };
}

interface Harness {
  room: GameRoom;
  store: ProfileStore;
  clock: number;
  advance(seconds: number): void;
}

function harness(): Harness {
  const store = new ProfileStore(':memory:');
  let clock = 1000;
  const room = new GameRoom(store, () => clock);
  const h: Harness = {
    room,
    store,
    get clock() {
      return clock;
    },
    set clock(value: number) {
      clock = value;
    },
    advance(seconds: number) {
      let left = seconds;
      let guard = 0;
      while (left > 1e-9 && guard++ < 100_000) {
        const step = Math.min(0.25, left);
        clock += step;
        room.tick();
        left -= step;
      }
    },
  };
  return h;
}

function boardOf(room: GameRoom) {
  return room.city.pois.find((poi) => poi.kind === 'bounty')!;
}

/** Spawns a player standing on the bounty board with enough money to fund a contract. */
function placeAtBoard(h: Harness, token: string, name: string): ServerPlayer {
  const player = h.room.addPlayer(fakeConn(), token, name);
  const board = boardOf(h.room);
  player.move.x = board.x;
  player.move.z = board.z;
  player.money = 2000;
  return player;
}

let openStore: ProfileStore | null = null;

afterEach(() => {
  openStore?.close();
  openStore = null;
});

/** Two players plus a hunter, all alive and apart, with `placer` on the board. */
function trio(): { h: Harness; placer: ServerPlayer; target: ServerPlayer } {
  const h = harness();
  openStore = h.store;
  const placer = placeAtBoard(h, TOKEN_A, 'Placer');
  const target = h.room.addPlayer(fakeConn(), TOKEN_B, 'Biker');
  return { h, placer, target };
}

function fund(h: Harness, placer: ServerPlayer, target: ServerPlayer, amount = 800): void {
  h.room.handleChat(placer, `/santlung ${target.name} ${amount}`);
  h.advance(0.05);
}

/** Places the hunter 4 m north of the victim and fires until they drop. */
function shootToDeath(h: Harness, hunter: ServerPlayer, victim: ServerPlayer): void {
  hunter.move.x = victim.move.x;
  hunter.move.z = victim.move.z + 4;
  hunter.move.yaw = 0;
  victim.move.yaw = 0;
  for (let i = 0; i < 8 && !victim.dead; i++) {
    h.room.handleShoot(hunter, 0, 0);
    h.advance(0.4);
  }
}

describe('bounty manager', () => {
  it('escrows the placer money and notifies the target', () => {
    const { h, placer, target } = trio();
    const watcher = recordingConn();
    h.room.addPlayer(watcher.conn, TOKEN_C, 'Watcher');
    fund(h, placer, target);

    expect(placer.money).toBe(2000 - 800);
    expect(h.room.bounties.hasBounty(target.id)).toBe(true);
    expect(h.room.events.some((event) => event.k === 'event_msg' && event.text.includes('$800'))).toBe(
      true,
    );
    expect(h.room.events.some((event) => event.k === 'notice' && event.id === target.id)).toBe(true);
    // The command itself is never echoed to the public chat channel.
    const chatMessages = watcher.messages.filter(
      (message) => (message as { t?: string }).t === 'chat',
    );
    expect(chatMessages).toHaveLength(0);
  });

  it('rejects bad amounts, self targeting and offline names without charging', () => {
    const { h, placer, target } = trio();
    h.room.handleChat(placer, `/santlung ${target.name} ${BOUNTY.minAmount - 1}`);
    h.advance(1);
    h.room.handleChat(placer, `/santlung ${target.name} ${BOUNTY.maxAmount + 1}`);
    h.advance(1);
    h.room.handleChat(placer, `/santlung ${placer.name} 500`);
    h.advance(1);
    h.room.handleChat(placer, '/santlung NobodyOnline 500');
    h.advance(1);
    h.room.handleChat(placer, '/santlung Biker 500.5');

    expect(placer.money).toBe(2000);
    expect(h.room.bounties.hasBounty(target.id)).toBe(false);
  });

  it('requires the placer to stand on the board and be on foot', () => {
    const { h, placer, target } = trio();
    placer.move.x += 40;
    placer.move.z += 40;
    h.room.handleChat(placer, `/santlung ${target.name} 500`);
    expect(placer.money).toBe(2000);
    expect(h.room.bounties.hasBounty(target.id)).toBe(false);

    const board = boardOf(h.room);
    placer.move.x = board.x;
    placer.move.z = board.z;
    const car = [...h.room.vehicles.values()].find((vehicle) => !vehicle.heli)!;
    placer.vehicleId = car.id;
    h.advance(1);
    h.room.handleChat(placer, `/santlung ${target.name} 500`);
    expect(h.room.bounties.hasBounty(target.id)).toBe(false);
    placer.vehicleId = null;
  });

  it('enforces one contract per placer and one per target', () => {
    const { h, placer, target } = trio();
    const other = placeAtBoard(h, TOKEN_C, 'Other');
    fund(h, placer, target);

    // The same placer cannot fund a second contract right away.
    h.advance(1);
    h.room.handleChat(placer, `/santlung ${other.name} 500`);
    expect(h.room.bounties.hasBounty(other.id)).toBe(false);

    // Nobody else can hunt an already-hunted target.
    h.room.handleChat(other, `/santlung ${target.name} 500`);
    expect(other.money).toBe(2000);
  });

  it('tracks the target position in every snapshot', () => {
    const { h, placer, target } = trio();
    fund(h, placer, target);
    target.move.x = 123.45;
    target.move.z = -67.89;

    const rows = h.room.snapshotFor(placer).bounties ?? [];
    const row = rows.find((entry) => entry.targetId === target.id);
    expect(row).toBeDefined();
    expect(row!.x).toBeCloseTo(123.45, 1);
    expect(row!.z).toBeCloseTo(-67.89, 1);
    expect(row!.amount).toBe(800);
    expect(row!.timeLeft).toBeGreaterThan(0);
    expect(row!.mine).toBe(true);
    expect(h.room.snapshotFor(target).bounties?.[0].mine).not.toBe(true);
  });

  it('pays the hunter and skips the extra wanted star', () => {
    const { h, placer, target } = trio();
    const hunter = h.room.addPlayer(fakeConn(), TOKEN_C, 'Hunter');
    fund(h, placer, target);

    const before = hunter.money;
    shootToDeath(h, hunter, target);

    expect(target.dead).toBe(true);
    expect(hunter.money).toBe(before + PLAYER.killReward + 800);
    // Only the "shooting at someone" star remains; the kill itself adds none.
    expect(hunter.wanted).toBe(1);
    expect(h.room.bounties.hasBounty(target.id)).toBe(false);
    expect(
      h.room.events.some(
        (event) => event.k === 'event_msg' && event.text.includes('Hunter') && event.text.includes('$800'),
      ),
    ).toBe(true);
    // The placer never gets the escrow back on a successful contract.
    expect(placer.money).toBe(2000 - 800);
  });

  it('still adds a star for an ordinary kill', () => {
    const { h, placer, target } = trio();
    const hunter = h.room.addPlayer(fakeConn(), TOKEN_C, 'Hunter');
    fund(h, placer, target);

    // A bounty exists for `target`; kill a different, un-hunted player instead.
    const innocent = h.room.addPlayer(fakeConn(), 'dddddddddddddddddddd', 'Innocent');
    shootToDeath(h, hunter, innocent);

    expect(innocent.dead).toBe(true);
    expect(hunter.wanted).toBe(2);
    expect(h.room.bounties.hasBounty(target.id)).toBe(true);
  });

  it('does not pay out when a cop kills the target', () => {
    const { h, placer, target } = trio();
    fund(h, placer, target);
    const stalker = h.room.addPlayer(fakeConn(), TOKEN_C, 'Stalker');
    const before = stalker.money;

    h.room.damageFromCop(-7, target, 10_000, 0);
    expect(target.dead).toBe(true);
    expect(h.room.bounties.hasBounty(target.id)).toBe(true);
    expect(stalker.money).toBe(before);
  });

  it('refunds the placer when the contract expires', () => {
    const { h, placer, target } = trio();
    fund(h, placer, target);
    expect(placer.money).toBe(1200);
    h.advance(BOUNTY.durationSec + 2);

    expect(h.room.bounties.hasBounty(target.id)).toBe(false);
    expect(placer.money).toBe(2000);
  });

  it('cancels the contract and refunds when the target disconnects', () => {
    const { h, placer, target } = trio();
    fund(h, placer, target);
    h.room.removePlayer(target.id);

    expect(h.room.bounties.hasBounty(target.id)).toBe(false);
    expect(placer.money).toBe(2000);
  });

  it('refunds into the stored profile when the placer is offline', () => {
    const { h, placer, target } = trio();
    fund(h, placer, target);
    h.room.removePlayer(placer.id);

    h.advance(BOUNTY.durationSec + 2);
    const stored = h.store.load(TOKEN_A, 'Placer');
    expect(stored.money).toBe(2000);
  });

  it('accepts names that contain spaces', () => {
    const h = harness();
    openStore = h.store;
    const placer = placeAtBoard(h, TOKEN_A, 'Placer');
    const target = h.room.addPlayer(fakeConn(), TOKEN_B, 'Biker Béo');

    h.room.handleChat(placer, `/santlung ${target.name} 600`);
    expect(h.room.bounties.hasBounty(target.id)).toBe(true);
    expect(placer.money).toBe(2000 - 600);
  });

  it('lists active contracts at the board on interact', () => {
    const { h, placer, target } = trio();
    fund(h, placer, target);
    const board = boardOf(h.room);
    const visitor = h.room.addPlayer(fakeConn(), TOKEN_C, 'Visitor');
    visitor.move.x = board.x;
    visitor.move.z = board.z;
    h.room.handleInteract(visitor);

    expect(
      h.room.events.some(
        (event) => event.k === 'notice' && event.id === visitor.id && event.text.includes('Biker'),
      ),
    ).toBe(true);
  });
});
