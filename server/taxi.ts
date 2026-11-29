import { CLUSTER_HUBS, findNearestPoi } from '../shared/city';
import type { CityLayout, PoiPoint } from '../shared/city';
import { TAXI } from '../shared/config';
import type { TaxiDestination, TaxiStateMessage } from '../shared/protocol';
import type { StepWorld } from '../shared/sim/world';
import type { ServerPlayer } from './room';

export interface TaxiRoomBridge {
  city: CityLayout;
  world: StepWorld;
  players: Map<number, ServerPlayer>;
  notify(playerId: number, text: string, tone?: 'ok' | 'warn' | 'bad'): void;
  /** Leaves the current vehicle and drops the player on a safe spot. */
  teleportPlayer(player: ServerPlayer, x: number, z: number, y: number): void;
}

export type TaxiError =
  | 'not-at-stand'
  | 'dead'
  | 'bad-hub'
  | 'same-hub'
  | 'cooldown'
  | 'not-enough-money';

export type TaxiResult = { ok: true; destination: TaxiDestination } | { ok: false; error: TaxiError };

const HUB_NAMES: Record<string, string> = {
  downtown: 'Trung Tâm',
  port: 'Cảng',
  mine: 'Mỏ',
  west: 'Thị Trấn Tây',
};

/**
 * Paid fast travel between the four content hubs (§4.3). Everything that decides
 * where a passenger lands lives here: the client only names a hub index.
 */
export class TaxiManager {
  /** Player id → earliest time they may ride again. */
  private readonly cooldowns = new Map<number, number>();
  /** Hub index → the safe landing spot, resolved from the taxi stand's own POI. */
  private readonly stands = new Map<number, PoiPoint>();

  /** Finds the taxi stand the player is standing on, if any. */
  private standUnder(room: TaxiRoomBridge, x: number, z: number): PoiPoint | null {
    return findNearestPoi(room.city.pois, x, z, 'taxi', 0.5);
  }

  /** The taxi POI that belongs to a hub, matched by hub index ordinal. */
  private standForHub(room: TaxiRoomBridge, hub: number): PoiPoint | null {
    const cached = this.stands.get(hub);
    if (cached) return cached;
    const { pois } = room.city;
    // Taxi stands are generated one per cluster, in `CLUSTER_HUBS` order, so the
    // nth taxi POI is the nth hub's stand.
    let seen = -1;
    for (const poi of pois) {
      if (poi.kind !== 'taxi') continue;
      seen += 1;
      if (seen === hub) {
        this.stands.set(hub, poi);
        return poi;
      }
    }
    return null;
  }

  cooldownLeft(playerId: number, now: number): number {
    const until = this.cooldowns.get(playerId) ?? 0;
    return Math.max(0, Math.ceil(until - now));
  }

  /** The dialog payload for a player standing at a stand. */
  stateFor(player: ServerPlayer, now: number, room: TaxiRoomBridge): TaxiStateMessage {
    return {
      t: 'taxi_state',
      destinations: this.destinations(player, now, room),
      money: player.money,
      cooldown: this.cooldownLeft(player.id, now),
    };
  }

  /** Fare list for the dialog: every hub, flat pricing. */
  destinations(player: ServerPlayer, now: number, room: TaxiRoomBridge): TaxiDestination[] {
    const out: TaxiDestination[] = [];
    for (let hub = 0; hub < CLUSTER_HUBS.length; hub++) {
      const stand = this.standForHub(room, hub);
      if (!stand) continue;
      const id = CLUSTER_HUBS[hub].id;
      out.push({
        hub,
        name: HUB_NAMES[id] ?? id,
        x: stand.x,
        z: stand.z,
        y: stand.y,
        fare: TAXI.fare,
        here: stand.id === this.standUnder(room, player.move.x, player.move.z)?.id,
      });
    }
    return out;
  }

  /**
   * Validates and performs a ride. The server checks the player is standing on a
   * taxi stand, can afford the fare and is off cooldown, then teleports them to
   * the destination stand's ground height. `forceExitVehicle` runs first so a
   * driver cannot carry the car along.
   */
  ride(player: ServerPlayer, hub: number, now: number, room: TaxiRoomBridge): TaxiResult {
    if (player.dead) return { ok: false, error: 'dead' };
    const here = this.standUnder(room, player.move.x, player.move.z);
    if (!here) return { ok: false, error: 'not-at-stand' };
    if (!Number.isInteger(hub) || hub < 0 || hub >= CLUSTER_HUBS.length) {
      return { ok: false, error: 'bad-hub' };
    }
    // Look the destination up by hub id, not array position: a city missing one
    // hub's stand must not shift every other hub's destination.
    const destination = this.destinations(player, now, room).find((entry) => entry.hub === hub);
    if (!destination) return { ok: false, error: 'bad-hub' };
    if (destination.here) return { ok: false, error: 'same-hub' };
    if (now < (this.cooldowns.get(player.id) ?? 0)) return { ok: false, error: 'cooldown' };
    if (player.money < TAXI.fare) return { ok: false, error: 'not-enough-money' };

    player.money -= TAXI.fare;
    // One code path owns the teleport: it exits the car, resets the movement
    // budget and pushes a `respawn` event the client already snaps on.
    room.teleportPlayer(player, destination.x, destination.z, destination.y);
    this.cooldowns.set(player.id, now + TAXI.cooldownSec);
    room.notify(
      player.id,
      `Taxi: tới ${destination.name} (-$${TAXI.fare}). Nghỉ ${TAXI.cooldownSec}s trước chuyến kế tiếp.`,
      'ok',
    );
    return { ok: true, destination };
  }

  /** Cleans cooldowns for players who left, so the map does not grow forever. */
  tick(now: number, room: TaxiRoomBridge): void {
    if (this.cooldowns.size === 0) return;
    for (const [playerId, until] of this.cooldowns) {
      if (!room.players.has(playerId) || until <= now) this.cooldowns.delete(playerId);
    }
  }
}
