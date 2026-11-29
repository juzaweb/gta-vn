import * as THREE from 'three';
import type { CityLayout, PoiPoint } from '../../shared/city';
import { TERRAIN_M, getTerrain, heightAt, isLand } from '../../shared/terrain';
import type { TerrainData } from '../../shared/terrain';
import { createBuildingRender } from './buildings';
import type { BuildingRender } from './buildings';
import { createRoadRender } from './roads';
import type { RoadRender } from './roads';
import { createTerrainRender } from './terrain';
import type { TerrainRender } from './terrain';

const POI_VISIBLE_RADIUS = 700;
const POI_UPDATE_STEP = 48;

export interface CityRenderStats {
  terrainChunks: number;
  roadChunks: number;
  buildingChunks: number;
}

export interface CityRender {
  /** Baked top-down canvas for the minimap and the full-screen map. */
  mapCanvas: HTMLCanvasElement;
  /** 0 = full day, 1 = deep night. Lights up windows and street lamps. */
  setNight(nightFactor: number): void;
  /** Stream terrain, roads, buildings and POIs around the player. */
  update(x: number, y: number, z: number): void;
  stats(): CityRenderStats;
  dispose(): void;
}

const MAP_COLORS = {
  space: '#070b12',
  cityGround: '#55574f',
  lowRock: '#333842',
  grass: '#3f5740',
  lowland: '#525b3c',
  dry: '#6a6547',
  rock: '#77705f',
  peak: '#9aa0a6',
  asphalt: '#3a3d43',
  sidewalk: '#8b8d85',
  lot: '#6b6d66',
  buildInner: '#797b73',
  building: '#5f6159',
  lane: '#d9cd92',
  parking: 'rgba(240, 240, 235, 0.42)',
};

function mapLandColor(h: number, rr: number): string {
  if (rr <= TERRAIN_M.cityDisc) return MAP_COLORS.cityGround;
  if (h < -10) return MAP_COLORS.lowRock;
  if (h < 8) return MAP_COLORS.grass;
  if (h < 30) return MAP_COLORS.lowland;
  if (h < 70) return MAP_COLORS.dry;
  if (h < 115) return MAP_COLORS.rock;
  return MAP_COLORS.peak;
}

/** Nearest heightfield sample, for the cheap top-down map shading. */
function sampleGrid(terrainData: TerrainData, x: number, z: number): { h: number; land: boolean } {
  const n = terrainData.n;
  const res = terrainData.res;
  const ix = Math.min(n - 1, Math.max(0, Math.round((x + terrainData.half) / res)));
  const iz = Math.min(n - 1, Math.max(0, Math.round((z + terrainData.half) / res)));
  const index = iz * n + ix;
  return { h: terrainData.heights[index], land: terrainData.land[index] > 127 };
}

/**
 * Bakes a top-down map for the UI only. The world itself no longer uses this
 * texture, so it can stay at one map-friendly resolution.
 */
