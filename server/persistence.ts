import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DEFAULT_UNLOCKED_WEAPONS, PLAYER, SKIN_COLORS } from '../shared/config';
import { hashString } from '../shared/rng';

export interface StoredProfile {
  token: string;
  name: string;
  money: number;
  skin: number;
  x: number;
  z: number;
  yaw: number;
  armor: number;
  unlockedWeapons: number;
}

interface ProfileRow {
  name: string;
  money: number;
  skin: number;
  x: number;
  z: number;
  yaw: number;
  armor: number;
  unlocked_weapons: number;
}

interface ColumnInfo {
  name: string;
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
        armor INTEGER NOT NULL DEFAULT 0,
        unlocked_weapons INTEGER NOT NULL DEFAULT ${DEFAULT_UNLOCKED_WEAPONS},
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
    this.migrateColumns();
  }

  private migrateColumns(): void {
    const columns = this.db.prepare('PRAGMA table_info(players)').all() as unknown as ColumnInfo[];
    const names = new Set(columns.map((c) => c.name));
    if (!names.has('armor')) {
      this.db.exec('ALTER TABLE players ADD COLUMN armor INTEGER NOT NULL DEFAULT 0');
    }
    if (!names.has('unlocked_weapons')) {
      this.db.exec(
        `ALTER TABLE players ADD COLUMN unlocked_weapons INTEGER NOT NULL DEFAULT ${DEFAULT_UNLOCKED_WEAPONS}`,
      );
    }
  }

  load(token: string, name: string): StoredProfile {
    const row = this.db
      .prepare(
        'SELECT name, money, skin, x, z, yaw, armor, unlocked_weapons FROM players WHERE token = ?',
      )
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
        armor: Math.max(0, Math.min(PLAYER.maxArmor, row.armor ?? 0)),
        unlockedWeapons: (row.unlocked_weapons ?? DEFAULT_UNLOCKED_WEAPONS) | DEFAULT_UNLOCKED_WEAPONS,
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
      armor: 0,
      unlockedWeapons: DEFAULT_UNLOCKED_WEAPONS,
    };
    this.db
      .prepare(
        `INSERT INTO players (token, name, money, skin, x, z, yaw, armor, unlocked_weapons, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        token,
        name,
        profile.money,
        profile.skin,
        profile.x,
        profile.z,
        profile.yaw,
        profile.armor,
        profile.unlockedWeapons,
        now,
        now,
      );
    return profile;
  }

  save(profile: StoredProfile): void {
    this.db
      .prepare(
        `INSERT INTO players (token, name, money, skin, x, z, yaw, armor, unlocked_weapons, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(token) DO UPDATE SET
           name = excluded.name,
           money = excluded.money,
           skin = excluded.skin,
           x = excluded.x,
           z = excluded.z,
           yaw = excluded.yaw,
           armor = excluded.armor,
           unlocked_weapons = excluded.unlocked_weapons,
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
        Math.round(profile.armor),
        profile.unlockedWeapons | DEFAULT_UNLOCKED_WEAPONS,
        Date.now(),
        Date.now(),
      );
  }

  close(): void {
    this.db.close();
  }
}
