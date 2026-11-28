import { TICK_MS } from '../../shared/config';
import { angleLerp, clamp, lerp } from '../../shared/math';
import type {
  CivilianRow,
  GameEvent,
  GrenadeRow,
  PlayerRow,
  PoliceRow,
  SelfSnapshot,
  SnapshotMessage,
  VehicleRow,
} from '../../shared/protocol';

export const INTERP_DELAY_MS = 100;

export interface SnapshotView {
  tick: number;
  time: number;
  self: SelfSnapshot;
  players: Map<number, PlayerRow>;
  vehicles: Map<number, VehicleRow>;
  police: Map<number, PoliceRow>;
  civilians: Map<number, CivilianRow>;
  grenades: Map<number, GrenadeRow>;
  events: GameEvent[];
}

export interface PolicePose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  weapon: number;
  flags: number;
}

export interface PlayerPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  weapon: number;
  flags: number;
  kills: number;
  deaths: number;
}

export interface VehiclePose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
  type: number;
  speed: number;
  driverId: number;
  hp: number;
  colorSeed: number;
  lights: number;
  tuning: number;
  neon: number;
}

export interface CivilianPose {
  x: number;
  z: number;
  yaw: number;
  skin: number;
  flags: number;
}

function playerPose(row: PlayerRow): PlayerPose {
  return {
    x: row[1],
    y: row[2],
    z: row[3],
    yaw: row[4],
    hp: row[5],
    weapon: row[6],
    flags: row[7],
    kills: row[8],
    deaths: row[9],
  };
}

function vehiclePose(row: VehicleRow): VehiclePose {
  return {
    x: row[2],
    y: row[3],
    z: row[4],
    yaw: row[5],
    type: row[1],
    speed: row[6],
    driverId: row[7],
    hp: row[8] ?? 100,
    colorSeed: row[9] ?? row[0],
    lights: row[10] ?? 0,
    tuning: row[11] ?? 0,
    neon: row[12] ?? 0,
    pitch: row[13] ?? 0,
    roll: row[14] ?? 0,
  };
}

function civilianPose(row: CivilianRow): CivilianPose {
  return {
    x: row[1],
    z: row[2],
    yaw: row[3],
    skin: row[4],
    flags: row[5],
  };
}

function policePose(row: PoliceRow): PolicePose {
  return {
    x: row[1],
    y: row[2],
    z: row[3],
    yaw: row[4],
    hp: row[5],
    weapon: row[6],
    flags: row[7],
  };
}

export class SnapshotTimeline {
  latest: SnapshotView | null = null;
  lastReceiveAt = 0;

  private views: SnapshotView[] = [];

  push(message: SnapshotMessage): SnapshotView {
    const view: SnapshotView = {
      tick: message.tick,
      time: message.tick * TICK_MS,
      self: message.self,
      players: new Map(message.p.map((row) => [row[0], row])),
      vehicles: new Map(message.v.map((row) => [row[0], row])),
      police: new Map((message.police ?? []).map((row) => [row[0], row])),
      civilians: new Map((message.civilians ?? []).map((row) => [row[0], row])),
      grenades: new Map((message.g ?? []).map((row) => [row[0], row])),
      events: message.ev,
    };
    this.views.push(view);
    this.latest = view;
    this.lastReceiveAt = performance.now();
    while (this.views.length > 40) this.views.shift();
    return view;
  }

  get renderTime(): number {
    return this.latest ? this.latest.time - INTERP_DELAY_MS : 0;
  }

  get self(): SelfSnapshot | null {
    return this.latest ? this.latest.self : null;
  }

  latestPlayerIds(): number[] {
    return this.latest ? [...this.latest.players.keys()] : [];
  }

  latestVehicleIds(): number[] {
    return this.latest ? [...this.latest.vehicles.keys()] : [];
  }

  hasPlayer(id: number): boolean {
    return this.latest ? this.latest.players.has(id) : false;
  }

  hasVehicle(id: number): boolean {
    return this.latest ? this.latest.vehicles.has(id) : false;
  }

  samplePlayer(id: number): PlayerPose | null {
    const rt = this.renderTime;
    let a: PlayerRow | null = null;
    let at = 0;
    let b: PlayerRow | null = null;
    let bt = 0;

    for (let i = this.views.length - 1; i >= 0; i--) {
      const view = this.views[i];
      const row = view.players.get(id);
      if (!row) continue;
      if (view.time <= rt) {
        a = row;
        at = view.time;
        break;
      }
    }
    for (let i = 0; i < this.views.length; i++) {
      const view = this.views[i];
      const row = view.players.get(id);
      if (!row) continue;
      if (view.time > rt) {
        b = row;
        bt = view.time;
        break;
      }
    }

    if (!a && !b) return null;
    if (!a) return playerPose(b!);
    if (!b) return playerPose(a);
    const t = clamp((rt - at) / Math.max(1, bt - at), 0, 1);
    const poseB = playerPose(b);
    return {
      x: lerp(a[1], poseB.x, t),
      y: lerp(a[2], poseB.y, t),
      z: lerp(a[3], poseB.z, t),
      yaw: angleLerp(a[4], poseB.yaw, t),
      hp: poseB.hp,
      weapon: poseB.weapon,
      flags: poseB.flags,
      kills: poseB.kills,
      deaths: poseB.deaths,
    };
  }

