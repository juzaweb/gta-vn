import * as THREE from 'three';
import { findNearestPoi, getCity } from '../../shared/city';
import type { PoiPoint } from '../../shared/city';
import {
  CASINO,
  DRIVEBY_WEAPONS,
  HEISTS,
  INPUT_STEP,
  isHeliType,
  PARACHUTE,
  PAY_N_SPRAY,
  PLAYER,
  PLAYER_FLAG,
  TIME_CYCLE,
  VEHICLES,
  VEHICLE_BY_INDEX,
  VEHICLE_TUNING_FLAG,
  WEAPONS,
  WEAPON_BY_INDEX,
} from '../../shared/config';
import type { VehicleType, WeatherKind } from '../../shared/config';
import { angleLerp, damp } from '../../shared/math';
import type { Aabb } from '../../shared/math';
import { getTerrain } from '../../shared/terrain';
import { createStepWorld } from '../../shared/sim/world';
import type { StepWorld } from '../../shared/sim/world';
import { rpProgress } from '../../shared/achievements';
import {
  advanceWorldTime,
  formatWorldTime,
  nightFactor,
  weatherIcon,
  weatherLabel,
} from '../../shared/worldTime';
import type {
  BountySnapshot,
  ChatMessage,
  ErrorMessage,
  FreemodeEventState,
  GameEvent,
  GangSnapshot,
  GangStateMessage,
  InputMessage,
  ProgressionMessage,
  RosterEntry,
  SafehouseState,
  SafehouseStateMessage,
  SelfSnapshot,
  SnapshotMessage,
  TaxiStateMessage,
  VehicleRow,
  WelcomeMessage,
} from '../../shared/protocol';
import type { GangRequest, NetClient, NetStatus } from '../net/client';
import { SnapshotTimeline } from '../net/interpolation';
import { Predictor, visualNeedsSnap } from '../net/prediction';
import { createVehicleVisual } from '../render/car';
import type { VehicleVisual } from '../render/car';
import { createCityRender } from '../render/city';
import type { CityRender } from '../render/city';
import { Effects } from '../render/effects';
import { Humanoid } from '../render/humanoid';
import { MinimapRenderer } from '../render/minimap';
import type {
  MinimapCop,
  MinimapPlayer,
  MinimapSafehouse,
  MinimapVehicle,
} from '../render/minimap';
import { createScene } from '../render/scene';
import type { SceneBundle } from '../render/scene';
import { CasinoUI, SLOT_SPIN_MS } from '../ui/casino';
import { ChatUI } from '../ui/chat';
import { GangUI } from '../ui/gang';
import { Hud } from '../ui/hud';
import type { ScoreRow } from '../ui/hud';
import { WorldMapUI } from '../ui/map';
import { ProgressionUI } from '../ui/progression';
import { SafehouseDialogUI } from '../ui/safehouse';
import { ShopUI } from '../ui/shop';
import { TaxiUI } from '../ui/taxi';
import { TuneUI } from '../ui/tune';
import { GameAudio, RADIO_CHANNELS } from './audio';
import { ThirdPersonCamera } from './camera';
import { InputManager } from './input';

interface RemotePlayer {
  humanoid: Humanoid;
  lastSeen: number;
}

interface VehicleEntry {
  visual: VehicleVisual;
  lastSeen: number;
  fxTimer: number;
}

const RADIO_STORAGE_KEY = 'gta-vn.radio';

export class Game {
  private readonly sceneBundle: SceneBundle;
  private readonly container: HTMLElement;
  private readonly hud: Hud;
  private readonly chat: ChatUI;
  private readonly shop: ShopUI;
  private readonly taxi: TaxiUI;
  private readonly casino: CasinoUI;
  private readonly tune: TuneUI;
  private readonly gang: GangUI;
  private readonly safehouse: SafehouseDialogUI;
  private readonly progressionUi: ProgressionUI;
  private readonly input: InputManager;
  private readonly camera = new ThirdPersonCamera();
  private readonly effects: Effects;
  private readonly predictor = new Predictor(0, 0, 0);
  private readonly net: NetClient;
  private readonly audio: GameAudio;

  private cityRender: CityRender | null = null;
  private worldMap: WorldMapUI | null = null;
  private pois: PoiPoint[] = [];
  private colliders: readonly Aabb[] = [];
  /** Terrain + bucketed colliders, shared with the client predictor. */
  private world: StepWorld = createStepWorld(getTerrain(), []);
  private minimap: MinimapRenderer | null = null;
  private avatar: Humanoid | null = null;
  private timeline = new SnapshotTimeline();
  private readonly remotes = new Map<number, RemotePlayer>();
  private readonly policeVisuals = new Map<number, RemotePlayer>();
  private readonly civilianVisuals = new Map<number, RemotePlayer>();
  private readonly vehicleVisuals = new Map<number, VehicleEntry>();
  private roster = new Map<number, RosterEntry>();
  private gangState: GangSnapshot | null = null;
  private safehouseStates: SafehouseState[] = [];
  private progression: ProgressionMessage | null = null;
  /** Only the authoritative snapshot carries gang/mate data; keep the last frame. */
  private gangMates = new Map<number, { x: number; z: number; dead: boolean }>();

  private selfSnapshot: SelfSnapshot | null = null;
  private freemodeEvent: FreemodeEventState | null = null;
  private bounties: BountySnapshot[] = [];
  private lastEventCheckpoint = -1;
  private lastEventPhase: string | null = null;
  private selfId = 0;
  private playerName = '';
  private running = false;
  private initialized = false;
  private rafId = 0;
  private lastFrameTime = 0;
  private accumulator = 0;
  private inputSeq = 0;
  private nextShotAt = 0;
  private throwQueued = false;
  private carYawVisual = 0;
  private wasDead = false;
  private worldTime = TIME_CYCLE.startTime;
  private weather: WeatherKind = TIME_CYCLE.startWeather;
  private lastWeather: WeatherKind = TIME_CYCLE.startWeather;
  private headlightOverride: boolean | null = null;
  private radioChannel = 0;
  private wasInVehicle = false;
  private thunderTimer = 0;
  private nitroFxTimer = 0;
  private lastHeistHeat = 0;
  private drillHold = 0;
  private flightFxTimer = 0;
  /** Loudest nearby airframe this frame, `0..1`, drives the rotor loop. */
  private nearestRotorVolume = 0;
  private frames = 0;
  private fpsTimer = 0;
  private fps = 60;
  private readonly visual = new THREE.Vector3();

  constructor(container: HTMLElement, net: NetClient, audio: GameAudio) {
    this.net = net;
    this.audio = audio;
    this.container = container;
    this.sceneBundle = createScene(container);
    this.hud = new Hud(container);
    this.effects = new Effects(this.sceneBundle.scene);
    this.input = new InputManager(this.sceneBundle.renderer.domElement, {
      onChat: () => this.openChat(),
      onGang: () => this.toggleGangPanel(),
      onProgression: () => this.toggleProgressionPanel(),
      onMap: () => this.toggleMap(),
      onLockChange: (locked) => {
        this.hud.setLockHint(!locked && !this.anyPanelOpen() && this.running);
      },
    });
    this.chat = new ChatUI(container, {
      onSend: (text) => this.net.sendChat(text),
      onClose: () => {
        this.input.setEnabled(true);
        this.input.requestLock();
      },
    });
    this.shop = new ShopUI(container, {
      onBuy: (item) => this.net.sendShop(item),
      onClose: () => {
        this.input.setEnabled(true);
        this.input.requestLock();
      },
    });
    this.taxi = new TaxiUI(container, {
      onRide: (hub) => this.net.sendTaxi(hub),
      onClose: () => {
        this.input.setEnabled(true);
        this.input.requestLock();
      },
    });
    this.casino = new CasinoUI(container, {
      onBuy: (amount) => {
        this.net.sendCasino('buy', { amount });
      },
      onCashout: (amount) => {
        this.net.sendCasino('cashout', { amount });
      },
      onSlots: (stake) => {
        this.net.sendCasino('slots', { stake });
        this.audio.slotSpin();
      },
      onRedBlack: (stake, color) => {
        this.net.sendCasino('redblack', { stake, color });
        this.audio.slotSpin();
      },
      onClose: () => {
        this.input.setEnabled(true);
        this.input.requestLock();
      },
    });
    this.tune = new TuneUI(container, {
      onBuy: (upgrade, neon) => this.net.sendTune(upgrade, neon),
      onClose: () => {
        this.input.setEnabled(true);
        this.input.requestLock();
      },
    });
    this.gang = new GangUI(container, {
      onCreate: (tag, name, color) => this.net.sendGang({ action: 'create', tag, name, color }),
      onJoin: (tag) => this.net.sendGang({ action: 'join', tag }),
      onLeave: () => this.net.sendGang({ action: 'leave' }),
      onKick: (id) => this.net.sendGang({ action: 'kick', target: id }),
      onClose: () => {
        this.input.setEnabled(true);
        this.input.requestLock();
      },
    });
    this.safehouse = new SafehouseDialogUI(container, {
      onBuy: (poi) => this.net.sendSafehouse('buy', poi),
      onRest: (poi) => this.net.sendSafehouse('rest', poi),
      onToggleSpawn: (poi) => this.net.sendSafehouse('spawn_toggle', poi),
      onClose: () => {
        this.input.setEnabled(true);
        this.input.requestLock();
      },
    });
    this.progressionUi = new ProgressionUI(container, {
      onClaim: () => this.net.sendClaimObjectives(),
      onClose: () => {
        this.input.setEnabled(true);
        this.input.requestLock();
      },
    });
    this.hud.setStatus('Đang kết nối', 'warn');
    const storedRadio = Number(localStorage.getItem(RADIO_STORAGE_KEY));
    if (Number.isInteger(storedRadio) && storedRadio >= 0 && storedRadio < RADIO_CHANNELS.length) {
      this.radioChannel = storedRadio;
    }
    this.audio.setRadioChannel(this.radioChannel);
  }

