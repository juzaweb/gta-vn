import { isHeliType, VEHICLE_BY_INDEX, VEHICLE_TUNING_FLAG } from '../../shared/config';
import type { VehicleType } from '../../shared/config';
import type { InputMessage, SelfSnapshot, VehicleRow } from '../../shared/protocol';
import { createHeliState, stepHelicopter } from '../../shared/sim/helicopter';
import type { HeliState } from '../../shared/sim/helicopter';
import { createPlayerState, stepPlayer } from '../../shared/sim/player';
import type { PlayerMoveState } from '../../shared/sim/player';
import { createCarState, stepVehicle, tickNitro } from '../../shared/sim/vehicle';
import type { CarState } from '../../shared/sim/vehicle';
import type { StepWorld } from '../../shared/sim/world';

interface PendingStep {
  seq: number;
  mode: 'foot' | 'car' | 'heli' | 'locked';
  message: InputMessage;
  /** Resolved once when the input was sampled so replays stay deterministic. */
  nitroActive: boolean;
}

/** Horizontal error, metres, past which the visual is teleported to the prediction. */
export const VISUAL_SNAP_XZ_SQ = 16;
/** Vertical error, metres, past which the visual snaps. */
export const VISUAL_SNAP_Y = 4;

/**
 * Whether a smoothed visual has drifted too far from the authoritative
 * prediction. Terrain makes `y` move every tick, so the vertical axis gets its
 * own threshold instead of sharing the flat 4 m sphere.
 */
export function visualNeedsSnap(errorX: number, errorY: number, errorZ: number): boolean {
  return errorX * errorX + errorZ * errorZ > VISUAL_SNAP_XZ_SQ || Math.abs(errorY) > VISUAL_SNAP_Y;
}

export class Predictor {
  state: PlayerMoveState;
  car: CarState | null = null;
  /** Flight state of the airframe the local player is piloting. */
  heli: HeliState | null = null;
  carId = 0;
  carType: VehicleType = 'sedan';
  /** -1 on foot, 0 = driver, >= 1 = passenger. */
  seat = -1;
  pending: PendingStep[] = [];
  engineLevel = 0;
  hasNitro = false;
  /** Locally simulated nitro gauge, re-synced from `SelfSnapshot.nitro`. */
  nitro = 0;
  /** True while the client is spending nitro, drives the visual effects. */
  boosting = false;

  constructor(x: number, z: number, yaw: number) {
    this.state = createPlayerState(x, z, yaw);
  }

  reset(x: number, z: number, yaw: number, y = 0): void {
    this.state = createPlayerState(x, z, yaw, y);
    this.car = null;
    this.heli = null;
    this.carId = 0;
    this.seat = -1;
    this.pending.length = 0;
    this.engineLevel = 0;
    this.hasNitro = false;
    this.nitro = 0;
    this.boosting = false;
  }

  step(message: InputMessage, world: StepWorld): void {
    const mode: PendingStep['mode'] =
      this.seat > 0 ? 'locked' : this.heli ? 'heli' : this.car ? 'car' : 'foot';
    const pending: PendingStep = {
      seq: message.seq,
      mode,
      message,
      nitroActive: this.car ? this.resolveBoost(message) : false,
    };
    this.pending.push(pending);
    if (this.pending.length > 90) this.pending.shift();
    this.applyStep(pending, world);
  }

  private resolveBoost(message: InputMessage): boolean {
    return (
      this.hasNitro &&
      this.nitro > 0 &&
      message.boost === true &&
      message.throttle > 0 &&
      !message.handbrake
    );
  }

