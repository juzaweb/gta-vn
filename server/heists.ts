import { CLUSTER_HUBS, isPositionFree } from '../shared/city';
import type { CityLayout, PoiPoint } from '../shared/city';
import { HEISTS, RP_REWARDS } from '../shared/config';
import { dist2XZ } from '../shared/math';
import type { HeistSnapshot, HeistStage } from '../shared/protocol';
import type { StepWorld } from '../shared/sim/world';
import type { ServerPlayer } from './room';

export interface HeistRoomBridge {
  city: CityLayout;
  world: StepWorld;
  players: Map<number, ServerPlayer>;
  notify(playerId: number, text: string, tone?: 'ok' | 'warn' | 'bad'): void;
  broadcastEventMsg(text: string, tone?: 'ok' | 'warn' | 'bad'): void;
  addWanted(player: ServerPlayer, minStars: number, increment: boolean): void;
  awardMoney(player: ServerPlayer, amount: number): void;
  hasActiveMission(playerId: number): boolean;
  /**
   * Level gate for the vault; returns the level when too low, or null when the
   * player may start. Absent on bridges that do not run progression (tests).
   */
  heistLevelBlock?(playerId: number): number | null;
  /** Optional progression hook, absent until the reputation system is wired. */
  awardRp?(
    playerId: number,
    reason: 'bankHeist',
    metric?: 'heists',
    amount?: number,
  ): void;
}

interface Participant {
  bags: number;
  value: number;
  delivered: boolean;
}

interface LootDrop {
  bankId: number;
  x: number;
  z: number;
  bags: number;
  value: number;
  expiresAt: number;
}

interface ActiveHeist {
  bank: PoiPoint;
  fence: PoiPoint;
  vaultX: number;
  vaultZ: number;
  stage: HeistStage;
  progress: number;
  heat: number;
  overheat: number;
  alarm: boolean;
  drilling: boolean;
  drillerId: number | null;
  /** Values of the bags still inside the vault. */
  bags: number[];
  stageTimeLeft: number;
  totalPaid: number;
  participants: Map<number, Participant>;
}

function r1(value: number): number {
  return Math.round(value * 10) / 10;
}

function r2(value: number): number {
  return Math.round(value * 100) / 100;
}

function randInt(min: number, max: number): number {
  return min + Math.floor(Math.random() * (max - min + 1));
}

function vaultSpot(
  city: CityLayout,
  world: StepWorld,
  bank: PoiPoint,
): { x: number; z: number } {
  const fx = -Math.sin(bank.yaw);
  const fz = -Math.cos(bank.yaw);
  const offset = bank.radius * 0.35;
  const x = bank.x + fx * offset;
  const z = bank.z + fz * offset;
  if (isPositionFree(city, x, z, 1.2) && world.land(x, z)) return { x, z };
  return { x: bank.x, z: bank.z };
}

/** Hub index of a point, or -1 when it sits between content clusters. */
function hubIndexOf(x: number, z: number, radius = 220): number {
  let best = -1;
  let bestDist = radius * radius;
  for (let i = 0; i < CLUSTER_HUBS.length; i++) {
    const d = dist2XZ(x, z, CLUSTER_HUBS[i].x, CLUSTER_HUBS[i].z);
    if (d <= bestDist) {
      bestDist = d;
      best = i;
    }
  }
  return best;
}

export class HeistManager {
  private readonly activeByBank = new Map<number, ActiveHeist>();
  private readonly playerHeist = new Map<number, number>();
  private readonly cooldowns = new Map<number, number>();
  private readonly nextPickupAt = new Map<number, number>();
  private drops: LootDrop[] = [];

  isParticipant(playerId: number): boolean {
    return this.playerHeist.has(playerId);
  }

  /** Movement multiplier while carrying loot (`bagSlowFactor` per bag). */
  speedMultiplier(playerId: number): number {
    const bankId = this.playerHeist.get(playerId);
    if (bankId === undefined) return 1;
    const heist = this.activeByBank.get(bankId);
    const participant = heist?.participants.get(playerId);
    if (!participant || participant.bags <= 0) return 1;
    return HEISTS.bagSlowFactor ** participant.bags;
  }