  handleWelcome(welcome: WelcomeMessage): void {
    this.selfId = welcome.id;
    this.playerName = welcome.profile.name;
    this.hud.setPlayerName(welcome.profile.name);

    if (!this.initialized) {
      this.buildWorld(welcome);
      this.initialized = true;
    }

    this.clearRemotes();
    this.clearPolice();
    this.clearVehicles();
    this.shop.hide();
    this.taxi.hide();
    this.casino.hide();
    this.tune.hide();
    this.gang.hide();
    this.safehouse.hide();
    this.progressionUi.hide();
    this.worldMap?.hide();
    this.timeline = new SnapshotTimeline();
    this.roster = new Map(welcome.roster.map((entry) => [entry.id, entry]));
    this.gangMates.clear();
    this.bounties = [];
    this.gangState = null;
    this.safehouseStates = [];
    this.progression = null;
    this.selfSnapshot = null;
    this.predictor.reset(welcome.spawn.x, welcome.spawn.z, welcome.spawn.yaw, welcome.spawn.y);
    this.visual.set(welcome.spawn.x, welcome.spawn.y, welcome.spawn.z);
    this.carYawVisual = welcome.spawn.yaw;
    this.camera.yaw = welcome.spawn.yaw;
    this.camera.pitch = -0.06;
    this.camera.reset(this.visual);
    this.accumulator = 0;
    this.nextShotAt = 0;
    this.wasDead = false;
    this.wasInVehicle = false;
    this.worldTime = welcome.worldTime;
    this.weather = welcome.weather;
    this.lastWeather = welcome.weather;
    this.headlightOverride = null;
    this.thunderTimer = 6;

    this.chat.addSystem(`Chào mừng ${welcome.profile.name} đến với GTA-VN.`);
    this.hud.setStatus('Trực tuyến', 'ok');
    this.start();
  }

  private buildWorld(welcome: WelcomeMessage): void {
    const city = getCity(welcome.cfg.worldSeed);
    const terrain = getTerrain();
    this.colliders = city.colliders;
    this.world = createStepWorld(terrain, city.colliders);
    this.pois = city.pois;
    this.cityRender = createCityRender(city, this.sceneBundle.scene);
    this.worldMap = new WorldMapUI(this.container, city, this.cityRender.mapCanvas, {
      onClose: () => {
        this.input.setEnabled(true);
        this.input.requestLock();
      },
    });
    this.minimap = new MinimapRenderer(
      this.hud.minimapCanvas,
      this.cityRender.mapCanvas,
      city.size,
    );

    this.avatar = new Humanoid(welcome.profile.skin);
    this.avatar.setName(welcome.profile.name);
    this.avatar.setNameVisible(false);
    this.sceneBundle.scene.add(this.avatar.group);

    if (city.version !== welcome.cfg.worldVersion) {
      this.chat.addSystem('Cảnh báo: bản đồ client và server không khớp phiên bản.');
    }
    if (terrain.version !== welcome.cfg.terrainVersion) {
      this.chat.addSystem('Cảnh báo: địa hình client và server không khớp phiên bản.');
    }
  }

  /**
   * Dev-only camera observer: freezes the third-person rig and frames `(x, y, z)`
   * from `yaw`/`pitch` at `distance`. Used by `scripts/smoke.mjs` to photograph a
   * distant region without moving the player; never called in normal play.
   */
  observeCamera(x: number, y: number, z: number, yaw: number, pitch: number, distance = 60): void {
    const camera = this.sceneBundle.camera;
    const cosPitch = Math.cos(pitch);
    const dirX = -Math.sin(yaw) * cosPitch;
    const dirY = Math.sin(pitch);
    const dirZ = -Math.cos(yaw) * cosPitch;
    camera.position.set(x - dirX * distance, y - dirY * distance + 12, z - dirZ * distance);
    camera.lookAt(x, y, z);
    this.camera.yaw = yaw;
    this.camera.pitch = pitch;
    this.observeTarget = { x, y, z };
  }

  private observeTarget: { x: number; y: number; z: number } | null = null;
  /** Dev-only frozen world clock (0..1) so screenshots do not drift into night. */
  private timeOverride: number | null = null;

  /** Freeze the day/night clock, e.g. `0.35` for mid-morning. Dev only. */
  setTimeOverride(value: number | null): void {
    this.timeOverride = value;
  }

  private applyObserveTarget(): void {
    if (!this.observeTarget) return;
    const camera = this.sceneBundle.camera;
    const { x, y, z } = this.observeTarget;
    const cosPitch = Math.cos(this.camera.pitch);
    const dirX = -Math.sin(this.camera.yaw) * cosPitch;
    const dirY = Math.sin(this.camera.pitch);
    const dirZ = -Math.cos(this.camera.yaw) * cosPitch;
    camera.position.set(x - dirX * 60, y - dirY * 60 + 12, z - dirZ * 60);
    camera.lookAt(x, y, z);
  }

  /** Resume normal player-following after an observer shot. */
  clearObserver(): void {
    this.observeTarget = null;
  }

  handleSnapshot(snapshot: SnapshotMessage): void {
    const view = this.timeline.push(snapshot);
    this.selfSnapshot = snapshot.self;
    if (snapshot.wt !== undefined && this.timeOverride === null) this.worldTime = snapshot.wt;    if (snapshot.wx) this.syncWeather(snapshot.wx);
    const prevEvent = this.freemodeEvent;
    this.freemodeEvent = snapshot.event ?? null;
    if (this.freemodeEvent) {
      if (this.freemodeEvent.phase === 'active' && this.lastEventPhase !== 'active') {
        this.audio.eventFanfare();
      }
      if (
        this.freemodeEvent.kind === 'race' &&
        this.freemodeEvent.phase === 'active' &&
        prevEvent?.kind === 'race' &&
        (this.freemodeEvent.checkpoint ?? 0) > this.lastEventCheckpoint
      ) {
        this.audio.checkpoint();
      }
      this.lastEventPhase = this.freemodeEvent.phase;
      this.lastEventCheckpoint = this.freemodeEvent.checkpoint ?? 0;
    } else {
      this.lastEventPhase = null;
      this.lastEventCheckpoint = -1;
    }
    this.predictor.applyServer(snapshot.self, view.vehicles, this.world);
    this.bounties = snapshot.bounties ?? [];
    this.gangMates.clear();
    if (snapshot.gm) {
      for (const row of snapshot.gm) {
        this.gangMates.set(row[0], { x: row[1], z: row[2], dead: row[3] === 1 });
      }
    }
    if (snapshot.ev.length > 0) this.applyEvents(snapshot.ev);
  }

  handleChat(message: ChatMessage): void {
    this.chat.addMessage(message.name, message.text, message.id === this.selfId);
  }

  handleServerError(error: ErrorMessage): void {
    this.chat.addSystem(`Lỗi: ${error.msg}`);
  }

  /** Opens (or refreshes) the taxi stand dialog from the server's fare list. */
  handleTaxiState(message: TaxiStateMessage): void {
    if (!this.running) return;
    if (!this.taxi.isOpen()) {
      if (this.anyPanelOpen()) return;
      this.input.setEnabled(false);
      if (document.pointerLockElement) document.exitPointerLock();
      this.taxi.show(message.destinations, message.money, message.cooldown);
      this.hud.setLockHint(false);
      return;
    }
    this.taxi.sync(message.destinations, message.money, message.cooldown);
  }

  handleGangState(message: GangStateMessage): void {    const previous = this.gangState;
    this.gangState = message.gang;
    this.gang.sync(message.gang);
    if (!message.gang) {
      if (previous) this.chat.addSystem('Bạn không còn ở trong băng đảng nào.');
      return;
    }
    for (const member of message.gang.members) {
      const entry = this.roster.get(member.id);
      if (entry) {
        entry.tag = message.gang.tag;
        entry.color = message.gang.color;
      }
    }
    this.refreshRemoteTags();
  }

  handleSafehouseState(message: SafehouseStateMessage): void {
    this.safehouseStates = message.states;
    const openPoi = this.safehouse.poiId;
    if (openPoi === null) return;
    const state = this.safehouseStates.find((entry) => entry.poi === openPoi);
    if (state) this.safehouse.sync(state, this.selfSnapshot?.money ?? 0);
  }

  handleProgression(message: ProgressionMessage): void {
    const previousLevel = this.progression?.level ?? message.level;
    this.progression = message;
    this.progressionUi.sync(message);
    for (const unlock of message.unlocked) {
      this.hud.showUnlock('THÀNH TỰU', unlock.label, `+${unlock.rp} RP · +$${unlock.cash.toLocaleString('vi-VN')}`);
      this.audio.achievement();
    }
    if (message.level > previousLevel) {
      this.hud.showUnlock('LÊN CẤP', `CẤP ${message.level}`, 'Mở khoá nội dung mới trong panel P');
      this.audio.levelUp();
    }
  }

