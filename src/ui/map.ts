import { CLUSTER_HUBS } from '../../shared/city';
import type { CityLayout, PoiPoint } from '../../shared/city';

const CANVAS_SIZE = 1200;
const HUB_NAMES: Record<string, string> = {
  downtown: 'Trung Tâm',
  port: 'Cảng',
  mine: 'Mỏ',
  west: 'Thị Trấn Tây',
};

const POI_MARKERS: Record<PoiPoint['kind'], { color: string; label: string }> = {
  ammu: { color: '#e63946', label: 'A' },
  spray: { color: '#2f80ed', label: 'S' },
  customs: { color: '#9b5de5', label: '⚙' },
  robbery: { color: '#f0b429', label: '$' },
  delivery: { color: '#ff7b00', label: 'D' },
  safehouse: { color: '#4bd488', label: '⌂' },
  bank: { color: '#f5c518', label: 'B' },
  fence: { color: '#c084fc', label: 'F' },
  bounty: { color: '#ff4d3d', label: '$' },
  casino: { color: '#e879f9', label: 'C' },
  helipad: { color: '#f0b429', label: 'H' },
  taxi: { color: '#ffd166', label: 'T' },
};

const LANDMARK_COLOR = '#e6d7a8';

export interface WorldMapCallbacks {
  onClose(): void;
}

/**
 * Full-asteroid map on `M`: the same baked canvas as the minimap with pan,
 * light zoom and every POI, hub and landmark labelled.
 */
export class WorldMapUI {
  readonly root: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly hint: HTMLElement;
  private readonly layout: CityLayout;
  private readonly base: HTMLCanvasElement;
  private open = false;
  private zoom = 1;
  private panX = 0;
  private panY = 0;
  private selfX = 0;
  private selfZ = 0;
  private selfYaw = 0;
  private lastDraw = 0;
  private openedAt = 0;
  private dragging = false;
  private dragX = 0;
  private dragY = 0;
  private moved = false;
  private disposed = false;

