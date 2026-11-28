import * as THREE from 'three';
import { clamp, rayAabb, wrapAngle } from '../../shared/math';
import type { Aabb } from '../../shared/math';

const MIN_PITCH = -0.6;
const MAX_PITCH = 1.02;
const BASE_FOV = 64;
const NITRO_FOV_KICK = 7;
const ALTITUDE_FOV_KICK = 10;
const FLIGHT_DISTANCE = 13.5;
const PARACHUTE_DISTANCE = 7.4;

export class ThirdPersonCamera {
  yaw = 0;
  pitch = -0.06;
  sensitivity = 0.0022;
  /** 0..1 blend toward the nitro FOV kick, kept smooth frame to frame. */
  private fovBlend = 0;

  private readonly target = new THREE.Vector3();
  private initialized = false;
  private distance = 5.4;

  addMouse(dx: number, dy: number): void {
    this.yaw = wrapAngle(this.yaw - dx * this.sensitivity);
    this.pitch = clamp(this.pitch - dy * this.sensitivity, MIN_PITCH, MAX_PITCH);
  }

  update(
    camera: THREE.PerspectiveCamera,
    position: THREE.Vector3,
    dt: number,
    colliders: readonly Aabb[],
    inVehicle: boolean,
    boostFov = false,
    /** Altitude in metres of the pilot or jumper, `0` on the road. */
    altitude = 0,
    /** True while gliding under a canopy. */
    parachuting = false,
  ): void {
    const flying = inVehicle && altitude > 0.5;
    const targetY = position.y + (inVehicle ? 1.05 : 1.35);
    if (!this.initialized) {
      this.target.set(position.x, targetY, position.z);
      this.initialized = true;
    } else {
      const k = 1 - Math.exp(-16 * dt);
      this.target.x += (position.x - this.target.x) * k;
      this.target.z += (position.z - this.target.z) * k;
      this.target.y += (targetY - this.target.y) * (1 - Math.exp(-10 * dt));
    }

    const desiredDistance = flying
      ? FLIGHT_DISTANCE
      : parachuting
        ? PARACHUTE_DISTANCE
        : inVehicle
          ? 8.4
          : 5.4;
    const cosPitch = Math.cos(this.pitch);
    const dirX = -Math.sin(this.yaw) * cosPitch;
    const dirY = Math.sin(this.pitch);
    const dirZ = -Math.cos(this.yaw) * cosPitch;

    let allowed = desiredDistance;
    for (const box of colliders) {
      const hit = rayAabb(
        this.target.x,
        this.target.y,
        this.target.z,
        -dirX,
        -dirY,
        -dirZ,
        allowed,
        box,
      );
      if (hit !== null) allowed = Math.min(allowed, Math.max(0.9, hit - 0.5));
    }
    this.distance += (allowed - this.distance) * (1 - Math.exp(-20 * dt));
    if (this.distance > allowed) this.distance = allowed;

    const shoulder = flying ? 0.2 : 0.6;
    const offsetX = Math.cos(this.yaw) * shoulder;
    const offsetZ = -Math.sin(this.yaw) * shoulder;
    const eyeY = Math.max(0.4, this.target.y - dirY * this.distance + 0.25);
    camera.position.set(
      this.target.x + offsetX - dirX * this.distance,
      eyeY,
      this.target.z + offsetZ - dirZ * this.distance,
    );
    camera.lookAt(
      this.target.x + offsetX + dirX * 12,
      this.target.y + dirY * 12,
      this.target.z + offsetZ + dirZ * 12,
    );

    // The higher the camera climbs, the wider the lens: the city reads better
    // from a cockpit and a long fall is easier to judge.
    const altitudeKick = flying ? Math.min(1, altitude / 60) * ALTITUDE_FOV_KICK : 0;
    const fovTarget = boostFov ? 1 : 0;
    this.fovBlend += (fovTarget - this.fovBlend) * (1 - Math.exp(-7 * dt));
    const fov = BASE_FOV + NITRO_FOV_KICK * this.fovBlend + altitudeKick;
    if (Math.abs(camera.fov - fov) > 0.01) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  }

  reset(position: THREE.Vector3): void {
    this.initialized = false;
    this.distance = 5.4;
    this.target.set(position.x, position.y + 1.35, position.z);
  }
}
