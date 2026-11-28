import * as THREE from 'three';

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

export class Effects {
  private readonly tracers: TracerFx[] = [];
  private readonly glows: GlowFx[] = [];
  private readonly glowTexture: THREE.CanvasTexture;
  private beacon: THREE.Mesh | null = null;
  private beaconRing: THREE.Mesh | null = null;
  private eventBeacon: THREE.Mesh | null = null;
  private eventRing: THREE.Mesh | null = null;

  constructor(private readonly scene: THREE.Scene) {
    this.glowTexture = createGlowTexture();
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

  explode(x: number, y: number, z: number): void {
    this.glow(x, y + 0.6, z, 0xfff0a0, 2.4, 0.26);
    this.glow(x, y + 0.9, z, 0xff6e1a, 4.2, 0.48);
    this.glow(x, y + 1.4, z, 0x2d3036, 5.2, 0.95, THREE.NormalBlending);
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

  update(dt: number): void {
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
  }

  clear(): void {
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
  }
}
