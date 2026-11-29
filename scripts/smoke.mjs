import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';

const chromePath =
  process.env.CHROME_PATH ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const cdpPort = Number(process.env.CDP_PORT ?? 9333);
const appUrl = process.env.APP_URL ?? 'http://localhost:5173';
const playerName = process.env.PLAYER_NAME ?? 'Khói';
const screenshotPath = process.env.SHOT ?? path.resolve('smoke.png');
const waitMs = Number(process.env.WAIT_MS ?? 3500);

const profileDir = mkdtempSync(path.join(os.tmpdir(), 'gta-vn-smoke-'));
const softwareGl = process.env.SMOKE_GPU !== '1';
const chromeArgs = [
  '--headless=new',
  '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding',
  '--remote-debugging-port=' + cdpPort,
  '--user-data-dir=' + profileDir,
  '--window-size=1440,900',
  '--no-first-run',
  '--no-default-browser-check',
  appUrl,
];
if (softwareGl) chromeArgs.splice(1, 0, '--use-angle=swiftshader', '--enable-unsafe-swiftshader');
const chrome = spawn(chromePath, chromeArgs, { stdio: 'ignore' });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const appHost = new URL(appUrl).host;

async function findPageTarget() {
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const response = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
      const targets = await response.json();
      const page = targets.find((target) => target.type === 'page' && target.url.includes(appHost));
      if (page) return page;
    } catch {
      /* browser is still starting */
    }
    await sleep(250);
  }
  throw new Error('Chrome DevTools target not found');
}

const page = await findPageTarget();
const socket = new WebSocket(page.webSocketDebuggerUrl);
const pending = new Map();
const logs = [];
let nextId = 1;

socket.on('message', (raw) => {
  const message = JSON.parse(raw.toString());
  if (message.id && pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(message.error.message));
    else resolve(message.result);
    return;
  }
  if (message.method === 'Runtime.consoleAPICalled') {
    const text = message.params.args.map((arg) => arg.value ?? arg.description ?? '').join(' ');
    logs.push(`[${message.params.type}] ${text}`);
  }
  if (message.method === 'Runtime.exceptionThrown') {
    logs.push(`[exception] ${message.params.exceptionDetails.text} ${message.params.exceptionDetails.exception?.description ?? ''}`);
  }
  if (message.method === 'Log.entryAdded') {
    logs.push(`[log:${message.params.entry.level}] ${message.params.entry.text}`);
  }
});

await new Promise((resolve, reject) => {
  socket.once('open', resolve);
  socket.once('error', reject);
});

function send(method, params = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression, userGesture = false) {
  const result = await send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
    userGesture,
  });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  }
  return result.result.value;
}

await send('Runtime.enable');
await send('Log.enable');
await send('Page.enable');

let menuReady = false;
for (let attempt = 0; attempt < 80; attempt++) {
  menuReady = await evaluate(`!!document.querySelector('#menu-name') && !!document.querySelector('.menu-play')`);
  if (menuReady) break;
  await sleep(150);
}
if (!menuReady) throw new Error('Menu never rendered');

let clicked = false;
for (let attempt = 0; attempt < 20; attempt++) {
  const result = await evaluate(
    `(() => {
      const input = document.querySelector('#menu-name');
      const button = document.querySelector('.menu-play');
      if (!input || !button) return 'missing';
      input.value = ${JSON.stringify(playerName)};
      button.click();
      return 'clicked';
    })()`,
    true,
  );
  if (result === 'clicked') {
    clicked = true;
    break;
  }
  await sleep(250);
}
if (!clicked) throw new Error('Could not start the game from the menu');

let online = false;
for (let attempt = 0; attempt < 80; attempt++) {
  const status = await evaluate(
    `document.querySelector('[data-el="status-text"]')?.textContent ?? ''`,
  );
  if (status === 'Trực tuyến') {
    online = true;
    break;
  }
  await sleep(150);
}
if (!online) throw new Error(`Never came online. Logs: ${logs.join(' | ')}`);

