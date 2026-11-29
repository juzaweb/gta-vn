import * as THREE from 'three';
import { GRENADE } from '../../shared/config';
import type { GrenadeRow } from '../../shared/protocol';

interface TracerFx {
  line: THREE.Line;
  geometry: THREE.BufferGeometry;
  material: THREE.LineBasicMaterial;
  life: number;
  maxLife: number;
}

interface GlowFx {
  sprite: THREE.Sprite;
  material: THREE.SpriteMaterial;
  life: number;
  maxLife: number;
}

interface ShockwaveFx {
  mesh: THREE.Mesh;
  geometry: THREE.RingGeometry;
  material: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
}

interface GrenadeFx {
  group: THREE.Group;
  led: THREE.Mesh;
}

function createGlowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    gradient.addColorStop(0, 'rgba(255,255,255,1)');
    gradient.addColorStop(0.35, 'rgba(255,255,255,0.75)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 64, 64);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const RAIN_COUNT = 650;
const RAIN_RADIUS = 17;
const RAIN_HEIGHT = 24;

function createRainTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 16;
  canvas.height = 48;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 16, 48);
    const gradient = ctx.createLinearGradient(0, 0, 0, 48);
    gradient.addColorStop(0, 'rgba(200, 224, 255, 0)');
    gradient.addColorStop(0.25, 'rgba(200, 224, 255, 0.85)');
    gradient.addColorStop(1, 'rgba(200, 224, 255, 0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(6, 0, 4, 48);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** One `Points` cloud of rain drops that wraps inside a box around the player. */
class RainSystem {
  private readonly points: THREE.Points;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.PointsMaterial;
  private readonly positions: Float32Array;
  private readonly speeds: Float32Array;
  private enabled = false;

  constructor(scene: THREE.Scene) {
    this.positions = new Float32Array(RAIN_COUNT * 3);
    this.speeds = new Float32Array(RAIN_COUNT);
    for (let i = 0; i < RAIN_COUNT; i++) {
      this.positions[i * 3] = (Math.random() * 2 - 1) * RAIN_RADIUS;
      this.positions[i * 3 + 1] = Math.random() * RAIN_HEIGHT;
      this.positions[i * 3 + 2] = (Math.random() * 2 - 1) * RAIN_RADIUS;
      this.speeds[i] = 17 + Math.random() * 11;
    }
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.material = new THREE.PointsMaterial({
      map: createRainTexture(),
      color: 0xcfe0f4,
      size: 0.5,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.visible = false;
    scene.add(this.points);
  }

  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    this.points.visible = enabled;
  }

  update(dt: number, x: number, z: number): void {
    if (!this.enabled) return;
    for (let i = 0; i < RAIN_COUNT; i++) {
      const y = i * 3 + 1;
      this.positions[y] -= this.speeds[i] * dt;
      if (this.positions[y] < 0) this.positions[y] += RAIN_HEIGHT;
    }
    this.points.position.set(x, 0, z);
    (this.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }
}

export class Effects {
  private readonly tracers: TracerFx[] = [];
  private readonly glows: GlowFx[] = [];
  private readonly waves: ShockwaveFx[] = [];
  private readonly glowTexture: THREE.CanvasTexture;
  private readonly rain: RainSystem;
  private readonly grenadeVisuals = new Map<number, GrenadeFx>();
  private readonly grenadeShellGeometry: THREE.SphereGeometry;
  private readonly grenadeLedGeometry: THREE.SphereGeometry;
  private readonly grenadeShellMaterial: THREE.MeshStandardMaterial;
  private readonly grenadeLedMaterial: THREE.MeshBasicMaterial;
  private grenadeTime = 0;
  private beacon: THREE.Mesh | null = null;
  private beaconRing: THREE.Mesh | null = null;
  private eventBeacon: THREE.Mesh | null = null;
  private eventRing: THREE.Mesh | null = null;
  private heistBeacon: THREE.Mesh | null = null;
  private heistRing: THREE.Mesh | null = null;
  private bountyBeacon: THREE.Mesh | null = null;
  private bountyRing: THREE.Mesh | null = null;
  private jackpotBeacon: THREE.Mesh | null = null;
  private jackpotRing: THREE.Mesh | null = null;
  private jackpotLife = 0;

  constructor(private readonly scene: THREE.Scene) {
    this.glowTexture = createGlowTexture();
    this.rain = new RainSystem(scene);
    this.grenadeShellGeometry = new THREE.SphereGeometry(0.13, 10, 8);
    this.grenadeLedGeometry = new THREE.SphereGeometry(0.045, 6, 5);
    this.grenadeShellMaterial = new THREE.MeshStandardMaterial({
      color: 0x3f4a2a,
      roughness: 0.7,
      metalness: 0.15,
    });
    this.grenadeLedMaterial = new THREE.MeshBasicMaterial({ color: 0xff2d2d });
  }

  syncGrenades(rows: readonly GrenadeRow[], dt: number): void {
    this.grenadeTime += dt;
    const seen = new Set<number>();
    for (const row of rows) {
      const id = row[0];
      seen.add(id);
      let fx = this.grenadeVisuals.get(id);
      if (!fx) {
        const group = new THREE.Group();
        const shell = new THREE.Mesh(this.grenadeShellGeometry, this.grenadeShellMaterial);
        shell.castShadow = true;
        const led = new THREE.Mesh(this.grenadeLedGeometry, this.grenadeLedMaterial);
        led.position.set(0, 0.11, 0);
        group.add(shell, led);
        this.scene.add(group);
        fx = { group, led };
        this.grenadeVisuals.set(id, fx);
      }
      fx.group.position.set(row[1], row[2], row[3]);
      fx.group.rotation.x += dt * 7;
      fx.group.rotation.z += dt * 4;
      const blinkRate = row[4] < 1 ? 16 : 6;
      fx.led.visible = Math.floor(this.grenadeTime * blinkRate + id) % 2 === 0;
    }
    for (const [id, fx] of this.grenadeVisuals) {
      if (seen.has(id)) continue;
      this.scene.remove(fx.group);
      this.grenadeVisuals.delete(id);
    }
  }

  setRain(enabled: boolean): void {
    this.rain.setEnabled(enabled);
  }

  setMissionBeacon(target: { x: number; z: number; color: number } | null): void {
    if (!target) {
      if (this.beacon) this.beacon.visible = false;
      if (this.beaconRing) this.beaconRing.visible = false;
      return;
    }
    if (!this.beacon) {
      const geo = new THREE.CylinderGeometry(0.45, 0.7, 45, 12, 1, true);
      const mat = new THREE.MeshBasicMaterial({
        color: target.color,
        transparent: true,
        opacity: 0.28,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      this.beacon = new THREE.Mesh(geo, mat);
      this.scene.add(this.beacon);

      const ringGeo = new THREE.RingGeometry(3.8, 4.4, 28);
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({
        color: target.color,
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      this.beaconRing = new THREE.Mesh(ringGeo, ringMat);
      this.scene.add(this.beaconRing);
    }
    this.beacon.visible = true;
    this.beacon.position.set(target.x, 22.5, target.z);
    (this.beacon.material as THREE.MeshBasicMaterial).color.setHex(target.color);
    if (this.beaconRing) {
      this.beaconRing.visible = true;
      this.beaconRing.position.set(target.x, 0.08, target.z);
      (this.beaconRing.material as THREE.MeshBasicMaterial).color.setHex(target.color);
    }
  }

  setEventBeacon(target: { x: number; z: number; color: number; radius?: number } | null): void {
    if (!target) {
      if (this.eventBeacon) this.eventBeacon.visible = false;
      if (this.eventRing) this.eventRing.visible = false;
      return;
    }
    if (!this.eventBeacon) {
      const geo = new THREE.CylinderGeometry(0.6, 0.95, 55, 16, 1, true);
      const mat = new THREE.MeshBasicMaterial({
        color: target.color,
        transparent: true,
        opacity: 0.26,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      this.eventBeacon = new THREE.Mesh(geo, mat);
      this.scene.add(this.eventBeacon);

      const ringGeo = new THREE.RingGeometry(0.9, 1.0, 36);
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({
        color: target.color,
        transparent: true,
        opacity: 0.8,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      this.eventRing = new THREE.Mesh(ringGeo, ringMat);
      this.scene.add(this.eventRing);
    }
    const radius = target.radius ?? 6;
    this.eventBeacon.visible = true;
    this.eventBeacon.position.set(target.x, 27.5, target.z);
    (this.eventBeacon.material as THREE.MeshBasicMaterial).color.setHex(target.color);
    if (this.eventRing) {
      this.eventRing.visible = true;
      this.eventRing.position.set(target.x, 0.09, target.z);
      this.eventRing.scale.set(radius, 1, radius);
      (this.eventRing.material as THREE.MeshBasicMaterial).color.setHex(target.color);
    }
  }

  setHeistBeacon(target: { x: number; z: number; color: number } | null): void {
    if (!target) {
      if (this.heistBeacon) this.heistBeacon.visible = false;
      if (this.heistRing) this.heistRing.visible = false;
      return;
    }
    if (!this.heistBeacon) {
      const geo = new THREE.CylinderGeometry(0.5, 0.8, 50, 14, 1, true);
      const mat = new THREE.MeshBasicMaterial({
        color: target.color,
        transparent: true,
        opacity: 0.3,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      this.heistBeacon = new THREE.Mesh(geo, mat);
      this.scene.add(this.heistBeacon);

      const ringGeo = new THREE.RingGeometry(4.6, 5.2, 32);
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({
        color: target.color,
        transparent: true,
        opacity: 0.8,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      this.heistRing = new THREE.Mesh(ringGeo, ringMat);
      this.scene.add(this.heistRing);
    }
    this.heistBeacon.visible = true;
    this.heistBeacon.position.set(target.x, 25, target.z);
    (this.heistBeacon.material as THREE.MeshBasicMaterial).color.setHex(target.color);
    if (this.heistRing) {
      this.heistRing.visible = true;
      this.heistRing.position.set(target.x, 0.1, target.z);
      (this.heistRing.material as THREE.MeshBasicMaterial).color.setHex(target.color);
    }
  }

  /** Small pulsing light column over a player with money on their head. */
  setBountyBeacon(target: { x: number; z: number } | null): void {
    if (!target) {
      if (this.bountyBeacon) this.bountyBeacon.visible = false;
      if (this.bountyRing) this.bountyRing.visible = false;
      return;
    }
    if (!this.bountyBeacon) {
      const geo = new THREE.CylinderGeometry(0.32, 0.55, 16, 10, 1, true);
      const mat = new THREE.MeshBasicMaterial({
        color: 0xff4d3d,
        transparent: true,
        opacity: 0.32,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      this.bountyBeacon = new THREE.Mesh(geo, mat);
      this.scene.add(this.bountyBeacon);

      const ringGeo = new THREE.RingGeometry(1.5, 1.9, 26);
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xff4d3d,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      this.bountyRing = new THREE.Mesh(ringGeo, ringMat);
      this.scene.add(this.bountyRing);
    }
    this.bountyBeacon.visible = true;
    this.bountyBeacon.position.set(target.x, 8, target.z);
    if (this.bountyRing) {
      this.bountyRing.visible = true;
      this.bountyRing.position.set(target.x, 0.12, target.z);
    }
  }

  /** Short pink beacon over the casino after a jackpot win. */
  jackpot(x: number, z: number): void {
    if (!this.jackpotBeacon) {
      const geo = new THREE.CylinderGeometry(0.7, 1.1, 40, 16, 1, true);
      const mat = new THREE.MeshBasicMaterial({
        color: 0xe879f9,
        transparent: true,
        opacity: 0.28,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      this.jackpotBeacon = new THREE.Mesh(geo, mat);
      this.scene.add(this.jackpotBeacon);

      const ringGeo = new THREE.RingGeometry(5.2, 6.2, 36);
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xe879f9,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      this.jackpotRing = new THREE.Mesh(ringGeo, ringMat);
      this.scene.add(this.jackpotRing);
    }
    this.jackpotLife = 4;
    this.jackpotBeacon.visible = true;
    this.jackpotBeacon.position.set(x, 20, z);
    if (this.jackpotRing) {
      this.jackpotRing.visible = true;
      this.jackpotRing.position.set(x, 0.1, z);
    }
  }

  tracer(from: { x: number; y: number; z: number }, to: { x: number; y: number; z: number }): void {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([from.x, from.y, from.z, to.x, to.y, to.z], 3),
    );
    const material = new THREE.LineBasicMaterial({
      color: 0xffe1a0,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const line = new THREE.Line(geometry, material);
    line.frustumCulled = false;
    this.scene.add(line);
    this.tracers.push({ line, geometry, material, life: 0.08, maxLife: 0.08 });
  }

  muzzle(x: number, y: number, z: number): void {
    this.glow(x, y, z, 0xffcf72, 0.75, 0.055);
  }

  impact(x: number, y: number, z: number, blood = false): void {
    this.glow(x, y, z, blood ? 0xc21f1f : 0xffb46b, blood ? 0.7 : 0.45, blood ? 0.28 : 0.16);
  }

  smoke(x: number, y: number, z: number): void {
    this.glow(x, y, z, 0x3b3f46, 0.95, 0.55, THREE.NormalBlending);
  }

  flame(x: number, y: number, z: number): void {
    this.glow(x, y, z, 0xff6b1a, 0.85, 0.24);
  }

  /** Blue-white puff behind the exhaust while nitro is burning. */
  nitroFlame(x: number, y: number, z: number): void {
    this.glow(x, y, z, 0x8fe8ff, 0.55, 0.14);
  }

  explode(x: number, y: number, z: number): void {
    this.glow(x, y + 0.6, z, 0xfff0a0, 2.4, 0.26);
    this.glow(x, y + 0.9, z, 0xff6e1a, 4.2, 0.48);
    this.glow(x, y + 1.4, z, 0x2d3036, 5.2, 0.95, THREE.NormalBlending);
    this.shockwave(x, y, z);
  }

  private shockwave(x: number, y: number, z: number): void {
    const geometry = new THREE.RingGeometry(0.9, 1.0, 36);
    geometry.rotateX(-Math.PI / 2);
    const material = new THREE.MeshBasicMaterial({
      color: 0xffc46b,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y + 0.08, z);
    this.scene.add(mesh);
    this.waves.push({ mesh, geometry, material, life: 0.5, maxLife: 0.5 });
  }

  private glow(
    x: number,
    y: number,
    z: number,
    color: number,
    scale: number,
    duration: number,
    blending: THREE.Blending = THREE.AdditiveBlending,
  ): void {
    const material = new THREE.SpriteMaterial({
      map: this.glowTexture,
      color,
      transparent: true,
      opacity: 1,
      blending,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(material);
    sprite.position.set(x, y, z);
    sprite.scale.setScalar(scale);
    this.scene.add(sprite);
    this.glows.push({ sprite, material, life: duration, maxLife: duration });
  }

  update(dt: number, focus?: { x: number; z: number }): void {
    if (focus) this.rain.update(dt, focus.x, focus.z);
    if (this.jackpotLife > 0) {
      this.jackpotLife = Math.max(0, this.jackpotLife - dt);
      const pulse = 0.18 + Math.abs(Math.sin(this.jackpotLife * 6)) * 0.22;
      if (this.jackpotBeacon) {
        (this.jackpotBeacon.material as THREE.MeshBasicMaterial).opacity = pulse;
        this.jackpotBeacon.visible = this.jackpotLife > 0;
      }
      if (this.jackpotRing) {
        (this.jackpotRing.material as THREE.MeshBasicMaterial).opacity = pulse + 0.45;
        this.jackpotRing.visible = this.jackpotLife > 0;
      }
    }
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const fx = this.tracers[i];
      fx.life -= dt;
      fx.material.opacity = Math.max(0, fx.life / fx.maxLife) * 0.95;
      if (fx.life <= 0) {
        this.scene.remove(fx.line);
        fx.geometry.dispose();
        fx.material.dispose();
        this.tracers.splice(i, 1);
      }
    }

    for (let i = this.glows.length - 1; i >= 0; i--) {
      const fx = this.glows[i];
      fx.life -= dt;
      const t = Math.max(0, fx.life / fx.maxLife);
      fx.material.opacity = t;
      fx.sprite.scale.setScalar(fx.sprite.scale.x + dt * 0.8);
      if (fx.life <= 0) {
        this.scene.remove(fx.sprite);
        fx.material.dispose();
        this.glows.splice(i, 1);
      }
    }

    for (let i = this.waves.length - 1; i >= 0; i--) {
      const wave = this.waves[i];
      wave.life -= dt;
      const t = 1 - Math.max(0, wave.life / wave.maxLife);
      wave.mesh.scale.setScalar(1 + t * GRENADE.radius);
      wave.material.opacity = Math.max(0, wave.life / wave.maxLife) * 0.85;
      if (wave.life <= 0) {
        this.scene.remove(wave.mesh);
        wave.geometry.dispose();
        wave.material.dispose();
        this.waves.splice(i, 1);
      }
    }
  }

  clear(): void {
    this.rain.setEnabled(false);
    for (const fx of this.tracers) {
      this.scene.remove(fx.line);
      fx.geometry.dispose();
      fx.material.dispose();
    }
    for (const fx of this.glows) {
      this.scene.remove(fx.sprite);
      fx.material.dispose();
    }
    this.tracers.length = 0;
    this.glows.length = 0;
    for (const wave of this.waves) {
      this.scene.remove(wave.mesh);
      wave.geometry.dispose();
      wave.material.dispose();
    }
    this.waves.length = 0;
    for (const fx of this.grenadeVisuals.values()) this.scene.remove(fx.group);
    this.grenadeVisuals.clear();
    this.grenadeShellGeometry.dispose();
    this.grenadeLedGeometry.dispose();
    this.grenadeShellMaterial.dispose();
    this.grenadeLedMaterial.dispose();
    if (this.beacon) {
      this.scene.remove(this.beacon);
      this.beacon.geometry.dispose();
      (this.beacon.material as THREE.Material).dispose();
      this.beacon = null;
    }
    if (this.beaconRing) {
      this.scene.remove(this.beaconRing);
      this.beaconRing.geometry.dispose();
      (this.beaconRing.material as THREE.Material).dispose();
      this.beaconRing = null;
    }
    if (this.heistBeacon) {
      this.scene.remove(this.heistBeacon);
      this.heistBeacon.geometry.dispose();
      (this.heistBeacon.material as THREE.Material).dispose();
      this.heistBeacon = null;
    }
    if (this.heistRing) {
      this.scene.remove(this.heistRing);
      this.heistRing.geometry.dispose();
      (this.heistRing.material as THREE.Material).dispose();
      this.heistRing = null;
    }
    if (this.bountyBeacon) {
      this.scene.remove(this.bountyBeacon);
      this.bountyBeacon.geometry.dispose();
      (this.bountyBeacon.material as THREE.Material).dispose();
      this.bountyBeacon = null;
    }
    if (this.bountyRing) {
      this.scene.remove(this.bountyRing);
      this.bountyRing.geometry.dispose();
      (this.bountyRing.material as THREE.Material).dispose();
      this.bountyRing = null;
    }
    if (this.jackpotBeacon) {
      this.scene.remove(this.jackpotBeacon);
      this.jackpotBeacon.geometry.dispose();
      (this.jackpotBeacon.material as THREE.Material).dispose();
      this.jackpotBeacon = null;
    }
    if (this.jackpotRing) {
      this.scene.remove(this.jackpotRing);
      this.jackpotRing.geometry.dispose();
      (this.jackpotRing.material as THREE.Material).dispose();
      this.jackpotRing = null;
    }
    this.jackpotLife = 0;
  }
}
