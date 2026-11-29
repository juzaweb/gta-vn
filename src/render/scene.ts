import * as THREE from 'three';
import { TIME_CYCLE } from '../../shared/config';
import type { WeatherKind } from '../../shared/config';
import { clamp, forwardX, forwardZ, lerp } from '../../shared/math';
import { normalizeWorldTime } from '../../shared/worldTime';

export interface HeadlightTarget {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface SceneBundle {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  sun: THREE.DirectionalLight;
  resize(): void;
  followPlayer(x: number, z: number): void;
  /** Blend sky, fog, sun and exposure toward the synced clock and weather. */
  setEnvironment(worldTime: number, weather: WeatherKind, dt: number): void;
  /** Move (or hide) the single real headlight spotlight used by the driven car. */
  setHeadlights(target: HeadlightTarget | null): void;
  render(): void;
}

interface PaletteStop {
  t: number;
  top: number;
  horizon: number;
  bottom: number;
  fog: number;
  sun: number;
  hemiSky: number;
  hemiGround: number;
  sunIntensity: number;
  hemiIntensity: number;
  exposure: number;
  stars: number;
  fogNear: number;
  fogFar: number;
}

interface Palette {
  top: THREE.Color;
  horizon: THREE.Color;
  bottom: THREE.Color;
  fog: THREE.Color;
  sun: THREE.Color;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  sunIntensity: number;
  hemiIntensity: number;
  exposure: number;
  stars: number;
  fogNear: number;
  fogFar: number;
}

const STOPS: PaletteStop[] = [
  {
    t: 0,
    top: 0x0a1220,
    horizon: 0x182a44,
    bottom: 0x0a0e15,
    fog: 0x14202f,
    sun: 0x4a5f8a,
    hemiSky: 0x6c88ad,
    hemiGround: 0x283241,
    sunIntensity: 0.4,
    hemiIntensity: 0.85,
    exposure: 1.02,
    stars: 1,
    fogNear: 130,
    fogFar: 430,
  },
  {
    t: 0.2,
    top: 0x0c1524,
    horizon: 0x1c304c,
    bottom: 0x0c1018,
    fog: 0x172433,
    sun: 0x58729b,
    hemiSky: 0x7590b4,
    hemiGround: 0x2c3646,
    sunIntensity: 0.45,
    hemiIntensity: 0.9,
    exposure: 1.02,
    stars: 0.9,
    fogNear: 120,
    fogFar: 420,
  },
  {
    t: 0.26,
    top: 0x3a4a78,
    horizon: 0xf0a878,
    bottom: 0x4a3c3a,
    fog: 0xc9a08a,
    sun: 0xffb27a,
    hemiSky: 0x6f7fa8,
    hemiGround: 0x3d3730,
    sunIntensity: 0.9,
    hemiIntensity: 0.75,
    exposure: 1,
    stars: 0.15,
    fogNear: 90,
    fogFar: 360,
  },
  {
    t: 0.33,
    top: 0x4a7fc8,
    horizon: 0xd7e4ef,
    bottom: 0x8a9096,
    fog: 0xc9d8e6,
    sun: 0xfff0d4,
    hemiSky: 0xcfe2ff,
    hemiGround: 0x494237,
    sunIntensity: 2.1,
    hemiIntensity: 1.45,
    exposure: 1.02,
    stars: 0,
    fogNear: 170,
    fogFar: 460,
  },
  {
    t: 0.5,
    top: 0x3f78c8,
    horizon: 0xd2e2f2,
    bottom: 0x8f959b,
    fog: 0xc3d5e6,
    sun: 0xfff6e0,
    hemiSky: 0xcfe2ff,
    hemiGround: 0x494237,
    sunIntensity: 2.6,
    hemiIntensity: 1.55,
    exposure: 1.02,
    stars: 0,
    fogNear: 180,
    fogFar: 480,
  },
  {
    t: 0.66,
    top: 0x4a7ec0,
    horizon: 0xd8dfe6,
    bottom: 0x8b8d90,
    fog: 0xc8d2dc,
    sun: 0xfff0d4,
    hemiSky: 0xc6dbf5,
    hemiGround: 0x494237,
    sunIntensity: 2.3,
    hemiIntensity: 1.5,
    exposure: 1.02,
    stars: 0,
    fogNear: 180,
    fogFar: 470,
  },
  {
    t: 0.73,
    top: 0x5576b0,
    horizon: 0xffc486,
    bottom: 0x7a6252,
    fog: 0xe2b795,
    sun: 0xffc98a,
    hemiSky: 0xa9b8d8,
    hemiGround: 0x53473c,
    sunIntensity: 1.8,
    hemiIntensity: 1.1,
    exposure: 1.03,
    stars: 0,
    fogNear: 150,
    fogFar: 420,
  },
  {
    t: 0.785,
    top: 0x2e2f5e,
    horizon: 0xff7a3c,
    bottom: 0x4a3340,
    fog: 0xc97e63,
    sun: 0xff8a4a,
    hemiSky: 0x7b6f9c,
    hemiGround: 0x352a28,
    sunIntensity: 0.85,
    hemiIntensity: 0.7,
    exposure: 1,
    stars: 0.1,
    fogNear: 110,
    fogFar: 360,
  },
  {
    t: 0.85,
    top: 0x111c30,
    horizon: 0x243a58,
    bottom: 0x0d121c,
    fog: 0x1b2939,
    sun: 0x5c769f,
    hemiSky: 0x7b95b8,
    hemiGround: 0x2f3a4a,
    sunIntensity: 0.48,
    hemiIntensity: 0.9,
    exposure: 1.02,
    stars: 0.85,
    fogNear: 120,
    fogFar: 410,
  },
  {
    t: 1,
    top: 0x0a1220,
    horizon: 0x182a44,
    bottom: 0x0a0e15,
    fog: 0x14202f,
    sun: 0x4a5f8a,
    hemiSky: 0x6c88ad,
    hemiGround: 0x283241,
    sunIntensity: 0.4,
    hemiIntensity: 0.85,
    exposure: 1.02,
    stars: 1,
    fogNear: 130,
    fogFar: 430,
  },
];

const RAIN_SKY = new THREE.Color(0x46525f);
const RAIN_FOG = new THREE.Color(0x8b98a6);
const FOG_SKY = new THREE.Color(0xa7b3bd);
const FOG_HAZE = new THREE.Color(0xb4bfc9);

function makePalette(): Palette {
  return {
    top: new THREE.Color(),
    horizon: new THREE.Color(),
    bottom: new THREE.Color(),
    fog: new THREE.Color(),
    sun: new THREE.Color(),
    hemiSky: new THREE.Color(),
    hemiGround: new THREE.Color(),
    sunIntensity: 0,
    hemiIntensity: 0,
    exposure: 1,
    stars: 0,
    fogNear: 0,
    fogFar: 0,
  };
}

const scratchColor = new THREE.Color();

function samplePalette(worldTime: number, weather: WeatherKind, out: Palette): void {
  const t = normalizeWorldTime(worldTime);
  let a = STOPS[0];
  let b = STOPS[STOPS.length - 1];
  for (let i = 0; i < STOPS.length - 1; i++) {
    if (t >= STOPS[i].t && t <= STOPS[i + 1].t) {
      a = STOPS[i];
      b = STOPS[i + 1];
      break;
    }
  }
  const k = clamp((t - a.t) / Math.max(1e-6, b.t - a.t), 0, 1);

  const mix = (target: THREE.Color, from: number, to: number) => {
    target.setHex(from);
    scratchColor.setHex(to);
    target.lerp(scratchColor, k);
  };
  mix(out.top, a.top, b.top);
  mix(out.horizon, a.horizon, b.horizon);
  mix(out.bottom, a.bottom, b.bottom);
  mix(out.fog, a.fog, b.fog);
  mix(out.sun, a.sun, b.sun);
  mix(out.hemiSky, a.hemiSky, b.hemiSky);
  mix(out.hemiGround, a.hemiGround, b.hemiGround);
  out.sunIntensity = lerp(a.sunIntensity, b.sunIntensity, k);
  out.hemiIntensity = lerp(a.hemiIntensity, b.hemiIntensity, k);
  out.exposure = lerp(a.exposure, b.exposure, k);
  out.stars = lerp(a.stars, b.stars, k);
  out.fogNear = lerp(a.fogNear, b.fogNear, k);
  out.fogFar = lerp(a.fogFar, b.fogFar, k);

  if (weather === 'rain') {
    out.top.lerp(RAIN_SKY, 0.55);
    out.horizon.lerp(RAIN_SKY, 0.5);
    out.fog.lerp(RAIN_FOG, 0.6);
    out.sunIntensity *= 0.45;
    out.hemiIntensity *= 0.95;
    out.fogNear = Math.min(out.fogNear, 70);
    out.fogFar = Math.min(out.fogFar, 300);
    out.exposure *= 0.95;
    out.stars = 0;
  } else if (weather === 'fog') {
    out.top.lerp(FOG_SKY, 0.7);
    out.horizon.lerp(FOG_SKY, 0.8);
    out.fog.lerp(FOG_HAZE, 0.85);
    out.sunIntensity *= 0.35;
    out.hemiIntensity *= 1.15;
    out.fogNear = 25;
    out.fogFar = 170;
    out.exposure *= 1.01;
    out.stars = 0;
  }
}

function blendPalette(current: Palette, target: Palette, k: number): void {
  current.top.lerp(target.top, k);
  current.horizon.lerp(target.horizon, k);
  current.bottom.lerp(target.bottom, k);
  current.fog.lerp(target.fog, k);
  current.sun.lerp(target.sun, k);
  current.hemiSky.lerp(target.hemiSky, k);
  current.hemiGround.lerp(target.hemiGround, k);
  current.sunIntensity = lerp(current.sunIntensity, target.sunIntensity, k);
  current.hemiIntensity = lerp(current.hemiIntensity, target.hemiIntensity, k);
  current.exposure = lerp(current.exposure, target.exposure, k);
  current.stars = lerp(current.stars, target.stars, k);
  current.fogNear = lerp(current.fogNear, target.fogNear, k);
  current.fogFar = lerp(current.fogFar, target.fogFar, k);
}

export function createScene(container: HTMLElement): SceneBundle {
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.02;
  container.appendChild(renderer.domElement);
  renderer.domElement.classList.add('game-canvas');

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xd7e4ef);
  scene.fog = new THREE.Fog(0xc3d5e6, 170, 460);