export function createCityCanvas(
  layout: CityLayout,
  terrainData: TerrainData,
  pixels = 2048,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = pixels;
  canvas.height = pixels;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D không khả dụng');

  const scale = pixels / layout.size;
  const half = layout.size / 2;
  const toPx = (value: number) => (value + half) * scale;
  const sizePx = (value: number) => value * scale;

  ctx.fillStyle = MAP_COLORS.space;
  ctx.fillRect(0, 0, pixels, pixels);

  // Shade the asteroid with a coarse 4 px grid; only the land mask is drawn.
  const cell = 4;
  for (let py = 0; py < pixels; py += cell) {
    const z = (py + cell / 2) / scale - half;
    for (let px = 0; px < pixels; px += cell) {
      const x = (px + cell / 2) / scale - half;
      const sample = sampleGrid(terrainData, x, z);
      if (!sample.land) continue;
      ctx.fillStyle = mapLandColor(sample.h, Math.hypot(x, z));
      ctx.fillRect(px, py, cell, cell);
    }
  }

  // Asphalt strips, drawn only on solid ground.
  const roadHalf = layout.roadWidth / 2;
  ctx.fillStyle = MAP_COLORS.asphalt;
  const piece = 24;
  for (let i = 0; i <= layout.blocksX; i++) {
    const centre = -half + i * layout.pitch;
    for (let z = -half; z < half; z += piece) {
      if (!isLand(terrainData, centre, z + piece / 2)) continue;
      ctx.fillRect(
        toPx(centre - roadHalf),
        toPx(z),
        sizePx(layout.roadWidth),
        Math.ceil(sizePx(piece)),
      );
    }
  }
  for (let j = 0; j <= layout.blocksZ; j++) {
    const centre = -half + j * layout.pitch;
    for (let x = -half; x < half; x += piece) {
      if (!isLand(terrainData, x + piece / 2, centre)) continue;
      ctx.fillRect(
        toPx(x),
        toPx(centre - roadHalf),
        Math.ceil(sizePx(piece)),
        sizePx(layout.roadWidth),
      );
    }
  }

  for (const block of layout.blocks) {
    const x = toPx(block.x - block.w / 2);
    const z = toPx(block.z - block.d / 2);
    ctx.fillStyle = MAP_COLORS.sidewalk;
    ctx.fillRect(x, z, sizePx(block.w), sizePx(block.d));

    const inset = layout.sidewalk;
    const inner = block.w - inset * 2;
    ctx.fillStyle =
      block.kind === 'park'
        ? '#4c6b3a'
        : block.kind === 'lot'
          ? MAP_COLORS.lot
          : MAP_COLORS.buildInner;
    ctx.fillRect(
      toPx(block.x - inner / 2),
      toPx(block.z - inner / 2),
      sizePx(inner),
      sizePx(inner),
    );

    if (block.kind === 'park') {
      ctx.fillStyle = '#3f5c30';
      const path = inner * 0.16;
      ctx.fillRect(toPx(block.x - path / 2), z, sizePx(path), sizePx(block.d));
      ctx.fillRect(x, toPx(block.z - path / 2), sizePx(block.w), sizePx(path));
    }
  }

  ctx.fillStyle = MAP_COLORS.building;
  for (const building of layout.buildings) {
    ctx.fillRect(
      toPx(building.x - building.w / 2),
      toPx(building.z - building.d / 2),
      sizePx(building.w),
      sizePx(building.d),
    );
  }

  ctx.strokeStyle = MAP_COLORS.lane;
  ctx.lineWidth = Math.max(1, sizePx(0.28));
  ctx.setLineDash([sizePx(3.2), sizePx(4.5)]);
  for (let i = 0; i <= layout.blocksX; i++) {
    const x = -half + i * layout.pitch;
    for (let z = -half; z < half; z += piece) {
      if (!isLand(terrainData, x, z + piece / 2)) continue;
      ctx.beginPath();
      ctx.moveTo(toPx(x), toPx(z));
      ctx.lineTo(toPx(x), toPx(z + piece));
      ctx.stroke();
    }
  }
  for (let j = 0; j <= layout.blocksZ; j++) {
    const z = -half + j * layout.pitch;
    for (let x = -half; x < half; x += piece) {
      if (!isLand(terrainData, x + piece / 2, z)) continue;
      ctx.beginPath();
      ctx.moveTo(toPx(x), toPx(z));
      ctx.lineTo(toPx(x + piece), toPx(z));
      ctx.stroke();
    }
  }
  ctx.setLineDash([]);

  ctx.strokeStyle = MAP_COLORS.parking;
  ctx.lineWidth = Math.max(1, sizePx(0.3));
  for (const spot of layout.parking) {
    const w = spot.yaw === 0 ? sizePx(2.4) : sizePx(5.2);
    const d = spot.yaw === 0 ? sizePx(5.2) : sizePx(2.4);
    ctx.strokeRect(toPx(spot.x) - w / 2, toPx(spot.z) - d / 2, w, d);
  }

  return canvas;
}

