import { NEON_COLORS, TUNING_COSTS } from '../../shared/config';
import type { TuningItem } from '../../shared/config';

export interface TuneState {
  money: number;
  engineLevel: number;
  hasNitro: boolean;
  hasArmor: boolean;
  neonColor: number;
}

export interface TuneCallbacks {
  onBuy(upgrade: TuningItem, neon?: number): void;
  onClose(): void;
}

const ITEMS: Array<{ key: string; upgrade: TuningItem; title: string; desc: string }> = [
  {
    key: '1',
    upgrade: 'engine1',
    title: 'Động cơ Lv1',
    desc: '+10% tốc độ & gia tốc',
  },
  {
    key: '2',
    upgrade: 'engine2',
    title: 'Động cơ Lv2',
    desc: '+20% tốc độ & gia tốc',
  },
  {
    key: '3',
    upgrade: 'engine3',
    title: 'Động cơ Lv3',
    desc: '+30% tốc độ & gia tốc',
  },
  { key: '4', upgrade: 'nitro', title: 'Bình Nitro', desc: 'Giữ Shift khi đạp ga để tăng tốc' },
  { key: '5', upgrade: 'neon', title: 'Đèn gầm Neon', desc: 'Đổi màu bằng phím mũi tên' },
  { key: '6', upgrade: 'armor', title: 'Gia cố khung xe', desc: '+50% độ bền tối đa' },
];

/** Phím 1..3 chọn cấp động cơ, phím 4 Nitro, phím 5 Neon, phím 6 giáp. */
const ENGINE_LEVEL_BY_UPGRADE: Record<string, number> = {
  engine1: 1,
  engine2: 2,
  engine3: 3,
};

export class TuneUI {
  readonly root: HTMLElement;
  private open = false;
  private readonly buttons = new Map<TuningItem, HTMLButtonElement>();
  private readonly priceEls = new Map<TuningItem, HTMLElement>();
  private readonly moneyEl: HTMLElement;
  private readonly neonSwatch: HTMLElement;
  private neonIndex = 1;

  constructor(
    container: HTMLElement,
    private readonly callbacks: TuneCallbacks,
  ) {
    const root = document.createElement('div');
    root.className = 'shop-overlay tune-overlay';
    root.innerHTML = `
      <div class="shop-card tune-card">
        <div class="shop-header">
          <div>
            <div class="shop-title tune-title">LS CUSTOMS</div>
            <div class="shop-sub">Nhấn phím 1–6 hoặc click để nâng cấp · Esc / E để đóng</div>
          </div>
          <div class="shop-money" data-el="tune-money">$0</div>
        </div>
        <div class="shop-list" data-el="tune-list"></div>
      </div>
    `;
    container.appendChild(root);
    this.root = root;
    const moneyEl = root.querySelector('[data-el="tune-money"]');
    const listEl = root.querySelector('[data-el="tune-list"]');
    if (!(moneyEl instanceof HTMLElement) || !(listEl instanceof HTMLElement)) {
      throw new Error('Không tạo được TuneUI');
    }
    this.moneyEl = moneyEl;

    for (const entry of ITEMS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'shop-item';
      btn.innerHTML = `
        <span class="shop-key">${entry.key}</span>
        <span class="shop-info">
          <b>${entry.title}</b>
          <small>${entry.desc}</small>
        </span>
        <span class="shop-price"></span>
      `;
      btn.addEventListener('click', () => {
        if (!btn.disabled) this.buy(entry.upgrade);
      });
      listEl.appendChild(btn);
      this.buttons.set(entry.upgrade, btn);
      const priceEl = btn.querySelector('.shop-price');
      if (priceEl instanceof HTMLElement) this.priceEls.set(entry.upgrade, priceEl);
    }

    const neonSwatch = document.createElement('span');
    neonSwatch.className = 'tune-swatch';
    this.neonSwatch = neonSwatch;
    const neonButton = this.buttons.get('neon');
    if (neonButton) {
      const info = neonButton.querySelector('.shop-info small');
      if (info instanceof HTMLElement) info.appendChild(neonSwatch);
    }

    window.addEventListener('keydown', this.onKeyDown);
  }

  private buy(upgrade: TuningItem): void {
    if (upgrade === 'neon') {
      this.callbacks.onBuy(upgrade, this.neonIndex);
      return;
    }
    this.callbacks.onBuy(upgrade);
  }

  private cycleNeon(step: number): void {
    this.neonIndex = ((this.neonIndex - 1 + step + NEON_COLORS.length) % NEON_COLORS.length) + 1;
    this.paintSwatch();
  }

  private paintSwatch(): void {
    const color = NEON_COLORS[(this.neonIndex - 1) % NEON_COLORS.length];
    this.neonSwatch.style.background = `#${color.toString(16).padStart(6, '0')}`;
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    if (!this.open) return;
    if (event.code === 'Escape' || event.code === 'KeyE') {
      event.preventDefault();
      this.hide();
      return;
    }
    if (this.open && (event.code === 'ArrowLeft' || event.code === 'ArrowRight')) {
      event.preventDefault();
      this.cycleNeon(event.code === 'ArrowRight' ? 1 : -1);
      return;
    }
    const found = ITEMS.find((entry) => event.code === `Digit${entry.key}`);
    if (found) {
      event.preventDefault();
      const btn = this.buttons.get(found.upgrade);
      if (btn && !btn.disabled) this.buy(found.upgrade);
    }
  };

  isOpen(): boolean {
    return this.open;
  }

  show(state: TuneState): void {
    this.open = true;
    this.root.classList.add('visible');
    this.paintSwatch();
    this.sync(state);
  }

  sync(state: TuneState): void {
    if (!this.open) return;
    this.moneyEl.textContent = `$${state.money.toLocaleString('vi-VN')}`;
    for (const entry of ITEMS) {
      const btn = this.buttons.get(entry.upgrade);
      if (!btn) continue;
      const owned = this.isOwned(entry.upgrade, state);
      const price = TUNING_COSTS[entry.upgrade];
      const priceEl = this.priceEls.get(entry.upgrade);
      if (priceEl) priceEl.textContent = owned ? 'Đã có' : `$${price}`;
      btn.classList.toggle('owned', owned);
      btn.disabled = owned || state.money < price;
    }
    if (state.neonColor > 0) this.neonIndex = state.neonColor;
    this.paintSwatch();
  }

  private isOwned(upgrade: TuningItem, state: TuneState): boolean {
    const level = ENGINE_LEVEL_BY_UPGRADE[upgrade];
    if (level !== undefined) return state.engineLevel >= level;
    if (upgrade === 'nitro') return state.hasNitro;
    if (upgrade === 'armor') return state.hasArmor;
    return false;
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
