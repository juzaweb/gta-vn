import { findNearestPoi } from '../shared/city';
import type { CityLayout } from '../shared/city';
import { BOUNTY } from '../shared/config';
import type { BountySnapshot } from '../shared/protocol';
import type { ServerPlayer } from './room';

/** Minimal surface the manager needs from `GameRoom`; keeps render/input out of it. */
export interface BountyRoomBridge {
  city: CityLayout;
  players: Map<number, ServerPlayer>;
  notify(playerId: number, text: string, tone?: 'ok' | 'warn' | 'bad'): void;
  broadcastEventMsg(text: string, tone?: 'ok' | 'warn' | 'bad'): void;
  awardMoney(player: ServerPlayer, amount: number): void;
  /** Writes a refund straight into the SQLite profile of a player who went offline. */
  creditOfflineProfile(token: string, name: string, amount: number): void;
}

export type BountyError =
  | 'not-near-board'
  | 'dead'
  | 'in-vehicle'
  | 'bad-amount'
  | 'unknown-target'
  | 'ambiguous-target'
  | 'self-target'
  | 'not-enough-money'
  | 'already-placed'
  | 'cooldown'
  | 'target-hunted'
  | 'too-many';

export type BountyPlaceResult = { ok: true } | { ok: false; error: BountyError };

interface Bounty {
  targetId: number;
  targetName: string;
  placerId: number;
  /** Kept so a refund can reach the placer even after they disconnected. */
  placerToken: string;
  placerName: string;
  amount: number;
  expiresAt: number;
  /** Next time a minimap ping should fire for the hunter. */
  nextPingAt: number;
}

function r2(value: number): number {
  return Math.round(value * 100) / 100;
}

