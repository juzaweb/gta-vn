import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CityLayout } from '../../shared/city';
import { TERRAIN_M } from '../../shared/terrain';
import { TERRAIN_CHUNK_SIZE, TERRAIN_CHUNKS } from './terrain';

/** Buildings stream in and out around the player at this radius. */
const VISIBLE_RADIUS = 900;
/** Only re-evaluate chunk visibility after this much travel. */
const UPDATE_STEP = 40;

export interface BuildingRender {
  update(x: number, z: number): void;
  setNight(nightFactor: number): void;
  visible(): number;
  dispose(): void;
}

function createWindowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D không khả dụng');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 128, 128);

  const cell = 32;
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      const lit = (row * 3 + col * 5) % 11 === 0;
      const x = col * cell + 7;
      const y = row * cell + 9;
      ctx.fillStyle = lit ? '#ffe6a8' : '#35424d';
      ctx.fillRect(x, y, 18, 14);
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      ctx.fillRect(x, y, 18, 3);
      ctx.strokeStyle = 'rgba(70, 74, 78, 0.45)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x + 0.5, y + 0.5, 17, 13);
    }
    ctx.fillStyle = 'rgba(120, 124, 126, 0.35)';
    ctx.fillRect(0, row * cell + 27, 128, 2);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function createWindowEmissiveTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D không khả dụng');
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, 128, 128);

  const cell = 32;
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      const lit = (row * 3 + col * 5) % 11 === 0;
      if (!lit) continue;
      const x = col * cell + 7;
      const y = row * cell + 9;
      const gradient = ctx.createLinearGradient(x, y, x, y + 14);
      gradient.addColorStop(0, '#fff0c4');
      gradient.addColorStop(1, '#e7a452');
      ctx.fillStyle = gradient;
      ctx.fillRect(x, y, 18, 14);
      ctx.fillStyle = 'rgba(255, 240, 200, 0.55)';
      ctx.fillRect(x, y, 18, 3);
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function scaleBoxUV(
  geometry: THREE.BoxGeometry,
  width: number,
  height: number,
  depth: number,
): void {
  const uv = geometry.attributes.uv as THREE.BufferAttribute;
  const normal = geometry.attributes.normal as THREE.BufferAttribute;
  const tile = 12;
  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(normal.getX(i));
    const ny = Math.abs(normal.getY(i));
    if (ny > 0.5) {
      uv.setXY(i, 0.02, 0.02);
      continue;
    }
    const su = (nx > 0.5 ? depth : width) / tile;
    const sv = height / tile;
    uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  }
  uv.needsUpdate = true;
}

function chunkIndex(value: number): number {
  const index = Math.floor((value + TERRAIN_M.half) / TERRAIN_CHUNK_SIZE);
  return index < 0 ? 0 : index >= TERRAIN_CHUNKS ? TERRAIN_CHUNKS - 1 : index;
}

/**
 * Merges every building into one geometry per 360 m chunk and only shows the
 * chunks near the player. 4495 boxes become ~50 draw calls, not 4495.
 */
export function createBuildingRender(
  layout: CityLayout,
  scene: THREE.Scene,
): BuildingRender {
  const buckets: THREE.BufferGeometry[][] = [];
  for (let i = 0; i < TERRAIN_CHUNKS * TERRAIN_CHUNKS; i++) buckets.push([]);

  const scratchColor = new THREE.Color();
  for (const building of layout.buildings) {
    const geometry = new THREE.BoxGeometry(building.w, building.h, building.d);
    geometry.translate(building.x, building.y + building.h / 2, building.z);
    scaleBoxUV(geometry, building.w, building.h, building.d);

    scratchColor.setHex(building.color);
    const count = geometry.attributes.position.count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      colors[i * 3] = scratchColor.r;
      colors[i * 3 + 1] = scratchColor.g;
      colors[i * 3 + 2] = scratchColor.b;
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const index = chunkIndex(building.x) + chunkIndex(building.z) * TERRAIN_CHUNKS;
    buckets[index].push(geometry);
  }

  const windowTexture = createWindowTexture();
  const windowEmissive = createWindowEmissiveTexture();
  const material = new THREE.MeshStandardMaterial({
    map: windowTexture,
    emissiveMap: windowEmissive,
    emissive: 0xffdca8,
    emissiveIntensity: 0,
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.04,
  });

  const meshes: THREE.Mesh[] = [];
  for (const bucket of buckets) {
    if (bucket.length === 0) continue;
    const merged = mergeGeometries(bucket, false);
    for (const geometry of bucket) geometry.dispose();
    if (!merged) continue;
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = true;
    mesh.matrixAutoUpdate = false;
    mesh.visible = false;
    scene.add(mesh);
    meshes.push(mesh);
  }

  let lastX = Number.POSITIVE_INFINITY;
  let lastZ = Number.POSITIVE_INFINITY;
  let visibleCount = 0;

  return {
    update(x: number, z: number): void {
      if (Math.abs(x - lastX) + Math.abs(z - lastZ) < UPDATE_STEP) return;
      lastX = x;
      lastZ = z;
      let count = 0;
      for (const mesh of meshes) {
        const centre = mesh.geometry.boundingSphere?.center;
        if (!centre) continue;
        const on = Math.hypot(centre.x - x, centre.z - z) <= VISIBLE_RADIUS;
        mesh.visible = on;
        if (on) count += 1;
      }
      visibleCount = count;
    },
    setNight(nightFactor: number): void {
      const night = Math.max(0, Math.min(1, nightFactor));
      material.emissiveIntensity = night * 0.85;
    },
    visible(): number {
      return visibleCount;
    },
    dispose(): void {
      for (const mesh of meshes) {
        scene.remove(mesh);
        mesh.geometry.dispose();
      }
      windowTexture.dispose();
      windowEmissive.dispose();
      material.dispose();
    },
  };
}
