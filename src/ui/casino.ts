import { CASINO } from '../../shared/config';

export interface CasinoCallbacks {
  onBuy(amount: number): void;
  onCashout(amount: number): void;
  onSlots(stake: number): void;
  onRedBlack(stake: number, color: 'red' | 'black'): void;
  onClose(): void;
}

const SYMBOLS = ['🍒', '🍋', '🔔', '💎', '⭐', 'BAR', '7'];
export const SLOT_SPIN_MS = 1200;
const SPIN_TICK_MS = 70;

function formatChips(value: number): string {
  return `${value.toLocaleString('vi-VN')} chip`;
}

export class CasinoUI {
  readonly root: HTMLElement;
  private open = false;
  private busy = false;
  private money = 0;
  private chips = 0;
  private selectedColor: 'red' | 'black' = 'red';
  private readonly moneyEl: HTMLElement;
  private readonly chipsEl: HTMLElement;
  private readonly reelsEl: HTMLElement;
  private readonly slotResultEl: HTMLElement;
  private readonly rouletteResultEl: HTMLElement;
  private readonly buyButtons = new Map<number, HTMLButtonElement>();
  private readonly cashoutButtons = new Map<number, HTMLButtonElement>();
  private readonly slotButtons = new Map<number, HTMLButtonElement>();
  private readonly rouletteButtons = new Map<number, HTMLButtonElement>();
  private readonly colorButtons = new Map<'red' | 'black', HTMLButtonElement>();
  private readonly reelEls: HTMLElement[] = [];
  private spinTimer: number | null = null;
  private spinEndTimer: number | null = null;

  constructor(
    container: HTMLElement,
    private readonly callbacks: CasinoCallbacks,
  ) {
    const root = document.createElement('div');
    root.className = 'shop-overlay casino-overlay';
    root.innerHTML = `
      <div class="shop-card casino-card">
        <div class="shop-header">
          <div>
            <div class="shop-title casino-title">CASINO LUCKY SEVEN</div>
            <div class="shop-sub">Nhấn Esc / E để đóng · Đổi chip 1:1 với tiền mặt</div>
          </div>
          <div class="casino-balance">
            <div class="casino-money" data-el="casino-money">$0</div>
            <div class="casino-chips" data-el="casino-chips">0 chip</div>
          </div>
        </div>
        <div class="casino-scroll">
          <section class="casino-section">
            <div class="casino-section-title">Đổi chip <span>1 chip = $1</span></div>
            <div class="casino-row" data-el="buy-row"></div>
            <div class="casino-row" data-el="cashout-row"></div>
          </section>
          <section class="casino-section">
            <div class="casino-section-title">Slot Lucky 7 <span>Trả thưởng theo bảng cố định</span></div>
            <div class="casino-reels" data-el="reels">
              <span class="casino-reel">7</span>
              <span class="casino-reel">7</span>
              <span class="casino-reel">7</span>
            </div>
            <div class="casino-result" data-el="slot-result">Chọn mức cược để quay</div>
            <div class="casino-row" data-el="slot-stakes"></div>
          </section>
          <section class="casino-section">
            <div class="casino-section-title">Roulette Đỏ / Đen <span>Số 0 nhà cái thắng</span></div>
            <div class="casino-colors">
              <button type="button" class="casino-color red selected" data-color="red">ĐỎ</button>
              <button type="button" class="casino-color black" data-color="black">ĐEN</button>
            </div>
            <div class="casino-result" data-el="roulette-result">Chọn màu và mức cược</div>
            <div class="casino-row" data-el="roulette-stakes"></div>
          </section>
        </div>
      </div>
    `;
    container.appendChild(root);
    this.root = root;

    this.moneyEl = this.find(root, 'casino-money');
    this.chipsEl = this.find(root, 'casino-chips');
    this.reelsEl = this.find(root, 'reels');
    this.slotResultEl = this.find(root, 'slot-result');
    this.rouletteResultEl = this.find(root, 'roulette-result');
    this.reelEls.push(...Array.from(this.reelsEl.querySelectorAll('.casino-reel')).filter(
      (node): node is HTMLElement => node instanceof HTMLElement,
    ));

    const buyRow = this.find(root, 'buy-row');
    for (const amount of CASINO.exchangeAmounts) {
      const btn = this.createButton(`Mua $${amount}`, () => {
        if (!btn.disabled) this.callbacks.onBuy(amount);
      });
      buyRow.appendChild(btn);
      this.buyButtons.set(amount, btn);
    }

    const cashoutRow = this.find(root, 'cashout-row');
    for (const amount of CASINO.exchangeAmounts) {
      const btn = this.createButton(`Đổi ${amount} chip`, () => {
        if (!btn.disabled) this.callbacks.onCashout(amount);
      });
      cashoutRow.appendChild(btn);
      this.cashoutButtons.set(amount, btn);
    }

    const slotRow = this.find(root, 'slot-stakes');
    for (const stake of CASINO.stakes) {
      const btn = this.createButton(`${stake} chip`, () => {
        if (!btn.disabled) this.callbacks.onSlots(stake);
      });
      slotRow.appendChild(btn);
      this.slotButtons.set(stake, btn);
    }

    const rouletteRow = this.find(root, 'roulette-stakes');
    for (const stake of CASINO.stakes) {
      const btn = this.createButton(`Cược ${stake}`, () => {
        if (!btn.disabled) this.callbacks.onRedBlack(stake, this.selectedColor);
      });
      rouletteRow.appendChild(btn);
      this.rouletteButtons.set(stake, btn);
    }

    for (const btn of Array.from(root.querySelectorAll<HTMLButtonElement>('.casino-color'))) {
      const color = btn.dataset.color === 'black' ? 'black' : 'red';
      this.colorButtons.set(color, btn);
      btn.addEventListener('click', () => this.selectColor(color));
    }

    window.addEventListener('keydown', this.onKeyDown);
  }