  handleInteract(player: ServerPlayer, now: number, room: HeistRoomBridge): boolean {
    if (player.dead) return false;

    const bankId = this.playerHeist.get(player.id);
    if (bankId !== undefined) {
      const heist = this.activeByBank.get(bankId);
      if (!heist) {
        this.playerHeist.delete(player.id);
        return false;
      }
      this.interactParticipant(player, heist, now, room);
      return true;
    }

    const bank = this.nearestBank(room.city, player.move.x, player.move.z);
    if (!bank) return false;

    const active = this.activeByBank.get(bank.id);
    if (!active) {
      this.startHeist(player, bank, now, room);
      return true;
    }

    const distance = Math.hypot(player.move.x - bank.x, player.move.z - bank.z);
    if (active.stage === 'drill' && distance <= HEISTS.joinRadius) {
      this.joinHeist(player, active, room);
      return true;
    }

    room.notify(player.id, `Phi vụ tại ${bank.name} đang diễn ra.`, 'warn');
    return true;
  }

  private interactParticipant(
    player: ServerPlayer,
    heist: ActiveHeist,
    now: number,
    room: HeistRoomBridge,
  ): void {
    const participant = heist.participants.get(player.id);
    if (!participant) return;

    const distVault = Math.hypot(player.move.x - heist.vaultX, player.move.z - heist.vaultZ);
    const distBank = Math.hypot(player.move.x - heist.bank.x, player.move.z - heist.bank.z);

    if (heist.stage === 'drill') {
      if (distVault > HEISTS.vaultRadius) {
        room.notify(player.id, 'Tới điểm két trong sân ngân hàng để khoan.', 'warn');
        return;
      }
      if (heist.overheat > 0) {
        room.notify(player.id, 'Máy khoan đang quá nhiệt, chờ nguội!', 'warn');
        return;
      }
      if (heist.drilling) {
        heist.drilling = false;
        heist.drillerId = null;
        room.notify(player.id, 'Đã tắt máy khoan.', 'warn');
      } else {
        heist.drilling = true;
        heist.drillerId = player.id;
        room.notify(player.id, 'Bật máy khoan — giữ vị trí tại két!', 'ok');
      }
      return;
    }

    if (heist.stage === 'loot') {
      if (this.tryPickupDrop(player, heist, room)) return;
      if (distVault <= HEISTS.vaultRadius) {
        if (heist.bags.length === 0) {
          room.notify(player.id, 'Két đã hết túi — rời đi tới điểm hẹn.', 'warn');
          return;
        }
        if (participant.bags >= HEISTS.maxBagsPerPlayer) {
          room.notify(player.id, 'Bạn đã mang đủ túi — hãy tẩu thoát!', 'warn');
          return;
        }
        if (now < (this.nextPickupAt.get(player.id) ?? 0)) return;
        const value = heist.bags.shift();
        if (value === undefined) return;
        participant.bags += 1;
        participant.value += value;
        this.nextPickupAt.set(player.id, now + 0.5);
        room.notify(
          player.id,
          `Nhặt được 1 túi tiền (+$${value}). Đang mang ${participant.bags}/${HEISTS.maxBagsPerPlayer}.`,
          'ok',
        );
        room.awardRp?.(player.id, 'bankHeist', undefined, RP_REWARDS.bankHeistBag);
        return;
      }

      if (distBank <= HEISTS.bankRadius) {
        if (this.allAliveAtBank(heist, room)) {
          this.toEscape(heist, room);
        } else {
          room.notify(player.id, 'Cần cả nhóm tập trung ở cổng ngân hàng.', 'warn');
        }
        return;
      }

      room.notify(player.id, 'Tới đống tiền trong sân ngân hàng để nhặt túi.', 'warn');
      return;
    }

    if (this.tryPickupDrop(player, heist, room)) return;
    this.tryDeliver(player, heist, room);
  }