  sampleVehicle(id: number): VehiclePose | null {
    const rt = this.renderTime;
    let a: VehicleRow | null = null;
    let at = 0;
    let b: VehicleRow | null = null;
    let bt = 0;

    for (let i = this.views.length - 1; i >= 0; i--) {
      const view = this.views[i];
      const row = view.vehicles.get(id);
      if (!row) continue;
      if (view.time <= rt) {
        a = row;
        at = view.time;
        break;
      }
    }
    for (let i = 0; i < this.views.length; i++) {
      const view = this.views[i];
      const row = view.vehicles.get(id);
      if (!row) continue;
      if (view.time > rt) {
        b = row;
        bt = view.time;
        break;
      }
    }

    if (!a && !b) return null;
    if (!a) return vehiclePose(b!);
    if (!b) return vehiclePose(a);
    const t = clamp((rt - at) / Math.max(1, bt - at), 0, 1);
    const poseB = vehiclePose(b);
    return {
      x: lerp(a[2], poseB.x, t),
      y: lerp(a[3], poseB.y, t),
      z: lerp(a[4], poseB.z, t),
      yaw: angleLerp(a[5], poseB.yaw, t),
      pitch: lerp(a[13] ?? 0, poseB.pitch, t),
      roll: lerp(a[14] ?? 0, poseB.roll, t),
      type: poseB.type,
      speed: poseB.speed,
      driverId: poseB.driverId,
      hp: poseB.hp,
      colorSeed: poseB.colorSeed,
      lights: poseB.lights,
      tuning: poseB.tuning,
      neon: poseB.neon,
    };
  }

  samplePolice(id: number): PolicePose | null {
    const rt = this.renderTime;
    let a: PoliceRow | null = null;
    let at = 0;
    let b: PoliceRow | null = null;
    let bt = 0;

    for (let i = this.views.length - 1; i >= 0; i--) {
      const view = this.views[i];
      const row = view.police.get(id);
      if (!row) continue;
      if (view.time <= rt) {
        a = row;
        at = view.time;
        break;
      }
    }
    for (let i = 0; i < this.views.length; i++) {
      const view = this.views[i];
      const row = view.police.get(id);
      if (!row) continue;
      if (view.time > rt) {
        b = row;
        bt = view.time;
        break;
      }
    }

    if (!a && !b) return null;
    if (!a) return policePose(b!);
    if (!b) return policePose(a);
    const t = clamp((rt - at) / Math.max(1, bt - at), 0, 1);
    const poseB = policePose(b);
    return {
      x: lerp(a[1], poseB.x, t),
      y: lerp(a[2], poseB.y, t),
      z: lerp(a[3], poseB.z, t),
      yaw: angleLerp(a[4], poseB.yaw, t),
      hp: poseB.hp,
      weapon: poseB.weapon,
      flags: poseB.flags,
    };
  }

  sampleCivilian(id: number): CivilianPose | null {
    const rt = this.renderTime;
    let a: CivilianRow | null = null;
    let at = 0;
    let b: CivilianRow | null = null;
    let bt = 0;

    for (let i = this.views.length - 1; i >= 0; i--) {
      const view = this.views[i];
      const row = view.civilians.get(id);
      if (!row) continue;
      if (view.time <= rt) {
        a = row;
        at = view.time;
        break;
      }
    }
    for (let i = 0; i < this.views.length; i++) {
      const view = this.views[i];
      const row = view.civilians.get(id);
      if (!row) continue;
      if (view.time > rt) {
        b = row;
        bt = view.time;
        break;
      }
    }

    if (!a && !b) return null;
    if (!a) return civilianPose(b!);
    if (!b) return civilianPose(a);
    const t = clamp((rt - at) / Math.max(1, bt - at), 0, 1);
    const poseB = civilianPose(b);
    return {
      x: lerp(a[1], poseB.x, t),
      z: lerp(a[2], poseB.z, t),
      yaw: angleLerp(a[3], poseB.yaw, t),
      skin: poseB.skin,
      flags: poseB.flags,
    };
  }
}
