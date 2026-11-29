import * as THREE from 'three';
import { TIME_CYCLE } from '../../shared/config';
import type { WeatherKind } from '../../shared/config';
import { clamp, forwardX, forwardZ, lerp } from '../../shared/math';
import { normalizeWorldTime } from '../../shared/worldTime';
import { createSpaceSky } from './sky';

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
  followPlayer(x: number, y: number, z: number): void;
  /** Blend sky, fog, sun and exposure toward the synced clock and weather. */
  setEnvironment(worldTime: number, weather: WeatherKind, dt: number): void;
  /** Move (or hide) the single real headlight spotlight used by the driven car. */
  setHeadlights(target: HeadlightTarget | null): void;
  render(): void;
  dispose(): void;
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
    top: 0x02040a,
    horizon: 0x0c1624,
    bottom: 0x02030a,
    fog: 0x0a1019,
    sun: 0x5a78b0,
    hemiSky: 0x5f7ea8,
    hemiGround: 0x1c2430,
    sunIntensity: 0.35,
    hemiIntensity: 0.8,
    exposure: 1.05,
    stars: 1,
    fogNear: 130,
    fogFar: 640,
  },
  {
    t: 0.2,
    top: 0x03060e,
    horizon: 0x0f1a2c,
    bottom: 0x020309,
    fog: 0x0b121d,
    sun: 0x647fb2,
    hemiSky: 0x6684ac,
    hemiGround: 0x202936,
    sunIntensity: 0.4,
    hemiIntensity: 0.85,
    exposure: 1.05,
    stars: 0.96,
    fogNear: 130,
    fogFar: 650,
  },
  {
    t: 0.26,
    top: 0x050810,
    horizon: 0x5a3a3c,
    bottom: 0x0d0a10,
    fog: 0x241d28,
    sun: 0xffb27a,
    hemiSky: 0x6f7fa8,
    hemiGround: 0x3d3730,
    sunIntensity: 0.85,
    hemiIntensity: 0.75,
    exposure: 1,
    stars: 0.62,
    fogNear: 150,
    fogFar: 700,
  },
  {
    t: 0.33,
    top: 0x04070f,
    horizon: 0x2a3550,
    bottom: 0x03040b,
    fog: 0x121a28,
    sun: 0xfff0d4,
    hemiSky: 0xcfe2ff,
    hemiGround: 0x3a3a38,
    sunIntensity: 2.1,
    hemiIntensity: 1.45,
    exposure: 1.02,
    stars: 0.56,
    fogNear: 220,
    fogFar: 780,
  },
  {
    t: 0.5,
    top: 0x03060d,
    horizon: 0x33405c,
    bottom: 0x02040b,
    fog: 0x141c2a,
    sun: 0xfff6e0,
    hemiSky: 0xd2e6ff,
    hemiGround: 0x3d3d39,
    sunIntensity: 2.7,
    hemiIntensity: 1.55,
    exposure: 1.02,
    stars: 0.5,
    fogNear: 240,
    fogFar: 800,
  },
  {
    t: 0.66,
    top: 0x03060d,
    horizon: 0x2c3852,
    bottom: 0x02040b,
    fog: 0x131b28,
    sun: 0xfff0d4,
    hemiSky: 0xc6dbf5,
    hemiGround: 0x3b3b37,
    sunIntensity: 2.3,
    hemiIntensity: 1.5,
    exposure: 1.02,
    stars: 0.56,
    fogNear: 230,
    fogFar: 790,
  },
  {
    t: 0.73,
    top: 0x050810,
    horizon: 0x4a3a44,
    bottom: 0x080710,
    fog: 0x241f28,
    sun: 0xffc98a,
    hemiSky: 0xa9b8d8,
    hemiGround: 0x443c34,
    sunIntensity: 1.7,
    hemiIntensity: 1.05,
    exposure: 1.03,
    stars: 0.68,
    fogNear: 200,
    fogFar: 740,
  },
  {
    t: 0.785,
    top: 0x05060f,
    horizon: 0x5a3038,
    bottom: 0x090810,
    fog: 0x26191f,
    sun: 0xff8a4a,
    hemiSky: 0x7b6f9c,
    hemiGround: 0x2f2724,
    sunIntensity: 0.8,
    hemiIntensity: 0.7,
    exposure: 1,
    stars: 0.86,
    fogNear: 160,
    fogFar: 700,
  },
  {
    t: 0.85,
    top: 0x02050c,
    horizon: 0x141d30,
    bottom: 0x02030a,
    fog: 0x0d1420,
    sun: 0x5c769f,
    hemiSky: 0x7b95b8,
    hemiGround: 0x232c38,
    sunIntensity: 0.45,
    hemiIntensity: 0.9,
    exposure: 1.03,
    stars: 0.97,
    fogNear: 140,
    fogFar: 660,
  },
  {
    t: 1,
    top: 0x02040a,
    horizon: 0x0c1624,
    bottom: 0x02030a,
    fog: 0x0a1019,
    sun: 0x5a78b0,
    hemiSky: 0x5f7ea8,
    hemiGround: 0x1c2430,
    sunIntensity: 0.35,
    hemiIntensity: 0.8,
    exposure: 1.05,
    stars: 1,
    fogNear: 130,
    fogFar: 640,
  },
];

const RAIN_SKY = new THREE.Color(0x2a3340);
const RAIN_FOG = new THREE.Color(0x5c6a78);
const FOG_SKY = new THREE.Color(0x4e5b68);
const FOG_HAZE = new THREE.Color(0x707d8a);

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
    out.fogNear = Math.min(out.fogNear, 110);
    out.fogFar = Math.min(out.fogFar, 470);
    out.exposure *= 0.95;
    out.stars *= 0.2;
  } else if (weather === 'fog') {
    out.top.lerp(FOG_SKY, 0.7);
    out.horizon.lerp(FOG_SKY, 0.8);
    out.fog.lerp(FOG_HAZE, 0.85);
    out.sunIntensity *= 0.35;
    out.hemiIntensity *= 1.15;
    out.fogNear = 45;
    out.fogFar = 430;
    out.exposure *= 1.01;
    out.stars *= 0.15;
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
  scene.background = new THREE.Color(0x05070c);
  scene.fog = new THREE.Fog(0x141c2a, 240, 800);

  const camera = new THREE.PerspectiveCamera(
    64,
    window.innerWidth / window.innerHeight,
    0.08,
    1200,
  );

  const sky = createSpaceSky();
  scene.add(sky.group);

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
  sun.shadow.camera.far = 520;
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
    sky.setPalette({
      top: currentPalette.top,
      horizon: currentPalette.horizon,
      bottom: currentPalette.bottom,
      stars: currentPalette.stars,
      sunIntensity: currentPalette.sunIntensity,
    });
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
    followPlayer(x: number, y: number, z: number) {
      // The shadow box rides with the player, so the map edge is never in view.
      sun.position.set(
        x + sunDirection.x * 210,
        y + Math.max(40, sunDirection.y * 210),
        z + sunDirection.z * 210,
      );
      sun.target.position.set(x, y, z);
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
      sky.follow(camera.position);
      renderer.render(scene, camera);
    },
    dispose() {
      window.removeEventListener('resize', handleResize);
      scene.remove(sky.group);
      sky.dispose();
    },
  };
}
