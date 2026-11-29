import { HEISTS } from '../../shared/config';
import type {
  BountySnapshot,
  FreemodeEventState,
  GangBadge,
  HeistSnapshot,
  MissionSnapshot,
} from '../../shared/protocol';

export interface HudState {
  hp: number;
  armor: number;
  money: number;
  chips: number;
  weaponLabel: string;
  ammoMode: 'gun' | 'grenade' | 'melee';
  mag: number;
  reserve: number;
  reloading: boolean;
  dead: boolean;
  respawnIn: number;
  ping: number;
  players: number;
  kills: number;
  deaths: number;
  fps: number;
  inVehicle: boolean;
  seat: number;
  driveBy: boolean;
  vehicleHp: number;
  /** Nitro gauge of the driven car, `0..100`; hidden when no kit is installed. */
  nitro: number;
  hasNitro: boolean;
  nitroActive: boolean;
  wanted: number;
  evading: boolean;
  mission?: MissionSnapshot;
  missionDist?: number;
  heist?: HeistSnapshot | null;
  heistDist?: number;
  event?: FreemodeEventState | null;
  eventDist?: number;
  /** Bounties active in the city; `mine` marks the contract placed by this player. */
  bounties?: BountySnapshot[];
  /** Bounty placed on the local player, if any. */
  huntedBy?: BountySnapshot | null;
  interactPrompt?: string | null;
  /** Metres above the road of the flown airframe or the jumper. */
  altitude?: number;
  /** True while the canopy is open. */
  parachuting?: boolean;
  /** True while the player is free-falling on foot. */
  falling?: boolean;
  /** True when a space press would open the canopy right now. */
  canDeployChute?: boolean;
  clock: string;
  weatherLabel: string;
  weatherIcon: string;
  gang?: GangBadge | null;
  /** Level and RP bar shown next to the player name. */
  level: number;
  rp: number;
  rpInto: number;
  rpSpan: number;
}

export interface ScoreRow {
  name: string;
  kills: number;
  deaths: number;
  self: boolean;
  level?: number;
  tag?: string;
  color?: number;
}

/** `mm:ss` countdown used by the bounty HUD. */
function formatBountyTime(seconds: number): string {
  const total = Math.max(0, Math.ceil(seconds));
  const minutes = Math.floor(total / 60);
  return `${minutes}:${String(total % 60).padStart(2, '0')}`;
}

