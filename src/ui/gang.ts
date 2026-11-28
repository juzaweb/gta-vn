import { GANG, GANG_COLORS, GANG_CREATE_COST, GANG_TAG_MAX, GANG_TAG_MIN } from '../../shared/config';
import type { GangSnapshot } from '../../shared/protocol';

export interface GangCallbacks {
  onCreate(tag: string, name: string, color: number): void;
  onJoin(tag: string): void;
  onLeave(): void;
  onKick(id: number): void;
  onClose(): void;
}

const TAG_RE = new RegExp(`^[A-Z0-9]{${GANG_TAG_MIN},${GANG_TAG_MAX}}$`);

function colorToCss(color: number): string {
  return `#${(color & 0xffffff).toString(16).padStart(6, '0')}`;
}

export class GangUI {
  readonly root: HTMLElement;
  private open = false;
  private gang: GangSnapshot | null = null;
  private selectedColor = GANG_COLORS[0];
  private readonly tagInput: HTMLInputElement;
  private readonly nameInput: HTMLInputElement;
  private readonly createButton: HTMLButtonElement;
  private readonly joinButton: HTMLButtonElement;
  private readonly leaveButton: HTMLButtonElement;
  private readonly swatchesEl: HTMLElement;
  private readonly statusEl: HTMLElement;
  private readonly currentEl: HTMLElement;
  private readonly memberList: HTMLElement;
  private readonly formPanel: HTMLElement;
  private readonly swatches = new Map<number, HTMLButtonElement>();

  constructor(
    container: HTMLElement,
    private readonly callbacks: GangCallbacks,
  ) {
    const root = document.createElement('div');
    root.className = 'gang-overlay';
    root.innerHTML = /* html */ `
      <div class="gang-card">
        <div class="gang-header">
          <div>
            <div class="gang-title">BĂNG ĐẢNG</div>
            <div class="gang-sub">Phím G để mở/đóng · [TAG] hiện trên đầu &amp; bảng điểm</div>
          </div>
          <div class="gang-current" data-el="gang-current">Chưa có băng đảng</div>
        </div>
        <div class="gang-body">
          <div class="gang-form" data-el="gang-form">
            <label class="gang-label" for="gang-tag">Tên viết tắt (2–4 ký tự A–Z, 0–9)</label>
            <input id="gang-tag" class="gang-input" data-el="gang-tag" type="text" maxlength="4" autocomplete="off" spellcheck="false" placeholder="Ví dụ: VNS" />
            <label class="gang-label" for="gang-name">Tên hiển thị (không bắt buộc)</label>
            <input id="gang-name" class="gang-input" data-el="gang-name" type="text" maxlength="16" autocomplete="off" spellcheck="false" placeholder="Ví dụ: Băng Đảng Sài Gòn" />
            <div class="gang-label">Màu biểu tượng</div>
            <div class="gang-swatches" data-el="gang-swatches"></div>
            <div class="gang-actions">
              <button class="gang-button primary" type="button" data-el="gang-create">Lập băng đảng ($${GANG_CREATE_COST})</button>
              <button class="gang-button" type="button" data-el="gang-join">Gia nhập theo TAG</button>
            </div>
          </div>
          <div class="gang-members">
            <div class="gang-label">Thành viên</div>
            <div class="gang-member-list" data-el="gang-members"></div>
            <button class="gang-button danger" type="button" data-el="gang-leave">Rời băng đảng</button>
          </div>
        </div>
        <div class="gang-status" data-el="gang-status"></div>
      </div>
    `;
    container.appendChild(root);
    this.root = root;

    this.tagInput = this.require<HTMLInputElement>('gang-tag', HTMLInputElement);
    this.nameInput = this.require<HTMLInputElement>('gang-name', HTMLInputElement);
    this.createButton = this.require<HTMLButtonElement>('gang-create', HTMLButtonElement);
    this.joinButton = this.require<HTMLButtonElement>('gang-join', HTMLButtonElement);
    this.leaveButton = this.require<HTMLButtonElement>('gang-leave', HTMLButtonElement);
    this.swatchesEl = this.require<HTMLElement>('gang-swatches', HTMLElement);
    this.statusEl = this.require<HTMLElement>('gang-status', HTMLElement);
    this.currentEl = this.require<HTMLElement>('gang-current', HTMLElement);
    this.memberList = this.require<HTMLElement>('gang-members', HTMLElement);
    this.formPanel = this.require<HTMLElement>('gang-form', HTMLElement);

    this.tagInput.addEventListener('input', () => {
      const cleaned = this.tagInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (cleaned !== this.tagInput.value) this.tagInput.value = cleaned;
      this.syncButtons();
    });
    this.createButton.addEventListener('click', () => this.submitCreate());
    this.joinButton.addEventListener('click', () => this.submitJoin());
    this.leaveButton.addEventListener('click', () => {
      this.setStatus('Đang rời băng đảng…');
      this.callbacks.onLeave();
    });

    for (const color of GANG_COLORS) {
      const swatch = document.createElement('button');
      swatch.type = 'button';
      swatch.className = 'gang-swatch';
      swatch.style.background = colorToCss(color);
      swatch.addEventListener('click', () => {
        this.selectedColor = color;
        this.syncSwatches();
      });
      this.swatchesEl.appendChild(swatch);
      this.swatches.set(color, swatch);
    }
    this.syncSwatches();

    window.addEventListener('keydown', this.onKeyDown);
  }

