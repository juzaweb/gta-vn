import os from 'node:os';
import { DEFAULT_DB_FILE, DEFAULT_STATIC_DIR, SERVER_PORT } from '../shared/config';
import { createGameServer } from './gameServer';

const port = Number(process.env.PORT ?? SERVER_PORT);
const host = process.env.HOST ?? '0.0.0.0';
const dbFile = process.env.DB_FILE ?? DEFAULT_DB_FILE;
const staticDir = process.env.STATIC_DIR ?? DEFAULT_STATIC_DIR;

if (!Number.isFinite(port) || port <= 0) {
  console.error(`Invalid PORT: ${process.env.PORT}`);
  process.exit(1);
}

const server = await createGameServer({ port, host, dbFile, staticDir });

const urls = new Set<string>([`http://localhost:${server.port}`]);
for (const entries of Object.values(os.networkInterfaces())) {
  for (const entry of entries ?? []) {
    if (entry.family === 'IPv4' && !entry.internal) {
      urls.add(`http://${entry.address}:${server.port}`);
    }
  }
}

console.log(`[server] listening on ${host}:${server.port}`);
console.log(`[server] websocket: ws://localhost:${server.port}/ws`);
for (const url of urls) console.log(`[server] ${url}`);

let closing = false;
async function shutdown(signal: string): Promise<void> {
  if (closing) return;
  closing = true;
  console.log(`[server] ${signal} received, shutting down`);
  await server.close();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
