import { describe, expect, it } from 'vitest';
import { CASINO } from '../shared/config';
import type { CasinoMessage, GameEvent } from '../shared/protocol';
import { CasinoManager, rollReel, slotMultiplier, slotPayout } from '../server/casino';
import type { CasinoBridge, CasinoPlayer } from '../server/casino';

function sequence(values: number[]): () => number {
  let index = 0;
  return () => values[index++] ?? 0;
}

function makePlayer(overrides: Partial<CasinoPlayer> = {}): CasinoPlayer {
  return {
    id: 1,
    name: 'Tay Chơi',
    money: 5000,
    chips: 1000,
    dead: false,
    vehicleId: null,
    ...overrides,
  };
}

interface Harness {
  manager: CasinoManager;
  player: CasinoPlayer;
  messages: string[];
  broadcasts: string[];
  events: GameEvent[];
  saves: { count: number };
  handle(message: CasinoMessage, options?: { now?: number; atCasino?: boolean }): void;
}

function harness(randomValues: number[], player = makePlayer()): Harness {
  const manager = new CasinoManager(sequence(randomValues));
  const messages: string[] = [];
  const broadcasts: string[] = [];
  const events: GameEvent[] = [];
  const saves = { count: 0 };
  const bridge: CasinoBridge = {
    notify: (_playerId, text) => messages.push(text),
    broadcastEventMsg: (text) => broadcasts.push(text),
    savePlayer: () => {
      saves.count += 1;
    },
    events,
  };
  const handle = (
    message: CasinoMessage,
    options: { now?: number; atCasino?: boolean } = {},
  ): void => {
    manager.handle(
      player,
      message,
      { now: options.now ?? 0, atCasino: options.atCasino ?? true },
      bridge,
    );
  };
  return { manager, player, messages, broadcasts, events, saves, handle };
}

const slots = (stake: number): CasinoMessage => ({ t: 'casino', action: 'slots', stake });
const buy = (amount: number): CasinoMessage => ({ t: 'casino', action: 'buy', amount });
const cashout = (amount: number): CasinoMessage => ({ t: 'casino', action: 'cashout', amount });
const redblack = (stake: number, color: 'red' | 'black'): CasinoMessage => ({
  t: 'casino',
  action: 'redblack',
  stake,
  color,
});

describe('casino slot paytable', () => {
  it('weights the rare seven at the top of the reel range', () => {
    expect(rollReel(() => 0)).toBe(0);
    expect(rollReel(() => 0.99)).toBe(6);
    expect(rollReel(() => 0.2)).toBe(1);
    expect(rollReel(() => 0.59)).toBe(3);
  });

  it('scores triple seven, triple, two sevens, pair and miss in that order', () => {
    expect(slotMultiplier([6, 6, 6])).toBe(CASINO.payouts.tripleSeven);
    expect(slotMultiplier([0, 0, 0])).toBe(CASINO.payouts.tripleSame);
    expect(slotMultiplier([6, 6, 0])).toBe(CASINO.payouts.twoSevens);
    expect(slotMultiplier([6, 0, 6])).toBe(CASINO.payouts.twoSevens);
    expect(slotMultiplier([2, 2, 4])).toBe(CASINO.payouts.pair);
    expect(slotMultiplier([0, 1, 2])).toBe(CASINO.payouts.miss);
  });

  it('caps a single payout and never goes negative', () => {
    expect(slotPayout(1000, CASINO.payouts.tripleSeven)).toBe(CASINO.maxPayout);
    expect(slotPayout(250, CASINO.payouts.tripleSeven)).toBe(3750);
    expect(slotPayout(100, 0)).toBe(0);
    expect(slotPayout(100, -3)).toBe(0);
  });
});