  constructor(
    container: HTMLElement,
    layout: CityLayout,
    base: HTMLCanvasElement,
    private readonly callbacks: WorldMapCallbacks,
  ) {
    this.layout = layout;
    this.base = base;

    const root = document.createElement('div');
    root.className = 'map-overlay';
    root.innerHTML = /* html */ `
      <div class="map-card">
        <div class="map-header">
          <div>
            <div class="map-title">BẢN ĐỒ TIỂU HÀNH TINH</div>
            <div class="map-sub">Kéo để di chuyển · Cuộn để phóng to · M/Esc để đóng</div>
          </div>
          <div class="map-zoom" data-el="map-zoom">100%</div>
        </div>
        <canvas class="map-canvas" width="${CANVAS_SIZE}" height="${CANVAS_SIZE}"></canvas>
        <div class="map-hint" data-el="map-hint">Kéo bản đồ để xem các vùng</div>
      </div>
    `;
    container.appendChild(root);
    this.root = root;

    const canvas = root.querySelector('canvas.map-canvas');
    if (!(canvas instanceof HTMLCanvasElement)) throw new Error('Không tạo được bản đồ');
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D không khả dụng');
    this.ctx = ctx;
    const hint = root.querySelector('[data-el="map-hint"]');
    if (!(hint instanceof HTMLElement)) throw new Error('Không tạo được gợi ý bản đồ');
    this.hint = hint;

    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerUp);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    root.addEventListener('pointerdown', this.onBackdrop);
    window.addEventListener('keydown', this.onKeyDown);
  }

  private onBackdrop = (event: PointerEvent): void => {
    if (event.target === this.root) this.hide();
  };

  private onKeyDown = (event: KeyboardEvent): void => {
    if (!this.open) return;
    // The keydown that opened the map also reaches this listener; ignore it.
    if (performance.now() - this.openedAt < 160) return;
    if (event.code === 'Escape' || event.code === 'KeyM') {
      event.preventDefault();
      this.hide();
    }
  };

  private onPointerDown = (event: PointerEvent): void => {
    this.dragging = true;
    this.moved = false;
    this.dragX = event.clientX;
    this.dragY = event.clientY;
    this.canvas.setPointerCapture(event.pointerId);
  };

  private onPointerMove = (event: PointerEvent): void => {
    if (!this.dragging) return;
    const rect = this.canvas.getBoundingClientRect();
    const unit = CANVAS_SIZE / Math.max(1, rect.width);
    const dx = (event.clientX - this.dragX) * unit;
    const dy = (event.clientY - this.dragY) * unit;
    if (Math.abs(dx) + Math.abs(dy) < 1) return;
    this.moved = true;
    this.panX += dx;
    this.panY += dy;
    this.dragX = event.clientX;
    this.dragY = event.clientY;
    this.clampPan();
    this.draw();
  };

  private onPointerUp = (event: PointerEvent): void => {
    this.dragging = false;
    if (this.canvas.hasPointerCapture(event.pointerId)) {
      this.canvas.releasePointerCapture(event.pointerId);
    }
  };

  private onWheel = (event: WheelEvent): void => {
    if (!this.open) return;
    event.preventDefault();
    const next = this.zoom * (event.deltaY < 0 ? 1.15 : 1 / 1.15);
    this.zoom = Math.max(0.75, Math.min(4, next));
    this.clampPan();
    this.draw();
  };

  private clampPan(): void {
    const max = CANVAS_SIZE * 0.7;
    this.panX = Math.max(-max, Math.min(max, this.panX));
    this.panY = Math.max(-max, Math.min(max, this.panY));
  }

  isOpen(): boolean {
    return this.open;
  }

  show(x: number, z: number, yaw: number): void {
    this.selfX = x;
    this.selfZ = z;
    this.selfYaw = yaw;
    this.open = true;
    this.openedAt = performance.now();
    this.root.classList.add('visible');
    this.draw();
  }

  hide(): void {
    if (!this.open) return;
    this.open = false;
    this.root.classList.remove('visible');
    this.callbacks.onClose();
  }

  /** Refresh the player marker while the map stays open. */
  sync(x: number, z: number, yaw: number): void {
    this.selfX = x;
    this.selfZ = z;
    this.selfYaw = yaw;
    if (!this.open) return;
    const now = performance.now();
    if (now - this.lastDraw < 180) return;
    this.lastDraw = now;
    this.draw();
  }

  private worldToScreen(scale: number, x: number, z: number): { x: number; y: number } {
    return {
      x: CANVAS_SIZE / 2 + this.panX + x * scale,
      y: CANVAS_SIZE / 2 + this.panY + z * scale,
    };
  }

  private draw(): void {
    const ctx = this.ctx;
    const size = this.layout.size;
    const fit = CANVAS_SIZE / size;
    const scale = fit * this.zoom;

    ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    ctx.fillStyle = '#05080e';
    ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

    ctx.save();
    ctx.translate(CANVAS_SIZE / 2 + this.panX, CANVAS_SIZE / 2 + this.panY);
    ctx.scale(scale, scale);
    ctx.translate(-size / 2, -size / 2);
    ctx.drawImage(this.base, 0, 0, size, size);
    ctx.restore();

    // POIs: a small coloured disc with its service letter.
    for (const poi of this.layout.pois) {
      const marker = POI_MARKERS[poi.kind];
      const screen = this.worldToScreen(scale, poi.x, poi.z);
      ctx.fillStyle = marker.color;
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, this.zoom >= 2 ? 6 : 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(8, 10, 14, 0.9)';
      ctx.lineWidth = 1;
      ctx.stroke();
      if (this.zoom >= 1.6) {
        ctx.fillStyle = '#0c1016';
        ctx.font = 'bold 7px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(marker.label, screen.x, screen.y + 0.5);
      }
    }

    // Landmarks as small diamonds.
    for (const landmark of this.layout.landmarks) {
      const screen = this.worldToScreen(scale, landmark.x, landmark.z);
      ctx.save();
      ctx.translate(screen.x, screen.y);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = LANDMARK_COLOR;
      ctx.fillRect(-3.2, -3.2, 6.4, 6.4);
      ctx.restore();
    }

    // Content hubs, always labelled.
    for (const hub of CLUSTER_HUBS) {
      const screen = this.worldToScreen(scale, hub.x, hub.z);
      ctx.fillStyle = '#ffd166';
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#f2f4f8';
      ctx.font = 'bold 12px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(HUB_NAMES[hub.id] ?? hub.id, screen.x, screen.y + 7);
    }

    // Player heading arrow.
    const self = this.worldToScreen(scale, this.selfX, this.selfZ);
    ctx.save();
    ctx.translate(self.x, self.y);
    ctx.rotate(-this.selfYaw);
    ctx.fillStyle = '#f0b429';
    ctx.strokeStyle = 'rgba(10, 12, 16, 0.9)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, -11);
    ctx.lineTo(7, 8);
    ctx.lineTo(0, 4);
    ctx.lineTo(-7, 8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    this.hint.textContent = this.moved
      ? 'M/Esc để đóng · vị trí của bạn là mũi tên vàng'
      : 'Kéo bản đồ để xem các vùng · cuộn để phóng to';
    const zoomEl = this.root.querySelector('[data-el="map-zoom"]');
    if (zoomEl) zoomEl.textContent = `${Math.round(this.zoom * 100)}%`;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerUp);
    this.canvas.removeEventListener('wheel', this.onWheel);
    this.root.removeEventListener('pointerdown', this.onBackdrop);
    window.removeEventListener('keydown', this.onKeyDown);
    this.root.remove();
  }
}