function addStreetLamps(
  layout: CityLayout,
  terrainData: TerrainData,
  scene: THREE.Scene,
): { headMaterial: THREE.MeshStandardMaterial; meshes: THREE.InstancedMesh[]; geometries: THREE.BufferGeometry[]; materials: THREE.Material[] } {
  const half = layout.size / 2;
  const offset = layout.roadWidth / 2 + 1.4;
  const positions: Array<{ x: number; z: number; y: number }> = [];
  for (let i = 0; i <= layout.blocksX; i++) {
    for (let j = 0; j <= layout.blocksZ; j++) {
      const cx = -half + i * layout.pitch;
      const cz = -half + j * layout.pitch;
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const x = cx + sx * offset;
          const z = cz + sz * offset;
          if (Math.abs(x) > half - 3 || Math.abs(z) > half - 3) continue;
          if (!isLand(terrainData, x, z)) continue;
          positions.push({ x, z, y: heightAt(terrainData, x, z) });
        }
      }
    }
  }

  const poleGeometry = new THREE.CylinderGeometry(0.1, 0.15, 4.9, 6);
  const poleMaterial = new THREE.MeshStandardMaterial({
    color: 0x2b3037,
    roughness: 0.72,
    metalness: 0.25,
  });
  const headGeometry = new THREE.BoxGeometry(0.66, 0.18, 0.32);
  const headMaterial = new THREE.MeshStandardMaterial({
    color: 0x34383f,
    emissive: 0xffd9a0,
    emissiveIntensity: 0,
    roughness: 0.4,
  });
  const geometries = [poleGeometry, headGeometry];
  const materials = [poleMaterial, headMaterial];
  const count = positions.length;
  if (count === 0) {
    return { headMaterial, meshes: [], geometries, materials };
  }

  const poles = new THREE.InstancedMesh(poleGeometry, poleMaterial, count);
  const heads = new THREE.InstancedMesh(headGeometry, headMaterial, count);
  poles.castShadow = true;
  poles.receiveShadow = true;
  // The instance matrices scatter far beyond the origin, so skip the
  // per-geometry bounding sphere test and keep both draws alive.
  poles.frustumCulled = false;
  heads.frustumCulled = false;

  const dummy = new THREE.Object3D();
  positions.forEach((spot, index) => {
    dummy.position.set(spot.x, spot.y + 2.45, spot.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    poles.setMatrixAt(index, dummy.matrix);

    dummy.position.set(spot.x, spot.y + 4.92, spot.z);
    dummy.updateMatrix();
    heads.setMatrixAt(index, dummy.matrix);
  });
  poles.instanceMatrix.needsUpdate = true;
  heads.instanceMatrix.needsUpdate = true;
  scene.add(poles, heads);

  return { headMaterial, meshes: [poles, heads], geometries, materials };
}

function createTreeRender(
  layout: CityLayout,
  scene: THREE.Scene,
): {
  meshes: THREE.InstancedMesh[];
  geometries: THREE.BufferGeometry[];
  materials: THREE.Material[];
} {
  const trunkGeometry = new THREE.CylinderGeometry(0.18, 0.26, 1.9, 6);
  const leafGeometry = new THREE.IcosahedronGeometry(1.55, 0);
  const trunkMaterial = new THREE.MeshStandardMaterial({ color: 0x5b4633, roughness: 1 });
  const leafMaterial = new THREE.MeshStandardMaterial({
    color: 0x45703a,
    roughness: 1,
    flatShading: true,
  });

  const count = layout.trees.length;
  const treeTrunks = new THREE.InstancedMesh(trunkGeometry, trunkMaterial, count);
  const treeLeaves = new THREE.InstancedMesh(leafGeometry, leafMaterial, count);
  treeTrunks.castShadow = true;
  treeTrunks.receiveShadow = true;
  treeLeaves.castShadow = true;
  treeLeaves.receiveShadow = true;
  treeTrunks.frustumCulled = false;
  treeLeaves.frustumCulled = false;

  const dummy = new THREE.Object3D();
  layout.trees.forEach((tree, index) => {
    dummy.position.set(tree.x, tree.y + 0.95 * tree.scale, tree.z);
    dummy.scale.setScalar(tree.scale);
    dummy.rotation.set(0, tree.x * 0.35, 0);
    dummy.updateMatrix();
    treeTrunks.setMatrixAt(index, dummy.matrix);

    dummy.position.set(tree.x, tree.y + 2.25 * tree.scale, tree.z);
    dummy.rotation.set(tree.z * 0.2, tree.x * 0.6, 0);
    dummy.updateMatrix();
    treeLeaves.setMatrixAt(index, dummy.matrix);
  });
  treeTrunks.instanceMatrix.needsUpdate = true;
  treeLeaves.instanceMatrix.needsUpdate = true;
  scene.add(treeTrunks, treeLeaves);

  return {
    meshes: [treeTrunks, treeLeaves],
    geometries: [trunkGeometry, leafGeometry],
    materials: [trunkMaterial, leafMaterial],
  };
}