function r1(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Player-funded PvP contracts placed at the bounty board. Money is escrowed by
 * the server and only moves when a hunter claims the contract or it expires.
 */
export class BountyManager {
  /** Keyed by target player id: at most one contract per hunted player. */
  private readonly byTarget = new Map<number, Bounty>();
  /** Placer token → earliest time they may fund another contract. */
  private readonly cooldowns = new Map<string, number>();

  /** True while this player is hunted; mirrors `HeistManager.isParticipant`. */
  hasBounty(targetId: number): boolean {
    return this.byTarget.has(targetId);
  }

  tryPlace(
    player: ServerPlayer,
    targetName: string,
    amount: number,
    now: number,
    room: BountyRoomBridge,
  ): BountyPlaceResult {
    const board = findNearestPoi(room.city.pois, player.move.x, player.move.z, 'bounty', 1);
    if (!board) return { ok: false, error: 'not-near-board' };
    if (player.dead) return { ok: false, error: 'dead' };
    if (player.vehicleId !== null) return { ok: false, error: 'in-vehicle' };
    if (!Number.isInteger(amount) || amount < BOUNTY.minAmount || amount > BOUNTY.maxAmount) {
      return { ok: false, error: 'bad-amount' };
    }

    const found = this.findTarget(room.players, targetName);
    if (found === 'unknown') return { ok: false, error: 'unknown-target' };
    if (found === 'ambiguous') return { ok: false, error: 'ambiguous-target' };
    if (found.id === player.id) return { ok: false, error: 'self-target' };

    if (player.money < amount) return { ok: false, error: 'not-enough-money' };
    let placed = 0;
    let targeted = 0;
    for (const bounty of this.byTarget.values()) {
      if (bounty.placerToken === player.token) placed += 1;
      if (bounty.targetId === found.id) targeted += 1;
    }
    if (placed >= BOUNTY.maxPerPlacer) return { ok: false, error: 'already-placed' };
    if (now < (this.cooldowns.get(player.token) ?? 0)) {
      return { ok: false, error: 'cooldown' };
    }
    if (targeted >= BOUNTY.maxPerTarget) return { ok: false, error: 'target-hunted' };
    if (this.byTarget.size >= BOUNTY.maxGlobal) return { ok: false, error: 'too-many' };

    player.money -= amount;
    this.byTarget.set(found.id, {
      targetId: found.id,
      targetName: found.name,
      placerId: player.id,
      placerToken: player.token,
      placerName: player.name,
      amount,
      expiresAt: now + BOUNTY.durationSec,
      nextPingAt: now + BOUNTY.pingSec,
    });
    this.cooldowns.set(player.token, now + BOUNTY.placerCooldownSec);

    room.broadcastEventMsg(
      `[Săn lùng] ${player.name} đã treo $${amount} cho đầu của ${found.name}!`,
      'warn',
    );
    room.notify(found.id, `[Săn lùng] Bạn bị treo thưởng $${amount} — cẩn thận!`, 'bad');
    room.notify(
      player.id,
      `[Săn lùng] Đã treo $${amount} cho ${found.name}. Theo dõi họ trên minimap.`,
      'ok',
    );
    return { ok: true };
  }

  /**
   * Pays the escrow to the killer. Returns `true` when a bounty was claimed, so
   * the caller can skip the usual wanted-star penalty for that kill.
   */
  onPlayerKilled(killerId: number, victim: ServerPlayer, room: BountyRoomBridge): boolean {
    const bounty = this.byTarget.get(victim.id);
    if (!bounty) return false;
    // Cops, civilians, unowned vehicles and self-inflicted deaths never claim.
    if (killerId <= 0 || killerId === victim.id) return false;
    const killer = room.players.get(killerId);
    if (!killer) return false;

    this.byTarget.delete(victim.id);
    room.awardMoney(killer, bounty.amount);
    room.broadcastEventMsg(
      `[Săn lùng] ${killer.name} đã hạ ${victim.name} và nhận $${bounty.amount}!`,
      'ok',
    );
    room.notify(killer.id, `[Săn lùng] Đã nhận $${bounty.amount} tiền thưởng!`, 'ok');
    return true;
  }

  /** Cancels the contract on a player who left and refunds its escrow. */
  removePlayer(playerId: number, room: BountyRoomBridge): void {
    const bounty = this.byTarget.get(playerId);
    if (!bounty) return;
    this.byTarget.delete(playerId);
    this.refund(
      bounty,
      room,
      `[Săn lùng] Hợp đồng cho ${bounty.targetName} đã hủy; tiền được hoàn trả.`,
    );
  }

  tick(now: number, room: BountyRoomBridge): void {
    for (const [targetId, bounty] of [...this.byTarget]) {
      if (now < bounty.expiresAt) {
        // A quiet ping every 15 s reminds the placer their contract is live, and
        // tells the target they are still hunted, without spamming the chat.
        if (now >= bounty.nextPingAt) {
          bounty.nextPingAt = now + BOUNTY.pingSec;
          if (room.players.has(bounty.targetId)) {
            room.notify(
              bounty.targetId,
              `[Săn lùng] Bạn vẫn bị treo $${bounty.amount} — còn ${Math.ceil(bounty.expiresAt - now)}s.`,
              'warn',
            );
          }
        }
        continue;
      }
      this.byTarget.delete(targetId);
      this.refund(
        bounty,
        room,
        `[Săn lùng] Hợp đồng cho ${bounty.targetName} đã hết hạn; tiền được hoàn trả.`,
      );
    }
    for (const [token, until] of this.cooldowns) {
      if (until <= now) this.cooldowns.delete(token);
    }
  }

  /** Live target positions, so every client's marker follows the hunted player. */
  snapshot(now: number, room: BountyRoomBridge, viewerToken?: string): BountySnapshot[] {
    const rows: BountySnapshot[] = [];
    for (const bounty of this.byTarget.values()) {
      const target = room.players.get(bounty.targetId);
      if (!target) continue;
      const row: BountySnapshot = {
        targetId: bounty.targetId,
        targetName: bounty.targetName,
        x: r2(target.move.x),
        z: r2(target.move.z),
        amount: bounty.amount,
        timeLeft: Math.max(0, r1(bounty.expiresAt - now)),
      };
      if (viewerToken !== undefined && bounty.placerToken === viewerToken) row.mine = true;
      rows.push(row);
    }
    return rows;
  }

  /** `E` at the board: lists active contracts or teaches the chat command. */
  handleInteract(player: ServerPlayer, now: number, room: BountyRoomBridge): boolean {
    if (player.dead) return false;
    const board = findNearestPoi(room.city.pois, player.move.x, player.move.z, 'bounty', 1);
    if (!board) return false;
    // Let the vehicle interaction path handle `E` while driving.
    if (player.vehicleId !== null) return false;

    const rows = this.snapshot(now, room);
    if (rows.length === 0) {
      room.notify(
        player.id,
        `[Săn lùng] Chưa có hợp đồng nào. Gõ /santlung <tên> <tiền> ($${BOUNTY.minAmount}–$${BOUNTY.maxAmount}).`,
        'ok',
      );
      return true;
    }
    const preview = rows
      .slice(0, 5)
      .map((row) => `${row.targetName} $${row.amount} · ${Math.ceil(row.timeLeft)}s`)
      .join('  |  ');
    room.notify(player.id, `[Săn lùng] ${preview}`, 'warn');
    return true;
  }

  private refund(bounty: Bounty, room: BountyRoomBridge, message: string): void {
    // Prefer the live player with the same token: after a reconnect they hold a new id.
    let placer: ServerPlayer | undefined;
    for (const player of room.players.values()) {
      if (player.token === bounty.placerToken) {
        placer = player;
        break;
      }
    }
    if (!placer) placer = room.players.get(bounty.placerId);
    if (placer) room.awardMoney(placer, bounty.amount);
    else room.creditOfflineProfile(bounty.placerToken, bounty.placerName, bounty.amount);
    room.broadcastEventMsg(message, 'warn');
    const target = room.players.get(bounty.targetId);
    if (target) room.notify(target.id, '[Săn lùng] Bạn không còn bị treo thưởng.', 'ok');
  }

  /** Case-insensitive prefix match; exactly one online player has to match. */
  private findTarget(
    players: Map<number, ServerPlayer>,
    raw: string,
  ): ServerPlayer | 'unknown' | 'ambiguous' {
    const query = raw.trim().toLowerCase();
    if (!query) return 'unknown';
    let match: ServerPlayer | null = null;
    let count = 0;
    for (const player of players.values()) {
      if (!player.name.toLowerCase().startsWith(query)) continue;
      count += 1;
      if (!match) match = player;
    }
    if (count === 0 || !match) return 'unknown';
    return count > 1 ? 'ambiguous' : match;
  }
}