await sleep(waitMs);

const positionBefore = await evaluate(
  `(() => { const p = window.__GTA__?.game?.predictor?.state; return p ? { x: p.x, y: p.y, z: p.z } : null; })()`,
);

let locked = false;
if (process.env.MOVE !== '0') {
  await evaluate(
    `(() => { const canvas = document.querySelector('canvas.game-canvas'); canvas.requestPointerLock(); return true; })()`,
    true,
  );
  await sleep(300);
  locked = await evaluate(
    `document.pointerLockElement === document.querySelector('canvas.game-canvas')`,
  );
  await send('Input.dispatchKeyEvent', {
    type: 'keyDown',
    code: 'KeyW',
    key: 'w',
    windowsVirtualKeyCode: 87,
    nativeVirtualKeyCode: 87,
  });
  await sleep(1400);
  await send('Input.dispatchKeyEvent', {
    type: 'keyUp',
    code: 'KeyW',
    key: 'w',
    windowsVirtualKeyCode: 87,
    nativeVirtualKeyCode: 87,
  });
  await sleep(700);
}

const positionAfter = await evaluate(
  `(() => { const p = window.__GTA__?.game?.predictor?.state; return p ? { x: p.x, y: p.y, z: p.z } : null; })()`,
);

let vehicleCheck = null;
let shootingCheck = null;
if (process.env.SHOOT === '1') {
  await evaluate(
    `(() => { document.querySelector('canvas.game-canvas').requestPointerLock(); return true; })()`,
    true,
  );
  await sleep(300);
  const magBefore = await evaluate(`window.__GTA__.game.selfSnapshot?.mag ?? null`);
  for (let i = 0; i < 3; i++) {
    await send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: 712,
      y: 400,
      button: 'left',
      clickCount: 1,
    });
    await sleep(60);
    await send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: 712,
      y: 400,
      button: 'left',
      clickCount: 1,
    });
    await sleep(450);
  }
  await sleep(400);
  const magAfterShots = await evaluate(`window.__GTA__.game.selfSnapshot?.mag ?? null`);
  await send('Input.dispatchKeyEvent', {
    type: 'keyDown',
    code: 'KeyR',
    key: 'r',
    windowsVirtualKeyCode: 82,
    nativeVirtualKeyCode: 82,
  });
  await send('Input.dispatchKeyEvent', {
    type: 'keyUp',
    code: 'KeyR',
    key: 'r',
    windowsVirtualKeyCode: 82,
    nativeVirtualKeyCode: 82,
  });
  await sleep(1800);
  const magAfterReload = await evaluate(`window.__GTA__.game.selfSnapshot?.mag ?? null`);
  const reserveAfterReload = await evaluate(`window.__GTA__.game.selfSnapshot?.reserve ?? null`);
  shootingCheck = { magBefore, magAfterShots, magAfterReload, reserveAfterReload };
}
if (process.env.CAR === '1') {
  const target = await evaluate(
    `(() => {
      const game = window.__GTA__.game;
      let best = null;
      let bestDistance = Infinity;
      for (const entry of game.vehicleVisuals.values()) {
        const position = entry.visual.group.position;
        const distance = Math.hypot(position.x - game.predictor.state.x, position.z - game.predictor.state.z);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = { x: position.x, z: position.z };
        }
      }
      if (!best) return null;
      const state = game.predictor.state;
      game.camera.yaw = Math.atan2(-(best.x - state.x), -(best.z - state.z));
      return { ...best, distance: bestDistance };
    })()`,
    true,
  );

  if (target) {
    await evaluate(
      `(() => { document.querySelector('canvas.game-canvas').requestPointerLock(); return true; })()`,
      true,
    );
    await sleep(250);
    await send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      code: 'KeyW',
      key: 'w',
      windowsVirtualKeyCode: 87,
      nativeVirtualKeyCode: 87,
    });
    for (let attempt = 0; attempt < 40; attempt++) {
      const distance = await evaluate(
        `(() => {
          const game = window.__GTA__.game;
          let best = Infinity;
          for (const entry of game.vehicleVisuals.values()) {
            const position = entry.visual.group.position;
            const d = Math.hypot(position.x - game.predictor.state.x, position.z - game.predictor.state.z);
            if (d < best) best = d;
          }
          return best;
        })()`,
      );
      if (distance < 3.2) break;
      await sleep(200);
    }
    await send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      code: 'KeyW',
      key: 'w',
      windowsVirtualKeyCode: 87,
      nativeVirtualKeyCode: 87,
    });
    await sleep(250);
    await send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      code: 'KeyF',
      key: 'f',
      windowsVirtualKeyCode: 70,
      nativeVirtualKeyCode: 70,
    });
    await send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      code: 'KeyF',
      key: 'f',
      windowsVirtualKeyCode: 70,
      nativeVirtualKeyCode: 70,
    });
    await sleep(900);

    const beforeDrive = await evaluate(
      `(() => {
        const game = window.__GTA__.game;
        const self = game.selfSnapshot;
        return { inVehicle: self?.inVehicle ?? 0, x: game.predictor.state.x, z: game.predictor.state.z };
      })()`,
    );

    if (beforeDrive.inVehicle !== 0) {
      await send('Input.dispatchKeyEvent', {
        type: 'keyDown',
        code: 'KeyW',
        key: 'w',
        windowsVirtualKeyCode: 87,
        nativeVirtualKeyCode: 87,
      });
      await sleep(1200);
      await send('Input.dispatchKeyEvent', {
        type: 'keyUp',
        code: 'KeyW',
        key: 'w',
        windowsVirtualKeyCode: 87,
        nativeVirtualKeyCode: 87,
      });
      await sleep(400);
    }

    const afterDrive = await evaluate(
      `(() => {
        const game = window.__GTA__.game;
        return {
          inVehicle: game.selfSnapshot?.inVehicle ?? 0,
          x: game.predictor.state.x,
          z: game.predictor.state.z,
          speed: game.predictor.car?.speed ?? 0,
          weaponLabel: document.querySelector('[data-el="weapon"]')?.textContent ?? null,
        };
      })()`,
    );

    vehicleCheck = { target, beforeDrive, afterDrive };
  }
}

