import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CASINO, DEFAULT_UNLOCKED_WEAPONS, PLAYER, SKIN_COLORS } from '../shared/config';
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
  chips: number;
  rp: number;
  level: number;
}

/** Lifetime achievement counters, keyed by metric name. */
export interface StoredProgression {
  token: string;
  rp: number;
  level: number;
  counters: Record<string, number>;
}

export interface StoredDaily {
  token: string;
  day: string;
  progress: Record<string, number>;
  claimed: boolean;
}

export interface StoredGang {
  id: number;
  tag: string;
  name: string;
  color: number;
  leaderToken: string;
}

export interface GangMemberRow {
  gangId: number;
  token: string;
  name: string;
  role: 'leader' | 'member';
}

export interface StoredSafehouse {
  poiId: number;
  ownerToken: string;
  savedVehicleType: string | null;
  savedVehicleColor: number | null;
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
  chips: number;
  rp: number;
  level: number;
}

interface ProgressionRow {
  rp: number;
  level: number;
  counters: string;
}

interface DailyRow {
  progress: string;
  claimed: number;
}

interface GangTableRow {
  id: number;
  tag: string;
  name: string;
  color: number;
  leader_token: string;
}

interface GangMemberTableRow {
  gang_id: number;
  token: string;
  name: string;
  role: string;
}

interface SafehouseTableRow {
  poi_id: number;
  owner_token: string;
  saved_vehicle_type: string | null;
  saved_vehicle_color: number | null;
}

interface ColumnInfo {
  name: string;
}

