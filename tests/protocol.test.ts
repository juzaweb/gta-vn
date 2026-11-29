import { describe, expect, it } from 'vitest';
import { NEON_COLORS, PROTOCOL_VERSION } from '../shared/config';
import {
  isValidBountySnapshot,
  isValidHeistSnapshot,
  isValidProgressionMessage,
  parseClientMessage,
  sanitizeChat,
  sanitizeGangTag,
  sanitizeName,
} from '../shared/protocol';
import type { WelcomeMessage } from '../shared/protocol';
import { TERRAIN_M, TERRAIN_VERSION } from '../shared/terrain';

describe('welcome payload', () => {
  it('carries the terrain signature and the vertical spawn', () => {
    const welcome: WelcomeMessage = {
      t: 'welcome',
      id: 1,
      version: PROTOCOL_VERSION,
      tick: 0,
      cfg: {
        tickRate: 20,
        inputStep: 1 / 30,
        interest: 200,
        maxPlayers: 64,
        worldSeed: 1337,
        worldSize: 576,
        worldVersion: 'deadbeef',
        terrainVersion: TERRAIN_VERSION,
        terrainRes: TERRAIN_M.res,
      },
      profile: { name: 'Tester', money: 0, skin: 0 },
      spawn: { x: 0, y: 12.5, z: 0, yaw: 0 },
      worldTime: 0.3,
      weather: 'clear',
      roster: [],
    };
    const parsed = JSON.parse(JSON.stringify(welcome)) as WelcomeMessage;
    expect(parsed.version).toBe(11);
    expect(parsed.cfg.terrainVersion).toBe(TERRAIN_VERSION);
    expect(parsed.cfg.terrainRes).toBe(TERRAIN_M.res);
    expect(parsed.spawn.y).toBe(12.5);
  });
});

