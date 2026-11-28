import * as THREE from 'three';
import { SKIN_COLORS } from '../../shared/config';

const JACKETS = [0xd94f2b, 0x2f6f8f, 0xf0b429, 0x3fa06a, 0x8a4fd9, 0xd9c24a, 0x6f7b87, 0xc0506e];
const PANTS = [0x2c3038, 0x3a3f4a, 0x40382f, 0x24303a, 0x463f52, 0x30363a];
const TORSO_BASE_Y = 1.24;

export class Humanoid {
  readonly group = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly torso: THREE.Mesh;
  private readonly head: THREE.Mesh;
  private readonly hair: THREE.Mesh;
  private readonly armLeft: THREE.Group;
  private readonly armRight: THREE.Group;
  private readonly legLeft: THREE.Group;
  private readonly legRight: THREE.Group;
  private readonly weapons: THREE.Group[] = [];
  private weaponIndex = 1;
  private readonly canopy: THREE.Group;
  private parachuting = false;
  private canopyPhase = 0;
  private readonly nameSprite: THREE.Sprite;
  private nameCanvas: HTMLCanvasElement;
  private nameTexture: THREE.CanvasTexture;
  private phase = 0;
  private dead = false;
  private name = '';
  private tag = '';
  private tagColor = 0xffffff;
  private disposables: Array<THREE.BufferGeometry | THREE.Material | THREE.Texture> = [];

