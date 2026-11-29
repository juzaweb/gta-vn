import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';

const MODEL_URL = '/models/character.glb';

export const CLIP = {
  idle: 'Idle',
  walk: 'Walk',
  run: 'Run',
  jump: 'Jump',
  dead: 'Dead',
} as const;

/** Root bone every Mixamo rig hangs from; used to attach props. */
const HAND_BONE = 'mixamorig:RightHand';
const HEAD_BONE = 'mixamorig:Head';

/** Source model faces -Z after the glTF Y-up conversion, but the game's forward is -Z. */

interface LoadedCharacter {
  scene: THREE.Group;
  clips: THREE.AnimationClip[];
}

let cached: Promise<LoadedCharacter> | null = null;

/** Loads the character GLB once and hands every caller a clone with its own skeleton. */
export function loadCharacterModel(): Promise<LoadedCharacter> {
  if (!cached) {
    const loader = new GLTFLoader();
    cached = loader.loadAsync(MODEL_URL).then((gltf) => {
      const scene = gltf.scene;
      scene.traverse((node) => {
        if ((node as THREE.Mesh).isMesh) {
          const mesh = node as THREE.Mesh;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          mesh.frustumCulled = false;
        }
      });
      return { scene, clips: gltf.animations };
    });
  }
  return cached;
}

export function isCharacterModelReady(): boolean {
  return cached !== null;
}

/** Names shared by the old procedural Humanoid and this skinned character. */
export interface CharacterLike {
  readonly group: THREE.Group;
  update(dt: number, moving: boolean, sprinting: boolean, airborne: boolean): void;
  setName(name: string): void;
  setGangTag(tag: string, color: number): void;
  setNameVisible(visible: boolean): void;
  setWeapon(index: number): void;
  setParachuting(parachuting: boolean): void;
  setDead(dead: boolean): void;
  setPolice(): void;
  dispose(): void;
}

/**
 * Skinned, animation-driven character built from the rigged GLB.
 * The public API mirrors `Humanoid`, so call sites do not branch on the type.
 *
 * The GLB loads asynchronously; the group exists immediately and the skinned
 * body is attached as soon as the model resolves, so construction stays sync.
 */
export class Character implements CharacterLike {
  readonly group = new THREE.Group();

  private readonly body = new THREE.Group();
  private mixer: THREE.AnimationMixer | null = null;
  private readonly actions = new Map<string, THREE.AnimationAction>();
  private currentClip = '';
  private readonly bones = new Map<string, THREE.Bone>();

  private readonly nameSprite: THREE.Sprite;
  private readonly nameCanvas: HTMLCanvasElement;
  private readonly nameTexture: THREE.CanvasTexture;

  private canopy: THREE.Group;
  private readonly weaponMount = new THREE.Group();
  private readonly weapons: THREE.Group[] = [];
  private weaponIndex = 1;

  private name = '';
  private tag = '';
  private tagColor = 0xffffff;
  private dead = false;
  private parachuting = false;
  private nameVisible = true;
  private canopyPhase = 0;
  private disposed = false;