describe('protocol validation', () => {
  it('accepts a valid join', () => {
    const result = parseClientMessage(JSON.stringify({ t: 'join', token: 'abcdefgh12345678', name: 'Tài Xế' }));
    expect(result.ok).toBe(true);
    if (result.ok && result.msg.t === 'join') expect(result.msg.name).toBe('Tài Xế');
  });

  it('rejects malformed json and unknown types', () => {
    expect(parseClientMessage('{oops').ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ t: 'nope' })).ok).toBe(false);
  });

  it('rejects invalid tokens and names', () => {
    expect(parseClientMessage(JSON.stringify({ t: 'join', token: 'short', name: 'Ok Name' })).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ t: 'join', token: 'abcdefgh12345678', name: 'a' })).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ t: 'join', token: 'abcdefgh12345678', name: '<script>' })).ok).toBe(false);
  });

  it('validates input ranges and normalizes the weapon index', () => {
    const base = {
      t: 'input',
      seq: 1,
      dt: 1 / 30,
      forward: 1,
      strafe: 0,
      yaw: 0.5,
      pitch: 0,
      jump: false,
      sprint: true,
      throttle: 0,
      steer: 0,
      handbrake: false,
      weapon: 1,
      lights: false,
    };
    const good = parseClientMessage(JSON.stringify(base));
    expect(good.ok).toBe(true);
    if (good.ok && good.msg.t === 'input') expect(good.msg.weapon).toBe(1);

    expect(parseClientMessage(JSON.stringify({ ...base, dt: 0.9 })).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ ...base, forward: 4 })).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ ...base, yaw: Number.NaN })).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ ...base, pitch: 3 })).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ ...base, weapon: 'smg' })).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ ...base, lights: 'on' })).ok).toBe(false);

    const lit = parseClientMessage(JSON.stringify({ ...base, lights: true }));
    expect(lit.ok).toBe(true);
    if (lit.ok && lit.msg.t === 'input') expect(lit.msg.lights).toBe(true);
  });

  it('validates shoot and vehicle messages', () => {
    expect(parseClientMessage(JSON.stringify({ t: 'shoot', seq: 3, yaw: 1, pitch: -0.2 })).ok).toBe(true);
    expect(parseClientMessage(JSON.stringify({ t: 'shoot', seq: 3, yaw: 1 })).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ t: 'vehicle', action: 'enter' })).ok).toBe(true);
    expect(parseClientMessage(JSON.stringify({ t: 'vehicle', action: 'fly' })).ok).toBe(false);
  });

  it('validates interact and shop messages and weapon indices 0..3', () => {
    expect(parseClientMessage(JSON.stringify({ t: 'interact' })).ok).toBe(true);
    expect(parseClientMessage(JSON.stringify({ t: 'shop', item: 'shotgun' })).ok).toBe(true);
    expect(parseClientMessage(JSON.stringify({ t: 'shop', item: 'armor' })).ok).toBe(true);
    expect(parseClientMessage(JSON.stringify({ t: 'shop', item: 'bazooka' })).ok).toBe(false);

    const input3 = parseClientMessage(
      JSON.stringify({
        t: 'input',
        seq: 2,
        dt: 1 / 30,
        forward: 0,
        strafe: 0,
        yaw: 0,
        pitch: 0,
        jump: false,
        sprint: false,
        throttle: 0,
        steer: 0,
        handbrake: false,
        weapon: 2,
        lights: false,
      }),
    );
    expect(input3.ok).toBe(true);
    if (input3.ok && input3.msg.t === 'input') expect(input3.msg.weapon).toBe(2);
  });

  it('validates the boost flag on inputs and defaults it to false', () => {
    const base = {
      t: 'input',
      seq: 1,
      dt: 1 / 30,
      forward: 0,
      strafe: 0,
      yaw: 0,
      pitch: 0,
      jump: false,
      sprint: false,
      throttle: 1,
      steer: 0,
      handbrake: false,
      weapon: 0,
      lights: false,
    };
    const off = parseClientMessage(JSON.stringify(base));
    expect(off.ok).toBe(true);
    if (off.ok && off.msg.t === 'input') expect(off.msg.boost).toBe(false);

    const on = parseClientMessage(JSON.stringify({ ...base, boost: true }));
    expect(on.ok).toBe(true);
    if (on.ok && on.msg.t === 'input') expect(on.msg.boost).toBe(true);

    expect(parseClientMessage(JSON.stringify({ ...base, boost: 'yes' })).ok).toBe(false);
  });

  it('validates and defaults the helicopter collective', () => {
    const base = {
      t: 'input',
      seq: 1,
      dt: 1 / 30,
      forward: 0,
      strafe: 0,
      yaw: 0,
      pitch: 0,
      jump: false,
      sprint: false,
      throttle: 0,
      steer: 0,
      handbrake: false,
      weapon: 0,
      lights: false,
    };
    const idle = parseClientMessage(JSON.stringify(base));
    expect(idle.ok).toBe(true);
    if (idle.ok && idle.msg.t === 'input') expect(idle.msg.lift).toBe(0);

    const climb = parseClientMessage(JSON.stringify({ ...base, lift: 1 }));
    expect(climb.ok).toBe(true);
    if (climb.ok && climb.msg.t === 'input') expect(climb.msg.lift).toBe(1);

    const sink = parseClientMessage(JSON.stringify({ ...base, lift: -0.5 }));
    if (sink.ok && sink.msg.t === 'input') expect(sink.msg.lift).toBe(-0.5);

    expect(parseClientMessage(JSON.stringify({ ...base, lift: 3 })).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ ...base, lift: 'up' })).ok).toBe(false);
  });

  it('validates tune messages and clamps the neon palette index', () => {
    const nitro = parseClientMessage(JSON.stringify({ t: 'tune', upgrade: 'nitro' }));
    expect(nitro.ok).toBe(true);
    if (nitro.ok && nitro.msg.t === 'tune') {
      expect(nitro.msg.upgrade).toBe('nitro');
      expect(nitro.msg.neon).toBeUndefined();
    }

    const neon = parseClientMessage(JSON.stringify({ t: 'tune', upgrade: 'neon', neon: 3 }));
    expect(neon.ok).toBe(true);
    if (neon.ok && neon.msg.t === 'tune') expect(neon.msg.neon).toBe(3);

    const low = parseClientMessage(JSON.stringify({ t: 'tune', upgrade: 'neon', neon: -4 }));
    if (low.ok && low.msg.t === 'tune') expect(low.msg.neon).toBe(1);
    const high = parseClientMessage(JSON.stringify({ t: 'tune', upgrade: 'neon', neon: 99 }));
    if (high.ok && high.msg.t === 'tune') expect(high.msg.neon).toBe(NEON_COLORS.length);

    expect(parseClientMessage(JSON.stringify({ t: 'tune', upgrade: 'spoiler' })).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ t: 'tune' })).ok).toBe(false);
  });
});