describe('casino wallet cap', () => {
  it('refuses a bet whose best-case win would overflow maxChips', () => {
    const h = harness([0.99, 0.99, 0.99], makePlayer({ chips: CASINO.maxChips - 100 }));
    h.handle(slots(250));
    expect(h.player.chips).toBe(CASINO.maxChips - 100);
    expect(h.events).toHaveLength(0);
    expect(h.saves.count).toBe(0);
    expect(h.messages[0]).toContain('đầy');
  });

  it('credits the full win when the wallet has room', () => {
    const h = harness([0.99, 0.99, 0.99]);
    h.handle(slots(250));
    expect(h.player.chips).toBe(1000 - 250 + 3750);
  });
});

describe('casino exchange', () => {
  it('buys and cashes out chips 1:1 and saves exactly once per action', () => {
    const h = harness([]);
    h.handle(buy(500));
    expect(h.player.money).toBe(4500);
    expect(h.player.chips).toBe(1500);
    expect(h.saves.count).toBe(1);

    h.handle(cashout(1000), { now: 2 });
    expect(h.player.money).toBe(5500);
    expect(h.player.chips).toBe(500);
    expect(h.saves.count).toBe(2);
  });

  it('rejects exchange when money or chips are short, or the wallet would overflow', () => {
    const broke = harness([], makePlayer({ money: 99, chips: 0 }));
    broke.handle(buy(100));
    expect(broke.player.money).toBe(99);
    expect(broke.saves.count).toBe(0);

    const empty = harness([], makePlayer({ chips: 0 }));
    empty.handle(cashout(100));
    expect(empty.player.chips).toBe(0);
    expect(empty.saves.count).toBe(0);

    const full = harness([], makePlayer({ money: 10_000, chips: CASINO.maxChips - 50 }));
    full.handle(buy(100));
    expect(full.player.chips).toBe(CASINO.maxChips - 50);
    expect(full.saves.count).toBe(0);
  });

  it('rejects amounts and stakes outside the whitelist', () => {
    const h = harness([]);
    h.handle(buy(123));
    h.handle(cashout(-100));
    h.handle(slots(75));
    h.handle(redblack(1, 'red'));
    expect(h.player.money).toBe(5000);
    expect(h.player.chips).toBe(1000);
    expect(h.saves.count).toBe(0);
    expect(h.messages.every((text) => text.includes('không hợp lệ'))).toBe(true);
  });
});

describe('casino slot spins', () => {
  it('pays a triple seven, emits one result and broadcasts the jackpot', () => {
    const h = harness([0.99, 0.99, 0.99]);
    h.handle(slots(250));
    expect(h.player.chips).toBe(1000 - 250 + 3750);
    expect(h.saves.count).toBe(1);
    expect(h.events).toHaveLength(1);
    const event = h.events[0];
    expect(event.k).toBe('casino_result');
    if (event.k === 'casino_result') {
      expect(event.game).toBe('slots');
      expect(event.stake).toBe(250);
      expect(event.payout).toBe(3750);
      expect(event.reels).toEqual([6, 6, 6]);
    }
    expect(h.broadcasts).toHaveLength(1);
    expect(h.broadcasts[0]).toContain('jackpot');
  });

  it('pays triple same at x5 without a jackpot broadcast', () => {
    const h = harness([0.1, 0.1, 0.1]);
    h.handle(slots(100));
    expect(h.player.chips).toBe(1000 - 100 + 500);
    expect(h.broadcasts).toHaveLength(0);
  });

  it('pays exactly two sevens at x3', () => {
    const h = harness([0.96, 0.96, 0.1]);
    h.handle(slots(100));
    expect(h.player.chips).toBe(1000 - 100 + 300);
  });

  it('pays a pair at x2 and loses the stake on a miss', () => {
    const pair = harness([0.1, 0.1, 0.3]);
    pair.handle(slots(100));
    expect(pair.player.chips).toBe(1000 - 100 + 200);

    const miss = harness([0.1, 0.3, 0.5]);
    miss.handle(slots(100));
    expect(miss.player.chips).toBe(900);
    const event = miss.events[0];
    if (event.k === 'casino_result') expect(event.payout).toBe(0);
  });

  it('rejects a spin when the wallet cannot cover the stake', () => {
    const h = harness([], makePlayer({ chips: 49 }));
    h.handle(slots(50));
    expect(h.player.chips).toBe(49);
    expect(h.saves.count).toBe(0);
    expect(h.events).toHaveLength(0);
  });

  it('broadcasts only payouts at or above the jackpot threshold', () => {
    const below = harness([0.1, 0.1, 0.1]);
    below.handle(slots(100));
    expect(below.events[0].k === 'casino_result' && below.events[0].payout).toBe(500);
    expect(below.broadcasts).toHaveLength(0);

    const above = harness([0.1, 0.1, 0.1]);
    above.handle(slots(250));
    expect(above.events[0].k === 'casino_result' && above.events[0].payout).toBe(1250);
    expect(above.broadcasts).toHaveLength(1);
  });
});