  private require<T extends HTMLElement>(name: string, ctor: new () => T): T {
    const node = this.root.querySelector(`[data-el="${name}"]`);
    if (!(node instanceof ctor)) throw new Error(`Không tạo được GangUI: ${name}`);
    return node;
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    if (!this.open) return;
    if (event.code === 'Escape' || event.code === 'KeyB') {
      event.preventDefault();
      this.hide();
      return;
    }
    if (event.code === 'Enter' && document.activeElement === this.tagInput) {
      event.preventDefault();
      this.submitJoin();
    }
  };

  private submitCreate(): void {
    const tag = this.tagInput.value.trim().toUpperCase();
    if (!TAG_RE.test(tag)) {
      this.setStatus(`TAG phải gồm ${GANG_TAG_MIN}–${GANG_TAG_MAX} ký tự A–Z hoặc 0–9.`, true);
      return;
    }
    const name = this.nameInput.value.trim();
    this.setStatus(`Đang lập băng đảng [${tag}]…`);
    this.callbacks.onCreate(tag, name, this.selectedColor);
  }

  private submitJoin(): void {
    const tag = this.tagInput.value.trim().toUpperCase();
    if (!TAG_RE.test(tag)) {
      this.setStatus(`TAG phải gồm ${GANG_TAG_MIN}–${GANG_TAG_MAX} ký tự A–Z hoặc 0–9.`, true);
      return;
    }
    this.setStatus(`Đang gia nhập [${tag}]…`);
    this.callbacks.onJoin(tag);
  }

  private syncButtons(): void {
    const valid = TAG_RE.test(this.tagInput.value.trim().toUpperCase());
    this.createButton.disabled = !valid || this.gang !== null;
    this.joinButton.disabled = !valid || this.gang !== null;
  }

  private syncSwatches(): void {
    for (const [color, swatch] of this.swatches) {
      swatch.classList.toggle('selected', color === this.selectedColor);
    }
  }

  private setStatus(text: string, bad = false): void {
    this.statusEl.textContent = text;
    this.statusEl.dataset.kind = bad ? 'bad' : 'ok';
  }

  sync(gang: GangSnapshot | null): void {
    const changedToGang = gang !== null && this.gang === null;
    this.gang = gang;
    this.formPanel.classList.toggle('hidden', gang !== null);
    this.leaveButton.disabled = gang === null;
    this.currentEl.textContent = gang ? `[${gang.tag}]` : 'Chưa có băng đảng';
    this.currentEl.style.color = gang ? colorToCss(gang.color) : '';
    if (changedToGang) {
      this.tagInput.value = '';
      this.nameInput.value = '';
      this.setStatus(gang ? `Bạn đã ở trong băng đảng [${gang.tag}].` : '');
    }

    this.memberList.replaceChildren();
    if (!gang) {
      const empty = document.createElement('div');
      empty.className = 'gang-empty';
      empty.textContent = 'Bạn chưa tham gia băng đảng nào.';
      this.memberList.appendChild(empty);
      this.syncButtons();
      return;
    }

    for (const member of gang.members) {
      const row = document.createElement('div');
      row.className = 'gang-member';
      const name = document.createElement('span');
      name.className = 'gang-member-name';
      name.textContent = member.leader ? `${member.name} (thủ lĩnh)` : member.name;
      name.style.color = colorToCss(gang.color);
      row.appendChild(name);
      if (gang.leaderId !== null && !member.leader) {
        const kick = document.createElement('button');
        kick.type = 'button';
        kick.className = 'gang-kick';
        kick.textContent = 'Mời ra';
        kick.addEventListener('click', () => this.callbacks.onKick(member.id));
        row.appendChild(kick);
      }
      this.memberList.appendChild(row);
    }
    this.syncButtons();
  }

  isOpen(): boolean {
    return this.open;
  }

  show(): void {
    if (this.open) return;
    this.open = true;
    this.root.classList.add('visible');
    this.setStatus(`TAG dùng chung toàn thành phố, mỗi băng tối đa ${GANG.maxMembers} người.`);
    window.setTimeout(() => this.tagInput.focus(), 40);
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
