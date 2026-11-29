export const PROTOCOL_VERSION = 11;

export const SERVER_PORT = 3001;
export const DEFAULT_STATIC_DIR = 'dist';
export const DEFAULT_DB_FILE = 'data/gta-vn.db';

export const TICK_RATE = 20;
export const TICK_MS = 1000 / TICK_RATE;
export const SNAPSHOT_RATE = TICK_RATE;
export const INPUT_RATE = 30;
export const INPUT_STEP = 1 / INPUT_RATE;
export const INTEREST_RADIUS = 200;
export const INTEREST_RADIUS_SQ = INTEREST_RADIUS * INTEREST_RADIUS;
export const MAX_PLAYERS = 64;
export const MAX_MESSAGE_BYTES = 4096;
export const MAX_VEHICLES = 400;

/**
 * Nearest vehicles kept in one snapshot. The world holds up to 400 parked cars
 * plus the ambient pool, but a client only needs the metal around it; the row
 * cap is what keeps the payload within the §4.2 budget.
 */
export const MAX_VEHICLE_ROWS = 26;
export const CHAT_MAX_LENGTH = 200;
export const CHAT_MIN_INTERVAL_MS = 900;

export interface WorldConfig {
  seed: number;
  blocksX: number;
  blocksZ: number;
  blockSize: number;
  roadWidth: number;
  sidewalk: number;
}

export const WORLD: WorldConfig = {
  seed: 1337,
  // 40 x 72 m = 2880 m, matching the asteroid frame in `TERRAIN_M.half`.
  blocksX: 40,
  blocksZ: 40,
  blockSize: 56,
  roadWidth: 16,
  sidewalk: 3,
};

/** Geometry of the eight city districts. Pure data: no randomness. */
export const DISTRICTS = {
  /** Flat plateau core, absolutely level at y = 0. */
  downtownRadius: 432,
  /** Inner ring: shops, night markets, LS Customs. */
  commercialRadius: 760,
  /** Outer ring on the east and south side. */
  residentialRadius: 1080,
  /** Harbour: the land ring around the carved bay at (-950, -560). */
  industrial: { x: -950, z: -560, radius: 620 },
  /** Impact crater bowl and rim. */
  mine: { x: 520, z: 640, radius: 300 },
  /** Trench carved along this axis, `halfWidth` metres either side. */
  canyon: { angle: 0.55, halfWidth: 110 },
  /** Northern ridge arc, as an atan2(z, x) angle window. */
  mountain: { from: -2.4, to: -1.8 },
} as const;

/** Grade limits for wheels: above `limitDeg` a car stalls instead of climbing. */
export const VEHICLE_SLOPE = {
  limitDeg: 30,
  gravity: 9.81,
} as const;

/** Sweet spot for ramp and staircase colliders: one step must be walkable/rollable. */
export const VEHICLE_RAMP = {
  /** Tallest ledge a wheel rolls over as if it were continuous ground. */
  stepHeight: 0.28,
} as const;

export const PLAYER = {
  radius: 0.4,
  height: 1.8,
  eyeHeight: 1.62,
  walkSpeed: 4.3,
  sprintSpeed: 7.6,
  accel: 28,
  airAccel: 7,
  friction: 14,
  jumpSpeed: 6.4,
  gravity: 22,
  maxHealth: 100,
  maxArmor: 100,
  armorAbsorb: 1,
  respawnDelay: 4,
  startMoney: 500,
  killReward: 50,
  enterVehicleDistance: 4,
} as const;

export type WeaponId = 'bat' | 'pistol' | 'smg' | 'shotgun' | 'carbine' | 'grenade';

export interface WeaponSpec {
  index: number;
  label: string;
  damage: number;
  fireInterval: number;
  magSize: number;
  reserveMax: number;
  reloadTime: number;
  range: number;
  spread: number;
  pellets: number;
  automatic: boolean;
}