let reconnectCheck = null;
if (process.env.RECONNECT === '1') {
  const before = await evaluate(`window.__GTA__.net.status`);
  await evaluate(`(() => { window.__GTA__.net.socket.close(); return true; })()`);
  await sleep(400);
  const during = await evaluate(`window.__GTA__.net.status`);
  let after = during;
  for (let attempt = 0; attempt < 60; attempt++) {
    after = await evaluate(`window.__GTA__.net.status`);
    if (after === 'online') break;
    await sleep(250);
  }
  const hudStatus = await evaluate(
    `document.querySelector('[data-el="status-text"]')?.textContent ?? null`,
  );
  reconnectCheck = { before, during, after, hudStatus };
}

if (process.env.MAP === '1') {
  await evaluate(
    `(() => { document.querySelector('canvas.game-canvas').requestPointerLock(); return true; })()`,
    true,
  );
  await sleep(300);
  await send('Input.dispatchKeyEvent', {
    type: 'keyDown',
    code: 'KeyM',
    key: 'm',
    windowsVirtualKeyCode: 77,
    nativeVirtualKeyCode: 77,
  });
  await send('Input.dispatchKeyEvent', {
    type: 'keyUp',
    code: 'KeyM',
    key: 'm',
    windowsVirtualKeyCode: 77,
    nativeVirtualKeyCode: 77,
  });
  await sleep(900);
}

