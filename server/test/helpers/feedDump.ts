// The camera's own reader (native/framefeed), as a program the tests can run.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

export interface DumpLine {
  result: -1 | 0 | 1;
  ms: number;
  width: number;
  height: number;
  fps: number;
  standby: number;
  seq: number;
  topLeft: number;
  center: number;
  u: number;
  v: number;
}

function build(): string | null {
  if (process.env.WEBCAMO_FEED_DUMP) return process.env.WEBCAMO_FEED_DUMP;
  if (process.platform === 'win32') return null;
  const src = fileURLToPath(new URL('../../../native/framefeed/', import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), 'webcamo-feed-'));
  process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
  const out = join(dir, 'feed-dump');
  const r = spawnSync(process.env.CXX || 'c++', [
    '-std=c++17', '-O2', '-Wall', '-Wextra', '-Werror', '-pthread', '-o', out,
    join(src, 'framefeed.cpp'), join(src, 'feed-dump.cpp'),
  ], { encoding: 'utf8' });
  if (r.error) return null; // no compiler on this machine
  if (r.status !== 0) throw new Error(r.stderr);
  return out;
}

export const feedDump = build();

export function startFeedDump(port: number, width: number, height: number, fps: number, seconds: number) {
  const child = spawn(feedDump!, [port, width, height, fps, seconds].map(String), { stdio: ['ignore', 'pipe', 'inherit'] });
  const lines: DumpLine[] = [];
  createInterface({ input: child.stdout }).on('line', (l) => lines.push(JSON.parse(l) as DumpLine));
  const done = new Promise<DumpLine[]>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(lines) : reject(new Error(`feed-dump exit ${code}`))));
  });
  return { lines, done };
}

export const runFeedDump = (...args: Parameters<typeof startFeedDump>) => startFeedDump(...args).done;