interface PoiMarkerStream {
  update(x: number, z: number): void;
  dispose(): void;
}

/**
 * Builds each POI marker on first approach and then only toggles `visible`, so
 * 132 facades never cost 132 draw calls at once.
 */
function createPoiMarkerStream(pois: PoiPoint[], scene: THREE.Scene): PoiMarkerStream {
  const groups = new Map<number, THREE.Group>();

  const ensure = (poi: PoiPoint): THREE.Group => {
    const existing = groups.get(poi.id);
    if (existing) return existing;
    const group = buildPoiGroup(poi);
    group.visible = false;
    scene.add(group);
    groups.set(poi.id, group);
    return group;
  };

  let lastX = Number.POSITIVE_INFINITY;
  let lastZ = Number.POSITIVE_INFINITY;

  return {
    update(x: number, z: number): void {
      if (Math.abs(x - lastX) + Math.abs(z - lastZ) < POI_UPDATE_STEP) return;
      lastX = x;
      lastZ = z;
      for (const poi of pois) {
        const distance = Math.hypot(poi.x - x, poi.z - z);
        if (distance <= POI_VISIBLE_RADIUS) {
          ensure(poi).visible = true;
        } else {
          const group = groups.get(poi.id);
          if (group) group.visible = false;
        }
      }
    },
    dispose(): void {
      for (const group of groups.values()) {
        scene.remove(group);
        group.traverse((object) => {
          if (object instanceof THREE.Mesh || object instanceof THREE.LineSegments) {
            object.geometry.dispose();
            const material = object.material as THREE.Material | THREE.Material[];
            if (Array.isArray(material)) for (const item of material) item.dispose();
            else material.dispose();
          }
        });
      }
      groups.clear();
    },
  };
}

export function createCityRender(layout: CityLayout, scene: THREE.Scene): CityRender {
  const terrainData = getTerrain(layout.seed);
  const mapCanvas = createCityCanvas(layout, terrainData, 2048);

  const terrain: TerrainRender = createTerrainRender(terrainData, scene);
  const roads: RoadRender = createRoadRender(layout, terrainData, scene);
  const buildings: BuildingRender = createBuildingRender(layout, scene);
  const poiMarkers = createPoiMarkerStream(layout.pois, scene);
  const trees = createTreeRender(layout, scene);
  const lamps = addStreetLamps(layout, terrainData, scene);

  let lastX = Number.POSITIVE_INFINITY;
  let lastZ = Number.POSITIVE_INFINITY;

  return {
    mapCanvas,
    setNight(nightFactor: number) {
      const night = Math.max(0, Math.min(1, nightFactor));
      buildings.setNight(night);
      lamps.headMaterial.emissiveIntensity = night * 2.8;
    },
    update(x: number, _y: number, z: number): void {
      // Each subsystem keeps its own threshold; this is only a cheap guard.
      if (Math.abs(x - lastX) + Math.abs(z - lastZ) < 1) {
        return;
      }
      lastX = x;
      lastZ = z;
      terrain.update(x, z);
      roads.update(x, z);
      buildings.update(x, z);
      poiMarkers.update(x, z);
    },
    stats(): CityRenderStats {
      return {
        terrainChunks: terrain.visible(),
        roadChunks: roads.visible(),
        buildingChunks: buildings.visible(),
      };
    },
    dispose(): void {
      terrain.dispose();
      roads.dispose();
      buildings.dispose();
      poiMarkers.dispose();
      for (const mesh of trees.meshes) scene.remove(mesh);
      for (const mesh of lamps.meshes) scene.remove(mesh);
      for (const geometry of [...trees.geometries, ...lamps.geometries]) geometry.dispose();
      for (const material of [...trees.materials, ...lamps.materials]) material.dispose();
    },
  };
}

