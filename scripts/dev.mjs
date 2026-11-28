import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isWin = process.platform === 'win32';

function bin(name, fallback) {
  const candidates = [
    path.join(root, 'node_modules', name, fallback),
    path.join(root, 'node_modules', '.bin', isWin ? `${name}.cmd` : name),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(`Cannot find executable for ${name}. Did you run pnpm install?`);
}

const viteEntry = bin('vite', 'bin/vite.js');
const tsxEntry = bin('tsx', 'dist/cli.mjs');

const children = [];

function run(label, args, color) {
  const child = spawn(process.execPath, args, {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const prefix = `\u001b[${color}m[${label}]\u001b[0m `;
  let buffer = '';
  const pipe = (stream, target) => {
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) target.write(prefix + line + '\n');
    });
    stream.on('end', () => {
      if (buffer) target.write(prefix + buffer + '\n');
      buffer = '';
    });
  };
  pipe(child.stdout, process.stdout);
  pipe(child.stderr, process.stderr);
  child.on('exit', (code) => {
    if (!shuttingDown) {
      console.error(`${prefix}exited with code ${code}`);
      shutdown(code ?? 1);
    }
  });
  children.push(child);
  return child;
}

let shuttingDown = false;
function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (!child.killed) child.kill();
  }
  setTimeout(() => process.exit(code), 150);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

console.log('\u001b[36mGTA-VN dev server\u001b[0m');
run('server', [tsxEntry, 'server/index.ts'], '33');
run('client', [viteEntry, '--host'], '36');