const TEMPLATE = /* html */ `
  <div class="hud">
    <div class="hud-top-left">
      <div class="hud-chip" data-el="status"><span class="dot"></span><span data-el="status-text">Đang kết nối</span></div>
      <div class="hud-chip hud-chip-dim">
        <span data-el="players">1</span> người chơi
        <span class="hud-sep">·</span><span data-el="ping">--</span> ms
        <span class="hud-sep">·</span><span data-el="fps">60</span> fps
      </div>
      <div class="hud-chip hud-chip-dim">
        <span class="hud-weather" data-el="weather-icon">☀</span>
        <span data-el="clock">--:--</span>
        <span class="hud-sep">·</span><span data-el="weather">Trời quang</span>
      </div>
    </div>
    <div class="hud-cash">
      <div class="hud-chips" data-el="chips">0 chip</div>
      <div class="hud-money" data-el="money">$0</div>
    </div>
    <div class="hud-wanted" data-el="wanted">
      <span>★</span><span>★</span><span>★</span><span>★</span><span>★</span>
    </div>
    <div class="hud-killfeed" data-el="killfeed"></div>
    <div class="hud-mission" data-el="mission">
      <div class="hud-mission-title" data-el="mission-title">Phi vụ</div>
      <div class="hud-mission-meta" data-el="mission-meta">0s</div>
    </div>
    <div class="hud-heist" data-el="heist">
      <div class="hud-heist-head">
        <span class="hud-heist-title" data-el="heist-title">ĐẠI PHI VỤ</span>
        <span class="hud-heist-timer" data-el="heist-timer">0s</span>
      </div>
      <div class="hud-heist-stage" data-el="heist-stage">Khoan két</div>
      <div class="hud-heist-bar"><div class="hud-heist-fill" data-el="heist-progress"></div></div>
      <div class="hud-heist-bar hud-heist-heat"><div class="hud-heist-heat-fill" data-el="heist-heat"></div></div>
      <div class="hud-heist-meta" data-el="heist-meta"></div>
    </div>
    <div class="hud-event" data-el="event-banner">
      <div class="hud-event-head">
        <span class="hud-event-title" data-el="event-title">Sự kiện</span>
        <span class="hud-event-timer" data-el="event-timer">0s</span>
      </div>
      <div class="hud-event-meta" data-el="event-meta"></div>
    </div>
    <div class="hud-bounty" data-el="bounty">
      <div class="hud-bounty-head">
        <span class="hud-bounty-title" data-el="bounty-title">SĂN LÙNG</span>
        <span class="hud-bounty-timer" data-el="bounty-timer">0s</span>
      </div>
      <div class="hud-bounty-meta" data-el="bounty-meta"></div>
    </div>
    <div class="hud-toast" data-el="toast"></div>
    <div class="hud-unlock" data-el="unlock">
      <div class="hud-unlock-kicker" data-el="unlock-kicker">THÀNH TỰU</div>
      <div class="hud-unlock-title" data-el="unlock-title"></div>
      <div class="hud-unlock-meta" data-el="unlock-meta"></div>
    </div>
    <div class="hud-radio" data-el="radio">
      <div class="hud-radio-icon">♫</div>
      <div class="hud-radio-info">
        <div class="hud-radio-label">Radio</div>
        <div class="hud-radio-name" data-el="radio-name">Tắt Radio</div>
      </div>
      <div class="hud-radio-key">N</div>
    </div>
    <div class="hud-interact" data-el="interact"></div>
    <div class="hud-altitude" data-el="altitude">
      <div class="hud-altitude-label">ALT</div>
      <div class="hud-altitude-value" data-el="altitude-value">0m</div>
      <div class="hud-altitude-hint" data-el="altitude-hint">[Space] Bung dù</div>
    </div>
    <div class="hud-crosshair" data-el="crosshair"><i></i><i></i><i></i><i></i></div>
    <div class="hud-bottom-left">
      <div class="hud-name">
        <span class="hud-level" data-el="level" title="Cấp danh vọng">1</span>
        <span class="hud-gang" data-el="gangtag"></span><span data-el="playername">Tài xế</span>
      </div>
      <div class="hud-rp"><div class="hud-rp-fill" data-el="rp-fill"></div></div>
      <div class="hud-armor"><div class="hud-armor-fill" data-el="armorfill"></div><span data-el="armor">0</span></div>
      <div class="hud-health"><div class="hud-health-fill" data-el="healthfill"></div><span data-el="health">100</span></div>
      <div class="hud-stats">Hạ gục <b data-el="kills">0</b> · Chết <b data-el="deaths">0</b> · <b data-el="rp">0</b> RP</div>
    </div>
    <div class="hud-bottom-right">
      <div class="hud-seat" data-el="seat">Tài xế</div>
      <div class="hud-vehicle-hp" data-el="vehicle-hp-box">
        <div class="hud-vehicle-label">Độ bền xe <span data-el="vehicle-hp-text">100%</span></div>
        <div class="hud-vehicle-bar"><div class="hud-vehicle-fill" data-el="vehicle-hp-fill"></div></div>
      </div>
      <div class="hud-nitro" data-el="nitro-box">
        <div class="hud-vehicle-label">Nitro <span data-el="nitro-text">0%</span></div>
        <div class="hud-vehicle-bar"><div class="hud-nitro-fill" data-el="nitro-fill"></div></div>
      </div>
      <div class="hud-weapon" data-el="weapon">Súng lục</div>
      <div class="hud-ammo"><span data-el="mag">12</span><span class="sep" data-el="ammo-sep">/</span><span data-el="reserve">48</span></div>
      <div class="hud-reload" data-el="reload">Đang nạp…</div>
    </div>
    <canvas class="hud-minimap" data-el="minimap" width="190" height="190"></canvas>
    <div class="hud-help">WASD di chuyển · Shift chạy/Nitro · Space nhảy/phanh tay · F lên/xuống xe (nhảy khỏi trực thăng) · L đèn pha · E tương tác · Chuột trái bắn · G ném lựu đạn · R nạp đạn · 1–6 đổi súng · N đổi đài · M bản đồ · B băng đảng · P danh vọng · Enter chat · Tab bảng điểm</div>
    <div class="hud-lock" data-el="lock"><div class="hud-lock-card"><b>Chạm để chơi tiếp</b><span>Con trỏ chuột đang được thả tự do</span></div></div>
    <div class="hud-death" data-el="death"><div class="hud-death-card"><b>Bạn đã gục ngã</b><span data-el="death-countdown">Hồi sinh sau 4 giây</span></div></div>
    <div class="hud-scoreboard" data-el="scoreboard">
      <div class="hud-scoreboard-card">
        <div class="hud-scoreboard-title">Bảng điểm thành phố</div>
        <table>
          <thead><tr><th>Tên</th><th>Cấp</th><th>Hạ gục</th><th>Chết</th></tr></thead>
          <tbody data-el="scorebody"></tbody>
        </table>
        <div class="hud-scoreboard-hint">Giữ Tab để xem</div>
      </div>
    </div>
    <div class="hud-damage" data-el="damage"></div>
    <div class="hud-hitmarker" data-el="hitmarker">✕</div>
  </div>
`;