  private startHeist(
    player: ServerPlayer,
    bank: PoiPoint,
    now: number,
    room: HeistRoomBridge,
  ): boolean {
    if (this.playerHeist.has(player.id)) {
      room.notify(player.id, 'Bạn đang tham gia một phi vụ khác!', 'warn');
      return false;
    }
    const cooldownUntil = this.cooldowns.get(bank.id) ?? 0;
    if (now < cooldownUntil) {
      const wait = Math.ceil(cooldownUntil - now);
      room.notify(player.id, `${bank.name} vừa bị cướp, thử lại sau ${wait}s`, 'warn');
      return false;
    }
    if (player.wanted > 0) {
      room.notify(player.id, 'Cần xóa truy nã trước khi cướp ngân hàng!', 'bad');
      return false;
    }
    if (player.vehicleId !== null) {
      room.notify(player.id, 'Hãy xuống xe trước khi bắt đầu phi vụ!', 'warn');
      return false;
    }
    if (room.hasActiveMission(player.id)) {
      room.notify(player.id, 'Bạn đang thực hiện một phi vụ khác!', 'warn');
      return false;
    }
    const blocked = room.heistLevelBlock?.(player.id);
    if (blocked !== undefined && blocked !== null) {
      room.notify(
        player.id,
        `Cần đạt cấp ${blocked} để bắt đầu cướp ngân hàng (hiện tại thấp hơn).`,
        'warn',
      );
      return false;
    }

    const fence = this.nearestFence(room.city, bank);
    if (!fence) {
      room.notify(player.id, 'Chưa tìm được điểm rửa tiền cho chi nhánh này.', 'bad');
      return false;
    }

    const vault = vaultSpot(room.city, room.world, bank);
    const heist: ActiveHeist = {
      bank,
      fence,
      vaultX: vault.x,
      vaultZ: vault.z,
      stage: 'drill',
      progress: 0,
      heat: 0,
      overheat: 0,
      alarm: false,
      drilling: false,
      drillerId: null,
      bags: [],
      stageTimeLeft: 0,
      totalPaid: 0,
      participants: new Map(),
    };
    heist.participants.set(player.id, { bags: 0, value: 0, delivered: false });
    this.playerHeist.set(player.id, bank.id);
    this.activeByBank.set(bank.id, heist);
    room.broadcastEventMsg(`[Ngân hàng] ${player.name} đang cướp ${bank.name}!`, 'warn');
    room.notify(
      player.id,
      `Phi vụ bắt đầu! Tới điểm két và nhấn E để khoan (tối đa ${HEISTS.maxParticipants} người).`,
      'ok',
    );
    return true;
  }

  private joinHeist(player: ServerPlayer, heist: ActiveHeist, room: HeistRoomBridge): boolean {
    if (heist.participants.has(player.id)) {
      room.notify(player.id, 'Bạn đã ở trong phi vụ này.', 'warn');
      return false;
    }
    if (heist.stage !== 'drill') {
      room.notify(player.id, 'Phi vụ đã qua giai đoạn khoan.', 'warn');
      return false;
    }
    if (heist.participants.size >= HEISTS.maxParticipants) {
      room.notify(player.id, 'Phi vụ đã đủ người.', 'warn');
      return false;
    }
    heist.participants.set(player.id, { bags: 0, value: 0, delivered: false });
    this.playerHeist.set(player.id, heist.bank.id);
    room.notify(player.id, 'Đã tham gia phi vụ! Tới điểm két và nhấn E để khoan.', 'ok');
    return true;
  }

  cancelPlayer(player: ServerPlayer, now: number, room: HeistRoomBridge): void {
    if (!this.playerHeist.has(player.id)) {
      room.notify(player.id, 'Bạn không tham gia phi vụ nào.', 'warn');
      return;
    }
    this.removePlayer(player.id, now, room);
    room.notify(player.id, 'Đã rời phi vụ cướp ngân hàng.', 'warn');
  }

  onPlayerKilled(victimId: number, _killerId: number, now: number, room: HeistRoomBridge): void {
    const bankId = this.playerHeist.get(victimId);
    if (bankId === undefined) return;
    const heist = this.activeByBank.get(bankId);
    if (!heist) return;
    const participant = heist.participants.get(victimId);
    if (!participant) return;

    const victim = room.players.get(victimId);
    if (participant.bags > 0 || participant.value > 0) {
      if (victim) {
        this.drops.push({
          bankId,
          x: victim.move.x,
          z: victim.move.z,
          bags: participant.bags,
          value: participant.value,
          expiresAt: now + HEISTS.dropLifetimeSec,
        });
      }
      participant.bags = 0;
      participant.value = 0;
      room.notify(victimId, 'Bạn đã gục — toàn bộ túi tiền đang mang đã rơi lại!', 'bad');
    }
    if (heist.drillerId === victimId) {
      heist.drilling = false;
      heist.drillerId = null;
    }
  }