describe('casino roulette', () => {
  it('pays red on odd numbers and black on even non-zero numbers', () => {
    const red = harness([1.5 / CASINO.wheelSlots]);
    red.handle(redblack(100, 'red'));
    expect(red.player.chips).toBe(1000 - 100 + 200);
    const redEvent = red.events[0];
    if (redEvent.k === 'casino_result') {
      expect(redEvent.number).toBe(1);
      expect(redEvent.color).toBe('red');
      expect(redEvent.payout).toBe(200);
    }

    const black = harness([2.5 / CASINO.wheelSlots]);
    black.handle(redblack(100, 'black'));
    expect(black.player.chips).toBe(1000 - 100 + 200);
  });

  it('makes zero a house win for both colours', () => {
    const black = harness([0.5 / CASINO.wheelSlots]);
    black.handle(redblack(100, 'black'));
    expect(black.player.chips).toBe(900);
    const event = black.events[0];
    if (event.k === 'casino_result') {
      expect(event.number).toBe(0);
      expect(event.payout).toBe(0);
    }

    const red = harness([0.5 / CASINO.wheelSlots]);
    red.handle(redblack(100, 'red'));
    expect(red.player.chips).toBe(900);
  });
});

describe('casino guards', () => {
  it('blocks actions away from the casino, while dead or inside a vehicle', () => {
    const away = harness([0.99, 0.99, 0.99]);
    away.handle(slots(100), { atCasino: false });
    expect(away.player.chips).toBe(1000);
    expect(away.saves.count).toBe(0);
    expect(away.messages[0]).toContain('Casino');

    const dead = harness([], makePlayer({ dead: true }));
    dead.handle(buy(100));
    expect(dead.player.money).toBe(5000);

    const driving = harness([], makePlayer({ vehicleId: 7 }));
    driving.handle(buy(100));
    expect(driving.player.money).toBe(5000);
  });

  it('enforces the roll cooldown and clears it on tick', () => {
    const h = harness([0.1, 0.1, 0.1, 0.1, 0.1, 0.1]);
    h.handle(slots(100), { now: 100 });
    expect(h.saves.count).toBe(1);
    h.handle(slots(100), { now: 100.5 });
    expect(h.saves.count).toBe(1);
    expect(h.messages.some((text) => text.includes('quá nhanh'))).toBe(true);

    h.manager.tick(101);
    h.handle(slots(100), { now: 101 });
    expect(h.saves.count).toBe(2);
  });

  it('keeps the cooldown map bounded', () => {
    const h = harness([]);
    for (let id = 1; id <= 80; id++) {
      h.manager.handle(
        makePlayer({ id }),
        buy(100),
        { now: 0, atCasino: true },
        {
          notify: () => {},
          broadcastEventMsg: () => {},
          savePlayer: () => {},
          events: [],
        },
      );
    }
    h.manager.tick(0);
    expect((h.manager as unknown as { cooldowns: Map<number, number> }).cooldowns.size).toBe(64);
  });
});