export const WEAPONS: Record<WeaponId, WeaponSpec> = {
  bat: {
    index: 0,
    label: 'Gậy bóng chày',
    damage: 38,
    fireInterval: 0.45,
    magSize: 1,
    reserveMax: 0,
    reloadTime: 0,
    range: 2.3,
    spread: 0,
    pellets: 1,
    automatic: false,
  },
  pistol: {
    index: 1,
    label: 'Súng lục',
    damage: 24,
    fireInterval: 0.32,
    magSize: 12,
    reserveMax: 96,
    reloadTime: 1.15,
    range: 110,
    spread: 0.012,
    pellets: 1,
    automatic: false,
  },
  smg: {
    index: 2,
    label: 'Tiểu liên',
    damage: 11,
    fireInterval: 0.085,
    magSize: 30,
    reserveMax: 240,
    reloadTime: 1.6,
    range: 85,
    spread: 0.032,
    pellets: 1,
    automatic: true,
  },
  shotgun: {
    index: 3,
    label: 'Súng hoa cải',
    damage: 11,
    fireInterval: 0.78,
    magSize: 6,
    reserveMax: 48,
    reloadTime: 1.8,
    range: 36,
    spread: 0.085,
    pellets: 8,
    automatic: false,
  },
  carbine: {
    index: 4,
    label: 'Súng trường',
    damage: 19,
    fireInterval: 0.11,
    magSize: 30,
    reserveMax: 180,
    reloadTime: 1.75,
    range: 135,
    spread: 0.014,
    pellets: 1,
    automatic: true,
  },
  grenade: {
    index: 5,
    label: 'Lựu đạn',
    damage: 110,
    fireInterval: 1.0,
    magSize: 5,
    reserveMax: 0,
    reloadTime: 0,
    range: 0,
    spread: 0,
    pellets: 1,
    automatic: false,
  },
};

export const WEAPON_ORDER: WeaponId[] = ['bat', 'pistol', 'smg', 'shotgun', 'carbine', 'grenade'];
export const WEAPON_BY_INDEX: WeaponId[] = ['bat', 'pistol', 'smg', 'shotgun', 'carbine', 'grenade'];
export const DEFAULT_UNLOCKED_WEAPONS = (1 << 0) | (1 << 1);
/** Weapons allowed while sitting in a vehicle. */
export const DRIVEBY_WEAPONS: readonly WeaponId[] = ['pistol', 'smg'];

export const GRENADE = {
  maxCarry: 5,
  maxInFlight: 24,
  fuseSec: 2.2,
  radius: 7.5,
  maxDamage: 110,
  vehicleDamage: 85,
  fireInterval: 1.0,
  throwSpeed: 18,
  throwLift: 0.1,
  gravity: 20,
  restitution: 0.45,
  groundY: 0.15,
  bodyRadius: 0.12,
  maxStep: 0.35,
  sleepSpeed: 1.2,
  groundFriction: 0.9,
} as const;

export type VehicleType = 'sedan' | 'sport' | 'truck' | 'police' | 'heli' | 'police_heli';

/** Aircraft fly in 3D instead of driving on the road plane. */
export function isHeliType(type: VehicleType): boolean {
  return type === 'heli' || type === 'police_heli';
}

export interface SeatOffset {
  /** Lateral offset in vehicle local space (right is positive). */
  x: number;
  /** Longitudinal offset in vehicle local space (forward is negative). */
  z: number;
}

export interface VehicleSpec {
  index: number;
  label: string;
  maxSpeed: number;
  accel: number;
  brake: number;
  reverseMax: number;
  steerRate: number;
  drag: number;
  radius: number;
  length: number;
  width: number;
  height: number;
  maxHp: number;
  colors: number[];
  /** Total seats including the driver seat (index 0). */
  seats: number;
  /** Seat local offsets, index 0 is the driver. */
  seatOffsets: readonly SeatOffset[];
}

