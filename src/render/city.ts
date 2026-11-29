import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CityLayout, PoiPoint } from '../../shared/city';
import { getTerrain, heightAt, isLand } from '../../shared/terrain';

export interface CityRender {
  ground: THREE.Mesh;
  buildings: THREE.Mesh;
  treeTrunks: THREE.InstancedMesh;
  treeLeaves: THREE.InstancedMesh;
  mapCanvas: HTMLCanvasElement;
  texture: THREE.CanvasTexture;
  /** 0 = full day, 1 = deep night. Lights up windows and street lamps. */
  setNight(nightFactor: number): void;
}

export function createCityCanvas(layout: CityLayout, pixels = 2048): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = pixels;
  canvas.height = pixels;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D không khả dụng');

  const scale = pixels / layout.size;
  const half = layout.size / 2;
  const toPx = (value: number) => (value + half) * scale;
  const sizePx = (value: number) => value * scale;

  ctx.fillStyle = '#5d6553';
  ctx.fillRect(0, 0, pixels, pixels);

  ctx.fillStyle = '#484b51';
  for (let i = 0; i <= layout.blocksX; i++) {
    const x = -half + i * layout.pitch;
    ctx.fillRect(toPx(x - layout.roadWidth / 2), 0, sizePx(layout.roadWidth), pixels);
  }
  for (let j = 0; j <= layout.blocksZ; j++) {
    const z = -half + j * layout.pitch;
    ctx.fillRect(0, toPx(z - layout.roadWidth / 2), pixels, sizePx(layout.roadWidth));
  }

  for (const block of layout.blocks) {
    const x = toPx(block.x - block.w / 2);
    const z = toPx(block.z - block.d / 2);
    ctx.fillStyle = '#9d9e96';
    ctx.fillRect(x, z, sizePx(block.w), sizePx(block.d));

    const inset = layout.sidewalk;
    const inner = block.w - inset * 2;
    ctx.fillStyle =
      block.kind === 'park' ? '#4c6b3a' : block.kind === 'lot' ? '#6b6d66' : '#797b73';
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

  for (const building of layout.buildings) {
    ctx.fillStyle = '#63655d';
    ctx.fillRect(
      toPx(building.x - building.w / 2),
      toPx(building.z - building.d / 2),
      sizePx(building.w),
      sizePx(building.d),
    );
  }

  ctx.strokeStyle = '#d9cd92';
  ctx.lineWidth = Math.max(1, sizePx(0.28));
  ctx.setLineDash([sizePx(3.2), sizePx(4.5)]);
  for (let i = 0; i <= layout.blocksX; i++) {
    const x = -half + i * layout.pitch;
    ctx.beginPath();
    ctx.moveTo(toPx(x), 0);
    ctx.lineTo(toPx(x), pixels);
    ctx.stroke();
  }
  for (let j = 0; j <= layout.blocksZ; j++) {
    const z = -half + j * layout.pitch;
    ctx.beginPath();
    ctx.moveTo(0, toPx(z));
    ctx.lineTo(pixels, toPx(z));
    ctx.stroke();
  }
  ctx.setLineDash([]);

  ctx.strokeStyle = 'rgba(240, 240, 235, 0.42)';
  ctx.lineWidth = Math.max(1, sizePx(0.3));
  for (const spot of layout.parking) {
    const w = spot.yaw === 0 ? sizePx(2.4) : sizePx(5.2);
    const d = spot.yaw === 0 ? sizePx(5.2) : sizePx(2.4);
    ctx.strokeRect(toPx(spot.x) - w / 2, toPx(spot.z) - d / 2, w, d);
  }

  return canvas;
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

function addStreetLamps(
  layout: CityLayout,
  scene: THREE.Scene,
): { headMaterial: THREE.MeshStandardMaterial } {
  const terrain = getTerrain(layout.seed);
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
          // Lamps only stand on built ground; the void edge has no roads.
          if (!isLand(terrain, x, z)) continue;
          positions.push({ x, z, y: heightAt(terrain, x, z) });
        }
      }
    }
  }
  if (positions.length === 0) {
    return { headMaterial: new THREE.MeshStandardMaterial() };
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

  const poles = new THREE.InstancedMesh(poleGeometry, poleMaterial, positions.length);
  const heads = new THREE.InstancedMesh(headGeometry, headMaterial, positions.length);
  poles.castShadow = true;
  poles.receiveShadow = true;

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

  return { headMaterial };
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

export function createCityRender(layout: CityLayout, scene: THREE.Scene): CityRender {
  const mapCanvas = createCityCanvas(layout, 2048);
  const texture = new THREE.CanvasTexture(mapCanvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;

  const groundGeometry = new THREE.PlaneGeometry(layout.size, layout.size);
  groundGeometry.rotateX(-Math.PI / 2);
  const groundMaterial = new THREE.MeshStandardMaterial({
    map: texture,
    roughness: 0.96,
    metalness: 0,
    emissive: 0x3d4f6b,
    emissiveIntensity: 0,
  });
  const ground = new THREE.Mesh(groundGeometry, groundMaterial);
  ground.receiveShadow = true;
  scene.add(ground);

  const windowTexture = createWindowTexture();
  const windowEmissive = createWindowEmissiveTexture();
  const buildingMaterial = new THREE.MeshStandardMaterial({
    map: windowTexture,
    emissiveMap: windowEmissive,
    emissive: 0xffdca8,
    emissiveIntensity: 0,
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.04,
  });

  const geometries: THREE.BufferGeometry[] = [];
  for (const building of layout.buildings) {
    const geometry = new THREE.BoxGeometry(building.w, building.h, building.d);
    geometry.translate(building.x, building.y + building.h / 2, building.z);
    scaleBoxUV(geometry, building.w, building.h, building.d);

    const color = new THREE.Color(building.color);
    const count = geometry.attributes.position.count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      colors[i * 3] = color.r;
      colors[i * 3 + 1] = color.g;
      colors[i * 3 + 2] = color.b;
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometries.push(geometry);
  }

  let buildings: THREE.Mesh;
  if (geometries.length > 0) {
    const merged = mergeGeometries(geometries, false);
    if (!merged) throw new Error('Không thể gộp geometry toà nhà');
    for (const geometry of geometries) geometry.dispose();
    buildings = new THREE.Mesh(merged, buildingMaterial);
    buildings.castShadow = true;
    buildings.receiveShadow = true;
    buildings.frustumCulled = false;
    scene.add(buildings);
  } else {
    buildings = new THREE.Mesh(new THREE.BufferGeometry(), buildingMaterial);
  }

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

  addPoiMarkers(layout.pois, scene);
  const lamps = addStreetLamps(layout, scene);

  return {
    ground,
    buildings,
    treeTrunks,
    treeLeaves,
    mapCanvas,
    texture,
    setNight(nightFactor: number) {
      const night = Math.max(0, Math.min(1, nightFactor));
      buildingMaterial.emissiveIntensity = night * 0.85;
      groundMaterial.emissiveIntensity = night * 0.6;
      lamps.headMaterial.emissiveIntensity = night * 2.8;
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
};

function addPoiMarkers(pois: PoiPoint[], scene: THREE.Scene): void {
  for (const poi of pois) {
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
        // Garage arch frame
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

    scene.add(group);
  }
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

  // The `H`: two uprights and a crossbar, all laid flat on the slab.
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