  handleStatus(status: NetStatus): void {
    switch (status) {
      case 'connecting':
        this.hud.setStatus('Đang kết nối', 'warn');
        break;
      case 'online':
        this.hud.setStatus('Trực tuyến', 'ok');
        break;
      case 'reconnecting':
        this.hud.setStatus('Đang kết nối lại…', 'warn');
        break;
      case 'offline':
        this.hud.setStatus('Mất kết nối', 'bad');
        break;
      default:
        break;
    }
  }

  private start(): void {
    if (this.running) return;
    this.running = true;
    this.input.setEnabled(true);
    this.lastFrameTime = performance.now();
    this.rafId = requestAnimationFrame(this.tickFrame);
  }

  private tickFrame = (time: number): void => {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(this.tickFrame);
    const dt = Math.min(0.1, Math.max(0, (time - this.lastFrameTime) / 1000));
    this.lastFrameTime = time;
    this.update(dt, time);
    this.sceneBundle.render();
  };

  private update(dt: number, nowMs: number): void {
    const self = this.selfSnapshot;
    const controlling = this.input.canControl();

    if (controlling) {
      const look = this.input.takeLook();
      this.camera.addMouse(look.dx, look.dy);
    } else {
      this.input.takeLook();
    }

    if (controlling && self && !self.dead) {
      this.accumulator += dt;
      let steps = 0;
      while (this.accumulator >= INPUT_STEP && steps < 5) {
        this.fixedStep(INPUT_STEP);
        this.accumulator -= INPUT_STEP;
        steps += 1;
      }
      if (this.accumulator > INPUT_STEP * 3) this.accumulator = 0;
      this.updateActions(nowMs, self);
    } else {
      this.accumulator = 0;
      this.input.consumeJump();
      this.input.consumeVehicle();
      this.input.consumeReload();
      this.input.consumeInteract();
      this.input.consumeLights();
      this.input.consumeGrenadeThrow();
      this.input.takeWeapon();
      this.input.consumeClick();
      this.throwQueued = false;
    }

    const inVehicle = (self?.inVehicle ?? 0) !== 0;
    if (inVehicle && !this.wasInVehicle) {
      this.hud.showRadio(RADIO_CHANNELS[this.radioChannel].name, this.radioChannel);
    }
    this.wasInVehicle = inVehicle;
    const radioActive =
      inVehicle && !(self?.dead ?? false) && !this.chat.isOpen() && !this.shop.isOpen();
    this.audio.radio(radioActive);

    const target = this.predictor.state;
    const smoothing = inVehicle ? 16 : 20;
    this.visual.x = damp(this.visual.x, target.x, smoothing, dt);
    this.visual.y = damp(this.visual.y, target.y, smoothing, dt);
    this.visual.z = damp(this.visual.z, target.z, smoothing, dt);
    const errorX = this.visual.x - target.x;
    const errorY = this.visual.y - target.y;
    const errorZ = this.visual.z - target.z;
    if (!Number.isFinite(this.visual.x) || visualNeedsSnap(errorX, errorY, errorZ)) {
      this.visual.set(target.x, target.y, target.z);
    }
    this.carYawVisual = this.predictor.car
      ? angleLerp(this.carYawVisual, this.predictor.car.yaw, 1 - Math.exp(-22 * dt))
      : this.predictor.heli && (this.selfSnapshot?.seat ?? -1) <= 0
        ? angleLerp(this.carYawVisual, this.predictor.heli.yaw, 1 - Math.exp(-16 * dt))
        : this.camera.yaw;

    this.camera.update(
      this.sceneBundle.camera,
      this.visual,
      dt,
      this.colliders,
      inVehicle,
      this.predictor.boosting,
      self?.altitude ?? 0,
      self?.parachuting ?? false,
    );
    // A smoke-test observer overrides the third-person rig for region shots.
    this.applyObserveTarget();
    this.sceneBundle.followPlayer(this.visual.x, this.visual.y, this.visual.z);
    this.cityRender?.update(this.visual.x, this.visual.y, this.visual.z);
    this.worldMap?.sync(this.visual.x, this.visual.z, this.camera.yaw);

    this.worldTime = advanceWorldTime(this.worldTime, dt);
    if (this.timeOverride !== null) this.worldTime = this.timeOverride;
    const night = nightFactor(this.worldTime);
    this.sceneBundle.setEnvironment(this.worldTime, this.weather, dt);
    this.cityRender?.setNight(night);
    this.effects.setRain(this.weather === 'rain');
    this.audio.rain(this.weather === 'rain');
    this.updateThunder(dt);

    if (this.avatar && self) {
      const visible = !self.dead && self.inVehicle === 0;
      this.avatar.group.visible = visible;
      if (visible) {
        this.avatar.group.position.copy(this.visual);
        this.avatar.group.rotation.y = this.camera.yaw;
        this.avatar.setWeapon(self.weapon);
        this.avatar.setParachuting(self.parachuting);
        const planar = Math.hypot(target.vx, target.vz);
        this.avatar.update(dt, planar > 0.6, planar > 5.6, !target.onGround);
      }
    }

    const dead = self?.dead ?? false;
    if (dead !== this.wasDead) {
      this.wasDead = dead;
      if (!dead) {
        this.visual.set(target.x, target.y, target.z);
        this.accumulator = 0;
        this.camera.reset(this.visual);
      }
    }

    if (this.shop.isOpen() && self) {
      const nearAmmu = this.nearestPoi('ammu', 1.2);
      if (self.dead || self.inVehicle !== 0 || !nearAmmu) {
        this.shop.hide();
      } else {
        this.shop.sync(self.money, self.hp, self.armor, self.weaponsMask);
      }
    }

    if (this.taxi.isOpen() && self) {
      const nearTaxi = this.nearestPoi('taxi', 0.5);
      if (self.dead || self.inVehicle !== 0 || !nearTaxi) {
        this.taxi.hide();
      } else {
        // The destination list and fare are static, so only money and the
        // cooldown need refreshing from each snapshot.
        this.taxi.refresh(self.money, self.taxiCooldown ?? 0);
      }
    }

    if (this.casino.isOpen() && self) {
      const nearCasino = this.nearestPoi('casino', CASINO.interactionRadius);
      if (self.dead || self.inVehicle !== 0 || !nearCasino) {
        this.casino.hide();
      } else {
        this.casino.sync(self.money, self.chips ?? 0);
      }
    }

    if (this.tune.isOpen() && self) {
      const car = this.selfVehicleRow();
      if (self.dead || self.inVehicle === 0 || !car || car[8] === 0) {
        this.tune.hide();
      } else {
        this.tune.sync({
          money: self.money,
          engineLevel: car[11] & VEHICLE_TUNING_FLAG.engineMask,
          hasNitro: (car[11] & VEHICLE_TUNING_FLAG.nitro) !== 0,
          hasArmor: (car[11] & VEHICLE_TUNING_FLAG.armor) !== 0,
          neonColor: car[12],
        });
      }
    }

    if (this.safehouse.isOpen()) {
      const poiId = this.safehouse.poiId;
      const poi = poiId === null ? null : this.pois.find((entry) => entry.id === poiId);
      const state = poiId === null ? undefined : this.safehouseStates.find((s) => s.poi === poiId);
      if (!self || self.dead || self.inVehicle !== 0 || !poi || !state) {
        this.safehouse.hide();
      } else {
        this.safehouse.sync(state, self.money);
      }
    }

    if (self?.mission) {
      this.effects.setMissionBeacon({
        x: self.mission.x,
        z: self.mission.z,
        color: self.mission.kind === 'delivery' ? 0xff7b00 : 0xf0b429,
      });
    } else {
      this.effects.setMissionBeacon(null);
    }

    const heist = self?.heist;
    if (heist) {
      this.effects.setHeistBeacon({
        x: heist.x,
        z: heist.z,
        color: heist.stage === 'escape' ? 0xc084fc : 0xf5c518,
      });
      if (heist.heat > this.lastHeistHeat + 1e-6) this.drillHold = 0.3;
      else this.drillHold = Math.max(0, this.drillHold - dt);
      this.audio.drill(
        this.drillHold > 0 && heist.overheat <= 0 && heist.heat < 1,
        heist.progress,
      );
      this.lastHeistHeat = heist.heat;
    } else {
      this.effects.setHeistBeacon(null);
      this.drillHold = 0;
      this.lastHeistHeat = 0;
      this.audio.drill(false, 0);
    }

    if (this.freemodeEvent) {
      const ev = this.freemodeEvent;
      const color =
        ev.kind === 'armored_truck' ? 0x56d98a : ev.kind === 'race' ? 0x38bdf8 : 0xc084fc;
      this.effects.setEventBeacon({
        x: ev.x,
        z: ev.z,
        color,
        radius: ev.radius ?? (ev.kind === 'armored_truck' ? 5 : 6.5),
      });
    } else {
      this.effects.setEventBeacon(null);
    }

    const hunted = this.bounties.find((entry) => entry.targetId === this.selfId);
    this.effects.setBountyBeacon(hunted ? { x: hunted.x, z: hunted.z } : null);

    this.effects.update(dt, { x: this.visual.x, z: this.visual.z });
    this.syncRemotes(dt, nowMs);
    this.syncPolice(dt, nowMs);
    this.syncCivilians(dt, nowMs);
    this.syncVehicles(dt, nowMs);
    this.effects.syncGrenades(
      this.timeline.latest ? [...this.timeline.latest.grenades.values()] : [],
      dt,
    );
    if ((self?.inVehicle ?? 0) === 0 || (self?.seat ?? 0) > 0) this.sceneBundle.setHeadlights(null);

    const carSpeed = this.predictor.car?.speed ?? 0;
    const carMaxSpeed = VEHICLES[this.predictor.carType].maxSpeed;
    const flyingHeli = this.predictor.heli !== null && (self?.seat ?? -1) === 0;
    if (!flyingHeli) {
      this.audio.engine(carSpeed, carMaxSpeed, inVehicle);
      this.audio.turbo(this.predictor.boosting, Math.abs(carSpeed) / carMaxSpeed);
    } else {
      // A pilot hears the airframe they are sitting in, never a car engine.
      this.audio.engine(0, carMaxSpeed, false);
      this.audio.turbo(false, 0);
      const rotor = this.predictor.heli?.rotor ?? 0;
      this.nearestRotorVolume = Math.max(this.nearestRotorVolume, 0.55 + rotor * 0.45);
    }
    // `syncVehicles` collected the loudest nearby airframe before this point.
    this.audio.helicopter(this.nearestRotorVolume);
    this.nearestRotorVolume = 0;
    this.updateSirenAudio();
    this.updateFlightAudio(dt, self);

    this.updateMinimap();
    this.updateHud(dt, self);
    this.updateScoreboard();

    this.hud.setLockHint(!this.input.pointerLocked && !this.anyPanelOpen() && this.running);
  }