export const VEHICLES: Record<VehicleType, VehicleSpec> = {
  sedan: {
    index: 0,
    label: 'Sedan',
    maxSpeed: 26,
    accel: 9.5,
    brake: 18,
    reverseMax: 8,
    steerRate: 1.9,
    drag: 0.55,
    radius: 1.45,
    length: 4.4,
    width: 1.9,
    height: 1.35,
    maxHp: 200,
    colors: [0xb8c4cc, 0x2f6f8f, 0x8f2f2f, 0x2f8f5a, 0xd8d2c4, 0x3a3f47],
    seats: 4,
    seatOffsets: [
      { x: -0.45, z: -0.45 },
      { x: 0.45, z: -0.45 },
      { x: -0.45, z: 0.85 },
      { x: 0.45, z: 0.85 },
    ],
  },
  sport: {
    index: 1,
    label: 'Sport',
    maxSpeed: 34,
    accel: 14,
    brake: 21,
    reverseMax: 9,
    steerRate: 2.05,
    drag: 0.48,
    radius: 1.4,
    length: 4.5,
    width: 1.95,
    height: 1.15,
    maxHp: 160,
    colors: [0xf0b429, 0xd94f2b, 0x1f1f24, 0x2f5fd0, 0xe8e8e8],
    seats: 2,
    seatOffsets: [
      { x: -0.42, z: -0.05 },
      { x: 0.42, z: -0.05 },
    ],
  },
  truck: {
    index: 2,
    label: 'Xe tải',
    maxSpeed: 20,
    accel: 6.5,
    brake: 13,
    reverseMax: 6,
    steerRate: 1.35,
    drag: 0.72,
    radius: 1.75,
    length: 5.8,
    width: 2.2,
    height: 2.1,
    maxHp: 320,
    colors: [0x6d6f61, 0x8a3b2d, 0x3f5a6b, 0xb0a888],
    seats: 2,
    seatOffsets: [
      { x: -0.55, z: -0.3 },
      { x: 0.55, z: -0.3 },
    ],
  },
  police: {
    index: 3,
    label: 'Xe cảnh sát',
    maxSpeed: 31,
    accel: 12.5,
    brake: 20,
    reverseMax: 9,
    steerRate: 2.0,
    drag: 0.48,
    radius: 1.45,
    length: 4.5,
    width: 1.92,
    height: 1.38,
    maxHp: 240,
    colors: [0x141923],
    seats: 4,
    seatOffsets: [
      { x: -0.45, z: -0.45 },
      { x: 0.45, z: -0.45 },
      { x: -0.45, z: 0.85 },
      { x: 0.45, z: 0.85 },
    ],
  },
  heli: {
    index: 4,
    label: 'Máy bay trực thăng',
    maxSpeed: 34,
    accel: 7,
    brake: 8,
    reverseMax: 10,
    steerRate: 1.5,
    drag: 0.3,
    radius: 2.6,
    length: 9.4,
    width: 2.6,
    height: 2.9,
    maxHp: 320,
    colors: [0xd8d2c4, 0x2f6f8f, 0x8f2f2f],
    seats: 4,
    seatOffsets: [
      { x: -0.5, z: 0.1 },
      { x: 0.5, z: 0.1 },
      { x: -0.55, z: 1.3 },
      { x: 0.55, z: 1.3 },
    ],
  },
  police_heli: {
    index: 5,
    label: 'Trực thăng cảnh sát',
    maxSpeed: 37,
    accel: 8,
    brake: 9,
    reverseMax: 11,
    steerRate: 1.65,
    drag: 0.28,
    radius: 2.6,
    length: 9.4,
    width: 2.6,
    height: 2.9,
    maxHp: 380,
    colors: [0x141923],
    seats: 4,
    seatOffsets: [
      { x: -0.5, z: 0.1 },
      { x: 0.5, z: 0.1 },
      { x: -0.55, z: 1.3 },
      { x: 0.55, z: 1.3 },
    ],
  },
};