function el(root: ParentNode, name: string): HTMLElement {
  const node = root.querySelector(`[data-el="${name}"]`);
  if (!(node instanceof HTMLElement)) throw new Error(`Thiếu phần tử HUD: ${name}`);
  return node;
}

export class Hud {
  readonly root: HTMLElement;
  readonly minimapCanvas: HTMLCanvasElement;
  private readonly statusText: HTMLElement;
  private readonly statusChip: HTMLElement;
  private readonly playersEl: HTMLElement;
  private readonly pingEl: HTMLElement;
  private readonly fpsEl: HTMLElement;
  private readonly clockEl: HTMLElement;
  private readonly weatherIconEl: HTMLElement;
  private readonly weatherEl: HTMLElement;
  private readonly moneyEl: HTMLElement;
  private readonly chipsEl: HTMLElement;
  private readonly wantedEl: HTMLElement;
  private readonly wantedStars: HTMLElement[];
  private readonly killfeed: HTMLElement;
  private readonly nameEl: HTMLElement;
  private readonly gangTagEl: HTMLElement;
  private readonly levelEl: HTMLElement;
  private readonly rpFill: HTMLElement;
  private readonly rpValueEl: HTMLElement;
  private readonly armorBox: HTMLElement;
  private readonly armorFill: HTMLElement;
  private readonly armorEl: HTMLElement;
  private readonly healthFill: HTMLElement;
  private readonly healthEl: HTMLElement;
  private readonly missionBox: HTMLElement;
  private readonly missionTitle: HTMLElement;
  private readonly missionMeta: HTMLElement;
  private readonly heistBox: HTMLElement;
  private readonly heistTitle: HTMLElement;
  private readonly heistTimer: HTMLElement;
  private readonly heistStage: HTMLElement;
  private readonly heistProgress: HTMLElement;
  private readonly heistHeat: HTMLElement;
  private readonly heistMeta: HTMLElement;
  private readonly eventBox: HTMLElement;
  private readonly eventTitle: HTMLElement;
  private readonly eventTimer: HTMLElement;
  private readonly eventMeta: HTMLElement;
  private readonly bountyBox: HTMLElement;
  private readonly bountyTitle: HTMLElement;
  private readonly bountyTimer: HTMLElement;
  private readonly bountyMeta: HTMLElement;
  private readonly interactEl: HTMLElement;
  private readonly altitudeEl: HTMLElement;
  private readonly altitudeValue: HTMLElement;
  private readonly altitudeHint: HTMLElement;
  private readonly toastEl: HTMLElement;
  private toastTimer = 0;
  private readonly unlockEl: HTMLElement;
  private readonly unlockKicker: HTMLElement;
  private readonly unlockTitle: HTMLElement;
  private readonly unlockMeta: HTMLElement;
  private unlockTimer = 0;
  private readonly radioEl: HTMLElement;
  private readonly radioName: HTMLElement;
  private radioTimer = 0;
  private readonly seatEl: HTMLElement;
  private readonly killsEl: HTMLElement;
  private readonly deathsEl: HTMLElement;
  private readonly weaponEl: HTMLElement;
  private readonly magEl: HTMLElement;
  private readonly ammoSep: HTMLElement;
  private readonly reserveEl: HTMLElement;
  private readonly reloadEl: HTMLElement;
  private readonly lockEl: HTMLElement;
  private readonly deathEl: HTMLElement;
  private readonly deathCountdown: HTMLElement;
  private readonly scoreboard: HTMLElement;
  private readonly scoreBody: HTMLElement;
  private readonly damageEl: HTMLElement;
  private readonly hitmarkerEl: HTMLElement;
  private readonly vehicleHpFill: HTMLElement;
  private readonly vehicleHpText: HTMLElement;
  private readonly nitroBox: HTMLElement;
  private readonly nitroFill: HTMLElement;
  private readonly nitroText: HTMLElement;
  private hitmarkerTimer = 0;

