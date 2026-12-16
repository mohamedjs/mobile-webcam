// The daemon's feed against the camera extension's own Swift code, on a Mac.
// Not covered: macOS loading the signed extension (needs Mohamed's Apple
// account). Usage: node macos/test/camera-e2e.mjs, after `npm run build`.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLogger } from '../../server/dist/kernel/logging/logger.js';
import { FrameFeed } from '../../server/dist/modules/video-device/index.js';

const macos = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'webcamo-mac-'));
const bin = join(dir, 'camera-test');
const sh = (cmd, ...args) => execFileSync(cmd, args, { cwd: macos, stdio: 'inherit' });
sh('clang++', '-std=c++17', '-O2', '-c', '../native/framefeed/framefeed.cpp', '-o', join(dir, 'feed.o'));
sh('swiftc', '-O', '-swift-version', '5', '-import-objc-header', 'WebcamoExtension/Bridging.h',
  'WebcamoExtension/FramePump.swift', 'WebcamoExtension/WebcamoDeviceSource.swift', 'test/main.swift',
  join(dir, 'feed.o'), '-lc++', '-o', bin);

const run = (...args) => new Promise((resolve, reject) => {
  const p = spawn(bin, args.map(String), { stdio: ['ignore', 'pipe', 'inherit'] });
  let out = '';
  p.stdout.on('data', (d) => { out += d; });
  const timer = setTimeout(() => p.kill('SIGKILL'), 30_000);
  p.on('close', (code, signal) => {
    clearTimeout(timer);
    if (code !== 0) {
      const lldb = ['-b', '-o', 'run', '-k', 'bt', '-k', 'quit', '--', bin, ...args.map(String)];
      console.error(out, spawnSync('lldb', lldb, { encoding: 'utf8', timeout: 60_000 }).stdout);
      reject(new Error(`camera-test ${args.join(' ')}: ${code ?? signal}`));
    }
    else resolve(Object.fromEntries(out.trim().split('\n').map(JSON.parse).map((l) => [l.check, l])));
  });
});

const feed = new FrameFeed({ log: createLogger({ level: 'silent', pretty: false }) });
await feed.start(47801);

function play(width, height, fps, u, v) {
  const luma = width * height;
  const pictures = Array.from({ length: 8 }, (_, i) => {
    const b = Buffer.alloc((luma * 3) / 2, 60 + i * 20);
    for (let k = luma; k < b.length; k += 2) { b[k] = u; b[k + 1] = v; }
    return b;
  });
  feed.begin({ width, height, fps });
  const start = performance.now();
  let n = 0;
  const t = setInterval(() => { while (((performance.now() - start) * fps) / 1000 > n) feed.push(pictures[n++ % 8]); }, 2);
  return () => clearInterval(t);
}
const rate = (f) => ((f.length - 1) * 1000) / (f.at(-1).ms - f[0].ms);
const settled = (f) => f.filter((x) => x.ms > 700);

let failed = false;
try {
  const idle = (await run('pump', 1280, 720, 30, 1)).pump.frames;
  assert.ok(idle.length >= 5 && idle.at(-1).topLeft === 28, 'standby card');

  let stop = play(1920, 1080, 60, 90, 160);
  for (const [w, h, fps] of [[1920, 1080, 60], [1920, 1080, 30], [1280, 720, 30], [3840, 2160, 30]]) {
    const f = settled((await run('pump', w, h, fps, 3)).pump.frames);
    console.log(`${w}x${h}@${fps}: ${f.length} frames, ${rate(f).toFixed(1)} fps`);
    assert.ok(f.every((x) => x.w === w && x.h === h && x.u === 90 && x.v === 160), 'size and colour');
    assert.ok(f.every((x) => x.topLeft === x.center && x.center === x.bottomRight), 'whole frames');
    assert.ok(Math.abs(rate(f) - fps) < fps * 0.12, `rate ${rate(f)}`);
  }
  const open = run('pump', 1280, 720, 30, 4);
  await new Promise((r) => setTimeout(r, 2000));
  stop();
  stop = play(1280, 720, 30, 170, 80);
  const changed = (await open).pump.frames;
  assert.ok(changed.some((f) => f.u === 90) && changed.at(-1).u === 170, 'a size change reaches an open call');

  const source = await run('source');
  console.log(JSON.stringify(source));
  assert.deepEqual(source.formats.list, ['1920x1080', '1280x720', '3840x2160', '640x360']);
  assert.deepEqual([source.default.index, source.default.fps], [1, 30], 'default is what the dashboard is set to');
  assert.deepEqual([source.set.index, source.set.fps], [1, 60], '59.94 is 60');
  const { frames } = source.restarts;
  assert.deepEqual(Object.keys(frames).sort(), ['1280x720', '1920x1080']);
  assert.ok(frames['1280x720'] > 20 && frames['1920x1080'] > 10, JSON.stringify(frames));
  stop();
  console.log('MAC CAMERA CODE: PASS');
} catch (e) {
  console.error('MAC CAMERA CODE: FAIL', e);
  failed = true;
}
await feed.stop();
process.exit(failed ? 1 : 0);
