import type { TaxiDestination } from '../../shared/protocol';

export interface TaxiCallbacks {
  /** Ride to a hub index chosen from the dialog. */
  onRide(hub: number): void;
  onClose(): void;
}

/**
 * Taxi stand dialog: lists every hub with its fare, marks the player's current
 * hub and locks the rest behind the server cooldown. The client never decides a
 * destination position — it only sends a hub index.
 */
export class TaxiUI {
  readonly root: HTMLElement;
  private open = false;
  private cooldown = 0;
  private readonly listEl: HTMLElement;
  private readonly moneyEl: HTMLElement;
  private readonly hintEl: HTMLElement;
  private readonly buttons = new Map<number, HTMLButtonElement>();
  private destinations: TaxiDestination[] = [];

  constructor(
    container: HTMLElement,
    private readonly callbacks: TaxiCallbacks,
  ) {
    const root = document.createElement('div');
    root.className = 'shop-overlay taxi-overlay';
    root.innerHTML = /* html */ `
      <div class="shop-card taxi-card">
        <div class="shop-header">
          <div>
            <div class="shop-title">TAXI TIỂU HÀNH TINH</div>
            <div class="shop-sub">Chọn điểm đến · Esc / E để đóng</div>
          </div>
          <div class="shop-money" data-el="taxi-money">$0</div>
        </div>
        <div class="shop-list" data-el="taxi-list"></div>
        <div class="taxi-hint" data-el="taxi-hint">Tài xế chờ sẵn — chọn một khu để đi.</div>
      </div>
    `;
    container.appendChild(root);
    this.root = root;

    const moneyEl = root.querySelector('[data-el="taxi-money"]');
    const listEl = root.querySelector('[data-el="taxi-list"]');
    const hintEl = root.querySelector('[data-el="taxi-hint"]');
    if (!(moneyEl instanceof HTMLElement) || !(listEl instanceof HTMLElement) || !(hintEl instanceof HTMLElement)) {
      throw new Error('Không tạo được TaxiUI');
    }
    this.moneyEl = moneyEl;
    this.listEl = listEl;
    this.hintEl = hintEl;

    window.addEventListener('keydown', this.onKeyDown);
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    if (!this.open) return;
    if (event.code === 'Escape' || event.code === 'KeyE') {
      event.preventDefault();
      this.hide();
      return;
    }
    const digit = event.code.startsWith('Digit') ? Number(event.code.slice(5)) : NaN;
    if (!Number.isInteger(digit)) return;
    const target = this.destinations.find((_, index) => index === digit - 1);
    if (!target) return;
    const btn = this.buttons.get(target.hub);
    if (btn && !btn.disabled) {
      event.preventDefault();
      this.callbacks.onRide(target.hub);
    }
  };

  isOpen(): boolean {
    return this.open;
  }

  /** Opens the dialog from a fresh destination list. */
  show(destinations: TaxiDestination[], money: number, cooldown: number): void {
    this.open = true;
    this.root.classList.add('visible');
    this.sync(destinations, money, cooldown);
  }

  /** Refreshes prices and the cooldown from the latest snapshot while open. */
  sync(destinations: TaxiDestination[], money: number, cooldown: number): void {
    this.destinations = destinations;
    this.render(money, cooldown);
  }

  /** Money/cooldown-only refresh, used once the destination list is loaded. */
  refresh(money: number, cooldown: number): void {
    if (this.destinations.length === 0) return;
    this.render(money, cooldown);
  }

  private render(money: number, cooldown: number): void {
    this.cooldown = cooldown;
    this.moneyEl.textContent = `$${money.toLocaleString('vi-VN')}`;
    this.hintEl.textContent =
      cooldown > 0 ? `Tài xế nghỉ ${cooldown}s trước chuyến kế tiếp.` : 'Tài xế chờ sẵn — chọn một khu để đi.';
    if (!this.open) return;

    const destinations = this.destinations;
    // Reuse rows between renders so a snapshot update never rebuilds the DOM.
    if (this.listEl.children.length !== destinations.length) {
      this.listEl.replaceChildren();
      this.buttons.clear();
      destinations.forEach((destination, index) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'shop-item';
        btn.innerHTML = /* html */ `
          <span class="shop-key">${index + 1}</span>
          <span class="shop-info">
            <b data-el="taxi-name"></b>
            <small data-el="taxi-desc"></small>
          </span>
          <span class="shop-price" data-el="taxi-price"></span>
        `;
        btn.addEventListener('click', () => {
          if (!btn.disabled) this.callbacks.onRide(destination.hub);
        });
        this.listEl.appendChild(btn);
        this.buttons.set(destination.hub, btn);
      });
    }

    for (let index = 0; index < destinations.length; index++) {
      const destination = destinations[index];
      const btn = this.buttons.get(destination.hub);
      if (!btn) continue;
      const name = btn.querySelector('[data-el="taxi-name"]');
      const desc = btn.querySelector('[data-el="taxi-desc"]');
      const price = btn.querySelector('[data-el="taxi-price"]');
      if (name) name.textContent = destination.name;
      if (desc) desc.textContent = destination.here ? 'Bạn đang ở đây' : 'Dịch chuyển tới bến xe của khu này';
      if (price) price.textContent = destination.here ? 'Tại chỗ' : `$${destination.fare}`;
      btn.classList.toggle('owned', destination.here);
      btn.disabled = destination.here || this.cooldown > 0 || money < destination.fare;
    }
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