  private fixedStep(dt: number): void {
    const self = this.selfSnapshot;
    if (!self) return;
    const forward =
      (this.input.isKeyDown('KeyW') ? 1 : 0) - (this.input.isKeyDown('KeyS') ? 1 : 0);
    const strafe =
      (this.input.isKeyDown('KeyD') ? 1 : 0) - (this.input.isKeyDown('KeyA') ? 1 : 0);
    const sprint = this.input.isKeyDown('ShiftLeft') || this.input.isKeyDown('ShiftRight');
    const inVehicle = self.inVehicle !== 0;
    const driving = self.seat === 0;
    const heli = driving && isHeliType(this.predictor.carType);
    const jump = this.input.consumeJump();
    const boostDown = this.input.isBoostDown();

    let requestedWeapon = this.input.takeWeapon();
    if (this.input.consumeGrenadeThrow()) this.throwQueued = true;
    if (this.throwQueued && (self.weaponsMask & (1 << WEAPONS.grenade.index)) !== 0) {
      requestedWeapon = WEAPONS.grenade.index;
    }
    const weaponAllowed =
      !inVehicle ||
      (requestedWeapon !== null && DRIVEBY_WEAPONS.includes(WEAPON_BY_INDEX[requestedWeapon]));
    const nextWeapon =
      requestedWeapon !== null &&
      weaponAllowed &&
      (self.weaponsMask & (1 << requestedWeapon)) !== 0
        ? requestedWeapon
        : self.weapon;

    const message: InputMessage = {
      t: 'input',
      seq: (this.inputSeq += 1),
      dt,
      forward,
      strafe,
      yaw: this.camera.yaw,
      pitch: this.camera.pitch,
      jump: inVehicle ? false : jump,
      sprint,
      throttle: driving ? forward : 0,
      steer: driving ? -strafe : 0,
      handbrake: driving && !heli && this.input.isKeyDown('Space'),
      weapon: nextWeapon,
      lights: this.headlightsOn(),
      boost: inVehicle && !heli && boostDown,
      lift: heli ? this.input.heliLift() : 0,
    };

    const bagSlow =
      !inVehicle && self.heist && self.heist.bags > 0
        ? HEISTS.bagSlowFactor ** self.heist.bags
        : 1;
    const prediction =
      bagSlow === 1
        ? message
        : { ...message, forward: forward * bagSlow, strafe: strafe * bagSlow };
    this.predictor.step(prediction, this.world);
    this.net.sendInput(message);
  }

  private updateActions(nowMs: number, self: SelfSnapshot): void {
    if (this.input.consumeReload()) {
      this.net.sendReload();
      this.audio.reload();
    }
    if (this.input.consumeVehicle()) {
      const entering = self.inVehicle === 0;
      if (entering) this.headlightOverride = null;
      this.net.sendVehicle(entering ? 'enter' : 'exit');
      this.audio.vehicleEnter();
    }
    if (this.input.consumeInteract()) {
      if (self.heist) {
        this.net.sendInteract();
      } else {
        const taxiPoi = self.inVehicle === 0 ? this.nearestPoi('taxi', 0.5) : null;
        const casinoPoi = self.inVehicle === 0 ? this.nearestPoi('casino', 0.5) : null;
        const ammu = self.inVehicle === 0 ? this.nearestPoi('ammu', 0.5) : null;
        const customs = self.inVehicle !== 0 ? this.nearestPoi('customs', 0.5) : null;
        const house = self.inVehicle === 0 ? this.nearestPoi('safehouse', 0.5) : null;
        if (taxiPoi) {
          // The server pushes a `taxi_state` after this interact, which opens the dialog.
          this.net.sendInteract();
        } else if (casinoPoi) {
          this.openCasino(self);
        } else if (ammu) {
          this.openShop(self);
        } else if (customs) {
          this.openTune(self);
        } else if (house) {
          this.openSafehouseDialog(house.id, self);
        } else {
          this.net.sendInteract();
        }
      }
    }
    if (this.input.consumeLights()) {
      this.headlightOverride = !this.headlightsOn();
      this.hud.showToast(
        this.headlightOverride ? 'Đèn pha: Bật' : 'Đèn pha: Tắt',
        'ok',
      );
    }
    if (this.input.consumeRadio() && self.inVehicle !== 0) {
      this.cycleRadio();
    }
    if (this.throwQueued) {
      this.throwQueued = false;
      const unlocked = (self.weaponsMask & (1 << WEAPONS.grenade.index)) !== 0;
      if (unlocked && self.inVehicle === 0 && self.reloadIn <= 0 && nowMs >= this.nextShotAt) {
        this.nextShotAt = nowMs + WEAPONS.grenade.fireInterval * 1000;
        this.net.sendShoot(this.camera.yaw, this.camera.pitch);
        this.audio.grenadeThrow();
      }
    }
    this.updateFiring(nowMs, self);
  }

  private cycleRadio(): void {
    this.radioChannel = (this.radioChannel + 1) % RADIO_CHANNELS.length;
    this.audio.setRadioChannel(this.radioChannel);
    localStorage.setItem(RADIO_STORAGE_KEY, String(this.radioChannel));
    this.hud.showRadio(RADIO_CHANNELS[this.radioChannel].name, this.radioChannel);
  }

  private updateFiring(nowMs: number, self: SelfSnapshot): void {
    const clicked = this.input.consumeClick();
    if (self.dead) return;
    const inVehicle = self.inVehicle !== 0;
    const weaponId = WEAPON_BY_INDEX[self.weapon] ?? 'pistol';
    if (inVehicle && !DRIVEBY_WEAPONS.includes(weaponId)) return;
    if (self.reloadIn > 0 || self.mag <= 0) return;

    const spec = WEAPONS[weaponId];
    const want = spec.automatic ? this.input.firing : clicked;
    if (!want || nowMs < this.nextShotAt) return;

    this.nextShotAt = nowMs + spec.fireInterval * 1000;
    this.net.sendShoot(this.camera.yaw, this.camera.pitch);

    if (weaponId === 'bat' || weaponId === 'grenade') {
      this.audio.shoot(spec.index, 1);
      return;
    }

    const cosPitch = Math.cos(this.camera.pitch);
    const dirX = -Math.sin(this.camera.yaw) * cosPitch;
    const dirY = Math.sin(this.camera.pitch);
    const dirZ = -Math.cos(this.camera.yaw) * cosPitch;
    const rightX = Math.cos(this.camera.yaw);
    const rightZ = -Math.sin(this.camera.yaw);

    if (inVehicle) {
      const side = self.seat === 0 ? -1 : 1;
      this.effects.muzzle(
        this.visual.x + rightX * 0.55 * side + dirX * 0.5,
        1.25,
        this.visual.z + rightZ * 0.55 * side + dirZ * 0.5,
      );
    } else {
      this.effects.muzzle(
        this.visual.x + rightX * 0.3 + dirX * 0.6,
        this.visual.y + 1.52,
        this.visual.z + rightZ * 0.3 + dirZ * 0.6,
      );
    }
    this.audio.shoot(spec.index, 1);
  }