  const camera = new THREE.PerspectiveCamera(
    64,
    window.innerWidth / window.innerHeight,
    0.08,
    1200,
  );

  const skyGeometry = new THREE.SphereGeometry(900, 32, 16);
  const skyMaterial = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      topColor: { value: new THREE.Color(0x4a7fc8) },
      horizonColor: { value: new THREE.Color(0xd7e4ef) },
      bottomColor: { value: new THREE.Color(0x8a9096) },
      starOpacity: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPosition;
      void main() {
        vec4 worldPosition = modelMatrix * vec4(position, 1.0);
        vWorldPosition = worldPosition.xyz;
        gl_Position = projectionMatrix * viewMatrix * worldPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 topColor;
      uniform vec3 horizonColor;
      uniform vec3 bottomColor;
      uniform float starOpacity;
      varying vec3 vWorldPosition;

      float hash(vec3 p) {
        return fract(sin(dot(p, vec3(12.9898, 78.233, 45.164))) * 43758.5453);
      }

      void main() {
        vec3 dir = normalize(vWorldPosition);
        float height = dir.y;
        vec3 color;
        if (height >= 0.0) {
          color = mix(horizonColor, topColor, pow(clamp(height * 1.6, 0.0, 1.0), 0.85));
        } else {
          color = mix(horizonColor, bottomColor, clamp(-height * 3.0, 0.0, 1.0));
        }
        if (starOpacity > 0.01 && height > 0.04) {
          vec3 cell = floor(dir * 240.0);
          float star = step(0.9975, hash(cell));
          float twinkle = 0.65 + 0.35 * hash(cell + 7.0);
          color += vec3(0.82, 0.88, 1.0) * star * twinkle * starOpacity * smoothstep(0.04, 0.3, height);
        }
        gl_FragColor = vec4(color, 1.0);
      }
    `,
  });
  const sky = new THREE.Mesh(skyGeometry, skyMaterial);
  sky.frustumCulled = false;
  scene.add(sky);

  const hemi = new THREE.HemisphereLight(0xcfe2ff, 0x494237, 1.55);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xfff0d4, 2.4);
  sun.position.set(80, 130, 50);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -95;
  sun.shadow.camera.right = 95;
  sun.shadow.camera.top = 95;
  sun.shadow.camera.bottom = -95;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 380;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(sun);
  scene.add(sun.target);

  const headlight = new THREE.SpotLight(0xfff2cf, 0, 48, 0.46, 0.55, 1.3);
  headlight.castShadow = false;
  scene.add(headlight);
  scene.add(headlight.target);

  const currentPalette = makePalette();
  const targetPalette = makePalette();
  samplePalette(TIME_CYCLE.startTime, 'clear', currentPalette);
  const sunDirection = new THREE.Vector3(0.5, 0.8, 0.3).normalize();

  const applyPalette = () => {
    (skyMaterial.uniforms.topColor.value as THREE.Color).copy(currentPalette.top);
    (skyMaterial.uniforms.horizonColor.value as THREE.Color).copy(currentPalette.horizon);
    (skyMaterial.uniforms.bottomColor.value as THREE.Color).copy(currentPalette.bottom);
    (skyMaterial.uniforms.starOpacity.value as number) = currentPalette.stars;
    scene.background = currentPalette.fog;
    const fog = scene.fog;
    if (fog instanceof THREE.Fog) {
      fog.color.copy(currentPalette.fog);
      fog.near = currentPalette.fogNear;
      fog.far = currentPalette.fogFar;
    }
    hemi.color.copy(currentPalette.hemiSky);
    hemi.groundColor.copy(currentPalette.hemiGround);
    hemi.intensity = currentPalette.hemiIntensity;
    sun.color.copy(currentPalette.sun);
    sun.intensity = currentPalette.sunIntensity;
    renderer.toneMappingExposure = currentPalette.exposure;
  };
  applyPalette();

  const handleResize = () => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    camera.aspect = width / Math.max(1, height);
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
  };
  window.addEventListener('resize', handleResize);

  return {
    scene,
    camera,
    renderer,
    sun,
    resize: handleResize,
    followPlayer(x: number, z: number) {
      sun.position.set(x + sunDirection.x * 180, Math.max(28, sunDirection.y * 180), z + sunDirection.z * 180);
      sun.target.position.set(x, 0, z);
      sun.target.updateMatrixWorld();
    },
    setEnvironment(worldTime: number, weather: WeatherKind, dt: number) {
      samplePalette(worldTime, weather, targetPalette);
      const k = dt > 0 ? 1 - Math.exp(-2.5 * Math.min(dt, 0.25)) : 1;
      blendPalette(currentPalette, targetPalette, k);
      applyPalette();

      const angle = (normalizeWorldTime(worldTime) - 0.25) * Math.PI * 2;
      sunDirection.set(Math.cos(angle) * 0.85, Math.max(0.1, Math.sin(angle)), 0.35).normalize();
    },
    setHeadlights(target: HeadlightTarget | null) {
      if (!target) {
        headlight.intensity = 0;
        return;
      }
      const fx = forwardX(target.yaw);
      const fz = forwardZ(target.yaw);
      headlight.position.set(target.x + fx * 2.4, target.y + 0.75, target.z + fz * 2.4);
      headlight.target.position.set(target.x + fx * 24, target.y + 0.35, target.z + fz * 24);
      headlight.target.updateMatrixWorld();
      headlight.intensity = 170;
    },
    render() {
      renderer.render(scene, camera);
    },
  };
}
