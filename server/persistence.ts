import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PLAYER, SKIN_COLORS } from '../shared/config';
import { hashString } from '../shared/rng';

export interface StoredProfile {
  token: string;
  name: string;
  money: number;
  skin: number;
  x: number;
  z: number;
  yaw: number;
}

interface ProfileRow {
  name: string;
  money: number;
  skin: number;
  x: number;
  z: number;
  yaw: number;
}

export class ProfileStore {
  private readonly db: DatabaseSync;

  constructor(file: string) {
    if (file !== ':memory:') {
      mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
    }
    this.db = new DatabaseSync(file);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS players (
        token TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        money INTEGER NOT NULL DEFAULT 0,
        skin INTEGER NOT NULL DEFAULT 0,
        x REAL NOT NULL DEFAULT 4,
        z REAL NOT NULL DEFAULT 20,
        yaw REAL NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
  }

  load(token: string, name: string): StoredProfile {
    const row = this.db
      .prepare('SELECT name, money, skin, x, z, yaw FROM players WHERE token = ?')
      .get(token) as ProfileRow | undefined;
    if (row) {
      return {
        token,
        name,
        money: row.money,
        skin: row.skin,
        x: row.x,
        z: row.z,
        yaw: row.yaw,
      };
    }
    const now = Date.now();
    const profile: StoredProfile = {
      token,
      name,
      money: PLAYER.startMoney,
      skin: hashString(token) % SKIN_COLORS.length,
      x: 4,
      z: 20,
      yaw: 0,
    };
    this.db
      .prepare(
        'INSERT INTO players (token, name, money, skin, x, z, yaw, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(token, name, profile.money, profile.skin, profile.x, profile.z, profile.yaw, now, now);
    return profile;
  }

  save(profile: StoredProfile): void {
    this.db
      .prepare(
        `INSERT INTO players (token, name, money, skin, x, z, yaw, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(token) DO UPDATE SET
           name = excluded.name,
           money = excluded.money,
           skin = excluded.skin,
           x = excluded.x,
           z = excluded.z,
           yaw = excluded.yaw,
           updated_at = excluded.updated_at`,
      )
      .run(
        profile.token,
        profile.name,
        Math.round(profile.money),
        profile.skin,
        profile.x,
        profile.z,
        profile.yaw,
        Date.now(),
        Date.now(),
      );
  }

  close(): void {
    this.db.close();
  }
}
