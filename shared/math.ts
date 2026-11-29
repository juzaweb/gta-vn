export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Vec2 {
  x: number;
  z: number;
}

export interface Aabb {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

export const TAU = Math.PI * 2;

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function damp(current: number, target: number, smoothing: number, dt: number): number {
  return lerp(current, target, 1 - Math.exp(-smoothing * dt));
}

export function moveTowards(current: number, target: number, maxDelta: number): number {
  if (Math.abs(target - current) <= maxDelta) return target;
  return current + Math.sign(target - current) * maxDelta;
}

export function wrapAngle(angle: number): number {
  let a = (angle + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
}

export function angleDelta(from: number, to: number): number {
  return wrapAngle(to - from);
}

export function angleLerp(from: number, to: number, t: number): number {
  return wrapAngle(from + angleDelta(from, to) * t);
}

export function dist2XZ(ax: number, az: number, bx: number, bz: number): number {
  const dx = ax - bx;
  const dz = az - bz;
  return dx * dx + dz * dz;
}

export function forwardX(yaw: number): number {
  return -Math.sin(yaw);
}

export function forwardZ(yaw: number): number {
  return -Math.cos(yaw);
}

export function rightX(yaw: number): number {
  return Math.cos(yaw);
}

export function rightZ(yaw: number): number {
  return -Math.sin(yaw);
}

export function makeAabb(
  x: number,
  z: number,
  width: number,
  depth: number,
  height: number,
  baseY = 0,
): Aabb {
  const halfW = width / 2;
  const halfD = depth / 2;
  return {
    minX: x - halfW,
    maxX: x + halfW,
    minY: baseY,
    maxY: baseY + height,
    minZ: z - halfD,
    maxZ: z + halfD,
  };
}

export function pointInsideAabb(x: number, z: number, box: Aabb, margin = 0): boolean {
  return (
    x >= box.minX - margin &&
    x <= box.maxX + margin &&
    z >= box.minZ - margin &&
    z <= box.maxZ + margin
  );
}

/**
 * Push a circle out of axis-aligned boxes on the XZ plane, respecting the
 * vertical span of the mover. Mutates `pos`.
 *
 * A box is skipped when its top is at or below the feet (step over) or when its
 * base is at or above the head (walk under), so a tunnel roof never ejects the
 * player walking beneath it. `headY` defaults to `feetY + 1.8`.
 *
 * Returns true when a collision was resolved.
 */
export function resolveCircleV(
  pos: Vec2,
  radius: number,
  boxes: readonly Aabb[],
  iterations = 2,
  feetY = 0,
  headY = feetY + 1.8,
): boolean {
  let hit = false;
  for (let pass = 0; pass < iterations; pass++) {
    let moved = false;
    for (const box of boxes) {
      if (box.maxY <= feetY + 0.02) continue;
      if (box.minY >= headY) continue;
      const closestX = clamp(pos.x, box.minX, box.maxX);
      const closestZ = clamp(pos.z, box.minZ, box.maxZ);
      const dx = pos.x - closestX;
      const dz = pos.z - closestZ;
      const d2 = dx * dx + dz * dz;
      if (d2 >= radius * radius) continue;
      hit = true;
      moved = true;
      if (d2 > 1e-8) {
        const d = Math.sqrt(d2);
        const push = radius - d;
        pos.x += (dx / d) * push;
        pos.z += (dz / d) * push;
      } else {
        const left = pos.x - box.minX;
        const right = box.maxX - pos.x;
        const back = pos.z - box.minZ;
        const front = box.maxZ - pos.z;
        const min = Math.min(left, right, back, front);
        if (min === left) pos.x = box.minX - radius;
        else if (min === right) pos.x = box.maxX + radius;
        else if (min === back) pos.z = box.minZ - radius;
        else pos.z = box.maxZ + radius;
      }
    }
    if (!moved) break;
  }
  return hit;
}

/** Slab-method ray/AABB intersection. Returns distance along the ray, or null. */
export function rayAabb(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxT: number,
  box: Aabb,
): number | null {
  let tmin = 0;
  let tmax = maxT;

  if (Math.abs(dx) < 1e-9) {
    if (ox < box.minX || ox > box.maxX) return null;
  } else {
    const inv = 1 / dx;
    let t1 = (box.minX - ox) * inv;
    let t2 = (box.maxX - ox) * inv;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }

  if (Math.abs(dy) < 1e-9) {
    if (oy < box.minY || oy > box.maxY) return null;
  } else {
    const inv = 1 / dy;
    let t1 = (box.minY - oy) * inv;
    let t2 = (box.maxY - oy) * inv;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }

  if (Math.abs(dz) < 1e-9) {
    if (oz < box.minZ || oz > box.maxZ) return null;
  } else {
    const inv = 1 / dz;
    let t1 = (box.minZ - oz) * inv;
    let t2 = (box.maxZ - oz) * inv;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }

  return tmin;
}

export function normalizeXZ(x: number, z: number): { x: number; z: number; len: number } {
  const len = Math.hypot(x, z);
  if (len < 1e-6) return { x: 0, z: 0, len: 0 };
  return { x: x / len, z: z / len, len };
}

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
