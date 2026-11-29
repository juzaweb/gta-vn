import { PROGRESSION, UNLOCKS, LEVEL_SKIN_UNLOCKS } from '../../shared/config';
import { ACHIEVEMENTS, rpForLevel } from '../../shared/achievements';
import type { ProgressionMessage } from '../../shared/protocol';

export interface ProgressionCallbacks {
  onClaim(): void;
  onClose(): void;
}

type TabId = 'level' | 'achievements' | 'daily';

const TABS: ReadonlyArray<{ id: TabId; label: string }> = [
  { id: 'level', label: 'Cấp độ' },
  { id: 'achievements', label: 'Thành tựu' },
  { id: 'daily', label: 'Mục tiêu ngày' },
];

const UNLOCK_LABELS: ReadonlyArray<{ level: number; label: string }> = [
  { level: UNLOCKS.helicopter, label: 'Lái trực thăng' },
  { level: UNLOCKS.grenade, label: 'Mua & dùng lựu đạn' },
  { level: UNLOCKS.customs, label: 'LS Customs độ xe' },
  { level: UNLOCKS.bankHeist, label: 'Đại phi vụ ngân hàng' },
];

function nextSkinUnlock(level: number): number | null {
  for (const unlock of LEVEL_SKIN_UNLOCKS) if (unlock > level) return unlock;
  return null;
}

/** Next feature unlocks above `level`, earliest first. */
function nextMilestones(level: number): Array<{ level: number; label: string }> {
  return UNLOCK_LABELS.filter((feature) => feature.level > level)
    .sort((a, b) => a.level - b.level)
    .slice(0, 4);
}

export class ProgressionUI {
  readonly root: HTMLElement;
  private open = false;
  private state: ProgressionMessage | null = null;
  private readonly tabButtons = new Map<TabId, HTMLButtonElement>();
  private readonly levelBody: HTMLElement;
  private readonly achievementsBody: HTMLElement;
  private readonly dailyBody: HTMLElement;
  private readonly claimButton: HTMLButtonElement;
  private readonly summaryEl: HTMLElement;

  constructor(
    container: HTMLElement,
    private readonly callbacks: ProgressionCallbacks,
  ) {
    const root = document.createElement('div');
    root.className = 'progression-overlay';
    root.innerHTML = /* html */ `
      <div class="progression-card">
        <div class="progression-header">
          <div>
            <div class="progression-title">DANH VỌNG</div>
            <div class="progression-sub">Phím P để đóng · Mọi tiến độ được lưu trên server</div>
          </div>
          <div class="progression-summary" data-el="progression-summary">Cấp 1 · 0 RP</div>
        </div>
        <div class="progression-tabs" data-el="progression-tabs"></div>
        <div class="progression-panel" data-el="progression-level"></div>
        <div class="progression-panel" data-el="progression-achievements"></div>
        <div class="progression-panel" data-el="progression-daily">
          <div class="progression-list" data-el="progression-daily-list"></div>
          <button class="progression-claim" type="button" data-el="progression-claim">Nhận thưởng mục tiêu ngày</button>
        </div>
      </div>
    `;
    container.appendChild(root);
    this.root = root;

    this.summaryEl = this.require('progression-summary', HTMLElement);
    this.levelBody = this.require('progression-level', HTMLElement);
    this.achievementsBody = this.require('progression-achievements', HTMLElement);
    this.dailyBody = this.require('progression-daily-list', HTMLElement);
    this.claimButton = this.require('progression-claim', HTMLButtonElement);
    const tabsEl = this.require('progression-tabs', HTMLElement);
    for (const tab of TABS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'progression-tab';
      button.textContent = tab.label;
      button.addEventListener('click', () => this.setTab(tab.id));
      tabsEl.appendChild(button);
      this.tabButtons.set(tab.id, button);
    }
    this.claimButton.addEventListener('click', () => {
      if (!this.claimButton.disabled) this.callbacks.onClaim();
    });

    window.addEventListener('keydown', this.onKeyDown);
    this.setTab('level');
  }

  private require<T extends HTMLElement>(name: string, ctor: new () => T): T {
    const node = this.root.querySelector(`[data-el="${name}"]`);
    if (!(node instanceof ctor)) throw new Error(`Không tạo được ProgressionUI: ${name}`);
    return node;
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    if (!this.open) return;
    if (event.code === 'Escape' || event.code === 'KeyP') {
      event.preventDefault();
      this.hide();
    }
  };

  private setTab(tab: TabId): void {
    for (const [id, button] of this.tabButtons) {
      button.classList.toggle('active', id === tab);
    }
    this.levelBody.classList.toggle('active', tab === 'level');
    this.achievementsBody.classList.toggle('active', tab === 'achievements');
    this.dailyBody.parentElement?.classList.toggle('active', tab === 'daily');
    this.render();
  }

  sync(state: ProgressionMessage): void {
    this.state = state;
    if (this.open) this.render();
  }

  isOpen(): boolean {
    return this.open;
  }