  private find(root: ParentNode, name: string): HTMLElement {
    const node = root.querySelector(`[data-el="${name}"]`);
    if (!(node instanceof HTMLElement)) throw new Error(`Không tạo được CasinoUI: ${name}`);
    return node;
  }

  private createButton(label: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'casino-btn';
    btn.textContent = label;
    btn.addEventListener('click', onClick);
    return btn;
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    if (!this.open) return;
    if (event.code === 'Escape' || event.code === 'KeyE') {
      event.preventDefault();
      this.hide();
    }
  };

  private selectColor(color: 'red' | 'black'): void {
    this.selectedColor = color;
    for (const [key, btn] of this.colorButtons) {
      btn.classList.toggle('selected', key === color);
    }
  }

  isOpen(): boolean {
    return this.open;
  }

  show(money: number, chips: number): void {
    this.open = true;
    this.root.classList.add('visible');
    this.sync(money, chips);
  }

  sync(money: number, chips: number): void {
    if (!this.open) return;
    this.money = money;
    this.chips = chips;
    this.moneyEl.textContent = `$${money.toLocaleString('vi-VN')}`;
    this.chipsEl.textContent = formatChips(chips);
    this.updateDisabled();
  }

  private updateDisabled(): void {
    for (const [amount, btn] of this.buyButtons) {
      btn.disabled = this.busy || this.money < amount;
    }
    for (const [amount, btn] of this.cashoutButtons) {
      btn.disabled = this.busy || this.chips < amount;
    }
    for (const [stake, btn] of this.slotButtons) {
      btn.disabled = this.busy || this.chips < stake;
    }
    for (const [stake, btn] of this.rouletteButtons) {
      btn.disabled = this.busy || this.chips < stake;
    }
  }

  /** Spins the reels locally, then reveals the server's authoritative result. */
  showSlotsResult(reels: readonly number[], payout: number, stake: number): void {
    if (!this.open) return;
    this.clearTimers();
    this.busy = true;
    this.updateDisabled();
    this.slotResultEl.className = 'casino-result';
    this.slotResultEl.textContent = 'Đang quay…';
    this.spinTimer = window.setInterval(() => {
      for (const reel of this.reelEls) {
        reel.textContent = SYMBOLS[Math.floor(Math.random() * SYMBOLS.length)];
      }
    }, SPIN_TICK_MS);
    this.spinEndTimer = window.setTimeout(() => {
      this.clearTimers();
      for (let i = 0; i < this.reelEls.length; i++) {
        const symbol = reels[i] ?? 0;
        this.reelEls[i].textContent = SYMBOLS[symbol] ?? SYMBOLS[0];
      }
      this.busy = false;
      this.slotResultEl.classList.add(payout > 0 ? 'win' : 'lose');
      this.slotResultEl.textContent =
        payout > stake
          ? `TRÚNG +${payout.toLocaleString('vi-VN')} chip`
          : payout > 0
            ? `Hoàn vốn ${payout.toLocaleString('vi-VN')} chip`
            : `Trượt · mất ${stake.toLocaleString('vi-VN')} chip`;
      this.updateDisabled();
    }, SLOT_SPIN_MS);
  }

  showRedBlackResult(
    number: number,
    color: 'red' | 'black',
    payout: number,
    stake: number,
  ): void {
    if (!this.open) return;
    this.rouletteResultEl.className = `casino-result ${payout > 0 ? 'win' : 'lose'}`;
    const betLabel = color === 'red' ? 'Đỏ' : 'Đen';
    const pocketLabel = number === 0 ? 'Xanh' : number % 2 === 1 ? 'Đỏ' : 'Đen';
    this.rouletteResultEl.textContent =
      payout > 0
        ? `Cược ${betLabel} · ${number} ${pocketLabel} — thắng +${payout.toLocaleString('vi-VN')} chip`
        : `Cược ${betLabel} · ${number} ${pocketLabel} — thua ${stake.toLocaleString('vi-VN')} chip`;
  }

  hide(): void {
    if (!this.open) return;
    this.open = false;
    this.busy = false;
    this.clearTimers();
    this.root.classList.remove('visible');
    this.callbacks.onClose();
  }

  private clearTimers(): void {
    if (this.spinTimer !== null) {
      window.clearInterval(this.spinTimer);
      this.spinTimer = null;
    }
    if (this.spinEndTimer !== null) {
      window.clearTimeout(this.spinEndTimer);
      this.spinEndTimer = null;
    }
  }

  dispose(): void {
    this.clearTimers();
    window.removeEventListener('keydown', this.onKeyDown);
    this.root.remove();
  }
}
