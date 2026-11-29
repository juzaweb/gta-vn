import type { PoiPoint } from '../../shared/city';
import type { BountySnapshot, FreemodeEventState, HeistSnapshot } from '../../shared/protocol';

export interface MinimapPlayer {
  x: number;
  z: number;
  self: boolean;
  dead: boolean;
  /** Gang emblem color, drawn as an outline around a teammate dot. */
  gangColor?: number;
}

export interface MinimapVehicle {
  x: number;
  z: number;
}

export interface MinimapCop {
  x: number;
  z: number;
  dead: boolean;
}

export interface MinimapMissionTarget {
  x: number;
  z: number;
  kind: 'robbery' | 'delivery';
}

export interface MinimapSafehouse {
  x: number;
  z: number;
  owned: boolean;
  shared: boolean;
  spawn: boolean;
}

const VIEW_RADIUS = 200;
const SAFEHOUSE_COLOR = '#4bd488';

function colorToCss(color: number): string {
  return `#${(color & 0xffffff).toString(16).padStart(6, '0')}`;
}

/** A chevron on the minimap rim pointing at an off-screen POI. */
function drawRimArrow(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cz: number,
  radius: number,
  dx: number,
  dz: number,
  color: string,
  px: number,
): void {
  const dist = Math.hypot(dx, dz);
  if (dist < 1e-4) return;
  const ex = cx + (dx / dist) * radius;
  const ez = cz + (dz / dist) * radius;
  const angle = Math.atan2(dz, dx);
  ctx.save();
  ctx.translate(ex, ez);
  ctx.rotate(angle);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(7 * px, 0);
  ctx.lineTo(-4 * px, 5 * px);
  ctx.lineTo(-1.5 * px, 0);
  ctx.lineTo(-4 * px, -5 * px);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(10, 12, 16, 0.9)';
  ctx.lineWidth = px;
  ctx.stroke();
  ctx.restore();
}

