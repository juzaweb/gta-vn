import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.ktx2': 'image/ktx2',
  '.hdr': 'image/vnd.radiance',
};

export function createStaticHandler(rootDir: string) {
  const root = path.resolve(rootDir);

  return async function serveStatic(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;

    let pathname: string;
    try {
      pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
    } catch {
      res.writeHead(400);
      res.end('Bad request');
      return true;
    }
    if (pathname.includes('\0')) {
      res.writeHead(400);
      res.end('Bad request');
      return true;
    }
    if (pathname === '/' || pathname === '') pathname = '/index.html';

    const resolved = path.resolve(root, `.${pathname}`);
    const hasExtension = path.extname(resolved) !== '';
    const candidates = hasExtension ? [resolved] : [resolved, path.resolve(root, 'index.html')];
    for (const candidate of candidates) {
      if (candidate !== root && !candidate.startsWith(root + path.sep)) continue;
      let info;
      try {
        info = await stat(candidate);
      } catch {
        continue;
      }
      if (!info.isFile()) continue;

      const ext = path.extname(candidate).toLowerCase();
      const headers: Record<string, string> = {
        'Content-Type': CONTENT_TYPES[ext] ?? 'application/octet-stream',
        'Content-Length': String(info.size),
        'X-Content-Type-Options': 'nosniff',
      };
      if (candidate.endsWith('index.html')) headers['Cache-Control'] = 'no-cache';
      else headers['Cache-Control'] = 'public, max-age=3600';

      res.writeHead(200, headers);
      if (req.method === 'HEAD') {
        res.end();
        return true;
      }
      const stream = createReadStream(candidate);
      stream.on('error', () => res.destroy());
      stream.pipe(res);
      return true;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return true;
  };
}
