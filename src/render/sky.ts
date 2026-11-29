import * as THREE from 'three';
import { hashString, mulberry32 } from '../../shared/rng';

const SKY_RADIUS = 900;
const STAR_RADIUS = 860;
const PLANET_DISTANCE = 740;

export interface SkyPalette {
  top: THREE.Color;
  horizon: THREE.Color;
  bottom: THREE.Color;
  stars: number;
  sunIntensity: number;
}

export interface SpaceSky {
  /** The dome group; add it to the scene once. */
  group: THREE.Group;
  /** Keep the dome centred on the camera so the player never reaches its edge. */
  follow(position: THREE.Vector3): void;
  setPalette(palette: SkyPalette): void;
  dispose(): void;
}

function createStarField(count: number, seed: number): THREE.Points {
  const rand = mulberry32(hashString(`gta-vn.stars:${seed}`));
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const tint = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const y = 0.02 + rand() * 0.98;
    const ring = Math.sqrt(Math.max(0, 1 - y * y));
    const phi = rand() * Math.PI * 2;
    const x = Math.cos(phi) * ring;
    const z = Math.sin(phi) * ring;
    positions[i * 3] = x * STAR_RADIUS;
    positions[i * 3 + 1] = y * STAR_RADIUS;
    positions[i * 3 + 2] = z * STAR_RADIUS;

    const roll = rand();
    if (roll < 0.16) tint.setHex(0xffd9a8);
    else if (roll < 0.34) tint.setHex(0xbfd4ff);
    else tint.setHex(0xf4f7ff);
    const brightness = 0.55 + rand() * 0.45;
    colors[i * 3] = tint.r * brightness;
    colors[i * 3 + 1] = tint.g * brightness;
    colors[i * 3 + 2] = tint.b * brightness;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const material = new THREE.PointsMaterial({
    size: 2.1,
    sizeAttenuation: false,
    vertexColors: true,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    fog: false,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  return points;
}

/** Painted planet disc: banded gas giant with a lit limb and a few craters. */
function createPlanetTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D không khả dụng');

  ctx.clearRect(0, 0, 512, 512);
  const body = ctx.createRadialGradient(190, 170, 30, 256, 256, 250);
  body.addColorStop(0, '#b78a63');
  body.addColorStop(0.45, '#8a5f45');
  body.addColorStop(0.8, '#4f3742');
  body.addColorStop(1, '#241a28');
  ctx.beginPath();
  ctx.arc(256, 256, 248, 0, Math.PI * 2);
  ctx.fillStyle = body;
  ctx.fill();

  // Latitudinal bands, clipped to the disc.
  ctx.save();
  ctx.beginPath();
  ctx.arc(256, 256, 246, 0, Math.PI * 2);
  ctx.clip();
  const bands = [
    [60, 'rgba(209, 170, 122, 0.5)'],
    [120, 'rgba(120, 84, 66, 0.45)'],
    [180, 'rgba(190, 148, 104, 0.4)'],
    [240, 'rgba(96, 66, 74, 0.45)'],
    [300, 'rgba(160, 120, 94, 0.4)'],
    [360, 'rgba(88, 58, 70, 0.5)'],
    [420, 'rgba(140, 102, 86, 0.4)'],
  ];
  for (const [y, color] of bands) {
    ctx.fillStyle = color as string;
    ctx.fillRect(0, y as number, 512, 26);
  }
  let seed = 0x51ed270b;
  const rand = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };
  for (let i = 0; i < 14; i++) {
    const r = 6 + rand() * 26;
    ctx.fillStyle = `rgba(52, 38, 48, ${0.18 + rand() * 0.24})`;
    ctx.beginPath();
    ctx.arc(70 + rand() * 372, 70 + rand() * 372, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Terminator shadow on the lower-left, so the planet reads as lit from above.
  const shadow = ctx.createLinearGradient(0, 512, 512, 0);
  shadow.addColorStop(0.45, 'rgba(4, 6, 12, 0)');
  shadow.addColorStop(1, 'rgba(4, 6, 12, 0.72)');
  ctx.save();
  ctx.beginPath();
  ctx.arc(256, 256, 248, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = shadow;
  ctx.fillRect(0, 0, 512, 512);
  ctx.restore();

  // Thin atmospheric rim.
  ctx.beginPath();
  ctx.arc(256, 256, 247, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(160, 196, 255, 0.5)';
  ctx.lineWidth = 4;
  ctx.stroke();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/**
 * A deep-space dome: near-black gradient, a dense deterministic star field, a
 * single large planet hanging in the sky and a thin atmospheric band at the
 * horizon. The group follows the camera, so the dome never clips the player.
 */
export function createSpaceSky(): SpaceSky {
  const group = new THREE.Group();

  const uniforms = {
    topColor: { value: new THREE.Color(0x03060d) },
    horizonColor: { value: new THREE.Color(0x1a2438) },
    bottomColor: { value: new THREE.Color(0x02030a) },
    atmosphereColor: { value: new THREE.Color(0x7fa8d9) },
    atmosphereStrength: { value: 0.45 },
  };
  const domeMaterial = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vDirection;
      void main() {
        vDirection = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 topColor;
      uniform vec3 horizonColor;
      uniform vec3 bottomColor;
      uniform vec3 atmosphereColor;
      uniform float atmosphereStrength;
      varying vec3 vDirection;

      void main() {
        vec3 dir = normalize(vDirection);
        float height = dir.y;
        vec3 color;
        if (height >= 0.0) {
          color = mix(horizonColor, topColor, pow(clamp(height * 1.45, 0.0, 1.0), 0.72));
        } else {
          color = mix(horizonColor, bottomColor, clamp(-height * 3.2, 0.0, 1.0));
        }
        float band = exp(-abs(height) * 12.0);
        color += atmosphereColor * band * atmosphereStrength;
        gl_FragColor = vec4(color, 1.0);
      }
    `,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(SKY_RADIUS, 48, 24), domeMaterial);
  dome.frustumCulled = false;
  dome.renderOrder = -10;
  group.add(dome);

  const stars = createStarField(3200, 7);
  stars.renderOrder = -9;
  group.add(stars);

  const planetTexture = createPlanetTexture();
  const planetMaterial = new THREE.SpriteMaterial({
    map: planetTexture,
    transparent: true,
    depthWrite: false,
    fog: false,
    opacity: 0.95,
  });
  const planet = new THREE.Sprite(planetMaterial);
  const direction = new THREE.Vector3(0.58, 0.4, -0.71).normalize();
  planet.position.copy(direction).multiplyScalar(PLANET_DISTANCE);
  planet.scale.set(300, 300, 1);
  planet.renderOrder = -8;
  group.add(planet);

  return {
    group,
    follow(position: THREE.Vector3): void {
      group.position.copy(position);
    },
    setPalette(palette: SkyPalette): void {
      (uniforms.topColor.value as THREE.Color).copy(palette.top);
      (uniforms.horizonColor.value as THREE.Color).copy(palette.horizon);
      (uniforms.bottomColor.value as THREE.Color).copy(palette.bottom);
      uniforms.atmosphereStrength.value = 0.25 + 0.65 * Math.min(1, palette.sunIntensity / 2.6);
      const starMaterial = stars.material as THREE.PointsMaterial;
      starMaterial.opacity = Math.min(1, palette.stars);
    },
    dispose(): void {
      dome.geometry.dispose();
      domeMaterial.dispose();
      stars.geometry.dispose();
      (stars.material as THREE.Material).dispose();
      planetTexture.dispose();
      planetMaterial.dispose();
    },
  };
}
