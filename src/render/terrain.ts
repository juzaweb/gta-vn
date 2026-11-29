import * as THREE from 'three';
import { TERRAIN_M, heightAt, isLand, slopeAt } from '../../shared/terrain';
import type { TerrainData } from '../../shared/terrain';

/** Side of one streamed terrain chunk in metres. 8 x 8 = 64 chunks over 2880 m. */
export const TERRAIN_CHUNK_SIZE = 360;
/** Chunk columns/rows across the asteroid frame. */
export const TERRAIN_CHUNKS = Math.round((TERRAIN_M.half * 2) / TERRAIN_CHUNK_SIZE);

/** High-detail mesh samples a chunk every 6 m (12 000 tris). */
const HIGH_STEP = 6;
/** Low-detail LOD samples every 24 m (450 tris). */
const LOW_STEP = 24;
/** Chunks this close to the player use the detailed mesh. */
const HIGH_RADIUS = 620;
/** The coarse ring stays visible out to here, then fades into the fog. */
const LOW_RADIUS = 1150;
/** Re-evaluate visibility only after the player has walked this far. */
const UPDATE_STEP = 16;

interface Chunk {
  x: number;
  z: number;
  high: THREE.Mesh | null;
  low: THREE.Mesh | null;
  hasLand: boolean;
}

export interface TerrainRender {
  update(x: number, z: number): void;
  /** Chunks currently drawing geometry, for the FPS/draw-call diagnostics. */
  visible(): number;
  dispose(): void;
}

interface Palette {
  voidEdge: THREE.Color;
  city: THREE.Color;
  cityDark: THREE.Color;
  grass: THREE.Color;
  dry: THREE.Color;
  rock: THREE.Color;
  highRock: THREE.Color;
  snow: THREE.Color;
}

const PALETTE: Palette = {
  voidEdge: new THREE.Color(0x241f28),
  city: new THREE.Color(0x70716a),
  cityDark: new THREE.Color(0x5b5d57),
  grass: new THREE.Color(0x43603f),
  dry: new THREE.Color(0x776f45),
  rock: new THREE.Color(0x6d675e),
  highRock: new THREE.Color(0x76707e),
  snow: new THREE.Color(0xd2dae6),
};

const scratch = new THREE.Color();
const cityDisc = TERRAIN_M.cityDisc;

/** Deterministic 0..1 tint so large flats do not read as one solid colour. */
function tint(x: number, z: number): number {
  const n = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return 0.9 + (n - Math.floor(n)) * 0.16;
}

function pickColor(h: number, slopeDeg: number, rr: number, out: THREE.Color): void {
  if (rr <= cityDisc) {
    out.copy(rr <= cityDisc * 0.62 ? PALETTE.city : PALETTE.cityDark);
    return;
  }
  if (slopeDeg > 38 || h < -10) {
    out.copy(h > 110 ? PALETTE.highRock : PALETTE.rock);
    return;
  }
  if (h < 8) out.copy(PALETTE.grass);
  else if (h < 30) out.copy(PALETTE.grass).lerp(PALETTE.dry, (h - 8) / 22);
  else if (h < 70) out.copy(PALETTE.dry).lerp(PALETTE.rock, (h - 30) / 40);
  else if (h < 115) out.copy(PALETTE.rock).lerp(PALETTE.highRock, (h - 70) / 45);
  else out.copy(PALETTE.highRock).lerp(PALETTE.snow, Math.min(1, (h - 115) / 45));
}

