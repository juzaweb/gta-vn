import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CityLayout } from '../../shared/city';

export interface CityRender {
  ground: THREE.Mesh;
  buildings: THREE.Mesh;
  treeTrunks: THREE.InstancedMesh;
  treeLeaves: THREE.InstancedMesh;
  mapCanvas: HTMLCanvasElement;
  texture: THREE.CanvasTexture;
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
  const ground = new THREE.Mesh(
    groundGeometry,
    new THREE.MeshStandardMaterial({ map: texture, roughness: 0.96, metalness: 0 }),
  );
  ground.receiveShadow = true;
  scene.add(ground);

  const windowTexture = createWindowTexture();
  const buildingMaterial = new THREE.MeshStandardMaterial({
    map: windowTexture,
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.04,
  });

  const geometries: THREE.BufferGeometry[] = [];
  for (const building of layout.buildings) {
    const geometry = new THREE.BoxGeometry(building.w, building.h, building.d);
    geometry.translate(building.x, building.h / 2, building.z);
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
    dummy.position.set(tree.x, 0.95 * tree.scale, tree.z);
    dummy.scale.setScalar(tree.scale);
    dummy.rotation.set(0, tree.x * 0.35, 0);
    dummy.updateMatrix();
    treeTrunks.setMatrixAt(index, dummy.matrix);

    dummy.position.set(tree.x, 2.25 * tree.scale, tree.z);
    dummy.rotation.set(tree.z * 0.2, tree.x * 0.6, 0);
    dummy.updateMatrix();
    treeLeaves.setMatrixAt(index, dummy.matrix);
  });
  treeTrunks.instanceMatrix.needsUpdate = true;
  treeLeaves.instanceMatrix.needsUpdate = true;
  scene.add(treeTrunks, treeLeaves);

  return { ground, buildings, treeTrunks, treeLeaves, mapCanvas, texture };
}
