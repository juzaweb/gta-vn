import * as THREE from 'three';

export interface SceneBundle {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  sun: THREE.DirectionalLight;
  resize(): void;
  followPlayer(x: number, z: number): void;
  render(): void;
}

const SKY_TOP = new THREE.Color(0x4a7fc8);
const SKY_HORIZON = new THREE.Color(0xd7e4ef);
const SKY_BOTTOM = new THREE.Color(0x8a9096);
const FOG_COLOR = new THREE.Color(0xc3d5e6);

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
  scene.background = SKY_HORIZON.clone();
  scene.fog = new THREE.Fog(FOG_COLOR, 170, 460);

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
      topColor: { value: SKY_TOP.clone() },
      horizonColor: { value: SKY_HORIZON.clone() },
      bottomColor: { value: SKY_BOTTOM.clone() },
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
      varying vec3 vWorldPosition;
      void main() {
        vec3 dir = normalize(vWorldPosition);
        float height = dir.y;
        vec3 color;
        if (height >= 0.0) {
          color = mix(horizonColor, topColor, pow(clamp(height * 1.6, 0.0, 1.0), 0.85));
        } else {
          color = mix(horizonColor, bottomColor, clamp(-height * 3.0, 0.0, 1.0));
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
      sun.position.set(x + 80, 130, z + 50);
      sun.target.position.set(x, 0, z);
      sun.target.updateMatrixWorld();
    },
    render() {
      renderer.render(scene, camera);
    },
  };
}
