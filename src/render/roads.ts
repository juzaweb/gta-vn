import * as THREE from 'three';
import type { CityLayout } from '../../shared/city';
import { TERRAIN_M, heightAt, isLand } from '../../shared/terrain';
import type { TerrainData } from '../../shared/terrain';
import { TERRAIN_CHUNK_SIZE, TERRAIN_CHUNKS } from './terrain';

/** The asphalt texture repeats every 12 m of road. */
const TILE = 12;
/** Road pieces follow the terrain every 12 m, so they hug every grade. */
const PIECE = 12;
/** Chunks farther than this stop drawing their asphalt. */
const VISIBLE_RADIUS = 1150;
const UPDATE_STEP = 24;

interface Bucket {
  positions: number[];
  uvs: number[];
}

export interface RoadRender {
  update(x: number, z: number): void;
  visible(): number;
  dispose(): void;
}

function chunkIndex(value: number): number {
  const index = Math.floor((value + TERRAIN_M.half) / TERRAIN_CHUNK_SIZE);
  return index < 0 ? 0 : index >= TERRAIN_CHUNKS ? TERRAIN_CHUNKS - 1 : index;
}

function createAsphaltTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D không khả dụng');
  ctx.fillStyle = '#3a3d43';
  ctx.fillRect(0, 0, 256, 256);

  // Deterministic speckle + hairline cracks so the tiling never looks flat.
  let seed = 0x9e3779b9;
  const rand = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };
  for (let i = 0; i < 2400; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const shade = 42 + Math.floor(rand() * 26);
    ctx.fillStyle = `rgba(${shade}, ${shade + 2}, ${shade + 6}, ${0.25 + rand() * 0.35})`;
    ctx.fillRect(x, y, 1 + rand() * 1.6, 1 + rand() * 1.6);
  }
  ctx.strokeStyle = 'rgba(26, 28, 32, 0.55)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 9; i++) {
    ctx.beginPath();
    let x = rand() * 256;
    let y = rand() * 256;
    ctx.moveTo(x, y);
    for (let step = 0; step < 4; step++) {
      x += (rand() - 0.5) * 46;
      y += (rand() - 0.5) * 46;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** Push one terrain-following asphalt quad into a chunk bucket. */
function pushQuad(
  bucket: Bucket,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  lift: number,
  terrainData: TerrainData,
): void {
  const h00 = heightAt(terrainData, x0, z0) + lift;
  const h10 = heightAt(terrainData, x1, z0) + lift;
  const h01 = heightAt(terrainData, x0, z1) + lift;
  const h11 = heightAt(terrainData, x1, z1) + lift;
  const p = bucket.positions;
  const uv = bucket.uvs;
  const u0 = x0 / TILE;
  const u1 = x1 / TILE;
  const v0 = z0 / TILE;
  const v1 = z1 / TILE;
  // Two triangles, wound so the normal points up.
  p.push(x0, h00, z0, x0, h01, z1, x1, h10, z0);
  uv.push(u0, v0, u0, v1, u1, v0);
  p.push(x1, h10, z0, x0, h01, z1, x1, h11, z1);
  uv.push(u1, v0, u0, v1, u1, v1);
}

/**
 * Streams the asphalt grid as merged geometry per 360 m chunk, plus a single
 * dashed lane overlay. Nothing is baked into a giant texture, so lane paint
 * survives the 2880 m world.
 */
export function createRoadRender(
  layout: CityLayout,
  terrainData: TerrainData,
  scene: THREE.Scene,
): RoadRender {
  const buckets: Bucket[] = [];
  for (let i = 0; i < TERRAIN_CHUNKS * TERRAIN_CHUNKS; i++) {
    buckets.push({ positions: [], uvs: [] });
  }

  const half = layout.size / 2;
  const roadHalf = layout.roadWidth / 2;
  const pieces = Math.ceil(layout.size / PIECE);

  const addStrip = (line: number, xStart: number, xEnd: number): void => {
    for (let s = 0; s < pieces; s++) {
      const t0 = -half + s * PIECE;
      const t1 = t0 + PIECE;
      const x0 = line + xStart;
      const x1 = line + xEnd;
      const z0 = t0;
      const z1 = t1;
      if (z0 < -half || z1 > half) continue;
      const cx = (x0 + x1) / 2;
      const cz = (z0 + z1) / 2;
      if (!isLand(terrainData, cx, cz)) continue;
      const bucket = buckets[chunkIndex(cx) + chunkIndex(cz) * TERRAIN_CHUNKS];
      pushQuad(bucket, x0, z0, x1, z1, 0.07, terrainData);
    }
  };

  // North-south and east-west road lines, centred on the block pitch.
  for (let i = 0; i <= layout.blocksX; i++) {
    const centre = -half + i * layout.pitch;
    addStrip(centre, -roadHalf, roadHalf);
  }
  for (let j = 0; j <= layout.blocksZ; j++) {
    const centre = -half + j * layout.pitch;
    for (let s = 0; s < pieces; s++) {
      const t0 = -half + s * PIECE;
      const t1 = t0 + PIECE;
      const z0 = centre - roadHalf;
      const z1 = centre + roadHalf;
      const cx = (t0 + t1) / 2;
      const cz = centre;
      if (!isLand(terrainData, cx, cz)) continue;
      const bucket = buckets[chunkIndex(cx) + chunkIndex(cz) * TERRAIN_CHUNKS];
      pushQuad(bucket, t0, z0, t1, z1, 0.06, terrainData);
    }
  }
  const material = new THREE.MeshStandardMaterial({
    map: createAsphaltTexture(),
    color: 0xffffff,
    roughness: 0.94,
    metalness: 0.02,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const meshes: THREE.Mesh[] = [];
  for (const bucket of buckets) {
    if (bucket.positions.length === 0) continue;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(bucket.positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(bucket.uvs, 2));
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.receiveShadow = true;
    mesh.frustumCulled = true;
    mesh.matrixAutoUpdate = false;
    mesh.visible = false;
    scene.add(mesh);
    meshes.push(mesh);
  }

  // Lane centre dashes, generated from the same road graph. A single
  // LineSegments object keeps the paint to one draw call for the whole map.
  const dashPositions: number[] = [];
  const dashStart = 0.35;
  const dashLength = 3.2;
  const period = 7.7;
  for (let i = 0; i <= layout.blocksX; i++) {
    const x = -half + i * layout.pitch;
    for (let t = -half; t < half - period; t += period) {
      const cz = t + dashStart + dashLength / 2;
      if (!isLand(terrainData, x, cz)) continue;
      const y0 = heightAt(terrainData, x, t + dashStart) + 0.13;
      const y1 = heightAt(terrainData, x, t + dashStart + dashLength) + 0.13;
      dashPositions.push(x, y0, t + dashStart, x, y1, t + dashStart + dashLength);
    }
  }
  for (let j = 0; j <= layout.blocksZ; j++) {
    const z = -half + j * layout.pitch;
    for (let t = -half; t < half - period; t += period) {
      const cx = t + dashStart + dashLength / 2;
      if (!isLand(terrainData, cx, z)) continue;
      const y0 = heightAt(terrainData, t + dashStart, z) + 0.13;
      const y1 = heightAt(terrainData, t + dashStart + dashLength, z) + 0.13;
      dashPositions.push(t + dashStart, y0, z, t + dashStart + dashLength, y1, z);
    }
  }

  const dashGeometry = new THREE.BufferGeometry();
  dashGeometry.setAttribute('position', new THREE.Float32BufferAttribute(dashPositions, 3));
  const dashMaterial = new THREE.LineBasicMaterial({
    color: 0xd9cd92,
    transparent: true,
    opacity: 0.8,
  });
  const dashes = new THREE.LineSegments(dashGeometry, dashMaterial);
  dashes.frustumCulled = false;
  scene.add(dashes);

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
    visible(): number {
      return visibleCount;
    },
    dispose(): void {
      for (const mesh of meshes) {
        scene.remove(mesh);
        mesh.geometry.dispose();
      }
      material.map?.dispose();
      material.dispose();
      scene.remove(dashes);
      dashGeometry.dispose();
      dashMaterial.dispose();
    },
  };
}
