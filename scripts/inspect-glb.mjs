// Inspect a GLB: meshes, skins, animations, materials, bounds.
//
// Usage:
//   node scripts/inspect-glb.mjs scripts/raw-assets/model-3d/man.glb

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const file = resolve(process.argv[2] ?? '');
const buf = readFileSync(file);

if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error('not a GLB');
const version = buf.readUInt32LE(4);
const total = buf.readUInt32LE(8);

let offset = 12;
let json = null;
let binLength = 0;
while (offset < total) {
  const len = buf.readUInt32LE(offset);
  const type = buf.readUInt32LE(offset + 4);
  const data = buf.subarray(offset + 8, offset + 8 + len);
  if (type === 0x4e4f534a) json = JSON.parse(data.toString('utf8'));
  else if (type === 0x004e4942) binLength = len;
  offset += 8 + len + ((4 - (len % 4)) % 4);
}

const g = json;
const mb = (n) => `${(n / 1024 / 1024).toFixed(2)} MB`;

console.log(`file        ${file}`);
console.log(`size        ${mb(buf.length)}  (glb v${version}, bin ${mb(binLength)})`);
console.log(`generator   ${g.asset?.generator ?? '?'}  gltf ${g.asset?.version ?? '?'}`);
console.log(`counts      meshes=${g.meshes?.length ?? 0} nodes=${g.nodes?.length ?? 0} `
  + `skins=${g.skins?.length ?? 0} materials=${g.materials?.length ?? 0} `
  + `textures=${g.textures?.length ?? 0} images=${g.images?.length ?? 0} `
  + `animations=${g.animations?.length ?? 0}`);

if (g.scenes?.[0]?.nodes) {
  const rootNames = g.scenes[0].nodes.map((i) => g.nodes[i]?.name ?? `#${i}`);
  console.log(`root nodes  ${rootNames.join(', ')}`);
}

console.log('\n-- meshes --');
(g.meshes ?? []).forEach((m, i) => {
  let tris = 0;
  let verts = 0;
  let hasSkin = false;
  let hasJoints = false;
  for (const prim of m.primitives ?? []) {
    const acc = g.accessors[prim.indices];
    if (acc) tris += acc.count / 3;
    const pos = g.accessors[prim.attributes?.POSITION];
    if (pos) verts += pos.count;
    if (prim.attributes?.JOINTS_0 !== undefined) hasJoints = true;
    if (prim.attributes?.WEIGHTS_0 !== undefined) hasSkin = true;
  }
  const nodeWithMesh = (g.nodes ?? []).find((n) => n.mesh === i);
  console.log(`  ${String(i).padStart(2)} ${m.name ?? '(unnamed)'}  `
    + `tris=${Math.round(tris)} verts=${verts} prims=${m.primitives?.length ?? 0} `
    + `joints=${hasJoints} weights=${hasSkin} `
    + `skinned=${nodeWithMesh?.skin !== undefined}`);
});

console.log('\n-- skins --');
(g.skins ?? []).forEach((s, i) => {
  const names = (s.joints ?? []).map((j) => g.nodes[j]?.name ?? `#${j}`);
  console.log(`  ${i}: ${names.length} joints, skeleton=${s.skeleton ?? '-'}`);
  console.log(`     ${names.join(', ')}`);
});

console.log('\n-- animations --');
(g.animations ?? []).forEach((a, i) => {
  let maxT = 0;
  for (const s of a.samplers ?? []) {
    const acc = g.accessors[s.input];
    if (acc?.max?.[0] !== undefined) maxT = Math.max(maxT, acc.max[0]);
  }
  console.log(`  ${i}: ${a.name ?? '(unnamed)'}  channels=${a.channels?.length ?? 0} `
    + `duration=${maxT.toFixed(2)}s`);
});

console.log('\n-- materials --');
(g.materials ?? []).forEach((m, i) => {
  const pbr = m.pbrMetallicRoughness ?? {};
  const base = pbr.baseColorTexture ? `tex#${pbr.baseColorTexture.index}` : 'color';
  const baseColor = pbr.baseColorFactor
    ? `[${pbr.baseColorFactor.map((v) => v.toFixed(2)).join(', ')}]` : '-';
  console.log(`  ${i}: ${m.name ?? '(unnamed)'}  base=${base} ${baseColor} `
    + `metal=${pbr.metallicFactor ?? 1} rough=${pbr.roughnessFactor ?? 1} `
    + `mr=${pbr.metallicRoughnessTexture ? `tex#${pbr.metallicRoughnessTexture.index}` : 'no'} `
    + `normal=${m.normalTexture ? `tex#${m.normalTexture.index}` : 'no'}`);
});

console.log('\n-- images --');
(g.images ?? []).forEach((img, i) => {
  const bv = img.bufferView !== undefined ? g.bufferViews[img.bufferView] : null;
  console.log(`  ${i}: ${img.name ?? '(unnamed)'} ${img.mimeType ?? ''} `
    + `${bv ? mb(bv.byteLength) : '?'}${img.uri ? ` uri=${img.uri}` : ''}`);
});

console.log('\n-- POSITION bounds (model space) --');
let min = [Infinity, Infinity, Infinity];
let max = [-Infinity, -Infinity, -Infinity];
for (const m of g.meshes ?? []) {
  for (const prim of m.primitives ?? []) {
    const acc = g.accessors[prim.attributes?.POSITION];
    if (!acc?.min || !acc?.max) continue;
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], acc.min[k]);
      max[k] = Math.max(max[k], acc.max[k]);
    }
  }
}
console.log(`  min [${min.map((v) => v.toFixed(3)).join(', ')}]`);
console.log(`  max [${max.map((v) => v.toFixed(3)).join(', ')}]`);
console.log(`  size [${max.map((v, i) => (v - min[i]).toFixed(3)).join(', ')}]`);