const POI_COLORS: Record<PoiPoint['kind'], number> = {
  ammu: 0xe63946,
  spray: 0x2f80ed,
  customs: 0x9b5de5,
  robbery: 0xf0b429,
  delivery: 0xff7b00,
  safehouse: 0x4bd488,
  bank: 0xf5c518,
  fence: 0xc084fc,
  bounty: 0xff4d3d,
  casino: 0xe879f9,
  helipad: 0xf0b429,
  taxi: 0xffd166,
};

function buildPoiGroup(poi: PoiPoint): THREE.Group {
  const color = POI_COLORS[poi.kind];
  const group = new THREE.Group();
  group.position.set(poi.x, poi.y, poi.z);
  group.rotation.y = poi.yaw;

  const ringGeo = new THREE.RingGeometry(poi.radius - 0.25, poi.radius, 28);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.72,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.y = 0.06;
  group.add(ring);

  if (poi.kind === 'safehouse') {
    addSafehouseBuilding(poi, color, ringMat, group);
  } else if (poi.kind === 'helipad') {
    addHelipad(poi, group, ringMat);
  } else {
    const beamGeo = new THREE.CylinderGeometry(0.18, 0.26, 6.5, 10, 1, true);
    const beamMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.y = 3.25;
    group.add(beam);

    if (poi.kind === 'spray') {
      const postMat = new THREE.MeshStandardMaterial({ color: 0x2b4162, roughness: 0.6 });
      const signMat = new THREE.MeshStandardMaterial({
        color: 0x2f80ed,
        emissive: 0x1b4f9c,
        emissiveIntensity: 0.7,
      });
      const leftPost = new THREE.Mesh(new THREE.BoxGeometry(0.45, 3.6, 0.45), postMat);
      leftPost.position.set(-3.2, 1.8, 0);
      const rightPost = new THREE.Mesh(new THREE.BoxGeometry(0.45, 3.6, 0.45), postMat);
      rightPost.position.set(3.2, 1.8, 0);
      const topBar = new THREE.Mesh(new THREE.BoxGeometry(7.0, 0.75, 0.65), signMat);
      topBar.position.set(0, 3.85, 0);
      group.add(leftPost, rightPost, topBar);
    } else if (poi.kind === 'bank') {
      addBankFacade(poi, color, group);
    } else if (poi.kind === 'bounty') {
      addBountyBoard(poi, color, group);
    } else if (poi.kind === 'casino') {
      addCasinoFacade(poi, color, group);
    } else {
      const kioskMat = new THREE.MeshStandardMaterial({ color: 0x222730, roughness: 0.75 });
      const signMat = new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.65,
      });
      const base = new THREE.Mesh(new THREE.BoxGeometry(1.4, 2.2, 1.4), kioskMat);
      base.position.set(poi.radius * 0.75, 1.1, 0);
      const sign = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.55, 1.5), signMat);
      sign.position.set(poi.radius * 0.75, 2.5, 0);
      group.add(base, sign);
    }
  }

  return group;
}

/** Bounty notice board: a lit frame with a red-orange wanted poster panel. */
function addBountyBoard(poi: PoiPoint, color: number, group: THREE.Group): void {
  const postMat = new THREE.MeshStandardMaterial({ color: 0x2a2320, roughness: 0.85 });
  const panelMat = new THREE.MeshStandardMaterial({
    color: 0x2b1512,
    emissive: color,
    emissiveIntensity: 0.55,
    roughness: 0.6,
  });
  const signMat = new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: 0.9,
  });

  const offset = poi.radius * 0.8;
  const leftPost = new THREE.Mesh(new THREE.BoxGeometry(0.28, 3.4, 0.28), postMat);
  leftPost.position.set(offset - 1.5, 1.7, 0);
  const rightPost = new THREE.Mesh(new THREE.BoxGeometry(0.28, 3.4, 0.28), postMat);
  rightPost.position.set(offset + 1.5, 1.7, 0);
  const panel = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.9, 0.18), panelMat);
  panel.position.set(offset, 2.45, 0);
  panel.castShadow = true;
  const topBar = new THREE.Mesh(new THREE.BoxGeometry(3.7, 0.34, 0.34), signMat);
  topBar.position.set(offset, 3.6, 0);
  const board = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.1, 0.08), signMat);
  board.position.set(offset, 2.45, 0.14);
  group.add(leftPost, rightPost, panel, topBar, board);
}

