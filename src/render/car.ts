import * as THREE from 'three';
import { NEON_COLORS, VEHICLES } from '../../shared/config';
import type { VehicleType } from '../../shared/config';

const NITRO_FLAME_COLOR = 0x66d9ff;

export class CarVisual {
  readonly group = new THREE.Group();
  private readonly wheels: THREE.Mesh[] = [];
  private readonly disposables: Array<THREE.BufferGeometry | THREE.Material> = [];
  private readonly wheelRadius: number;
  private sirenRed: THREE.MeshStandardMaterial | null = null;
  private sirenBlue: THREE.MeshStandardMaterial | null = null;
  private headlightMaterial: THREE.MeshStandardMaterial | null = null;
  private beamMaterial: THREE.MeshBasicMaterial | null = null;
  private readonly beams: THREE.Mesh[] = [];
  private neonMaterial: THREE.MeshBasicMaterial | null = null;
  private neonPlate: THREE.Mesh | null = null;
  private readonly flames: THREE.Mesh[] = [];
  private flameMaterial: THREE.MeshBasicMaterial | null = null;
  private lightsOn = false;
  private readonly bodyMaterial: THREE.MeshStandardMaterial;
  private readonly type: VehicleType;
  private colorSeed: number;
  private originalColor: number;
  private wrecked = false;
  private neonIndex = 0;
  private flamePhase = 0;