describe('gang and safehouse messages', () => {
  it('accepts valid gang create/join/leave/kick messages', () => {
    const create = parseClientMessage(
      JSON.stringify({ t: 'gang', action: 'create', tag: 'vns', name: 'Băng Sài Gòn', color: 0xf0b429 }),
    );
    expect(create.ok).toBe(true);
    if (create.ok && create.msg.t === 'gang') {
      expect(create.msg.tag).toBe('VNS');
      expect(create.msg.name).toBe('Băng Sài Gòn');
      expect(create.msg.color).toBe(0xf0b429);
    }

    const bare = parseClientMessage(JSON.stringify({ t: 'gang', action: 'create', tag: 'AB' }));
    expect(bare.ok).toBe(true);
    if (bare.ok && bare.msg.t === 'gang') {
      expect(bare.msg.tag).toBe('AB');
      expect(bare.msg.color).toBeUndefined();
    }

    expect(parseClientMessage(JSON.stringify({ t: 'gang', action: 'join', tag: 'G1' })).ok).toBe(true);
    expect(parseClientMessage(JSON.stringify({ t: 'gang', action: 'leave' })).ok).toBe(true);
    expect(
      parseClientMessage(JSON.stringify({ t: 'gang', action: 'kick', tag: 'G1', target: 7 })).ok,
    ).toBe(true);
  });

  it('rejects malformed gang messages', () => {
    expect(parseClientMessage(JSON.stringify({ t: 'gang', action: 'explode', tag: 'AB' })).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ t: 'gang', action: 'create', tag: 'A' })).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ t: 'gang', action: 'create', tag: 'TOOLONG' })).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ t: 'gang', action: 'join', tag: 'a b' })).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ t: 'gang', action: 'kick', tag: 'AB' })).ok).toBe(false);
    expect(
      parseClientMessage(JSON.stringify({ t: 'gang', action: 'create', tag: 'AB', color: 'gold' })).ok,
    ).toBe(false);
  });

  it('validates safehouse actions and poi ids', () => {
    expect(parseClientMessage(JSON.stringify({ t: 'safehouse', action: 'buy', poi: 10 })).ok).toBe(true);
    expect(parseClientMessage(JSON.stringify({ t: 'safehouse', action: 'rest', poi: 11 })).ok).toBe(true);
    expect(
      parseClientMessage(JSON.stringify({ t: 'safehouse', action: 'spawn_toggle', poi: 12 })).ok,
    ).toBe(true);
    expect(parseClientMessage(JSON.stringify({ t: 'safehouse', action: 'sell', poi: 10 })).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ t: 'safehouse', action: 'buy', poi: 0 })).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ t: 'safehouse', action: 'buy' })).ok).toBe(false);
  });

  it('normalizes gang tags for display', () => {
    expect(sanitizeGangTag('vns')).toBe('VNS');
    expect(sanitizeGangTag(' ab9 ')).toBe('AB9');
    expect(sanitizeGangTag('a')).toBeNull();
    expect(sanitizeGangTag('TOOLONG')).toBeNull();
    expect(sanitizeGangTag('A-B')).toBeNull();
    expect(sanitizeGangTag(42)).toBeNull();
  });
});