/** Neon casino front with three slot cabinets and a roulette table. */
function addCasinoFacade(poi: PoiPoint, color: number, group: THREE.Group): void {
  const wallMat = new THREE.MeshStandardMaterial({ color: 0x2a1f3d, roughness: 0.72 });
  const trimMat = new THREE.MeshStandardMaterial({
    color: 0x1a1426,
    roughness: 0.55,
    metalness: 0.35,
  });
  const signMat = new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: 1.1,
  });
  const screenMat = new THREE.MeshStandardMaterial({
    color: 0xfff1a8,
    emissive: 0xffd166,
    emissiveIntensity: 0.9,
  });
  const feltMat = new THREE.MeshStandardMaterial({ color: 0x1f6b3f, roughness: 0.95 });

  const width = 9.2;
  const depth = 5.4;
  const height = 5.2;
  const backZ = -depth / 2 - poi.radius + 1.4;
  const body = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), wallMat);
  body.position.set(0, height / 2, backZ);
  body.castShadow = true;
  body.receiveShadow = true;

  const marquee = new THREE.Mesh(new THREE.BoxGeometry(width * 0.9, 1.0, 0.32), signMat);
  marquee.position.set(0, height * 0.82, backZ + depth / 2 + 0.2);

  const awning = new THREE.Mesh(new THREE.BoxGeometry(width, 0.28, 1.6), trimMat);
  awning.position.set(0, height * 0.62, backZ + depth / 2 + 0.7);

  group.add(body, marquee, awning);

  const cabinetMat = new THREE.MeshStandardMaterial({ color: 0x3b2b52, roughness: 0.6 });
  for (let i = 0; i < 3; i++) {
    const x = -2.6 + i * 1.7;
    const cabinet = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.9, 0.9), cabinetMat);
    cabinet.position.set(x, 0.95, -1.4);
    cabinet.castShadow = true;
    const screen = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.62, 0.06), screenMat);
    screen.position.set(x, 1.55, -0.93);
    group.add(cabinet, screen);
  }

  const tableBase = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.05, 0.18, 24), feltMat);
  tableBase.position.set(2.6, 0.95, -1.4);
  const tableLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.32, 0.9, 10), trimMat);
  tableLeg.position.set(2.6, 0.45, -1.4);
  const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.09, 8, 24), signMat);
  wheel.rotation.x = -Math.PI / 2;
  wheel.position.set(2.6, 1.08, -1.4);
  group.add(tableBase, tableLeg, wheel);
}

/** A compact bank branch with a lit sign and a vault door behind the counter. */
function addBankFacade(poi: PoiPoint, color: number, group: THREE.Group): void {
  const wallMat = new THREE.MeshStandardMaterial({ color: 0x39404c, roughness: 0.78 });
  const signMat = new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: 0.85,
  });
  const doorMat = new THREE.MeshStandardMaterial({ color: 0x14181f, roughness: 0.6 });

  const width = 7.2;
  const depth = 4.6;
  const height = 4.6;
  const body = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), wallMat);
  body.position.set(0, height / 2, -depth / 2 - poi.radius + 1.4);
  body.castShadow = true;
  body.receiveShadow = true;

  const sign = new THREE.Mesh(new THREE.BoxGeometry(width * 0.82, 0.72, 0.26), signMat);
  sign.position.set(body.position.x, height * 0.8, body.position.z + depth / 2 + 0.16);

  const door = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.5, 0.24), doorMat);
  door.position.set(body.position.x, 1.25, body.position.z + depth / 2 + 0.14);

  group.add(body, sign, door);
}