  constructor(type: VehicleType, colorSeed: number) {
    this.type = type;
    this.colorSeed = colorSeed;
    const spec = VEHICLES[type];
    const color = spec.colors[Math.abs(colorSeed) % spec.colors.length];
    this.originalColor = color;
    const bodyMaterial = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.45,
      metalness: 0.35,
    });
    this.bodyMaterial = bodyMaterial;
    const glassMaterial = new THREE.MeshStandardMaterial({
      color: 0x1b2733,
      roughness: 0.15,
      metalness: 0.65,
    });
    const darkMaterial = new THREE.MeshStandardMaterial({ color: 0x1c1f24, roughness: 0.9 });
    this.disposables.push(bodyMaterial, glassMaterial, darkMaterial);

    this.wheelRadius = type === 'truck' ? 0.42 : type === 'sport' ? 0.3 : 0.33;
    const wheelRadius = this.wheelRadius;
    const chassisHeight = spec.height * 0.5;
    const chassisY = wheelRadius + chassisHeight / 2 - 0.08;

    const chassis = new THREE.Mesh(
      this.geometry(new THREE.BoxGeometry(spec.width, chassisHeight, spec.length)),
      bodyMaterial,
    );
    chassis.position.y = chassisY;
    chassis.castShadow = true;
    chassis.receiveShadow = true;
    this.group.add(chassis);

    if (type === 'truck') {
      const cabinGeometry = new THREE.BoxGeometry(spec.width * 0.94, spec.height * 0.46, spec.length * 0.28);
      const cabin = new THREE.Mesh(this.geometry(cabinGeometry), bodyMaterial);
      cabin.position.set(0, chassisY + chassisHeight / 2 + spec.height * 0.23, -spec.length * 0.3);
      cabin.castShadow = true;
      this.group.add(cabin);

      const windshield = new THREE.Mesh(
        this.geometry(new THREE.BoxGeometry(spec.width * 0.8, spec.height * 0.24, 0.08)),
        glassMaterial,
      );
      windshield.position.set(0, chassisY + chassisHeight / 2 + spec.height * 0.28, -spec.length * 0.42);
      this.group.add(windshield);

      const cargo = new THREE.Mesh(
        this.geometry(new THREE.BoxGeometry(spec.width * 0.98, spec.height * 0.62, spec.length * 0.5)),
        new THREE.MeshStandardMaterial({ color: 0x9a9c93, roughness: 0.8 }),
      );
      cargo.position.set(0, chassisY + chassisHeight / 2 + spec.height * 0.3, spec.length * 0.2);
      cargo.castShadow = true;
      cargo.receiveShadow = true;
      this.group.add(cargo);
    } else {
      const cabinHeight = spec.height * (type === 'sport' ? 0.34 : 0.42);
      const cabinLength = spec.length * (type === 'sport' ? 0.4 : 0.46);
      const cabin = new THREE.Mesh(
        this.geometry(new THREE.BoxGeometry(spec.width * 0.84, cabinHeight, cabinLength)),
        bodyMaterial,
      );
      cabin.position.set(0, chassisY + chassisHeight / 2 + cabinHeight / 2 - 0.02, spec.length * 0.04);
      cabin.castShadow = true;
      this.group.add(cabin);

      const windshield = new THREE.Mesh(
        this.geometry(new THREE.BoxGeometry(spec.width * 0.74, cabinHeight * 0.66, 0.06)),
        glassMaterial,
      );
      windshield.position.set(
        0,
        cabin.position.y + cabinHeight * 0.04,
        cabin.position.z - cabinLength / 2 + 0.02,
      );
      this.group.add(windshield);

      if (type === 'police') {
        const doorWhite = new THREE.MeshStandardMaterial({ color: 0xeef2f7, roughness: 0.45 });
        const doorPanel = new THREE.Mesh(
          this.geometry(new THREE.BoxGeometry(spec.width + 0.02, chassisHeight * 0.85, spec.length * 0.42)),
          doorWhite,
        );
        doorPanel.position.set(0, chassisY + 0.02, spec.length * 0.03);
        const roofWhite = new THREE.Mesh(
          this.geometry(new THREE.BoxGeometry(spec.width * 0.82, 0.05, cabinLength * 0.92)),
          doorWhite,
        );
        roofWhite.position.set(0, cabin.position.y + cabinHeight / 2 + 0.02, cabin.position.z);

        this.sirenRed = new THREE.MeshStandardMaterial({
          color: 0xff2a2a,
          emissive: 0xff2a2a,
          emissiveIntensity: 0.2,
          roughness: 0.3,
        });
        this.sirenBlue = new THREE.MeshStandardMaterial({
          color: 0x2a88ff,
          emissive: 0x2a88ff,
          emissiveIntensity: 0.2,
          roughness: 0.3,
        });
        this.disposables.push(doorWhite, this.sirenRed, this.sirenBlue);

        const barY = cabin.position.y + cabinHeight / 2 + 0.09;
        const barRed = new THREE.Mesh(
          this.geometry(new THREE.BoxGeometry(spec.width * 0.3, 0.1, 0.22)),
          this.sirenRed,
        );
        barRed.position.set(-spec.width * 0.18, barY, cabin.position.z);
        const barBlue = new THREE.Mesh(
          this.geometry(new THREE.BoxGeometry(spec.width * 0.3, 0.1, 0.22)),
          this.sirenBlue,
        );
        barBlue.position.set(spec.width * 0.18, barY, cabin.position.z);
        this.group.add(doorPanel, roofWhite, barRed, barBlue);
      }
    }

    const lightMaterial = new THREE.MeshStandardMaterial({
      color: 0xfff2c0,
      emissive: 0xffe6a0,
      emissiveIntensity: 1.2,
      roughness: 0.4,
    });
    this.headlightMaterial = lightMaterial;
    const tailMaterial = new THREE.MeshStandardMaterial({
      color: 0xd23b2f,
      emissive: 0x8a120c,
      emissiveIntensity: 0.8,
      roughness: 0.5,
    });
    this.disposables.push(lightMaterial, tailMaterial);

    for (const side of [-1, 1]) {
      const headlight = new THREE.Mesh(
        this.geometry(new THREE.BoxGeometry(spec.width * 0.2, 0.14, 0.06)),
        lightMaterial,
      );
      headlight.position.set(
        side * spec.width * 0.32,
        chassisY + 0.05,
        -spec.length / 2 - 0.01,
      );
      this.group.add(headlight);

      const taillight = new THREE.Mesh(
        this.geometry(new THREE.BoxGeometry(spec.width * 0.18, 0.12, 0.05)),
        tailMaterial,
      );
      taillight.position.set(side * spec.width * 0.33, chassisY + 0.06, spec.length / 2 + 0.01);
      this.group.add(taillight);
    }

    const wheelGeometry = this.geometry(
      new THREE.CylinderGeometry(wheelRadius, wheelRadius, 0.26, 12),
    );
    wheelGeometry.rotateZ(Math.PI / 2);
    const wheelMaterial = new THREE.MeshStandardMaterial({ color: 0x15181c, roughness: 0.95 });
    this.disposables.push(wheelMaterial);

    const baseY = wheelRadius;
    const axleZ = spec.length * 0.32;
    for (const x of [-1, 1]) {
      for (const z of [-1, 1]) {
        const wheel = new THREE.Mesh(wheelGeometry, wheelMaterial);
        wheel.position.set(x * (spec.width / 2 - 0.03), baseY, z * axleZ);
        wheel.castShadow = true;
        this.group.add(wheel);
        this.wheels.push(wheel);
      }
    }

    this.group.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });

    const beamHeight = 8.5;
    const beamMaterial = new THREE.MeshBasicMaterial({
      color: 0xfff1c2,
      transparent: true,
      opacity: 0.15,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    this.beamMaterial = beamMaterial;
    this.disposables.push(beamMaterial);
    for (const side of [-1, 1]) {
      const beamGeometry = new THREE.ConeGeometry(
        spec.width * 0.55,
        beamHeight,
        12,
        1,
        true,
      );
      beamGeometry.rotateX(Math.PI / 2);
      this.disposables.push(beamGeometry);
      const beam = new THREE.Mesh(beamGeometry, beamMaterial);
      beam.position.set(
        side * spec.width * 0.32,
        chassisY + 0.04,
        -spec.length / 2 - beamHeight / 2 + 0.2,
      );
      beam.castShadow = false;
      beam.receiveShadow = false;
      beam.visible = false;
      this.beams.push(beam);
      this.group.add(beam);
    }

    const neonMaterial = new THREE.MeshBasicMaterial({
      color: NEON_COLORS[0],
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    this.neonMaterial = neonMaterial;
    this.disposables.push(neonMaterial);
    const neonPlate = new THREE.Mesh(
      this.geometry(new THREE.PlaneGeometry(spec.width * 1.5, spec.length * 1.05)),
      neonMaterial,
    );
    neonPlate.rotation.x = -Math.PI / 2;
    neonPlate.position.y = 0.05;
    neonPlate.visible = false;
    this.neonPlate = neonPlate;
    this.group.add(neonPlate);

    const flameMaterial = new THREE.MeshBasicMaterial({
      color: NITRO_FLAME_COLOR,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    this.flameMaterial = flameMaterial;
    this.disposables.push(flameMaterial);
    for (const side of [-1, 1]) {
      const flameGeometry = new THREE.ConeGeometry(0.16, 1.05, 8, 1, true);
      flameGeometry.rotateX(Math.PI / 2);
      const flame = new THREE.Mesh(this.geometry(flameGeometry), flameMaterial);
      flame.position.set(side * spec.width * 0.3, wheelRadius + 0.12, spec.length / 2 + 0.5);
      flame.castShadow = false;
      flame.receiveShadow = false;
      flame.visible = false;
      this.flames.push(flame);
      this.group.add(flame);
    }
  }

  /** Toggle the fake volumetric headlight beams (and the emissive lamp lenses). */
  setHeadlights(on: boolean): void {
    if (this.lightsOn === on) return;
    this.lightsOn = on;
    for (const beam of this.beams) beam.visible = on;
    if (this.beamMaterial) this.beamMaterial.opacity = on ? 0.15 : 0;
    if (this.headlightMaterial) this.headlightMaterial.emissiveIntensity = on ? 2.6 : 0.35;
  }

  /** `neon` is the synced palette index: `0` turns the underglow off. */
  setNeon(neon: number): void {
    if (this.neonIndex === neon) return;
    this.neonIndex = neon;
    if (!this.neonPlate || !this.neonMaterial) return;
    const active = neon > 0;
    this.neonPlate.visible = active;
    if (active) {
      this.neonMaterial.color.setHex(NEON_COLORS[(neon - 1) % NEON_COLORS.length]);
    }
  }

  setNitroFlames(active: boolean): void {
    for (const flame of this.flames) flame.visible = active;
  }

  private geometry<T extends THREE.BufferGeometry>(geometry: T): T {
    this.disposables.push(geometry);
    return geometry;
  }

  setColorSeed(seed: number): void {
    if (this.colorSeed === seed) return;
    this.colorSeed = seed;
    const spec = VEHICLES[this.type];
    this.originalColor = spec.colors[Math.abs(seed) % spec.colors.length];
    if (!this.wrecked) {
      this.bodyMaterial.color.setHex(this.originalColor);
    }
  }

  setWrecked(wrecked: boolean): void {
    if (this.wrecked === wrecked) return;
    this.wrecked = wrecked;
    if (wrecked) {
      this.bodyMaterial.color.setHex(0x222428);
      this.bodyMaterial.roughness = 0.95;
      this.bodyMaterial.metalness = 0.08;
      this.setNitroFlames(false);
    } else {
      this.bodyMaterial.color.setHex(this.originalColor);
      this.bodyMaterial.roughness = 0.45;
      this.bodyMaterial.metalness = 0.35;
    }
  }

  update(dt: number, speed: number, sirenActive = false): void {
    const spin = (speed * dt) / this.wheelRadius;
    for (const wheel of this.wheels) wheel.rotation.x -= spin;
    if (this.sirenRed && this.sirenBlue) {
      if (sirenActive) {
        const phase = Math.floor(performance.now() / 160) % 2 === 0;
        this.sirenRed.emissiveIntensity = phase ? 3.2 : 0.15;
        this.sirenBlue.emissiveIntensity = phase ? 0.15 : 3.2;
      } else {
        this.sirenRed.emissiveIntensity = 0.15;
        this.sirenBlue.emissiveIntensity = 0.15;
      }
    }
    if (this.flames[0]?.visible) {
      this.flamePhase += dt * 22;
      const flicker = 1 + Math.sin(this.flamePhase) * 0.22 + Math.sin(this.flamePhase * 2.7) * 0.14;
      for (const flame of this.flames) flame.scale.set(1, flicker, flicker);
      if (this.flameMaterial) this.flameMaterial.opacity = 0.6 + Math.abs(Math.sin(this.flamePhase)) * 0.35;
    }
  }

  dispose(): void {
    this.group.parent?.remove(this.group);
    for (const item of this.disposables) item.dispose();
  }
}