  constructor(container: HTMLElement) {
    const wrapper = document.createElement('div');
    wrapper.innerHTML = TEMPLATE;
    const hud = wrapper.firstElementChild;
    if (!(hud instanceof HTMLElement)) throw new Error('Không tạo được HUD');
    this.root = hud;
    container.appendChild(hud);

    this.statusText = el(hud, 'status-text');
    this.statusChip = el(hud, 'status');
    this.playersEl = el(hud, 'players');
    this.pingEl = el(hud, 'ping');
    this.fpsEl = el(hud, 'fps');
    this.clockEl = el(hud, 'clock');
    this.weatherIconEl = el(hud, 'weather-icon');
    this.weatherEl = el(hud, 'weather');
    this.moneyEl = el(hud, 'money');
    this.chipsEl = el(hud, 'chips');
    this.wantedEl = el(hud, 'wanted');
    this.wantedStars = Array.from(this.wantedEl.querySelectorAll('span'));
    this.killfeed = el(hud, 'killfeed');
    this.nameEl = el(hud, 'playername');
    this.gangTagEl = el(hud, 'gangtag');
    this.levelEl = el(hud, 'level');
    this.rpFill = el(hud, 'rp-fill');
    this.rpValueEl = el(hud, 'rp');
    const armorBox = hud.querySelector('.hud-armor');
    if (!(armorBox instanceof HTMLElement)) throw new Error('Thiếu hud-armor');
    this.armorBox = armorBox;
    this.armorFill = el(hud, 'armorfill');
    this.armorEl = el(hud, 'armor');
    this.healthFill = el(hud, 'healthfill');
    this.healthEl = el(hud, 'health');
    this.missionBox = el(hud, 'mission');
    this.missionTitle = el(hud, 'mission-title');
    this.missionMeta = el(hud, 'mission-meta');
    this.heistBox = el(hud, 'heist');
    this.heistTitle = el(hud, 'heist-title');
    this.heistTimer = el(hud, 'heist-timer');
    this.heistStage = el(hud, 'heist-stage');
    this.heistProgress = el(hud, 'heist-progress');
    this.heistHeat = el(hud, 'heist-heat');
    this.heistMeta = el(hud, 'heist-meta');
    this.eventBox = el(hud, 'event-banner');
    this.eventTitle = el(hud, 'event-title');
    this.eventTimer = el(hud, 'event-timer');
    this.eventMeta = el(hud, 'event-meta');
    this.bountyBox = el(hud, 'bounty');
    this.bountyTitle = el(hud, 'bounty-title');
    this.bountyTimer = el(hud, 'bounty-timer');
    this.bountyMeta = el(hud, 'bounty-meta');
    this.interactEl = el(hud, 'interact');
    this.altitudeEl = el(hud, 'altitude');
    this.altitudeValue = el(hud, 'altitude-value');
    this.altitudeHint = el(hud, 'altitude-hint');
    this.toastEl = el(hud, 'toast');
    this.unlockEl = el(hud, 'unlock');
    this.unlockKicker = el(hud, 'unlock-kicker');
    this.unlockTitle = el(hud, 'unlock-title');
    this.unlockMeta = el(hud, 'unlock-meta');
    this.radioEl = el(hud, 'radio');
    this.radioName = el(hud, 'radio-name');
    this.seatEl = el(hud, 'seat');
    this.killsEl = el(hud, 'kills');
    this.deathsEl = el(hud, 'deaths');
    this.weaponEl = el(hud, 'weapon');
    this.magEl = el(hud, 'mag');
    this.ammoSep = el(hud, 'ammo-sep');
    this.reserveEl = el(hud, 'reserve');
    this.reloadEl = el(hud, 'reload');
    this.lockEl = el(hud, 'lock');
    this.deathEl = el(hud, 'death');
    this.deathCountdown = el(hud, 'death-countdown');
    this.scoreboard = el(hud, 'scoreboard');
    this.scoreBody = el(hud, 'scorebody');
    this.damageEl = el(hud, 'damage');
    this.hitmarkerEl = el(hud, 'hitmarker');
    this.vehicleHpFill = el(hud, 'vehicle-hp-fill');
    this.vehicleHpText = el(hud, 'vehicle-hp-text');
    this.nitroBox = el(hud, 'nitro-box');
    this.nitroFill = el(hud, 'nitro-fill');
    this.nitroText = el(hud, 'nitro-text');
    const minimap = hud.querySelector('[data-el="minimap"]');
    if (!(minimap instanceof HTMLCanvasElement)) throw new Error('Thiếu minimap');
    this.minimapCanvas = minimap;
  }