  removePlayer(playerId: number, now: number, room: HeistRoomBridge): void {
    const bankId = this.playerHeist.get(playerId);
    if (bankId === undefined) return;
    this.playerHeist.delete(playerId);
    this.nextPickupAt.delete(playerId);
    const heist = this.activeByBank.get(bankId);
    if (!heist) return;

    const participant = heist.participants.get(playerId);
    const player = room.players.get(playerId);
    if (participant && player && (participant.bags > 0 || participant.value > 0)) {
      this.drops.push({
        bankId,
        x: player.move.x,
        z: player.move.z,
        bags: participant.bags,
        value: participant.value,
        expiresAt: now + HEISTS.dropLifetimeSec,
      });
    }
    heist.participants.delete(playerId);
    if (heist.drillerId === playerId) {
      heist.drilling = false;
      heist.drillerId = null;
    }
    if (heist.participants.size === 0) this.finishHeist(heist, false, now, room);
  }

  tick(dt: number, now: number, room: HeistRoomBridge): void {
    if (this.drops.length > 0) {
      this.drops = this.drops.filter((drop) => drop.expiresAt > now);
    }
    if (this.cooldowns.size > 0) {
      for (const [bankId, until] of this.cooldowns) {
        if (until <= now) this.cooldowns.delete(bankId);
      }
    }

    for (const heist of [...this.activeByBank.values()]) {
      if (heist.participants.size === 0) {
        this.finishHeist(heist, false, now, room);
        continue;
      }
      if (this.allParticipantsDead(heist, room)) {
        this.finishHeist(heist, false, now, room);
        continue;
      }

      if (heist.stage === 'drill') {
        this.tickDrill(heist, dt, room);
      } else if (heist.stage === 'loot') {
        heist.stageTimeLeft -= dt;
        if (heist.stageTimeLeft <= 0) this.toEscape(heist, room);
      } else {
        heist.stageTimeLeft -= dt;
        for (const [playerId, participant] of heist.participants) {
          if (participant.delivered) continue;
          const player = room.players.get(playerId);
          if (player) this.tryDeliver(player, heist, room);
        }
        if (heist.stageTimeLeft <= 0) {
          this.finishHeist(heist, false, now, room);
          continue;
        }
        if (this.allAliveDelivered(heist, room)) {
          this.finishHeist(heist, true, now, room);
          continue;
        }
      }
    }
  }

  private tickDrill(heist: ActiveHeist, dt: number, room: HeistRoomBridge): void {
    if (heist.overheat > 0) {
      heist.overheat = Math.max(0, heist.overheat - dt);
      if (heist.overheat < 0.001) heist.overheat = 0;
    }

    if (heist.drilling) {
      const driller = heist.drillerId !== null ? room.players.get(heist.drillerId) : undefined;
      const inVault =
        !!driller &&
        !driller.dead &&
        driller.vehicleId === null &&
        dist2XZ(driller.move.x, driller.move.z, heist.vaultX, heist.vaultZ) <=
          HEISTS.vaultRadius * HEISTS.vaultRadius;
      if (!inVault) {
        heist.drilling = false;
        heist.drillerId = null;
      }
    }

    if (heist.drilling) {
      heist.progress = Math.min(1, heist.progress + dt / HEISTS.drillProgressSec);
      heist.heat = Math.min(1, heist.heat + (HEISTS.drillHeatPerSec / 100) * dt);
      if (heist.heat >= 1) {
        heist.overheat = HEISTS.overheatLockSec;
        heist.drilling = false;
        heist.drillerId = null;
        for (const playerId of heist.participants.keys()) {
          room.notify(playerId, 'Máy khoan quá nhiệt! Chờ nguội rồi khoan tiếp.', 'bad');
        }
      }
    } else {
      heist.heat = Math.max(0, heist.heat - (HEISTS.drillCoolPerSec / 100) * dt);
    }

    if (!heist.alarm && heist.progress >= HEISTS.alarmAtProgress) {
      heist.alarm = true;
      for (const playerId of heist.participants.keys()) {
        const player = room.players.get(playerId);
        if (player) room.addWanted(player, HEISTS.alarmStars, false);
        room.notify(playerId, 'Chuông báo động! Cả đội bị truy nã 3 sao!', 'bad');
      }
      room.broadcastEventMsg('[Ngân hàng] Chuông báo động vang lên — cảnh sát đang kéo tới!', 'bad');
    }

    if (heist.progress >= 1) this.toLoot(heist, room);
  }