function buildGeometry(
  terrainData: TerrainData,
  originX: number,
  originZ: number,
  step: number,
): { geometry: THREE.BufferGeometry; hasLand: boolean } | null {
  const segments = Math.round(TERRAIN_CHUNK_SIZE / step);
  const verts = segments + 1;
  const positions = new Float32Array(verts * verts * 3);
  const colors = new Float32Array(verts * verts * 3);
  const landFlags = new Uint8Array(verts * verts);
  let anyLand = false;

  for (let iz = 0; iz < verts; iz++) {
    const z = originZ + iz * step;
    for (let ix = 0; ix < verts; ix++) {
      const x = originX + ix * step;
      const land = isLand(terrainData, x, z);
      const h = heightAt(terrainData, x, z);
      // Offshore vertices drop into the void, so the coast reads as a cliff
      // instead of a flat sheet of ground hanging over space.
      const y = land ? h : h - TERRAIN_M.coastDrop;
      const rr = Math.hypot(x, z);
      const index = iz * verts + ix;
      positions[index * 3] = x;
      positions[index * 3 + 1] = y;
      positions[index * 3 + 2] = z;
      landFlags[index] = land ? 1 : 0;
      if (land) anyLand = true;

      if (land) {
        const slope = slopeAt(terrainData, x, z).deg;
        pickColor(h, slope, rr, scratch);
      } else {
        scratch.copy(PALETTE.voidEdge);
      }
      const shade = tint(x, z);
      colors[index * 3] = Math.min(1, scratch.r * shade);
      colors[index * 3 + 1] = Math.min(1, scratch.g * shade);
      colors[index * 3 + 2] = Math.min(1, scratch.b * shade);
    }
  }

  if (!anyLand) return null;

  const indices: number[] = [];
  for (let iz = 0; iz < segments; iz++) {
    for (let ix = 0; ix < segments; ix++) {
      const a = iz * verts + ix;
      const b = a + 1;
      const c = a + verts;
      const d = c + 1;
      if (!landFlags[a] && !landFlags[b] && !landFlags[c] && !landFlags[d]) continue;
      indices.push(a, c, b, b, c, d);
    }
  }
  if (indices.length === 0) return null;

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return { geometry, hasLand: true };
}

/**
 * Streams a vertex-coloured terrain mesh. Every chunk is built once at boot;
 * the per-frame work is only toggling `visible` on two pre-built LOD meshes.
 */
export function createTerrainRender(
  terrainData: TerrainData,
  scene: THREE.Scene,
): TerrainRender {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.96,
    metalness: 0.02,
  });

  const chunks: Chunk[] = [];
  for (let cz = 0; cz < TERRAIN_CHUNKS; cz++) {
    for (let cx = 0; cx < TERRAIN_CHUNKS; cx++) {
      const originX = -TERRAIN_M.half + cx * TERRAIN_CHUNK_SIZE;
      const originZ = -TERRAIN_M.half + cz * TERRAIN_CHUNK_SIZE;
      const high = buildGeometry(terrainData, originX, originZ, HIGH_STEP);
      const low = high ? buildGeometry(terrainData, originX, originZ, LOW_STEP) : null;

      let highMesh: THREE.Mesh | null = null;
      let lowMesh: THREE.Mesh | null = null;
      if (high) {
        highMesh = new THREE.Mesh(high.geometry, material);
        highMesh.receiveShadow = true;
        highMesh.frustumCulled = true;
        highMesh.matrixAutoUpdate = false;
        highMesh.visible = false;
        scene.add(highMesh);
      }
      if (low) {
        lowMesh = new THREE.Mesh(low.geometry, material);
        lowMesh.receiveShadow = true;
        lowMesh.frustumCulled = true;
        lowMesh.matrixAutoUpdate = false;
        lowMesh.visible = false;
        scene.add(lowMesh);
      }
      chunks.push({
        x: originX + TERRAIN_CHUNK_SIZE / 2,
        z: originZ + TERRAIN_CHUNK_SIZE / 2,
        high: highMesh,
        low: lowMesh,
        hasLand: high?.hasLand ?? false,
      });
    }
  }

  let lastX = Number.POSITIVE_INFINITY;
  let lastZ = Number.POSITIVE_INFINITY;
  let visibleCount = 0;

  const apply = (x: number, z: number): void => {
    let count = 0;
    for (const chunk of chunks) {
      if (!chunk.hasLand) continue;
      const distance = Math.hypot(chunk.x - x, chunk.z - z);
      const highOn = distance <= HIGH_RADIUS;
      const lowOn = !highOn && distance <= LOW_RADIUS;
      if (chunk.high) chunk.high.visible = highOn;
      if (chunk.low) chunk.low.visible = lowOn;
      if (highOn || lowOn) count += 1;
    }
    visibleCount = count;
  };

  return {
    update(x: number, z: number): void {
      if (Math.abs(x - lastX) + Math.abs(z - lastZ) < UPDATE_STEP) return;
      lastX = x;
      lastZ = z;
      apply(x, z);
    },
    visible(): number {
      return visibleCount;
    },
    dispose(): void {
      for (const chunk of chunks) {
        if (chunk.high) {
          scene.remove(chunk.high);
          chunk.high.geometry.dispose();
        }
        if (chunk.low) {
          scene.remove(chunk.low);
          chunk.low.geometry.dispose();
        }
      }
      material.dispose();
    },
  };
}