const diagnostics = await evaluate(`(() => {
  const canvas = document.querySelector('canvas.game-canvas');
  const gl = canvas ? (canvas.getContext('webgl2') || canvas.getContext('webgl')) : null;
  const game = window.__GTA__?.game;
  return {
    canvas: !!canvas,
    size: canvas ? [canvas.width, canvas.height] : null,
    status: document.querySelector('[data-el="status-text"]')?.textContent ?? null,
    players: document.querySelector('[data-el="players"]')?.textContent ?? null,
    money: document.querySelector('[data-el="money"]')?.textContent ?? null,
    hp: document.querySelector('[data-el="health"]')?.textContent ?? null,
    ping: document.querySelector('[data-el="ping"]')?.textContent ?? null,
    fps: document.querySelector('[data-el="fps"]')?.textContent ?? null,
    weapon: document.querySelector('[data-el="weapon"]')?.textContent ?? null,
    remotes: game ? game.remotes?.size ?? null : null,
    vehicles: game ? game.vehicleVisuals?.size ?? null : null,
    render: game?.sceneBundle?.renderer?.info?.render ?? null,
    cityStats: game?.cityRender?.stats?.() ?? null,
    mapOpen: game?.worldMap?.isOpen?.() ?? null,
    chat: [...document.querySelectorAll('.chat-line')].slice(-6).map((node) => node.textContent),
    renderer: gl ? gl.getParameter(gl.VERSION) : null,
  };
})()`);

let regionShots = null;
if (process.env.REGIONS === '1') {
  // The four signature regions of the asteroid. Coordinates mirror the terrain
  // landmarks in `shared/city/poi.ts` (harbour bay, crater bowl, canyon axis at
  // 0.55 rad, downtown centre); the observer camera only moves the view.
  const regions = [
    { name: 'downtown', x: 0, z: 0, y: 55, yaw: 0.7, pitch: -0.62, distance: 260 },
    { name: 'port', x: -700, z: -420, y: null, yaw: 2.2, pitch: -0.28, distance: 110 },
    { name: 'crater', x: 520, z: 640, y: null, yaw: -0.8, pitch: -0.3, distance: 150 },
    // The trench runs along (cos 0.55, sin 0.55) and bottoms out near (767, 470).
    // A high, near-vertical look shows the cut through the plateau.
    { name: 'canyon', x: 700, z: 428, y: null, yaw: 0.55, pitch: -1.05, distance: 420 },
  ];
  const dir = path.resolve(process.env.REGION_DIR ?? 'docs');
  regionShots = [];
  // Hold the clock mid-morning so a slow run never drifts into dusk.
  await evaluate(`(() => { window.__GTA__?.game?.setTimeOverride?.(0.36); return true; })()`);
  for (const region of regions) {
    const height = await evaluate(
      `(() => {
        const game = window.__GTA__?.game;
        if (!game) return 0;
        const y = ${region.y === null ? 'game.world.ground(' + region.x + ',' + region.z + ')' : region.y};
        game.observeCamera(${region.x}, y, ${region.z}, ${region.yaw}, ${region.pitch}, ${region.distance});
        return y;
      })()`,
    );
    // Two frames let the shadow camera and streamer settle before the shot.
    await sleep(600);
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    const file = path.join(dir, `smoke-region-${region.name}.png`);
    writeFileSync(file, Buffer.from(shot.data, 'base64'));
    regionShots.push({ region: region.name, x: region.x, z: region.z, groundY: height, file });
  }
  await evaluate(`(() => { window.__GTA__?.game?.clearObserver?.(); window.__GTA__?.game?.setTimeOverride?.(null); return true; })()`);
}

const shot = await send('Page.captureScreenshot', { format: 'png' });
writeFileSync(screenshotPath, Buffer.from(shot.data, 'base64'));

console.log(
  JSON.stringify(
    { appUrl, locked, positionBefore, positionAfter, shootingCheck, vehicleCheck, reconnectCheck, regionShots, diagnostics, logs, screenshotPath },
    null,
    2,
  ),
);

await sleep(Number(process.env.HOLD_MS ?? 0));
socket.close();
chrome.kill();
process.exit(0);