  private syncRemotes(dt: number, nowMs: number): void {
    const latest = this.timeline.latest;
    if (!latest) return;
    const seen = new Set<number>();

    for (const id of latest.players.keys()) {
      seen.add(id);
      const pose = this.timeline.samplePlayer(id);
      if (!pose) continue;

      let remote = this.remotes.get(id);
      if (!remote) {
        const roster = this.roster.get(id);
        const humanoid = new Humanoid(roster?.skin ?? 0);
        humanoid.setName(roster?.name ?? 'Tay súng');
        if (roster?.tag) humanoid.setGangTag(roster.tag, roster.color ?? 0);
        this.sceneBundle.scene.add(humanoid.group);
        remote = { humanoid, lastSeen: nowMs };
        this.remotes.set(id, remote);
      }

      remote.lastSeen = nowMs;
      remote.humanoid.group.position.set(pose.x, pose.y, pose.z);
      remote.humanoid.group.rotation.y = pose.yaw;
      remote.humanoid.setDead((pose.flags & PLAYER_FLAG.dead) !== 0);
      remote.humanoid.setWeapon(pose.weapon);
      remote.humanoid.setParachuting((pose.flags & PLAYER_FLAG.parachuting) !== 0);
      remote.humanoid.update(
        dt,
        (pose.flags & PLAYER_FLAG.moving) !== 0,
        (pose.flags & PLAYER_FLAG.sprinting) !== 0,
        (pose.flags & PLAYER_FLAG.airborne) !== 0,
      );
      const distance = Math.hypot(pose.x - this.visual.x, pose.z - this.visual.z);
      remote.humanoid.setNameVisible(distance < 70);
    }

    for (const [id, remote] of this.remotes) {
      if (!seen.has(id) && nowMs - remote.lastSeen > 2000) {
        remote.humanoid.dispose();
        this.remotes.delete(id);
      }
    }
  }

  private syncVehicles(dt: number, nowMs: number): void {
    const latest = this.timeline.latest;
    if (!latest) return;
    const seen = new Set<number>();
    const selfVehicle = this.selfSnapshot?.inVehicle ?? 0;
    const selfSeat = this.selfSnapshot?.seat ?? -1;

    for (const id of latest.vehicles.keys()) {
      seen.add(id);
      const pose = this.timeline.sampleVehicle(id);
      if (!pose) continue;

      let entry = this.vehicleVisuals.get(id);
      if (!entry) {
        const visual = createVehicleVisual(VEHICLE_BY_INDEX[pose.type] ?? 'sedan', id);
        this.sceneBundle.scene.add(visual.group);
        entry = { visual, lastSeen: nowMs, fxTimer: 0 };
        this.vehicleVisuals.set(id, entry);
      }
      entry.lastSeen = nowMs;
      entry.visual.setColorSeed(pose.colorSeed);
      entry.visual.setWrecked(pose.hp === 0);
      entry.visual.setHeadlights(pose.lights === 1);
      entry.visual.setNeon(pose.neon);
      entry.visual.setNitroFlames(false);

      const isAircraft = isHeliType(VEHICLE_BY_INDEX[pose.type] ?? 'sedan');
      let vx = pose.x;
      let vz = pose.z;
      if (id === selfVehicle && selfSeat === 0) {
        vx = this.visual.x;
        vz = this.visual.z;
      } else {
        entry.visual.group.position.set(pose.x, pose.y, pose.z);
        entry.visual.group.rotation.set(pose.pitch, pose.yaw, pose.roll, 'YXZ');
        entry.visual.update(dt, pose.speed, pose.type === 3 && pose.driverId !== 0 && pose.hp > 0, true);
      }

      if (pose.hp > 0 && pose.hp <= 50) {
        entry.fxTimer += dt;
        if (entry.fxTimer >= 0.12) {
          entry.fxTimer = 0;
          this.effects.smoke(vx, pose.y + 0.9, vz);
          if (pose.hp <= 20) {
            this.effects.flame(vx, pose.y + 0.95, vz);
          }
        }
      }

      // Remember the closest powered airframe so the rotor loop can follow it.
      if (isAircraft && pose.hp > 0) {
        const dist = Math.hypot(pose.x - this.visual.x, pose.z - this.visual.z);
        const volume = Math.max(0, 1 - dist / 60);
        if (volume > this.nearestRotorVolume) this.nearestRotorVolume = volume;
      }
    }

    if (selfVehicle !== 0 && selfSeat === 0) {
      const entry = this.vehicleVisuals.get(selfVehicle);
      if (entry) {
        const selfVehHp = latest.vehicles.get(selfVehicle)?.[8] ?? 100;
        const aircraft = isHeliType(this.predictor.carType);
        const heli = this.predictor.heli;
        const car = this.predictor.car;
        entry.visual.group.position.set(this.visual.x, this.visual.y, this.visual.z);
        entry.visual.group.rotation.set(
          aircraft ? (heli?.pitch ?? 0) : (car?.pitch ?? 0),
          this.carYawVisual,
          aircraft ? (heli?.roll ?? 0) : (car?.roll ?? 0),
          'YXZ',
        );
        entry.visual.update(
          dt,
          this.predictor.car?.speed ?? 0,
          this.predictor.carType === 'police' && selfVehHp > 0,
          !aircraft || (heli?.rotor ?? 1) > 0.02,
        );
        const headlights = !aircraft && this.headlightsOn() && selfVehHp > 0;
        entry.visual.setHeadlights(headlights);
        entry.visual.setNeon(latest.vehicles.get(selfVehicle)?.[12] ?? 0);
        entry.visual.setNitroFlames(!aircraft && this.predictor.boosting && selfVehHp > 0);
        if (!aircraft && this.predictor.boosting && selfVehHp > 0) {
          this.emitNitroTrail(dt);
        }
        if (headlights) {
          this.sceneBundle.setHeadlights({
            x: this.visual.x,
            y: this.visual.y,
            z: this.visual.z,
            yaw: this.carYawVisual,
          });
        } else {
          this.sceneBundle.setHeadlights(null);
        }
      }
    }

    for (const [id, entry] of this.vehicleVisuals) {
      if (id === selfVehicle) continue;
      if (!seen.has(id) && nowMs - entry.lastSeen > 2500) {
        entry.visual.dispose();
        this.vehicleVisuals.delete(id);
      }
    }
  }

  private updateFlightAudio(dt: number, self: SelfSnapshot | null): void {
    // Height above the ground, not absolute altitude: a player standing on a
    // 25 m hill would otherwise get free-fall wind on flat feet.
    const jumpY =
      self && self.inVehicle === 0 && !self.onGround
        ? Math.max(0, self.y - (self.groundY ?? 0))
        : 0;
    const falling = jumpY > 1.2;
    if (!falling) {
      this.audio.wind(0);
      return;
    }
    this.flightFxTimer += dt;
    if (this.flightFxTimer < 0.08) return;
    this.flightFxTimer = 0;
    const rush = self?.parachuting ? 0.4 : Math.min(1, 0.45 + jumpY / 45);
    this.audio.wind(rush);
  }

  private emitNitroTrail(dt: number): void {
    this.nitroFxTimer += dt;
    if (this.nitroFxTimer < 0.05) return;
    this.nitroFxTimer = 0;
    const yaw = this.carYawVisual;
    const backX = Math.sin(yaw);
    const backZ = Math.cos(yaw);
    this.effects.nitroFlame(
      this.visual.x + backX * 2.6,
      0.55,
      this.visual.z + backZ * 2.6,
    );
  }

  private selfVehicleRow(): VehicleRow | null {
    const id = this.selfSnapshot?.inVehicle ?? 0;
    if (id === 0) return null;
    return this.timeline.latest?.vehicles.get(id) ?? null;
  }

  private anyPanelOpen(): boolean {
    return (
      this.chat.isOpen() ||
      this.shop.isOpen() ||
      this.taxi.isOpen() ||
      this.casino.isOpen() ||
      this.tune.isOpen() ||
      this.gang.isOpen() ||
      this.safehouse.isOpen() ||
      this.progressionUi.isOpen() ||
      (this.worldMap?.isOpen() ?? false)
    );
  }

  private syncPolice(dt: number, nowMs: number): void {
    const latest = this.timeline.latest;
    if (!latest) return;
    const seen = new Set<number>();

    for (const id of latest.police.keys()) {
      seen.add(id);
      const pose = this.timeline.samplePolice(id);
      if (!pose) continue;

      let cop = this.policeVisuals.get(id);
      if (!cop) {
        const humanoid = new Humanoid(0);
        humanoid.setPolice();
        humanoid.setName('Cảnh sát');
        this.sceneBundle.scene.add(humanoid.group);
        cop = { humanoid, lastSeen: nowMs };
        this.policeVisuals.set(id, cop);
      }

      cop.lastSeen = nowMs;
      const inCar = (pose.flags & PLAYER_FLAG.inVehicle) !== 0;
      cop.humanoid.group.visible = !inCar;
      if (!inCar) {
        cop.humanoid.group.position.set(pose.x, pose.y, pose.z);
        cop.humanoid.group.rotation.y = pose.yaw;
        cop.humanoid.setDead((pose.flags & PLAYER_FLAG.dead) !== 0);
        cop.humanoid.setWeapon(pose.weapon);
        cop.humanoid.update(
          dt,
          (pose.flags & PLAYER_FLAG.moving) !== 0,
          (pose.flags & PLAYER_FLAG.sprinting) !== 0,
          false,
        );
        const distance = Math.hypot(pose.x - this.visual.x, pose.z - this.visual.z);
        cop.humanoid.setNameVisible(distance < 40);
      }
    }

    for (const [id, cop] of this.policeVisuals) {
      if (!seen.has(id) && nowMs - cop.lastSeen > 1200) {
        cop.humanoid.dispose();
        this.policeVisuals.delete(id);
      }
    }
  }

