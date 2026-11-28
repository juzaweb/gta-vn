import { SHOP_PRICES, WEAPONS } from '../../shared/config';
import type { ShopItem } from '../../shared/protocol';

export interface ShopCallbacks {
  onBuy(item: ShopItem): void;
  onClose(): void;
}

interface ShopEntry {
  key: string;
  item: ShopItem;
  title: string;
  desc: string;
  price: number;
}

const ITEMS: ShopEntry[] = [
  { key: '1', item: 'armor', title: 'Giáp chống đạn', desc: '+100 Armor hấp thụ sát thương', price: SHOP_PRICES.armor },
  { key: '2', item: 'heal', title: 'Túi sơ cứu (Medkit)', desc: 'Hồi đầy 100 HP', price: SHOP_PRICES.heal },
  { key: '3', item: 'smg', title: 'Tiểu liên SMG (phím 3)', desc: 'Bắn tự động, tốc độ cao', price: SHOP_PRICES.smg },
  { key: '4', item: 'shotgun', title: 'Súng hoa cải Shotgun (phím 4)', desc: '8 viên đạn chùm tầm gần', price: SHOP_PRICES.shotgun },
  { key: '5', item: 'carbine', title: 'Súng trường Carbine (phím 5)', desc: 'Tự động tầm xa, chính xác', price: SHOP_PRICES.carbine },
  { key: '6', item: 'grenade', title: 'Lựu đạn (phím 6 / G)', desc: 'Nạp đủ 5 quả lựu đạn nổ', price: SHOP_PRICES.grenade },
  { key: '7', item: 'ammo', title: 'Nạp đầy đạn', desc: 'Đầy băng & dự trữ mọi súng', price: SHOP_PRICES.ammo },
];

export class ShopUI {
  readonly root: HTMLElement;
  private open = false;
  private readonly buttons = new Map<ShopItem, HTMLButtonElement>();
  private readonly moneyEl: HTMLElement;

  constructor(
    container: HTMLElement,
    private readonly callbacks: ShopCallbacks,
  ) {
    const root = document.createElement('div');
    root.className = 'shop-overlay';
    root.innerHTML = `
      <div class="shop-card">
        <div class="shop-header">
          <div>
            <div class="shop-title">AMMU-NATION</div>
            <div class="shop-sub">Nhấn phím 1–7 hoặc click để mua · Esc / E để đóng</div>
          </div>
          <div class="shop-money" data-el="shop-money">$0</div>
        </div>
        <div class="shop-list" data-el="shop-list"></div>
      </div>
    `;
    container.appendChild(root);
    this.root = root;
    const moneyEl = root.querySelector('[data-el="shop-money"]');
    const listEl = root.querySelector('[data-el="shop-list"]');
    if (!(moneyEl instanceof HTMLElement) || !(listEl instanceof HTMLElement)) {
      throw new Error('Không tạo được ShopUI');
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
        <span class="shop-price">$${entry.price}</span>
      `;
      btn.addEventListener('click', () => {
        if (!btn.disabled) this.callbacks.onBuy(entry.item);
      });
      listEl.appendChild(btn);
      this.buttons.set(entry.item, btn);
    }

    window.addEventListener('keydown', this.onKeyDown);
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    if (!this.open) return;
    if (event.code === 'Escape' || event.code === 'KeyE') {
      event.preventDefault();
      this.hide();
      return;
    }
    const found = ITEMS.find((e) => event.code === `Digit${e.key}`);
    if (found) {
      event.preventDefault();
      const btn = this.buttons.get(found.item);
      if (btn && !btn.disabled) this.callbacks.onBuy(found.item);
    }
  };

  isOpen(): boolean {
    return this.open;
  }

  show(money: number, hp: number, armor: number, weaponsMask: number): void {
    this.open = true;
    this.root.classList.add('visible');
    this.sync(money, hp, armor, weaponsMask);
  }

  sync(money: number, hp: number, armor: number, weaponsMask: number): void {
    if (!this.open) return;
    this.moneyEl.textContent = `$${money.toLocaleString('vi-VN')}`;
    for (const entry of ITEMS) {
      const btn = this.buttons.get(entry.item);
      if (!btn) continue;
      let owned = false;
      let maxed = false;
      if (entry.item === 'smg' || entry.item === 'shotgun' || entry.item === 'carbine') {
        owned = (weaponsMask & (1 << WEAPONS[entry.item].index)) !== 0;
      }
      if (entry.item === 'armor') maxed = armor >= 100;
      if (entry.item === 'heal') maxed = hp >= 100;

      const priceEl = btn.querySelector('.shop-price');
      if (priceEl) {
        priceEl.textContent = owned ? 'Đã có' : maxed ? 'Đã đầy' : `$${entry.price}`;
      }
      btn.classList.toggle('owned', owned || maxed);
      btn.disabled = owned || maxed || money < entry.price;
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