/** Parses a JSON counter blob, ignoring corrupt or non-numeric values. */
function parseCounterJson(raw: string): Record<string, number> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, number> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'number' && Number.isFinite(value)) out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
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
        chips INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS gangs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tag TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        color INTEGER NOT NULL,
        leader_token TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS gang_members (
        token TEXT PRIMARY KEY,
        gang_id INTEGER NOT NULL,
        role TEXT NOT NULL DEFAULT 'member',
        joined_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS safehouses (
        poi_id INTEGER PRIMARY KEY,
        owner_token TEXT NOT NULL,
        saved_vehicle_type TEXT,
        saved_vehicle_color INTEGER,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_gang_members_gang ON gang_members(gang_id);
      CREATE TABLE IF NOT EXISTS progression (
        token TEXT PRIMARY KEY,
        rp INTEGER NOT NULL DEFAULT 0,
        level INTEGER NOT NULL DEFAULT 1,
        counters TEXT NOT NULL DEFAULT '{}',
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS achievements (
        token TEXT NOT NULL,
        achievement_id TEXT NOT NULL,
        unlocked_at INTEGER NOT NULL,
        PRIMARY KEY (token, achievement_id)
      );
      CREATE TABLE IF NOT EXISTS daily_objectives (
        token TEXT NOT NULL,
        day TEXT NOT NULL,
        progress TEXT NOT NULL DEFAULT '{}',
        claimed INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (token, day)
      );
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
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
    if (!names.has('chips')) {
      this.db.exec('ALTER TABLE players ADD COLUMN chips INTEGER NOT NULL DEFAULT 0');
    }
    if (!names.has('rp')) {
      this.db.exec('ALTER TABLE players ADD COLUMN rp INTEGER NOT NULL DEFAULT 0');
    }
    if (!names.has('level')) {
      this.db.exec('ALTER TABLE players ADD COLUMN level INTEGER NOT NULL DEFAULT 1');
    }
  }

  load(token: string, name: string): StoredProfile {
    const row = this.db
      .prepare(
        'SELECT name, money, skin, x, z, yaw, armor, unlocked_weapons, chips, rp, level FROM players WHERE token = ?',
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
        chips: Math.max(0, Math.min(CASINO.maxChips, row.chips ?? 0)),
        rp: Math.max(0, Math.round(row.rp ?? 0)),
        level: Math.max(1, Math.round(row.level ?? 1)),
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
      chips: 0,
      rp: 0,
      level: 1,
    };
    this.db
      .prepare(
        `INSERT INTO players (token, name, money, skin, x, z, yaw, armor, unlocked_weapons, chips, rp, level, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        profile.chips,
        profile.rp,
        profile.level,
        now,
        now,
      );
    return profile;
  }

  save(profile: StoredProfile): void {
    this.db
      .prepare(
        `INSERT INTO players (token, name, money, skin, x, z, yaw, armor, unlocked_weapons, chips, rp, level, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(token) DO UPDATE SET
           name = excluded.name,
           money = excluded.money,
           skin = excluded.skin,
           x = excluded.x,
           z = excluded.z,
           yaw = excluded.yaw,
           armor = excluded.armor,
           unlocked_weapons = excluded.unlocked_weapons,
           chips = excluded.chips,
           rp = excluded.rp,
           level = excluded.level,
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
        Math.max(0, Math.min(CASINO.maxChips, Math.round(profile.chips))),
        Math.max(0, Math.round(profile.rp)),
        Math.max(1, Math.round(profile.level)),
        Date.now(),
        Date.now(),
      );
  }

  close(): void {
    this.db.close();
  }

  listGangs(): StoredGang[] {
    const rows = this.db
      .prepare('SELECT id, tag, name, color, leader_token FROM gangs ORDER BY id')
      .all() as unknown as GangTableRow[];
    return rows.map((row) => this.gangFromRow(row));
  }

  findGangByTag(tag: string): StoredGang | null {
    const row = this.db
      .prepare('SELECT id, tag, name, color, leader_token FROM gangs WHERE tag = ?')
      .get(tag) as GangTableRow | undefined;
    return row ? this.gangFromRow(row) : null;
  }

  findGangByMember(token: string): StoredGang | null {
    const row = this.db
      .prepare(
        `SELECT g.id, g.tag, g.name, g.color, g.leader_token
         FROM gangs g JOIN gang_members m ON m.gang_id = g.id
         WHERE m.token = ?`,
      )
      .get(token) as GangTableRow | undefined;
    return row ? this.gangFromRow(row) : null;
  }

  createGang(
    tag: string,
    name: string,
    color: number,
    leaderToken: string,
    leaderName: string,
  ): StoredGang | null {
    const existing = this.findGangByTag(tag);
    if (existing) return null;
    try {
      this.db.exec('BEGIN');
      const now = Date.now();
      const result = this.db
        .prepare(
          `INSERT INTO gangs (tag, name, color, leader_token, created_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(tag, name, color, leaderToken, now);
      const id = Number(result.lastInsertRowid);
      this.db
        .prepare(
          `INSERT INTO gang_members (token, gang_id, role, joined_at)
           VALUES (?, ?, 'leader', ?)
           ON CONFLICT(token) DO UPDATE SET
             gang_id = excluded.gang_id,
             role = excluded.role,
             joined_at = excluded.joined_at`,
        )
        .run(leaderToken, id, now);
      this.renameMember(leaderToken, leaderName);
      this.db.exec('COMMIT');
      return { id, tag, name, color, leaderToken };
    } catch {
      this.db.exec('ROLLBACK');
      return null;
    }
  }

  joinGang(gangId: number, token: string, name: string): boolean {
    const now = Date.now();
    try {
      this.db
        .prepare(
          `INSERT INTO gang_members (token, gang_id, role, joined_at)
           VALUES (?, ?, 'member', ?)
           ON CONFLICT(token) DO UPDATE SET
             gang_id = excluded.gang_id,
             role = excluded.role,
             joined_at = excluded.joined_at`,
        )
        .run(token, gangId, now);
      this.renameMember(token, name);
      return true;
    } catch {
      return false;
    }
  }

  leaveGang(token: string): void {
    this.db.prepare('DELETE FROM gang_members WHERE token = ?').run(token);
  }

  listGangMembers(gangId: number): GangMemberRow[] {
    const rows = this.db
      .prepare(
        `SELECT gang_id, token, role,
           COALESCE((SELECT name FROM players WHERE players.token = gang_members.token), token) AS name
         FROM gang_members WHERE gang_id = ? ORDER BY joined_at`,
      )
      .all(gangId) as unknown as GangMemberTableRow[];
    return rows.map((row) => ({
      gangId: row.gang_id,
      token: row.token,
      name: row.name,
      role: row.role === 'leader' ? 'leader' : 'member',
    }));
  }

  removeGangMember(gangId: number, token: string): void {
    this.db
      .prepare('DELETE FROM gang_members WHERE gang_id = ? AND token = ?')
      .run(gangId, token);
  }

  countGangMembers(gangId: number): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS total FROM gang_members WHERE gang_id = ?')
      .get(gangId) as { total: number } | undefined;
    return Number(row?.total ?? 0);
  }

  deleteGang(gangId: number): void {
    try {
      this.db.exec('BEGIN');
      this.db.prepare('DELETE FROM gangs WHERE id = ?').run(gangId);
      this.db.prepare('DELETE FROM gang_members WHERE gang_id = ?').run(gangId);
      this.db.exec('COMMIT');
    } catch {
      this.db.exec('ROLLBACK');
    }
  }

  listSafehouses(): StoredSafehouse[] {
    const rows = this.db
      .prepare(
        'SELECT poi_id, owner_token, saved_vehicle_type, saved_vehicle_color FROM safehouses',
      )
      .all() as unknown as SafehouseTableRow[];
    return rows.map((row) => ({
      poiId: row.poi_id,
      ownerToken: row.owner_token,
      savedVehicleType: row.saved_vehicle_type,
      savedVehicleColor: row.saved_vehicle_color,
    }));
  }

  /** Small key/value store for world-level bookkeeping such as the map version. */
  getMeta(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    return row ? row.value : null;
  }

  setMeta(key: string, value: string): void {
    this.db
      .prepare(
        `INSERT INTO meta (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(key, value);
  }

  /** Wipes safehouse ownership; used when the world changes so POI ids move. */
  clearSafehouses(): void {
    this.db.exec('DELETE FROM safehouses');
  }

  findSafehouse(poiId: number): StoredSafehouse | null {
    const row = this.db
      .prepare(
        'SELECT poi_id, owner_token, saved_vehicle_type, saved_vehicle_color FROM safehouses WHERE poi_id = ?',
      )
      .get(poiId) as SafehouseTableRow | undefined;
    if (!row) return null;
    return {
      poiId: row.poi_id,
      ownerToken: row.owner_token,
      savedVehicleType: row.saved_vehicle_type,
      savedVehicleColor: row.saved_vehicle_color,
    };
  }

  /**
   * Claims a safehouse for `ownerToken`. Returns false when somebody else already
   * owns it, so the caller must not charge the player.
   */
  buySafehouse(poiId: number, ownerToken: string): boolean {
    const now = Date.now();
    try {
      this.db.exec('BEGIN');
      const existing = this.findSafehouse(poiId);
      if (existing && existing.ownerToken !== ownerToken) {
        this.db.exec('ROLLBACK');
        return false;
      }
      this.db
        .prepare(
          `INSERT INTO safehouses (poi_id, owner_token, saved_vehicle_type, saved_vehicle_color, updated_at)
           VALUES (?, ?, NULL, NULL, ?)
           ON CONFLICT(poi_id) DO UPDATE SET
             updated_at = excluded.updated_at`,
        )
        .run(poiId, ownerToken, now);
      this.db.exec('COMMIT');
      return true;
    } catch {
      this.db.exec('ROLLBACK');
      return false;
    }
  }

  saveSafehouseVehicle(
    poiId: number,
    ownerToken: string,
    type: string | null,
    color: number | null,
  ): void {
    this.db
      .prepare(
        `UPDATE safehouses SET saved_vehicle_type = ?, saved_vehicle_color = ?, updated_at = ?
         WHERE poi_id = ? AND owner_token = ?`,
      )
      .run(type, color, Date.now(), poiId, ownerToken);
  }

  loadProgression(token: string): StoredProgression {
    const row = this.db
      .prepare('SELECT rp, level, counters FROM progression WHERE token = ?')
      .get(token) as ProgressionRow | undefined;
    if (!row) return { token, rp: 0, level: 1, counters: {} };
    return {
      token,
      rp: Math.max(0, Math.round(row.rp ?? 0)),
      level: Math.max(1, Math.round(row.level ?? 1)),
      counters: parseCounterJson(row.counters),
    };
  }

  saveProgression(entry: StoredProgression): void {
    this.db
      .prepare(
        `INSERT INTO progression (token, rp, level, counters, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(token) DO UPDATE SET
           rp = excluded.rp,
           level = excluded.level,
           counters = excluded.counters,
           updated_at = excluded.updated_at`,
      )
      .run(
        entry.token,
        Math.max(0, Math.round(entry.rp)),
        Math.max(1, Math.round(entry.level)),
        JSON.stringify(entry.counters),
        Date.now(),
      );
  }

  /** Records an achievement unlock; returns false when it was already stored. */
  unlockAchievement(token: string, achievementId: string): boolean {
    const result = this.db
      .prepare(
        `INSERT OR IGNORE INTO achievements (token, achievement_id, unlocked_at)
         VALUES (?, ?, ?)`,
      )
      .run(token, achievementId, Date.now());
    return Number(result.changes) > 0;
  }

  listAchievements(token: string): string[] {
    const rows = this.db
      .prepare('SELECT achievement_id FROM achievements WHERE token = ? ORDER BY unlocked_at')
      .all(token) as unknown as Array<{ achievement_id: string }>;
    return rows.map((row) => row.achievement_id);
  }

  loadDaily(token: string, day: string): StoredDaily {
    const row = this.db
      .prepare('SELECT progress, claimed FROM daily_objectives WHERE token = ? AND day = ?')
      .get(token, day) as DailyRow | undefined;
    if (!row) return { token, day, progress: {}, claimed: false };
    return {
      token,
      day,
      progress: parseCounterJson(row.progress),
      claimed: Number(row.claimed ?? 0) !== 0,
    };
  }

  saveDaily(entry: StoredDaily): void {
    this.db
      .prepare(
        `INSERT INTO daily_objectives (token, day, progress, claimed, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(token, day) DO UPDATE SET
           progress = excluded.progress,
           claimed = excluded.claimed,
           updated_at = excluded.updated_at`,
      )
      .run(entry.token, entry.day, JSON.stringify(entry.progress), entry.claimed ? 1 : 0, Date.now());
  }

  private renameMember(token: string, name: string): void {
    this.db.prepare('UPDATE players SET name = ? WHERE token = ?').run(name, token);
  }

  private gangFromRow(row: GangTableRow): StoredGang {
    return {
      id: row.id,
      tag: row.tag,
      name: row.name,
      color: row.color,
      leaderToken: row.leader_token,
    };
  }
}