export const VEHICLE_ORDER: VehicleType[] = [
  'sedan',
  'sport',
  'truck',
  'police',
  'heli',
  'police_heli',
];
export const VEHICLE_BY_INDEX: VehicleType[] = [
  'sedan',
  'sport',
  'truck',
  'police',
  'heli',
  'police_heli',
];

export const HELI_PHYSICS = {
  /** How briskly the vertical speed reaches the requested climb/sink rate. */
  liftResponse: 4.5,
  climbMax: 9,
  sinkMax: 12,
  /** How fast the nose pitch leans with the requested throttle. */
  pitchRate: 2.6,
  /** How fast the airframe rolls into a turn. */
  rollRate: 3.4,
  maxPitch: 0.32,
  maxRoll: 0.42,
  /** Fly ceiling, comfortably above the tallest tower. */
  ceiling: 85,
  /** Rotor spin used by the client visuals and the rotor audio pitch. */
  rotorIdle: 6,
  rotorMax: 34,
  /** Speed above which a lateral building hit detonates the airframe. */
  crashSpeed: 9,
} as const;

export const PARACHUTE = {
  /** Free-fall speed the canopy clamps to. */
  fallSpeed: 4.5,
  /** Horizontal glide speed while the canopy is open. */
  glideSpeed: 11,
  /** How quickly the glide velocity responds to steering input. */
  glideAccel: 14,
  /** Minimum altitude before the canopy may be deployed. */
  minDeployHeight: 5,
  /** Minimum downward speed before the canopy may be deployed. */
  minDeployFallSpeed: 8,
  /** Fall damage starts above this drop height. */
  damageHeight: 10,
  /** Damage per metre above `damageHeight`, before the cap. */
  damagePerMeter: 7,
  /** Hard cap so a long fall is not automatically lethal from 100 m. */
  maxDamage: 90,
} as const;

/** Engine upgrade steps: index 0 is stock, 1..3 are the LS Customs levels. */
export const ENGINE_MULTIPLIERS: readonly number[] = [1, 1.1, 1.2, 1.3];

export const MAX_ENGINE_LEVEL = 3;

export const NITRO = {
  /** Boost strength while the bottle is open and the throttle is down. */
  accelMultiplier: 1.35,
  speedMultiplier: 1.25,
  /** Bottle capacity is a 0..100 gauge, drained in percent per second. */
  drainPerSec: 25,
  regenPerSec: 6,
  /** Drifting (handbrake) tops the bottle up much faster. */
  driftRegenPerSec: 18,
  /** A freshly installed kit arrives half full; sports cars ship with it too. */
  installCharge: 50,
  sportStartCharge: 50,
} as const;

export const NEON_COLORS: readonly number[] = [
  0xff2bd6, 0x2bc7ff, 0x9dff2b, 0xffb02b, 0xc02bff, 0xff2b4d,
];

export type TuningItem = 'engine1' | 'engine2' | 'engine3' | 'nitro' | 'neon' | 'armor';

export const TUNING_COSTS: Record<TuningItem, number> = {
  engine1: 150,
  engine2: 300,
  engine3: 500,
  nitro: 250,
  neon: 120,
  armor: 200,
};

/** Armor plating multiplies the vehicle's stock max HP. */
export const TUNING_ARMOR_HP_MULTIPLIER = 1.5;

/** `VehicleRow[11]` packs the LS Customs state into one number. */
export const VEHICLE_TUNING_FLAG = {
  engineMask: 0b11,
  nitro: 0b100,
  armor: 0b1000,
} as const;

export function tuningFlags(engineLevel: number, hasNitro: boolean, hasArmor: boolean): number {
  return (
    (engineLevel & VEHICLE_TUNING_FLAG.engineMask) |
    (hasNitro ? VEHICLE_TUNING_FLAG.nitro : 0) |
    (hasArmor ? VEHICLE_TUNING_FLAG.armor : 0)
  );
}

