import { describe, expect, it } from 'vitest';
import {
  parseClientMessage,
  sanitizeChat,
  sanitizeName,
} from '../shared/protocol';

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
