import { CLUSTER_HUBS } from '../shared/city';
import type { PoiPoint } from '../shared/city';
import { MISSIONS } from '../shared/config';
import { dist2XZ } from '../shared/math';
import type { MissionSnapshot } from '../shared/protocol';
import type { GameRoom, ServerPlayer } from './room';

interface ActiveMission {
  kind: 'robbery' | 'delivery';
  poiId: number;
  x: number;
  z: number;
  /** Ground height at the objective; kept so mission markers sit on the terrain. */
  y: number;
  startedAt: number;
  duration: number;
  timeLeft: number;
}

/** Index of the content hub a point belongs to, or -1 when it is between hubs. */
function hubIndexOf(x: number, z: number, radius = 200): number {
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

export class MissionManager {
  private readonly robberyCooldowns = new Map<number, number>();
  private readonly active = new Map<number, ActiveMission>();

  hasActive(playerId: number): boolean {
    return this.active.has(playerId);
  }

  startRobbery(player: ServerPlayer, poi: PoiPoint, now: number, room: GameRoom): boolean {
    if (this.active.has(player.id)) {
      room.notify(player.id, 'Bạn đang thực hiện một phi vụ khác!', 'warn');
      return false;
    }
    const cooldownUntil = this.robberyCooldowns.get(poi.id) ?? 0;
    if (now < cooldownUntil) {
      const wait = Math.ceil(cooldownUntil - now);
      room.notify(player.id, `${poi.name} vừa bị cướp, thử lại sau ${wait}s`, 'warn');
      return false;
    }

    this.active.set(player.id, {
      kind: 'robbery',
      poiId: poi.id,
      x: poi.x,
      z: poi.z,
      y: poi.y,
      startedAt: now,
      duration: MISSIONS.robberyDurationSec,
      timeLeft: MISSIONS.robberyDurationSec,
    });
    room.addWanted(player, MISSIONS.robberyWantedStars, false);
    room.notify(
      player.id,
      `Đang cướp ${poi.name}! Giữ vị trí trong ${MISSIONS.robberyDurationSec}s`,
      'warn',
    );
    return true;
  }

  startDelivery(player: ServerPlayer, poi: PoiPoint, now: number, room: GameRoom): boolean {
    if (this.active.has(player.id)) {
      room.notify(player.id, 'Bạn đang thực hiện một phi vụ khác!', 'warn');
      return false;
    }

    const target = this.pickDeliveryTarget(poi, room);
    this.active.set(player.id, {
      kind: 'delivery',
      poiId: poi.id,
      x: target.x,
      z: target.z,
      y: target.y,
      startedAt: now,
      duration: MISSIONS.deliveryDurationSec,
      timeLeft: MISSIONS.deliveryDurationSec,
    });
    room.notify(
      player.id,
      `Đã nhận hàng lậu! Giao tới điểm đánh dấu trong ${MISSIONS.deliveryDurationSec}s`,
      'ok',
    );
    return true;
  }

  /**
   * Delivery target: still 200–350 m away, but biased toward POIs in the same
   * or a neighbouring hub so the trip reads as "across the district" instead of
   * "teleport past three empty hills". Falls back to parking spots, then to the
   * farthest reachable POI.
   */
  private pickDeliveryTarget(origin: PoiPoint, room: GameRoom): { x: number; z: number; y: number } {
    const originHub = hubIndexOf(origin.x, origin.z);
    const candidates: Array<{ x: number; z: number; y: number; dist: number; hub: number }> = [];
    for (const p of room.city.pois) {
      if (p.id === origin.id) continue;
      const d = Math.hypot(p.x - origin.x, p.z - origin.z);
      if (d >= MISSIONS.deliveryMinDist && d <= MISSIONS.deliveryMaxDist) {
        candidates.push({ x: p.x, z: p.z, y: p.y, dist: d, hub: hubIndexOf(p.x, p.z) });
      }
    }
    if (candidates.length > 0) {
      const sameCluster = candidates.filter((c) => c.hub === originHub && originHub !== -1);
      const pool = sameCluster.length > 0 ? sameCluster : candidates;
      const pick = pool[Math.floor(Math.random() * pool.length)];
      return { x: pick.x, z: pick.z, y: pick.y };
    }

    // Fallback to any distant POI or parking spot.
    let best = { x: origin.x, z: origin.z, y: origin.y, dist: 0 };
    for (const spot of room.city.parking) {
      const d = Math.hypot(spot.x - origin.x, spot.z - origin.z);
      if (d >= MISSIONS.deliveryMinDist && d <= MISSIONS.deliveryMaxDist) {
        return { x: spot.x, z: spot.z, y: spot.y };
      }
      if (d > best.dist) best = { x: spot.x, z: spot.z, y: spot.y, dist: d };
    }
    return { x: best.x, z: best.z, y: best.y };
  }

  onPlayerKilled(victimId: number, killerId: number, room: GameRoom): void {
    const mission = this.active.get(victimId);
    if (!mission) return;
    this.active.delete(victimId);

    if (mission.kind === 'delivery' && killerId > 0 && killerId !== victimId) {
      const killer = room.players.get(killerId);
      if (killer) {
        killer.money += MISSIONS.deliveryStealBonus;
        room.notify(
          killer.id,
          `Cướp được gói hàng lậu: +$${MISSIONS.deliveryStealBonus}!`,
          'ok',
        );
      }
    }
    room.notify(victimId, 'Phi vụ thất bại vì bạn đã gục ngã!', 'bad');
  }

  removePlayer(playerId: number): void {
    this.active.delete(playerId);
  }

  tick(dt: number, now: number, room: GameRoom): void {
    const robberyRadiusSq = MISSIONS.robberyRadius * MISSIONS.robberyRadius;
    const deliveryRadiusSq = MISSIONS.deliveryReachRadius * MISSIONS.deliveryReachRadius;

    for (const [playerId, mission] of this.active) {
      const player = room.players.get(playerId);
      if (!player || player.dead) {
        this.active.delete(playerId);
        continue;
      }

      mission.timeLeft = Math.max(0, mission.timeLeft - dt);
      const d2 = dist2XZ(player.move.x, player.move.z, mission.x, mission.z);

      if (mission.kind === 'robbery') {
        if (d2 > robberyRadiusSq) {
          this.active.delete(playerId);
          room.notify(playerId, 'Bạn đã rời khỏi tiệm — cướp tiệm thất bại!', 'bad');
          continue;
        }
        if (mission.timeLeft <= 0) {
          this.active.delete(playerId);
          this.robberyCooldowns.set(mission.poiId, now + MISSIONS.robberyCooldownSec);
          const reward =
            MISSIONS.robberyMinReward +
            Math.floor(
              Math.random() * (MISSIONS.robberyMaxReward - MISSIONS.robberyMinReward + 1),
            );
          player.money += reward;
          room.notify(playerId, `Cướp tiệm thành công! Nhận +$${reward}`, 'ok');
          room.awardRp(playerId, 'robbery', 'robberies');
        }
      } else {
        if (d2 <= deliveryRadiusSq) {
          this.active.delete(playerId);
          const bonus = player.wanted > 0 ? MISSIONS.deliveryWantedBonus : 0;
          const reward = MISSIONS.deliveryReward + bonus;
          player.money += reward;
          room.notify(
            playerId,
            bonus > 0
              ? `Giao hàng lậu thành công khi bị truy nã! +$${reward}`
              : `Giao hàng lậu thành công! +$${reward}`,
            'ok',
          );
          room.awardRp(playerId, 'delivery', 'deliveries');
          continue;
        }
        if (mission.timeLeft <= 0) {
          this.active.delete(playerId);
          room.notify(playerId, 'Hết thời gian giao hàng! Phi vụ thất bại.', 'bad');
        }
      }
    }
  }

  snapshotFor(playerId: number): MissionSnapshot | undefined {
    const m = this.active.get(playerId);
    if (!m) return undefined;
    const progress = m.duration > 0 ? Math.min(1, Math.max(0, 1 - m.timeLeft / m.duration)) : 1;
    return {
      kind: m.kind,
      x: Math.round(m.x * 10) / 10,
      z: Math.round(m.z * 10) / 10,
      y: Math.round(m.y * 10) / 10,
      timeLeft: Math.round(m.timeLeft * 10) / 10,
      progress: Math.round(progress * 100) / 100,
    };
  }
}
