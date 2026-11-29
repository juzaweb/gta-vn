import { describe, expect, it } from 'vitest';
import { PLAYER } from '../shared/config';
import { makeAabb, resolveCircleV } from '../shared/math';
import { createPlayerState, stepPlayer } from '../shared/sim/player';
import type { FootInput } from '../shared/sim/player';
import { flatWorld } from './support/world';

const DT = 1 / 30;
const STEP_UP = 0.35;

function footInput(overrides: Partial<FootInput> = {}): FootInput {
  return {
    forward: 0,
    strafe: 0,
    jump: false,
    sprint: false,
    dt: DT,
    yaw: 0,
    pitch: 0,
    ...overrides,
  };
}

/** A 20 m pedestrian tunnel running toward -z: roof 7..8.5, walls 0..7. */
function tunnel() {
  const roof = makeAabb(0, -10, 4, 20, 1.5, 7);
  const left = makeAabb(-2.5, -10, 1, 20, 7, 0);
  const right = makeAabb(2.5, -10, 1, 20, 7, 0);
  return { roof, left, right, world: flatWorld([roof, left, right]) };
}

describe('resolveCircleV', () => {
  it('walks a body under a roof while still blocking its side walls', () => {
    const roof = makeAabb(0, 0, 4, 4, 1.5, 7);
    const wall = makeAabb(2.5, 0, 1, 4, 7, 0);

    const under = { x: 0, z: 0 };
    expect(resolveCircleV(under, PLAYER.radius, [roof, wall], 2, 0, 1.8)).toBe(false);
    expect(under).toEqual({ x: 0, z: 0 });

    const side = { x: 2.1, z: 0 };
    expect(resolveCircleV(side, PLAYER.radius, [roof, wall], 2, 0, 1.8)).toBe(true);
    expect(side.x).toBeLessThan(2.1);
  });
});

describe('vertical player collision', () => {
  it('walks straight through a tunnel instead of being ejected by its roof', () => {
    const { world } = tunnel();
    const state = createPlayerState(0, 2);
    for (let i = 0; i < 300; i++) {
      stepPlayer(state, footInput({ forward: 1 }), world);
    }
    expect(state.z).toBeLessThan(-18);
    expect(state.y).toBe(0);
    expect(state.onGround).toBe(true);
  });

  it('stands on the tunnel roof without sinking through it', () => {
    const { world } = tunnel();
    const state = createPlayerState(0, -10, 0, 8.5);
    for (let i = 0; i < 60; i++) stepPlayer(state, footInput(), world);
    expect(state.y).toBeCloseTo(8.5, 5);
    expect(state.onGround).toBe(true);
  });

  it('climbs 0.30 m stairs one step at a time up to the rooftop', () => {
    const stairs = [];
    const steps = 5;
    for (let i = 0; i < steps; i++) {
      stairs.push(makeAabb(0, 0.5 - i * 1.0, 3, 1.0, (i + 1) * 0.3));
    }
    const world = flatWorld(stairs);
    const state = createPlayerState(0, 2);
    const top = steps * 0.3;
    let peak = 0;
    for (let i = 0; i < 120; i++) {
      stepPlayer(state, footInput({ forward: 1 }), world);
      peak = Math.max(peak, state.y);
      if (state.y >= top - 1e-6) break;
    }
    expect(peak).toBeGreaterThanOrEqual(top - 1e-6);
    expect(peak).toBeLessThanOrEqual(top + 1e-6);
    expect(state.onGround).toBe(true);
  });

  it('refuses to teleport up a terrain cliff taller than the step height', () => {
    const world = flatWorld([], (_x, z) => (z < -1 ? 3 : 0));
    const state = createPlayerState(0, 0);
    for (let i = 0; i < 90; i++) stepPlayer(state, footInput({ forward: 1 }), world);
    expect(state.y).toBeLessThan(STEP_UP);
    expect(state.z).toBeGreaterThan(-1.05);
  });

  it('sticks to a 20° downhill instead of bouncing off it', () => {
    const grade = Math.tan((20 * Math.PI) / 180);
    const world = flatWorld([], (_x, z) => (z < 0 ? z * grade : 0));
    const state = createPlayerState(0, 0);
    let airborne = 0;
    for (let i = 0; i < 300; i++) {
      stepPlayer(state, footInput({ forward: 1 }), world);
      if (!state.onGround) airborne++;
    }
    expect(airborne).toBe(0);
    expect(state.z).toBeLessThan(-20);
    expect(state.y).toBeCloseTo(world.ground(state.x, state.z), 3);
  });

  it('hurts a player who drops from a roof', () => {
    const roof = makeAabb(0, 0, 20, 20, 12);
    const world = flatWorld([roof]);
    const state = createPlayerState(0, 0, 0, 12);
    stepPlayer(state, footInput(), world);
    expect(state.y).toBeCloseTo(12, 5);

    // Step off the roof edge and let gravity take over.
    state.x = 15;
    let damage = 0;
    let landed = false;
    for (let i = 0; i < 300 && !landed; i++) {
      const result = stepPlayer(state, footInput(), world);
      landed = result.landed;
      damage += result.fallDamage;
    }
    expect(landed).toBe(true);
    expect(state.y).toBe(0);
    expect(damage).toBeGreaterThan(0);
    expect(damage).toBeLessThanOrEqual(90);
  });
});