  show(): void {
    if (this.open) return;
    this.open = true;
    this.root.classList.add('visible');
    this.render();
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

  private render(): void {
    if (!this.state) return;
    const state = this.state;
    this.summaryEl.textContent = `Cấp ${state.level} · ${state.rp.toLocaleString('vi-VN')} RP`;
    this.renderLevel(state);
    this.renderAchievements(state);
    this.renderDaily(state);
  }

  private renderLevel(state: ProgressionMessage): void {
    const level = Math.max(1, Math.min(PROGRESSION.maxLevel, state.level));
    const start = rpForLevel(level);
    const next = level >= PROGRESSION.maxLevel ? null : rpForLevel(level + 1);
    const span = next === null ? 0 : next - start;
    const into = next === null ? span : Math.max(0, Math.min(span, state.rp - start));
    const pct = span > 0 ? (into / span) * 100 : 100;

    const parts: string[] = [];
    parts.push(`
      <div class="progression-level-head">
        <span class="progression-level-badge">CẤP ${level}</span>
        <span class="progression-level-rp">${into.toLocaleString('vi-VN')} / ${span.toLocaleString('vi-VN')} RP</span>
      </div>
      <div class="progression-bar"><div class="progression-bar-fill" style="width:${pct}%"></div></div>
      <div class="progression-hint">${
        next === null
          ? 'Bạn đã đạt cấp tối đa — huyền thoại thành phố!'
          : `Còn ${(span - into).toLocaleString('vi-VN')} RP để lên cấp ${level + 1}`
      }</div>
    `);

    const milestones = nextMilestones(level);
    if (milestones.length > 0) {
      parts.push('<div class="progression-section-title">Mốc mở khoá kế tiếp</div><div class="progression-milestones">');
      for (const milestone of milestones) {
        parts.push(
          `<div class="progression-milestone"><b>Cấp ${milestone.level}</b><span>${milestone.label}</span></div>`,
        );
      }
      parts.push('</div>');
    }
    const skin = nextSkinUnlock(level);
    if (skin !== null) {
      parts.push(
        `<div class="progression-hint">Skin thẩm mỹ tiếp theo mở ở cấp ${skin}.</div>`,
      );
    }
    this.levelBody.innerHTML = parts.join('');
  }

  private renderAchievements(state: ProgressionMessage): void {
    const unlocked = new Set(state.unlockedIds);
    const rows: string[] = [];
    let done = 0;
    for (const spec of ACHIEVEMENTS) {
      const isDone = unlocked.has(spec.id);
      if (isDone) done += 1;
      const raw =
        spec.metric === 'level' ? state.level : (state.counters[spec.metric] ?? 0);
      const value = Math.min(spec.target, raw);
      const pct = spec.target > 0 ? Math.min(100, (raw / spec.target) * 100) : 100;
      const valueLabel =
        spec.metric === 'level' || spec.metric === 'driveKm' || spec.metric === 'heliKm'
          ? `${Math.round(value)}/${spec.target}`
          : `${Math.floor(value)}/${spec.target}`;
      rows.push(`
        <div class="achievement${isDone ? ' done' : ''}">
          <div class="achievement-main">
            <b>${spec.label}</b>
            <span>${valueLabel}</span>
          </div>
          <div class="achievement-bar"><div class="achievement-fill" style="width:${pct}%"></div></div>
          <div class="achievement-reward">${isDone ? 'Đã mở khoá' : `+${spec.rp} RP${spec.cash > 0 ? ` · +$${spec.cash.toLocaleString('vi-VN')}` : ''}`}</div>
        </div>
      `);
    }
    this.achievementsBody.innerHTML = `
      <div class="progression-section-title">Đã mở khoá ${done}/${ACHIEVEMENTS.length}</div>
      <div class="progression-achievement-list">${rows.join('')}</div>
    `;
  }

  private renderDaily(state: ProgressionMessage): void {
    const rows: string[] = [];
    let complete = 0;
    for (const objective of state.daily) {
      const pct = objective.target > 0 ? Math.min(100, (objective.progress / objective.target) * 100) : 100;
      if (objective.progress >= objective.target) complete += 1;
      rows.push(`
        <div class="daily-objective${objective.progress >= objective.target ? ' done' : ''}">
          <div class="daily-main"><b>${objective.label}</b><span>${Math.floor(objective.progress)}/${objective.target}</span></div>
          <div class="daily-bar"><div class="daily-fill" style="width:${pct}%"></div></div>
        </div>
      `);
    }
    this.dailyBody.innerHTML = rows.join('');
    const allDone = complete >= state.daily.length && state.daily.length > 0;
    this.claimButton.disabled = state.dailyClaimed || !allDone;
    this.claimButton.textContent = state.dailyClaimed
      ? 'Đã nhận thưởng hôm nay'
      : allDone
        ? `Nhận ${PROGRESSION.dailyBonusRp} RP + $${PROGRESSION.dailyBonusCash.toLocaleString('vi-VN')}`
        : `Hoàn thành ${complete}/${state.daily.length} mục tiêu để nhận thưởng`;
  }
}
