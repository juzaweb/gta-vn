import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { existsSync } from 'node:fs';
import { WebSocketServer, WebSocket } from 'ws';
import type { RawData } from 'ws';
import {
  DEFAULT_DB_FILE,
  DEFAULT_STATIC_DIR,
  HEIST_CHAT_COMMAND,
  MAX_MESSAGE_BYTES,
  MAX_PLAYERS,
  PROTOCOL_VERSION,
  RATE_LIMITS,
  SERVER_PORT,
  TICK_MS,
} from '../shared/config';
import { parseClientMessage } from '../shared/protocol';
import type { ClientMessage, ServerMessage } from '../shared/protocol';
import { ProfileStore } from './persistence';
import { GameRoom } from './room';
import type { PlayerConnection } from './room';
import { createStaticHandler } from './static';

export interface GameServerOptions {
  port?: number;
  host?: string;
  dbFile?: string;
  staticDir?: string;
  logger?: (message: string) => void;
  tickMs?: number;
}

export interface GameServer {
  port: number;
  httpServer: Server;
  wss: WebSocketServer;
  room: GameRoom;
  store: ProfileStore;
  close(): Promise<void>;
}

interface ConnState {
  playerId: number | null;
  tokens: number;
  lastRefill: number;
  errors: number;
  alive: boolean;
  joinTimer: ReturnType<typeof setTimeout> | null;
}

function decodeText(data: RawData): string {
  if (Buffer.isBuffer(data)) return data.toString('utf8');
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  return Buffer.from(data as ArrayBuffer).toString('utf8');
}