export const POLICE = {
  /** Scaled for the 2880 m asteroid: several pursuits can share the map. */
  maxUnitsGlobal: 32,
  maxVehiclesGlobal: 12,
  sightRadius: 45,
  nearShotRadius: 28,
  evadeBaseSec: 15,
  evadePerStarSec: 5,
  evadeRewardPerStar: 25,
  killReward: 20,
  hospitalFee: 50,
  maxHealth: 80,
  walkSpeed: 4.6,
  chaseSpeed: 6.4,
  fireIntervalPistol: 0.72,
  fireIntervalSmg: 0.24,
  aiSpreadByStar: [0, 0.11, 0.085, 0.065, 0.048, 0.036],
  /** A pursuit gives up once the chase leaves this radius around the target. */
  despawnDist: 420,
  /** Seconds beyond `despawnDist` before a pursuit is actually disbanded. */
  lostPursuitSec: 6,
  /** Nearest cops kept in one snapshot, to bound the payload. */
  maxRows: 16,
  despawnDeadSec: 5,
  stuckSec: 1.5,
} as const;

export const CIVILIANS = {
  maxGlobal: 240,
  /** Pedestrians vanish once this far from every player, metres. */
  despawnDist: 350,
  /**
   * Nearest pedestrians kept in one snapshot. The global pool is large so the
   * whole map feels alive, but a client only needs the crowd it can see; this
   * bounds the payload independently of the pool size.
   */
  maxRows: 32,
  maxHealth: 50,
  walkSpeed: 2.2,
  fleeSpeed: 6.4,
  fleeDurationMin: 8,
  fleeDurationMax: 12,
  gunshotHearRadius: 25,
  explosionHearRadius: 40,
  moneyMin: 10,
  moneyMax: 25,
  despawnDeadSec: 5,
  activeRadius: INTEREST_RADIUS * 1.3,
} as const;

export const TRAFFIC = {
  maxGlobal: 128,
  /** Ambient cars vanish once this far from every player, metres. */
  despawnDist: 400,
  cruiseSpeed: 12,
  probeDist: 9,
  stuckSec: 4,
  activeRadius: INTEREST_RADIUS * 1.3,
} as const;

/**
 * Paid fast travel between the four content hubs. The server owns the price,
 * the cooldown and the destination spawn, so a client can only name a hub.
 */
export const TAXI = {
  /** Flat fare per hop, dollars. */
  fare: 120,
  cooldownSec: 60,
  /** Painted radius of the taxi stand, metres. */
  poiRadius: 4,
} as const;

export const VEHICLE_DAMAGE = {
  smokeRatio: 0.5,
  burnRatio: 0.2,
  burnDps: 8,
  explosionRadius: 8,
  explosionMaxDmg: 110,
  wreckDespawnSec: 15,
  ramMinSpeed: 7,
  ramDamageFactor: 3.5,
  crashMinSpeed: 12,
  crashDamageFactor: 3.0,
} as const;

export const SHOP_PRICES = {
  armor: 120,
  heal: 60,
  smg: 250,
  shotgun: 300,
  carbine: 450,
  grenade: 250,
  ammo: 50,
} as const;

export const PAY_N_SPRAY = {
  cost: 100,
  cooldownSec: 30,
  radius: 4.5,
  stopSpeed: 2.5,
  autoTriggerSec: 0.5,
} as const;

export const GANG_CREATE_COST = 300;
export const GANG_TAG_MIN = 2;
export const GANG_TAG_MAX = 4;
/** Selectable gang emblem colors, shared by the UI swatches and the 3D tag. */
export const GANG_COLORS: readonly number[] = [
  0xf0b429, 0xef4444, 0x38bdf8, 0x4bd488, 0xc084fc, 0xf97316,
];

export const GANG = {
  maxMembers: 12,
  /** Chat command prefix routed to the gang channel, e.g. `/g phòng thủ`. */
  chatCommand: '/g',
} as const;