export class MinimapRenderer {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly size: number;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly base: HTMLCanvasElement,
    private readonly worldSize: number,
  ) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D không khả dụng');
    this.ctx = ctx;
    this.size = canvas.width;
  }

  draw(
    self: { x: number; z: number; yaw: number },
    players: MinimapPlayer[],
    vehicles: MinimapVehicle[],
    cops: MinimapCop[] = [],
    pois: readonly PoiPoint[] = [],
    missionTarget: MinimapMissionTarget | null = null,
    freemodeEvent: FreemodeEventState | null = null,
    safehouses: readonly MinimapSafehouse[] = [],
    heist: HeistSnapshot | null = null,
    bounties: readonly BountySnapshot[] = [],
  ): void {
    const ctx = this.ctx;
    const size = this.size;
    const half = size / 2;
    const scale = size / (VIEW_RADIUS * 2);
    // World units per screen pixel, so markers stay readable at 200 m radius.
    const px = 1 / scale;

    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.beginPath();
    ctx.arc(half, half, half - 2, 0, Math.PI * 2);
    ctx.clip();

    ctx.fillStyle = '#20262c';
    ctx.fillRect(0, 0, size, size);

    ctx.save();
    ctx.translate(half, half);
    ctx.scale(scale, scale);
    ctx.translate(-self.x, -self.z);
    const world = this.worldSize;
    ctx.drawImage(this.base, -world / 2, -world / 2, world, world);

    ctx.fillStyle = 'rgba(220, 226, 235, 0.75)';
    for (const vehicle of vehicles) {
      if (Math.hypot(vehicle.x - self.x, vehicle.z - self.z) > VIEW_RADIUS) continue;
      ctx.fillRect(vehicle.x - 1.4 * px, vehicle.z - 1.4 * px, 2.8 * px, 2.8 * px);
    }

    for (const poi of pois) {
      if (poi.kind === 'safehouse') continue;
      const color =
        poi.kind === 'ammu'
          ? '#e63946'
          : poi.kind === 'spray'
            ? '#2f80ed'
            : poi.kind === 'customs'
              ? '#9b5de5'
              : poi.kind === 'robbery'
                ? '#f0b429'
                : poi.kind === 'bank'
                  ? '#f5c518'
                  : poi.kind === 'fence'
                    ? '#c084fc'
                    : poi.kind === 'helipad'
                      ? '#f0b429'
                      : poi.kind === 'bounty'
                        ? '#ff4d3d'
                        : poi.kind === 'casino'
                          ? '#e879f9'
                          : poi.kind === 'taxi'
                            ? '#ffd166'
                            : '#ff7b00';
      const label =
        poi.kind === 'ammu'
          ? 'A'
          : poi.kind === 'spray'
            ? 'S'
            : poi.kind === 'customs'
              ? '⚙'
              : poi.kind === 'robbery'
                ? '$'
                : poi.kind === 'bank'
                  ? 'B'
                  : poi.kind === 'fence'
                    ? 'F'
                    : poi.kind === 'helipad'
                      ? 'H'
                      : poi.kind === 'bounty'
                        ? '$'
                        : poi.kind === 'casino'
                          ? 'C'
                          : poi.kind === 'taxi'
                            ? 'T'
                            : 'D';
      const dx = poi.x - self.x;
      const dz = poi.z - self.z;
      const dist = Math.hypot(dx, dz);
      if (dist > VIEW_RADIUS) {
        drawRimArrow(ctx, self.x, self.z, VIEW_RADIUS - 12 * px, dx, dz, color, px);
        continue;
      }
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(poi.x, poi.z, 5.2 * px, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(10, 12, 16, 0.9)';
      ctx.lineWidth = px;
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = `bold ${6.6 * px}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, poi.x, poi.z + 0.4 * px);
    }

    for (const player of players) {
      if (player.self) continue;
      const dx = player.x - self.x;
      const dz = player.z - self.z;
      const dist = Math.hypot(dx, dz);
      if (dist > VIEW_RADIUS) {
        // Gang mates stay visible from anywhere via a clamped rim marker.
        if (player.gangColor === undefined || player.dead) continue;
        const ratio = dist > 0.001 ? (VIEW_RADIUS - 5 * px) / dist : 0;
        const ex = self.x + dx * ratio;
        const ez = self.z + dz * ratio;
        ctx.fillStyle = colorToCss(player.gangColor);
        ctx.beginPath();
        ctx.arc(ex, ez, 3 * px, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(10, 12, 16, 0.85)';
        ctx.lineWidth = px;
        ctx.stroke();
        continue;
      }
      ctx.fillStyle = player.dead ? 'rgba(140, 145, 150, 0.6)' : '#e8503a';
      ctx.beginPath();
      ctx.arc(player.x, player.z, 2.8 * px, 0, Math.PI * 2);
      ctx.fill();
      if (player.gangColor !== undefined && !player.dead) {
        ctx.strokeStyle = colorToCss(player.gangColor);
        ctx.lineWidth = 1.6 * px;
        ctx.beginPath();
        ctx.arc(player.x, player.z, 4.6 * px, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(10, 12, 16, 0.8)';
      ctx.lineWidth = px;
      ctx.beginPath();
      ctx.arc(player.x, player.z, 2.8 * px, 0, Math.PI * 2);
      ctx.stroke();
    }

    for (const house of safehouses) {
      ctx.fillStyle = house.owned ? SAFEHOUSE_COLOR : house.shared ? '#8fe6b0' : '#7d8a95';
      const s = 5.4 * px;
      ctx.beginPath();
      ctx.moveTo(house.x, house.z - s);
      ctx.lineTo(house.x + s, house.z);
      ctx.lineTo(house.x + s * 0.62, house.z);
      ctx.lineTo(house.x + s * 0.62, house.z + s * 0.8);
      ctx.lineTo(house.x - s * 0.62, house.z + s * 0.8);
      ctx.lineTo(house.x - s * 0.62, house.z);
      ctx.lineTo(house.x - s, house.z);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(10, 12, 16, 0.9)';
      ctx.lineWidth = px;
      ctx.stroke();
      if (house.spawn) {
        ctx.strokeStyle = SAFEHOUSE_COLOR;
        ctx.lineWidth = 1.4 * px;
        ctx.beginPath();
        ctx.arc(house.x, house.z, s + 2.4 * px, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    const sirenRed = Math.floor(performance.now() / 220) % 2 === 0;
    for (const cop of cops) {
      if (cop.dead) continue;
      if (Math.hypot(cop.x - self.x, cop.z - self.z) > VIEW_RADIUS) continue;
      ctx.fillStyle = sirenRed ? '#ff3b30' : '#2f80ed';
      ctx.beginPath();
      ctx.arc(cop.x, cop.z, 3 * px, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(10, 12, 16, 0.85)';
      ctx.lineWidth = px;
      ctx.stroke();
    }

    if (freemodeEvent && freemodeEvent.radius) {
      ctx.strokeStyle =
        freemodeEvent.kind === 'turf' ? 'rgba(192, 132, 252, 0.85)' : 'rgba(56, 189, 248, 0.85)';
      ctx.fillStyle =
        freemodeEvent.kind === 'turf' ? 'rgba(192, 132, 252, 0.2)' : 'rgba(56, 189, 248, 0.18)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(freemodeEvent.x, freemodeEvent.z, freemodeEvent.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    if (heist) {
      ctx.strokeStyle = heist.stage === 'escape' ? 'rgba(192, 132, 252, 0.9)' : 'rgba(245, 197, 24, 0.9)';
      ctx.fillStyle =
        heist.stage === 'escape' ? 'rgba(192, 132, 252, 0.16)' : 'rgba(245, 197, 24, 0.16)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.arc(heist.x, heist.z, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
      if (heist.drop) {
        ctx.fillStyle = '#d4c07a';
        ctx.beginPath();
        ctx.arc(heist.drop.x, heist.drop.z, 2.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(10, 12, 16, 0.85)';
        ctx.lineWidth = 0.8;
        ctx.stroke();
        ctx.fillStyle = '#0c1016';
        ctx.font = 'bold 4.6px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('$', heist.drop.x, heist.drop.z + 0.2);
      }
    }

    ctx.restore();

    if (freemodeEvent) {
      const dx = freemodeEvent.x - self.x;
      const dz = freemodeEvent.z - self.z;
      const dist = Math.hypot(dx, dz);
      const clamped = Math.min(dist, VIEW_RADIUS - 7);
      const ratio = dist > 0.001 ? clamped / dist : 0;
      const ex = half + dx * ratio * scale;
      const ey = half + dz * ratio * scale;
      const color =
        freemodeEvent.kind === 'armored_truck'
          ? '#56d98a'
          : freemodeEvent.kind === 'race'
            ? '#38bdf8'
            : '#c084fc';
      const icon =
        freemodeEvent.kind === 'armored_truck' ? '$' : freemodeEvent.kind === 'race' ? '⚑' : '★';
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(ex, ey, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#0c1016';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = '#0c1016';
      ctx.font = 'bold 8.5px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(icon, ex, ey + 0.5);
    }

    if (missionTarget) {
      const dx = missionTarget.x - self.x;
      const dz = missionTarget.z - self.z;
      const dist = Math.hypot(dx, dz);
      const clamped = Math.min(dist, VIEW_RADIUS - 6);
      const ratio = dist > 0.001 ? clamped / dist : 0;
      const mx = half + dx * ratio * scale;
      const my = half + dz * ratio * scale;
      ctx.fillStyle = missionTarget.kind === 'delivery' ? '#ff9f1c' : '#f0b429';
      ctx.beginPath();
      ctx.arc(mx, my, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#11161d';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    if (heist) {
      const dx = heist.x - self.x;
      const dz = heist.z - self.z;
      const dist = Math.hypot(dx, dz);
      const clamped = Math.min(dist, VIEW_RADIUS - 7);
      const ratio = dist > 0.001 ? clamped / dist : 0;
      const hx = half + dx * ratio * scale;
      const hy = half + dz * ratio * scale;
      ctx.fillStyle = heist.stage === 'escape' ? '#c084fc' : '#f5c518';
      ctx.beginPath();
      ctx.arc(hx, hy, 6.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#0c1016';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = '#0c1016';
      ctx.font = 'bold 8px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(heist.stage === 'escape' ? 'F' : 'V', hx, hy + 0.5);
    }

    const blink = Math.floor(performance.now() / 400) % 2 === 0;
    for (const bounty of bounties) {
      const dx = bounty.x - self.x;
      const dz = bounty.z - self.z;
      const dist = Math.hypot(dx, dz);
      const outside = dist > VIEW_RADIUS;
      // Bounties blink so the marker reads as a hunt, unless it is your own contract.
      if (!outside && !bounty.mine && !blink) continue;
      const clamped = Math.min(dist, VIEW_RADIUS - 8);
      const ratio = dist > 0.001 ? clamped / dist : 0;
      const mx = half + dx * ratio * scale;
      const my = half + dz * ratio * scale;
      ctx.fillStyle = bounty.mine ? '#ffd166' : '#ff4d3d';
      ctx.beginPath();
      ctx.arc(mx, my, outside ? 4.6 : 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#0c1016';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      if (outside) continue;
      ctx.fillStyle = '#0c1016';
      ctx.font = 'bold 6.4px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('$', mx, my + 0.2);
    }

    ctx.save();
    ctx.translate(half, half);
    ctx.rotate(-self.yaw);
    ctx.fillStyle = '#f0b429';
    ctx.strokeStyle = 'rgba(12, 14, 18, 0.85)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(0, -9);
    ctx.lineTo(6.4, 7);
    ctx.lineTo(0, 3.6);
    ctx.lineTo(-6.4, 7);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    ctx.restore();

    ctx.strokeStyle = 'rgba(240, 180, 41, 0.5)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(half, half, half - 2, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = 'rgba(240, 240, 235, 0.85)';
    ctx.font = 'bold 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('B', half, 14);
  }
}