describe('heist snapshot validation', () => {
  const valid = {
    stage: 'escape',
    timeLeft: 120.5,
    objective: 'deliver',
    x: 10,
    z: -20,
    bankX: 10,
    bankZ: -60,
    progress: 1,
    heat: 0.4,
    overheat: 0,
    alarm: true,
    bags: 2,
    bagValue: 640,
    participants: 3,
    drop: { x: 4, z: 8 },
  };

  it('accepts a well-formed snapshot', () => {
    expect(isValidHeistSnapshot(valid)).toBe(true);
    const withoutDrop: Record<string, unknown> = { ...valid };
    delete withoutDrop.drop;
    expect(isValidHeistSnapshot(withoutDrop)).toBe(true);
  });

  it('rejects malformed heist snapshots', () => {
    expect(isValidHeistSnapshot(null)).toBe(false);
    expect(isValidHeistSnapshot({ ...valid, stage: 'done' })).toBe(false);
    expect(isValidHeistSnapshot({ ...valid, objective: 'flee' })).toBe(false);
    expect(isValidHeistSnapshot({ ...valid, timeLeft: -1 })).toBe(false);
    expect(isValidHeistSnapshot({ ...valid, progress: 1.4 })).toBe(false);
    expect(isValidHeistSnapshot({ ...valid, heat: -0.2 })).toBe(false);
    expect(isValidHeistSnapshot({ ...valid, overheat: -1 })).toBe(false);
    expect(isValidHeistSnapshot({ ...valid, alarm: 'yes' })).toBe(false);
    expect(isValidHeistSnapshot({ ...valid, bags: 1.5 })).toBe(false);
    expect(isValidHeistSnapshot({ ...valid, bagValue: -5 })).toBe(false);
    expect(isValidHeistSnapshot({ ...valid, participants: 0 })).toBe(false);
    expect(isValidHeistSnapshot({ ...valid, drop: { x: 1 } })).toBe(false);
  });
});

describe('bounty snapshot validation', () => {
  const valid = {
    targetId: 7,
    targetName: 'Biker',
    x: 12.5,
    z: -30,
    amount: 800,
    timeLeft: 542.4,
  };

  it('accepts a well-formed snapshot', () => {
    expect(isValidBountySnapshot(valid)).toBe(true);
    expect(isValidBountySnapshot({ ...valid, mine: true })).toBe(true);
  });

  it('rejects malformed bounty snapshots', () => {
    expect(isValidBountySnapshot(null)).toBe(false);
    expect(isValidBountySnapshot({ ...valid, targetId: 0 })).toBe(false);
    expect(isValidBountySnapshot({ ...valid, targetId: 1.5 })).toBe(false);
    expect(isValidBountySnapshot({ ...valid, targetName: '' })).toBe(false);
    expect(isValidBountySnapshot({ ...valid, amount: -250 })).toBe(false);
    expect(isValidBountySnapshot({ ...valid, amount: 100.5 })).toBe(false);
    expect(isValidBountySnapshot({ ...valid, timeLeft: -1 })).toBe(false);
    expect(isValidBountySnapshot({ ...valid, x: 'far' })).toBe(false);
    expect(isValidBountySnapshot({ ...valid, mine: 'yes' })).toBe(false);
  });
});

describe('casino messages', () => {
  it('accepts the four whitelisted actions', () => {
    const buy = parseClientMessage(JSON.stringify({ t: 'casino', action: 'buy', amount: 100 }));
    expect(buy.ok).toBe(true);
    if (buy.ok && buy.msg.t === 'casino') {
      expect(buy.msg.action).toBe('buy');
      expect(buy.msg.amount).toBe(100);
    }

    const cashout = parseClientMessage(
      JSON.stringify({ t: 'casino', action: 'cashout', amount: 1000 }),
    );
    expect(cashout.ok).toBe(true);

    const spin = parseClientMessage(JSON.stringify({ t: 'casino', action: 'slots', stake: 250 }));
    expect(spin.ok).toBe(true);
    if (spin.ok && spin.msg.t === 'casino') {
      expect(spin.msg.action).toBe('slots');
      expect(spin.msg.stake).toBe(250);
    }

    const wheel = parseClientMessage(
      JSON.stringify({ t: 'casino', action: 'redblack', stake: 50, color: 'black' }),
    );
    expect(wheel.ok).toBe(true);
    if (wheel.ok && wheel.msg.t === 'casino') {
      expect(wheel.msg.color).toBe('black');
      expect(wheel.msg.stake).toBe(50);
    }
  });

  it('rejects unknown actions, bad amounts and bad stakes', () => {
    expect(parseClientMessage(JSON.stringify({ t: 'casino', action: 'spin', stake: 50 })).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ t: 'casino', action: 'buy' })).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ t: 'casino', action: 'buy', amount: 200 })).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ t: 'casino', action: 'buy', amount: -100 })).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ t: 'casino', action: 'buy', amount: '100' })).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ t: 'casino', action: 'slots' })).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ t: 'casino', action: 'slots', stake: 75 })).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ t: 'casino', action: 'slots', stake: 50.5 })).ok).toBe(false);
    expect(
      parseClientMessage(JSON.stringify({ t: 'casino', action: 'slots', stake: 50, color: 'red' })).ok,
    ).toBe(false);
  });

  it('requires a valid roulette colour', () => {
    expect(parseClientMessage(JSON.stringify({ t: 'casino', action: 'redblack', stake: 50 })).ok).toBe(false);
    expect(
      parseClientMessage(JSON.stringify({ t: 'casino', action: 'redblack', stake: 50, color: 'green' }))
        .ok,
    ).toBe(false);
    expect(
      parseClientMessage(JSON.stringify({ t: 'casino', action: 'redblack', stake: 50, color: 1 })).ok,
    ).toBe(false);
  });
});