  setPlayerName(name: string): void {
    this.nameEl.textContent = name;
  }

  update(state: HudState): void {
    const armor = Math.max(0, Math.min(100, Math.round(state.armor)));
    this.armorBox.classList.toggle('empty', armor === 0);
    this.armorFill.style.width = `${armor}%`;
    this.armorEl.textContent = String(armor);

    const hp = Math.max(0, Math.round(state.hp));
    this.healthFill.style.width = `${hp}%`;
    this.healthFill.dataset.level = hp > 60 ? 'high' : hp > 30 ? 'mid' : 'low';
    this.healthEl.textContent = String(hp);
    this.moneyEl.textContent = `$${state.money.toLocaleString('vi-VN')}`;
    this.chipsEl.textContent = `${state.chips.toLocaleString('vi-VN')} chip`;
    const level = Math.max(1, Math.round(state.level));
    if (this.levelEl.textContent !== String(level)) this.levelEl.textContent = String(level);
    this.rpValueEl.textContent = state.rp.toLocaleString('vi-VN');
    const rpPct =
      state.rpSpan > 0 ? Math.max(0, Math.min(100, (state.rpInto / state.rpSpan) * 100)) : 100;
    this.rpFill.style.width = `${rpPct}%`;
    this.weaponEl.textContent = state.weaponLabel;
    if (state.ammoMode === 'melee') {
      this.magEl.textContent = '∞';
      this.ammoSep.style.display = 'none';
      this.reserveEl.style.display = 'none';
    } else if (state.ammoMode === 'grenade') {
      this.magEl.textContent = String(state.mag);
      this.ammoSep.style.display = 'none';
      this.reserveEl.style.display = '';
      this.reserveEl.textContent = 'quả';
    } else {
      this.magEl.textContent = String(state.mag);
      this.ammoSep.style.display = '';
      this.reserveEl.style.display = '';
      this.reserveEl.textContent = String(state.reserve);
    }
    this.reloadEl.style.opacity = state.reloading ? '1' : '0';
    this.killsEl.textContent = String(state.kills);
    this.deathsEl.textContent = String(state.deaths);
    this.playersEl.textContent = String(state.players);
    this.pingEl.textContent = state.ping > 0 ? String(Math.round(state.ping)) : '--';
    this.fpsEl.textContent = String(Math.round(state.fps));
    if (this.clockEl.textContent !== state.clock) this.clockEl.textContent = state.clock;
    if (this.weatherEl.textContent !== state.weatherLabel) {
      this.weatherEl.textContent = state.weatherLabel;
      this.weatherIconEl.textContent = state.weatherIcon;
    }
    this.deathEl.classList.toggle('visible', state.dead);
    if (state.dead) {
      this.deathCountdown.textContent = `Hồi sinh sau ${Math.max(0, state.respawnIn).toFixed(1)} giây`;
    }
    this.root.classList.toggle('in-vehicle', state.inVehicle);
    this.root.classList.toggle('drive-by', state.driveBy);
    this.seatEl.classList.toggle('visible', state.inVehicle);
    if (state.inVehicle) {
      this.seatEl.textContent = state.seat > 0 ? 'Ghế phụ' : 'Tài xế';
      this.seatEl.dataset.seat = String(state.seat);
    }

    // Altitude readout: only while flying or falling, so the road HUD stays clean.
    const altitude = Math.max(0, state.altitude ?? 0);
    const showAltitude =
      !state.dead &&
      (state.parachuting === true ||
        (state.inVehicle === true && altitude > 0.5) ||
        (state.falling === true && altitude > 1.2));
    this.altitudeEl.classList.toggle('visible', showAltitude);
    this.altitudeEl.classList.toggle('parachuting', state.parachuting === true);
    if (showAltitude) {
      this.altitudeValue.textContent = `${Math.round(altitude)}m`;
      const hint = state.parachuting
        ? 'Đang lượn · WASD để điều hướng'
        : state.canDeployChute
          ? '[Space] Bung dù'
          : '';
      this.altitudeHint.textContent = hint;
      this.altitudeHint.classList.toggle('visible', hint.length > 0);
    }
    if (state.inVehicle) {
      const vhp = Math.max(0, Math.min(100, Math.round(state.vehicleHp)));
      this.vehicleHpFill.style.width = `${vhp}%`;
      this.vehicleHpFill.dataset.level = vhp > 50 ? 'high' : vhp > 20 ? 'mid' : 'low';
      this.vehicleHpText.textContent = `${vhp}%`;
    }
    this.nitroBox.classList.toggle('visible', state.inVehicle && state.hasNitro);
    this.nitroBox.classList.toggle('active', state.nitroActive);
    if (state.hasNitro) {
      const nitro = Math.max(0, Math.min(100, Math.round(state.nitro)));
      this.nitroFill.style.width = `${nitro}%`;
      this.nitroText.textContent = `${nitro}%`;
    }
    this.wantedEl.classList.toggle('visible', state.wanted > 0);
    this.wantedEl.classList.toggle('evading', state.wanted > 0 && state.evading);
    for (let i = 0; i < this.wantedStars.length; i++) {
      this.wantedStars[i].classList.toggle('active', i < state.wanted);
    }

    if (state.gang) {
      this.gangTagEl.textContent = `[${state.gang.tag}]`;
      this.gangTagEl.style.color = `#${(state.gang.color & 0xffffff).toString(16).padStart(6, '0')}`;
      this.gangTagEl.classList.add('visible');
    } else {
      this.gangTagEl.classList.remove('visible');
    }

    if (state.mission) {
      this.missionBox.classList.add('visible');
      this.missionTitle.textContent =
        state.mission.kind === 'robbery' ? 'CƯỚP TIỆM — Giữ vị trí' : 'GIAO HÀNG LẬU';
      const distText =
        state.mission.kind === 'delivery' && state.missionDist !== undefined
          ? ` · ${Math.round(state.missionDist)} m`
          : '';
      this.missionMeta.textContent = `Còn ${Math.ceil(state.mission.timeLeft)}s${distText}`;
    } else {
      this.missionBox.classList.remove('visible');
    }

    if (state.heist) {
      const heist = state.heist;
      const stageLabel =
        heist.stage === 'drill' ? 'KHOAN KÉT' : heist.stage === 'loot' ? 'HỐT TIỀN' : 'TẨU THOÁT';
      this.heistBox.classList.add('visible');
      this.heistBox.dataset.stage = heist.stage;
      this.heistBox.classList.toggle('overheated', heist.overheat > 0);
      this.heistTitle.textContent = `ĐẠI PHI VỤ · ${stageLabel}`;
      const alarmText = heist.alarm ? ' · BÁO ĐỘNG' : '';
      this.heistStage.textContent =
        heist.overheat > 0
          ? `Máy khoan quá nhiệt! Chờ ${heist.overheat.toFixed(1)}s`
          : heist.stage === 'drill'
            ? `Tiến độ khoan${alarmText}`
            : heist.stage === 'loot'
              ? `Nhặt túi tiền${alarmText}`
              : `Giao tiền tại điểm hẹn${alarmText}`;
      this.heistTimer.textContent =
        heist.stage === 'drill'
          ? `${Math.round(heist.progress * 100)}%`
          : `Còn ${Math.ceil(heist.timeLeft)}s`;
      const progressPct = heist.stage === 'drill' ? heist.progress * 100 : 100;
      this.heistProgress.style.width = `${Math.max(0, Math.min(100, progressPct))}%`;
      const heat = Math.max(0, Math.min(1, heist.heat));
      this.heistHeat.style.width = `${heat * 100}%`;
      this.heistHeat.classList.toggle('hot', heat >= 0.6);
      const distText =
        state.heistDist !== undefined ? ` · ${Math.round(state.heistDist)} m` : '';
      this.heistMeta.textContent = `Túi ${heist.bags}/${HEISTS.maxBagsPerPlayer} · $${Math.round(
        heist.bagValue,
      ).toLocaleString('vi-VN')} · ${heist.participants} người${distText}`;
    } else {
      this.heistBox.classList.remove('visible');
    }

    if (state.event) {
      const ev = state.event;
      this.eventBox.classList.add('visible');
      this.eventBox.dataset.kind = ev.kind;
      const name =
        ev.kind === 'armored_truck'
          ? 'XE BỌC THÉP CHỞ TIỀN'
          : ev.kind === 'race'
            ? 'ĐUA CHECKPOINT'
            : 'CHIẾM VÙNG LÃNH THỔ';
      const phaseLabel = ev.phase === 'announce' ? 'Sắp bắt đầu' : 'Đang diễn ra';
      this.eventTitle.textContent = `${name} · ${phaseLabel}`;
      this.eventTimer.textContent = `${Math.ceil(ev.timeLeft)}s`;

      const parts: string[] = [];
      if (state.eventDist !== undefined) parts.push(`Cách ${Math.round(state.eventDist)} m`);
      if (ev.kind === 'race' && ev.totalCheckpoints) {
        parts.push(`Chốt ${ev.checkpoint ?? 0}/${ev.totalCheckpoints}`);
      } else if (ev.kind === 'turf') {
        parts.push(`Điểm của bạn: ${ev.myScore ?? 0}`);
      } else if (ev.kind === 'armored_truck' && ev.phase === 'active') {
        parts.push(`Sát thương: ${ev.myScore ?? 0}`);
      }
      if (ev.top.length > 0) {
        const leaders = ev.top.map(([, n, s], i) => `#${i + 1} ${n} (${s})`).join(' · ');
        parts.push(leaders);
      }
      this.eventMeta.textContent = parts.join('  |  ');
    } else {
      this.eventBox.classList.remove('visible');
    }

    const hunted = state.huntedBy ?? null;
    const placed = state.bounties?.find((entry) => entry.mine === true) ?? null;
    const showBounty = !!hunted || !!placed;
    this.bountyBox.classList.toggle('visible', showBounty);
    if (showBounty) {
      const info = hunted ?? placed!;
      this.bountyBox.dataset.mode = hunted ? 'hunted' : 'placed';
      this.bountyTitle.textContent = hunted ? 'BẠN BỊ TREO THƯỞNG' : 'HỢP ĐỒNG SĂN LÙNG';
      this.bountyTimer.textContent = `${formatBountyTime(info.timeLeft)}`;
      if (hunted) {
        this.bountyMeta.textContent = `$${info.amount.toLocaleString('vi-VN')} cho đầu bạn — cẩn thận thợ săn!`;
      } else {
        this.bountyMeta.textContent = `$${info.amount.toLocaleString('vi-VN')} cho ${info.targetName}`;
      }
    }

    if (state.interactPrompt && !state.dead) {
      this.interactEl.textContent = state.interactPrompt;
      this.interactEl.classList.add('visible');
    } else {
      this.interactEl.classList.remove('visible');
    }
  }