export async function createGameServer(options: GameServerOptions = {}): Promise<GameServer> {
  const port = options.port ?? SERVER_PORT;
  const host = options.host ?? '127.0.0.1';
  const dbFile = options.dbFile ?? DEFAULT_DB_FILE;
  const staticDir = options.staticDir ?? DEFAULT_STATIC_DIR;
  const tickMs = options.tickMs ?? TICK_MS;
  const log = options.logger ?? ((message: string) => console.log(message));

  if (!existsSync(staticDir)) {
    log(`[server] static dir "${staticDir}" not found; run "pnpm build" for production hosting`);
  }

  const store = new ProfileStore(dbFile);
  const room = new GameRoom(store);
  const serveStatic = createStaticHandler(staticDir);
  const connections = new Map<WebSocket, ConnState>();

  const httpServer = createServer((req, res) => {
    const pathname = (req.url ?? '/').split('?')[0];
    if (pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          version: PROTOCOL_VERSION,
          players: room.playerCount(),
          tick: room.tickCount,
        }),
      );
      return;
    }
    serveStatic(req, res).then(
      (handled) => {
        if (handled) return;
        res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Method not allowed');
      },
      () => {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Server error');
      },
    );
  });

  const wss = new WebSocketServer({
    server: httpServer,
    path: '/ws',
    maxPayload: MAX_MESSAGE_BYTES,
  });

  function sendSocket(ws: WebSocket, message: ServerMessage): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(JSON.stringify(message));
    } catch {
      /* socket is closing */
    }
  }

  function consumeMessage(state: ConnState): boolean {
    const now = Date.now();
    const elapsed = (now - state.lastRefill) / 1000;
    state.lastRefill = now;
    state.tokens = Math.min(
      RATE_LIMITS.messagesPerSecond * 2,
      state.tokens + elapsed * RATE_LIMITS.messagesPerSecond,
    );
    if (state.tokens < 1) return false;
    state.tokens -= 1;
    return true;
  }

  function cleanup(ws: WebSocket): void {
    const state = connections.get(ws);
    if (!state) return;
    if (state.joinTimer) clearTimeout(state.joinTimer);
    if (state.playerId !== null) {
      room.removePlayer(state.playerId);
      state.playerId = null;
    }
    connections.delete(ws);
  }

  wss.on('connection', (ws: WebSocket) => {
    const state: ConnState = {
      playerId: null,
      tokens: RATE_LIMITS.messagesPerSecond,
      lastRefill: Date.now(),
      errors: 0,
      alive: true,
      joinTimer: null,
    };
    connections.set(ws, state);

    state.joinTimer = setTimeout(() => {
      if (state.playerId === null) ws.close(4002, 'join-timeout');
    }, RATE_LIMITS.joinTimeoutMs);

    ws.on('pong', () => {
      state.alive = true;
    });

    ws.on('error', () => {
      /* handled by close */
    });

    ws.on('message', (data: RawData, isBinary: boolean) => {
      if (isBinary) {
        ws.close(4003, 'binary-not-supported');
        return;
      }
      if (!consumeMessage(state)) return;

      const text = decodeText(data);
      if (text.length > MAX_MESSAGE_BYTES) {
        state.errors += 1;
        return;
      }
      const parsed = parseClientMessage(text);
      if (!parsed.ok) {
        state.errors += 1;
        sendSocket(ws, { t: 'error', code: parsed.error, msg: 'Yêu cầu không hợp lệ' });
        if (state.errors > 20) ws.close(4005, 'too-many-errors');
        return;
      }

      const message: ClientMessage = parsed.msg;

      if (state.playerId === null) {
        if (message.t !== 'join') {
          ws.close(4002, 'join-required');
          return;
        }
        if (room.playerCount() >= MAX_PLAYERS) {
          sendSocket(ws, { t: 'error', code: 'server-full', msg: 'Thành phố đã đầy' });
          ws.close(4004, 'server-full');
          return;
        }
        if (state.joinTimer) {
          clearTimeout(state.joinTimer);
          state.joinTimer = null;
        }
        const conn: PlayerConnection = {
          send: (payload: string) => {
            if (ws.readyState === WebSocket.OPEN) ws.send(payload);
          },
          close: (code?: number, reason?: string) => ws.close(code, reason),
        };
        const player = room.addPlayer(conn, message.token, message.name);
        state.playerId = player.id;
        log(`[server] ${player.name} joined (${room.playerCount()} online)`);
        return;
      }

      const player = room.players.get(state.playerId);
      if (!player) return;

      switch (message.t) {
        case 'input':
          room.handleInput(player, message);
          break;
        case 'shoot':
          room.handleShoot(player, message.yaw, message.pitch);
          break;
        case 'vehicle':
          room.handleVehicle(player, message.action);
          break;
        case 'chat':
          if (message.text === HEIST_CHAT_COMMAND.cancel) room.cancelHeist(player);
          else room.handleChat(player, message.text);
          break;
        case 'reload':
          room.handleReload(player);
          break;
        case 'interact':
          room.handleInteract(player);
          break;
        case 'shop':
          room.handleShop(player, message.item);
          break;
        case 'tune':
          room.handleTune(player, message.upgrade, message.neon);
          break;
        case 'gang':
          room.handleGang(player, message);
          break;
        case 'safehouse':
          room.handleSafehouse(player, message.action, message.poi);
          break;
        case 'casino':
          room.handleCasino(player, message);
          break;
        case 'taxi':
          room.handleTaxi(player, message.hub);
          break;
        case 'objectives':
          room.handleObjectives(player, message.action);
          break;
        case 'ping':
          sendSocket(ws, { t: 'pong', ts: message.ts, tick: room.tickCount });
          break;
        case 'join':
          break;
      }
    });

    ws.on('close', () => {
      const known = connections.get(ws);
      if (known && known.playerId !== null) {
        const player = room.players.get(known.playerId);
        if (player) log(`[server] ${player.name} left`);
      }
      cleanup(ws);
    });
  });

  const tickTimer = setInterval(() => {
    room.tick();
    for (const [ws, state] of connections) {
      if (state.playerId === null) continue;
      if (ws.readyState !== WebSocket.OPEN) continue;
      if (ws.bufferedAmount > 512 * 1024) continue;
      const player = room.players.get(state.playerId);
      if (!player) continue;
      const snapshot = room.snapshotFor(player);
      try {
        ws.send(JSON.stringify(snapshot));
      } catch {
        /* socket is closing */
      }
    }
    room.clearEvents();
  }, tickMs);

  const autosaveTimer = setInterval(() => {
    room.saveAll();
  }, 30000);

  const heartbeatTimer = setInterval(() => {
    for (const [ws, state] of connections) {
      if (!state.alive) {
        ws.terminate();
        continue;
      }
      state.alive = false;
      try {
        ws.ping();
      } catch {
        /* socket is closing */
      }
    }
  }, RATE_LIMITS.heartbeatMs);

  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => {
      httpServer.off('listening', onListening);
      reject(error);
    };
    const onListening = () => {
      httpServer.off('error', onError);
      resolve();
    };
    httpServer.once('error', onError);
    httpServer.once('listening', onListening);
    httpServer.listen(port, host);
  });

  const address = httpServer.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;

  return {
    port: actualPort,
    httpServer,
    wss,
    room,
    store,
    async close() {
      clearInterval(tickTimer);
      clearInterval(autosaveTimer);
      clearInterval(heartbeatTimer);
      for (const ws of connections.keys()) {
        try {
          ws.close(1001, 'server-shutdown');
        } catch {
          /* ignore */
        }
      }
      room.saveAll();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => {
        httpServer.closeAllConnections?.();
        httpServer.close(() => resolve());
      });
      store.close();
    },
  };
}