  private applyStep(step: PendingStep, world: StepWorld): void {
    const message = step.message;
    if (step.mode === 'locked') {
      // Passengers are driven by the server: position comes from snapshots only.
      return;
    }
    if (step.mode === 'heli') {
      if (!this.heli) return;
      stepHelicopter(
        this.heli,
        {
          throttle: message.throttle,
          steer: message.steer,
          lift: message.lift ?? 0,
          dt: message.dt,
        },
        this.carType,
        world,
      );
      this.state.x = this.heli.x;
      this.state.y = this.heli.y;
      this.state.z = this.heli.z;
      this.state.yaw = this.heli.yaw;
      this.state.vx = 0;
      this.state.vz = 0;
      this.state.vy = 0;
      this.state.onGround = this.heli.y <= world.ground(this.heli.x, this.heli.z) + 0.01;
      return;
    }
    if (step.mode === 'car') {
      if (!this.car) return;
      stepVehicle(
        this.car,
        {
          throttle: message.throttle,
          steer: message.steer,
          handbrake: message.handbrake,
          dt: message.dt,
        },
        this.carType,
        world,
        { engineLevel: this.engineLevel, nitroActive: step.nitroActive },
      );
      if (this.hasNitro) {
        this.nitro = tickNitro(this.nitro, {
          dt: message.dt,
          boosting: step.nitroActive,
          handbrake: message.handbrake,
        });
      }
      this.boosting = step.nitroActive && this.nitro > 0;
      this.state.x = this.car.x;
      this.state.z = this.car.z;
      this.state.y = this.car.y;
      this.state.yaw = this.car.yaw;
      this.state.vx = 0;
      this.state.vz = 0;
      this.state.vy = this.car.vy;
      this.state.onGround = !this.car.airborne;
      return;
    }

    stepPlayer(
      this.state,
      {
        forward: message.forward,
        strafe: message.strafe,
        jump: message.jump,
        sprint: message.sprint,
        dt: message.dt,
        yaw: message.yaw,
        pitch: message.pitch,
      },
      world,
    );
  }

  applyServer(
    self: SelfSnapshot,
    vehicles: Map<number, VehicleRow>,
    world: StepWorld,
  ): void {
    this.seat = self.seat;
    if (self.inVehicle !== 0) {
      const row = vehicles.get(self.inVehicle);
      if (row) {
        this.carType = VEHICLE_BY_INDEX[row[1]] ?? 'sedan';
        this.carId = self.inVehicle;
        if (isHeliType(this.carType)) {
          this.car = null;
          if (!this.heli) {
            this.heli = createHeliState(row[2], row[4], row[5], row[3]);
          } else {
            this.heli.x = row[2];
            this.heli.y = row[3];
            this.heli.z = row[4];
            this.heli.yaw = row[5];
          }
        } else {
          this.heli = null;
          if (!this.car) {
            this.car = createCarState(row[2], row[4], row[5], row[3]);
          } else {
            this.car.x = row[2];
            this.car.y = row[3];
            this.car.z = row[4];
            this.car.yaw = row[5];
            this.car.pitch = row[13] ?? 0;
            this.car.roll = row[14] ?? 0;
          }
          this.car.speed = row[6];
          this.car.steer = 0;
        }
      } else if (this.carId !== self.inVehicle) {
        this.carId = self.inVehicle;
        this.car = null;
        this.heli = null;
        this.state.y = self.y;
      }
      this.engineLevel = self.tuning & VEHICLE_TUNING_FLAG.engineMask;
      this.hasNitro = (self.tuning & VEHICLE_TUNING_FLAG.nitro) !== 0;
      this.nitro = self.nitro;
    } else {
      this.car = null;
      this.heli = null;
      this.carId = 0;
      this.engineLevel = 0;
      this.hasNitro = false;
      this.nitro = 0;
      this.boosting = false;
    }

    this.state.x = self.x;
    this.state.y = self.y;
    this.state.z = self.z;
    this.state.vx = self.vx;
    this.state.vy = self.vy;
    this.state.vz = self.vz;
    this.state.yaw = self.yaw;
    this.state.parachuting = self.parachuting;
    // The server knows whether the player stands on the ground; on the asteroid
    // `y` goes far above 0 on the hills, so the old `y <= 0.001` test left every
    // client outside downtown airborne. Only an old server without the field
    // falls back to sampling the terrain locally.
    this.state.onGround =
      self.onGround ?? self.y <= world.ground(self.x, self.z) + 0.02;
    // The server owns the drop peak: a client that reconnects mid-fall must not
    // invent damage from a peak it never saw.
    this.state.fallPeakY = self.y;

    this.pending = this.pending.filter((step) => step.seq > self.seq);
    for (const step of this.pending) this.applyStep(step, world);

    if (this.heli && this.seat <= 0) {
      this.state.x = this.heli.x;
      this.state.y = this.heli.y;
      this.state.z = this.heli.z;
      this.state.yaw = this.heli.yaw;
    }
    if (this.car && this.seat <= 0) {
      this.state.x = this.car.x;
      this.state.z = this.car.z;
      this.state.y = this.car.y;
      this.state.yaw = this.car.yaw;
      this.state.vy = this.car.vy;
      this.state.onGround = !this.car.airborne;
    }
  }
}