  showToast(text: string, tone: 'ok' | 'warn' | 'bad' = 'ok'): void {
    this.toastEl.textContent = text;
    this.toastEl.dataset.tone = tone;
    this.toastEl.classList.add('visible');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.remove('visible');
    }, 3400);
  }

  /** Large centre banner for a level-up or a newly unlocked achievement. */
  showUnlock(kicker: string, title: string, meta: string): void {
    this.unlockKicker.textContent = kicker;
    this.unlockTitle.textContent = title;
    this.unlockMeta.textContent = meta;
    this.unlockEl.classList.remove('visible');
    void this.unlockEl.offsetWidth;
    this.unlockEl.classList.add('visible');
    window.clearTimeout(this.unlockTimer);
    this.unlockTimer = window.setTimeout(() => {
      this.unlockEl.classList.remove('visible');
    }, 4200);
  }

  showRadio(name: string, channel: number): void {    this.radioName.textContent = name;
    this.radioEl.dataset.channel = String(channel);
    this.radioEl.classList.add('visible');
    window.clearTimeout(this.radioTimer);
    this.radioTimer = window.setTimeout(() => {
      this.radioEl.classList.remove('visible');
    }, 2500);
  }

  setStatus(text: string, kind: 'ok' | 'warn' | 'bad'): void {
    this.statusText.textContent = text;
    this.statusChip.dataset.kind = kind;
  }

  setLockHint(visible: boolean): void {
    this.lockEl.classList.toggle('visible', visible);
  }

  setScoreboard(rows: ScoreRow[], visible: boolean): void {
    this.scoreboard.classList.toggle('visible', visible);
    if (!visible) return;
    this.scoreBody.replaceChildren();
    for (const row of rows) {
      const tr = document.createElement('tr');
      if (row.self) tr.classList.add('self');
      const name = document.createElement('td');
      if (row.tag) {
        const tag = document.createElement('span');
        tag.className = 'score-tag';
        tag.textContent = `[${row.tag}] `;
        tag.style.color = `#${((row.color ?? 0xffffff) & 0xffffff).toString(16).padStart(6, '0')}`;
        name.appendChild(tag);
      }
      name.appendChild(document.createTextNode(row.name));
      const level = document.createElement('td');
      level.className = 'score-level';
      level.textContent = String(row.level ?? 1);
      const kills = document.createElement('td');
      kills.textContent = String(row.kills);
      const deaths = document.createElement('td');
      deaths.textContent = String(row.deaths);
      tr.append(name, level, kills, deaths);
      this.scoreBody.appendChild(tr);
    }
  }

  pushKill(killer: string, victim: string, weapon: string, selfInvolved: boolean): void {
    const item = document.createElement('div');
    item.className = 'killfeed-item';
    if (selfInvolved) item.classList.add('self');
    const killerEl = document.createElement('span');
    killerEl.className = 'killer';
    killerEl.textContent = killer;
    const weaponEl = document.createElement('span');
    weaponEl.className = 'weapon';
    weaponEl.textContent = weapon;
    const victimEl = document.createElement('span');
    victimEl.className = 'victim';
    victimEl.textContent = victim;
    item.append(killerEl, weaponEl, victimEl);
    this.killfeed.prepend(item);
    while (this.killfeed.childElementCount > 5) this.killfeed.lastElementChild?.remove();
    window.setTimeout(() => item.classList.add('fade'), 5000);
    window.setTimeout(() => item.remove(), 6000);
  }

  showHitmarker(): void {
    this.hitmarkerEl.classList.add('visible');
    window.clearTimeout(this.hitmarkerTimer);
    this.hitmarkerTimer = window.setTimeout(
      () => this.hitmarkerEl.classList.remove('visible'),
      90,
    );
  }

  flashDamage(): void {
    this.damageEl.classList.remove('visible');
    void this.damageEl.offsetWidth;
    this.damageEl.classList.add('visible');
  }
}
