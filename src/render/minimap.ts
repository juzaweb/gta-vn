export interface MinimapPlayer {
  x: number;
  z: number;
  self: boolean;
  dead: boolean;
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

const VIEW_RADIUS = 85;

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
  ): void {
    const ctx = this.ctx;
    const size = this.size;
    const half = size / 2;
    const scale = size / (VIEW_RADIUS * 2);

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
      if (Math.abs(vehicle.x - self.x) > VIEW_RADIUS || Math.abs(vehicle.z - self.z) > VIEW_RADIUS) {
        continue;
      }
      ctx.fillRect(vehicle.x - 1.4, vehicle.z - 1.4, 2.8, 2.8);
    }

    for (const player of players) {
      if (player.self) continue;
      if (Math.abs(player.x - self.x) > VIEW_RADIUS || Math.abs(player.z - self.z) > VIEW_RADIUS) {
        continue;
      }
      ctx.fillStyle = player.dead ? 'rgba(140, 145, 150, 0.6)' : '#e8503a';
      ctx.beginPath();
      ctx.arc(player.x, player.z, 2.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(10, 12, 16, 0.8)';
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }

    const sirenRed = Math.floor(performance.now() / 220) % 2 === 0;
    for (const cop of cops) {
      if (cop.dead) continue;
      if (Math.abs(cop.x - self.x) > VIEW_RADIUS || Math.abs(cop.z - self.z) > VIEW_RADIUS) {
        continue;
      }
      ctx.fillStyle = sirenRed ? '#ff3b30' : '#2f80ed';
      ctx.beginPath();
      ctx.arc(cop.x, cop.z, 2.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(10, 12, 16, 0.85)';
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }

    ctx.restore();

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