  constructor(skin: number) {
    this.group.add(this.body);

    const pantsMaterial = this.material(0x2c3038);
    const jacketMaterial = this.material(0xd94f2b);
    const skinMaterial = this.material(0xe8b48a);
    const shoeMaterial = this.material(0x1c1f24);

    this.torso = this.box(0.5, 0.62, 0.3, jacketMaterial, TORSO_BASE_Y);
    const hips = this.box(0.46, 0.22, 0.28, pantsMaterial, 0.88);
    const neck = this.box(0.14, 0.1, 0.14, skinMaterial, 1.58);
    this.head = this.box(0.27, 0.29, 0.27, skinMaterial, 1.73);
    this.hair = this.box(0.29, 0.09, 0.29, this.material(0x241b16), 1.9);

    this.legLeft = this.limb(-0.13, 0.82, 0.19, 0.74, 0.22, pantsMaterial, shoeMaterial);
    this.legRight = this.limb(0.13, 0.82, 0.19, 0.74, 0.22, pantsMaterial, shoeMaterial);
    this.armLeft = this.limb(-0.33, 1.46, 0.14, 0.58, 0.16, jacketMaterial, skinMaterial);
    this.armRight = this.limb(0.33, 1.46, 0.14, 0.58, 0.16, jacketMaterial, skinMaterial);

    this.buildWeapons();
    this.canopy = this.buildCanopy();
    this.group.add(this.canopy);

    this.nameCanvas = document.createElement('canvas');
    this.nameCanvas.width = 256;
    this.nameCanvas.height = 64;
    this.nameTexture = new THREE.CanvasTexture(this.nameCanvas);
    this.nameTexture.colorSpace = THREE.SRGBColorSpace;
    this.disposables.push(this.nameTexture);
    this.nameSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.nameTexture,
        transparent: true,
        depthWrite: false,
      }),
    );
    this.nameSprite.scale.set(1.4, 0.35, 1);
    this.nameSprite.position.set(0, 2.3, 0);
    this.group.add(this.nameSprite);

    this.body.add(this.torso, hips, neck, this.head, this.hair);
    this.body.add(this.legLeft, this.legRight, this.armLeft, this.armRight);
    this.setSkin(skin);
    this.setName('');
  }

  private geometry<T extends THREE.BufferGeometry>(geometry: T): T {
    this.disposables.push(geometry);
    return geometry;
  }

  private material(color: number): THREE.MeshStandardMaterial {
    const material = new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0.02 });
    this.disposables.push(material);
    return material;
  }

  private box(
    width: number,
    height: number,
    depth: number,
    material: THREE.Material,
    y: number,
    castShadow = true,
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(this.geometry(new THREE.BoxGeometry(width, height, depth)), material);
    mesh.position.y = y;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    return mesh;
  }

  private limb(
    x: number,
    pivotY: number,
    width: number,
    length: number,
    depth: number,
    limbMaterial: THREE.Material,
    endMaterial: THREE.Material,
  ): THREE.Group {
    const pivot = new THREE.Group();
    pivot.position.set(x, pivotY, 0);
    const mesh = new THREE.Mesh(
      this.geometry(new THREE.BoxGeometry(width, length, depth)),
      limbMaterial,
    );
    mesh.position.y = -length / 2;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    pivot.add(mesh);

    const end = new THREE.Mesh(
      this.geometry(new THREE.BoxGeometry(width * 1.05, 0.12, depth * 1.25)),
      endMaterial,
    );
    end.position.set(0, -length + 0.02, -depth * 0.15);
    end.castShadow = true;
    pivot.add(end);
    return pivot;
  }

  setSkin(skin: number): void {
    const tone = SKIN_COLORS[skin % SKIN_COLORS.length];
    const jacket = JACKETS[skin % JACKETS.length];
    (this.torso.material as THREE.MeshStandardMaterial).color.setHex(jacket);
    (this.head.material as THREE.MeshStandardMaterial).color.setHex(tone);
    (this.hair.material as THREE.MeshStandardMaterial).color.setHex(0x241b16);
  }

  setPolice(): void {
    (this.torso.material as THREE.MeshStandardMaterial).color.setHex(0x1b325f);
    (this.hair.material as THREE.MeshStandardMaterial).color.setHex(0x14264a);
    const capBrim = new THREE.Mesh(
      this.geometry(new THREE.BoxGeometry(0.31, 0.03, 0.14)),
      this.material(0x0f1b33),
    );
    capBrim.position.set(0, 1.88, -0.14);
    const badge = new THREE.Mesh(
      this.geometry(new THREE.BoxGeometry(0.08, 0.06, 0.03)),
      this.material(0xf0b429),
    );
    badge.position.set(0, 1.92, -0.16);
    this.body.add(capBrim, badge);
  }

  /** Canopy and rigging, hidden until the character opens a parachute. */
  private buildCanopy(): THREE.Group {
    const group = new THREE.Group();
    group.position.y = 2.75;
    group.visible = false;

    const canopyMaterial = new THREE.MeshStandardMaterial({
      color: 0xe8503a,
      roughness: 0.72,
      metalness: 0.02,
      flatShading: true,
      side: THREE.DoubleSide,
    });
    const panelMaterial = new THREE.MeshStandardMaterial({
      color: 0xf7f3e8,
      roughness: 0.7,
      metalness: 0.02,
      flatShading: true,
      side: THREE.DoubleSide,
    });
    const lineMaterial = new THREE.MeshBasicMaterial({ color: 0x2b2f36 });
    this.disposables.push(canopyMaterial, panelMaterial, lineMaterial);

    const shell = new THREE.Mesh(
      this.geometry(new THREE.SphereGeometry(2.1, 12, 6, 0, Math.PI * 2, 0, Math.PI * 0.42)),
      canopyMaterial,
    );
    shell.scale.set(1, 0.62, 1);
    shell.position.y = 0.55;
    shell.castShadow = true;
    group.add(shell);

    for (const side of [-1, 1]) {
      const panel = new THREE.Mesh(
        this.geometry(new THREE.SphereGeometry(2.08, 10, 4, side > 0 ? 0 : Math.PI, Math.PI * 0.5, 0, Math.PI * 0.34)),
        panelMaterial,
      );
      panel.scale.set(1, 0.63, 1);
      panel.position.y = 0.55;
      group.add(panel);
    }

    for (const angle of [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5]) {
      const line = new THREE.Mesh(
        this.geometry(new THREE.CylinderGeometry(0.012, 0.012, 2.1, 3)),
        lineMaterial,
      );
      line.position.set(Math.cos(angle) * 1.05, -0.4, Math.sin(angle) * 1.05);
      line.rotation.z = Math.cos(angle) * 0.34;
      line.rotation.x = -Math.sin(angle) * 0.34;
      group.add(line);
    }

    return group;
  }

  /** Shows the canopy while the character is gliding down. */
  setParachuting(parachuting: boolean): void {
    if (this.parachuting === parachuting) return;
    this.parachuting = parachuting;
    this.canopy.visible = parachuting && !this.dead;
  }

  private buildWeapons(): void {
    const metal = this.material(0x23262b);
    const wood = this.material(0x8a5a2b);
    const steel = this.material(0x555b63);
    const olive = this.material(0x4a5a32);

    for (let i = 0; i < 6; i++) {
      const group = new THREE.Group();
      group.position.set(0.02, -0.5, -0.16);
      group.visible = false;
      this.armRight.add(group);
      this.weapons.push(group);
    }

    const bat = this.weapons[0];
    const batMesh = new THREE.Mesh(
      this.geometry(new THREE.CylinderGeometry(0.035, 0.055, 0.95, 8)),
      wood,
    );
    batMesh.rotation.x = Math.PI / 2;
    batMesh.position.z = -0.34;
    batMesh.castShadow = true;
    bat.add(batMesh);

    const pistol = this.weapons[1];
    const pistolBody = new THREE.Mesh(
      this.geometry(new THREE.BoxGeometry(0.07, 0.1, 0.34)),
      metal,
    );
    pistolBody.position.z = -0.12;
    pistolBody.castShadow = true;
    const pistolGrip = new THREE.Mesh(
      this.geometry(new THREE.BoxGeometry(0.06, 0.14, 0.08)),
      steel,
    );
    pistolGrip.position.set(0, -0.09, 0.02);
    pistolGrip.rotation.x = -0.25;
    pistolGrip.castShadow = true;
    pistol.add(pistolBody, pistolGrip);

    const smg = this.weapons[2];
    const smgBody = new THREE.Mesh(this.geometry(new THREE.BoxGeometry(0.08, 0.12, 0.5)), metal);
    smgBody.position.z = -0.22;
    smgBody.castShadow = true;
    const smgMag = new THREE.Mesh(this.geometry(new THREE.BoxGeometry(0.05, 0.18, 0.09)), steel);
    smgMag.position.set(0, -0.12, -0.12);
    smgMag.castShadow = true;
    smg.add(smgBody, smgMag);

    const shotgun = this.weapons[3];
    const shotgunBody = new THREE.Mesh(
      this.geometry(new THREE.BoxGeometry(0.09, 0.11, 0.55)),
      wood,
    );
    shotgunBody.position.z = -0.2;
    shotgunBody.castShadow = true;
    const barrelLeft = new THREE.Mesh(
      this.geometry(new THREE.CylinderGeometry(0.028, 0.028, 0.62, 8)),
      metal,
    );
    barrelLeft.rotation.x = Math.PI / 2;
    barrelLeft.position.set(-0.03, 0.015, -0.5);
    barrelLeft.castShadow = true;
    const barrelRight = barrelLeft.clone();
    barrelRight.position.x = 0.03;
    shotgun.add(shotgunBody, barrelLeft, barrelRight);

    const carbine = this.weapons[4];
    const carbineBody = new THREE.Mesh(
      this.geometry(new THREE.BoxGeometry(0.07, 0.1, 0.55)),
      metal,
    );
    carbineBody.position.z = -0.24;
    carbineBody.castShadow = true;
    const carbineBarrel = new THREE.Mesh(
      this.geometry(new THREE.CylinderGeometry(0.018, 0.018, 0.34, 8)),
      steel,
    );
    carbineBarrel.rotation.x = Math.PI / 2;
    carbineBarrel.position.z = -0.66;
    carbineBarrel.castShadow = true;
    const carbineMag = new THREE.Mesh(
      this.geometry(new THREE.BoxGeometry(0.055, 0.2, 0.09)),
      steel,
    );
    carbineMag.position.set(0, -0.13, -0.16);
    carbineMag.rotation.x = 0.32;
    carbineMag.castShadow = true;
    carbine.add(carbineBody, carbineBarrel, carbineMag);

    const grenade = this.weapons[5];
    const grenadeBody = new THREE.Mesh(
      this.geometry(new THREE.SphereGeometry(0.085, 10, 8)),
      olive,
    );
    grenadeBody.position.set(0.02, -0.03, -0.04);
    grenadeBody.castShadow = true;
    const grenadeCap = new THREE.Mesh(
      this.geometry(new THREE.BoxGeometry(0.05, 0.05, 0.05)),
      metal,
    );
    grenadeCap.position.set(0.02, 0.06, -0.04);
    grenadeCap.castShadow = true;
    grenade.add(grenadeBody, grenadeCap);

    this.setWeapon(this.weaponIndex);
  }

  setWeapon(index: number): void {    this.weaponIndex = index;
    for (let i = 0; i < this.weapons.length; i++) {
      this.weapons[i].visible = !this.dead && i === index;
    }
  }

  setName(name: string): void {
    this.name = name;
    this.drawName();
  }

  /** Gang tag drawn before the name, e.g. `[VNS] Tài Xế`. */
  setGangTag(tag: string, color: number): void {
    if (this.tag === tag && this.tagColor === color) return;
    this.tag = tag;
    this.tagColor = color;
    this.drawName();
  }

  setNameVisible(visible: boolean): void {
    this.nameSprite.visible = visible && !this.dead;
  }

  private drawName(): void {
    const ctx = this.nameCanvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, this.nameCanvas.width, this.nameCanvas.height);
    const name = this.name.slice(0, 16);
    if (!name && !this.tag) {
      this.nameTexture.needsUpdate = true;
      return;
    }

    const tagText = this.tag ? `[${this.tag}]` : '';
    ctx.font = 'bold 30px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const tagWidth = tagText ? ctx.measureText(tagText).width + 8 : 0;
    const nameWidth = ctx.measureText(name).width;
    const padding = 28;
    const width = Math.min(244, tagWidth + nameWidth + padding);
    const x = 128 - width / 2;

    ctx.fillStyle = this.tag ? 'rgba(10, 14, 20, 0.82)' : 'rgba(10, 14, 20, 0.62)';
    this.roundRect(ctx, x, 8, width, 46, 12);
    ctx.fill();
    if (this.tag) {
      ctx.strokeStyle = `#${(this.tagColor & 0xffffff).toString(16).padStart(6, '0')}`;
      ctx.lineWidth = 2;
      this.roundRect(ctx, x, 8, width, 46, 12);
      ctx.stroke();
    }

    let textX = x + padding / 2;
    if (tagText) {
      ctx.fillStyle = `#${(this.tagColor & 0xffffff).toString(16).padStart(6, '0')}`;
      ctx.fillText(tagText, textX, 32);
      textX += tagWidth;
    }
    ctx.fillStyle = '#f7f3e8';
    ctx.fillText(name, textX, 32);
    this.nameTexture.needsUpdate = true;
  }

  private roundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    width: number,
    height: number,
    radius: number,
  ): void {
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + width - radius, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
    ctx.lineTo(x + width, y + height - radius);
    ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
    ctx.lineTo(x + radius, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
  }

  setDead(dead: boolean): void {
    if (this.dead === dead) return;
    this.dead = dead;
    if (dead) {
      this.body.rotation.z = Math.PI / 2;
      this.body.position.y = 0.22;
      this.nameSprite.visible = false;
      this.canopy.visible = false;
      for (const weapon of this.weapons) weapon.visible = false;
    } else {
      this.body.rotation.z = 0;
      this.body.position.y = 0;
      this.nameSprite.visible = true;
      this.canopy.visible = this.parachuting;
      this.setWeapon(this.weaponIndex);
    }
  }

  update(dt: number, moving: boolean, sprinting: boolean, airborne: boolean): void {
    if (this.dead) return;
    this.phase += dt * (moving ? (sprinting ? 13 : 8.5) : 2.4);
    const amplitude = moving && !airborne ? (sprinting ? 0.85 : 0.55) : 0;
    const swing = Math.sin(this.phase) * amplitude;

    this.legLeft.rotation.x = swing;
    this.legRight.rotation.x = -swing;
    this.armLeft.rotation.x = -swing * 0.85;
    this.armRight.rotation.x = swing * 0.85;

    if (airborne) {
      this.legLeft.rotation.x = -0.55;
      this.legRight.rotation.x = 0.35;
      this.armLeft.rotation.x = this.parachuting ? -2.5 : -0.7;
      this.armRight.rotation.x = this.parachuting ? -2.5 : -0.7;
    }

    if (this.parachuting) {
      this.canopyPhase += dt * 1.6;
      this.canopy.rotation.z = Math.sin(this.canopyPhase) * 0.09;
      this.canopy.rotation.x = Math.cos(this.canopyPhase * 0.8) * 0.06;
      this.canopy.position.y = 2.75 + Math.sin(this.canopyPhase * 1.3) * 0.08;
    }

    this.torso.position.y =
      TORSO_BASE_Y + (moving && !airborne ? Math.abs(Math.sin(this.phase)) * 0.025 : 0);
    this.head.position.y = 1.73 + (moving && !airborne ? Math.sin(this.phase) * 0.008 : 0);
    this.hair.position.y = 1.9 + (moving && !airborne ? Math.sin(this.phase) * 0.008 : 0);
  }

  dispose(): void {
    this.group.parent?.remove(this.group);
    for (const item of this.disposables) item.dispose();
    this.nameSprite.material.dispose();
  }
}
