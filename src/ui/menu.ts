import { sanitizeName } from '../../shared/protocol';

export class MenuUI {
  private readonly root: HTMLElement;
  private readonly nameInput: HTMLInputElement;
  private readonly playButton: HTMLButtonElement;
  private readonly status: HTMLElement;

  constructor(container: HTMLElement, initialName: string, private readonly onPlay: (name: string) => void) {
    const root = document.createElement('div');
    root.className = 'menu-screen';
    root.innerHTML = /* html */ `
      <div class="menu-backdrop"></div>
      <div class="menu-card">
        <div class="menu-logo">GTA<span>-VN</span></div>
        <div class="menu-tagline">Thành phố mở · nhiều người chơi · xe hơi, súng, tiền mặt</div>
        <label class="menu-label" for="menu-name">Tên nhân vật</label>
        <input id="menu-name" class="menu-input" type="text" maxlength="16" autocomplete="off" spellcheck="false" placeholder="Ví dụ: Tài Xế" />
        <button class="menu-play" type="button">Vào thành phố</button>
        <div class="menu-status" data-el="status">Sẵn sàng kết nối.</div>
        <div class="menu-controls">
          <div><b>WASD</b> di chuyển / lái xe</div>
          <div><b>Chuột</b> nhìn quanh · <b>Chuột trái</b> bắn</div>
          <div><b>Shift</b> chạy nhanh · <b>Space</b> nhảy / phanh tay</div>
          <div><b>F</b> lên / xuống xe · <b>R</b> nạp đạn · <b>1 2</b> đổi súng</div>
          <div><b>Enter</b> chat · <b>Tab</b> bảng điểm</div>
        </div>
        <div class="menu-footer">Dùng chung một token trình duyệt — tên, tiền và vị trí được lưu lại.</div>
      </div>
    `;
    this.root = root;
    container.appendChild(root);

    const nameInput = root.querySelector('#menu-name');
    const playButton = root.querySelector('.menu-play');
    const status = root.querySelector('[data-el="status"]');
    if (!(nameInput instanceof HTMLInputElement) || !(playButton instanceof HTMLButtonElement) || !(status instanceof HTMLElement)) {
      throw new Error('Không tạo được menu');
    }
    this.nameInput = nameInput;
    this.playButton = playButton;
    this.status = status;

    this.nameInput.value = initialName;
    this.playButton.addEventListener('click', () => this.submit());
    this.nameInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') this.submit();
    });
    window.setTimeout(() => this.nameInput.focus(), 80);
  }

  private submit(): void {
    if (this.playButton.disabled) return;
    const name = sanitizeName(this.nameInput.value);
    if (!name) {
      this.setStatus('Tên phải từ 2–16 ký tự, chỉ gồm chữ, số, khoảng trắng, _ . -', 'bad');
      return;
    }
    this.setBusy(true);
    this.onPlay(name);
  }

  setBusy(busy: boolean): void {
    this.playButton.disabled = busy;
    this.nameInput.disabled = busy;
    this.playButton.textContent = busy ? 'Đang vào thành phố…' : 'Vào thành phố';
    if (!busy) this.nameInput.focus();
  }

  setStatus(text: string, kind: 'ok' | 'warn' | 'bad' = 'warn'): void {
    this.status.textContent = text;
    this.status.dataset.kind = kind;
  }

  hide(): void {
    this.root.classList.add('hidden');
  }

  isVisible(): boolean {
    return !this.root.classList.contains('hidden');
  }

  show(): void {
    this.root.classList.remove('hidden');
    this.setBusy(false);
    this.nameInput.focus();
  }

  destroy(): void {
    this.root.remove();
  }
}
