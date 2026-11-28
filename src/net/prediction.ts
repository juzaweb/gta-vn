import { VEHICLE_BY_INDEX } from '../../shared/config';
import type { VehicleType } from '../../shared/config';
import type { Aabb } from '../../shared/math';
import type { InputMessage, SelfSnapshot, VehicleRow } from '../../shared/protocol';
import { createPlayerState, stepPlayer } from '../../shared/sim/player';
import type { PlayerMoveState } from '../../shared/sim/player';
import { createCarState, stepVehicle } from '../../shared/sim/vehicle';
import type { CarState } from '../../shared/sim/vehicle';

interface PendingStep {
  seq: number;
  mode: 'foot' | 'car';
  message: InputMessage;
}

export class Predictor {
  state: PlayerMoveState;
  car: CarState | null = null;
  carId = 0;
  carType: VehicleType = 'sedan';
  pending: PendingStep[] = [];

  constructor(x: number, z: number, yaw: number) {
    this.state = createPlayerState(x, z, yaw);
  }

  reset(x: number, z: number, yaw: number): void {
    this.state = createPlayerState(x, z, yaw);
    this.car = null;
    this.carId = 0;
    this.pending.length = 0;
  }

  step(message: InputMessage, colliders: readonly Aabb[]): void {
    const pending: PendingStep = {
      seq: message.seq,
      mode: this.car ? 'car' : 'foot',
      message,
    };
    this.pending.push(pending);
    if (this.pending.length > 90) this.pending.shift();
    this.applyStep(pending, colliders);
  }

  private applyStep(step: PendingStep, colliders: readonly Aabb[]): void {
    const message = step.message;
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
        colliders,
      );
      this.state.x = this.car.x;
      this.state.z = this.car.z;
      this.state.y = 0;
      this.state.yaw = this.car.yaw;
      this.state.vx = 0;
      this.state.vz = 0;
      this.state.vy = 0;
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
      colliders,
    );
  }

  applyServer(
    self: SelfSnapshot,
    vehicles: Map<number, VehicleRow>,
    colliders: readonly Aabb[],
  ): void {
    if (self.inVehicle !== 0) {
      const row = vehicles.get(self.inVehicle);
      if (row) {
        this.carType = VEHICLE_BY_INDEX[row[1]] ?? 'sedan';
        this.carId = self.inVehicle;
        if (!this.car) {
          this.car = createCarState(row[2], row[4], row[5]);
        } else {
          this.car.x = row[2];
          this.car.z = row[4];
          this.car.yaw = row[5];
        }
        this.car.speed = row[6];
        this.car.steer = 0;
      } else if (!this.car || this.carId !== self.inVehicle) {
        this.carId = self.inVehicle;
        this.car = createCarState(self.x, self.z, self.yaw);
      }
    } else {
      this.car = null;
      this.carId = 0;
    }

    this.state.x = self.x;
    this.state.y = self.y;
    this.state.z = self.z;
    this.state.vx = self.vx;
    this.state.vy = self.vy;
    this.state.vz = self.vz;
    this.state.yaw = self.yaw;
    this.state.onGround = self.y <= 0.001;

    this.pending = this.pending.filter((step) => step.seq > self.seq);
    for (const step of this.pending) this.applyStep(step, colliders);

    if (this.car) {
      this.state.x = this.car.x;
      this.state.z = this.car.z;
      this.state.y = 0;
      this.state.yaw = this.car.yaw;
    }
  }
}
