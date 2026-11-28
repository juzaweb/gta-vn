import type { SafehouseState } from '../../shared/protocol';

export interface SafehouseDialogCallbacks {
  onBuy(poi: number): void;
  onRest(poi: number): void;
  onToggleSpawn(poi: number): void;
  onClose(): void;
}

const VEHICLE_LABELS = ['Sedan', 'Sport', 'Xe tải', 'Xe cảnh sát'];

export class SafehouseDialogUI {
  readonly root: HTMLElement;
  private open = false;
  private state: SafehouseState | null = null;
  private readonly titleEl: HTMLElement;
  private readonly ownerEl: HTMLElement;
  private readonly metaEl: HTMLElement;
  private readonly buyButton: HTMLButtonElement;
  private readonly restButton: HTMLButtonElement;
  private readonly spawnButton: HTMLButtonElement;
  private readonly moneyEl: HTMLElement;
  private money = 0;

  constructor(
    container: HTMLElement,
    private readonly callbacks: SafehouseDialogCallbacks,
  ) {
    const root = document.createElement('div');
    root.className = 'safehouse-overlay';
    root.innerHTML = /* html */ `
      <div class="safehouse-card">
        <div class="safehouse-header">
          <div>
            <div class="safehouse-title" data-el="safehouse-title">NHÀ AN TOÀN</div>
            <div class="safehouse-sub" data-el="safehouse-owner">Chưa có chủ sở hữu</div>
          </div>
          <div class="safehouse-money" data-el="safehouse-money">$0</div>
        </div>
        <div class="safehouse-meta" data-el="safehouse-meta"></div>
        <div class="safehouse-actions">
          <button class="safehouse-button primary" type="button" data-el="safehouse-buy">Mua nhà</button>
          <button class="safehouse-button" type="button" data-el="safehouse-rest">Nghỉ ngơi (hồi đầy HP)</button>
          <button class="safehouse-button" type="button" data-el="safehouse-spawn">Đặt điểm hồi sinh</button>
        </div>
        <div class="safehouse-hint">Esc / E để đóng · Nghỉ ngơi chỉ giảm sao truy nã khi đang ẩn náu</div>
      </div>
    `;
    container.appendChild(root);
    this.root = root;

    this.titleEl = this.require('safehouse-title');
    this.ownerEl = this.require('safehouse-owner');
    this.metaEl = this.require('safehouse-meta');
    this.moneyEl = this.require('safehouse-money');
    this.buyButton = this.requireButton('safehouse-buy');
    this.restButton = this.requireButton('safehouse-rest');
    this.spawnButton = this.requireButton('safehouse-spawn');

    this.buyButton.addEventListener('click', () => {
      if (!this.state) return;
      this.callbacks.onBuy(this.state.poi);
    });
    this.restButton.addEventListener('click', () => {
      if (!this.state) return;
      this.callbacks.onRest(this.state.poi);
      this.hide();
    });
    this.spawnButton.addEventListener('click', () => {
      if (!this.state) return;
      this.callbacks.onToggleSpawn(this.state.poi);
    });

    window.addEventListener('keydown', this.onKeyDown);
  }

  private require(name: string): HTMLElement {
    const node = this.root.querySelector(`[data-el="${name}"]`);
    if (!(node instanceof HTMLElement)) throw new Error(`Không tạo được SafehouseDialogUI: ${name}`);
    return node;
  }

  private requireButton(name: string): HTMLButtonElement {
    const node = this.root.querySelector(`[data-el="${name}"]`);
    if (!(node instanceof HTMLButtonElement)) {
      throw new Error(`Không tạo được SafehouseDialogUI: ${name}`);
    }
    return node;
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    if (!this.open) return;
    if (event.code === 'Escape' || event.code === 'KeyE') {
      event.preventDefault();
      this.hide();
      return;
    }
    if (event.code === 'Digit1' && this.state && !this.buyButton.disabled) {
      event.preventDefault();
      this.callbacks.onBuy(this.state.poi);
    } else if (event.code === 'Digit2' && this.state && !this.restButton.disabled) {
      event.preventDefault();
      this.callbacks.onRest(this.state.poi);
      this.hide();
    }
  };

  isOpen(): boolean {
    return this.open;
  }

  get poiId(): number | null {
    return this.state ? this.state.poi : null;
  }

  show(state: SafehouseState, money: number): void {
    this.state = state;
    this.money = money;
    this.open = true;
    this.root.classList.add('visible');
    this.sync(state, money);
  }

  sync(state: SafehouseState, money: number): void {
    this.state = state;
    this.money = money;
    if (!this.open) return;

    this.titleEl.textContent = state.name;
    this.moneyEl.textContent = `$${money.toLocaleString('vi-VN')}`;
    this.ownerEl.textContent = state.owned
      ? 'Bạn sở hữu nhà này'
      : state.shared
        ? `Chia sẻ bởi ${state.owner ?? 'đồng đội'}`
        : state.owner
          ? `Chủ sở hữu: ${state.owner}`
          : `Đang rao bán — $${state.price}`;

    const parts: string[] = [];
    if (state.savedVehicle >= 0) {
      parts.push(`Xe trong gara: ${VEHICLE_LABELS[state.savedVehicle] ?? 'Xe cá nhân'}`);
    } else {
      parts.push('Gara trống');
    }
    if (state.spawn) parts.push('Điểm hồi sinh đang chọn');
    if (state.cooldown > 0) parts.push(`Hạ sao truy nã: chờ ${state.cooldown}s`);
    this.metaEl.textContent = parts.join('  ·  ');

    const canBuy = !state.owner && !state.owned;
    this.buyButton.classList.toggle('hidden', !canBuy);
    this.buyButton.textContent = `Mua nhà ($${state.price})`;
    this.buyButton.disabled = !canBuy || money < state.price;

    const usable = state.owned || state.shared;
    this.restButton.disabled = !usable;
    this.spawnButton.disabled = !usable;
    this.spawnButton.textContent = state.spawn ? 'Tắt điểm hồi sinh' : 'Đặt điểm hồi sinh';
  }

  hide(): void {
    if (!this.open) return;
    this.open = false;
    this.root.classList.remove('visible');
    this.callbacks.onClose();
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    this.root.remove();
  }
}
