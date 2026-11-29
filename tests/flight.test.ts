import { describe, expect, it } from 'vitest';
import { HELI_PHYSICS, PARACHUTE, PLAYER } from '../shared/config';
import { makeAabb } from '../shared/math';
import {
  createHeliState,
  heliSpeed,
  stepHelicopter,
} from '../shared/sim/helicopter';
import type { HeliInput } from '../shared/sim/helicopter';
import {
  canDeployParachute,
  createPlayerState,
  fallDamageFor,
  stepPlayer,
} from '../shared/sim/player';
import type { FootInput } from '../shared/sim/player';
import { flatWorld } from './support/world';

const DT = 1 / 20;
const FLAT = flatWorld();

function heliInput(overrides: Partial<HeliInput> = {}): HeliInput {
  return { throttle: 0, steer: 0, lift: 0, dt: DT, ...overrides };
}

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

describe('helicopter flight', () => {
  it('takes off and climbs while the collective is up', () => {
    const heli = createHeliState(0, 0, 0);
    for (let i = 0; i < 40; i++) stepHelicopter(heli, heliInput({ lift: 1 }), 'heli', FLAT);
    expect(heli.y).toBeGreaterThan(5);
    expect(heli.vy).toBeGreaterThan(0);
    expect(heli.rotor).toBeGreaterThan(0.9);
  });

  it('stays parked with a neutral collective on the pad', () => {
    const heli = createHeliState(0, 0, 0);
    for (let i = 0; i < 30; i++) stepHelicopter(heli, heliInput(), 'heli', FLAT);
    expect(heli.y).toBe(0);
    expect(heli.vy).toBe(0);
  });

  it('climbs, then settles back down and lands when the collective drops', () => {
    const heli = createHeliState(0, 0, 0);
    for (let i = 0; i < 60; i++) stepHelicopter(heli, heliInput({ lift: 1 }), 'heli', FLAT);
    expect(heli.y).toBeGreaterThan(8);

    let result = stepHelicopter(heli, heliInput({ lift: -1 }), 'heli', FLAT);
    for (let i = 0; i < 200 && !result.grounded; i++) {
      result = stepHelicopter(heli, heliInput({ lift: -1 }), 'heli', FLAT);
    }
    expect(result.grounded).toBe(true);
    expect(heli.y).toBe(0);
    expect(heli.vy).toBe(0);
  });

  it('never climbs past the fly ceiling', () => {
    const heli = createHeliState(0, 0, 0);
    for (let i = 0; i < 600; i++) stepHelicopter(heli, heliInput({ lift: 1 }), 'heli', FLAT);
    expect(heli.y).toBeLessThanOrEqual(HELI_PHYSICS.ceiling);
  });

  it('flies over a building once above its roof', () => {
    // A 20 m tower sits directly ahead of the airframe.
    const tower = makeAabb(0, -30, 12, 12, 20);
    const world = flatWorld([tower]);
    const heli = createHeliState(0, 0, 0);
    heli.y = 26;

    let collided = false;
    for (let i = 0; i < 200; i++) {
      const result = stepHelicopter(heli, heliInput({ throttle: 1, lift: 0.2 }), 'heli', world);
      collided = collided || result.collided;
    }
    expect(collided).toBe(false);
    expect(heli.z).toBeLessThan(-30);
    expect(heli.y).toBeGreaterThan(tower.maxY - 1);
  });

  it('is blocked by the same building while flying below its roof', () => {
    const tower = makeAabb(0, -30, 12, 12, 20);
    const world = flatWorld([tower]);
    const heli = createHeliState(0, 0, 0);
    heli.y = 6;

    let collided = false;
    for (let i = 0; i < 200; i++) {
      const result = stepHelicopter(heli, heliInput({ throttle: 1 }), 'heli', world);
      heli.y = 6;
      heli.vy = 0;
      collided = collided || result.collided;
    }
    expect(collided).toBe(true);
    expect(heli.z).toBeGreaterThan(tower.maxZ);
  });

  it('reports the impact speed and keeps the airframe inside the city wall', () => {
    const wall = makeAabb(0, -6, 30, 2, 60);
    const world = flatWorld([wall]);
    const heli = createHeliState(0, 0, 0);
    heli.y = 20;
    let impact = 0;
    for (let i = 0; i < 60; i++) {
      const result = stepHelicopter(heli, heliInput({ throttle: 1 }), 'heli', world);
      impact = Math.max(impact, result.impactSpeed);
    }
    expect(impact).toBeGreaterThan(1);
    expect(heliSpeed(heli)).toBeLessThan(impact);
  });

  it('is deterministic for identical inputs', () => {
    const a = createHeliState(4, 4, 0.3);
    const b = createHeliState(4, 4, 0.3);
    const tower = makeAabb(0, 20, 10, 10, 40);
    const world = flatWorld([tower]);
    for (let i = 0; i < 90; i++) {
      const input = heliInput({ throttle: 0.6, steer: 0.3, lift: 0.4 });
      stepHelicopter(a, input, 'police_heli', world);
      stepHelicopter(b, input, 'police_heli', world);
    }
    expect(a).toEqual(b);
  });
});