  private syncCivilians(dt: number, nowMs: number): void {
    const latest = this.timeline.latest;
    if (!latest) return;
    const seen = new Set<number>();

    for (const id of latest.civilians.keys()) {
      seen.add(id);
      const pose = this.timeline.sampleCivilian(id);
      if (!pose) continue;

      let civ = this.civilianVisuals.get(id);
      if (!civ) {
        const humanoid = new Humanoid(pose.skin);
        humanoid.setNameVisible(false);
        this.sceneBundle.scene.add(humanoid.group);
        civ = { humanoid, lastSeen: nowMs };
        this.civilianVisuals.set(id, civ);
      }

      civ.lastSeen = nowMs;
      civ.humanoid.group.position.set(pose.x, 0, pose.z);
      civ.humanoid.group.rotation.y = pose.yaw;
      civ.humanoid.setDead((pose.flags & PLAYER_FLAG.dead) !== 0);
      civ.humanoid.update(
        dt,
        (pose.flags & PLAYER_FLAG.moving) !== 0,
        (pose.flags & PLAYER_FLAG.sprinting) !== 0,
        false,
      );
    }

    for (const [id, civ] of this.civilianVisuals) {
      if (!seen.has(id) && nowMs - civ.lastSeen > 1200) {
        civ.humanoid.dispose();
        this.civilianVisuals.delete(id);
      }
    }
  }

  private headlightsOn(): boolean {
    return this.headlightOverride ?? nightFactor(this.worldTime) > 0.5;
  }

  private syncWeather(weather: WeatherKind): void {
    if (weather === this.weather) return;
    this.weather = weather;
    this.hud.showToast(`Thời tiết: ${weatherLabel(weather)}`, 'ok');
    if (weather === 'rain') {
      this.audio.thunder();
      this.thunderTimer = 8 + Math.random() * 14;
    }
  }

  private updateThunder(dt: number): void {
    if (this.weather !== 'rain') {
      this.thunderTimer = Math.max(this.thunderTimer, 6);
      return;
    }
    this.thunderTimer -= dt;
    if (this.thunderTimer <= 0) {
      this.audio.thunder();
      this.thunderTimer = 10 + Math.random() * 18;
    }
  }

  private updateSirenAudio(): void {
    const latest = this.timeline.latest;
    if (!latest) {
      this.audio.siren(false, 999);
      return;
    }
    let nearest = 999;
    for (const id of latest.vehicles.keys()) {
      const pose = this.timeline.sampleVehicle(id);
      if (!pose || pose.type !== 3 || pose.driverId === 0) continue;
      const d = Math.hypot(pose.x - this.visual.x, pose.z - this.visual.z);
      if (d < nearest) nearest = d;
    }
    if ((this.selfSnapshot?.wanted ?? 0) > 0 && nearest > 85) {
      for (const id of latest.police.keys()) {
        const pose = this.timeline.samplePolice(id);
        if (!pose || (pose.flags & PLAYER_FLAG.dead) !== 0) continue;
        const d = Math.hypot(pose.x - this.visual.x, pose.z - this.visual.z);
        if (d < nearest) nearest = d;
      }
    }
    this.audio.siren(nearest < 85, nearest);
  }

  private updateMinimap(): void {
    const self = this.selfSnapshot;
    if (!this.minimap || !self) return;

    const players: MinimapPlayer[] = [
      { x: this.visual.x, z: this.visual.z, self: true, dead: self.dead },
    ];
    const latest = this.timeline.latest;
    const selfGang = self.gang;
    if (latest) {
      for (const id of latest.players.keys()) {
        const pose = this.timeline.samplePlayer(id);
        if (!pose) continue;
        const roster = this.roster.get(id);
        players.push({
          x: pose.x,
          z: pose.z,
          self: false,
          dead: (pose.flags & PLAYER_FLAG.dead) !== 0,
          gangColor: selfGang && roster?.tag === selfGang.tag ? selfGang.color : undefined,
        });
      }
    }
    // Gang mates outside the interest radius are still drawn on the minimap.
    if (selfGang) {
      for (const [id, mate] of this.gangMates) {
        if (latest?.players.has(id)) continue;
        players.push({ x: mate.x, z: mate.z, self: false, dead: mate.dead, gangColor: selfGang.color });
      }
    }

    const vehicles: MinimapVehicle[] = [];
    if (latest) {
      for (const id of latest.vehicles.keys()) {
        const pose = this.timeline.sampleVehicle(id);
        if (pose) vehicles.push({ x: pose.x, z: pose.z });
      }
    }

    const cops: MinimapCop[] = [];
    if (latest) {
      for (const id of latest.police.keys()) {
        const pose = this.timeline.samplePolice(id);
        if (pose) {
          cops.push({ x: pose.x, z: pose.z, dead: (pose.flags & PLAYER_FLAG.dead) !== 0 });
        }
      }
    }

    const missionTarget = self.mission
      ? { x: self.mission.x, z: self.mission.z, kind: self.mission.kind }
      : null;

    const safehouses: MinimapSafehouse[] = [];
    for (const poi of this.pois) {
      if (poi.kind !== 'safehouse') continue;
      const state = this.safehouseStates.find((entry) => entry.poi === poi.id);
      safehouses.push({
        x: poi.x,
        z: poi.z,
        owned: state?.owned ?? false,
        shared: state?.shared ?? false,
        spawn: state?.spawn ?? false,
      });
    }

    this.minimap.draw(
      { x: this.visual.x, z: this.visual.z, yaw: this.camera.yaw },
      players,
      vehicles,
      cops,
      this.pois,
      missionTarget,
      this.freemodeEvent,
      safehouses,
      self.heist ?? null,
      this.bounties,
    );
  }