export const SAFEHOUSE_CONFIG = {
  /**
   * 22 unique purchase prices, ascending from the cheapest outer district to the
   * priciest downtown penthouse. The generator assigns a price band per district
   * and consumes one value per safehouse, so every price is used exactly once.
   */
  prices: [
    500, 620, 740, 860, 980, 1100, 1240, 1380, 1520, 1680, 1850,
    2020, 2200, 2400, 2600, 2820, 3050, 3300, 3560, 3850, 4300, 5200,
  ] as readonly number[],
  count: 22,
  /** Wanted stars that can be shaken off when resting while evading. */
  wantedStarsCleared: 2,
  /** Resting cannot clear stars again before this delay. */
  wantedCooldownSec: 30,
  /** Extra reach allowed on top of the safehouse POI radius when interacting. */
  interactExtraRadius: 0.5,
  /** Radius around the garage spot used to save a parked personal vehicle. */
  garageRadius: 7,
} as const;

export const MISSIONS = {
  robberyRadius: 8,
  robberyDurationSec: 15,
  robberyCooldownSec: 90,
  robberyMinReward: 200,
  robberyMaxReward: 300,
  robberyWantedStars: 2,
  deliveryDurationSec: 60,
  deliveryReward: 250,
  deliveryWantedBonus: 100,
  deliveryStealBonus: 100,
  deliveryReachRadius: 5,
  deliveryMinDist: 200,
  deliveryMaxDist: 350,
} as const;

export const FREEMODE_EVENTS = {
  idleMinSec: 120,
  idleMaxSec: 180,
  announceSec: 15,
  armoredTruck: {
    durationSec: 90,
    maxHp: 450,
    minReward: 400,
    maxReward: 600,
    wantedStars: 3,
    cruiseSpeed: 13,
  },
  race: {
    durationSec: 120,
    checkpointCount: 8,
    checkpointRadius: 6.5,
    rewards: [350, 200, 100] as readonly number[],
  },
  turf: {
    durationSec: 60,
    radius: 14,
    rewards: [300, 150] as readonly number[],
  },
} as const;

export const HEISTS = {
  bankRadius: 5,
  vaultRadius: 2.5,
  drillProgressSec: 30,
  drillHeatPerSec: 42,
  drillCoolPerSec: 34,
  overheatLockSec: 5,
  alarmAtProgress: 0.35,
  alarmStars: 3,
  vaultStars: 4,
  lootWindowSec: 30,
  lootBagMin: 250,
  lootBagMax: 400,
  maxBagsPerPlayer: 3,
  bagSlowFactor: 0.8,
  escapeDurationSec: 240,
  fenceRadius: 5,
  dropPickupRadius: 3,
  dropLifetimeSec: 60,
  cooldownSec: 300,
  maxParticipants: 4,
  joinRadius: 25,
  completionBonus: 200,
} as const;

/** Chat command that removes the sender from their active bank heist. */
export const HEIST_CHAT_COMMAND = {
  cancel: '/huyheist',
} as const;

export const BOUNTY = {
  minAmount: 250,
  maxAmount: 5000,
  durationSec: 600,
  maxPerPlacer: 1,
  maxPerTarget: 1,
  maxGlobal: 16,
  placerCooldownSec: 60,
  poiRadius: 4,
  /** Reminder interval while a contract is live, seconds. */
  pingSec: 15,
} as const;

/** Chat command that places a bounty, e.g. `/santlung Biker 800`. */
export const BOUNTY_CHAT_COMMAND = '/santlung';

export const CASINO = {
  poiRadius: 4.5,
  interactionRadius: 1.5,
  exchangeAmounts: [100, 500, 1000] as readonly number[],
  stakes: [50, 100, 250] as readonly number[],
  maxChips: 50000,
  rollCooldownSec: 0.9,
  maxPayout: 5000,
  reelWeights: [20, 20, 18, 16, 12, 9, 5] as readonly number[],
  payouts: { tripleSeven: 15, tripleSame: 5, twoSevens: 3, pair: 2, miss: 0 },
  jackpotBroadcastMin: 1000,
  wheelSlots: 37,
} as const;