/** Concrete helipad with a painted yellow `H` and a low windsock mast. */
function addHelipad(poi: PoiPoint, group: THREE.Group, ringMat: THREE.MeshBasicMaterial): void {
  ringMat.opacity = 0;
  const radius = poi.radius;

  const slabMaterial = new THREE.MeshStandardMaterial({ color: 0x4a4e55, roughness: 0.92 });
  const slabGeometry = new THREE.CylinderGeometry(radius, radius, 0.16, 32);
  const slab = new THREE.Mesh(slabGeometry, slabMaterial);
  slab.position.y = 0.08;
  slab.receiveShadow = true;
  group.add(slab);

  const paintMaterial = new THREE.MeshBasicMaterial({
    color: 0xf0b429,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const ringGeometry = new THREE.RingGeometry(radius * 0.74, radius * 0.86, 40);
  ringGeometry.rotateX(-Math.PI / 2);
  const ring = new THREE.Mesh(ringGeometry, paintMaterial);
  ring.position.y = 0.17;
  group.add(ring);

  const bar = radius * 0.16;
  const span = radius * 0.62;
  for (const side of [-1, 1]) {
    const upright = new THREE.Mesh(new THREE.PlaneGeometry(bar, span), paintMaterial);
    upright.rotation.x = -Math.PI / 2;
    upright.position.set(side * radius * 0.28, 0.17, 0);
    group.add(upright);
  }
  const crossbar = new THREE.Mesh(new THREE.PlaneGeometry(radius * 0.56, bar), paintMaterial);
  crossbar.rotation.x = -Math.PI / 2;
  crossbar.position.y = 0.17;
  group.add(crossbar);

  const mastMaterial = new THREE.MeshStandardMaterial({ color: 0x2b3037, roughness: 0.7 });
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 3.4, 6), mastMaterial);
  mast.position.set(radius * 0.92, 1.7, radius * 0.92);
  mast.castShadow = true;
  group.add(mast);

  const sockMaterial = new THREE.MeshBasicMaterial({ color: 0xff7b00, side: THREE.DoubleSide });
  const sock = new THREE.Mesh(new THREE.ConeGeometry(0.34, 1.15, 8, 1, true), sockMaterial);
  sock.rotation.z = Math.PI / 2;
  sock.position.set(radius * 0.92 - 0.7, 3.3, radius * 0.92);
  group.add(sock);
}

/** A small apartment block with a lit doorway, a garage and a house sign. */
function addSafehouseBuilding(
  poi: PoiPoint,
  color: number,
  ringMat: THREE.MeshBasicMaterial,
  group: THREE.Group,
): void {
  const wallMat = new THREE.MeshStandardMaterial({ color: 0x6b6f78, roughness: 0.9 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x3f434b, roughness: 0.85 });
  const doorMat = new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: 0.85,
  });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x2a2f37, roughness: 0.8 });

  const width = 8.4;
  const depth = 7.2;
  const height = 6.4;
  const body = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), wallMat);
  body.position.set(0, height / 2, -depth / 2 - poi.radius + 0.6);
  body.castShadow = true;
  body.receiveShadow = true;

  const roof = new THREE.Mesh(new THREE.BoxGeometry(width + 0.7, 0.45, depth + 0.7), roofMat);
  roof.position.set(body.position.x, height + 0.2, body.position.z);
  roof.castShadow = true;

  const door = new THREE.Mesh(new THREE.BoxGeometry(1.9, 2.5, 0.22), doorMat);
  door.position.set(body.position.x, 1.3, body.position.z + depth / 2 + 0.05);

  const step = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.16, 1.1), trimMat);
  step.position.set(body.position.x, 0.08, body.position.z + depth / 2 + 0.6);

  const garage = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.6, 0.28), trimMat);
  const garageX = body.position.x + width / 2 - 2.3;
  garage.position.set(garageX, 1.3, body.position.z + depth / 2 + 0.05);

  const signMat = new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: 0.9,
  });
  const sign = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.5, 0.24), signMat);
  sign.position.set(body.position.x, 3.4, body.position.z + depth / 2 + 0.06);

  group.add(body, roof, door, step, garage, sign);
  ringMat.opacity = 0.85;
}
