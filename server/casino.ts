import { CASINO } from '../shared/config';
import type { CasinoMessage, GameEvent } from '../shared/protocol';

export interface CasinoPlayer {
  id: number;
  name: string;
  money: number;
  chips: number;
  dead: boolean;
  vehicleId: number | null;
}

export interface CasinoContext {
  now: number;
  atCasino: boolean;
}

/** Minimal surface the manager needs from `GameRoom`; keeps persistence out of it. */
export interface CasinoBridge {
  notify(playerId: number, text: string, tone?: 'ok' | 'warn' | 'bad'): void;
  broadcastEventMsg(text: string, tone?: 'ok' | 'warn' | 'bad'): void;
  savePlayer(): void;
  events: GameEvent[];
}

export type ReelIndex = number;

/** Weighted reel result: index `0..6`, where `6` is the rare seven. */
export function rollReel(random: () => number): ReelIndex {
  const roll = random() * 100;
  let acc = 0;
  for (let i = 0; i < CASINO.reelWeights.length; i++) {
    acc += CASINO.reelWeights[i];
    if (roll < acc) return i;
  }
  return CASINO.reelWeights.length - 1;
}

/** Payout multiplier for three reels, branching from best to worst. */
export function slotMultiplier(reels: readonly [number, number, number]): number {
  const [a, b, c] = reels;
  if (a === b && b === c) {
    return a === 6 ? CASINO.payouts.tripleSeven : CASINO.payouts.tripleSame;
  }
  const sevens = (a === 6 ? 1 : 0) + (b === 6 ? 1 : 0) + (c === 6 ? 1 : 0);
  if (sevens === 2) return CASINO.payouts.twoSevens;
  if (a === b || a === c || b === c) return CASINO.payouts.pair;
  return CASINO.payouts.miss;
}

/** Gross slot return, capped so one lucky spin cannot mint a fortune. */
export function slotPayout(stake: number, multiplier: number): number {
  return Math.min(CASINO.maxPayout, Math.max(0, Math.round(stake * multiplier)));
}

function isExchangeAmount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && CASINO.exchangeAmounts.includes(value);
}

function isStake(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && CASINO.stakes.includes(value);
}

/**
 * Server-authoritative Lucky Seven casino: chip exchange, slot machine and
 * red/black roulette. RNG and balances never leave the server, and every
 * successful action persists the wallet in the same turn.
 */
export class CasinoManager {
  /** Player id → earliest time (seconds) the next action may run. */
  private readonly cooldowns = new Map<number, number>();

  constructor(private readonly random: () => number = Math.random) {}

  handle(
    player: CasinoPlayer,
    message: CasinoMessage,
    ctx: CasinoContext,
    bridge: CasinoBridge,
  ): void {
    if (!ctx.atCasino) {
      bridge.notify(player.id, 'Bạn cần đứng tại Casino Lucky Seven!', 'warn');
      return;
    }
    if (player.dead) {
      bridge.notify(player.id, 'Bạn đã gục, không thể chơi casino!', 'warn');
      return;
    }
    if (player.vehicleId !== null) {
      bridge.notify(player.id, 'Hãy xuống xe trước khi vào casino!', 'warn');
      return;
    }
    if (!this.validMessage(message)) {
      bridge.notify(player.id, 'Yêu cầu casino không hợp lệ!', 'bad');
      return;
    }
    if (ctx.now < (this.cooldowns.get(player.id) ?? 0)) {
      bridge.notify(player.id, 'Bạn thao tác quá nhanh, đợi một chút!', 'warn');
      return;
    }

    let ok = false;
    if (message.action === 'buy') {
      ok = this.buy(player, message.amount as number, bridge);
    } else if (message.action === 'cashout') {
      ok = this.cashout(player, message.amount as number, bridge);
    } else if (message.action === 'slots') {
      ok = this.spin(player, message.stake as number, bridge);
    } else {
      ok = this.playRedBlack(player, message.stake as number, message.color as 'red' | 'black', bridge);
    }
    if (ok) this.cooldowns.set(player.id, ctx.now + CASINO.rollCooldownSec);
  }

  /**
   * Refuses a bet whose best-case return would overflow the wallet cap, so a
   * win is never silently confiscated by `maxChips`.
   */
  private walletHasRoom(
    player: CasinoPlayer,
    stake: number,
    bestPayout: number,
    bridge: CasinoBridge,
  ): boolean {
    if (player.chips - stake + bestPayout <= CASINO.maxChips) return true;
    bridge.notify(
      player.id,
      `Ví chip đã đầy (tối đa ${CASINO.maxChips}), hãy đổi bớt chip trước khi cược!`,
      'warn',
    );
    return false;
  }