  constructor(_skin: number) {
    this.group.add(this.body);

    this.canopy = buildCanopy();
    this.group.add(this.canopy);

    this.nameCanvas = document.createElement('canvas');
    this.nameCanvas.width = 256;
    this.nameCanvas.height = 64;
    this.nameTexture = new THREE.CanvasTexture(this.nameCanvas);
    this.nameTexture.colorSpace = THREE.SRGBColorSpace;
    this.nameSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: this.nameTexture, transparent: true, depthWrite: false }),
    );
    this.nameSprite.scale.set(1.4, 0.35, 1);
    this.nameSprite.position.set(0, 2.05, 0);
    this.group.add(this.nameSprite);

    this.setName('');
    this.buildWeapons();
    this.setWeapon(this.weaponIndex);

    void loadCharacterModel()
      .then((model) => {
        if (this.disposed) return;
        this.attachModel(model);
      })
      .catch((error: unknown) => {
        console.warn('[character] could not load model', error);
      });
  }

  private attachModel(model: LoadedCharacter): void {
    const root = cloneSkinned(model.scene) as THREE.Group;
    // The source faces +Z after the Y-up conversion; the game's forward is -Z.
    root.rotation.y = Math.PI;
    this.body.add(root);

    root.traverse((node) => {
      if ((node as THREE.Bone).isBone) {
        const bone = node as THREE.Bone;
        this.bones.set(bone.name, bone);
      }
    });

    this.mixer = new THREE.AnimationMixer(root);
    for (const clip of model.clips) {
      const action = this.mixer.clipAction(clip);
      action.enabled = true;
      this.actions.set(clip.name, action);
    }
    this.currentClip = '';
    this.play(this.dead ? CLIP.dead : CLIP.idle, 0);

    const hand = this.bones.get(HAND_BONE);
    if (hand) {
      // Mount the gun along the hand's forward so it reads as held, not stuck on.
      this.weaponMount.position.set(0, 0.02, 0);
      this.weaponMount.rotation.set(0, 0, Math.PI / 2);
      hand.add(this.weaponMount);
    } else {
      this.weaponMount.position.set(0.28, 0.9, 0);
      this.body.add(this.weaponMount);
    }
    this.setWeapon(this.weaponIndex);
  }

  private play(name: string, fade = 0.18): void {
    const next = this.actions.get(name);
    if (!next || this.currentClip === name) return;
    const previous = this.currentClip ? this.actions.get(this.currentClip) : undefined;
    next.reset();
    next.setEffectiveWeight(1);
    next.play();
    if (previous && previous !== next) {
      previous.crossFadeTo(next, fade, false);
    }
    this.currentClip = name;
  }

  update(dt: number, moving: boolean, sprinting: boolean, airborne: boolean): void {
    if (!this.mixer) return;
    this.mixer.update(this.dead ? 0 : dt);

    if (this.dead) {
      this.play(CLIP.dead, 0.1);
      return;
    }
    if (airborne) {
      this.play(CLIP.jump, 0.12);
    } else if (moving) {
      const action = this.actions.get(sprinting ? CLIP.run : CLIP.walk);
      if (action) {
        // Match the clip playback rate to the gait so feet do not slide.
        action.timeScale = sprinting ? 1.15 : 1.0;
      }
      this.play(sprinting ? CLIP.run : CLIP.walk, 0.15);
    } else {
      this.play(CLIP.idle, 0.2);
    }

    if (this.parachuting) {
      this.canopyPhase += dt * 1.6;
      this.canopy.rotation.z = Math.sin(this.canopyPhase) * 0.09;
      this.canopy.rotation.x = Math.cos(this.canopyPhase * 0.8) * 0.06;
      this.canopy.position.y = 2.75 + Math.sin(this.canopyPhase * 1.3) * 0.08;
    }
  }

  setName(name: string): void {
    this.name = name;
    this.drawName();
  }

  setGangTag(tag: string, color: number): void {
    if (this.tag === tag && this.tagColor === color) return;
    this.tag = tag;
    this.tagColor = color;
    this.drawName();
  }

  setNameVisible(visible: boolean): void {
    this.nameVisible = visible;
    this.nameSprite.visible = visible && !this.dead;
  }

  setPolice(): void {
    // The GLB ships one baked texture, so a police variant needs its own model.
    // Faking a tint would fight the baked map, so this stays a no-op on purpose.
  }

  setWeapon(index: number): void {
    this.weaponIndex = index;
    for (let i = 0; i < this.weapons.length; i++) {
      this.weapons[i].visible = !this.dead && i === index;
    }
    this.weaponMount.visible = !this.dead && this.weapons.some((w) => w.visible);
  }

  setParachuting(parachuting: boolean): void {
    if (this.parachuting === parachuting) return;
    this.parachuting = parachuting;
    this.canopy.visible = parachuting && !this.dead;
  }

  setDead(dead: boolean): void {
    if (this.dead === dead) return;
    this.dead = dead;
    if (dead) {
      this.body.rotation.set(0, 0, 0);
      this.body.position.set(0, 0, 0);
      this.nameSprite.visible = false;
      this.canopy.visible = false;
      for (const weapon of this.weapons) weapon.visible = false;
      this.weaponMount.visible = false;
      this.play(CLIP.dead, 0.12);
    } else {
      this.nameSprite.visible = this.nameVisible;
      this.canopy.visible = this.parachuting;
      this.currentClip = '';
      this.play(CLIP.idle, 0.15);
      this.setWeapon(this.weaponIndex);
    }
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
    roundRect(ctx, x, 8, width, 46, 12);
    ctx.fill();
    if (this.tag) {
      ctx.strokeStyle = `#${(this.tagColor & 0xffffff).toString(16).padStart(6, '0')}`;
      ctx.lineWidth = 2;
      roundRect(ctx, x, 8, width, 46, 12);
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

  private buildWeapons(): void {
    const metal = new THREE.MeshStandardMaterial({ color: 0x23262b, roughness: 0.6, metalness: 0.5 });
    const steel = new THREE.MeshStandardMaterial({ color: 0x555b63, roughness: 0.45, metalness: 0.6 });
    const wood = new THREE.MeshStandardMaterial({ color: 0x8a5a2b, roughness: 0.75 });
    const olive = new THREE.MeshStandardMaterial({ color: 0x4a5a32, roughness: 0.8 });

    for (let i = 0; i < 6; i++) {
      const holder = new THREE.Group();
      holder.visible = false;
      this.weaponMount.add(holder);
      this.weapons.push(holder);
    }

    const bat = this.weapons[0];
    const batMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.055, 0.95, 8), wood);
    batMesh.rotation.z = Math.PI / 2;
    batMesh.position.x = 0.34;
    batMesh.castShadow = true;
    bat.add(batMesh);

    const pistol = this.weapons[1];
    const pistolBody = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.07, 0.1), metal);
    pistolBody.position.x = 0.12;
    pistolBody.castShadow = true;
    const pistolGrip = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.06, 0.14), steel);
    pistolGrip.position.set(0.02, -0.09, 0);
    pistolGrip.rotation.x = -0.25;
    pistolGrip.castShadow = true;
    pistol.add(pistolBody, pistolGrip);

    const smg = this.weapons[2];
    const smgBody = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.08, 0.12), metal);
    smgBody.position.x = 0.22;
    smgBody.castShadow = true;
    const smgMag = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.05, 0.18), steel);
    smgMag.position.set(0.12, -0.12, 0);
    smgMag.castShadow = true;
    smg.add(smgBody, smgMag);

    const shotgun = this.weapons[3];
    const shotgunBody = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.09, 0.11), wood);
    shotgunBody.position.x = 0.2;
    shotgunBody.castShadow = true;
    const barrelLeft = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.62, 8), metal);
    barrelLeft.rotation.z = Math.PI / 2;
    barrelLeft.position.set(0.5, 0.015, -0.03);
    barrelLeft.castShadow = true;
    const barrelRight = barrelLeft.clone();
    barrelRight.position.z = 0.03;
    shotgun.add(shotgunBody, barrelLeft, barrelRight);

    const carbine = this.weapons[4];
    const carbineBody = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.07, 0.1), metal);
    carbineBody.position.x = 0.24;
    carbineBody.castShadow = true;
    const carbineBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.34, 8), steel);
    carbineBarrel.rotation.z = Math.PI / 2;
    carbineBarrel.position.x = 0.66;
    carbineBarrel.castShadow = true;
    const carbineMag = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.055, 0.2), steel);
    carbineMag.position.set(0.16, -0.13, 0);
    carbineMag.rotation.x = 0.32;
    carbineMag.castShadow = true;
    carbine.add(carbineBody, carbineBarrel, carbineMag);

    const grenade = this.weapons[5];
    const grenadeBody = new THREE.Mesh(new THREE.SphereGeometry(0.085, 10, 8), olive);
    grenadeBody.position.set(0.04, -0.03, 0.02);
    grenadeBody.castShadow = true;
    const grenadeCap = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.05), metal);
    grenadeCap.position.set(0.04, 0.06, 0.02);
    grenadeCap.castShadow = true;
    grenade.add(grenadeBody, grenadeCap);

    void this.weaponMountAllowed;
    void this.bones.get(HEAD_BONE);
  }

  dispose(): void {
    this.group.parent?.remove(this.group);
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.mixer.getRoot() as THREE.Object3D);
    this.nameTexture.dispose();
    this.nameSprite.material.dispose();
  }
}