describe('progression message validation', () => {
  const valid = {
    t: 'progression',
    rp: 1234,
    level: 7,
    unlocked: [{ id: 'kill_10', label: 'Tay Súng Mới', rp: 150, cash: 300, progress: 10, target: 10 }],
    daily: [{ id: '2026-11-28:dayCopKills', label: 'Hạ 5 cảnh sát', target: 5, progress: 2 }],
    dailyClaimed: false,
    counters: { playerKills: 10, copKills: 3 },
    unlockedIds: ['kill_10'],
  };

  it('accepts a well-formed progression message', () => {
    expect(isValidProgressionMessage(valid)).toBe(true);
    expect(isValidProgressionMessage({ ...valid, unlocked: [], unlockedIds: [] })).toBe(true);
  });

  it('rejects malformed progression messages', () => {
    expect(isValidProgressionMessage(null)).toBe(false);
    expect(isValidProgressionMessage({ ...valid, rp: -1 })).toBe(false);
    expect(isValidProgressionMessage({ ...valid, rp: 1.5 })).toBe(false);
    expect(isValidProgressionMessage({ ...valid, level: 0 })).toBe(false);
    expect(isValidProgressionMessage({ ...valid, dailyClaimed: 'no' })).toBe(false);
    expect(isValidProgressionMessage({ ...valid, unlocked: [{ id: 'x' }] })).toBe(false);
    expect(isValidProgressionMessage({ ...valid, daily: [{ id: '', label: 'x', target: 1, progress: 0 }] })).toBe(false);
    expect(isValidProgressionMessage({ ...valid, daily: [{ id: 'a', label: 'x', target: 0, progress: 0 }] })).toBe(false);
    expect(isValidProgressionMessage({ ...valid, counters: { playerKills: -2 } })).toBe(false);
    expect(isValidProgressionMessage({ ...valid, counters: { playerKills: 'ten' } })).toBe(false);
    expect(isValidProgressionMessage({ ...valid, unlockedIds: [42] })).toBe(false);
  });

  it('accepts the objectives claim client message and rejects bad actions', () => {
    const claim = parseClientMessage(JSON.stringify({ t: 'objectives', action: 'claim' }));
    expect(claim.ok).toBe(true);
    expect(parseClientMessage(JSON.stringify({ t: 'objectives', action: 'reset' })).ok).toBe(false);
  });
});

describe('sanitizers', () => {
  it('collapses whitespace and trims names', () => {
    expect(sanitizeName('  Trần   Minh  ')).toBe('Trần Minh');
    expect(sanitizeName('ab')).toBe('ab');
    expect(sanitizeName('a')).toBeNull();
    expect(sanitizeName('bad\u0000name')).toBe('bad name');
  });

  it('truncates long chat messages', () => {
    const text = 'x'.repeat(500);
    const sanitized = sanitizeChat(text);
    expect(sanitized).not.toBeNull();
    expect(Array.from(sanitized!).length).toBe(200);
    expect(sanitizeChat('   ')).toBeNull();
    expect(sanitizeChat(42)).toBeNull();
  });
});