  /** Drops expired cooldowns and keeps the map bounded. */
  tick(now: number): void {
    for (const [id, until] of this.cooldowns) {
      if (until <= now) this.cooldowns.delete(id);
    }
    while (this.cooldowns.size > 64) {
      let oldestId: number | undefined;
      let oldestUntil = Number.POSITIVE_INFINITY;
      for (const [id, until] of this.cooldowns) {
        if (until < oldestUntil) {
          oldestUntil = until;
          oldestId = id;
        }
      }
      if (oldestId === undefined) break;
      this.cooldowns.delete(oldestId);
    }
  }

  private validMessage(message: CasinoMessage): boolean {
    if (message.action === 'buy' || message.action === 'cashout') {
      return isExchangeAmount(message.amount);
    }
    if (message.action === 'slots') {
      return isStake(message.stake);
    }
    if (message.action === 'redblack') {
      return isStake(message.stake) && (message.color === 'red' || message.color === 'black');
    }
    return false;
  }

  private buy(player: CasinoPlayer, amount: number, bridge: CasinoBridge): boolean {
    if (player.money < amount) {
      bridge.notify(player.id, `Không đủ tiền (cần $${amount})!`, 'bad');
      return false;
    }
    if (player.chips + amount > CASINO.maxChips) {
      bridge.notify(player.id, `Ví chip đã đạt tối đa ${CASINO.maxChips}!`, 'warn');
      return false;
    }
    player.money -= amount;
    player.chips += amount;
    bridge.savePlayer();
    bridge.notify(player.id, `Đã đổi $${amount} lấy ${amount} chip`, 'ok');
    return true;
  }

  private cashout(player: CasinoPlayer, amount: number, bridge: CasinoBridge): boolean {
    if (player.chips < amount) {
      bridge.notify(player.id, `Không đủ chip (cần ${amount})!`, 'bad');
      return false;
    }
    player.chips -= amount;
    player.money += amount;
    bridge.savePlayer();
    bridge.notify(player.id, `Đã đổi ${amount} chip lấy $${amount}`, 'ok');
    return true;
  }

  private spin(player: CasinoPlayer, stake: number, bridge: CasinoBridge): boolean {
    if (player.chips < stake) {
      bridge.notify(player.id, `Không đủ chip để cược ${stake}!`, 'bad');
      return false;
    }
    const bestCase = slotPayout(stake, CASINO.payouts.tripleSeven);
    if (!this.walletHasRoom(player, stake, bestCase, bridge)) return false;
    const reels: [number, number, number] = [
      rollReel(this.random),
      rollReel(this.random),
      rollReel(this.random),
    ];
    const payout = slotPayout(stake, slotMultiplier(reels));
    player.chips = player.chips - stake + payout;
    bridge.savePlayer();
    bridge.events.push({
      k: 'casino_result',
      id: player.id,
      game: 'slots',
      stake,
      payout,
      reels,
    });
    if (payout >= CASINO.jackpotBroadcastMin) {
      bridge.broadcastEventMsg(`[Casino] ${player.name} trúng jackpot ${payout} chip!`, 'ok');
    }
    return true;
  }

  private playRedBlack(
    player: CasinoPlayer,
    stake: number,
    color: 'red' | 'black',
    bridge: CasinoBridge,
  ): boolean {
    if (player.chips < stake) {
      bridge.notify(player.id, `Không đủ chip để cược ${stake}!`, 'bad');
      return false;
    }
    if (!this.walletHasRoom(player, stake, Math.min(CASINO.maxPayout, stake * 2), bridge)) {
      return false;
    }
    const number = Math.min(CASINO.wheelSlots - 1, Math.floor(this.random() * CASINO.wheelSlots));
    const odd = number % 2 === 1;
    const hit = color === 'red' ? odd : number !== 0 && !odd;
    const payout = hit ? Math.min(CASINO.maxPayout, stake * 2) : 0;
    player.chips = player.chips - stake + payout;
    bridge.savePlayer();
    bridge.events.push({
      k: 'casino_result',
      id: player.id,
      game: 'redblack',
      stake,
      payout,
      color,
      number,
    });
    return true;
  }
}