  private updateHud(dt: number, self: SelfSnapshot | null): void {
    this.frames += 1;
    this.fpsTimer += dt;
    if (this.fpsTimer >= 0.5) {
      this.fps = this.frames / this.fpsTimer;
      this.frames = 0;
      this.fpsTimer = 0;
    }

    const weapon = WEAPON_BY_INDEX[self?.weapon ?? WEAPONS.pistol.index] ?? 'pistol';
    const spec = WEAPONS[weapon];
    const ammoMode = weapon === 'bat' ? 'melee' : weapon === 'grenade' ? 'grenade' : 'gun';
    const inVehicleId = self?.inVehicle ?? 0;
    const vehicleRow = this.selfVehicleRow();
    const vehicleHp = inVehicleId !== 0 ? (vehicleRow?.[8] ?? 100) : 100;
    const tuningFlags = self?.tuning ?? 0;
    const seat = self?.seat ?? -1;
    const driveBy =
      inVehicleId !== 0 &&
      DRIVEBY_WEAPONS.includes(WEAPON_BY_INDEX[self?.weapon ?? 0] ?? 'pistol');
    const missionDist = self?.mission
      ? Math.hypot(self.mission.x - this.visual.x, self.mission.z - this.visual.z)
      : undefined;
    const heist = self?.heist ?? null;
    const heistDist = heist
      ? Math.hypot(heist.x - this.visual.x, heist.z - this.visual.z)
      : undefined;
    const nearPoi = self && !self.dead ? this.nearestPoi(undefined, 0.5) : null;
    let interactPrompt: string | null = null;
    if (heist && self) {
      const bankDist = Math.hypot(heist.bankX - this.visual.x, heist.bankZ - this.visual.z);
      const vaultReach = heistDist !== undefined ? heistDist : Infinity;
      if (heist.stage === 'drill') {
        interactPrompt =
          heist.overheat > 0
            ? `Máy khoan quá nhiệt — chờ ${heist.overheat.toFixed(1)}s`
            : vaultReach <= HEISTS.vaultRadius + 0.5
              ? '[E] Bật/tắt máy khoan'
              : '[E] Tới điểm két trong sân ngân hàng';
      } else if (heist.stage === 'loot') {
        if (vaultReach <= HEISTS.vaultRadius + 0.5) {
          interactPrompt =
            heist.bags >= HEISTS.maxBagsPerPlayer
              ? 'Bạn đã mang đủ túi — hãy tẩu thoát!'
              : '[E] Nhặt túi tiền';
        } else if (bankDist <= HEISTS.bankRadius + 0.5) {
          interactPrompt = '[E] Kết thúc hốt tiền (cả nhóm)';
        } else {
          interactPrompt = '[E] Tới đống tiền để nhặt túi';
        }
      } else if (heist.drop) {
        const dropDist = Math.hypot(heist.drop.x - this.visual.x, heist.drop.z - this.visual.z);
        interactPrompt =
          dropDist <= HEISTS.dropPickupRadius + 0.5
            ? '[E] Nhặt túi tiền rơi'
            : `[E] Giao tiền tại điểm hẹn (${Math.round(heistDist ?? 0)} m)`;
      } else {
        interactPrompt = `[E] Giao tiền tại điểm hẹn (${Math.round(heistDist ?? 0)} m)`;
      }
    } else if (nearPoi && self) {
      if (nearPoi.kind === 'taxi' && self.inVehicle === 0) {
        interactPrompt = `[E] Bắt taxi · ${nearPoi.name}`;
      } else if (nearPoi.kind === 'ammu' && self.inVehicle === 0) {
        interactPrompt = '[E] Mở cửa hàng Ammu-Nation';
      } else if (nearPoi.kind === 'spray' && self.inVehicle !== 0) {
        interactPrompt = `[E] Pay 'n' Spray ($${PAY_N_SPRAY.cost}) — Sửa xe & Xóa truy nã`;
      } else if (nearPoi.kind === 'customs' && self.inVehicle !== 0) {
        interactPrompt = '[E] LS Customs — Độ xe & nâng cấp Nitro';
      } else if (nearPoi.kind === 'bank' && self.inVehicle === 0) {
        interactPrompt =
          self.wanted === 0
            ? `[E] Cướp ${nearPoi.name}`
            : '[E] Cần xóa truy nã trước khi cướp ngân hàng';
      } else if (nearPoi.kind === 'robbery' && self.inVehicle === 0 && !self.mission) {
        interactPrompt = `[E] Cướp ${nearPoi.name}`;
      } else if (nearPoi.kind === 'delivery' && self.inVehicle === 0 && !self.mission) {
        interactPrompt = `[E] Nhận phi vụ Giao hàng lậu`;
      } else if (nearPoi.kind === 'safehouse' && self.inVehicle === 0) {
        const state = this.safehouseStates.find((entry) => entry.poi === nearPoi.id);
        if (!state) interactPrompt = `[E] ${nearPoi.name}`;
        else if (state.owned || state.shared) interactPrompt = `[E] Nghỉ tại ${nearPoi.name}`;
        else interactPrompt = `[E] Mua ${nearPoi.name} ($${state.price})`;
      } else if (nearPoi.kind === 'helipad' && self.inVehicle === 0) {
        interactPrompt = `[F] Lên trực thăng · ${nearPoi.name}`;
      } else if (nearPoi.kind === 'bounty' && self.inVehicle === 0) {
        interactPrompt = '[E] Xem bảng săn lùng · /santlung <tên> <tiền>';
      } else if (nearPoi.kind === 'casino' && self.inVehicle === 0) {
        interactPrompt = '[E] Vào Casino';
      }
    }

    this.hud.update({
      hp: self?.hp ?? 100,
      armor: self?.armor ?? 0,
      money: self?.money ?? 0,
      chips: self?.chips ?? 0,
      weaponLabel: inVehicleId !== 0 && !driveBy ? 'Trong xe' : spec.label,
      ammoMode,
      mag: self?.mag ?? 0,
      reserve: self?.reserve ?? 0,
      reloading: (self?.reloadIn ?? 0) > 0,
      dead: self?.dead ?? false,
      respawnIn: self?.respawnIn ?? 0,
      ping: this.net.latency,
      players: this.roster.size,
      kills: self?.kills ?? 0,
      deaths: self?.deaths ?? 0,
      fps: this.fps,
      inVehicle: inVehicleId !== 0,
      seat,
      driveBy,
      vehicleHp,
      nitro: self?.nitro ?? 0,
      hasNitro: inVehicleId !== 0 && (tuningFlags & VEHICLE_TUNING_FLAG.nitro) !== 0,
      nitroActive: this.predictor.boosting,
      wanted: self?.wanted ?? 0,
      evading: self?.evading ?? false,
      mission: self?.mission,
      missionDist,
      heist,
      heistDist,
      event: this.freemodeEvent,
      eventDist: this.freemodeEvent
        ? Math.hypot(this.freemodeEvent.x - this.visual.x, this.freemodeEvent.z - this.visual.z)
        : undefined,
      bounties: this.bounties,
      huntedBy: this.bounties.find((entry) => entry.targetId === this.selfId) ?? null,
      interactPrompt,
      altitude:
        inVehicleId !== 0
          ? self?.altitude ?? 0
          : Math.max(0, (self?.y ?? 0) - (self?.groundY ?? 0)),
      parachuting: self?.parachuting ?? false,
      falling:
        !!self &&
        !self.dead &&
        self.inVehicle === 0 &&
        !self.onGround &&
        self.y - (self.groundY ?? 0) > 1.2,
      canDeployChute:
        !!self &&
        !self.dead &&
        self.inVehicle === 0 &&
        !self.parachuting &&
        (self.vy < -PARACHUTE.minDeployFallSpeed &&
          self.y - (self.groundY ?? 0) > PARACHUTE.minDeployHeight),
      clock: formatWorldTime(this.worldTime),
      weatherLabel: weatherLabel(this.weather),
      weatherIcon: weatherIcon(this.weather),
      gang: self?.gang ?? null,
      level: self?.level ?? this.progression?.level ?? 1,
      rp: self?.rp ?? this.progression?.rp ?? 0,
      ...this.rpBar,
    });
  }

  /** RP earned inside the current level, for the thin HUD bar. */
  private get rpBar(): { rpInto: number; rpSpan: number } {
    const rp = this.selfSnapshot?.rp ?? this.progression?.rp ?? 0;
    const progress = rpProgress(rp);
    return { rpInto: progress.into, rpSpan: progress.span };
  }

  private updateScoreboard(): void {
    const visible = this.input.pointerLocked && this.input.isKeyDown('Tab');
    if (!visible) {
      this.hud.setScoreboard([], false);
      return;
    }
    const rows: ScoreRow[] = [];
    if (this.selfSnapshot) {
      const selfRow: ScoreRow = {
        name: this.playerName,
        kills: this.selfSnapshot.kills,
        deaths: this.selfSnapshot.deaths,
        self: true,
        level: this.selfSnapshot.level,
      };
      if (this.selfSnapshot.gang) selfRow.tag = this.selfSnapshot.gang.tag;
      if (this.selfSnapshot.gang) selfRow.color = this.selfSnapshot.gang.color;
      rows.push(selfRow);
    }
    const latest = this.timeline.latest;
    if (latest) {
      for (const [id, row] of latest.players) {
        const roster = this.roster.get(id);
        const entry: ScoreRow = {
          name: roster?.name ?? `#${id}`,
          kills: row[8],
          deaths: row[9],
          self: false,
          level: row[10] ?? roster?.level ?? 1,
        };
        if (roster?.tag) {
          entry.tag = roster.tag;
          entry.color = roster.color ?? 0;
        }
        rows.push(entry);
      }
    }
    rows.sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
    this.hud.setScoreboard(rows, true);
  }

  private applyEvents(events: GameEvent[]): void {
    for (const event of events) {
      switch (event.k) {
        case 'join': {
          const entry: RosterEntry = { id: event.id, name: event.name, skin: event.skin, hp: 100 };
          if (event.tag) {
            entry.tag = event.tag;
            entry.color = event.color ?? 0;
          }
          this.roster.set(event.id, entry);
          if (event.id !== this.selfId) this.chat.addSystem(`${event.name} đã vào thành phố.`);
          break;
        }
        case 'gang_tag': {
          const entry = this.roster.get(event.id);
          if (entry) {
            if (event.tag) {
              entry.tag = event.tag;
              entry.color = event.color;
            } else {
              delete entry.tag;
              delete entry.color;
            }
          }
          const remote = this.remotes.get(event.id);
          if (remote) {
            if (event.tag) remote.humanoid.setGangTag(event.tag, event.color);
            else remote.humanoid.setGangTag('', 0);
          }
          break;
        }
        case 'leave': {
          const entry = this.roster.get(event.id);
          this.roster.delete(event.id);
          const remote = this.remotes.get(event.id);
          if (remote) {
            remote.humanoid.dispose();
            this.remotes.delete(event.id);
          }
          if (event.id !== this.selfId) {
            this.chat.addSystem(`${entry?.name ?? 'Ai đó'} đã rời thành phố.`);
          }
          break;
        }
        case 'shot': {
          const weapon = WEAPON_BY_INDEX[event.w];
          if (weapon !== 'bat' && weapon !== 'grenade') {
            this.effects.tracer(
              { x: event.ox, y: event.oy, z: event.oz },
              { x: event.ex, y: event.ey, z: event.ez },
            );
            this.effects.impact(event.ex, event.ey, event.ez, false);
          }
          const distance = Math.hypot(event.ox - this.visual.x, event.oz - this.visual.z);
          if (distance < 95) {
            this.audio.shoot(event.w, Math.max(0.06, 1 - distance / 95));
          }
          break;
        }
        case 'hit': {
          if (event.id === this.selfId) {
            this.hud.showHitmarker();
            this.audio.hitMarker();
          }
          if (event.target === this.selfId) {
            this.hud.flashDamage();
            this.audio.hurt();
          }
          const position = this.positionOf(event.target);
          if (position) this.effects.impact(position.x, position.y, position.z, true);
          break;
        }
        case 'kill': {
          const weapon = WEAPONS[WEAPON_BY_INDEX[event.weapon] ?? 'pistol'];
          this.hud.pushKill(
            this.nameOf(event.id),
            this.nameOf(event.target),
            weapon.label.toLowerCase(),
            event.id === this.selfId || event.target === this.selfId,
          );
          if (event.target === this.selfId) this.audio.death();
          break;
        }
        case 'respawn': {
          if (event.id === this.selfId) {
            this.visual.set(event.x, event.y, event.z);
            this.camera.reset(this.visual);
            this.accumulator = 0;
            this.nextShotAt = 0;
          }
          break;
        }
        case 'explode': {
          this.effects.explode(event.x, event.y, event.z);
          const distance = Math.hypot(event.x - this.visual.x, event.z - this.visual.z);
          if (distance < 110) {
            this.audio.explosion(Math.max(0.1, 1 - distance / 110));
          }
          break;
        }
        case 'notice': {
          if (event.id === this.selfId) {
            this.hud.showToast(event.text, event.tone ?? 'ok');
            if (event.text.includes("Pay 'n' Spray")) {
              this.audio.spray();
            } else if (event.text.includes('báo động')) {
              this.audio.alarm();
            } else if (event.text.includes('bị treo thưởng')) {
              this.audio.bountyAlert();
            } else if (event.text.includes('tiền thưởng')) {
              this.audio.bountyClaimed();
            } else if (event.text.includes('Đã treo $')) {
              this.audio.bountyPlaced();
            } else if (event.text.includes('túi tiền') || event.text.includes('túi rơi')) {
              this.audio.heistPickup();
            } else if (event.text.includes('điểm hẹn')) {
              this.audio.cash();
            } else if (event.text.includes('Đang cướp')) {
              this.audio.alarm();
            } else if ((event.tone ?? 'ok') === 'ok' && event.text.includes('chip')) {
              this.audio.chip();
            } else if ((event.tone ?? 'ok') === 'ok') {
              this.audio.cash();
            }
          }
          break;
        }
        case 'casino_result': {
          if (event.id !== this.selfId) break;
          const win = event.payout > 0;
          if (event.game === 'slots') {
            this.casino.showSlotsResult(event.reels ?? [0, 0, 0], event.payout, event.stake);
            // Match the jingle to the reveal instead of spoiling the result mid-spin.
            window.setTimeout(() => (win ? this.audio.slotWin() : this.audio.slotLose()), SLOT_SPIN_MS);
          } else {
            this.casino.showRedBlackResult(
              event.number ?? 0,
              event.color ?? 'red',
              event.payout,
              event.stake,
            );
            if (win) this.audio.slotWin();
            else this.audio.slotLose();
          }
          if (event.payout >= CASINO.jackpotBroadcastMin) {
            const poi = this.nearestPoi('casino', 20) ?? this.pois.find((p) => p.kind === 'casino');
            if (poi) this.effects.jackpot(poi.x, poi.z);
          }
          if (!this.casino.isOpen()) {
            this.hud.showToast(
              event.payout > 0
                ? `Casino: thắng +${event.payout.toLocaleString('vi-VN')} chip`
                : `Casino: thua ${event.stake.toLocaleString('vi-VN')} chip`,
              event.payout > 0 ? 'ok' : 'bad',
            );
          }
          break;
        }
        case 'event_msg': {
          this.hud.showToast(event.text, event.tone ?? 'ok');
          this.chat.addSystem(event.text);
          if ((event.tone ?? 'ok') === 'ok') {
            this.audio.eventFanfare();
          }
          break;
        }
        case 'enter':
        case 'exit':
          break;
        default:
          break;
      }
    }
  }