export type WeatherKind = 'clear' | 'rain' | 'fog';

export const WEATHER_KINDS: readonly WeatherKind[] = ['clear', 'rain', 'fog'];

export const TIME_CYCLE = {
  /** Real seconds per full 24h in-game day. */
  dayLengthSec: 12 * 60,
  /** World time at server start (0 = 00:00, 1 = 24:00) — mid-morning. */
  startTime: 0.34,
  startWeather: 'clear' as WeatherKind,
  /** Weather is rerolled every 3–5 real minutes. */
  weatherMinSec: 180,
  weatherMaxSec: 300,
  /** Pick weights, aligned with WEATHER_KINDS (clear, rain, fog). */
  weatherWeights: [0.55, 0.28, 0.17] as readonly number[],
  /** Night window used for street lights and auto headlights. */
  nightStart: 19.5 / 24,
  nightEnd: 6 / 24,
};

export const SKIN_COLORS = [
  0xe8b48a, 0x8f5b3a, 0xd9a06a, 0x6b4630, 0xf0cfa8, 0x5c4033, 0xd8a382, 0x9c6b4a,
];

export const PLAYER_FLAG = {
  moving: 1,
  sprinting: 2,
  airborne: 4,
  dead: 8,
  inVehicle: 16,
  reloading: 32,
  parachuting: 64,
} as const;

export const RATE_LIMITS = {
  messagesPerSecond: 90,
  inputsPerSecond: 45,
  simSecondsPerSecond: 1.25,
  simBudgetMax: 2,
  joinTimeoutMs: 10000,
  heartbeatMs: 15000,
} as const;

export const PROGRESSION = {
  maxLevel: 100,
  /** RP needed to go from level n to n+1 grows linearly then flattens. */
  rpBase: 120,
  rpPerLevel: 45,
  /** Cash reward for reaching a level: base + level * perLevel. */
  levelCashBase: 150,
  levelCashPerLevel: 40,
  /** Daily objectives: how many per day and the completion bonus. */
  dailyCount: 3,
  dailyBonusRp: 900,
  dailyBonusCash: 1200,
  /** Rolling window that counts toward the "per hour" anti-farm caps. */
  sessionWindowSec: 3600,
} as const;

/** RP awarded per action. Every value is a small, tunable number. */
export const RP_REWARDS = {
  playerKill: 35,
  copKill: 25,
  civilianKill: 6,
  robbery: 120,
  delivery: 140,
  freemodeArmoredTruck: 180,
  freemodeRaceFinish: [160, 90, 45] as readonly number[],
  freemodeTurfTop: [200, 100] as readonly number[],
  bankHeistComplete: 900,
  bankHeistBag: 45,
  evadeWanted: 30,
  tunePurchase: 20,
  safehousePurchase: 60,
  gangCreate: 80,
  heliDistancePerKm: 25,
  driveDistancePerKm: 8,
} as const;

export const UNLOCKS = {
  /** Level required before a feature is usable at all. */
  bankHeist: 10,
  helicopter: 4,
  grenade: 6,
  customs: 8,
} as const;

/** Cosmetic/skin unlocks by level, purely visual. */
export const LEVEL_SKIN_UNLOCKS: readonly number[] = [3, 7, 12, 20, 30, 45, 60, 80, 100];

/** Hourly caps that stop mindless kill farming from printing RP. */
export const RP_HOURLY_CAPS = {
  copKill: 40,
  civilianKill: 40,
  playerKill: 80,
} as const;

/** A drive only earns RP while it is actually moving forward. */
export const RP_DISTANCE = {
  minSpeed: 3,
  driveKmPerHourCap: 60,
  heliKmPerHourCap: 60,
} as const;