function buildCanopy(): THREE.Group {
  const group = new THREE.Group();
  group.position.y = 2.75;
  group.visible = false;

  const canopyMaterial = new THREE.MeshStandardMaterial({
    color: 0xe8503a, roughness: 0.72, metalness: 0.02, flatShading: true, side: THREE.DoubleSide,
  });
  const panelMaterial = new THREE.MeshStandardMaterial({
    color: 0xf7f3e8, roughness: 0.7, metalness: 0.02, flatShading: true, side: THREE.DoubleSide,
  });
  const lineMaterial = new THREE.MeshBasicMaterial({ color: 0x2b2f36 });

  const shell = new THREE.Mesh(
    new THREE.SphereGeometry(2.1, 12, 6, 0, Math.PI * 2, 0, Math.PI * 0.42),
    canopyMaterial,
  );
  shell.scale.set(1, 0.62, 1);
  shell.position.y = 0.55;
  shell.castShadow = true;
  group.add(shell);

  for (const side of [-1, 1]) {
    const panel = new THREE.Mesh(
      new THREE.SphereGeometry(2.08, 10, 4, side > 0 ? 0 : Math.PI, Math.PI * 0.5, 0, Math.PI * 0.34),
      panelMaterial,
    );
    panel.scale.set(1, 0.63, 1);
    panel.position.y = 0.55;
    group.add(panel);
  }

  for (const angle of [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5]) {
    const line = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 2.1, 3), lineMaterial);
    line.position.set(Math.cos(angle) * 1.05, -0.4, Math.sin(angle) * 1.05);
    line.rotation.z = Math.cos(angle) * 0.34;
    line.rotation.x = -Math.sin(angle) * 0.34;
    group.add(line);
  }
  return group;
}

function roundRect(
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