describe('parachute and fall damage', () => {
  it('deploys above the safe altitude and clamps the fall rate', () => {
    const state = createPlayerState(0, 0);
    state.y = 40;
    state.onGround = false;
    state.vy = -20;

    expect(canDeployParachute(state)).toBe(true);
    const result = stepPlayer(state, footInput({ jump: true }), FLAT);
    expect(result.parachuteDeployed).toBe(true);
    expect(state.parachuting).toBe(true);

    for (let i = 0; i < 40; i++) stepPlayer(state, footInput(), FLAT);
    expect(state.vy).toBe(-PARACHUTE.fallSpeed);
  });

  it('refuses to open a canopy too low or while standing', () => {
    const low = createPlayerState(0, 0);
    low.y = 2;
    low.onGround = false;
    low.vy = -20;
    expect(canDeployParachute(low)).toBe(false);

    const calm = createPlayerState(0, 0);
    calm.y = 40;
    calm.onGround = false;
    calm.vy = -3;
    expect(canDeployParachute(calm)).toBe(false);
  });

  it('lands safely under the canopy with no fall damage', () => {
    const state = createPlayerState(0, 0);
    state.y = 45;
    state.onGround = false;
    state.vy = -20;
    state.fallPeakY = 45;
    stepPlayer(state, footInput({ jump: true }), FLAT);

    let damage = 0;
    let landed = false;
    for (let i = 0; i < 400 && !landed; i++) {
      const result = stepPlayer(state, footInput(), FLAT);
      landed = result.landed;
      damage += result.fallDamage;
    }
    expect(landed).toBe(true);
    expect(state.y).toBe(0);
    expect(state.parachuting).toBe(false);
    expect(damage).toBe(0);
    expect(state.vy).toBe(0);
  });

  it('hurts a jumper who hits the ground without a canopy', () => {
    const state = createPlayerState(0, 0);
    state.y = 30;
    state.onGround = false;
    state.fallPeakY = 30;

    let damage = 0;
    let landed = false;
    for (let i = 0; i < 200 && !landed; i++) {
      const result = stepPlayer(state, footInput(), FLAT);
      landed = result.landed;
      damage += result.fallDamage;
    }
    expect(landed).toBe(true);
    expect(damage).toBeGreaterThan(0);
    expect(damage).toBeLessThanOrEqual(PARACHUTE.maxDamage);
    expect(damage).toBe(fallDamageFor(30));
  });

  it('scales fall damage by drop height and caps it', () => {
    expect(fallDamageFor(PARACHUTE.damageHeight)).toBe(0);
    expect(fallDamageFor(20)).toBeGreaterThan(fallDamageFor(15));
    expect(fallDamageFor(400)).toBe(PARACHUTE.maxDamage);
  });

  it('glides faster horizontally under an open canopy than free-falling', () => {
    const glide = createPlayerState(0, 0);
    glide.y = 60;
    glide.onGround = false;
    glide.vy = -20;
    stepPlayer(glide, footInput({ jump: true }), FLAT);
    for (let i = 0; i < 20; i++) stepPlayer(glide, footInput({ forward: 1 }), FLAT);
    expect(Math.hypot(glide.vx, glide.vz)).toBeGreaterThan(PLAYER.walkSpeed);
    expect(Math.hypot(glide.vx, glide.vz)).toBeLessThanOrEqual(PARACHUTE.glideSpeed + 0.01);
  });

  it('lands on a roof instead of falling through it', () => {
    const roof = makeAabb(0, 0, 16, 16, 12);
    const world = flatWorld([roof]);
    const state = createPlayerState(0, 0);
    state.y = 24;
    state.onGround = false;
    state.fallPeakY = 24;

    for (let i = 0; i < 300; i++) stepPlayer(state, footInput(), world);
    expect(state.y).toBeCloseTo(12, 5);
    expect(state.onGround).toBe(true);
  });
});