  private toLoot(heist: ActiveHeist, room: HeistRoomBridge): void {
    heist.stage = 'loot';
    heist.progress = 1;
    heist.drilling = false;
    heist.drillerId = null;
    heist.stageTimeLeft = HEISTS.lootWindowSec;
    const count = Math.min(12, 4 + 2 * heist.participants.size);
    heist.bags = Array.from({ length: count }, () =>
      randInt(HEISTS.lootBagMin, HEISTS.lootBagMax),
    );
    for (const playerId of heist.participants.keys()) {
      const player = room.players.get(playerId);
      if (player) room.addWanted(player, HEISTS.vaultStars, false);
      room.notify(playerId, 'Két đã mở! Nhặt túi tiền rồi rời đi tới điểm hẹn.', 'ok');
    }
    room.broadcastEventMsg(
      `[Ngân hàng] Két sắt tại ${heist.bank.name} đã bị phá! Nhóm cướp đang hốt tiền.`,
      'warn',
    );
  }

  private toEscape(heist: ActiveHeist, room: HeistRoomBridge): void {
    if (heist.stage === 'escape') return;
    heist.stage = 'escape';
    heist.stageTimeLeft = HEISTS.escapeDurationSec;
    heist.bags.length = 0;
    heist.drilling = false;
    heist.drillerId = null;
    for (const playerId of heist.participants.keys()) {
      room.notify(
        playerId,
        `Tẩu thoát! Mang tiền tới điểm rửa tiền trong ${HEISTS.escapeDurationSec}s.`,
        'warn',
      );
    }
    room.broadcastEventMsg('[Ngân hàng] Nhóm cướp đang tẩu thoát!', 'warn');
  }

  private tryDeliver(player: ServerPlayer, heist: ActiveHeist, room: HeistRoomBridge): void {
    const participant = heist.participants.get(player.id);
    if (!participant || participant.delivered) return;
    if (player.dead || player.vehicleId !== null) return;
    if (dist2XZ(player.move.x, player.move.z, heist.fence.x, heist.fence.z) > HEISTS.fenceRadius ** 2) {
      return;
    }
    participant.delivered = true;
    const payout = participant.value + HEISTS.completionBonus;
    participant.bags = 0;
    participant.value = 0;
    heist.totalPaid += payout;
    room.awardMoney(player, payout);
    room.notify(
      player.id,
      `Giao tiền tại điểm hẹn: +$${payout} (thưởng hoàn thành +$${HEISTS.completionBonus}).`,
      'ok',
    );
  }

  private tryPickupDrop(player: ServerPlayer, heist: ActiveHeist, room: HeistRoomBridge): boolean {
    const participant = heist.participants.get(player.id);
    if (!participant) return false;
    const capacity = HEISTS.maxBagsPerPlayer - participant.bags;
    if (capacity <= 0) return false;

    let best: LootDrop | null = null;
    let bestDist = HEISTS.dropPickupRadius ** 2;
    for (const drop of this.drops) {
      if (drop.bankId !== heist.bank.id || drop.bags <= 0) continue;
      const d2 = dist2XZ(player.move.x, player.move.z, drop.x, drop.z);
      if (d2 <= bestDist) {
        bestDist = d2;
        best = drop;
      }
    }
    if (!best) return false;

    const taken = Math.min(capacity, best.bags);
    const perBag = best.bags > 0 ? best.value / best.bags : 0;
    const value = Math.round(perBag * taken);
    participant.bags += taken;
    participant.value += value;
    best.bags -= taken;
    best.value = Math.max(0, best.value - value);
    if (best.bags <= 0) this.drops.splice(this.drops.indexOf(best), 1);
    room.notify(player.id, `Nhặt túi rơi: +${taken} túi (+$${value}).`, 'ok');
    return true;
  }

  private allAliveAtBank(heist: ActiveHeist, room: HeistRoomBridge): boolean {
    const radiusSq = HEISTS.bankRadius * HEISTS.bankRadius;
    let any = false;
    for (const playerId of heist.participants.keys()) {
      const player = room.players.get(playerId);
      if (!player || player.dead) continue;
      any = true;
      if (dist2XZ(player.move.x, player.move.z, heist.bank.x, heist.bank.z) > radiusSq) {
        return false;
      }
    }
    return any;
  }

  private allAliveDelivered(heist: ActiveHeist, room: HeistRoomBridge): boolean {
    let any = false;
    for (const [playerId, participant] of heist.participants) {
      const player = room.players.get(playerId);
      if (!player || player.dead) continue;
      any = true;
      if (!participant.delivered) return false;
    }
    return any;
  }

  private allParticipantsDead(heist: ActiveHeist, room: HeistRoomBridge): boolean {
    let any = false;
    for (const playerId of heist.participants.keys()) {
      const player = room.players.get(playerId);
      if (!player) continue;
      any = true;
      if (!player.dead) return false;
    }
    return any;
  }