  private positionOf(id: number): THREE.Vector3 | null {
    if (id === this.selfId) {
      return new THREE.Vector3(this.visual.x, this.visual.y + 1.15, this.visual.z);
    }
    const target =
      id <= -10000
        ? this.civilianVisuals.get(-id - 10000)
        : id < 0
          ? this.policeVisuals.get(-id)
          : this.remotes.get(id);
    if (!target) return null;
    return new THREE.Vector3(
      target.humanoid.group.position.x,
      target.humanoid.group.position.y + 1.15,
      target.humanoid.group.position.z,
    );
  }

  private nameOf(id: number): string {
    if (id <= -10000) return 'Dân thường';
    if (id < 0) return 'Cảnh sát';
    if (id === this.selfId) return this.playerName;
    return this.roster.get(id)?.name ?? `#${id}`;
  }

  private nearestPoi(kind?: PoiPoint['kind'], extraRadius = 0): PoiPoint | null {
    return findNearestPoi(this.pois, this.visual.x, this.visual.z, kind, extraRadius);
  }

  private openSafehouseDialog(poiId: number, self: SelfSnapshot): void {
    if (!this.running || this.chat.isOpen() || this.shop.isOpen() || this.gang.isOpen()) return;
    const state = this.safehouseStates.find((entry) => entry.poi === poiId);
    if (!state) {
      this.net.sendInteract();
      return;
    }
    this.input.setEnabled(false);
    if (document.pointerLockElement) document.exitPointerLock();
    this.safehouse.show(state, self.money);
    this.hud.setLockHint(false);
  }

  private toggleGangPanel(): void {
    if (!this.running) return;
    if (this.gang.isOpen()) {
      this.gang.hide();
      return;
    }
    if (this.chat.isOpen() || this.shop.isOpen() || this.safehouse.isOpen()) return;
    if (this.progressionUi.isOpen() || this.worldMap?.isOpen()) return;
    this.input.setEnabled(false);
    if (document.pointerLockElement) document.exitPointerLock();
    this.gang.sync(this.gangState);
    this.gang.show();
    this.hud.setLockHint(false);
  }

  private toggleProgressionPanel(): void {
    if (!this.running) return;
    if (this.progressionUi.isOpen()) {
      this.progressionUi.hide();
      return;
    }
    if (this.chat.isOpen() || this.shop.isOpen() || this.safehouse.isOpen() || this.gang.isOpen()) {
      return;
    }
    if (this.worldMap?.isOpen()) return;
    this.input.setEnabled(false);
    if (document.pointerLockElement) document.exitPointerLock();
    if (this.progression) this.progressionUi.sync(this.progression);
    this.progressionUi.show();
    this.hud.setLockHint(false);
  }

  private toggleMap(): void {
    if (!this.running || !this.worldMap) return;
    if (this.worldMap.isOpen()) {
      this.worldMap.hide();
      return;
    }
    if (this.anyPanelOpen()) return;
    this.input.setEnabled(false);
    if (document.pointerLockElement) document.exitPointerLock();
    this.worldMap.show(this.visual.x, this.visual.z, this.camera.yaw);
    this.hud.setLockHint(false);
  }

  private openShop(self: SelfSnapshot): void {
    if (!this.running || this.shop.isOpen() || this.anyPanelOpen()) return;
    this.input.setEnabled(false);
    if (document.pointerLockElement) document.exitPointerLock();
    this.shop.show(self.money, self.hp, self.armor, self.weaponsMask);
    this.hud.setLockHint(false);
  }

  private openCasino(self: SelfSnapshot): void {
    if (!this.running || this.casino.isOpen() || this.anyPanelOpen()) return;
    this.input.setEnabled(false);
    if (document.pointerLockElement) document.exitPointerLock();
    this.casino.show(self.money, self.chips ?? 0);
    this.hud.setLockHint(false);
  }

  private openTune(self: SelfSnapshot): void {
    if (!this.running || this.tune.isOpen() || this.anyPanelOpen()) return;
    const car = this.selfVehicleRow();
    this.input.setEnabled(false);
    if (document.pointerLockElement) document.exitPointerLock();
    this.tune.show({
      money: self.money,
      engineLevel: car ? car[11] & VEHICLE_TUNING_FLAG.engineMask : 0,
      hasNitro: car ? (car[11] & VEHICLE_TUNING_FLAG.nitro) !== 0 : false,
      hasArmor: car ? (car[11] & VEHICLE_TUNING_FLAG.armor) !== 0 : false,
      neonColor: car?.[12] ?? 0,
    });
    this.hud.setLockHint(false);
  }

  private openChat(): void {
    if (!this.running || this.chat.isOpen() || this.anyPanelOpen()) return;
    this.input.setEnabled(false);
    if (document.pointerLockElement) document.exitPointerLock();
    this.chat.show();
    this.hud.setLockHint(false);
  }

  private refreshRemoteTags(): void {
    for (const [id, remote] of this.remotes) {
      const entry = this.roster.get(id);
      if (entry?.tag) remote.humanoid.setGangTag(entry.tag, entry.color ?? 0);
      else remote.humanoid.setGangTag('', 0);
    }
  }

  private clearRemotes(): void {
    for (const remote of this.remotes.values()) remote.humanoid.dispose();
    this.remotes.clear();
  }

  private clearPolice(): void {
    for (const cop of this.policeVisuals.values()) cop.humanoid.dispose();
    this.policeVisuals.clear();
  }

  private clearCivilians(): void {
    for (const civ of this.civilianVisuals.values()) civ.humanoid.dispose();
    this.civilianVisuals.clear();
  }

  private clearVehicles(): void {
    for (const entry of this.vehicleVisuals.values()) entry.visual.dispose();
    this.vehicleVisuals.clear();
  }

  dispose(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
    this.clearRemotes();
    this.clearPolice();
    this.clearCivilians();
    this.clearVehicles();
    this.avatar?.dispose();
    this.input.dispose();
    this.shop.dispose();
    this.casino.dispose();
    this.tune.dispose();
    this.taxi.dispose();
    this.gang.dispose();
    this.safehouse.dispose();
    this.progressionUi.dispose();
    this.worldMap?.dispose();
    this.effects.clear();
    this.net.disconnect();
    this.audio.dispose();
    this.sceneBundle.dispose();
    this.sceneBundle.renderer.dispose();
    this.cityRender?.dispose();
  }
}