  private finishHeist(
    heist: ActiveHeist,
    success: boolean,
    now: number,
    room: HeistRoomBridge,
  ): void {
    if (!this.activeByBank.delete(heist.bank.id)) return;
    this.cooldowns.set(heist.bank.id, now + HEISTS.cooldownSec);
    for (const playerId of heist.participants.keys()) {
      this.playerHeist.delete(playerId);
      this.nextPickupAt.delete(playerId);
      if (!success) room.notify(playerId, 'Phi vụ cướp ngân hàng thất bại!', 'bad');
    }
    this.drops = this.drops.filter((drop) => drop.bankId !== heist.bank.id);
    if (success) {
      for (const playerId of heist.participants.keys()) {
        const player = room.players.get(playerId);
        if (player) room.awardRp?.(playerId, 'bankHeist', 'heists');
      }
      room.broadcastEventMsg(
        `[Ngân hàng] Phi vụ thành công! Tổng tiền rửa được: $${heist.totalPaid}.`,
        'ok',
      );
    } else {
      room.broadcastEventMsg(`[Ngân hàng] Phi vụ tại ${heist.bank.name} thất bại.`, 'warn');
    }
  }

  snapshotFor(playerId: number, room?: HeistRoomBridge): HeistSnapshot | undefined {
    const bankId = this.playerHeist.get(playerId);
    if (bankId === undefined) return undefined;
    const heist = this.activeByBank.get(bankId);
    if (!heist) return undefined;
    const participant = heist.participants.get(playerId);
    if (!participant) return undefined;

    const objective =
      heist.stage === 'drill' ? 'drill' : heist.stage === 'loot' ? 'grab' : 'deliver';
    const targetX = heist.stage === 'escape' ? heist.fence.x : heist.vaultX;
    const targetZ = heist.stage === 'escape' ? heist.fence.z : heist.vaultZ;
    const snapshot: HeistSnapshot = {
      stage: heist.stage,
      timeLeft: r1(heist.stage === 'drill' ? 0 : heist.stageTimeLeft),
      objective,
      x: r1(targetX),
      z: r1(targetZ),
      bankX: r1(heist.bank.x),
      bankZ: r1(heist.bank.z),
      progress: r2(heist.progress),
      heat: r2(heist.heat),
      overheat: r2(heist.overheat),
      alarm: heist.alarm,
      bags: participant.bags,
      bagValue: Math.round(participant.value),
      participants: heist.participants.size,
    };

    const self = room?.players.get(playerId);
    let nearest: LootDrop | null = null;
    let nearestDist = Infinity;
    for (const drop of this.drops) {
      if (drop.bankId !== bankId) continue;
      const distance = self ? dist2XZ(self.move.x, self.move.z, drop.x, drop.z) : 0;
      if (distance < nearestDist) {
        nearestDist = distance;
        nearest = drop;
      }
    }
    if (nearest) snapshot.drop = { x: r1(nearest.x), z: r1(nearest.z) };
    if (room) {
      snapshot.y = r1(room.world.ground(targetX, targetZ));
    }
    return snapshot;
  }

  private nearestBank(city: CityLayout, x: number, z: number): PoiPoint | null {
    let best: PoiPoint | null = null;
    let bestDist = (HEISTS.bankRadius + 0.5) ** 2;
    for (const poi of city.pois) {
      if (poi.kind !== 'bank') continue;
      const d2 = dist2XZ(x, z, poi.x, poi.z);
      if (d2 <= bestDist) {
        bestDist = d2;
        best = poi;
      }
    }
    return best;
  }

  private nearestFence(city: CityLayout, bank: PoiPoint): PoiPoint | null {
    const bankHub = hubIndexOf(bank.x, bank.z);
    let best: PoiPoint | null = null;
    let bestDist = Infinity;
    let bestSameHub: PoiPoint | null = null;
    let bestSameHubDist = Infinity;
    for (const poi of city.pois) {
      if (poi.kind !== 'fence') continue;
      const d2 = dist2XZ(bank.x, bank.z, poi.x, poi.z);
      // A fence in the bank's own cluster keeps the escape drive contained.
      if (bankHub !== -1 && hubIndexOf(poi.x, poi.z) === bankHub && d2 < bestSameHubDist) {
        bestSameHubDist = d2;
        bestSameHub = poi;
      }
      if (d2 < bestDist) {
        bestDist = d2;
        best = poi;
      }
    }
    return bestSameHub ?? best;
  }
}
